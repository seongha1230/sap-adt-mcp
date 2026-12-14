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
};

export class ConnectionStore {
  private readonly file: string;

  constructor(private readonly directory = configDirectory(), private readonly secrets = operatingSystemSecrets()) {
    this.file = path.join(directory, "connection.json");
  }

  private async read(): Promise<StoredConnection | undefined> {
    try {
      const row = JSON.parse(await fs.readFile(this.file, "utf8")) as StoredConnection;
      if ((row.authMode !== "basic" && row.authMode !== "browser_sso") ||
          typeof row.url !== "string" || typeof row.user !== "string" ||
          typeof row.client !== "string" || typeof row.language !== "string" ||
          typeof row.sessionNamespace !== "string" ||
          (row.authMode === "basic" && !/^[a-f\d-]{36}$/.test(row.secretId ?? "")) ||
          (row.authMode === "browser_sso" && !row.loginUrl)) {
        throw new Error("Invalid saved SAP connection.");
      }
      sapUrl(row.url);
      if (row.loginUrl) sapUrl(row.loginUrl);
      return row;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw new Error("Could not read the saved SAP connection.");
    }
  }

  async load(): Promise<SapConnectionConfig | undefined> {
    if (!await this.read()) return undefined;
    return withProfileLock(this.file, async () => {
      const row = await this.read();
      if (!row) return undefined;
      const { secretId, ...connection } = row;
      const password = secretId ? await this.secrets.get(secretId) : undefined;
      if (row.authMode === "basic" && !password) return undefined;
      return { ...connection, password, interactiveBrowserLogin: row.authMode === "browser_sso" };
    });
  }

  async save(config: SapConnectionConfig): Promise<void> {
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    await withProfileLock(this.file, () => this.saveLocked(config));
  }

  private async saveLocked(config: SapConnectionConfig): Promise<void> {
    const { authMode, url, client, user, language, loginUrl, sessionNamespace, password } = config;
    if (authMode === "oauth2" || (authMode === "basic" && !password)) throw new Error("Invalid connection to save.");
    const previous = await this.read();
    const secretId = authMode === "basic" ? randomUUID() : undefined;
    const row: StoredConnection = { authMode, url, client, user, language, loginUrl, sessionNamespace, secretId };
    const temporaryFile = path.join(this.directory, `connection-${randomUUID()}.tmp`);
    try {
      if (secretId) await this.secrets.set(secretId, password!);
      await fs.writeFile(temporaryFile, JSON.stringify(row, null, 2), { mode: 0o600, flag: "wx" });
      await fs.rename(temporaryFile, this.file);
    } catch {
      if (secretId) await this.secrets.delete(secretId).catch(() => undefined);
      await fs.rm(temporaryFile, { force: true }).catch(() => undefined);
      throw new Error("Could not save the SAP connection. Check the OS credential store and settings folder.");
    }
    if (previous?.secretId) await this.secrets.delete(previous.secretId);
  }

  async clear(): Promise<void> {
    if (!await this.read()) return;
    await withProfileLock(this.file, async () => {
      const row = await this.read();
      if (!row) return;
      if (row.secretId) await this.secrets.delete(row.secretId);
      if (row.authMode === "browser_sso") await clearSapSession(row.url, row.sessionNamespace);
      await fs.rm(this.file, { force: true });
    });
  }
}
