import type { ADTClient } from "abap-adt-api";
import { ConnectionSetupError, releaseClient, runConnectWizard } from "./connectWizard";
import { createAdtClient, type SapConnectionConfig } from "./connection";
import { ConnectionStore } from "./connectionStore";

type ActiveConnection = { config: SapConnectionConfig; client: ADTClient };
type Wizard = (
  present: Parameters<typeof runConnectWizard>[0],
  save: (config: SapConnectionConfig, client?: ADTClient) => Promise<ActiveConnection>,
) => Promise<ActiveConnection>;

export class LazyConnection {
  private active?: ActiveConnection;
  private opening?: { result: Promise<ActiveConnection>; setup: boolean };
  private clearing?: Promise<boolean>;
  private store?: ConnectionStore;

  constructor(
    private readonly environment: () => SapConnectionConfig | undefined,
    private readonly makeStore = () => new ConnectionStore(),
    private readonly wizard: Wizard = runConnectWizard,
    private readonly makeClient = createAdtClient,
  ) {}

  private get storage(): ConnectionStore {
    return this.store ??= this.makeStore();
  }

  get(present: Parameters<Wizard>[0]): Promise<ActiveConnection> {
    if (this.clearing) return this.clearing.then(() => this.get(present));
    if (this.opening) return this.opening.result;
    if (this.active) return Promise.resolve(this.active);
    return this.open(present, false);
  }

  replace(present: Parameters<Wizard>[0]): Promise<ActiveConnection> {
    if (this.clearing) return this.clearing.then(() => this.replace(present));
    const pending = this.opening;
    if (!pending) return this.open(present, true);
    return pending.result.then(connection => pending.setup ? connection : this.replace(present));
  }

  private open(present: Parameters<Wizard>[0], replacing: boolean): Promise<ActiveConnection> {
    // Assign the shared promise before running any user-supplied operation.
    const pending = { setup: replacing, result: Promise.resolve().then(async () => {
      const environment = this.environment();
      if (environment && replacing) {
        throw new ConnectionSetupError("Environment settings take precedence. Remove the SAP connection settings from the MCP environment and restart to change connections in the browser.");
      }
      const config = environment ?? (replacing ? undefined : await this.storage.load().catch(() => {
        throw new ConnectionSetupError("Could not load the saved SAP connection. Check the OS credential store.");
      }));
      pending.setup = !config;
      const next = config ? { config, client: this.makeClient(config) } : await this.wizard(present, async (verified, client) => {
        await this.storage.save(verified);
        return { config: verified, client: client ?? this.makeClient(verified) };
      });
      this.release();
      this.active = next;
      return next;
    }).finally(() => { this.opening = undefined; }) };
    this.opening = pending;
    return pending.result;
  }

  clear(): Promise<boolean> {
    if (this.clearing) return this.clearing;
    const opening = this.opening?.result;
    this.clearing = Promise.resolve().then(async () => {
      await opening?.catch(() => undefined);
      await this.storage.clear().catch(() => {
        throw new ConnectionSetupError("Could not clear the saved SAP connection. Check the settings folder and OS credential store.");
      });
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
