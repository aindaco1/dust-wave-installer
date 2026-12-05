import {
  runCapturedProcess,
  runManagedCommand,
} from '@dustwave/node-core/process';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

export const home =
  process.env.DUST_WAVE_INSTALLER_HOME ||
  join(homedir(), 'Dust Wave Installations');
export async function jsonFile(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw error;
  }
}
export async function saveJson(file, data) {
  const stage = file + '.' + randomUUID();
  await writeFile(stage, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  await rename(stage, file);
}
export async function directory(dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}
export async function run(
  command,
  args,
  { cwd, env, limit = 8 * 1024 * 1024, timeout = 300000 } = {},
) {
  const result = await runCapturedProcess(command, args, {
    cwd,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GH_PROMPT_DISABLED: '1',
      ...env,
    },
    timeoutMs: timeout,
    maximumOutputBytes: limit,
    processGroup: true,
  });
  return result.stdout;
}
export const git = (cwd, ...args) =>
  run(
    'git',
    [
      '-c',
      'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'),
      '-c',
      'credential.https://github.com.helper=',
      '-c',
      'credential.https://github.com.helper=!gh auth git-credential',
      '-c',
      'core.autocrlf=false',
      '-c',
      'commit.gpgSign=false',
      '-c',
      'user.name=Dust Wave Installer',
      '-c',
      'user.email=installer@localhost',
      ...args,
    ],
    { cwd, timeout: 600000 },
  );
export function publicError(error, { hosted = false } = {}) {
  if (error.kind === 'exit' && /refusing to allow.*workflow|workflow[s]? (?:scope|permission)/i.test(error.stderr || ''))
    return 'Sign in to GitHub again and allow workflow access so the installer can publish this app’s deployment files. Then retry.';
  if (error.kind === 'spawn')
    return hosted
      ? 'A setup tool could not start in your GitHub workspace. Restart the Codespace and reopen the installer.'
      : 'A required command could not start. Check that Git and GitHub CLI are installed.';
  if (error.kind === 'exit')
    return 'The command failed. Check the selected account, repository access, and network connection, then retry.';
  if (error.kind)
    return (
      'The operation could not finish (' +
      error.kind +
      '). Retry when the connection is ready.'
    );
  if (error.code && /^E[A-Z]+$/.test(error.code))
    return (
      'Could not access the installation files (' + error.code + ').'
    );
  return error.message || 'The operation could not finish.';
}

// gh reads secret values from stdin. Command-line arguments and diagnostics contain only the name.
export async function ghSecret(ownerRepo, name, value) {
  await runManagedCommand('gh', ['secret', 'set', name, '--repo', ownerRepo], {
    input: value,
    stdio: ['pipe', 'ignore', 'ignore'],
    timeoutMs: 30000,
    env: { ...process.env, GH_PROMPT_DISABLED: '1' },
  });
}
