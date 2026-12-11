import { config } from 'dotenv';
import path from 'path';
import { createAdtClient, loadConnectionConfig } from './lib/connection.js';
import { HttpServiceHandlers } from './handlers/HttpServiceHandlers.js';

config({ path: path.resolve(__dirname, '../.env') });

const parse = (result: any): any => JSON.parse(result.content[0].text);

async function main(): Promise<void> {
  const connection = loadConnectionConfig();
  const client = createAdtClient(connection);
  const handler = new HttpServiceHandlers(client);
  const suffix = new Date().toISOString().replace(/\D/g, '').slice(8, 14);
  const name = `ZHTTP_T${suffix}`;
  const handlerClass = `ZCL_HTTP_T${suffix}`;
  const packageName = process.env.SAP_HTTP_TEST_PACKAGE || 'ZRAP100_LSH';
  const transport = process.env.SAP_HTTP_TEST_TRANSPORT || undefined;
  const skipUpdate = process.env.SAP_HTTP_TEST_SKIP_UPDATE === 'true';
  const initializeHandlerClass = process.env.SAP_HTTP_TEST_SKIP_HANDLER_INIT !== 'true';
  let created = false;

  const cleanupName = String(process.env.SAP_HTTP_TEST_CLEANUP_NAME ?? '').trim().toUpperCase();
  if (cleanupName) {
    console.log(JSON.stringify({ phase: 'pre-cleanup', name: cleanupName }));
    try {
      console.log(JSON.stringify({ phase: 'pre-cleanup-result', result: parse(await handler.handle('deleteHttpService', {
        name: cleanupName, transport, confirm: true, deleteHandlerClass: true, confirmDeleteHandler: true
      })) }));
    } catch (error: any) {
      console.error(JSON.stringify({
        phase: 'pre-cleanup-skipped', name: cleanupName, error: error?.message ?? String(error)
      }));
    }
  }

  console.log(JSON.stringify({ phase: 'start', name, handlerClass, packageName, transport: transport || null }));
  try {
    console.log(JSON.stringify({ phase: 'create', result: parse(await handler.handle('createHttpService', {
      name, handlerClass, packageName, transport,
      description: 'MCP HTTP CRUD live test', responseText: 'CREATE OK', initializeHandlerClass
    })) }));
    created = true;

    const readAfterCreate = parse(await handler.handle('getHttpService', { name, includeHandlerSource: true }));
    if (initializeHandlerClass && !String(readAfterCreate.handlerSource).includes('CREATE OK')) throw new Error('Created handler source was not returned');
    console.log(JSON.stringify({ phase: 'read-created', handlerClass: readAfterCreate.handlerClass }));

    if (!skipUpdate) {
      console.log(JSON.stringify({ phase: 'update', result: parse(await handler.handle('updateHttpService', {
        name, transport, confirm: true, description: 'MCP HTTP CRUD live test updated', responseText: 'UPDATE OK'
      })) }));

      const readAfterUpdate = parse(await handler.handle('getHttpService', { name, includeHandlerSource: true }));
      if (readAfterUpdate.description !== 'MCP HTTP CRUD live test updated') throw new Error('Updated description was not returned');
      if (!String(readAfterUpdate.handlerSource).includes('UPDATE OK')) throw new Error('Updated handler source was not returned');
      console.log(JSON.stringify({ phase: 'read-updated', description: readAfterUpdate.description }));
    }

    console.log(JSON.stringify({ phase: 'delete', result: parse(await handler.handle('deleteHttpService', {
      name, transport, confirm: true, deleteHandlerClass: true, confirmDeleteHandler: true
    })) }));
    created = false;
    console.log(JSON.stringify({ phase: 'complete', success: true }));
  } finally {
    if (created) {
      try {
        console.log(JSON.stringify({ phase: 'cleanup', result: parse(await handler.handle('deleteHttpService', {
          name, transport, confirm: true, deleteHandlerClass: true, confirmDeleteHandler: true
        })) }));
      } catch (error: any) {
        console.error(JSON.stringify({ phase: 'cleanup-failed', error: error?.message ?? String(error) }));
      }
    }
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ phase: 'failed', error: error?.message ?? String(error) }));
  process.exit(1);
});
