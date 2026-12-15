import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { SapConnectionConfig } from "./connection";
import { clearSapSession } from "./sessionStore";
import { sapUrl } from "./sapDestinations";
import { withProfileLock } from "./profileLock";

export interface SecretStore {
  get(id: string): Promise<string | undefined>;
  set(id: string, password: string): Promise<void>;
  delete(id: string): Promise<void>;
}

const service = "sap-adt-mcp";

function run(
  command: string,
  args: string[],
  input = "",
  isMissing: (code: number | null, hasDiagnostics: boolean) => boolean = () => false,
): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, timeout: 30_000 });
    let output = "";
    let hasDiagnostics = false;
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { output += chunk; });
    child.stderr.on("data", () => { hasDiagnostics = true; });
    child.stdin.on("error", () => undefined);
    child.on("error", () => reject(new Error("The operating system credential store is unavailable.")));
    child.on("close", code => {
      if (code === 0) resolve(output.trim());
      else if (isMissing(code, hasDiagnostics)) resolve(undefined);
      else reject(new Error("The operating system credential store operation failed."));
    });
    child.stdin.end(input);
  });
}

// PasswordVault uses Windows Credential Manager's per-user Credential Locker.
// The script is fixed. The operation, identifier and value arrive on stdin.
const windowsVault = `
$ErrorActionPreference = 'Stop'
$operation = [Console]::ReadLine()
$id = [Console]::ReadLine()
[void][Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime]
[void][Windows.Security.Credentials.PasswordCredential,Windows.Security.Credentials,ContentType=WindowsRuntime]
$vault = [Windows.Security.Credentials.PasswordVault]::new()
if ($operation -eq 'set') {
  $value = [Console]::ReadLine()
  $vault.Add([Windows.Security.Credentials.PasswordCredential]::new('sap-adt-mcp', $id, $value))
} else {
  try { $credential = $vault.Retrieve('sap-adt-mcp', $id) }
  catch {
    if ($_.Exception.HResult -eq -2147023728) { exit 0 }
    throw
  }
  if ($operation -eq 'get') {
    $credential.RetrievePassword()
    [Console]::Write($credential.Password)
  } else { $vault.Remove($credential) }
}
`;

export function operatingSystemSecrets(platform = process.platform): SecretStore {
  async function operation(action: "get" | "set" | "delete", id: string, value = ""): Promise<string | undefined> {
    if (!/^[a-f\d-]{36}$/.test(id)) throw new Error("Invalid stored connection identifier.");
    if (platform === "darwin") {
      const account = ["-s", service, "-a", id];
      if (action === "get") return run("/usr/bin/security", ["find-generic-password", ...account, "-w"], "", code => code === 44);
      if (action === "delete") return run("/usr/bin/security", ["delete-generic-password", ...account]);
      await run("/usr/bin/security", ["-i"], `add-generic-password ${account.join(" ")} -w ${value}\n`);
      return await operation("get", id) === value ? "" : undefined;
    }
    if (platform === "win32") {
      return run("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand",
        Buffer.from(windowsVault, "utf16le").toString("base64")], `${action}\n${id}\n${value}\n`);
    }
    if (platform === "linux") {
      const attributes = ["application", service, "connection", id];
      if (action === "get") return run("secret-tool", ["lookup", ...attributes], "",
        (code, hasDiagnostics) => code === 1 && !hasDiagnostics);
      if (action === "delete") return run("secret-tool", ["clear", ...attributes]);
      return run("secret-tool", ["store", "--label=SAP ADT MCP connection", ...attributes], value);
    }
    throw new Error("The operating system credential store is unsupported on this platform.");
  }

  return {
    async get(id) {
      const value = await operation("get", id);
      return value ? Buffer.from(value, "base64").toString("utf8") : undefined;
    },
    async set(id, password) {
      if (await operation("set", id, Buffer.from(password, "utf8").toString("base64")) === undefined) {
        throw new Error("The operating system credential store could not save the password.");
      }
    },
    async delete(id) {
      if (await operation("get", id) && await operation("delete", id) === undefined) {
        throw new Error("The operating system credential store could not remove the password.");
      }
    },
  };
}

function configDirectory(): string {
  const home = os.homedir();
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support", service);
  if (process.platform === "win32") return path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), service);
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), service);
}

type StoredConnection = Pick<SapConnectionConfig, "url" | "client" | "user" | "language" | "loginUrl" | "sessionNamespace"> & {
  authMode: "basic" | "browser_sso";
  secretId?: string;
  label?: string;
};

type Profile = { id: string; connection: StoredConnection };
type StoredProfiles = { activeId: string; profiles: Profile[] };

export class ConnectionStore {
  private readonly file: string;

  constructor(private readonly directory = configDirectory(), private readonly secrets = operatingSystemSecrets()) {
    this.file = path.join(directory, "connection.json");
  }

  private async read(): Promise<StoredProfiles | undefined> {
    try {
      const value = JSON.parse(await fs.readFile(this.file, "utf8"));
      const data: StoredProfiles = Array.isArray(value.profiles) ? value
        : { activeId: "legacy", profiles: [{ id: "legacy", connection: value }] };
      const ids = new Set(data.profiles.map(profile => profile.id));
      if (!ids.has(data.activeId) || ids.size !== data.profiles.length) throw new Error();
      for (const { id, connection: row } of data.profiles) {
        if (typeof id !== "string" ||
            (row.authMode !== "basic" && row.authMode !== "browser_sso") ||
            typeof row.url !== "string" || typeof row.user !== "string" ||
            typeof row.client !== "string" || typeof row.language !== "string" ||
            typeof row.sessionNamespace !== "string" ||
            (row.label !== undefined && typeof row.label !== "string") ||
            ((row.authMode === "basic" || row.secretId !== undefined) && !/^[a-f\d-]{36}$/.test(row.secretId ?? "")) ||
            (row.authMode === "browser_sso" && !row.loginUrl)) throw new Error();
        sapUrl(row.url);
        if (row.loginUrl) sapUrl(row.loginUrl);
      }
      return data;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw new Error("Could not read the saved SAP connection.");
    }
  }

  async list() {
    const data = await this.read();
    return data?.profiles.map(({ id, connection }) => ({
      id, label: connection.label || new URL(connection.url).host,
      url: connection.url, client: connection.client,
      cloud: connection.authMode === "browser_sso", active: id === data.activeId,
    })) ?? [];
  }

  async details(id: string) {
    const data = await this.read();
    const row = data?.profiles.find(profile => profile.id === id)?.connection;
    if (!row) return undefined;
    return {
      label: row.label ?? "",
      cloud: row.authMode === "browser_sso",
      url: row.url,
      loginUrl: row.loginUrl,
      client: row.client,
      user: row.user === "oauth" && row.authMode === "browser_sso" && !row.secretId ? "" : row.user,
      language: row.language,
      systemId: row.authMode === "basic" ? row.sessionNamespace : "",
    };
  }

  private async credentials(row: StoredConnection): Promise<SapConnectionConfig | undefined> {
    const { secretId, label: _label, ...connection } = row;
    const password = secretId ? await this.secrets.get(secretId) : undefined;
    if (secretId && !password) return undefined;
    return { ...connection, password, interactiveBrowserLogin: row.authMode === "browser_sso" && !secretId };
  }

  async load(id?: string): Promise<SapConnectionConfig | undefined> {
    if (!await this.read()) return undefined;
    return withProfileLock(this.file, async () => {
      const data = await this.read();
      const row = data?.profiles.find(profile => profile.id === (id ?? data.activeId))?.connection;
      return row && this.credentials(row);
    });
  }

  async activate(id: string): Promise<SapConnectionConfig | undefined> {
    if (!await this.read()) return undefined;
    return withProfileLock(this.file, async () => {
      const data = await this.read();
      const row = data?.profiles.find(profile => profile.id === id)?.connection;
      if (!data || !row) return undefined;
      const config = await this.credentials(row);
      if (config && data.activeId !== id) await this.write({ ...data, activeId: id });
      return config;
    });
  }

  async save(config: SapConnectionConfig, label?: string, editId?: string): Promise<void> {
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    await withProfileLock(this.file, async () => {
      const { authMode, url, client, user, language, loginUrl, sessionNamespace, password } = config;
      if (authMode === "oauth2" || (authMode === "basic" && !password)) throw new Error("Invalid connection to save.");
      const data = await this.read();
      const previous = editId
        ? data?.profiles.find(profile => profile.id === editId)
        : data?.profiles.find(({ connection }) =>
          connection.url === url && connection.client === client && connection.authMode === authMode &&
          connection.user === user && connection.sessionNamespace === sessionNamespace);
      if (editId && !previous) throw new Error("The connection to edit no longer exists.");
      const id = previous?.id ?? randomUUID();
      const secretId = password ? randomUUID() : undefined;
      const row: StoredConnection = { authMode, url, client, user, language, loginUrl, sessionNamespace, secretId, label };
      try {
        if (secretId) await this.secrets.set(secretId, password!);
        const profiles = [...(data?.profiles ?? []).filter(profile => profile.id !== id), { id, connection: row }];
        await this.write({ activeId: id, profiles });
      } catch {
        if (secretId) await this.secrets.delete(secretId).catch(() => undefined);
        throw new Error("Could not save the SAP connection. Check the OS credential store and settings folder.");
      }
      if (previous?.connection.secretId) await this.secrets.delete(previous.connection.secretId);
    });
  }

  private async write(data: StoredProfiles): Promise<void> {
    const temporaryFile = path.join(this.directory, `connection-${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporaryFile, JSON.stringify(data, null, 2), { mode: 0o600, flag: "wx" });
      await fs.rename(temporaryFile, this.file);
    } finally {
      await fs.rm(temporaryFile, { force: true }).catch(() => undefined);
    }
  }

  async clear(): Promise<void> {
    if (!await this.read()) return;
    await withProfileLock(this.file, async () => {
      const data = await this.read();
      const row = data?.profiles.find(profile => profile.id === data.activeId)?.connection;
      if (!row || !data) return;
      if (row.secretId) await this.secrets.delete(row.secretId);
      if (row.authMode === "browser_sso") await clearSapSession(row.url, row.sessionNamespace);
      const profiles = data.profiles.filter(profile => profile.id !== data.activeId);
      const next = profiles[profiles.length - 1];
      if (next) await this.write({ activeId: next.id, profiles });
      else await fs.rm(this.file, { force: true });
    });
  }
}
