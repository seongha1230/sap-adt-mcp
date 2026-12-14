import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import http from "node:http";
import type { ADTClient } from "abap-adt-api";
import { connectHtml, connectScript, connectStyle } from "./connectPage";
import { createAdtClient, type SapConnectionConfig } from "./connection";
import { discoverSapDestinations, sapUrl } from "./sapDestinations";

export const setupTimeout = 10 * 60_000;

export class ConnectionSetupError extends Error {}

export function openDefaultBrowser(url: string): Promise<void> {
  const [command, ...args] = process.platform === "darwin" ? ["open", url]
    : process.platform === "win32" ? ["rundll32.exe", "url.dll,FileProtocolHandler", url]
    : ["xdg-open", url];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "ignore", windowsHide: true });
    // Some desktop openers stay alive as long as the browser window.
    const timer = setTimeout(resolve, 1500);
    child.unref();
    const fail = () => reject(new ConnectionSetupError("Could not open the default browser."));
    child.on("error", () => { clearTimeout(timer); fail(); });
    child.on("close", code => { clearTimeout(timer); code === 0 ? resolve() : fail(); });
  });
}

function connectionFromForm(data: Record<string, unknown>): SapConnectionConfig {
  const field = (key: string) => typeof data[key] === "string" ? data[key] as string : "";
  const kind = field("kind");
  const client = field("client").trim();
  const user = field("user").trim();
  const password = field("password");
  const sessionNamespace = field("systemId").trim() || client || "default";
  if (!["on-premise", "cloud"].includes(kind) || (client && !/^\d{3}$/.test(client)) ||
      (kind === "on-premise" && (!user || !password))) {
    throw new ConnectionSetupError("Select an SAP environment and enter valid connection details.");
  }
  let target: URL;
  let loginUrl: string | undefined;
  try {
    target = sapUrl(field("url").trim());
    if (kind === "cloud") {
      const defaultLogin = new URL(target.origin);
      defaultLogin.hostname = defaultLogin.hostname.replace(/-api(?=\.s4hana\.cloud\.sap$)/i, "");
      const login = sapUrl(field("loginUrl").trim() || defaultLogin.origin);
      if (target.protocol !== "https:" || login.protocol !== "https:") throw new Error();
      loginUrl = login.href;
    }
  } catch {
    throw new ConnectionSetupError("Enter a valid SAP URL. Public Cloud requires HTTPS.");
  }
  return {
    url: target.origin, client, language: "EN", sessionNamespace,
    ...(kind === "cloud" ? { authMode: "browser_sso", user: "oauth", loginUrl, interactiveBrowserLogin: true }
      : { authMode: "basic", user, password }),
  };
}

export async function checkSapConnection(config: SapConnectionConfig, signal: AbortSignal): Promise<ADTClient | undefined> {
  if (config.authMode === "browser_sso") {
    try {
      const client = createAdtClient(config);
      try {
        await client.login();
        return client;
      } catch (error) {
        releaseClient(client);
        throw error;
      }
    } catch {
      throw new ConnectionSetupError("SAP SSO sign-in failed. Check the SAP and SSO login URLs and try again.");
    }
    return;
  }
  const url = new URL("/sap/bc/adt/discovery", config.url);
  if (config.client) url.searchParams.set("sap-client", config.client);
  url.searchParams.set("sap-language", config.language);
  const abort = new AbortController();
  const cancel = () => abort.abort();
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  const timer = setTimeout(cancel, 15_000);
  try {
    const response = await fetch(url, {
      redirect: "manual", signal: abort.signal,
      headers: {
        authorization: `Basic ${Buffer.from(`${config.user}:${config.password}`).toString("base64")}`,
        accept: "application/atomsvc+xml, application/xml",
      },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new ConnectionSetupError(`SAP ADT discovery returned HTTP ${response.status}.`);
    }
    if (!await isDiscovery(response)) {
      throw new ConnectionSetupError("The SAP address did not return an ADT discovery document.");
    }
  } catch (error) {
    if (error instanceof ConnectionSetupError) throw error;
    throw new ConnectionSetupError("Could not reach SAP ADT. Check the URL, network and TLS certificate.");
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}

async function isDiscovery(response: Response): Promise<boolean> {
  const reader = response.body?.getReader();
  if (!reader) return false;
  const decoder = new TextDecoder();
  let prefix = "";
  try {
    while (prefix.length < 8192) {
      const { value, done } = await reader.read();
      if (done) return false;
      prefix += decoder.decode(value, { stream: true });
      if (/<(?:[\w-]+:)?service\b[^>]*http:\/\/www\.w3\.org\/2007\/app/i.test(prefix)) return true;
    }
    return false;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export function releaseClient(client?: ADTClient): void {
  const timer = client?.httpClient.keepAlive;
  if (timer) clearInterval(timer as ReturnType<typeof setInterval>);
}

type Present = (url: string, id: string, signal: AbortSignal) => Promise<(() => Promise<void>) | void>;

export async function runConnectWizard<T>(
  present: Present,
  save: (config: SapConnectionConfig, client?: ADTClient) => Promise<T>,
  discover = discoverSapDestinations,
  check = checkSapConnection,
): Promise<T> {
  const token = randomBytes(32).toString("hex");
  const session = randomBytes(32).toString("hex");
  const cookie = `sap-adt-setup-${randomBytes(8).toString("hex")}=${session}`;
  const controller = new AbortController();
  let host: string;
  let usedToken = false;
  let busy = false;
  let verified: { config: SapConnectionConfig; client?: ADTClient } | undefined;
  let saving = false;
  let finish!: (connection: T) => void;
  let stop!: (error: unknown) => void;
  const result = new Promise<T>((resolve, reject) => { finish = resolve; stop = reject; });
  const server = http.createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: "Invalid connection setup request." }));
    });
  });

  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    function send(status: number, body: string, type: string) {
      res.writeHead(status, { "Content-Type": `${type}; charset=utf-8` }).end(body);
    }
    function json(status: number, body: object) {
      send(status, JSON.stringify(body), "application/json");
    }
    if (req.headers.host !== host || controller.signal.aborted) return json(404, { message: "Setup expired." });
    if (req.method === "GET" && req.url === `/start/${token}` && !usedToken) {
      usedToken = true;
      res.writeHead(303, {
        Location: "/",
        "Set-Cookie": `${cookie}; HttpOnly; SameSite=Lax; Max-Age=600; Path=/`,
      }).end();
      return;
    }
    if (!req.headers.cookie?.split(/;\s*/).includes(cookie)) {
      return json(404, { message: "Setup link is invalid or was already used." });
    }
    if (req.method === "GET") {
      if (req.url === "/") return send(200, connectHtml, "text/html");
      if (req.url === "/setup.js") return send(200, connectScript, "text/javascript");
      if (req.url === "/style.css") return send(200, connectStyle, "text/css");
      if (req.url === "/systems") return json(200, { systems: await discover() });
      return json(404, { message: "Page not found." });
    }
    if (req.method !== "POST" || req.headers.origin !== `http://${host}` ||
        req.headers["content-type"] !== "application/json") {
      return json(403, { message: "Invalid setup request origin." });
    }
    if (req.url === "/cancel" && !saving) {
      json(200, {});
      stop(new ConnectionSetupError("SAP connection setup was cancelled."));
      return;
    }
    if (busy) return json(409, { message: "Another setup operation is in progress." });
    busy = true;
    try {
      if (req.url === "/check") {
        releaseClient(verified?.client);
        verified = undefined;
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 16_384) throw new ConnectionSetupError("Connection details are too long.");
        }
        const config = connectionFromForm(JSON.parse(body));
        const client = await check(config, controller.signal);
        if (controller.signal.aborted) {
          releaseClient(client);
          return;
        }
        verified = { config, client };
        return json(200, {});
      }
      if (req.url === "/save" && verified) {
        saving = true;
        const connection = await save(verified.config, verified.client);
        verified = undefined;
        json(200, {});
        finish(connection);
        return;
      }
      return json(400, { message: "Check the connection before saving." });
    } catch (error) {
      return json(400, { message: error instanceof ConnectionSetupError ? error.message : "Could not complete setup. Check the connection details and credential store." });
    } finally {
      saving = busy = false;
    }
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  const address = server.address() as { port: number };
  host = `127.0.0.1:${address.port}`;
  let timer: ReturnType<typeof setTimeout>;
  const expire = () => {
    if (saving) timer = setTimeout(expire, 1000);
    else stop(new ConnectionSetupError("SAP connection setup timed out."));
  };
  timer = setTimeout(expire, setupTimeout);
  const presentation = new AbortController();
  const delivery = Promise.resolve().then(() => present(`http://${host}/start/${token}`, randomUUID(), presentation.signal));
  void delivery.catch(stop);
  try {
    const connection = await result;
    // A save can arrive while the client is still acknowledging the URL.
    void delivery.then(complete => complete?.()).catch(() => undefined).finally(() => presentation.abort());
    return connection;
  } catch (error) {
    presentation.abort();
    throw error;
  } finally {
    clearTimeout(timer);
    controller.abort();
    releaseClient(verified?.client);
    verified = undefined;
    server.close();
    server.closeIdleConnections();
  }
}
