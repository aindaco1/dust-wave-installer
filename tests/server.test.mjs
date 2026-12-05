import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from '../src/server.mjs';
import { settingsFor } from '../src/catalog.mjs';
import { emailDomain, provider } from '../src/providers.mjs';

test('local browser requires its launch session and origin for API work', async (t) => {
  const app = await launch();
  t.after(() => {
    app.drain.dispose();
    app.server.closeAllConnections();
    app.server.close();
  });
  assert.equal((await fetch(app.origin + '/')).status, 200);
  assert.equal((await fetch(app.origin + '/api/catalog')).status, 403);
  const headers = { authorization: 'Bearer ' + app.token };
  assert.equal(
    (
      await fetch(app.origin + '/api/catalog', {
        headers: { ...headers, origin: 'https://other.example' },
      })
    ).status,
    403,
  );
  const res = await fetch(app.origin + '/api/catalog', { headers });
  assert.equal((await res.json()).products.length, 4);
  const bad = await fetch(app.origin + '/api/plan', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: '[]',
  });
  assert.equal(bad.status, 400);
  const big = await fetch(app.origin + '/api/plan', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ value: 'x'.repeat(33000) }),
  });
  assert.equal(big.status, 413);
});
test('Resend discovery and retry find an existing domain and read its current DNS records', async (t) => {
  const calls = [];
  let status = 'pending';
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const u = new URL(url);
    calls.push(opts.method + ' ' + u.pathname);
    assert.equal(u.hostname, 'api.resend.com');
    assert.equal(opts.headers.Authorization, 'Bearer fake-access');
    if (u.pathname === '/domains')
      return Response.json({
        data: [{ id: 'demo', name: 'mail.example.org', status }],
      });
    if (u.pathname === '/domains/demo/verify') {
      status = 'verified';
      return Response.json({ id: 'demo' });
    }
    return Response.json({
      id: 'demo',
      status,
      records: [
        { record: 'SPF', name: 'send', type: 'MX', priority: 10, value: 'mx.example.org' },
      ],
    });
  });
  const x = {
    domain: 'mail.example.org',
    resendKey: 'fake-access',
    action: 'email-domain',
  };
  assert.equal((await emailDomain(x)).records[0].type, 'MX');
  assert.equal(
    (await emailDomain({ ...x, action: 'email-verify' })).status,
    'verified',
  );
  await emailDomain({ ...x, action: 'email-verify' });
  assert.equal(
    calls.filter((x) => x === 'POST /domains/demo/verify').length,
    1,
  );
  assert.equal(calls.includes('POST /domains'), false);
});
test('useful owner input errors are shown before any preparation', () => {
  const s = {
    product: 'portfolio',
    name: 'A Studio',
    owner: 'studio',
    repo: 'site',
    adminEmail: 'artist@example.org',
    siteUrl: 'https://studio.example.org',
    workerUrl: 'https://api.example.org',
    workerName: 'studio-editor',
    timezone: 'UTC',
  };
  assert.equal(settingsFor(s).name, s.name);
  assert.throws(() => settingsFor({ ...s, repo: '../site' }));
  assert.throws(() => settingsFor({ ...s, workerUrl: s.siteUrl }));
  assert.throws(() =>
    settingsFor({ ...s, siteUrl: 'https://foo:bar@studio.example.org' }),
  );
});
