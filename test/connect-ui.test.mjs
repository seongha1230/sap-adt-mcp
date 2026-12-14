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
  const expected = { label: "CLOUD", url: "https://my000-api.s4hana.cloud.sap", client: "080", systemId: "C01", cloud: true };
  assert.deepEqual(parseAdtDestination(properties, "CLOUD"), expected);
  assert.ok((await discoverSapDestinations(directory, { WINDIR: directory }, "")).some(entry => entry.url === expected.url));
});

test("store persists connection metadata separately and preserves the old record on a failed replacement", async t => {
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
  await store.save(sample);
  const metadata = await fs.readFile(path.join(directory, "connection.json"), "utf8");
  assert.equal(metadata.includes(sample.password), false);
  assert.equal(JSON.parse(metadata).url, sample.url);
  assert.equal((await store.load()).password, sample.password);
  failure = true;
  await assert.rejects(store.save({ ...sample, url: "https://replacement.invalid" }), /credential store/);
  assert.equal((await store.load()).url, sample.url);
  failure = false;
  await store.save({ ...sample, url: "https://replacement.invalid" });
  assert.equal(vault.size, 1);
  assert.equal((await store.load()).url, "https://replacement.invalid");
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

test("URL elicitation and Playwright setup resume the original ADT tool after saving", { timeout: 90_000 }, async t => {
  const directory = await temporaryDirectory(t);
  const adt = await fakeAdt(t);
  const landscape = path.join(directory, "sample.xml");
  await fs.writeFile(landscape, `<Landscape><Service type="SAPGUI" name="Sample lookup" url="${adt.url}" client="100" systemid="TST"/></Landscape>`);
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
  await page.goto(url);
  await page.getByLabel("SAP Public Cloud").check();
  await page.getByLabel("SSO login URL (optional)").waitFor();
  await page.getByLabel("SAP On-premise").check();
  await page.getByLabel("Systems on this computer").selectOption({ label: "Sample lookup" });
  assert.equal(await page.getByLabel("SAP URL").inputValue(), adt.url);
  assert.equal(await page.getByLabel("Client").inputValue(), "100");
  assert.equal(await page.getByLabel("System ID").inputValue(), "TST");
  assert.equal((await fetch(url, { redirect: "manual" })).status, 404);
  await page.getByLabel("User", { exact: true }).fill(sample.user);
  await page.getByLabel("Password", { exact: true }).fill("incorrect");
  await page.getByRole("button", { name: "Check connection" }).click();
  await page.getByText("SAP ADT discovery returned HTTP 401.").waitFor();
  assert.equal(await page.getByRole("button", { name: "Save connection" }).isDisabled(), true);
  await page.getByLabel("Password", { exact: true }).fill(sample.password);
  await page.getByRole("button", { name: "Check connection" }).click();
  await page.getByText("Connection verified. Save to continue.").waitFor();
  assert.equal(adt.requests(), 2);
  await page.getByRole("button", { name: "Save connection" }).click();
  await page.getByText("Connection saved. You can close this tab.").waitFor();
  const tool = await pending;
  assert.equal(tool.isError ?? false, false, JSON.stringify(tool));
  assert.match(tool.content[0].text, /Fake ADT/);
  assert.ok(adt.requests() >= 3);
  assert.equal(await completed, elicitationId);
  const metadata = await fs.readFile(path.join(directory, "connection.json"), "utf8");
  assert.equal(metadata.includes(sample.password), false);
  assert.equal(await page.getByLabel("Password", { exact: true }).inputValue(), "");
  const cleared = await client.callTool({ name: "sap_connection_clear" });
  assert.match(cleared.content[0].text, /cleared/);
  await assert.rejects(fs.access(path.join(directory, "connection.json")));
});
