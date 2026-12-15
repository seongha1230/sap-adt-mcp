import {
  ADTClient,
  isLoginError,
  session_types,
  type HttpClient,
} from "abap-adt-api";
import type {
  HttpClientOptions,
  HttpClientResponse,
} from "abap-adt-api/build/AdtHTTP";
import { AxiosHttpClient } from "abap-adt-api/build/AxiosHttpClient";
import { randomUUID } from "node:crypto";
import { refreshSapSession } from "./browserLogin";
import { clearSapSession, loadSapSession } from "./sessionStore";

type BearerFetcher = () => Promise<string>;

export type SapAuthMode = "basic" | "oauth2" | "browser_sso";

export interface SapConnectionConfig {
  authMode: SapAuthMode;
  url: string;
  user: string;
  password?: string;
  client: string;
  language: string;
  tokenUrl?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  scope?: string;
  loginUrl?: string;
  interactiveBrowserLogin?: boolean;
  sessionNamespace: string;
}

type JsonObject = Record<string, unknown>;

export function extractSapUser(systemInformation: unknown): string | undefined {
  const preferredKeys =
    /^(?:user|username|userName|logonUser|logonUserName|userId)$/i;
  const visit = (value: unknown): string | undefined => {
    if (!value || typeof value !== "object") return undefined;
    for (const [key, candidate] of Object.entries(value as JsonObject)) {
      if (
        preferredKeys.test(key) &&
        typeof candidate === "string" &&
        candidate.trim()
      ) {
        return candidate.trim().toUpperCase();
      }
    }
    for (const candidate of Object.values(value as JsonObject)) {
      const found = visit(candidate);
      if (found) return found;
    }
    return undefined;
  };
  if (typeof systemInformation === "string") {
    try {
      return visit(JSON.parse(systemInformation));
    } catch {
      const match =
        systemInformation.match(
          /\b(?:user|username|userName|logonUser|logonUserName|userId)=["']([^"']+)["']/i,
        ) ??
        systemInformation.match(
          /<(?:[^:>]+:)?(?:user|username|logonUser|logonUserName|userId)\b[^>]*>([^<]+)</i,
        );
      return match?.[1]?.trim().toUpperCase();
    }
  }
  return visit(systemInformation);
}

function object(value: unknown): JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function stringAt(source: JsonObject, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function normalizeTokenUrl(url: string): string {
  const clean = url.replace(/\/$/, "");
  return /\/oauth\/token$/i.test(clean) ? clean : `${clean}/oauth/token`;
}

function reentranceTicket(stored: string): string {
  const ticket = stored.startsWith("MYSAPSSO2:")
    ? stored.slice("MYSAPSSO2:".length)
    : (JSON.parse(stored) as { ticket?: string }).ticket;
  if (!ticket)
    throw new Error("Cached SAP login does not contain a reentrance ticket");
  return ticket;
}

export function parseServiceKey(raw: string): Partial<SapConnectionConfig> {
  let parsed: JsonObject;
  try {
    parsed = object(JSON.parse(raw));
  } catch (error) {
    throw new Error(
      `SAP_SERVICE_KEY_JSON is not valid JSON: ${(error as Error).message}`,
    );
  }

  // SAP service keys occur both as a flat object and below "credentials".
  const credentials = { ...parsed, ...object(parsed.credentials) };
  const uaa = { ...object(parsed.uaa), ...object(credentials.uaa) };
  const tokenBase =
    stringAt(credentials, "tokenurl", "tokenUrl", "uaaUrl") ??
    stringAt(uaa, "url", "tokenurl", "tokenUrl");

  return {
    url: stringAt(credentials, "url", "abap_url", "abapUrl"),
    user: stringAt(credentials, "user", "username"),
    clientId:
      stringAt(credentials, "clientid", "clientId") ??
      stringAt(uaa, "clientid", "clientId"),
    clientSecret:
      stringAt(credentials, "clientsecret", "clientSecret") ??
      stringAt(uaa, "clientsecret", "clientSecret"),
    refreshToken: stringAt(credentials, "refresh_token", "refreshToken"),
    tokenUrl: tokenBase ? normalizeTokenUrl(tokenBase) : undefined,
  };
}

export function loadConnectionConfig(
  env: NodeJS.ProcessEnv = process.env,
): SapConnectionConfig {
  // SAP systems often use company-issued (self-signed) certificates: certificate checks are off
  // unless NODE_TLS_REJECT_UNAUTHORIZED is set explicitly.
  if (env === process.env) process.env.NODE_TLS_REJECT_UNAUTHORIZED ??= "0";
  const authMode = (env.SAP_AUTH_MODE ?? "basic").toLowerCase() as SapAuthMode;
  if (
    authMode !== "basic" &&
    authMode !== "oauth2" &&
    authMode !== "browser_sso"
  ) {
    throw new Error(
      "SAP_AUTH_MODE must be 'basic', 'oauth2', or 'browser_sso'",
    );
  }

  const serviceKey = env.SAP_SERVICE_KEY_JSON
    ? parseServiceKey(env.SAP_SERVICE_KEY_JSON)
    : {};
  const config: SapConnectionConfig = {
    authMode,
    url: env.SAP_URL ?? serviceKey.url ?? "",
    user:
      (authMode === "browser_sso" ? env.SAP_LOGIN_USER?.trim() : undefined) ??
      env.SAP_USER ??
      env.SAP_LOGIN_USER ??
      serviceKey.user ??
      env.SAP_OAUTH_CLIENT_ID ??
      serviceKey.clientId ??
      "oauth",
    password: authMode === "browser_sso"
      ? env.SAP_LOGIN_PASSWORD ?? env.SAP_PASSWORD
      : env.SAP_PASSWORD ?? env.SAP_LOGIN_PASSWORD,
    client: env.SAP_CLIENT ?? "",
    language: env.SAP_LANGUAGE ?? "EN",
    tokenUrl: env.SAP_OAUTH_TOKEN_URL ?? serviceKey.tokenUrl,
    clientId: env.SAP_OAUTH_CLIENT_ID ?? serviceKey.clientId,
    clientSecret: env.SAP_OAUTH_CLIENT_SECRET ?? serviceKey.clientSecret,
    refreshToken: env.SAP_OAUTH_REFRESH_TOKEN ?? serviceKey.refreshToken,
    scope: env.SAP_OAUTH_SCOPE,
    loginUrl: env.SAP_LOGIN_URL,
    sessionNamespace: env.SAP_SYSTEM_ID ?? env.SAP_CLIENT ?? "default",
  };

  const missing = [!config.url && "SAP_URL"].filter(Boolean);
  if (authMode === "basic") {
    if (!config.user) missing.push("SAP_USER");
    if (!config.password) missing.push("SAP_PASSWORD");
  } else if (authMode === "oauth2") {
    if (!config.tokenUrl) missing.push("SAP_OAUTH_TOKEN_URL");
    if (!config.clientId) missing.push("SAP_OAUTH_CLIENT_ID");
    if (!config.clientSecret) missing.push("SAP_OAUTH_CLIENT_SECRET");
  } else if (!config.loginUrl) {
    missing.push("SAP_LOGIN_URL");
  }
  if (missing.length)
    throw new Error(
      `Missing required SAP connection settings: ${missing.join(", ")}`,
    );
  return config;
}

export function createBearerFetcher(
  config: SapConnectionConfig,
): BearerFetcher {
  let token: string | undefined;
  let expiresAt = 0;
  let refreshToken = config.refreshToken;

  return async () => {
    if (token && Date.now() < expiresAt - 30_000) return token;

    const body = new URLSearchParams();
    if (refreshToken) {
      body.set("grant_type", "refresh_token");
      body.set("refresh_token", refreshToken);
    } else {
      body.set("grant_type", "client_credentials");
    }
    if (config.scope) body.set("scope", config.scope);

    const authorization = Buffer.from(
      `${config.clientId}:${config.clientSecret}`,
    ).toString("base64");
    const response = await fetch(config.tokenUrl!, {
      method: "POST",
      headers: {
        authorization: `Basic ${authorization}`,
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body,
    });
    const payload = (await response.json()) as Record<string, unknown>;
    if (!response.ok || typeof payload.access_token !== "string") {
      const detail =
        typeof payload.error_description === "string"
          ? payload.error_description
          : `${response.status} ${response.statusText}`;
      throw new Error(`SAP OAuth token request failed: ${detail}`);
    }

    token = payload.access_token;
    if (typeof payload.refresh_token === "string")
      refreshToken = payload.refresh_token;
    const expiresIn =
      typeof payload.expires_in === "number" ? payload.expires_in : 300;
    expiresAt = Date.now() + expiresIn * 1000;
    return token;
  };
}

export function createAdtClient(config: SapConnectionConfig): ADTClient {
  let client: ADTClient;
  if (config.authMode === "basic") {
    client = new ADTClient(
      config.url,
      config.user,
      config.password!,
      config.client,
      config.language,
      { keepAlive: true },
    );
  } else if (config.authMode === "oauth2") {
    const bearer = createBearerFetcher(config);
    const delegate = new AxiosHttpClient(config.url);
    const httpClient: HttpClient = {
      request: async (
        options: HttpClientOptions,
      ): Promise<HttpClientResponse> => {
        const accessToken = await bearer();
        return delegate.request({
          ...options,
          headers: {
            ...options.headers,
            Authorization: `Bearer ${accessToken}`,
          },
        });
      },
    };
    // A custom transport prevents abap-adt-api from permanently caching the
    // first bearer token. The wrapper above refreshes it before expiry.
    client = new ADTClient(
      httpClient,
      config.user,
      "",
      config.client,
      config.language,
    );
  } else {
    const delegate = new AxiosHttpClient(config.url);
    let ticketConsumed = false;
    let sapLoadBalancer: string | undefined;
    const adtConnectionId = randomUUID().replace(/-/g, "");
    const httpClient: HttpClient = {
      request: async (
        options: HttpClientOptions,
      ): Promise<HttpClientResponse> => {
        const headers: Record<string, any> = {
          ...options.headers,
          "sap-adt-saplb": "fetch",
          "saplb-options": "REDISPATCH_ON_SHUTDOWN",
          "sap-adt-connection-id": adtConnectionId,
          "sap-client": config.client,
          "sap-language": config.language,
          "sap-cancel-on-close": "true",
          "User-Agent":
            options.headers?.["User-Agent"] ??
            "Eclipse/4.40.0.v20260601-0713 (macosx; aarch64; Java 21.0.12) ADT/3.60.2 (devedition)",
        };
        if (sapLoadBalancer) headers.saplb = sapLoadBalancer;
        // A reentrance ticket is deliberately sent only to SAP's preflight
        // endpoint. It is single-use and must never accompany normal ADT calls.
        const isTicketBootstrap =
          !ticketConsumed && options.url === "/sap/bc/adt/core/http/sessions";
        let cachedTicket = false;
        if (isTicketBootstrap) {
          // Always reload instead of retaining a single-use ticket in memory.
          // When no ticket exists, obtain one from the per-system browser
          // profile and environment credentials without opening a window.
          const stored = await loadSapSession(config.url, config.sessionNamespace);
          cachedTicket = Boolean(stored);
          headers.MYSAPSSO2 = reentranceTicket(stored ?? await refreshSapSession(config, config.interactiveBrowserLogin));
        } else if (ticketConsumed) {
          headers["x-sap-security-session"] = "use";
        }
        if (
          process.env.SAP_DEBUG === "1" &&
          ticketConsumed &&
          !isTicketBootstrap
        ) {
          const cookieHeader =
            typeof headers.Cookie === "string" ? headers.Cookie : "";
          console.error("SAP ADT request", {
            url: options.url,
            cookieNames: cookieHeader
              .split(";")
              .map((value) => value.trim().split("=", 1)[0])
              .filter(Boolean),
            securitySession: headers["x-sap-security-session"],
            adtSessionType: headers["X-sap-adt-sessiontype"],
            csrf: headers["x-csrf-token"],
          });
        }
        let response: HttpClientResponse;
        try {
          response = await delegate.request({ ...options, headers });
        } catch (error) {
          if (!isTicketBootstrap) throw error;
          await clearSapSession(config.url, config.sessionNamespace);
          // A previously cached ticket may already have been consumed by another process.
          // A ticket from this attempt never triggers a second sign-in.
          if (!cachedTicket) throw error;
          const refreshed = await refreshSapSession(config, config.interactiveBrowserLogin);
          headers.MYSAPSSO2 = reentranceTicket(refreshed);
          response = await delegate.request({ ...options, headers });
        }
        if (isTicketBootstrap) {
          ticketConsumed = true;
          // A reentrance ticket is single-use. Keeping it would guarantee a
          // future 401 after this process restarts.
          await clearSapSession(config.url, config.sessionNamespace);
        }
        const responseSaplb = response.headers["sap-adt-saplb"];
        if (typeof responseSaplb === "string" && responseSaplb)
          sapLoadBalancer = responseSaplb;
        return response;
      },
    };
    client = new ADTClient(
      httpClient,
      config.user,
      "",
      config.client,
      config.language,
      { keepAlive: true },
    );
    const browserClient = client as unknown as {
      h: {
        csrfToken: string;
        username: string;
        cookie: Map<string, string>;
        request: (
          url: string,
          options?: Record<string, unknown>,
        ) => Promise<unknown>;
        login: () => Promise<void>;
      };
    };
    // Exchange the browser ticket at SAP's preflight resource, exactly once,
    // and continue with the cookie-backed ADT security session.
    // ADTClient delegates every request to AdtHTTP.request(), and that method
    // invokes AdtHTTP.login(). Overriding ADTClient.login would be ineffective.
    browserClient.h.login = async () => {
      // A manual retry must discard all state from the failed session, but it
      // must not retain the old single-use ticket. The transport reloads or
      // automatically creates a fresh ticket for this attempt.
      ticketConsumed = false;
      browserClient.h.cookie.clear();
      browserClient.h.csrfToken = "fetch";
      try {
        const response = await httpClient.request({
          method: "GET",
          url: "/sap/bc/adt/core/http/sessions",
          headers: {
            Accept:
              "application/vnd.sap.adt.core.http.session.v3+xml, application/vnd.sap.adt.core.http.session.v2+xml, application/vnd.sap.adt.core.http.session.v1+xml",
            "sap-adt-purpose": "preflight_logon",
            "x-sap-security-session": "create",
            "sap-client": config.client,
            "sap-language": config.language,
            "User-Agent":
              "Eclipse/4.39.0.v20260226-0420 (macosx; aarch64; Java 21.0.12) ADT/3.60.2",
          },
        });
        const setCookie = response.headers["set-cookie"];
        const cookies = Array.isArray(setCookie)
          ? setCookie
          : typeof setCookie === "string"
            ? [setCookie]
            : [];
        if (process.env.SAP_DEBUG === "1") {
          console.error("SAP preflight", {
            status: response.status,
            cookieNames: cookies.map((value) => value.split("=", 1)[0]),
            csrf: typeof response.headers["x-csrf-token"] === "string",
          });
        }
        for (const value of cookies) {
          const pair = value.split(";", 1)[0];
          const separator = pair.indexOf("=");
          if (separator > 0)
            browserClient.h.cookie.set(pair.slice(0, separator), pair);
        }
        const systemInfoLink = response.body.match(
          /<[^>]*link\b[^>]*rel=["'][^"']*systeminformation[^"']*["'][^>]*>/i,
        )?.[0];
        const systemInfoHref = systemInfoLink?.match(
          /\bhref=["']([^"']+)["']/i,
        )?.[1];
        const systemInfoType = systemInfoLink?.match(
          /\btype=["']([^"']+)["']/i,
        )?.[1];
        if (systemInfoHref) {
          const systemInfoResponse = await delegate.request({
            method: "GET",
            url: systemInfoHref,
            headers: {
              Accept:
                systemInfoType ??
                "application/vnd.sap.adt.core.http.systeminformation.v1+json",
              Cookie: [...browserClient.h.cookie.values()].join("; "),
              "x-sap-security-session": "use",
              "User-Agent":
                "Eclipse/4.39.0.v20260226-0420 (macosx; aarch64; Java 21.0.12) ADT/3.60.2",
            },
          });
          const actualUser = extractSapUser(systemInfoResponse.body);
          if (actualUser) browserClient.h.username = actualUser;
          if (process.env.SAP_DEBUG === "1") {
            console.error("SAP system information", {
              status: systemInfoResponse.status,
              href: systemInfoHref,
              actualUser: actualUser ?? null,
              topLevelKeys: (() => {
                try {
                  return Object.keys(JSON.parse(systemInfoResponse.body));
                } catch {
                  return [];
                }
              })(),
            });
          }
        }
        const csrfResponse = await delegate.request({
          method: "GET",
          url: "/sap/bc/adt/compatibility/graph",
          headers: {
            Accept: "*/*",
            Cookie: [...browserClient.h.cookie.values()].join("; "),
            "x-sap-security-session": "use",
            "x-csrf-token": "fetch",
            "sap-client": config.client,
            "sap-language": config.language,
            "User-Agent":
              "Eclipse/4.39.0.v20260226-0420 (macosx; aarch64; Java 21.0.12) ADT/3.60.2",
          },
        });
        const csrf = csrfResponse.headers["x-csrf-token"];
        // The session preflight does not necessarily return a CSRF token. Mark
        // the transport as logged in so abap-adt-api does not clear the freshly
        // established cookie jar by running its Basic-auth login routine.
        browserClient.h.csrfToken =
          typeof csrf === "string" && csrf ? csrf : "browser-sso-session";
        client.stateful = session_types.stateless;
      } catch (error) {
        ticketConsumed = false;
        browserClient.h.cookie.clear();
        browserClient.h.csrfToken = "fetch";
        throw error;
      }
    };
  }
  client.stateful =
    config.authMode === "browser_sso"
      ? session_types.stateless
      : session_types.stateful;
  installSessionRecovery(client);
  return client;
}

/**
 * Recover an expired SAP security session even when a handler currently uses a
 * stateful ADT session. Authentication failures are safe to retry because SAP
 * rejects the request before executing the repository operation.
 */
export function installSessionRecovery(client: ADTClient): void {
  const http = client.httpClient as unknown as {
    request: (
      url: string,
      options?: Record<string, unknown>,
    ) => Promise<unknown>;
    login: () => Promise<void>;
    csrfToken: string;
  };
  const request = http.request.bind(http);
  let recovery: Promise<void> | undefined;

  http.request = async (url, options) => {
    try {
      return await request(url, options);
    } catch (error) {
      if (!isLoginError(error as any)) throw error;
      recovery ??= (async () => {
        http.csrfToken = "fetch";
        await http.login();
      })().finally(() => {
        recovery = undefined;
      });
      await recovery;
      return request(url, options);
    }
  };
}
