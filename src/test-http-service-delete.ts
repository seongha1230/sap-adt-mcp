import { config } from 'dotenv';
import path from 'path';
import { createAdtClient, loadConnectionConfig } from './lib/connection.js';
import { HttpServiceHandlers } from './handlers/HttpServiceHandlers.js';

config({ path: path.resolve(__dirname, '../.env') });

async function main(): Promise<void> {
  const name = String(process.env.SAP_HTTP_TEST_EXISTING_NAME ?? '').trim().toUpperCase();
  if (!name) throw new Error('SAP_HTTP_TEST_EXISTING_NAME is required');
  const client = createAdtClient(loadConnectionConfig());
  const handler = new HttpServiceHandlers(client);
  const result = await handler.handle('deleteHttpService', { name, confirm: true });
  console.log(result.content[0].text);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
