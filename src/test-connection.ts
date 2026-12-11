#!/usr/bin/env node

import { config as loadDotenv } from "dotenv";
import path from "path";
import { createAdtClient, loadConnectionConfig } from "./lib/connection";

loadDotenv({ path: path.resolve(__dirname, "../.env") });

async function main(): Promise<void> {
  const connection = loadConnectionConfig();
  const client = createAdtClient(connection);
  const startedAt = Date.now();

  console.log(`Testing ${connection.authMode} ADT connection to ${connection.url}`);
  try {
    await client.login();
    console.log(`OK: authenticated and reached /sap/bc/adt (${Date.now() - startedAt} ms)`);
    if (connection.authMode === "browser_sso") {
      await client.adtDiscovery();
      console.log("OK: subsequent ADT discovery request succeeded");
      console.log("OK: browser SSO session retained for MCP reuse");
    } else {
      try {
        await client.logout();
        console.log("OK: SAP session closed");
      } catch (error) {
        // Reaching ADT with valid credentials is the purpose of this probe.
        // Some systems reject the optional logout request with HTTP 400 even
        // though the authenticated ADT session itself is usable.
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`WARN: SAP session cleanup failed: ${message}`);
      }
    }
    // Browser SSO intentionally keeps its browser/session resources alive for
    // the MCP server. This standalone probe must terminate instead, otherwise
    // callers wait for its process timeout after an already successful test.
    process.exit(0);
  } catch (error) {
    const candidate = error as {
      message?: string;
      status?: number;
      name?: string;
      response?: { body?: string };
      parent?: { response?: { body?: string } };
    };
    const status = candidate.status ? ` (HTTP ${candidate.status})` : "";
    const responseBody = candidate.response?.body ?? candidate.parent?.response?.body;
    const detail = responseBody
      ? responseBody.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300)
      : candidate.message ?? String(error);
    console.error(`FAILED${status}: ${detail}`);
    process.exit(1);
  }
}

void main();
