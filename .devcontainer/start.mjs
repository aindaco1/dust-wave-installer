import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { chmod, mkdir, open, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(import.meta.url);
const workspace = dirname(dirname(script));
const local = join(workspace, '.local');
const startFile = join(local, 'OPEN-INSTALLER.md');
// A Codespace preserves /workspaces across rebuilds, including sibling directories.
const state = join(dirname(workspace), '.dust-wave-installer');

export function installerEnv(inherited, privateDir) {
  const env = { ...inherited };
  for (const key of Object.keys(env)) {
    if (/^(?:GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|GITHUB_ENTERPRISE_TOKEN|GH_HOST|GIT_ASKPASS|SSH_ASKPASS|GIT_CONFIG(?:_.*)?|VSCODE_GIT_.*)$/.test(key))
      delete env[key];
  }
  return {
    ...env,
    DUST_WAVE_INSTALLER_HOME: privateDir,
    GH_CONFIG_DIR: join(privateDir, 'github-cli'),
    GH_BROWSER: 'true',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: '3',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraHeader',
    GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: 'credential.https://github.com.helper',
    GIT_CONFIG_VALUE_1: '',
    GIT_CONFIG_KEY_2: 'credential.https://github.com.helper',
    GIT_CONFIG_VALUE_2: '!gh auth git-credential',
  };
}

async function serve() {
  const { launch } = await import('../src/server.mjs');
  const { url } = await launch({ codespaces: process.env });
  const text = '# Open Dust Wave Installer\n\n[Open Dust Wave Installer](' + url + ')\n\n' +
    'Ctrl-click the link (Command-click on Mac) to open your installer in a separate browser tab. ' +
    'This private link grants access to your setup session. Keep it in this Codespace. ' +
    'After a restart, open this file again for the new link.\n';
  const stage = startFile + '.' + randomUUID();
  await writeFile(stage, text, { mode: 0o600, flag: 'wx' });
  await rename(stage, startFile);
}

async function supervise() {
  const { withInstallLock } = await import('../src/operation-lock.mjs');
  // The OS releases the lock on suspension or termination, including abrupt exits.
  await withInstallLock('codespaces:supervisor', async () => {
    while (true) {
      const child = spawn(process.execPath, [script, '--serve'], { stdio: 'inherit' });
      await once(child, 'exit');
      await delay(1000);
    }
  });
}

async function ready(origin, port) {
  try {
    const text = await readFile(startFile, 'utf8');
    const url = new URL(text.match(/\[Open Dust Wave Installer\]\(([^)]+)\)/)?.[1]);
    if (url.origin !== origin || !/^#token=[\w-]{43}$/.test(url.hash)) return false;
    const response = await fetch('http://127.0.0.1:' + port + '/api/catalog', {
      headers: { 'X-Dust-Wave-Session': url.hash.slice(7) },
      redirect: 'error', signal: AbortSignal.timeout(1000),
    });
    return response.ok && (await response.json()).hosted === true;
  } catch {
    return false;
  }
}

async function start() {
  const { codespaceOrigin, codespacesPort } = await import('../src/server.mjs');
  const origin = codespaceOrigin(process.env);
  for (const directory of [local, state, process.env.GH_CONFIG_DIR]) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700);
  }
  if (await ready(origin, codespacesPort)) return;
  const log = await open(join(local, 'installer.log'), 'a', 0o600);
  try {
    const supervisor = spawn(process.execPath, [script, '--supervise'], {
      cwd: workspace, detached: true, stdio: ['ignore', log.fd, log.fd],
    });
    supervisor.unref();
  } finally {
    await log.close();
  }
  for (let attempt = 0; attempt < 60; attempt++) {
    if (await ready(origin, codespacesPort)) return;
    await delay(500);
  }
  throw new Error('Open .local/installer.log for startup details, then restart this Codespace.');
}

if (import.meta.main) {
  process.umask(0o077);
  const env = installerEnv(process.env, state);
  for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
  Object.assign(process.env, env);
  if (process.argv.includes('--serve')) await serve();
  else if (process.argv.includes('--supervise')) await supervise();
  else await start();
}
