import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface SapDestination {
  label: string;
  url: string;
  client: string;
  systemId: string;
  cloud: boolean;
  user?: string;
  language?: string;
  sources?: ("eclipse" | "vscode")[];
}

export function sapUrl(value: string): URL {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("Enter an HTTP or HTTPS URL without credentials, a query or a fragment.");
  }
  return url;
}

function xmlValue(value: string): string {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
    if (!entity.startsWith("#")) return entities[entity] ?? match;
    const code = entity.startsWith("#x") ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

function xmlRows(xml: string, tag: string): Record<string, string>[] {
  const clean = xml.replace(/<!--[\s\S]*?-->/g, "");
  return Array.from(clean.matchAll(new RegExp(`<(?:[\\w-]+:)?${tag}\\b((?:"[^"]*"|'[^']*'|[^'">])*)>`, "gi")), ([, attributes]) =>
    Object.fromEntries(Array.from(attributes.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),
      ([, key, double, single]) => [key.toLowerCase(), xmlValue(double ?? single)])));
}

function destination(label: string, address: string, client = "", systemId = ""): SapDestination | undefined {
  try {
    const url = sapUrl(address);
    return { label: label || url.hostname, url: url.origin, client, systemId, cloud: /\.(?:cloud\.sap|(?:s4)?hana\.ondemand\.com)$/i.test(url.hostname) };
  } catch {
    return undefined;
  }
}

export function parseLandscape(xml: string) {
  const systems: SapDestination[] = [];
  const messageHosts = new Map(xmlRows(xml, "Messageserver").map(row => [row.uuid, row.host]));
  for (const row of xmlRows(xml, "Service")) {
    if (row.type && row.type.toLowerCase() !== "sapgui") continue;
    const address = row.msid ? messageHosts.get(row.msid) : row.server;
    const server = address?.match(/^([\w.-]+)(?::(\d{2,5}))?$/);
    const instance = row.sysnr || (server?.[2]?.startsWith("32") ? server[2].slice(2) : server?.[2]);
    if (!server && !row.url) continue;
    const httpsPort = /^\d{2}$/.test(instance ?? "") ? `:443${instance}` : "";
    const entry = destination(row.name || row.systemid || server?.[1] || row.url,
      row.url || `https://${server![1]}${httpsPort}`, row.client, row.systemid);
    if (entry) systems.push({ ...entry, cloud: false });
  }
  return { systems, includes: xmlRows(xml, "Include").map(row => row.url).filter(Boolean) };
}

export function parseSaplogonIni(input: string): SapDestination[] {
  const sections = new Map<string, Map<string, string>>();
  let section: Map<string, string> | undefined;
  for (const line of input.split(/\r?\n/)) {
    const group = line.match(/^\s*\[([^\]]+)\]/);
    if (group) {
      section = new Map();
      sections.set(group[1].toLowerCase(), section);
      continue;
    }
    const item = line.match(/^\s*item(\d+)\s*=\s*(.*?)\s*$/i);
    if (item) section?.set(item[1], item[2]);
  }
  const entries: SapDestination[] = [];
  for (const [id, label] of sections.get("description") ?? []) {
    const message = sections.get("msgserver")?.get(id);
    const host = message || sections.get("server")?.get(id);
    if (!host || !/^[\w.-]+$/.test(host)) continue;
    const instance = sections.get("database")?.get(id) ?? "";
    const port = !message && /^\d{2}$/.test(instance) ? `:443${instance}` : "";
    const entry = destination(label || host, `https://${host}${port}`, "", sections.get("mssysname")?.get(id));
    if (entry) entries.push({ ...entry, cloud: false });
  }
  return entries;
}

function javaProperties(input: string): Record<string, string> {
  const decode = (value: string) => value.replace(/\\(?:u([\da-f]{4})|(.))/gi, (_, hex, char) =>
    hex ? String.fromCharCode(parseInt(hex, 16)) : ({ n: "\n", r: "\r", t: "\t" }[char as string] ?? char));
  const values: Record<string, string> = Object.create(null);
  for (const line of input.replace(/\\\r?\n[ \t]*/g, "").split(/\r?\n/)) {
    if (/^\s*[#!]/.test(line)) continue;
    const match = /^\s*((?:\\.|[^=:\s\\])+)[ \t]*[=:]?[ \t]*(.*)$/.exec(line);
    if (match) values[decode(match[1])] = decode(match[2]);
  }
  return values;
}

function adtDestination(fields: Record<string, unknown>, id: unknown, source: "eclipse" | "vscode"): SapDestination | undefined {
  const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
  const client = text(fields.client);
  const systemId = (text(fields.systemId) || (source === "vscode" ? text(id) : "")).toUpperCase();
  const url = text(fields.systemUrl);
  const entry = destination(text(id) || systemId, url, /^\d{3}$/.test(client) ? client : "", systemId);
  if (!entry) return undefined;
  const user = text(fields.user);
  const language = text(fields.language);
  if (user && !/pass|secret|token|ticket|cookie|key/i.test(user)) entry.user = user;
  if (/^[a-z]{2}$/i.test(language)) entry.language = language.toUpperCase();
  entry.sources = [source];
  return entry;
}

export function parseAdtDestination(input: string, project: string): SapDestination | undefined {
  const row = javaProperties(input);
  return adtDestination(row, row.id || project, "eclipse");
}

function parseVsCodeDestinations(input: string): SapDestination[] {
  try {
    const data = JSON.parse(input);
    if (!Array.isArray(data?.destinations)) return [];
    return data.destinations.slice(0, 200).flatMap((row: { id?: unknown; properties?: Record<string, unknown> } | null) => {
      if (!row?.properties || typeof row.properties !== "object") return [];
      const entry = adtDestination(row.properties, row.id, "vscode");
      return entry ? [entry] : [];
    });
  } catch {
    return [];
  }
}

function mergeAdtDestinations(rows: SapDestination[]): SapDestination[] {
  const unique = new Map<string, SapDestination>();
  for (const row of rows) {
    const key = JSON.stringify([row.url.toLowerCase(), row.client, row.user?.toUpperCase() ?? "", row.language ?? ""]);
    const known = unique.get(key);
    if (!known) {
      unique.set(key, row);
      continue;
    }
    known.sources = [...new Set([...known.sources ?? [], ...row.sources ?? []])];
    if (row.sources?.includes("eclipse") && !known.label.split(", ").includes(row.label)) known.label += `, ${row.label}`;
  }
  const list = [...unique.values()];
  const fullerByUrl = new Map<string, SapDestination[]>();
  for (const row of list) {
    if (!row.client && !row.user) continue;
    const matching = fullerByUrl.get(row.url) ?? [];
    matching.push(row);
    fullerByUrl.set(row.url, matching);
  }
  return list.filter(row => {
    const fuller = fullerByUrl.get(row.url);
    if (row.client || row.user || !fuller) return true;
    for (const other of fuller) other.sources = [...new Set([...other.sources ?? [], ...row.sources ?? []])];
    return false;
  }).sort((a, b) => Number(b.cloud) - Number(a.cloud) || a.label.localeCompare(b.label));
}

export function landscapeFiles(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv): string[] {
  const join = platform === "win32" ? path.win32.join : path.posix.join;
  const directory = platform === "win32"
    ? join(env.APPDATA || join(home, "AppData", "Roaming"), "SAP", "Common")
    : platform === "darwin" ? join(home, "Library", "Preferences", "SAP") : join(home, ".SAPGUI");
  const files = ["SAPUILandscape.xml", "SAPUILandscapeGlobal.xml", "SAPGUILandscape.xml", "SAPGUILandscapeGlobal.xml"]
    .map(name => join(directory, name));
  if (platform === "win32") files.push(join(directory, "saplogon.ini"), join(env.WINDIR ?? "C:\\Windows", "saplogon.ini"));
  return files;
}

async function readSmall(file: string): Promise<string> {
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 4_000_000) return "";
    const data = await fs.readFile(file);
    return data[0] === 0xff && data[1] === 0xfe ? data.toString("utf16le").slice(1) : data.toString("utf8").replace(/^\uFEFF/, "");
  } catch {
    return "";
  }
}

async function directories(dir: string): Promise<string[]> {
  return (await fs.readdir(dir, { withFileTypes: true }).catch(() => []))
    .filter(entry => entry.isDirectory()).slice(0, 200).map(entry => path.join(dir, entry.name));
}

export async function discoverSapDestinations(
  home = os.homedir(),
  env: NodeJS.ProcessEnv = process.env,
  applications = "/Applications",
): Promise<SapDestination[]> {
  const systems: SapDestination[] = [];
  const visited = new Set<string>();
  async function readLandscape(file: string, depth: number) {
    if (depth > 5 || visited.size >= 50 || visited.has(file) || file.startsWith("\\\\")) return;
    visited.add(file);
    const content = await readSmall(file);
    if (/\.ini$/i.test(file)) {
      systems.push(...parseSaplogonIni(content));
      return;
    }
    const { systems: entries, includes } = parseLandscape(content);
    systems.push(...entries);
    for (const include of includes) {
      try {
        if (include.startsWith("file:")) await readLandscape(fileURLToPath(include), depth + 1);
        else if (!/^[\w+.-]+:\/\//.test(include) && !include.startsWith("//")) {
          await readLandscape(path.resolve(path.dirname(file), include), depth + 1);
        }
      } catch {
        // A malformed include does not invalidate the local file.
      }
    }
  }
  const files = landscapeFiles(process.platform, home, env);
  if (env.SAPLOGON_LANDSCAPE_FILE) files.unshift(env.SAPLOGON_LANDSCAPE_FILE);
  for (const file of files) await readLandscape(file, 0);

  const workspaces = new Set([path.join(home, "workspace"), path.join(home, "eclipse-workspace")]);
  const configs = (await directories(path.join(home, ".eclipse"))).map(dir => path.join(dir, "configuration"));
  if (process.platform === "darwin" && applications) {
    for (const app of await directories(applications)) {
      if (/eclipse|sap/i.test(path.basename(app)) && app.endsWith(".app")) configs.push(path.join(app, "Contents", "Eclipse", "configuration"));
    }
  }
  if (env.ECLIPSE_HOME) configs.push(path.join(env.ECLIPSE_HOME, "configuration"));
  if (env.SAP_ADT_WORKSPACE) workspaces.add(env.SAP_ADT_WORKSPACE);
  for (const config of configs) {
    const prefs = javaProperties(await readSmall(path.join(config, ".settings", "org.eclipse.ui.ide.prefs")));
    for (const workspace of (prefs.RECENT_WORKSPACES ?? "").split("\n")) {
      const directory = workspace.trim();
      if (path.isAbsolute(directory)) workspaces.add(directory);
    }
  }
  const adt = [];
  for (const workspace of [...workspaces].slice(0, 100)) {
    const cache = path.join(workspace, ".metadata", ".plugins", "org.eclipse.core.resources.semantic", ".cache");
    for (const project of await directories(cache)) {
      const entry = parseAdtDestination(await readSmall(path.join(project, ".destination.http.properties")), path.basename(project));
      if (entry) adt.push(entry);
    }
  }
  adt.push(...parseVsCodeDestinations(await readSmall(path.join(home, ".adtls", "destinations.json"))));
  return [...mergeAdtDestinations(adt), ...new Map(systems.map(entry => [
    JSON.stringify([entry.url, entry.client, entry.systemId]), entry,
  ])).values()];
}
