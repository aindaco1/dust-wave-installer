// Smoke-test the Codespaces entry point in the built development container.
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { run } from '../src/runtime.mjs';

const file = '.local/OPEN-INSTALLER.md';
const start = await readFile(file, 'utf8');
assert.equal((await stat(file)).mode & 0o077, 0);
const url = new URL(start.match(/\[Open Dust Wave Installer\]\(([^)]+)\)/)[1]);
assert.equal(url.hostname, 'installer-check-4317.app.github.dev');
const session = new URLSearchParams(url.hash.slice(1)).get('token');
assert.ok(session);
const local = 'http://127.0.0.1:4317';
const headers = { 'x-dust-wave-session': session, origin: url.origin, host: url.host };
assert.equal((await fetch(local + '/api/catalog')).status, 403);
const catalog = await fetch(local + '/api/catalog', { headers });
assert.equal(catalog.status, 200);
const body = await catalog.json();
assert.equal(body.hosted, true);
assert.deepEqual(body.products.map(p => p.id).sort(), ['pool', 'portfolio', 'scheduler', 'store']);
for (const tool of ['git', 'gh', 'npm', 'ruby', 'bundle']) {
  assert.ok((await run(tool, ['--version'])).trim(), tool);
}
const require = createRequire(import.meta.url);
assert.ok(require.resolve('wrangler'));
console.log('The container started the private browser installer, loaded four apps and provided all build tools.');
