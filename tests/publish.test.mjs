import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('GitHub publication honors chosen visibility once and preserves a resumed repository', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dw-publish-'));
  process.env.DUST_WAVE_INSTALLER_HOME = root;
  t.after(() => rm(root, { recursive: true, force: true }));
  const { git } = await import('../src/runtime.mjs');
  const { settingsFor } = await import('../src/catalog.mjs');
  const { publish, checkPublishedRepository } =
    await import('../src/projects.mjs');
  for (const visibility of [undefined, 'public']) {
    const repo = visibility || 'private';
    const s = settingsFor({
      owner: 'studio',
      repo,
      product: 'store',
      name: 'Studio',
      workerName: 'studio-store',
      adminEmail: 'owner@example.org',
      siteUrl: 'https://shop.example.org',
      workerUrl: 'https://api.example.org',
    });
    const dir = join(root, 'studio', repo),
      remote = join(root, repo + '.git');
    await mkdir(join(dir, '.dust-wave'), { recursive: true });
    const { adminEmail, ...settings } = s;
    await writeFile(
      join(dir, '.dust-wave/install.json'),
      JSON.stringify({ settings }),
    );
    await git(dir, 'init', '-q', '-b', 'main');
    await git(dir, 'add', '.dust-wave/install.json');
    await git(dir, 'commit', '-qm', 'Initial source');
    await git(root, 'init', '-q', '--bare', remote);
    let row;
    const changes = [],
      patches = [];
    let workflowEnabled = true;
    const api = {
      getRemote: () => remote,
      github: async (path, ...args) => {
        if (path.endsWith('/actions/permissions'))
          return { enabled: workflowEnabled, allowed_actions: 'all' };
        if (args.includes('PATCH')) {
          assert.deepEqual(args, ['-X', 'PATCH', '-f', 'default_branch=main']);
          patches.push(path);
          row.default_branch = 'main';
        }
        assert.equal(path, 'repos/studio/' + repo);
        if (!row) throw Object.assign(new Error('missing'), { http: 404 });
        return row;
      },
      command: async (cmd, args) => {
        assert.equal(cmd, 'gh');
        assert.deepEqual(args.slice(0, 4), [
          'repo',
          'create',
          'studio/' + repo,
          '--' + repo,
        ]);
        changes.push(args);
        row = {
          id: 4,
          default_branch: 'trunk',
          permissions: { admin: true },
          private: repo === 'private',
          description: args[args.indexOf('--description') + 1],
          html_url: 'https://github.com/studio/' + repo,
        };
      },
    };
    assert.match(
      (await publish({ ...s, visibility }, api)).message,
      new RegExp(repo + ' GitHub'),
    );
    assert.equal(
      (await git(remote, 'rev-parse', 'main')).trim(),
      (await git(dir, 'rev-parse', 'HEAD')).trim(),
    );
    assert.match(
      (
        await publish(
          { ...s, visibility: repo === 'private' ? 'public' : 'private' },
          api,
        )
      ).message,
      new RegExp(repo + ' GitHub'),
    );
    assert.equal(patches.length, 1);
    assert.match(
      (await checkPublishedRepository(s, api.github)).message,
      /confirmed main/,
    );
    row.default_branch = 'owner-branch';
    workflowEnabled = false;
    const review = await publish(s, api);
    assert.match(review.message, /Select main/);
    assert.match(review.message, /Review the Actions policy/);
    assert.equal(row.default_branch, 'owner-branch');
    assert.equal(patches.length, 1);
    row = { ...row, id: 99 };
    await assert.rejects(
      checkPublishedRepository(s, api.github),
      /identity changed/,
    );
    row = undefined;
    await assert.rejects(publish(s, api), /removed or access changed/);
    assert.equal(changes.length, 1);
  }
});
