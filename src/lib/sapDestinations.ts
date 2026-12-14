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
    return { label, url: url.origin, client, systemId, cloud: /\.(?:cloud\.sap|hana\.ondemand\.com)$/i.test(url.hostname) };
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
    if (entry) systems.push(entry);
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
    if (entry) entries.push(entry);
  }
  return entries;
}

function javaProperties(input: string): Record<string, string> {
  return Object.fromEntries(Array.from(input.replace(/\\\r?\n[ \t]*/g, "").matchAll(/^\s*([^#!\s:=]+)\s*[:=]\s*([^\r\n]*)/gm),
    ([, key, value]) => [key, value.replace(/\\(?:u([\da-f]{4})|(.))/gi, (_, hex, char) =>
      hex ? String.fromCharCode(parseInt(hex, 16)) : ({ n: "\n", r: "\r", t: "\t" }[char as string] ?? char))]));
}

export function parseAdtDestination(input: string, project: string): SapDestination | undefined {
  const row = javaProperties(input);
  return destination(row.id || project, row.systemUrl, row.client, row.systemId);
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
    .filter(entry => entry.isDirectory()).slice(0, 100).map(entry => path.join(dir, entry.name));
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
      if (/eclipse|sap/i.test(path.basename(app))) configs.push(path.join(app, "Contents", "Eclipse", "configuration"));
    }
  }
  if (env.ECLIPSE_HOME) configs.push(path.join(env.ECLIPSE_HOME, "configuration"));
  if (env.SAP_ADT_WORKSPACE) workspaces.add(env.SAP_ADT_WORKSPACE);
  for (const config of configs) {
    const prefs = javaProperties(await readSmall(path.join(config, ".settings", "org.eclipse.ui.ide.prefs")));
    for (const workspace of (prefs.RECENT_WORKSPACES ?? "").split("\n")) {
      if (path.isAbsolute(workspace)) workspaces.add(workspace);
    }
  }
  for (const workspace of [...workspaces].slice(0, 100)) {
    const cache = path.join(workspace, ".metadata", ".plugins", "org.eclipse.core.resources.semantic", ".cache");
    for (const project of await directories(cache)) {
      const entry = parseAdtDestination(await readSmall(path.join(project, ".destination.http.properties")), path.basename(project));
      if (entry) systems.push(entry);
    }
  }
  return [...new Map(systems.map(entry => [`${entry.url}|${entry.client}|${entry.systemId}`, entry])).values()];
}
