import test from 'node:test';
import assert from 'node:assert/strict';
import { configureGithubPages } from '../src/github-pages.mjs';
import { settingsFor } from '../src/catalog.mjs';

const studio = {
  owner: 'studio',
  repo: 'studio-site',
  name: 'Studio',
  workerName: 'studio-worker',
  workerUrl: 'https://api.example.org',
  siteUrl: 'https://shop.example.org',
  adminEmail: 'studio@example.org',
};

for (const product of ['portfolio', 'store', 'pool']) {
  test(
    product +
      ' publishes static files with its GitHub Pages workflow independently of Cloudflare credentials',
    async () => {
      const s = settingsFor({ ...studio, product });
      const calls = [];
      let site;
      const github = async (path, ...args) => {
        calls.push([path, ...args]);
        assert.equal(path, 'repos/studio/studio-site/pages');
        if (args.includes('POST')) {
          site = { build_type: 'workflow', cname: null };
          return site;
        }
        if (args.includes('PUT')) {
          site.cname = 'shop.example.org';
          return null;
        }
        if (!site)
          throw Object.assign(new Error('No Pages site yet'), { http: 404 });
        return site;
      };
      const builds = [];
      const handlers = {
        github,
        request: () => assert.fail('Unexpected Cloudflare API request'),
        dispatch: (repo, workflow) => builds.push([repo, workflow]),
      };
      const first = await configureGithubPages(s, 'pages', handlers);
      await configureGithubPages(s, 'pages', handlers);
      assert.equal(calls.filter((c) => c.includes('POST')).length, 1);
      assert.equal(calls.filter((c) => c.includes('PUT')).length, 1);
      assert.deepEqual(first.records, [
        { type: 'CNAME', name: 'shop.example.org', value: 'studio.github.io' },
      ]);
      assert.deepEqual(builds[0], [
        'studio/studio-site',
        product === 'portfolio' ? 'pages.yml' : 'deploy.yml',
      ]);
      site.cname = 'another.example.org';
      await assert.rejects(
        configureGithubPages(s, 'pages', handlers),
        /another hostname/,
      );
      assert.equal(builds.length, 2);
      assert.throws(
        () => settingsFor({ ...s, siteUrl: 'https://studio.github.io' }),
        /root site/,
      );
    },
  );
}

test('commerce DNS uses the verified GitHub Pages domain and preserves an existing record', async () => {
  const s = settingsFor({ ...studio, product: 'store' });
  const writes = [];
  let rows = [];
  const helpers = {
    connection: {
      base: 'https://api.cloudflare.com/client/v4/accounts/' + 'a'.repeat(32),
      key: 'fixture',
    },
    github: async () => ({ cname: 'shop.example.org' }),
    request: async (url, options) => {
      assert.equal(new URL(url).hostname, 'api.cloudflare.com');
      assert.match(new URL(url).pathname, /\/zones/);
      if (options.method === 'POST') {
        writes.push(options.json);
        rows = [options.json];
        return { result: options.json };
      }
      if (url.includes('/dns_records')) return { result: rows };
      return {
        result: url.endsWith('name=example.org') ? [{ id: 'zone' }] : [],
      };
    },
  };
  await configureGithubPages(s, 'pages-dns', helpers);
  assert.match(
    (await configureGithubPages(s, 'pages-dns', helpers)).message,
    /already/,
  );
  assert.deepEqual(writes, [
    {
      type: 'CNAME',
      name: 'shop.example.org',
      content: 'studio.github.io',
      ttl: 1,
      proxied: false,
    },
  ]);
  rows = [{ type: 'CNAME', content: 'other.example.org' }];
  await assert.rejects(
    configureGithubPages(s, 'pages-dns', helpers),
    /already serves/,
  );
  helpers.github = async () => ({ cname: 'previous.example.org' });
  await assert.rejects(
    configureGithubPages(s, 'pages-dns', helpers),
    /custom domain/,
  );
  assert.equal(writes.length, 1);
});
