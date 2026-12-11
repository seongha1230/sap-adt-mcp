import { config } from 'dotenv';
import path from 'path';
import { createAdtClient, loadConnectionConfig } from './lib/connection.js';
import { CommunicationScenarioHandlers } from './handlers/CommunicationScenarioHandlers.js';

config({ path: path.resolve(__dirname, '../.env') });
const parse = (result: any): any => JSON.parse(result.content[0].text);

async function main(): Promise<void> {
  const client = createAdtClient(loadConnectionConfig());
  const handler = new CommunicationScenarioHandlers(client);
  const suffix = new Date().toISOString().replace(/\D/g, '').slice(8, 14);
  const name = `ZCS_MCP_${suffix}`;
  const packageName = process.env.SAP_COMM_TEST_PACKAGE ?? 'ZRAP100_LSH';
  const inboundServiceId = process.env.SAP_COMM_TEST_INBOUND_SERVICE ?? 'ZUI_MD_O4_LSH_0001_G4BA';
  const transport = process.env.SAP_COMM_TEST_TRANSPORT || undefined;
  let created = false;

  console.log(JSON.stringify({ phase: 'start', name, packageName, inboundServiceId }));
  try {
    console.log(JSON.stringify({ phase: 'create', result: parse(await handler.handle('createCommunicationScenario', {
      name, description: 'MCP communication scenario CRUD', packageName,
      inboundServiceId, inboundServiceDescription: 'MCP CRUD inbound service', transport
    })) }));
    created = true;

    const readCreated = parse(await handler.handle('getCommunicationScenario', { name }));
    if (!String(readCreated.source).includes('MCP communication scenario CRUD')) throw new Error('Created scenario was not returned');
    console.log(JSON.stringify({ phase: 'read-created', success: true }));

    console.log(JSON.stringify({ phase: 'update', result: parse(await handler.handle('updateCommunicationScenario', {
      name, description: 'MCP communication scenario CRUD updated', allowedInstances: 2,
      basicAuth: true, x509Auth: false, oauth2Auth: true, transport, confirm: true
    })) }));
    const readUpdated = parse(await handler.handle('getCommunicationScenario', { name }));
    if (!String(readUpdated.source).includes('MCP communication scenario CRUD updated')) throw new Error('Updated scenario was not returned');
    console.log(JSON.stringify({ phase: 'read-updated', success: true }));

    console.log(JSON.stringify({ phase: 'delete', result: parse(await handler.handle('deleteCommunicationScenario', {
      name, transport, confirm: true
    })) }));
    created = false;
    console.log(JSON.stringify({ phase: 'complete', success: true }));
  } finally {
    if (created) {
      try {
        console.log(JSON.stringify({ phase: 'cleanup', result: parse(await handler.handle('deleteCommunicationScenario', {
          name, transport, confirm: true
        })) }));
      } catch (error: any) {
        console.error(JSON.stringify({ phase: 'cleanup-failed', error: error?.message ?? String(error) }));
      }
    }
  }
}

main().catch(error => {
  console.error(JSON.stringify({ phase: 'failed', error: error?.message ?? String(error) }));
  process.exit(1);
});
