import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import http from "node:http";
import type { ADTClient } from "abap-adt-api";
import { SapLoginStopped } from "./browserLogin";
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
  const language = field("language").trim();
  const password = field("password");
  const sessionNamespace = kind === "cloud" ? randomUUID() : field("systemId").trim() || client || "default";
  if (!["on-premise", "cloud"].includes(kind) || (client && !/^\d{3}$/.test(client)) ||
      (!user || !password)) {
    throw new ConnectionSetupError("SAP 연결 유형을 선택하고 연결 정보를 확인해 주세요.");
  }
  let target: URL;
  let loginUrl: string | undefined;
  try {
    let address = field("url").trim();
    if (kind === "cloud") {
      if (/^my\d+$/i.test(address)) address += ".s4hana.cloud.sap";
      if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(address)) address = `https://${address}`;
    }
    // ADT uses the tenant origin, including when a Fiori URL is pasted.
    const parsed = new URL(address);
    target = kind === "cloud" && !parsed.username && !parsed.password ? sapUrl(parsed.origin) : sapUrl(address);
    if (kind === "cloud") {
      const defaultLogin = new URL("/ui", target.origin);
      const tenant = target.hostname.match(/^([a-z0-9-]+?)(?:-api)?\.(s4hana\.cloud\.sap|s4hana\.ondemand\.com)$/i);
      if (tenant) {
        defaultLogin.hostname = `${tenant[1]}.${tenant[2]}`;
        target.hostname = `${tenant[1]}-api.${tenant[2]}`;
      }
      if (!target.hostname.includes(".")) throw new Error();
      const login = sapUrl(field("loginUrl").trim() || defaultLogin.href);
      if (target.protocol !== "https:" || login.protocol !== "https:") throw new Error();
      loginUrl = login.href;
    }
  } catch {
    throw new ConnectionSetupError("올바른 SAP URL을 입력해 주세요. Public Cloud에는 HTTPS가 필요합니다.");
  }
  return {
    url: target.origin, client, language: /^[a-z]{2}$/i.test(language) ? language.toUpperCase() : "EN",
    sessionNamespace, user, password,
    ...(kind === "cloud" ? { authMode: "browser_sso", loginUrl }
      : { authMode: "basic" }),
  };
}

export async function checkSapConnection(config: SapConnectionConfig, signal: AbortSignal): Promise<ADTClient | undefined> {
  if (config.authMode === "browser_sso") {
    try {
      if (!config.client) {
        try {
          const url = new URL("/sap/bc/adt/discovery", config.url);
          const response = await fetch(url, { redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]) });
          config.client = response.headers.get("www-authenticate")?.match(/\[[A-Z0-9]{3}\/(\d{3})\]/i)?.[1] ?? "";
          await response.body?.cancel();
        } catch {
          // Some tenants omit the realm or only return it on their internal network.
        }
      }
      signal.throwIfAborted();
      const client = createAdtClient(config);
      try {
        await client.login();
        return client;
      } catch (error) {
        releaseClient(client);
        throw error;
      }
    } catch (error) {
      if (error instanceof SapLoginStopped) {
        throw new ConnectionSetupError(error.message);
      }
      throw new ConnectionSetupError("SAP SSO 로그인에 실패했습니다. SAP 주소와 SSO 로그인 URL을 확인해 주세요.");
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
      if (response.status === 401) throw new ConnectionSetupError("SAP에서 로그인 정보를 거부했습니다. 사용자 ID와 비밀번호를 확인해 주세요. (HTTP 401)");
      throw new ConnectionSetupError(`SAP ADT 연결 확인에 실패했습니다 (HTTP ${response.status}).`);
    }
    if (!await isDiscovery(response)) {
      throw new ConnectionSetupError("이 SAP 주소에서 ADT 서비스 정보를 찾을 수 없습니다.");
    }
  } catch (error) {
    if (error instanceof ConnectionSetupError) throw error;
    throw new ConnectionSetupError("SAP ADT에 접속할 수 없습니다. URL과 네트워크, TLS 인증서를 확인해 주세요.");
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

export type SavedConnections<T> = {
  list: () => Promise<{ id: string; label: string; url: string; client: string; cloud: boolean; active: boolean }[]>;
  details: (id: string) => Promise<{
    label: string; cloud: boolean; url: string; loginUrl?: string;
    client: string; user: string; language: string; systemId: string;
  } | undefined>;
  activate: (id: string) => Promise<T>;
};

export async function runConnectWizard<T>(
  present: Present,
  save: (config: SapConnectionConfig, client?: ADTClient, label?: string, editId?: string) => Promise<T>,
  discover = discoverSapDestinations,
  check = checkSapConnection,
  saved?: SavedConnections<T>,
): Promise<T> {
  const token = randomBytes(32).toString("hex");
  const session = randomBytes(32).toString("hex");
  const cookie = `sap-adt-setup-${randomBytes(8).toString("hex")}=${session}`;
  const controller = new AbortController();
  let host: string;
  let usedToken = false;
  let busy = false;
  let verified: { config: SapConnectionConfig; client?: ADTClient; label?: string; editId?: string } | undefined;
  let saving = false;
  let finish!: (connection: T) => void;
  let stop!: (error: unknown) => void;
  const result = new Promise<T>((resolve, reject) => { finish = resolve; stop = reject; });
  const server = http.createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: "연결 설정 요청이 올바르지 않습니다." }));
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
    if (req.headers.host !== host || controller.signal.aborted) return json(404, { message: "연결 설정 시간이 만료됐습니다." });
    if (req.method === "GET" && req.url === `/start/${token}` && !usedToken) {
      usedToken = true;
      res.writeHead(303, {
        Location: "/",
        "Set-Cookie": `${cookie}; HttpOnly; SameSite=Lax; Max-Age=600; Path=/`,
      }).end();
      return;
    }
    if (!req.headers.cookie?.split(/;\s*/).includes(cookie)) {
      return json(404, { message: "설정 링크가 잘못됐거나 이미 사용됐습니다." });
    }
    if (req.method === "GET") {
      if (req.url === "/") return send(200, connectHtml, "text/html");
      if (req.url === "/setup.js") return send(200, connectScript, "text/javascript");
      if (req.url === "/style.css") return send(200, connectStyle, "text/css");
      if (req.url === "/connections") return json(200, { connections: await saved?.list() ?? [] });
      if (req.url === "/systems") return json(200, { systems: await discover() });
      return json(404, { message: "페이지를 찾을 수 없습니다." });
    }
    if (req.method !== "POST" || req.headers.origin !== `http://${host}` ||
        req.headers["content-type"] !== "application/json") {
      return json(403, { message: "설정 페이지에서 요청을 다시 보내 주세요." });
    }
    if (req.url === "/cancel" && !saving) {
      json(200, {});
      stop(new ConnectionSetupError("SAP connection setup was cancelled."));
      return;
    }
    if (busy) return json(409, { message: "다른 연결 작업을 진행 중입니다." });
    busy = true;
    try {
      if (req.url === "/check" || req.url === "/activate" || req.url === "/connection-details") {
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 16_384) throw new ConnectionSetupError("연결 정보가 너무 깁니다.");
        }
        const data = JSON.parse(body);
        if (req.url !== "/check") {
          if (!saved || typeof data.id !== "string") return json(400, { message: "저장된 연결을 선택해 주세요." });
          if (req.url === "/connection-details") {
            const details = await saved.details(data.id);
            return details ? json(200, details) : json(404, { message: "저장된 연결을 찾을 수 없습니다." });
          }
          saving = true;
          const connection = await saved.activate(data.id);
          json(200, {});
          finish(connection);
          return;
        }
        releaseClient(verified?.client);
        verified = undefined;
        const editId = typeof data.editId === "string" && data.editId ? data.editId : undefined;
        if (editId && !await saved?.details(editId)) {
          return json(404, { message: "수정할 연결을 찾을 수 없습니다." });
        }
        const config = connectionFromForm(data);
        const client = await check(config, controller.signal);
        if (controller.signal.aborted) {
          releaseClient(client);
          return;
        }
        const label = typeof data.label === "string" ? data.label.trim().slice(0, 80) || undefined : undefined;
        verified = { config, client, label, editId };
        return json(200, {});
      }
      if (req.url === "/save" && verified) {
        saving = true;
        const connection = await save(verified.config, verified.client, verified.label, verified.editId);
        verified = undefined;
        json(200, {});
        finish(connection);
        return;
      }
      return json(400, { message: "저장하기 전에 연결을 확인해 주세요." });
    } catch (error) {
      return json(400, { message: error instanceof ConnectionSetupError ? error.message : "설정을 완료하지 못했습니다. 연결 정보와 자격 증명 저장소를 확인해 주세요." });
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
