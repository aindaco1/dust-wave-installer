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
  ['/google-calendar.js', 'google-calendar.js'],
  ['/google-calendar-config.js', 'google-calendar-config.js'],
  ['/email-setup.js', 'email-setup.js'],
  ['/style.css', 'style.css'],
]);
const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
export async function launch({ port = 0, open = false } = {}) {
  const token = randomBytes(32).toString('base64url'),
    busy = new Set();
  let origin;
  const conn = connections(() => origin);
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
    if (!origin || req.headers.host !== new URL(origin).host)
      return send(403, 'text/plain', 'Open the installer from its launcher.');
    try {
      const url = new URL(req.url, origin);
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
        const { html } = await conn.callback(url);
        return send(
          200,
          'text/html',
          '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Provider connection · Dust Wave Installer</title><main>' +
            html +
            '</main></html>',
        );
      }
      if (!url.pathname.startsWith('/api/'))
        return send(404, 'text/plain', 'Page not found.');
      const presented = Buffer.from(req.headers.authorization || ''),
        expected = Buffer.from('Bearer ' + token);
      if (
        (req.headers.origin && req.headers.origin !== origin) ||
        presented.length !== expected.length ||
        !timingSafeEqual(presented, expected)
      )
        return send(
          403,
          'application/json',
          JSON.stringify({
            error: 'Reopen the launcher to authorize this tab.',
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
        result = { products };
      } else if (req.method === 'GET' && url.pathname === '/api/installations')
        result = await installations();
      else if (
        req.method === 'POST' &&
        req.headers['content-type']?.split(';')[0] === 'application/json'
      ) {
        const webRequest = new Request(origin + url.pathname, {
          method: 'POST',
          headers: req.headers,
          body: Readable.toWeb(req),
          duplex: 'half',
        });
        const input = await readJsonObject(webRequest, 32768);
        const key = (input.owner + '/' + input.repo).toLowerCase();
        if (busy.has(key))
          throw new Error('Another step for this installation is running.');
        busy.add(key);
        try {
          const perform = async () => {
            switch (url.pathname) {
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
                result = await withUpdate(input);
                break;
              case '/api/update':
                result = await withUpdate(input, true);
                break;
              case '/api/provider':
                result = await provider(input, {
                  ...conn,
                  deploy: async (i, s, dir) =>
                    (await import('./deployment.mjs')).deploy(i, s, dir, conn),
                });
                break;
              default:
                return send(
                  404,
                  'application/json',
                  JSON.stringify({ error: 'Unknown installer action.' }),
                );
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
        error.status === 413 ? 413 : 400,
        'application/json',
        JSON.stringify({ error: publicError(error) }),
      );
    }
  });
  server.requestTimeout = 120000;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  origin = 'http://127.0.0.1:' + server.address().port;
  const url = origin + '/#token=' + token;
  if (open) openBrowser(url);
  return { server, url, origin, token, drain: installServerDrain({ server }) };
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
