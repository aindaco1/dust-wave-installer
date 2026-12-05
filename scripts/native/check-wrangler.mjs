import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Exercise the authenticated command offline with a synthetic, unexpired device grant.
// This also catches missing platform-specific engine files and SDK modules in each installer.
export async function checkWrangler(node, runtime) {
  const home = await mkdtemp(join(tmpdir(), 'dwi-packaged-wrangler-'));
  const cli = join(runtime, 'node_modules/wrangler/wrangler-dist/cli.js');
  const env = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: home,
    LOCALAPPDATA: home,
    APPDATA: home,
    TMP: home,
    TEMP: home,
    TMPDIR: home,
    PATH: '',
    ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot }),
    NO_COLOR: '1',
    CI: '1',
    WRANGLER_WRITE_LOGS: 'false',
    WRANGLER_SEND_METRICS: 'false',
    CLOUDFLARE_AUTH_USE_KEYRING: 'false',
  };
  const options = {
    cwd: home,
    env,
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  };
  try {
    const config = join(home, '.wrangler', 'config');
    await mkdir(config, { recursive: true });
    await writeFile(
      join(config, 'default.toml'),
      'oauth_token = "installer-test-fixture"\nexpiration_time = "2099-12-01T12:00:00.000Z"\nrefresh_token = "unused-test-fixture"\n',
      { mode: 0o600 },
    );
    const available = execFileSync(
      node,
      [cli, 'login', '--scopes-list'],
      options,
    );
    for (const scope of [
      'account:read',
      'd1:write',
      'workers_kv:write',
      'challenge-widgets.write',
    ])
      assert.ok(available.includes(scope));
    const result = JSON.parse(
      execFileSync(node, [cli, 'auth', 'token', '--json'], options),
    );
    assert.ok(
      result.type === 'oauth' && result.token === 'installer-test-fixture',
      'Packaged Wrangler could not read the isolated fixture.',
    );
  } finally {
    await rm(home, {
      recursive: true,
      force: true,
      maxRetries: 4,
      retryDelay: 100,
    });
  }
}
