import { createHash } from "crypto";
import fs from "fs/promises";
import os from "os";
import path from "path";

function expandHome(value: string): string {
  return value.replace(/^~(?=$|[\\/])/, os.homedir());
}

function sessionDirectory(): string {
  const configured = process.env.SAP_SESSION_DIR?.trim();
  return configured
    ? path.resolve(expandHome(configured))
    : path.join(os.homedir(), ".mcp-abap-adt", "sessions");
}

function sessionPath(url: string, namespace = ""): string {
  const host = new URL(url).host.toLowerCase();
  const id = createHash("sha256")
    .update(`${host}|${namespace}`)
    .digest("hex")
    .slice(0, 24);
  return path.join(sessionDirectory(), `${id}.ticket`);
}

export async function saveSapSession(
  url: string,
  ticket: string,
  namespace = "",
): Promise<void> {
  const directory = sessionDirectory();
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  await fs.chmod(directory, 0o700).catch(() => undefined);
  await fs.writeFile(sessionPath(url, namespace), ticket, {
    encoding: "utf8",
    mode: 0o600,
  });
  await fs.chmod(sessionPath(url, namespace), 0o600).catch(() => undefined);
}

export async function loadSapSession(
  url: string,
  namespace = "",
): Promise<string | undefined> {
  try {
    const value = await fs.readFile(sessionPath(url, namespace), "utf8");
    return value.trim() || undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function clearSapSession(
  url: string,
  namespace = "",
): Promise<void> {
  await fs.unlink(sessionPath(url, namespace)).catch((error) => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  });
}
