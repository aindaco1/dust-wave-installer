import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { mergeSettings } from '../src/settings-merge.mjs';

const temp = await mkdtemp(join(tmpdir(), 'dw-updates-'));
process.env.DUST_WAVE_INSTALLER_HOME = join(temp, 'work');
const { git } = await import('../src/runtime.mjs');
const { render, withUpdate, receiptPath } = await import('../src/projects.mjs');
const s = {
  owner: 'studio',
  repo: 'shop',
  name: 'Example',
  adminEmail: 'owner@example.org',
  product: 'store',
  timezone: 'UTC',
  workerName: 'example-shop',
  siteUrl: 'https://example.org',
  workerUrl: 'https://api.example.org',
};
function version(v) {
  return {
    id: 'store',
    name: 'Shop',
    version: v,
    source: { commit: (v === '1.0.0' ? '1' : '2').repeat(40) },
    gitlinks: {},
    content: (p) => p.startsWith('content/') && p.endsWith('.md'),
    async materialize({ targetDir: d }) {
      await mkdir(join(d, 'content'));
      await writeFile(join(d, 'content', 'sample.md'), 'Replace this sample');
      await writeFile(join(d, 'worker.js'), '// release ' + v);
      await writeFile(
        join(d, '_config.yml'),
        'title: Example\nplugins: []\npricing:\n  price: ' +
          (v === '1.0.0' ? '10' : '20') +
          '\n',
      );
      if (v === '1.0.0')
        await writeFile(join(d, 'old.js'), 'removed in next release');
      else
        await writeFile(
          join(d, 'content', 'another.md'),
          'New seed for fresh installs',
        );
    },
  };
}
test('guided PR preserves the owner’s content and supported settings across a real Git release transition', async (t) => {
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'owner');
  await mkdir(root);
  const old = version('1.0.0'),
    latest = version('2.0.0');
  latest.previousReleases = [old];
  const build = (r, s, d) => render(r, s, d, { sourceDir: temp });
  await build(old, s, root);
  assert.ok(
    !(await readFile(join(root, receiptPath), 'utf8')).includes(s.adminEmail),
  );
  const remote = join(temp, 'origin.git');
  await git(temp, 'clone', '--bare', root, remote);
  await git(root, 'remote', 'add', 'origin', remote);
  await rm(join(root, 'content/sample.md'));
  await writeFile(join(root, 'content/owner.md'), 'My projects');
  await writeFile(
    join(root, '_config.yml'),
    'title: My shop\nplugins: []\npricing:\n  price: 10\n',
  );
  await git(root, 'add', '-A');
  await git(root, 'commit', '-qm', 'Publish my work');
  await git(root, 'push', 'origin', 'main');
  const base = (await git(root, 'rev-parse', 'HEAD')).trim();
  let pr;
  const opts = {
    getRelease: async () => latest,
    getRemote: () => pathToFileURL(remote).href,
    buildRelease: build,
    github: async (path) => {
      if (path.includes('?')) return pr ? [pr] : [];
      return (pr = { html_url: 'https://github.com/example/repo/pull/1' });
    },
  };
  const matching = await withUpdate(s, true, { ...opts, getRelease: async () => old });
  assert.equal(matching.status, 'current');
  assert.equal(matching.version, old.version);
  assert.match(matching.message, /included in this installer/);
  assert.equal(pr, undefined);
  assert.equal((await withUpdate(s, false, opts)).status, 'ready');
  assert.equal((await withUpdate(s, true, opts)).url, pr.html_url);
  assert.equal((await withUpdate(s, true, opts)).url, pr.html_url);
  const branch = (
    await git(
      remote,
      'for-each-ref',
      '--format=%(refname)',
      'refs/heads/dust-wave',
    )
  ).trim();
  assert.equal((await git(remote, 'rev-parse', 'main')).trim(), base);
  assert.equal(
    await git(remote, 'show', branch + ':content/owner.md'),
    'My projects',
  );
  assert.equal(
    await git(remote, 'show', branch + ':worker.js'),
    '// release 2.0.0',
  );
  assert.equal(
    await git(remote, 'show', branch + ':_config.yml'),
    'title: My shop\nplugins: []\npricing:\n  price: 20\n',
  );
  for (const path of ['old.js', 'content/sample.md', 'content/another.md'])
    await assert.rejects(git(remote, 'show', branch + ':' + path));
  await writeFile(join(root, 'custom.css'), '/* owner design */');
  await git(root, 'add', 'custom.css');
  await git(root, 'commit', '-qm', 'Customize');
  await git(root, 'push', 'origin', 'main');
  const changed = await withUpdate(s, true, opts);
  assert.equal(changed.status, 'review');
  assert.deepEqual(changed.paths, ['custom.css']);
});
test('settings merge distinguishes content settings from build changes and overlapping edits', () => {
  const a = 'title: Test\nplugins: []\n';
  assert.deepEqual(
    mergeSettings(a, 'title: Test\nplugins: [custom]\n', a).conflicts,
    ['plugins'],
  );
  assert.deepEqual(
    mergeSettings(
      a,
      'title: Mine\nplugins: []\n',
      'title: Upstream\nplugins: []\n',
    ).conflicts,
    ['title'],
  );
  assert.deepEqual(
    mergeSettings(a, 'title: Mine\nplugins: []\n', a).value,
    'title: Mine\nplugins: []\n',
  );
});
