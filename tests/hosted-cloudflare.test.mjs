import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connections } from '../src/connections.mjs';
import { devicePrompt } from '../src/cloudflare-login.mjs';

const account = { id: '1'.repeat(32), name: 'Weekend Studio' };
const settings = { owner: 'weekend', repo: 'booking' };
const output =
  'To authorize Wrangler, please visit:\n\n  https://dash.cloudflare.com/oauth2/device\n\nand enter the code:\n\n  ABCD-1234\n\n';

test('only a Cloudflare device URL and human confirmation code are shown to the owner', () => {
  const prompt = devicePrompt('unrelated credentials\n' + output);
  assert.equal(
    prompt.links[0].url,
    'https://dash.cloudflare.com/oauth2/device',
  );
  assert.match(prompt.message, /ABCD-1234/);
  const current = devicePrompt(output.replace('oauth2/device', 'oauth2/device/verify').replace('ABCD-1234', 'ab3de9gh'));
  assert.equal(current.verificationUrl, 'https://dash.cloudflare.com/oauth2/device/verify');
  assert.equal(current.userCode, 'ab3de9gh');
  assert.equal(devicePrompt(output.replace('oauth2/device', 'oauth2/other')), undefined);
  assert.doesNotMatch(JSON.stringify(prompt), /unrelated/);
  for (const url of [
    'dash.cloudflare.com.example.org',
    'token@dash.cloudflare.com',
    'dash.cloudflare.com:444',
  ])
    assert.equal(
      devicePrompt(output.replace('dash.cloudflare.com', url)),
      undefined,
    );
});

test('browser approval can be checked repeatedly and reaches only the selected installation', async () => {
  const login = Promise.withResolvers();
  let starts = 0;
  const conn = connections(() => '', {
    hosted: true,
    deviceLogin: async (show) => {
      ++starts;
      show(devicePrompt(output));
      return login.promise;
    },
  });
  assert.ok((await conn.connectCloudflare(null)).pendingApproval);
  assert.ok((await conn.connectCloudflare(null)).pendingApproval);
  assert.throws(() => conn.selectSetupAccount(account.id));
  login.resolve({ token: 'fixture-only', accounts: [account] });
  await new Promise((resolve) => setImmediate(resolve));
  const response = await conn.connectCloudflare(null);
  assert.deepEqual(response.accounts, [account]);
  assert.ok(!JSON.stringify(response).includes('fixture-only'));
  conn.linkSetupAccount(settings, conn.selectSetupAccount(account.id));
  assert.equal(conn.cloudflareKey(settings, account.id), 'fixture-only');
  assert.equal(
    conn.cloudflareKey({ ...settings, repo: 'other' }, account.id),
    undefined,
  );
  assert.equal(starts, 1);
});

test('an abandoned browser approval cannot replace the scoped-token fallback', async (t) => {
  const login = Promise.withResolvers();
  let signal;
  const conn = connections(() => '', {
    hosted: true,
    deviceLogin: async (show, abortSignal) => {
      signal = abortSignal;
      show(devicePrompt(output));
      return login.promise;
    },
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).pathname, '/client/v4/accounts');
    assert.equal(options.headers.Authorization, 'Bearer supplied');
    return Response.json({ result: [account] });
  });
  await conn.connectCloudflare(settings);
  await conn.connectCloudflare(settings, 'supplied');
  assert.equal(signal.aborted, true);
  login.resolve({ token: 'superseded', accounts: [account] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(conn.cloudflareKey(settings, account.id), 'supplied');
});

test('native sign-in polls a specific request and drops superseded browser grants', async () => {
  const grants = [];
  const conn = connections(() => '', { native: true, deviceLogin: async (prompt, signal, product) => {
    assert.equal(product, 'scheduler');
    const grant = Promise.withResolvers();
    grants.push({ grant, signal });
    prompt(devicePrompt(output));
    return grant.promise;
  } });
  const start = () => conn.connectCloudflare(null, null, { product: 'scheduler' });
  const poll = approvalId => conn.connectCloudflare(null, null, { approvalId });
  const first = await start();
  assert.equal(first.userCode, 'ABCD-1234');
  assert.equal((await poll(first.approvalId)).approvalId, first.approvalId);
  const current = await start();
  assert.ok(grants[0].signal.aborted);
  await assert.rejects(poll(first.approvalId), /ended/);
  grants[0].grant.resolve({ token: 'discard', accounts: [account] });
  grants[1].grant.resolve({ token: 'current', accounts: [account] });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual((await poll(current.approvalId)).accounts, [account]);
  await assert.rejects(poll(current.approvalId), /ended/);
  assert.equal(conn.selectSetupAccount(account.id).token, 'current');
  assert.equal(conn.selectSetupAccount(account.id).browserApproval, true);
  assert.equal(grants.length, 2);
});
