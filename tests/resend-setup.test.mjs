import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connections } from '../src/connections.mjs';
import {
  applyEmailDns,
  checkTestEmail,
  createSendingKey,
  verifiedSendingDomain,
  emailDomain,
  resendDomains,
} from '../src/resend-setup.mjs';

const domain = 'mail.example.org';
const connection = {
  base: 'https://api.cloudflare.com/client/v4/accounts/' + 'a'.repeat(32),
  key: 'fixture-cf',
};
const s = {
  owner: 'studio',
  repo: 'book',
  name: 'Studio',
  adminEmail: 'owner@example.org',
};

test('OAuth approval stays with the selected installation and latest account', async (t) => {
  const origin = 'http://127.0.0.1:9999';
  const conn = connections(() => origin);
  let exchanged = 0;
  const revoked = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(new URL(url).hostname, 'api.resend.com');
    if (url.endsWith('/register')) {
      const request = JSON.parse(opts.body);
      assert.deepEqual(request.redirect_uris, [origin + '/oauth/resend']);
      assert.equal(request.scope, 'full_access');
      return Response.json({ client_id: 'registered' });
    }
    if (url.endsWith('/token')) {
      assert.ok(opts.body.get('code_verifier'));
      exchanged++;
      return Response.json({ access_token: 'fixture-grant' });
    }
    assert.ok(url.endsWith('/revoke'));
    revoked.push(opts.body.get('token'));
    return Response.json({});
  });
  const start = async () => {
    const approval = new URL((await conn.connectResend(s)).url);
    assert.equal(
      approval.origin + approval.pathname,
      'https://api.resend.com/oauth/authorize',
    );
    assert.equal(approval.searchParams.get('code_challenge_method'), 'S256');
    return new URL(
      origin +
        '/oauth/resend?code=code&state=' +
        approval.searchParams.get('state'),
    );
  };
  const old = await start(),
    current = await start();
  await assert.rejects(conn.callback(old), /newer Resend/);
  assert.equal(exchanged, 0);
  await conn.callback(current);
  assert.equal(conn.resendKey(s), 'fixture-grant');
  assert.equal(conn.resendKey({ ...s, repo: 'other' }), undefined);
  const expired = await start();
  assert.deepEqual(revoked, ['fixture-grant']);
  assert.equal(conn.resendKey(s), undefined);
  await conn.forget(s);
  await assert.rejects(conn.callback(expired), /newer Resend/);
});

test('Resend approval reports denial, callback failure, link expiry and grant lifetime for the right installation', async (t) => {
  const origin = 'http://127.0.0.1:12345';
  const conn = connections(() => origin);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let exchanges = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    const path = new URL(url).pathname;
    if (path === '/oauth/register') return Response.json({ client_id: 'fixture' });
    if (path === '/oauth/revoke') return Response.json({});
    assert.equal(path, '/oauth/token');
    exchanges++;
    return Response.json({ access_token: 'fictional-grant', expires_in: 5 });
  });
  const start = async () => {
    const result = await conn.connectResend(s);
    assert.equal(result.status, 'pending');
    assert.equal(conn.resendStatus(s).url, result.url);
    return new URL(origin + '/oauth/resend?state=' + new URL(result.url).searchParams.get('state'));
  };
  assert.equal(conn.resendStatus(s).status, 'idle');
  const denied = await start();
  assert.equal(conn.hasPendingApproval(), true);
  denied.searchParams.set('error', 'access_denied');
  assert.match((await conn.callback(denied)).html, /declined/);
  assert.equal(conn.resendStatus(s).status, 'denied');
  assert.equal(conn.hasPendingApproval(), false);
  assert.equal(conn.resendStatus({ ...s, repo: 'unrelated' }).status, 'idle');
  await assert.rejects(conn.callback(denied), /expired/);
  const old = await start();
  now += 16 * 60000;
  assert.equal(conn.resendStatus(s).status, 'expired');
  old.searchParams.set('code', 'too-late');
  await assert.rejects(conn.callback(old), /expired/);
  assert.equal(exchanges, 0);
  const malformed = await start();
  malformed.searchParams.set('code', '!');
  await assert.rejects(conn.callback(malformed), /approve/);
  assert.equal(conn.resendStatus(s).status, 'failed');
  const approved = await start();
  approved.searchParams.set('code', 'accepted');
  await conn.callback(approved);
  assert.equal(conn.resendStatus(s).status, 'connected');
  assert.equal(conn.resendStatus(s).url, undefined);
  assert.equal(conn.resendKey(s), 'fictional-grant');
  now += 6000;
  assert.equal(conn.resendKey(s), undefined);
  assert.equal(conn.resendStatus(s).status, 'expired');
  assert.equal(exchanges, 1);
});

test('verified sender discovery, review, conflicts and partial DNS retries preserve unrelated records', async (t) => {
  const records = [
    {
      record: 'SPF',
      type: 'MX',
      name: 'send.mail',
      value: 'mx.example.net',
      priority: 10,
    },
    { record: 'SPF', type: 'TXT', name: 'send', value: 'v=spf1 mx ~all' },
    {
      record: 'DKIM',
      type: 'TXT',
      name: 'resend._domainkey.mail.example.org.',
      value: 'p=dkim',
    },
    {
      record: 'Receiving',
      type: 'MX',
      name: '@',
      value: 'inbound.example.net',
      priority: 20,
    },
  ];
  const row = { name: domain, id: 'domain', status: 'pending' };
  const allDns = new Map([
    [
      'resend._domainkey.mail.example.org',
      [{ type: 'TXT', content: 'other key' }],
    ],
  ]);
  const writes = [];
  let fail = true;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const u = new URL(url);
    if (u.hostname === 'api.resend.com') {
      assert.equal(opts.headers.Authorization, 'Bearer setup');
      if (u.pathname === '/domains') {
        assert.equal(opts.method, 'GET');
        return u.searchParams.has('after')
          ? Response.json({ data: [row] })
          : Response.json({
              data: [
                {
                  id: 'other',
                  name: 'other.example',
                  capabilities: { sending: 'disabled' },
                },
              ],
              has_more: true,
            });
      }
      if (u.pathname.endsWith('/verify')) row.status = 'verified';
      return Response.json({ ...row, records });
    }
    assert.equal(opts.headers.Authorization, 'Bearer fixture-cf');
    if (u.pathname.endsWith('/zones'))
      return Response.json({
        result:
          u.searchParams.get('name') === 'example.org'
            ? [{ id: 'zone', status: 'active' }]
            : [],
      });
    assert.ok(u.pathname.endsWith('/zones/zone/dns_records'));
    if (opts.method === 'GET')
      return Response.json({
        result: allDns.get(u.searchParams.get('name')) || [],
      });
    const record = JSON.parse(opts.body);
    if (fail && record.type === 'TXT')
      return new Response(null, { status: 503 });
    allDns.set(record.name, [...(allDns.get(record.name) || []), record]);
    writes.push(record);
    return Response.json({ result: record });
  });
  assert.deepEqual((await resendDomains('setup')).domains, [
    { name: domain, status: 'pending' },
  ]);
  const review = await emailDomain({ domain, resendSetupKey: 'setup' });
  assert.equal(review.records.length, 3);
  const apply = (reviewId = review.reviewId) =>
    applyEmailDns({ domain, reviewId }, 'setup', connection);
  await assert.rejects(apply('outdated'), /review its current/);
  await assert.rejects(apply(), /existing DNS record/);
  assert.equal(writes.length, 0);
  allDns.clear();
  await assert.rejects(apply(), /503/);
  assert.equal(writes.length, 1);
  fail = false;
  assert.equal((await apply()).status, 'verified');
  assert.equal((await apply()).status, 'verified');
  assert.deepEqual(
    writes.map((r) => [r.name, r.type]),
    [
      ['send.mail.example.org', 'MX'],
      ['send.mail.example.org', 'TXT'],
      ['resend._domainkey.mail.example.org', 'TXT'],
    ],
  );
});

test('test email needs verified sending, targets the configured owner and reads delivery from Resend', async (t) => {
  const row = {
    id: 'sender',
    name: domain,
    status: 'pending',
    capabilities: { sending: 'enabled' },
  };
  const sends = [],
    state = { data: {}, save: async () => {} };
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const u = new URL(url);
    assert.equal(u.hostname, 'api.resend.com');
    if (u.pathname === '/domains') return Response.json({ data: [row] });
    if (u.pathname === '/domains/sender') return Response.json(row);
    if (u.pathname === '/emails/test-id')
      return Response.json({ last_event: 'delivered', text: 'private' });
    assert.equal(u.pathname, '/emails');
    const message = JSON.parse(opts.body);
    assert.deepEqual(message.to, [s.adminEmail]);
    assert.equal(message.from, 'hello@' + domain);
    sends.push(opts.headers['Idempotency-Key']);
    return Response.json({ id: 'test-id' });
  });
  const input = {
    action: 'email-test',
    emailFrom: 'hello@' + domain,
    to: 'someone-else@example.net',
  };
  const send = () => checkTestEmail(s, input, 'setup', state);
  const check = () =>
    checkTestEmail(s, { action: 'email-test-status' }, 'setup', state);
  await assert.rejects(check(), /Send a setup email/);
  await assert.rejects(send(), /Verify your sending domain/);
  row.status = 'verified';
  row.capabilities.sending = 'disabled';
  await assert.rejects(send(), /Verify your sending domain/);
  assert.equal(sends.length, 0);
  row.capabilities.sending = 'enabled';
  assert.equal((await send()).status, 'accepted');
  await send();
  assert.equal(sends.length, 2);
  assert.equal(sends[0], sends[1]);
  assert.deepEqual(state.data, { testEmailId: 'test-id' });
  const result = await check();
  assert.equal(result.status, 'delivered');
  assert.ok(!JSON.stringify(result).includes('private'));
});

test('setup key issues a sending-only app key scoped to the verified domain ID', async (t) => {
  let domainId,
    writes = 0;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const u = new URL(url);
    assert.equal(opts.headers.Authorization, 'Bearer management-fixture');
    if (u.pathname === '/domains')
      return Response.json({ data: [{ id: 'owned', name: domain }] });
    if (u.pathname === '/domains/owned')
      return Response.json({ id: domainId, name: domain, status: 'verified' });
    assert.equal(u.pathname, '/api-keys');
    assert.deepEqual(JSON.parse(opts.body), {
      name: 'book sender',
      permission: 'sending_access',
      domain_id: 'owned',
    });
    writes++;
    return Response.json({ id: 'key-id', token: 'sending-only-fixture' });
  });
  await assert.rejects(
    verifiedSendingDomain(domain, 'management-fixture'),
    /sending domain/,
  );
  await assert.rejects(
    createSendingKey('book', undefined, 'management-fixture'),
    /verified sending domain/,
  );
  assert.equal(writes, 0);
  domainId = 'owned';
  const id = await verifiedSendingDomain(domain, 'management-fixture');
  assert.equal(
    (await createSendingKey('book', id, 'management-fixture')).token,
    'sending-only-fixture',
  );
  assert.equal(writes, 1);
});
