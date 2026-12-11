#!/usr/bin/env node

import { config as loadDotenv } from "dotenv";
import path from "path";
import { loadConnectionConfig } from "./lib/connection";
import { loadSapSession, saveSapSession } from "./lib/sessionStore";
import { exchangeReentranceTicket } from "./lib/reentrance";

loadDotenv({ path: path.resolve(__dirname, "../.env") });

async function main(): Promise<void> {
  const connection = loadConnectionConfig();
  const loginCookie = await loadSapSession(
    connection.url,
    connection.sessionNamespace,
  );
  if (!loginCookie || !connection.loginUrl)
    throw new Error("No browser login session found");
  const apiCookie = await exchangeReentranceTicket(
    connection.loginUrl,
    connection.url,
    connection.client,
    loginCookie,
  );
  await saveSapSession(connection.url, apiCookie, connection.sessionNamespace);
  console.log("OK: browser session exchanged for an SAP ADT API session");
}

main().catch((error) => {
  console.error(
    `FAILED: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
