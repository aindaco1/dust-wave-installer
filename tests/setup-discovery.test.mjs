import assert from 'node:assert/strict';
import test from 'node:test';
import {
  githubOwners,
  githubRepoCheck,
  localTools,
} from '../src/github-setup.mjs';
import { cloudflareDomains, checkHosting } from '../src/cloudflare-hosting.mjs';
import { connections } from '../src/connections.mjs';

const id = 'a'.repeat(32),
  other = 'b'.repeat(32);
const c = {
  key: 'fixture',
  base: 'https://api.cloudflare.com/client/v4/accounts/' + id,
};
const scheduler = {
  owner: 'studio',
  repo: 'appointments',
  product: 'scheduler',
  siteUrl: 'https://book.example.org',
  workerUrl: 'https://book.example.org',
  workerName: 'studio-book',
};

test('discovery offers authorized GitHub owners and checks alternatives without creating repositories', async () => {
  const graph = (organizations) => ({
    data: {
      viewer: { login: 'studio', organizations: { nodes: organizations } },
    },
  });
  const calls = [];
  const github = async (path, ...args) => {
    calls.push(path);
    if (path === 'graphql') {
      assert.ok(args.includes('--paginate'));
      return [
        graph([{ login: 'read-only', viewerCanCreateRepositories: false }]),
        graph([{ login: 'publisher', viewerCanCreateRepositories: true }]),
      ];
    }
    if (
      path === 'repos/studio/taken' ||
      path === 'repos/studio/studio.github.io'
    )
      return { id: 33 };
    if (path.endsWith('/error'))
      throw Object.assign(new Error('permission'), { http: 403 });
    throw Object.assign(new Error('missing'), { http: 404 });
  };
  assert.deepEqual((await githubOwners(github)).owners, [
    { login: 'studio' },
    { login: 'publisher' },
  ]);
  assert.equal(
    (await githubRepoCheck({ owner: 'publisher', repo: 'new' }, github))
      .available,
    true,
  );
  assert.equal(
    (await githubRepoCheck({ owner: 'studio', repo: 'taken' }, github))
      .suggestion,
    'taken-2',
  );
  assert.equal(
    (
      await githubRepoCheck(
        { owner: 'studio', repo: 'studio.github.io' },
        github,
      )
    ).suggestion,
    undefined,
  );
  assert.equal(
    (await githubRepoCheck({ owner: 'read-only', repo: 'new' }, github))
      .available,
    false,
  );
  await assert.rejects(
    githubRepoCheck({ owner: 'studio', repo: 'error' }, github),
    /permission/,
  );
  assert.equal(calls.includes('repos/read-only/new'), false);
});

test('prerequisite help links only the missing local tool', async () => {
  const result = await localTools(
    'scheduler',
    async (name) => {
      if (name === 'gh') throw Error();
    },
    async () => {},
  );
  assert.deepEqual(result.links, [
    { label: 'Get GitHub CLI', url: 'https://cli.github.com/' },
  ]);
});

test('Cloudflare domain picker paginates within the selected account and provides a fallback for first-time users', async (t) => {
  let denied = false;
  t.mock.method(globalThis, 'fetch', async (input, opts) => {
    const url = new URL(input);
    assert.equal(opts.method, 'GET');
    assert.equal(opts.headers.Authorization, 'Bearer fixture');
    if (url.pathname.endsWith('/subdomain'))
      return Response.json({}, { status: 404 });
    assert.equal(url.searchParams.get('account.id'), id);
    assert.equal(url.searchParams.get('status'), 'active');
    if (denied) return Response.json({}, { status: 403 });
    const i = url.searchParams.get('page');
    return Response.json({
      result: [{ id: i, name: 'site' + i + '.example.org' }],
      result_info: { total_pages: 2 },
    });
  });
  const result = await cloudflareDomains(c);
  assert.deepEqual(
    result.zones.map((r) => r.id),
    ['1', '2'],
  );
  assert.equal(result.subdomain, null);
  assert.ok(result.links[0].url.endsWith('/workers/onboarding'));
  denied = true;
  assert.match((await cloudflareDomains(c)).message, /could not list domains/);
});

test('hosting checks handle known workers.dev addresses, occupied names, DNS and Worker domains using only reads', async (t) => {
  let record,
    routed = false,
    external = false;
  t.mock.method(globalThis, 'fetch', async (input, opts) => {
    const u = new URL(input);
    assert.equal(opts.method, 'GET');
    if (u.pathname.endsWith('/subdomain'))
      return Response.json({ result: { subdomain: 'studio' } });
    if (u.pathname.endsWith('/workers/domains'))
      return Response.json({
        result: routed
          ? [{ hostname: 'book.example.org', service: 'unrelated' }]
          : [],
      });
    if (u.pathname.endsWith('/zones'))
      return Response.json({
        result:
          !external && u.searchParams.get('name') === 'example.org'
            ? [{ id: 'zone' }]
            : [],
      });
    if (u.pathname.endsWith('/dns_records'))
      return Response.json({ result: record ? [record] : [] });
    assert.fail('Unexpected route');
  });
  const free = async () => null,
    inUse = async () => ({ bindings: [] });
  assert.equal((await checkHosting(scheduler, c, free)).available, true);
  assert.equal((await checkHosting(scheduler, c, inUse)).available, false);
  record = { type: 'A', content: '192.0.2.1' };
  assert.equal((await checkHosting(scheduler, c, free)).available, false);
  record = undefined;
  routed = true;
  assert.equal((await checkHosting(scheduler, c, free)).available, false);
  routed = false;
  const workerUrl = 'https://studio-book.studio.workers.dev';
  const store = {
    ...scheduler,
    product: 'store',
    workerUrl,
    siteUrl: 'https://store.example.org',
  };
  assert.equal((await checkHosting(store, c, free)).available, true);
  record = { type: 'CNAME', content: 'studio.github.io.' };
  assert.equal((await checkHosting(store, c, free)).available, true);
  record.content = 'other.github.io';
  assert.equal((await checkHosting(store, c, free)).available, false);
  assert.equal(
    (
      await checkHosting(
        { ...store, workerUrl: 'https://another.studio.workers.dev' },
        c,
        free,
      )
    ).available,
    false,
  );
  external = true;
  assert.match(
    (await checkHosting(store, c, free)).message,
    /DNS with the provider/,
  );
});

test('the selected Cloudflare credential is scoped to the chosen project and account, independent of later sign-ins', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.match(url, /\/accounts\?/);
    return Response.json({
      result: [
        {
          id: opts.headers.Authorization === 'Bearer first' ? id : other,
          name: 'Account',
        },
      ],
    });
  });
  const conn = connections(() => 'http://127.0.0.1');
  assert.throws(() => conn.selectSetupAccount(id));
  const response = await conn.connectCloudflare(null, 'first');
  assert.equal(JSON.stringify(response).includes('first'), false);
  const granted = conn.selectSetupAccount(id);
  assert.throws(() => conn.selectSetupAccount(other));
  conn.linkSetupAccount(scheduler, granted);
  await conn.connectCloudflare(null, 'second');
  assert.throws(() => conn.selectSetupAccount(id));
  assert.equal(conn.cloudflareKey(scheduler, id), 'first');
  assert.throws(() => conn.cloudflareKey(scheduler, other));
  assert.equal(
    conn.cloudflareKey({ ...scheduler, repo: 'different' }, id),
    undefined,
  );
});

test('an unsuccessful Cloudflare reconnection invalidates earlier discovery, including an in-flight login', async (t) => {
  let resume;
  const slow = new Promise((resolve) => {
    resume = resolve;
  });
  t.mock.method(globalThis, 'fetch', async (_, opts) => {
    if (opts.headers.Authorization === 'Bearer slow') await slow;
    if (opts.headers.Authorization === 'Bearer invalid')
      return Response.json({}, { status: 403 });
    return Response.json({ result: [{ id, name: 'Studio' }] });
  });
  const conn = connections(() => 'http://127.0.0.1');
  await conn.connectCloudflare(null, 'first');
  const pending = conn.connectCloudflare(null, 'slow');
  assert.throws(() => conn.selectSetupAccount(id));
  await assert.rejects(conn.connectCloudflare(null, 'invalid'), /403/);
  resume();
  await assert.rejects(pending, /newer Cloudflare connection/);
  assert.throws(() => conn.selectSetupAccount(id));
});

test('native Pages domain review checks public DNS when the browser grant cannot read records', async t => {
  const s = { ...scheduler, product: 'pool', siteUrl: 'https://pool.example.org', workerUrl: 'https://studio-book.studio.workers.dev' };
  let answer, status = 0, publicReads = 0;
  t.mock.method(globalThis, 'fetch', async (input, opts) => {
    const url = new URL(input);
    assert.equal(opts.method, 'GET');
    if (url.hostname === 'cloudflare-dns.com') {
      publicReads++;
      assert.equal(opts.headers.Authorization, undefined);
      assert.equal(url.searchParams.get('name'), 'pool.example.org');
      return Response.json({ Status: status, Answer: answer });
    }
    assert.equal(opts.headers.Authorization, 'Bearer fixture');
    if (url.pathname.endsWith('/workers/subdomain')) return Response.json({ result: { subdomain: 'studio' } });
    if (url.pathname.endsWith('/dns_records')) return Response.json({}, { status: 403 });
    if (url.pathname.endsWith('/zones')) return Response.json({ result: [{ id: 'zone', status: 'active' }] });
    throw Error('Unexpected lookup.');
  });
  const check = (browser = true) => checkHosting(s, c, async () => null, browser);
  status = 3;
  assert.match((await check()).manualDns, /studio.github.io/);
  status = 0;
  answer = [{ type: 28, name: 'pool.example.org.', data: '2001:db8::2' }];
  assert.equal((await check()).available, false);
  answer = [{ type: 5, name: 'pool.example.org.', data: 'studio.github.io.' }];
  assert.equal((await check()).available, true);
  status = 2;
  await assert.rejects(check(), /could not confirm/);
  const reads = publicReads;
  await assert.rejects(check(false), /HTTP 403/);
  assert.equal(publicReads, reads);
});
