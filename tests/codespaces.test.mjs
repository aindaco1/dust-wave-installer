import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { installerEnv } from '../.devcontainer/start.mjs';

const sandbox = await mkdtemp(join(tmpdir(), 'dw-codespaces-'));
process.env.DUST_WAVE_INSTALLER_HOME = join(sandbox, 'work');
after(() => rm(sandbox, { recursive: true, force: true }));
const { launch, codespaceOrigin } = await import('../src/server.mjs');
const codespaces = {
  CODESPACES: 'true', CODESPACE_NAME: 'sample-space-42',
  GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'app.github.dev',
};
const publicOrigin = 'https://sample-space-42-4317.app.github.dev';

function request(app, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port: app.server.address().port, path,
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    }, res => {
      res.setEncoding('utf8');
      let text = '';
      res.on('data', part => { text += part; });
      res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

async function appFor(t, options) {
  const app = await launch({ port: 0, ...options });
  t.after(async () => {
    app.drain.dispose();
    app.server.closeAllConnections();
    await new Promise(resolve => app.server.close(resolve));
  });
  return app;
}

test('Codespaces launch accepts only the documented GitHub.com origin from its environment', () => {
  assert.equal(codespaceOrigin(codespaces), publicOrigin);
  for (const change of [
    { CODESPACES: 'false' }, { CODESPACE_NAME: 'space.other' },
    { CODESPACE_NAME: 'a'.repeat(59) }, { CODESPACE_NAME: '' },
    { GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'app.github.dev.other.example' },
  ]) assert.throws(() => codespaceOrigin({ ...codespaces, ...change }), /GitHub.com Codespace/);
});

test('forwarded pages contain no launch credential and owner APIs require the separate session', async t => {
  const app = await appFor(t, { codespaces });
  const host = new URL(publicOrigin).host;
  const headers = { host, origin: publicOrigin, 'x-dust-wave-session': app.token, cookie: 'proxy=fixture' };
  const root = await request(app, '/', { headers: { host } });
  assert.equal(root.status, 200);
  assert.equal(root.text.includes(app.token), false);
  assert.equal(root.headers['set-cookie'], undefined);
  assert.equal(app.origin, publicOrigin);
  assert.equal(new URL(app.url).hash, '#token=' + app.token);
  assert.equal(app.server.address().address, '127.0.0.1');
  for (const route of ['/api/catalog', '/api/installations', '/api/create-site']) {
    const body = route.endsWith('create-site') ? {} : undefined;
    for (const invalid of [
      { host }, { host, cookie: 'proxy=fixture' }, { host, authorization: 'Bearer ' + app.token },
      { host, 'x-forwarded-host': host, 'x-github-user': 'fixture' },
      { ...headers, host: 'another.example' }, { ...headers, origin: 'https://another.example' },
    ]) assert.equal((await request(app, route, { headers: invalid, body })).status, 403);
  }
  const catalog = JSON.parse((await request(app, '/api/catalog', { headers })).text);
  assert.equal(catalog.hosted, true);
  assert.equal(catalog.products.length, 4);
  assert.equal((await request(app, '/api/installations', { headers })).status, 200);
  const desktop = await appFor(t, {});
  const local = { authorization: 'Bearer ' + desktop.token };
  assert.equal(JSON.parse((await request(desktop, '/api/catalog', { headers: local })).text).hosted, false);
  assert.equal((await request(desktop, '/api/create-site', { headers: local, body: {} })).status, 404);
});

test('one owner create or resume runs at a time across tabs, installations, and provider actions', async t => {
  const first = Promise.withResolvers();
  const release = Promise.withResolvers();
  const calls = [];
  const app = await appFor(t, { codespaces, createSite: async (input, conn) => {
    assert.equal(typeof conn.selectSetupAccount, 'function');
    calls.push(input);
    first.resolve();
    await release.promise;
    return { published: true };
  } });
  const headers = { 'x-dust-wave-session': app.token };
  const data = { owner: 'owner', repo: 'one', requestId: 'b769254a-94d0-45b0-a64a-65f91e05e86b' };
  const opening = request(app, '/api/create-site', { headers, body: data });
  await first.promise;
  for (const [route, body] of [
    ['/api/create-site', data], ['/api/create-site', { ...data, repo: 'two' }],
    ['/api/create-site', { requestId: data.requestId }],
    ['/api/provider', { owner: 'owner', repo: 'two' }],
  ]) {
    const active = await request(app, route, { headers, body });
    assert.equal(active.status, 400);
    assert.match(active.text, /Another step/);
  }
  release.resolve();
  assert.equal((await opening).status, 200);
  const resumed = { requestId: data.requestId };
  assert.equal((await request(app, '/api/create-site', { headers, body: resumed })).status, 200);
  assert.deepEqual(calls, [data, resumed]);
});

test('Resend and GitHub App approval use the exact external callback origin', async t => {
  const settings = { owner: 'fixture', repo: 'portfolio', siteUrl: 'https://fixture.example' };
  const expected = publicOrigin + '/oauth/resend';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (path === '/oauth/register') {
      assert.deepEqual(JSON.parse(options.body).redirect_uris, [expected]);
      return Response.json({client_id: 'fixture-client'});
    }
    assert.equal(path, '/oauth/token');
    assert.equal(options.body.get('redirect_uri'), expected);
    return Response.json({access_token: 'fixture-grant'});
  });
  const app = await appFor(t, { codespaces, createSite: async (input, conn) =>
    input.github ? conn.githubManifest(settings) : conn.connectResend(settings) });
  const headers = {
    'x-dust-wave-session': app.token, origin: publicOrigin,
    'x-forwarded-host': 'another.example', 'x-forwarded-proto': 'http',
  };
  const consent = await request(app, '/api/create-site', { headers, body: {} });
  const url = new URL(JSON.parse(consent.text).url);
  assert.equal(url.searchParams.get('redirect_uri'), expected);
  const path = '/oauth/resend?state=' + url.searchParams.get('state') + '&code=fixture';
  assert.equal((await request(app, path)).status, 200);
  assert.equal((await request(app, path)).status, 400);
  assert.deepEqual(calls, ['/oauth/register','/oauth/token']);
  // gh uses a POSIX script fixture in the Linux Codespaces environment.
  if (process.platform !== 'win32') {
    const bin = join(sandbox, 'fixture-bin');
    await mkdir(bin);
    await writeFile(join(bin, 'gh'), '#!/bin/sh\n[ "$*" = "api --hostname github.com users/fixture" ] || exit 1\necho \'{"type":"User"}\'\n', {mode: 0o700});
    const oldPath = process.env.PATH;
    process.env.PATH = bin + delimiter + oldPath;
    t.after(() => { process.env.PATH = oldPath; });
    const manifest = JSON.parse((await request(app, '/api/create-site', { headers, body: { github: true } })).text);
    const form = new URL(manifest.url);
    assert.equal(form.origin, publicOrigin);
    const html = await request(app, form.pathname, {headers: {host: form.host}});
    assert.equal(html.status, 200);
    assert.ok(html.text.includes(publicOrigin + '/oauth/github'));
    assert.equal(html.text.includes('another.example'), false);
    assert.equal((await request(app, form.pathname)).status, 400);
  }
});

test('installer subprocesses have an isolated gh login and Git credential configuration', async () => {
  const inherited = {
    ...process.env, GH_TOKEN: 'fixture', GITHUB_TOKEN: 'fixture',
    GH_ENTERPRISE_TOKEN: 'fixture', GITHUB_ENTERPRISE_TOKEN: 'fixture',
    GH_CONFIG_DIR: 'previous', GIT_CONFIG_PARAMETERS: 'previous', GIT_CONFIG_KEY_99: 'previous',
    GIT_ASKPASS: 'previous', VSCODE_GIT_IPC_HANDLE: 'previous',
  };
  const env = installerEnv(inherited, sandbox);
  for (const key of ['GH_TOKEN','GITHUB_TOKEN','GH_ENTERPRISE_TOKEN','GITHUB_ENTERPRISE_TOKEN',
    'GIT_CONFIG_PARAMETERS','GIT_CONFIG_KEY_99','GIT_ASKPASS','VSCODE_GIT_IPC_HANDLE']) assert.equal(env[key], undefined);
  assert.equal(env.GH_CONFIG_DIR, join(sandbox, 'github-cli'));
  assert.equal(env.DUST_WAVE_INSTALLER_HOME, sandbox);
  assert.equal(env.GH_BROWSER, 'true');
  assert.equal(inherited.GH_TOKEN, 'fixture');
  if (process.platform === 'win32') return;
  const git = (...args) => execFileSync('git', args, { cwd: sandbox, env, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'http.https://github.com/.extraheader', 'fixture-bootstrap-authorization');
  git('config', 'credential.https://github.com.helper', '!invalid-bootstrap-helper');
  const read = (key) => git('config', '--get-urlmatch', key, 'https://github.com/example/site');
  assert.equal(read('http.extraheader'), '');
  assert.equal(read('credential.helper'), '!gh auth git-credential');
});
