// Builds dist/ so the server runs with plain `node dist/index.js`, no npm install:
// our code and its packages go into one file each; playwright-core (which reads its own files at run time)
// is copied next to them as dist/node_modules/playwright-core.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
fs.rmSync(dist, { recursive: true, force: true });

await build({
  entryPoints: ['index', 'login-sap', 'test-connection'].map(name => path.join(root, 'src', `${name}.ts`)),
  outdir: dist,
  bundle: true,
  minify: true,
  platform: 'node',
  target: 'node18',
  external: ['playwright-core'],
  logLevel: 'warning',
});

fs.cpSync(path.join(root, 'node_modules', 'playwright-core'), path.join(dist, 'node_modules', 'playwright-core'), { recursive: true });
console.log('Built dist/ (index.js, login-sap.js, test-connection.js + node_modules/playwright-core)');
