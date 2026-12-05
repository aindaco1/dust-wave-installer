import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { installServerDrain } from '@dustwave/node-core/server-drain';
import { readJsonObject } from '@dustwave/worker-core/request-validation';
import { descriptions, recipeFor, plan, destination } from './catalog.mjs';
import { install, installations, publish, withUpdate } from './projects.mjs';
import { connections, openBrowser } from './connections.mjs';
import { provider, installState } from './providers.mjs';
import { withInstallLock } from './operation-lock.mjs';
import { publicError } from './runtime.mjs';

const assets = new Map([
  ['/', 'index.html'],
  ['/app.js', 'app.js'],
  ['/onboarding.js', 'onboarding.js'],
  ['/ui.js', 'ui.js'],
  ['/providers.js', 'providers.js'],
  ['/stripe-credentials.js', 'stripe-credentials.js'],
  ['/google-calendar.js', 'google-calendar.js'],
  ['/google-calendar-config.js', 'google-calendar-config.js'],
  ['/email-setup.js', 'email-setup.js'],
  ['/style.css', 'style.css'],
]);
const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
export const codespacesPort = 4317;

export function codespaceOrigin(env) {
  const name = env.CODESPACE_NAME || '';
  const domain = env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN;
  if (env.CODESPACES !== 'true' || domain !== 'app.github.dev' ||
      !/^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/.test(name)) {
    throw new Error('Open this workspace in a GitHub.com Codespace to use the hosted installer.');
  }
  return 'https://' + name + '-' + codespacesPort + '.' + domain;
}

export async function launch({
  port, open = false, codespaces, native = false, createSite = native
    ? async (input, conn) => (await import('./native-repo.mjs')).createNativeSite(input, conn)
    : async (input, conn) =>
    (await import('./hosted-site.mjs')).createHostedSite(input, conn),
} = {}) {
  const token = randomBytes(32).toString('base64url'),
    busy = new Set();
  const deploying = new Set();
  let updating = false, callbacks = 0;
  const hosted = Boolean(codespaces);
  let origin = hosted ? codespaceOrigin(codespaces) : undefined;
  const hosts = new Set();
  const hostedLock = 'hosted:create-site';
  const conn = connections(() => origin, { hosted, native });
  const server = http.createServer(async (req, res) => {
    const send = (status, type, body) => {
      res.writeHead(status, { 'Content-Type': type + '; charset=utf-8' });
      res.end(body);
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://github.com; img-src 'self' data:; connect-src 'self'",
    );
    if (!hosts.has(req.headers.host))
      return send(403, 'text/plain', 'Open the installer from its launcher.');
    try {
      const url = new URL(req.url, origin);
      if (url.origin !== origin) return send(403, 'text/plain', 'Invalid installer origin.');
      if (req.method === 'GET' && assets.has(url.pathname)) {
        const file = assets.get(url.pathname);
        return send(
          200,
          mime[file.split('.').pop()],
          await readFile(new URL('../public/' + file, import.meta.url)),
        );
      }
      if (
        req.method === 'GET' &&
        (url.pathname.startsWith('/connect/github/') ||
          ['/oauth/github', '/oauth/resend'].includes(url.pathname))
      ) {
        if (updating) return send(503, 'text/plain', 'Dust Wave Installer is restarting for an update.');
        callbacks++;
        let html, status = 200;
        try {
          ({ html } = await conn.callback(url));
        } catch (error) {
          if (url.pathname !== '/oauth/resend') throw error;
          status = 400;
          html = '<h1>Resend approval could not finish</h1><p>Return to Dust Wave Installer and choose Connect Resend to start a new approval.</p>';
        }
        finally { callbacks--; }
        return send(
          status,
          'text/html',
          '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Provider connection · Dust Wave Installer</title><main>' +
            html +
            '</main></html>',
        );
      }
      if (!url.pathname.startsWith('/api/'))
        return send(404, 'text/plain', 'Page not found.');
      const presented = Buffer.from((hosted ? req.headers['x-dust-wave-session'] : req.headers.authorization) || ''),
        expected = Buffer.from(hosted ? token : 'Bearer ' + token);
      if (
        (req.headers.origin && req.headers.origin !== origin) ||
        presented.length !== expected.length ||
        !timingSafeEqual(presented, expected)
      )
        return send(
          403,
          'application/json',
          JSON.stringify({
            error: hosted
              ? 'Reopen the private link in .local/OPEN-INSTALLER.md in your Codespace.'
              : 'Reopen the launcher to authorize this tab.',
          }),
        );
      let result;
      if (req.method === 'GET' && url.pathname === '/api/catalog') {
        const products = await Promise.all(
          Object.entries(descriptions).map(async ([id, description]) => {
            const recipe = await recipeFor(id);
            return {
              id,
              name: recipe.name,
              description,
              version: recipe.version,
            };
          }),
        );
        result = { products, hosted, ...(native && { native: true }) };
      } else if (req.method === 'GET' && url.pathname === '/api/installations')
        result = await installations();
      else if (
        req.method === 'POST' &&
        req.headers['content-type']?.split(';')[0] === 'application/json'
      ) {
        const creating = url.pathname === '/api/create-site';
        if (creating && !hosted && !native)
          return send(404, 'application/json', JSON.stringify({ error: 'Create Site requires a Codespace.' }));
        if (native && ['/api/install', '/api/publish'].includes(url.pathname))
          throw new Error('Use Create site to publish from the desktop app.');
        const webRequest = new Request(origin + url.pathname, {
          method: 'POST',
          headers: req.headers,
          body: Readable.toWeb(req),
          duplex: 'half',
        });
        const input = await readJsonObject(webRequest, 32768);
        if (updating) throw Error('Dust Wave Installer is restarting for an update.');
        const key = creating ? hostedLock : (input.owner + '/' + input.repo).toLowerCase();
        if (busy.has(key) || busy.has(hostedLock) || (creating && busy.size))
          throw new Error('Another step for this installation is running.');
        busy.add(key);
        try {
          const perform = async () => {
            switch (url.pathname) {
              case '/api/create-site':
                result = await createSite(input, conn);
                break;
              case '/api/plan':
                result = plan(input);
                break;
              case '/api/install': {
                const accountId = input.onboardingAccountId;
                const session = accountId
                  ? conn.selectSetupAccount(accountId)
                  : null;
                if (session) {
                  const state = await installState(destination(input));
                  if (state.data.account && state.data.account !== accountId)
                    throw new Error(
                      'Select the Cloudflare account previously used to provision this installation.',
                    );
                }
                result = await install(input, {
                  onboardingAccountId: session ? accountId : undefined,
                });
                if (session) conn.linkSetupAccount(input, session);
                break;
              }
              case '/api/publish':
                result = await publish(input);
                break;
              case '/api/update-check':
                result = native ? await (await import('./native-updates.mjs')).nativeUpdate(input) : await withUpdate(input);
                break;
              case '/api/update':
                result = native ? await (await import('./native-updates.mjs')).nativeUpdate(input, true) : await withUpdate(input, true);
                break;
              case '/api/provider':
                result = await provider(input, {
                  ...conn,
                  native,
                  ...(native && {
                    project: (await import('./native-repo.mjs')).nativeProject,
                    deployStatus: async (i, s) => (await import('./native-deploy.mjs')).nativeDeployStatus(i, s, conn),
                  }),
                  deploy: native ? async (i, s) => (await import('./native-deploy.mjs')).nativeDeploy(i, s, conn) : async (i, s, dir) =>
                    (await import('./deployment.mjs')).deploy(i, s, dir, conn),
                });
                if (native && ['deploy','deploy-status'].includes(input.action)) {
                  if (['building','pages-pending'].includes(result.status)) deploying.add(key);
                  else if (['ready','failed','not-started'].includes(result.status)) deploying.delete(key);
                }
                break;
              default:
                throw Object.assign(new Error('Unknown installer action.'), { status: 404 });
            }
          };
          if (url.pathname === '/api/plan') await perform();
          else await withInstallLock(key, perform);
        } finally {
          busy.delete(key);
        }
      } else
        return send(
          405,
          'application/json',
          JSON.stringify({ error: 'Unsupported installer request.' }),
        );
      send(200, 'application/json', JSON.stringify(result));
    } catch (error) {
      send(
        [404, 413].includes(error.status) ? error.status : 400,
        'application/json',
        JSON.stringify({ error: publicError(error, { hosted, native }) }),
      );
    }
  });
  server.once('close', conn.stopApprovals);
  server.requestTimeout = 120000;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port ?? (hosted ? codespacesPort : 0), '127.0.0.1', resolve);
  });
  const loopback = '127.0.0.1:' + server.address().port;
  origin ||= 'http://' + loopback;
  hosts.add(loopback);
  if (hosted) {
    // The forwarding proxy may retain the public Host or use a loopback Host.
    hosts.add(new URL(origin).host);
    hosts.add('localhost:' + codespacesPort);
  }
  const url = origin + '/#token=' + token;
  if (open && !hosted) openBrowser(url);
  return { server, url, origin, token, drain: installServerDrain({ server }),
    reserveUpdate() {
      if (!native || busy.size || callbacks || deploying.size || conn.hasPendingApproval() || conn.githubApprovalPending?.()) return false;
      updating = true;
      return true;
    },
    cancelUpdate() { updating = false; },
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const app = await launch({
    port: Number(process.env.DUST_WAVE_INSTALLER_PORT || 0),
    open: process.argv.includes('--open'),
  });
  console.log('Dust Wave Installer is running on this computer.\n' + app.url);
}
