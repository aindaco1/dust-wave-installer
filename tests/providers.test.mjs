import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('sandbox webhooks verify the installation and active deployment before writing, and re-use their endpoint', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dw-provider-'));
  process.env.DUST_WAVE_INSTALLER_HOME = root;
  t.after(() => rm(root, { recursive: true, force: true }));
  const { provider, installState } = await import('../src/providers.mjs');
  const { settingsFor, installationId } = await import('../src/catalog.mjs');
  const s = settingsFor({
    owner: 'studio',
    repo: 'shop',
    product: 'store',
    name: 'Example',
    adminEmail: 'owner@example.org',
    siteUrl: 'https://studio.example.org',
    workerUrl: 'https://api.example.org',
    workerName: 'example-shop',
  });
  const { adminEmail, ...settings } = s;
  const dir = join(root, 'studio', 'shop', '.dust-wave');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'install.json'), JSON.stringify({ settings }));
  const accountId = 'a'.repeat(32);
  const input = {
    ...s,
    action: 'stripe-webhook',
    accountId,
    cloudflareToken: 'cf-test',
    stripeKey: 'sk_test_fixture',
  };
  const state = await installState(s);
  await state.save({
    worker: s.workerName,
    account: accountId,
    deployed: 'release-1',
  });
  const calls = [];
  let owner = 'elsewhere',
    revision = 'release-1',
    mode = 'test',
    hasSecret = false,
    endpoint;
  t.mock.method(globalThis, 'fetch', async (address, opts) => {
    const url = new URL(address);
    const path = url.pathname;
    calls.push([opts.method, url.hostname, path]);
    let result;
    if (path.endsWith('/settings'))
      result = {
        bindings: [
          { name: 'DUST_WAVE_INSTALL_ID', text: owner },
          { name: 'APP_MODE', text: mode },
          ...(hasSecret
            ? [{ name: 'STRIPE_WEBHOOK_SECRET_TEST', type: 'secret_text' }]
            : []),
        ],
      };
    else if (path.endsWith('/deployments'))
      result = { deployments: [{ id: revision }] };
    else if (path.endsWith('/secrets')) {
      assert.deepEqual(JSON.parse(opts.body), {
        name: 'STRIPE_WEBHOOK_SECRET_TEST',
        type: 'secret_text',
        text: 'whsec_fixture',
      });
      revision = 'release-2';
      hasSecret = true;
      result = {};
    } else if (path === '/v1/account')
      return Response.json({ object: 'account', id: 'acct_fixture' });
    else if (path.endsWith('/webhook_endpoints') && opts.method === 'GET')
      return Response.json({
        data: endpoint ? [endpoint] : [],
        has_more: false,
      });
    else if (path.endsWith('/webhook_endpoints') && opts.method === 'POST') {
      endpoint = {
        id: 'we_fixture',
        livemode: false,
        status: 'enabled',
        api_version: opts.body.get('api_version'),
        url: opts.body.get('url'),
        enabled_events: opts.body.getAll('enabled_events[]'),
        metadata: { installer: opts.body.get('metadata[installer]') },
      };
      return Response.json({ ...endpoint, secret: 'whsec_fixture' });
    } else if (path.endsWith('/webhook_endpoints/we_fixture'))
      return Response.json(endpoint);
    else assert.fail('Unexpected provider route: ' + path);
    return Response.json({ success: true, result });
  });
  await assert.rejects(
    provider({ ...input, stripeKey: 'sk_live_fixture' }),
    /sandbox credential/,
  );
  assert.equal(calls.length, 0);
  await assert.rejects(provider(input), /Worker changed/);
  owner = installationId(s);
  mode = 'live';
  await assert.rejects(provider(input), /test mode/);
  mode = 'test';
  revision = 'external-edit';
  await assert.rejects(provider(input), /Worker changed/);
  assert.ok(
    calls.every(
      ([method, domain]) => method === 'GET' && domain === 'api.cloudflare.com',
    ),
  );
  revision = 'release-1';
  assert.match((await provider(input)).message, /signing secret installed/);
  assert.match((await provider(input)).message, /already configured/);
  assert.equal((await installState(s)).data.deployed, 'release-2');
  assert.deepEqual(
    calls.filter(([method]) => method !== 'GET').map(([method]) => method),
    ['POST', 'PUT'],
  );
});
