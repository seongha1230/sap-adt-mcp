import fs from "node:fs/promises";
import path from "node:path";
import { AbapAdtServer } from "../../.tsc/index.js";
import { ConnectionStore } from "../../.tsc/lib/connectionStore.js";
import { runConnectWizard } from "../../.tsc/lib/connectWizard.js";
import { LazyConnection } from "../../.tsc/lib/lazyConnection.js";
import { discoverSapDestinations } from "../../.tsc/lib/sapDestinations.js";

const directory = process.argv[2];
const vault = new Map();
const store = new ConnectionStore(directory, {
  get: async id => vault.get(id),
  set: async (id, password) => { vault.set(id, password); },
  delete: async id => { vault.delete(id); },
});
const discover = () => discoverSapDestinations(directory, {
  SAPLOGON_LANDSCAPE_FILE: process.env.SAPLOGON_LANDSCAPE_FILE, WINDIR: directory,
}, "");
const connection = new LazyConnection(() => undefined, () => store,
  (present, save, saved) => runConnectWizard(present, save, discover, undefined, saved));
await new AbapAdtServer(connection, url => fs.writeFile(path.join(directory, "opened-url"), url)).run();
