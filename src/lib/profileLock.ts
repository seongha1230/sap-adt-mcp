import fs from "fs/promises";

/**
 * One login at a time per browser profile, across processes. Every SAP MCP process (each Codex team member runs its
 * own) logs in through the same browser profile, and Chrome cannot open one profile twice: a second login at the
 * same moment failed with the profile locked. The lock is a file made with O_EXCL next to the profile; it holds the
 * owner's pid, and a lock whose process is gone (or that is older than staleMs) is taken over.
 */
export async function withProfileLock<T>(
  profile: string,
  run: () => Promise<T>,
  { waitMs = 300_000, staleMs = 300_000, pollMs = 250 } = {},
): Promise<T> {
  const lock = `${profile}.lock`;
  const started = Date.now();
  for (;;) {
    try {
      const handle = await fs.open(lock, "wx", 0o600);
      await handle.writeFile(JSON.stringify({ pid: process.pid, at: Date.now() }));
      await handle.close();
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (await abandoned(lock, staleMs)) {
        await fs.unlink(lock).catch(() => undefined);
        continue;
      }
      if (Date.now() - started > waitMs)
        throw new Error("Another SAP login is still running for this system");
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }
  try {
    return await run();
  } finally {
    await fs.unlink(lock).catch(() => undefined);
  }
}

async function abandoned(lock: string, staleMs: number): Promise<boolean> {
  try {
    const { pid, at } = JSON.parse(await fs.readFile(lock, "utf8"));
    if (typeof at !== "number" || Date.now() - at > staleMs) return true;
    if (typeof pid !== "number") return true;
    try {
      process.kill(pid, 0);
      return false;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ESRCH";
    }
  } catch (error) {
    // Being written right now (empty or partial): not abandoned; gone: free.
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}
