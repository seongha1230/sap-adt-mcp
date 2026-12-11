// node --test packages/sap-adt-mcp/test/profile-lock.test.mjs  (after building the MCP)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withProfileLock } from '../.tsc/lib/profileLock.js';

const lockModule = fileURLToPath(new URL('../.tsc/lib/profileLock.js', import.meta.url));
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sap-lock-'));

test('logins through one profile from several processes run one at a time', async () => {
  const profile = path.join(dir(), 'profile'); const log = `${profile}.log`;
  // Each process holds the lock 300 ms and writes when it starts and ends: no two may overlap.
  const child = name => new Promise((resolve, reject) => {
    const code = `const { withProfileLock } = require(${JSON.stringify(lockModule)}); const fs = require('fs');
      withProfileLock(${JSON.stringify(profile)}, async () => { fs.appendFileSync(${JSON.stringify(log)}, 'start ${name}\\n'); await new Promise(r => setTimeout(r, 300)); fs.appendFileSync(${JSON.stringify(log)}, 'end ${name}\\n'); }, { pollMs: 20 }).then(() => process.exit(0), e => { console.error(e); process.exit(1); });`;
    spawn(process.execPath, ['-e', code], { stdio: 'inherit' }).on('exit', status => status === 0 ? resolve() : reject(new Error(`exit ${status}`)));
  });
  await Promise.all(['a', 'b', 'c'].map(child));
  const lines = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(lines.length, 6);
  for (let i = 0; i < 6; i += 2) assert.equal(lines[i].replace('start', 'end'), lines[i + 1]);
  assert.equal(fs.existsSync(`${profile}.lock`), false);
});

test('a lock left by a process that is gone is taken over', async () => {
  const profile = path.join(dir(), 'profile');
  fs.writeFileSync(`${profile}.lock`, JSON.stringify({ pid: 999999, at: Date.now() }));
  assert.equal(await withProfileLock(profile, async () => 'ran', { waitMs: 2000, pollMs: 20 }), 'ran');
});

test('a lock held by a live process is waited for, and the wait has an end', async () => {
  const profile = path.join(dir(), 'profile');
  fs.writeFileSync(`${profile}.lock`, JSON.stringify({ pid: process.pid, at: Date.now() }));
  await assert.rejects(withProfileLock(profile, async () => 'ran', { waitMs: 200, pollMs: 20 }), /still running/);
});
