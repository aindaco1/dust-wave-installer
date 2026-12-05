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
