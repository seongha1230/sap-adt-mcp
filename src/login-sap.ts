#!/usr/bin/env node

import { config as loadDotenv } from "dotenv";
import path from "path";
import { loadConnectionConfig } from "./lib/connection";
import { refreshSapSession } from "./lib/browserLogin";

loadDotenv({ path: path.resolve(__dirname, "../.env") });

async function main(): Promise<void> {
  const connection = loadConnectionConfig();
  if (connection.authMode !== "browser_sso") throw new Error("Set SAP_AUTH_MODE=browser_sso");
  const interactive = process.env.SAP_LOGIN_HEADLESS?.toLowerCase() === "false";
  await refreshSapSession(connection, interactive);
  console.log(`OK: SAP login ticket saved for ${new URL(connection.url).host}`);
}

main().catch(error => {
  console.error(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
