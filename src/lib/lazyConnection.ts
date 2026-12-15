import type { ADTClient } from "abap-adt-api";
import { ConnectionSetupError, releaseClient, runConnectWizard, type SavedConnections } from "./connectWizard";
import { createAdtClient, type SapConnectionConfig } from "./connection";
import { ConnectionStore } from "./connectionStore";

type ActiveConnection = { config: SapConnectionConfig; client: ADTClient };
type Wizard = (
  present: Parameters<typeof runConnectWizard>[0],
  save: (config: SapConnectionConfig, client?: ADTClient, label?: string, editId?: string) => Promise<ActiveConnection>,
  saved: SavedConnections<ActiveConnection>,
) => Promise<ActiveConnection>;

type Opening = { result: Promise<ActiveConnection>; setup: boolean; browser: AbortController };
export const browserSetupPending = Symbol("browser setup pending");

export class LazyConnection {
  private active?: ActiveConnection;
  private opening?: Opening;
  private clearing?: Promise<boolean>;
  private store?: ConnectionStore;
  private readonly named = new Map<string, Promise<ActiveConnection>>();

  constructor(
    private readonly environment: () => SapConnectionConfig | undefined,
    private readonly makeStore = () => new ConnectionStore(),
    private readonly wizard: Wizard = (present, save, saved) => runConnectWizard(present, save, undefined, undefined, saved),
    private readonly makeClient = createAdtClient,
  ) {}

  private get storage(): ConnectionStore {
    return this.store ??= this.makeStore();
  }

  list() {
    return this.storage.list();
  }

  forProfile(id: string): Promise<ActiveConnection> {
    if (this.clearing) return this.clearing.then(() => this.forProfile(id));
    const existing = this.named.get(id);
    if (existing) return existing;
    const pending = this.storage.load(id).then(config => {
      if (!config) throw new ConnectionSetupError("저장된 SAP 연결을 찾을 수 없습니다. 연결 목록을 확인해 주세요.");
      return { config, client: this.makeClient(config) };
    }).catch(error => {
      this.named.delete(id);
      throw error;
    });
    this.named.set(id, pending);
    return pending;
  }

  private resetProfiles(): void {
    for (const connection of this.named.values()) {
      void connection.then(({ client }) => releaseClient(client), () => undefined);
    }
    this.named.clear();
  }

  get(present: Parameters<Wizard>[0], reportBrowser = false): Promise<ActiveConnection | typeof browserSetupPending> {
    if (this.clearing) return this.clearing.then(() => this.get(present, reportBrowser));
    if (this.opening) return this.wait(this.opening, reportBrowser);
    if (this.active) return Promise.resolve(this.active);
    return this.wait(this.open(present, false), reportBrowser);
  }

  replace(present: Parameters<Wizard>[0], reportBrowser = false): Promise<ActiveConnection | typeof browserSetupPending> {
    if (this.clearing) return this.clearing.then(() => this.replace(present, reportBrowser));
    const pending = this.opening;
    if (!pending) return this.wait(this.open(present, true), reportBrowser);
    if (pending.setup) return this.wait(pending, reportBrowser);
    return this.wait(pending, reportBrowser).then(connection => {
      if (pending.setup) return connection;
      return this.replace(present, reportBrowser);
    });
  }

  private wait(pending: Opening, reportBrowser: boolean): Promise<ActiveConnection | typeof browserSetupPending> {
    if (!reportBrowser) return pending.result;
    const { signal } = pending.browser;
    let acknowledge!: () => void;
    const opened = new Promise<typeof browserSetupPending>(resolve => {
      acknowledge = () => resolve(browserSetupPending);
      if (signal.aborted) acknowledge();
      else signal.addEventListener("abort", acknowledge, { once: true });
    });
    return Promise.race([pending.result, opened]).finally(() => signal.removeEventListener("abort", acknowledge));
  }

  private open(present: Parameters<Wizard>[0], replacing: boolean): Opening {
    // Assign the shared promise before running any user-supplied operation.
    const pending: Opening = { setup: replacing, browser: new AbortController(), result: Promise.resolve().then(async () => {
      const environment = this.environment();
      if (environment && replacing) {
        throw new ConnectionSetupError("Environment settings take precedence. Remove the SAP connection settings from the MCP environment and restart to change connections in the browser.");
      }
      const config = environment ?? (replacing ? undefined : await this.storage.load().catch(() => {
        throw new ConnectionSetupError("Could not load the saved SAP connection. Check the OS credential store.");
      }));
      pending.setup = !config;
      const next = config ? { config, client: this.makeClient(config) } : await this.wizard(async (...args) => {
        const complete = await present(...args);
        if (!complete) pending.browser.abort();
        return complete;
      }, async (verified, client, label, editId) => {
        await this.storage.save(verified, label, editId);
        return { config: verified, client: client ?? this.makeClient(verified) };
      }, {
        list: () => this.storage.list(),
        details: id => this.storage.details(id),
        activate: async id => {
          const selected = await this.storage.activate(id);
          if (!selected) throw new ConnectionSetupError("저장된 연결을 불러올 수 없습니다. 연결 정보를 다시 입력해 주세요.");
          return { config: selected, client: this.makeClient(selected) };
        },
      });
      this.resetProfiles();
      this.release();
      this.active = next;
      return next;
    }).finally(() => { this.opening = undefined; }) };
    this.opening = pending;
    return pending;
  }

  clear(): Promise<boolean> {
    if (this.clearing) return this.clearing;
    const opening = this.opening?.result;
    this.clearing = Promise.resolve().then(async () => {
      await opening?.catch(() => undefined);
      await this.storage.clear().catch(() => {
        throw new ConnectionSetupError("Could not clear the saved SAP connection. Check the settings folder and OS credential store.");
      });
      this.resetProfiles();
      this.release();
      return Boolean(this.environment());
    }).finally(() => { this.clearing = undefined; });
    return this.clearing;
  }

  private release(): void {
    releaseClient(this.active?.client);
    this.active = undefined;
  }
}
