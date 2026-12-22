import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const port = 3818;
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['server.js'], {
  env: { ...process.env, NODE_ENV: 'production', PORT: String(port), PRIVACY_REVIEWED: 'false', ANDROID_CERT_SHA256: '' },
  stdio: 'inherit',
});
try {
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch(base + '/api/health')).ok) { ready = true; break; } } catch {}
    await delay(250);
  }
  assert(ready, 'Bundled production server started');
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/account-deletion')).status, 200);
  assert.equal((await fetch(base + '/privacy')).status, 503, 'Unreviewed privacy policy fails closed');
  assert.equal((await fetch(base + '/.well-known/assetlinks.json')).status, 503, 'No fake signing fingerprint');
  assert.equal((await fetch(base + '/api/not-found')).status, 404);
  assert.equal((await fetch(base + '/api/account/export')).status, 401);
  console.log('PRODUCTION SMOKE PASS');
} finally {
  server.kill('SIGTERM');
}
