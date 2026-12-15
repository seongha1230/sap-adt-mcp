import fs from "fs/promises";
import http from "http";
import os from "os";
import path from "path";
import { createHash } from "crypto";
import { chromium, type BrowserContext, type Locator, type Page } from "playwright-core";
import type { SapConnectionConfig } from "./connection";
import { saveSapSession } from "./sessionStore";
import { withProfileLock } from "./profileLock";

const loginLocks = new Map<string, Promise<string>>();

function expandHome(value: string): string {
  return value.replace(/^~(?=$|[\\/])/, os.homedir());
}

async function browserPath(): Promise<string> {
  if (process.env.SAP_BROWSER_PATH?.trim())
    return path.resolve(expandHome(process.env.SAP_BROWSER_PATH.trim()));
  const candidates =
    process.platform === "darwin"
      ? [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        ]
      : process.platform === "win32"
        ? [
            path.join(
              process.env.PROGRAMFILES ?? "C:\\Program Files",
              "Google",
              "Chrome",
              "Application",
              "chrome.exe",
            ),
            path.join(
              process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)",
              "Microsoft",
              "Edge",
              "Application",
              "msedge.exe",
            ),
            path.join(
              process.env.LOCALAPPDATA ?? "",
              "Google",
              "Chrome",
              "Application",
              "chrome.exe",
            ),
          ]
        : [
            "/usr/bin/google-chrome",
            "/usr/bin/google-chrome-stable",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
            "/usr/bin/microsoft-edge",
          ];
  for (const candidate of candidates) {
    if (
      candidate &&
      (await fs
        .access(candidate)
        .then(() => true)
        .catch(() => false))
    )
      return candidate;
  }
  throw new Error(
    "Chrome/Edge was not found. Install it or set SAP_BROWSER_PATH.",
  );
}

function profileDirectory(url: string, namespace = ""): string {
  const configured = process.env.SAP_BROWSER_PROFILE_DIR?.trim();
  const root = configured
    ? path.resolve(expandHome(configured))
    : path.join(os.homedir(), ".mcp-abap-adt", "browser-profiles");
  const host = new URL(url).host.toLowerCase();
  const id = createHash("sha256")
    .update(`${host}|${namespace}`)
    .digest("hex")
    .slice(0, 16);
  return path.join(root, id);
}

async function callbackServer(): Promise<{
  redirectUrl: string;
  ticket: Promise<string>;
  close: () => Promise<void>;
}> {
  let resolveTicket!: (ticket: string) => void;
  let rejectTicket!: (error: Error) => void;
  const ticket = new Promise<string>((resolve, reject) => {
    resolveTicket = resolve;
    rejectTicket = reject;
  });
  const server = http.createServer((request, response) => {
    const callback = new URL(request.url ?? "/", "http://localhost");
    if (callback.pathname !== "/adt/redirect")
      return void response.writeHead(404).end();
    const value = callback.searchParams.get("reentrance-ticket");
    if (!value) {
      response.writeHead(400).end("Missing reentrance-ticket");
      rejectTicket(
        new Error("SAP callback did not contain a reentrance ticket"),
      );
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<script>window.close()</script><p>SAP login complete.</p>");
    resolveTicket(value);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "localhost", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Could not start SAP login callback server");
  return {
    redirectUrl: `http://localhost:${address.port}/adt/redirect`,
    ticket,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function visible(
  page: Page,
  selectors: string[],
): Promise<Locator | undefined> {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    if (await locator.isVisible().catch(() => false)) return locator;
  }
  return undefined;
}

/**
 * Why the automated sign-in stopped before it was done. It never sends the password twice: every try counts
 * toward the SAP account's lock, so a login page that comes back after the password means SAP turned it down.
 */
export class SapLoginStopped extends Error {
  constructor(readonly reason: "rejected" | "unsupported", message: string) {
    super(message);
  }
}

/** Fills the SAP (IAS or company) login page: the e-mail/user, then the password — the password only once. */
export async function automateLogin(
  page: Page,
  username: string,
  password: string,
  done: Promise<string>,
  { waitAfterPasswordMs = 6_000, stuckAfterPasswordMs = 20_000, now = () => Date.now() } = {},
): Promise<void> {
  const userSelectors = [
    process.env.SAP_LOGIN_USER_SELECTOR,
    "input[name='j_username']",
    "input[name='username']",
    "input[type='email']",
    "#j_username",
  ].filter(Boolean) as string[];
  const passwordSelectors = [
    process.env.SAP_LOGIN_PASSWORD_SELECTOR,
    "input[name='j_password']",
    "input[name='password']",
    "input[type='password']",
    "#j_password",
  ].filter(Boolean) as string[];
  const submitSelectors = [
    process.env.SAP_LOGIN_SUBMIT_SELECTOR,
    "button[type='submit']",
    "input[type='submit']",
    "#logOnFormSubmit",
  ].filter(Boolean) as string[];
  const rejection = /invalid (?:credentials|(?:user ?name|email|user id|password))|(?:incorrect|wrong) (?:user ?name|email|user id|password)|(?:user ?name|email|user id) (?:or password is incorrect|not (?:found|recognized))|could not authenticate you|이메일 또는 비밀번호가 올바르지 않|비밀번호가 (?:잘못|일치하지 않)|사용자를 찾을 수 없/i;
  const rejected = () => new SapLoginStopped("rejected", "SAP에서 로그인 정보를 거부했습니다. 이메일 또는 ID와 비밀번호를 확인해 주세요.");
  let userSentAt = 0;
  let passwordSentAt = 0;
  let finished = false;
  const finish = () => { finished = true; };
  void done.then(finish, finish);
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (finished) return;
    if ((passwordSentAt || userSentAt) &&
        await page.getByText(rejection).first().isVisible().catch(() => false)) {
      throw rejected();
    }
    const passwordInput = await visible(page, passwordSelectors);
    const userInput = await visible(page, userSelectors);
    if (passwordInput) {
      if (passwordSentAt) {
        // Still (or again) asking for the password a while after it was sent: SAP turned it down.
        if (now() - passwordSentAt < waitAfterPasswordMs) continue;
        throw rejected();
      }
      if (userInput) await userInput.fill(username);
      await passwordInput.fill(password);
      const submit = await visible(page, submitSelectors);
      passwordSentAt = now();
      if (submit) await submit.click({ timeout: 5_000 }).catch(() => undefined);
      else await passwordInput.press("Enter", { timeout: 5_000 }).catch(() => undefined);
      continue;
    }
    if (userInput) {
      // On a two-step sign-in, submit the identity once and wait for the password field.
      if (userSentAt || passwordSentAt) {
        if (now() - (passwordSentAt || userSentAt) < waitAfterPasswordMs) continue;
        if (passwordSentAt) throw rejected();
        throw new SapLoginStopped("unsupported", "SAP 로그인 화면이 다음 단계로 넘어가지 않았습니다. 이메일 또는 ID를 확인해 주세요.");
      }
      await userInput.fill(username);
      const submit = await visible(page, submitSelectors);
      userSentAt = now();
      if (submit) await submit.click({ timeout: 5_000 }).catch(() => undefined);
      else await userInput.press("Enter", { timeout: 5_000 }).catch(() => undefined);
      continue;
    }
    const sentAt = passwordSentAt || userSentAt;
    if (sentAt && now() - sentAt > stuckAfterPasswordMs)
      throw new SapLoginStopped("unsupported", "SAP 로그인을 마치려면 추가 인증 또는 확인이 필요합니다.");
  }
}

/** Where the sign-in stopped, for the log: the page address without its query, the title, the kinds of fields. */
async function whereLoginStopped(page: Page): Promise<string> {
  let address = "";
  try { const url = new URL(page.url()); address = `${url.host}${url.pathname}`; } catch { /* no page */ }
  const title = await page.title().catch(() => "");
  const fields = await page.locator("input").evaluateAll((inputs) =>
    inputs.filter((input) => (input as HTMLInputElement).type !== "hidden").map((input) => (input as HTMLInputElement).type || "text")).catch(() => [] as string[]);
  return `SAP login stopped at ${address} "${title}" fields [${fields.join(", ")}]`;
}

async function issueTicket(
  config: SapConnectionConfig,
  interactive: boolean,
): Promise<string> {
  if (!config.loginUrl)
    throw new Error("SAP_LOGIN_URL is required for browser_sso");
  const username = config.interactiveBrowserLogin ? "" : config.user;
  const password = config.interactiveBrowserLogin ? undefined : config.password;
  if (!interactive && (!username || !password)) {
    throw new Error(
      "Headless SAP login needs SAP_LOGIN_USER and SAP_LOGIN_PASSWORD",
    );
  }
  const profile = profileDirectory(config.url, config.sessionNamespace);
  await fs.mkdir(profile, { recursive: true, mode: 0o700 });
  await fs.chmod(profile, 0o700).catch(() => undefined);
  const callback = await callbackServer();
  let context: BrowserContext | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: await browserPath(),
      headless: !interactive,
      args: ["--no-first-run", "--no-default-browser-check"],
    });
    const page = context.pages()[0] ?? (await context.newPage());
    const ticketUrl = new URL(
      "/sap/bc/adt/core/http/reentranceticket",
      config.loginUrl,
    );
    // An empty client is left out: the tenant then uses its default client.
    if (config.client) ticketUrl.searchParams.set("sap-client", config.client);
    ticketUrl.searchParams.set("redirect-url", callback.redirectUrl);
    await page
      .goto(ticketUrl.toString(), { waitUntil: "domcontentloaded" })
      .catch(() => undefined);
    // The automation stops (rejects) as soon as SAP turns the password down: the race then ends at once.
    const automation: Promise<never> = username && password
      ? automateLogin(page, username, password, callback.ticket).then(() => new Promise<never>(() => undefined))
      : new Promise<never>(() => undefined);
    const timeout = Number(process.env.SAP_LOGIN_TIMEOUT_MS ?? 120_000);
    try {
      return await Promise.race([
        callback.ticket,
        automation,
        new Promise<never>((_, reject) =>
          timer = setTimeout(
            () => reject(new Error(`SAP login timed out after ${timeout} ms`)),
            timeout,
          ),
        ),
      ]);
    } catch (error) {
      if (!interactive) console.error(await whereLoginStopped(page));
      if (process.env.SAP_DEBUG === "1" && !config.interactiveBrowserLogin) {
        const screenshot = path.join(
          process.env.SAP_LOGIN_DEBUG_DIR ?? os.tmpdir(),
          "sap-login-debug.png",
        );
        await page
          .screenshot({ path: screenshot, fullPage: true })
          .catch(() => undefined);
        const fields = await page
          .locator("input")
          .evaluateAll((inputs) =>
            inputs.map((input) => ({
              type: input.getAttribute("type"),
              id: input.id,
              name: input.getAttribute("name"),
            })),
          )
          .catch(() => []);
        console.error("SAP login debug", {
          url: page.url(),
          title: await page.title().catch(() => ""),
          fields,
          screenshot,
        });
      }
      throw error;
    }
  } finally {
    clearTimeout(timer);
    try {
      await context?.close();
    } finally {
      await callback.close();
    }
  }
}

export async function refreshSapSession(
  config: SapConnectionConfig,
  interactive = false,
): Promise<string> {
  const key = `${new URL(config.url).host.toLowerCase()}|${config.sessionNamespace}`;
  const existing = loginLocks.get(key);
  if (existing) return existing;
  // Other SAP MCP processes (each Codex team member has its own) may log in through the same profile right now.
  const profile = profileDirectory(config.url, config.sessionNamespace);
  await fs.mkdir(path.dirname(profile), { recursive: true, mode: 0o700 });
  const pending = withProfileLock(profile, () => issueTicket(config, interactive))
    .then(async (ticket) => {
      const stored = `MYSAPSSO2:${ticket}`;
      await saveSapSession(config.url, stored, config.sessionNamespace);
      return stored;
    })
    .finally(() => loginLocks.delete(key));
  loginLocks.set(key, pending);
  return pending;
}
