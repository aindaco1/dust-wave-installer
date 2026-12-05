import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCapturedProcess } from '@dustwave/node-core/process';
import { cloudflareAccounts, devicePrompt } from './cloudflare-login.mjs';

const cli = fileURLToPath(
  new URL('../node_modules/wrangler/wrangler-dist/cli.js', import.meta.url),
);
const jobs = new Set();

export function wranglerScopes(product) {
  const known = ['scheduler', 'portfolio', 'pool', 'store'].includes(product);
  const commerce = product === 'pool' || product === 'store';
  const scopes = [
    'account:read',
    'user:read',
    'workers:write',
    'workers_routes:write',
    'workers_scripts:write',
    'zone:read',
  ];
  if (commerce || !known) scopes.push('workers_kv:write');
  if (product === 'portfolio' || !known) scopes.push('d1:write');
  if (product !== 'portfolio') scopes.push('challenge-widgets.write');
  return scopes;
}

function privateEnvironment(dir) {
  return {
    HOME: dir,
    USERPROFILE: dir,
    APPDATA: dir,
    LOCALAPPDATA: dir,
    XDG_CONFIG_HOME: dir,
    XDG_DATA_HOME: dir,
    XDG_STATE_HOME: dir,
    XDG_CACHE_HOME: dir,
    TMPDIR: dir,
    TMP: dir,
    TEMP: dir,
    PATH: dirname(process.execPath),
    ...(process.platform === 'win32' && {
      SystemRoot: process.env.SystemRoot,
      WINDIR: process.env.SystemRoot,
    }),
    CLOUDFLARE_AUTH_USE_KEYRING: 'false',
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_WRITE_LOGS: 'false',
    NO_COLOR: '1',
    CI: '1',
  };
}

async function login(showPrompt, signal, product, cliPath) {
  const dir = await mkdtemp(join(tmpdir(), 'dust-wave-wrangler-'));
  const options = {
    cwd: dir,
    env: privateEnvironment(dir),
    signal,
    processGroup: true,
  };
  let token;
  try {
    let tail = '',
      shown = false;
    function observe(chunk) {
      if (shown) return;
      tail = (tail + chunk.toString()).slice(-4096);
      const prompt = devicePrompt(tail);
      if (prompt) {
        shown = true;
        tail = '';
        showPrompt(prompt);
      }
    }
    // Run the published CLI entry directly, so the process we own is the device poller on Windows too.
    await runCapturedProcess(
      process.execPath,
      [
        cliPath,
        'login',
        '--device',
        '--browser=false',
        '--scopes',
        ...wranglerScopes(product),
      ],
      {
        ...options,
        timeoutMs: 330000,
        maximumOutputBytes: 65536,
        streams: ['stdout', 'stderr'].map((name) => ({
          name,
          capture: false,
          onData: observe,
        })),
      },
    );
    const result = await runCapturedProcess(
      process.execPath,
      [cliPath, 'auth', 'token', '--json'],
      {
        ...options,
        timeoutMs: 15000,
        maximumOutputBytes: 16384,
        streams: [{ name: 'stdout' }, { name: 'stderr', capture: false }],
      },
    );
    const auth = JSON.parse(result.stdout);
    if (auth.type !== 'oauth' || typeof auth.token !== 'string' || !auth.token)
      throw new Error('Missing Cloudflare grant.');
    token = auth.token;
  } catch {
    throw new Error(
      'Cloudflare sign-in did not finish. Start sign-in again or use a scoped API token.',
    );
  } finally {
    await rm(dir, {
      recursive: true,
      force: true,
      maxRetries: 4,
      retryDelay: 100,
    });
  }
  signal.throwIfAborted();
  return { token, accounts: await cloudflareAccounts(token) };
}

export async function nativeCloudflareLogin(showPrompt, signal, product, cliPath = cli) {
  const controller = new AbortController();
  const combined = signal
    ? AbortSignal.any([controller.signal, signal])
    : controller.signal;
  const task = login(showPrompt, combined, product, cliPath);
  const job = { controller, task };
  jobs.add(job);
  try {
    return await task;
  } finally {
    jobs.delete(job);
  }
}

export async function closeNativeCloudflareLogins() {
  const active = [...jobs];
  for (const job of active) job.controller.abort();
  await Promise.allSettled(active.map((job) => job.task));
}
