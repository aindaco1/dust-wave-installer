import { access } from 'node:fs/promises';
import { stripVTControlCharacters } from 'node:util';
import { fileURLToPath } from 'node:url';
import { join, dirname, delimiter } from 'node:path';
import { run, home, directory } from './runtime.mjs';
import { cloudflareList } from './cloudflare-hosting.mjs';

export async function toolkitNpm(cwd, args) {
  if (process.platform !== 'win32')
    return run('npm', args, { cwd, timeout: 600000 });
  const candidates = [
    process.env.npm_execpath,
    ...(process.env.PATH || '')
      .split(delimiter)
      .map((p) => join(p, 'node_modules/npm/bin/npm-cli.js')),
  ].filter(Boolean);
  for (const file of candidates) {
    if (
      await access(file).then(
        () => true,
        () => false,
      )
    )
      return run(process.execPath, [file, ...args], { cwd, timeout: 600000 });
  }
  throw new Error('Install Node.js with npm, then reopen the installer.');
}
export async function wranglerCli() {
  const bundled = fileURLToPath(
    new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url),
  );
  if (
    await access(bundled).then(
      () => true,
      () => false,
    )
  )
    return bundled;
  const tools = await directory(join(home, '.tools', 'wrangler-4.171.0'));
  const cli = join(tools, 'node_modules/wrangler/bin/wrangler.js');
  if (
    !(await access(cli).then(
      () => true,
      () => false,
    ))
  )
    await toolkitNpm(tools, [
      'install',
      '--prefix',
      tools,
      '--no-save',
      '--no-audit',
      '--no-fund',
      'wrangler@4.171.0',
    ]);
  return cli;
}
export async function cloudflareLogin() {
  const cli = await wranglerCli(),
    cwd = await directory(join(home, '.tools'));
  // Exclude unrelated shell credentials so the account comes from this browser authorization.
  const env = {
    WRANGLER_SEND_METRICS: 'false',
    CLOUDFLARE_API_TOKEN: undefined,
    CLOUDFLARE_API_KEY: undefined,
    CLOUDFLARE_EMAIL: undefined,
    CF_API_TOKEN: undefined,
    CF_API_KEY: undefined,
    CF_EMAIL: undefined,
  };
  await run(process.execPath, [cli, 'login', '--device'], {
    cwd,
    env,
    timeout: 300000,
  });
  const auth = JSON.parse(
    await run(process.execPath, [cli, 'auth', 'token', '--json'], { cwd, env }),
  );
  if (auth.type !== 'oauth' || !auth.token)
    throw new Error(
      'Cloudflare login did not return an OAuth session. Use a scoped token instead.',
    );
  return { token: auth.token, accounts: await cloudflareAccounts(auth.token) };
}
export async function cloudflareAccounts(token) {
  const rows = await cloudflareList(
    'https://api.cloudflare.com/client/v4/accounts',
    token,
  );
  return rows.map(({ id, name }) => ({ id, name }));
}
// Wrangler owns the device grant and polling. Expose just its approval URL and user code to the browser.
export function devicePrompt(output) {
  const match = stripVTControlCharacters(output).match(
    /please visit:\s*(https:\/\/[^\s]+)\s+and enter the code:\s*([a-z\d-]{4,24})(?=\s)/i,
  );
  if (!match) return;
  const url = new URL(match[1]);
  if (
    !['https://dash.cloudflare.com/oauth2/device', 'https://dash.cloudflare.com/oauth2/device/verify'].includes(url.href) ||
    url.username ||
    url.password
  )
    return;
  return {
    pendingApproval: true,
    userCode: match[2],
    verificationUrl: url.href,
    message:
      'Enter ' +
      match[2] +
      ' in Cloudflare. After approval, return here and check the connection.',
    links: [{ label: 'Approve setup in Cloudflare', url: url.href }],
  };
}

export async function hostedCloudflareLogin(showPrompt, signal, product) {
  const entry = join(dirname(await wranglerCli()), '../wrangler-dist/cli.js');
  const { nativeCloudflareLogin } = await import('./native-cloudflare.mjs');
  return nativeCloudflareLogin(showPrompt, signal, product, entry);
}
