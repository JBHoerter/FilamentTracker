import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Api } from '../frontend/src/api.ts';
import { register, login, save, changePassword } from '../frontend/src/auth.ts';
import { emptyVault } from '../frontend/src/domain.ts';

const repo = fileURLToPath(new URL('../', import.meta.url));
const dbDir = await mkdtemp(join(tmpdir(), 'filament-e2e-'));
const binary = process.env.FILAMENT_BINARY || join(repo, 'backend/target/debug/filament-tracker');
const dbPath = join(dbDir, 'tracker.sqlite3');
let server;
async function start(path = dbPath) {
  server = spawn(binary, [], {
    cwd: repo,
    env: { ...process.env, BIND_ADDR: '127.0.0.1:0', DB_PATH: path, AUTH_ATTEMPTS_PER_MINUTE: '20' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const endpoint = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Server readiness timeout')), 10_000);
    let output = '';
    server.once('error', error => { clearTimeout(timeout); reject(error); });
    server.once('exit', code => { clearTimeout(timeout); reject(new Error('Server exited: ' + code + '\n' + output)); });
    server.stderr.on('data', chunk => {
      output += chunk;
      const match = /listening on (127\.0\.0\.1:\d+)/.exec(output);
      if (match) { clearTimeout(timeout); resolve('http://' + match[1] + '/api/v1'); }
    });
  });
  return new Api(endpoint);
}
async function stop() {
  if (server?.pid && server.exitCode === null && server.signalCode === null) {
    const exit = once(server, 'exit');
    server.kill();
    await exit;
  }
}
const denied = status => error => error.status === status;
const username = 'Spool_Tester';
const oldPassword = 'e2e-only old password 4092';
const newPassword = 'e2e-only new password 7018';

try {
  let api = await start();
  assert.equal((await api.vendors()).vendors[0].id, 'sunlu');
  await register(api, username, oldPassword);
  const user = await login(api, 'spool_tester', oldPassword);
  assert.deepEqual(user.vault, emptyVault());
  console.log('PASS Rust OPAQUE ↔ WASM registration, login and export-key unwrap');

  const vault = emptyVault();
  vault.products.push({ id: 'private-product', manufacturer: 'Private vendor canary', material: 'PLA', tare_components: [] });
  assert.equal(await save(api, user, vault), 2);
  const raw = await api.getVault(user.session.token);
  assert.equal(raw.version, 2);
  assert.ok(!JSON.stringify(raw).includes('Private vendor canary'));
  await assert.rejects(save(api, user, emptyVault()), denied(409));
  const otherSession = await login(api, username, oldPassword);
  assert.deepEqual(otherSession.vault, vault);
  await api.revokeOthers(user.session.token);
  await assert.rejects(api.getVault(otherSession.session.token), denied(401));
  console.log('PASS encrypted PUT/GET, optimistic conflict and session revocation');

  await register(api, 'separate_account', 'e2e-only other password');
  const separate = await login(api, 'separate_account', 'e2e-only other password');
  assert.deepEqual(separate.vault, emptyVault());
  assert.notEqual(separate.account.id, user.account.id);
  await api.deleteAccount(separate.session.token);
  await assert.rejects(api.getVault(separate.session.token), denied(401));
  console.log('PASS private account isolation and deletion');

  await changePassword(api, user, newPassword);
  await assert.rejects(api.getVault(user.session.token), denied(401));
  await assert.rejects(login(api, username, oldPassword));
  await stop();
  api = await start();
  const changed = await login(api, username, newPassword);
  assert.deepEqual(changed.vault, vault);
  assert.deepEqual(changed.dek, user.dek);
  const rotated = await api.getVault(changed.session.token);
  assert.equal(rotated.key_version, 2);
  assert.deepEqual(rotated.vault, raw.vault);
  assert.notDeepEqual(rotated.wrapped_dek, raw.wrapped_dek);
  await api.logout(changed.session.token);
  await assert.rejects(api.account(changed.session.token), denied(401));
  console.log('PASS atomic password rotation, old-password rejection, durable restart, decrypt and logout');

  const active = await login(api, username, newPassword);
  const backup = join(dbDir, 'snapshot.sqlite3');
  const runBackup = () => promisify(execFile)(binary, ['--backup', backup], { env: { ...process.env, DB_PATH: dbPath } });
  await runBackup();
  await assert.rejects(runBackup());
  await stop();
  api = await start(backup);
  await assert.rejects(api.account(active.session.token), denied(401));
  const restored = await login(api, username, newPassword);
  assert.deepEqual(restored.vault, vault);
  console.log('PASS online backup and encrypted restore without live sessions');
} finally {
  await stop();
  await rm(dbDir, { recursive: true, force: true });
}
