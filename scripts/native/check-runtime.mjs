// Verify the installed package using its private binaries on a clean PATH and a temporary owner profile.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { basename, dirname, join, resolve } from 'node:path';
import { checkWrangler } from './check-wrangler.mjs';
import { createInterface } from 'node:readline/promises';

const root = resolve(process.argv[2]);
const files = await readdir(root, { recursive: true });
const find = (name) => {
  const matches = files.filter((path) => basename(path) === name);
  assert.equal(
    matches.length,
    1,
    'Expected one ' + name + ' in the installed package.',
  );
  return join(root, matches[0]);
};
const ext = process.platform === 'win32' ? '.exe' : '';
const node = find('dwi-node' + ext),
  gh = find('gh' + ext),
  entry = find('native-launch.mjs');
assert.equal(
  execFileSync(node, ['--version'], { encoding: 'utf8' }).trim(),
  'v26.12.1',
);
assert.match(
  execFileSync(gh, ['--version'], { encoding: 'utf8' }),
  /^gh version 2\.106\.1\b/,
);
await checkWrangler(node, dirname(dirname(entry)));
for (const product of ['portfolio', 'scheduler', 'pool', 'store'])
  find(product + '.json.gz');
const home = await mkdtemp(join(tmpdir(), 'dwi-package-check-'));
const env = {
  ...process.env,
  PATH: dirname(gh),
  DUST_WAVE_GH: gh,
  DUST_WAVE_INSTALLER_HOME: home,
  GH_CONFIG_DIR: join(home, 'gh'),
  GH_BROWSER: 'true',
};
for (const key of [
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GH_ENTERPRISE_TOKEN',
  'GITHUB_ENTERPRISE_TOKEN',
  'NODE_OPTIONS',
  'NODE_PATH',
])
  delete env[key];
// Node's HTTP client uses WebAssembly. Check the signed sidecar can run V8 and talk to providers.
const fixture = createServer((_req, res) => res.end('ok'));
await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
try {
  const check = spawn(
    node,
    [
      '--input-type=module',
      '-e',
      "const response = await fetch(process.argv[1]); if(await response.text()!=='ok') process.exit(1)",
      'http://127.0.0.1:' + fixture.address().port,
    ],
    { env, stdio: 'ignore', windowsHide: true },
  );
  assert.equal(
    (await once(check, 'close'))[0],
    0,
    'The bundled runtime must support HTTPS client parsing.',
  );
} finally {
  fixture.closeAllConnections();
  fixture.close();
}
const child = spawn(node, [entry], {
  env: { ...env, GH_TOKEN: 'discarded-test-token' },
  stdio: ['pipe', 'pipe', 'pipe'],
  windowsHide: true,
});
const closed = once(child, 'close');
const timeout = setTimeout(() => child.kill(), 15000);
try {
  const lines = createInterface({ input: child.stdout });
  const first = await lines[Symbol.asyncIterator]().next();
  assert.match(
    first.value || '',
    /^http:\/\/127\.0\.0\.1:\d+\/#token=[A-Za-z0-9_-]{43}$/,
  );
  const url = new URL(first.value);
  const token = new URLSearchParams(url.hash.slice(1)).get('token');
  const api = new URL('/api/catalog', url);
  assert.equal((await fetch(api)).status, 403);
  const res = await fetch(api, {
    headers: { authorization: 'Bearer ' + token },
  });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).products.map((p) => p.id).sort(), [
    'pool',
    'portfolio',
    'scheduler',
    'store',
  ]);
  const provider = (action) =>
    fetch(new URL('/api/provider', url), {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action }),
    });
  const status = await provider('github-status');
  assert.equal(status.status, 200);
  assert.equal((await status.json()).status, 'signed-out');
  const owners = await provider('github-owners');
  assert.equal(
    owners.status,
    400,
    'A fresh installation must not discover identities using an unrelated shell or keychain login.',
  );
  child.stdin.end();
  assert.equal((await closed)[0], 0);
  console.log(
    'The packaged runtime loaded four apps on a clean PATH and closed with its native window.',
  );
} finally {
  clearTimeout(timeout);
  if (child.exitCode === null && child.signalCode === null) child.kill();
  await rm(home, { recursive: true, force: true });
}
