import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema, ElicitationCompleteNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { chromium } from "playwright-core";
import { ConnectionStore } from "../.tsc/lib/connectionStore.js";
import { automateLogin } from "../.tsc/lib/browserLogin.js";
import { checkSapConnection } from "../.tsc/lib/connectWizard.js";
import { LazyConnection } from "../.tsc/lib/lazyConnection.js";
import { discoverSapDestinations, landscapeFiles, parseAdtDestination, parseLandscape, parseSaplogonIni } from "../.tsc/lib/sapDestinations.js";

const sample = Object.freeze({
  authMode: "basic", url: "https://sap.invalid", user: "test-user", password: "dummy-password",
  client: "100", language: "EN", sessionNamespace: "TST",
});

async function temporaryDirectory(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sap-connect-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

async function fakeAdt(t) {
  let requests = 0;
  const server = http.createServer((req, res) => {
    requests++;
    const url = new URL(req.url, "http://localhost");
    if (![ "/sap/bc/adt/discovery", "/sap/bc/adt/compatibility/graph" ].includes(url.pathname)) return res.writeHead(404).end();
    if (req.headers.authorization !== `Basic ${Buffer.from(`${sample.user}:${sample.password}`).toString("base64")}`) {
      return res.writeHead(401).end("Authorization failed");
    }
    res.writeHead(200, { "Content-Type": "application/atomsvc+xml", "x-csrf-token": "test-csrf" });
    res.end('<app:service xmlns:app="http://www.w3.org/2007/app" xmlns:atom="http://www.w3.org/2005/Atom"><app:workspace><atom:title>Fake ADT</atom:title></app:workspace></app:service>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); server.closeAllConnections(); });
  return { url: `http://127.0.0.1:${server.address().port}`, requests: () => requests };
}

test("SAP GUI file locations and formats on Windows, macOS and Linux", async t => {
  for (const [platform, home, env, expected] of [
    ["win32", "C:\\Users\\dev", { APPDATA: "D:\\Roaming" }, "D:\\Roaming\\SAP\\Common\\SAPUILandscape.xml"],
    ["darwin", "/Users/dev", {}, "/Users/dev/Library/Preferences/SAP/SAPGUILandscape.xml"],
    ["linux", "/home/dev", {}, "/home/dev/.SAPGUI/SAPGUILandscape.xml"],
  ]) {
    await t.test(platform, async () => {
      const xml = await fs.readFile(new URL(`./fixtures/sap-${platform}.xml`, import.meta.url), "utf8");
      assert.ok(landscapeFiles(platform, home, env).includes(expected));
      const parsed = parseLandscape(xml);
      assert.deepEqual(parsed.systems, [{
        label: "Development & QA", url: "https://sap.invalid:44302", client: "100", systemId: "TST", cloud: false,
      }]);
    });
  }
  assert.deepEqual(parseSaplogonIni("[Description]\nItem1=Old SAP\n[Server]\nItem1=old.invalid\n[Database]\nItem1=01")[0].url, "https://old.invalid:44301");
});

test("discovers Eclipse ADT destinations from the local workspace", async t => {
  const directory = await temporaryDirectory(t);
  const project = path.join(directory, "eclipse-workspace", ".metadata", ".plugins", "org.eclipse.core.resources.semantic", ".cache", "CLOUD");
  await fs.mkdir(project, { recursive: true });
  const properties = "systemUrl=https\\://my000-api.s4hana.cloud.sap\nclient=080\nsystemId=C01\npassword=ignored\n";
  await fs.writeFile(path.join(project, ".destination.http.properties"), properties);
  const expected = { label: "CLOUD", url: "https://my000-api.s4hana.cloud.sap", client: "080", systemId: "C01", cloud: true, sources: ["eclipse"] };
  assert.deepEqual(parseAdtDestination(properties, "CLOUD"), expected);
  assert.ok((await discoverSapDestinations(directory, { WINDIR: directory }, "")).some(entry => entry.url === expected.url));
});

test("merges VS Code destinations with Eclipse metadata and keeps distinct accounts", async t => {
  const directory = await temporaryDirectory(t);
  const project = path.join(directory, "eclipse-workspace", ".metadata", ".plugins", "org.eclipse.core.resources.semantic", ".cache", "Eclipse QA");
  const vscode = path.join(directory, ".adtls");
  await Promise.all([fs.mkdir(project, { recursive: true }), fs.mkdir(vscode)]);
  const systemUrl = "https://qa-api.s4hana.cloud.sap";
  await fs.writeFile(path.join(project, ".destination.http.properties"),
    `systemUrl=${systemUrl}\nclient=080\nuser=dev@example.invalid\nlanguage=ko\npassword=private\n`);
  await fs.writeFile(path.join(vscode, "destinations.json"), JSON.stringify({ destinations: [
    { id: "QA Duplicate", properties: { systemUrl, client: "080", user: "DEV@example.invalid", language: "KO", password: "private" } },
    { id: "QA Host Only", properties: { systemUrl } },
    { id: "QA Another User", properties: { systemUrl, client: "080", user: "qa@example.invalid" } },
    { id: "Cloud Staging", properties: { systemUrl: "https://stage-api.s4hana.ondemand.com" } },
    { id: "Broken", properties: null },
  ] }));
  const systems = await discoverSapDestinations(directory, { WINDIR: directory }, "");
  assert.equal(systems.length, 3);
  assert.deepEqual(systems.find(row => row.label === "Eclipse QA"), {
    label: "Eclipse QA", url: systemUrl, client: "080", systemId: "", cloud: true,
    user: "dev@example.invalid", language: "KO", sources: ["eclipse", "vscode"],
  });
  assert.deepEqual(systems.find(row => row.label === "Cloud Staging").sources, ["vscode"]);
  assert.equal(systems.find(row => row.label === "Cloud Staging").cloud, true);
  assert.doesNotMatch(JSON.stringify(systems), /private|QA Host Only/);
});

test("store migrates legacy metadata, saves multiple connections and preserves the active record on failure", async t => {
  const directory = await temporaryDirectory(t);
  const vault = new Map();
  let failure = false;
  const store = new ConnectionStore(directory, {
    get: async id => vault.get(id),
    set: async (id, password) => {
      if (failure) throw new Error("credential store unavailable");
      vault.set(id, password);
    },
    delete: async id => { vault.delete(id); },
  });
  assert.equal(await store.load(), undefined);
  const legacySecret = "12345678-1234-1234-1234-123456789abc";
  vault.set(legacySecret, sample.password);
  const { password, ...legacy } = sample;
  await fs.writeFile(path.join(directory, "connection.json"), JSON.stringify({ ...legacy, secretId: legacySecret }));
  assert.equal((await store.load()).url, sample.url);
  await store.save(sample);
  const metadata = await fs.readFile(path.join(directory, "connection.json"), "utf8");
  assert.equal(metadata.includes(sample.password), false);
  assert.equal(JSON.parse(metadata).profiles[0].connection.url, sample.url);
  assert.equal((await store.load()).password, sample.password);
  failure = true;
  await assert.rejects(store.save({ ...sample, url: "https://replacement.invalid" }), /credential store/);
  assert.equal((await store.load()).url, sample.url);
  failure = false;
  await store.save({ ...sample, url: "https://replacement.invalid" });
  assert.equal(vault.size, 2);
  assert.equal((await store.load()).url, "https://replacement.invalid");
  const [original, replacement] = await store.list();
  assert.equal((await store.load(original.id)).url, sample.url);
  assert.equal((await store.load()).url, "https://replacement.invalid");
  assert.equal((await store.activate(original.id)).url, sample.url);
  assert.equal((await store.load()).url, sample.url);
  assert.equal((await store.list()).find(row => row.active).id, original.id);
  assert.equal(JSON.stringify(await store.list()).includes(sample.password), false);
  await store.clear();
  assert.equal((await store.list())[0].id, replacement.id);
  await store.clear();
  assert.equal(await store.load(), undefined);
  assert.equal(vault.size, 0);
});

test("lazy connection reads configuration only on demand, shares setup, and prioritizes the environment", async () => {
  const calls = [];
  const next = new LazyConnection(
    () => { calls.push("environment"); return undefined; },
    () => {
      calls.push("store");
      return {
        load: async () => undefined,
        save: async () => { calls.push("save"); },
      };
    },
    async (_, save) => { calls.push("wizard"); return save(sample); },
    () => { calls.push("client"); return { httpClient: {} }; },
  );
  const present = async () => undefined;
  assert.deepEqual(calls, []);
  const [first, second] = await Promise.all([next.get(present), next.get(present)]);
  assert.equal(first, second);
  assert.deepEqual(calls, ["environment", "store", "wizard", "save", "client"]);
  assert.equal(await next.get(present), first);
  const env = new LazyConnection(() => sample, () => assert.fail("opened store despite configured environment"),
    () => assert.fail("opened a wizard despite configured environment"), () => ({ httpClient: {} }));
  assert.equal((await env.get(present)).config, sample);
  await assert.rejects(env.replace(present), /take precedence/);
});

test("ADT connection check distinguishes valid discovery and failed authentication", async t => {
  const adt = await fakeAdt(t);
  const signal = new AbortController().signal;
  await checkSapConnection({ ...sample, url: adt.url }, signal);
  await assert.rejects(checkSapConnection({ ...sample, url: adt.url, password: "incorrect" }, signal), /HTTP 401/);
  assert.equal(adt.requests(), 2);
});

function stdio(t, options, fixture, env = {}) {
  const client = new Client({ name: "connect-test", version: "1" }, options);
  const args = fixture ? ["test/fixtures/connect-server.mjs", fixture] : [".tsc/index.js"];
  const transport = new StdioClientTransport({ command: process.execPath, args, env, stderr: "pipe" });
  transport.stderr.resume();
  t.after(() => client.close());
  return { client, transport };
}

test("production stdio entry point lists tools before accessing SAP configuration", async t => {
  const { client, transport } = stdio(t, {}, undefined, { SAP_AUTH_MODE: "invalid-for-test" });
  await client.connect(transport);
  const { tools } = await client.listTools(undefined, { timeout: 3000 });
  assert.ok(tools.some(tool => tool.name === "adtDiscovery"));
  assert.ok(tools.some(tool => tool.name === "sap_connection_change"));
  const response = await client.callTool({ name: "healthcheck" });
  assert.equal(response.isError, true);
  assert.match(response.content[0].text, /environment connection/);
});

test("form-only client uses the default-browser presenter on first SAP call", { timeout: 15_000 }, async t => {
  const directory = await temporaryDirectory(t);
  const { client, transport } = stdio(t, { capabilities: { elicitation: {} } }, directory);
  await client.connect(transport);
  const opened = path.join(directory, "opened-url");
  await client.listTools();
  await assert.rejects(fs.access(opened));
  const pending = client.callTool({ name: "healthcheck" });
  let url;
  for (let i = 0; i < 100 && !url; ++i) {
    url = await fs.readFile(opened, "utf8").catch(() => undefined);
    if (!url) await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.match(url ?? "", /^http:\/\/127\.0\.0\.1:\d+\/start\//);
  const response = await fetch(url, { redirect: "manual" });
  const cookie = response.headers.get("set-cookie").split(";")[0];
  const origin = new URL(url).origin;
  assert.equal((await fetch(new URL("/cancel", url), {
    method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: "{}",
  })).status, 200);
  assert.match((await pending).content[0].text, /cancelled/);
});

test("Codex receives browser instructions before setup and can retry the SAP call after saving", { timeout: 15_000 }, async t => {
  const directory = await temporaryDirectory(t);
  const adt = await fakeAdt(t);
  const { client, transport } = stdio(t, { capabilities: { elicitation: { url: {} } } }, directory, {
    SAP_SETUP_BROWSER: "local",
  });
  client.setRequestHandler(ElicitRequestSchema, async () => assert.fail("Codex should open the browser directly"));
  await client.connect(transport);
  const call = () => client.callTool({ name: "adtDiscovery" }, undefined, { timeout: 5_000 });
  const result = await call();
  assert.equal(result.structuredContent.status, "browser_setup_required");
  assert.equal(result.structuredContent.requiresUserAction, true);
  assert.match(result.content[0].text, /기본 브라우저에서 SAP ADT MCP 연결 설정을 완료/);
  assert.equal(adt.requests(), 0);
  const opened = path.join(directory, "opened-url");
  const url = await fs.readFile(opened, "utf8");
  assert.equal((await call()).structuredContent.status, "browser_setup_required");
  const repeated = await client.callTool({ name: "sap_connection_change" });
  assert.equal(repeated.structuredContent.status, "browser_setup_required");
  assert.equal(await fs.readFile(opened, "utf8"), url);

  const response = await fetch(url, { redirect: "manual" });
  const cookie = response.headers.get("set-cookie").split(";")[0];
  const origin = new URL(url).origin;
  const post = (endpoint, data) => fetch(new URL(endpoint, url), {
    method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(data),
  });
  assert.equal((await post("/check", {
    kind: "on-premise", url: adt.url, user: sample.user, password: sample.password, client: sample.client,
  })).status, 200);
  assert.equal((await post("/save", {})).status, 200);
  const retried = await call();
  assert.equal(retried.isError ?? false, false);
  assert.match(retried.content[0].text, /Fake ADT/);
});

async function browserForTest() {
  const defaults = process.platform === "darwin" ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
    : process.platform === "win32" ? ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"]
    : ["/usr/bin/chromium", "/usr/bin/google-chrome"];
  for (const executablePath of [process.env.SAP_BROWSER_PATH, chromium.executablePath(), ...defaults]) {
    if (executablePath && await fs.access(executablePath).then(() => true, () => false)) {
      return chromium.launch({ executablePath });
    }
  }
  throw new Error("Install Chrome or run npx playwright-core install chromium before running browser tests.");
}

test("SAP Public Cloud submits each sign-in step once and reports an explicit rejection immediately", { timeout: 15_000 }, async t => {
  const browser = await browserForTest();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`
    <form><input name="username"><button type="submit">Continue</button></form>
    <p role="alert" hidden>Invalid credentials</p>
    <script>
      window.submissions = [];
      const form = document.querySelector("form");
      form.addEventListener("submit", event => {
        event.preventDefault();
        window.submissions.push([...new FormData(form).keys()].join());
        if (window.submissions.length === 1) {
          form.innerHTML = '<input type="password" name="password"><button type="submit">Sign in</button>';
        } else {
          document.querySelector('[role="alert"]').hidden = false;
        }
      });
    </script>
  `);
  const done = new Promise(() => {});
  let clock = 1000;
  await assert.rejects(
    automateLogin(page, "test@example.invalid", "dummy-password", done, { waitAfterPasswordMs: 60_000, now: () => ++clock }),
    error => error.reason === "rejected" && /로그인 정보를 거부했습니다/.test(error.message),
  );
  assert.deepEqual(await page.evaluate(() => window.submissions), ["username", "password"]);
});

test("a saved Public Cloud connection reloads its own password from the credential store", async t => {
  const directory = await temporaryDirectory(t);
  const vault = new Map();
  const store = new ConnectionStore(directory, {
    get: async id => vault.get(id),
    set: async (id, password) => { vault.set(id, password); },
    delete: async id => { vault.delete(id); },
  });
  const config = { ...sample, authMode: "browser_sso", loginUrl: "https://sap.invalid/ui" };
  await store.save(config);
  assert.equal((await store.load()).password, sample.password);
  assert.equal((await store.load()).interactiveBrowserLogin, false);
  const metadata = await fs.readFile(path.join(directory, "connection.json"), "utf8");
  assert.equal(metadata.includes(sample.password), false);
  const [entry] = await store.list();
  assert.equal(JSON.stringify(entry).includes(sample.user), false);
  assert.deepEqual(await store.details(entry.id), {
    label: "", cloud: true, url: sample.url, loginUrl: config.loginUrl, client: sample.client,
    user: sample.user, language: sample.language, systemId: "",
  });
});

test("URL elicitation and Playwright setup resume the original ADT tool after saving", { timeout: 90_000 }, async t => {
  const directory = await temporaryDirectory(t);
  const adt = await fakeAdt(t);
  const secondary = await fakeAdt(t);
  const landscape = path.join(directory, "sample.xml");
  await fs.writeFile(landscape, `<Landscape><Service type="SAPGUI" name="Sample lookup" url="${adt.url}" client="100" systemid="TST"/></Landscape>`);
  const vscode = path.join(directory, ".adtls");
  await fs.mkdir(vscode);
  await fs.writeFile(path.join(vscode, "destinations.json"), JSON.stringify({ destinations: [
    { id: "Cloud test", properties: { systemUrl: "https://my123-api.s4hana.cloud.sap", client: "080", user: "user@example.invalid", language: "KO" } },
  ] }));
  const { client, transport } = stdio(t, { capabilities: { elicitation: { url: {} } } }, directory, {
    SAPLOGON_LANDSCAPE_FILE: landscape,
  });
  let announce;
  const elicitation = new Promise(resolve => { announce = resolve; });
  client.setRequestHandler(ElicitRequestSchema, async request => {
    assert.equal(request.params.mode, "url");
    announce(request.params);
    return { action: "accept" };
  });
  let finish;
  const completed = new Promise(resolve => { finish = resolve; });
  client.setNotificationHandler(ElicitationCompleteNotificationSchema, async notification => finish(notification.params.elicitationId));
  await client.connect(transport);
  await client.listTools();
  assert.equal(adt.requests(), 0);
  const pending = client.callTool({ name: "adtDiscovery" }, undefined, { timeout: 85_000 });
  const { url, elicitationId } = await elicitation;
  const browser = await browserForTest();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await Promise.all([page.waitForResponse(response => response.url().endsWith("/systems")), page.goto(url)]);
  assert.equal(await page.getByRole("radio", { name: "SAP Public Cloud" }).isChecked(), true);
  assert.equal(await page.getByLabel("이메일 또는 ID").isVisible(), true);
  assert.equal(await page.getByLabel("비밀번호").getAttribute("type"), "password");
  const picker = page.getByLabel("이 컴퓨터에서 찾은 SAP 시스템");
  assert.equal(await picker.locator("option").filter({ hasText: "Sample lookup" }).count(), 0);
  await picker.selectOption({ label: "Cloud test — VS Code" });
  assert.equal(await page.getByLabel("SAP 주소").inputValue(), "https://my123-api.s4hana.cloud.sap");
  assert.equal(await page.getByLabel("이메일 또는 ID").inputValue(), "user@example.invalid");
  assert.equal(await page.getByLabel("클라이언트 (선택)").inputValue(), "080");
  assert.equal(await page.locator('input[name="language"]').inputValue(), "KO");
  await page.getByRole("radio", { name: "SAP On-Premise" }).check();
  await page.getByLabel("이 컴퓨터에서 찾은 SAP 시스템").selectOption({ label: "Sample lookup" });
  assert.equal(await page.getByLabel("SAP 주소").inputValue(), adt.url);
  assert.equal(await page.getByLabel("클라이언트 (선택)").inputValue(), "100");
  assert.equal(await page.getByLabel("시스템 ID (선택)").inputValue(), "TST");
  assert.equal((await fetch(url, { redirect: "manual" })).status, 404);
  await page.getByLabel("사용자", { exact: true }).fill(sample.user);
  await page.getByLabel("비밀번호", { exact: true }).fill("incorrect");
  await page.getByRole("button", { name: "연결 확인" }).click();
  await page.getByText("SAP에서 로그인 정보를 거부했습니다. 사용자 ID와 비밀번호를 확인해 주세요. (HTTP 401)").waitFor();
  assert.equal(await page.getByRole("button", { name: "연결 저장" }).isDisabled(), true);
  await page.getByLabel("비밀번호", { exact: true }).fill(sample.password);
  await page.getByRole("button", { name: "연결 확인" }).click();
  await page.getByText("연결을 확인했습니다. 저장하면 이 서버를 사용합니다.").waitFor();
  assert.equal(adt.requests(), 2);
  await page.getByRole("button", { name: "연결 저장" }).click();
  await page.getByText("연결을 저장했습니다. 이 탭을 닫아도 됩니다.").waitFor();
  const tool = await pending;
  assert.equal(tool.isError ?? false, false, JSON.stringify(tool));
  assert.match(tool.content[0].text, /Fake ADT/);
  assert.ok(adt.requests() >= 3);
  assert.equal(await completed, elicitationId);
  const metadata = await fs.readFile(path.join(directory, "connection.json"), "utf8");
  assert.equal(metadata.includes(sample.password), false);
  assert.equal(await page.getByLabel("비밀번호", { exact: true }).inputValue(), "");
  let nextSetup;
  client.setRequestHandler(ElicitRequestSchema, async request => {
    nextSetup(request.params.url);
    return { action: "accept" };
  });
  function changeConnection() {
    const opened = new Promise(resolve => { nextSetup = resolve; });
    const tool = client.callTool({ name: "sap_connection_change" });
    return { opened, tool };
  }
  const add = changeConnection();
  await page.goto(await add.opened);
  await page.getByRole("radio", { name: "SAP On-Premise" }).check();
  await page.getByLabel("연결 이름 (선택)").fill("테스트 서버 2");
  await page.getByLabel("SAP 주소").fill(secondary.url);
  await page.getByLabel("사용자", { exact: true }).fill(sample.user);
  await page.getByLabel("비밀번호", { exact: true }).fill(sample.password);
  await page.getByRole("button", { name: "연결 확인" }).click();
  await page.getByRole("button", { name: "연결 저장" }).click();
  assert.equal((await add.tool).isError ?? false, false);

  const listed = await client.callTool({ name: "sap_connection_list" });
  const [one, two] = JSON.parse(listed.content[0].text);
  assert.equal(two.label, "테스트 서버 2");
  assert.equal(two.active, true);
  const originalRequests = adt.requests();
  const secondaryRequests = secondary.requests();
  const targeted = await client.callTool({ name: "adtDiscovery", arguments: { sapConnectionId: one.id } });
  assert.equal(targeted.isError ?? false, false);
  assert.ok(adt.requests() > originalRequests);
  assert.equal(secondary.requests(), secondaryRequests);
  const defaultConnection = await client.callTool({ name: "healthcheck" });
  assert.equal(JSON.parse(defaultConnection.content[0].text).sap.url, secondary.url);

  const change = changeConnection();
  await page.goto(await change.opened);
  await page.getByRole("radio", { name: "SAP On-Premise" }).check();
  await page.locator("#profiles li").filter({ hasText: new URL(adt.url).host }).getByRole("button", { name: "이 서버 사용" }).click();
  assert.equal((await change.tool).isError ?? false, false);
  const selected = await client.callTool({ name: "healthcheck" });
  assert.equal(JSON.parse(selected.content[0].text).sap.url, adt.url);
  const edit = changeConnection();
  await page.goto(await edit.opened);
  assert.equal(await page.getByRole("radio", { name: "SAP Public Cloud" }).isChecked(), true);
  await page.getByRole("button", { name: "테스트 서버 2 수정" }).click();
  await page.getByRole("heading", { name: "테스트 서버 2 수정" }).waitFor();
  assert.equal(await page.getByRole("radio", { name: "SAP On-Premise" }).isChecked(), true);
  assert.equal(await page.getByLabel("SAP 주소").inputValue(), secondary.url);
  assert.equal(await page.getByLabel("사용자", { exact: true }).inputValue(), sample.user);
  assert.equal(await page.getByLabel("비밀번호", { exact: true }).inputValue(), "");
  await page.getByLabel("연결 이름 (선택)").fill("수정한 서버");
  await page.getByLabel("비밀번호", { exact: true }).fill(sample.password);
  await page.getByRole("button", { name: "연결 확인" }).click();
  await page.getByRole("button", { name: "변경 사항 저장" }).click();
  assert.equal((await edit.tool).isError ?? false, false);
  const afterEdit = await client.callTool({ name: "sap_connection_list" });
  const editedConnections = JSON.parse(afterEdit.content[0].text);
  assert.equal(editedConnections.length, 2);
  assert.equal(editedConnections.find(row => row.id === two.id).label, "수정한 서버");
  assert.equal(editedConnections.find(row => row.id === two.id).active, true);
  assert.equal(editedConnections.find(row => row.id === one.id).url, adt.url);
  const cleared = await client.callTool({ name: "sap_connection_clear" });
  assert.match(cleared.content[0].text, /cleared/);
  assert.equal((await client.callTool({ name: "sap_connection_clear" })).isError ?? false, false);
  await assert.rejects(fs.access(path.join(directory, "connection.json")));
});
