import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, rm, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

test('hosted setup reserves one private workspace request and resumes GitHub publication through interruptions', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hosted-sites-'));
  process.env.DUST_WAVE_INSTALLER_HOME = join(root, 'owner-workspace');
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createHostedSite } = await import('../src/hosted-site.mjs');
  const { git, saveJson } = await import('../src/runtime.mjs');
  const {
    installations,
    render,
    ownerSettingsFile,
    projectPath,
    stateFile,
    receiptPath,
  } = await import('../src/projects.mjs');
  const { githubOwners } = await import('../src/github-setup.mjs');
  let actor = 'U_1',
    allowed = true,
    failRender = true,
    loseCreate = true,
    loseAfterPush = true,
    creates = 0;
  const rows = new Map([
    ['studio/taken', { id: 1 }],
    ['studio/studio.github.io', { id: 2 }],
  ]);
  const request = {
    product: 'store',
    owner: 'studio',
    repo: 'taken',
    name: 'Example',
    adminEmail: 'private@example.org',
    timezone: 'UTC',
    siteUrl: 'https://shop.example.org',
    workerUrl: 'https://api.example.org',
    workerName: 'example-shop',
    visibility: 'public',
    requestId: randomUUID(),
    onboardingAccountId: 'b'.repeat(32),
  };
  const expectedRepo = 'taken-2',
    remote = join(root, 'remote.git');
  await mkdir(remote);
  await git(remote, 'init', '--bare', '-q', '-b', 'main');
  const profile = () => [
    {
      data: {
        viewer: {
          id: actor,
          login: 'me',
          organizations: {
            nodes: [{ login: 'studio', viewerCanCreateRepositories: allowed }],
          },
        },
      },
    },
  ];
  const options = {
    github: async (path) => {
      if (path === 'graphql') return profile();
      if (path === 'user/emails?per_page=100')
        return [
          [
            { email: 'unverified@example.org', primary: true, verified: false },
            { email: 'private@example.org', primary: true, verified: true },
          ],
        ];
      if (path.endsWith('/actions/permissions')) return { enabled: true };
      const row = rows.get(path.replace(/^repos\//, ''));
      if (!row) throw Object.assign(new Error('missing'), { http: 404 });
      if (
        loseAfterPush &&
        row.id === 3 &&
        (await stat(join(remote, 'refs/heads/main')).catch(() => null))
      ) {
        loseAfterPush = false;
        throw new Error('lost response after push');
      }
      return row;
    },
    command: async (cmd, args) => {
      assert.equal(cmd, 'gh');
      assert.deepEqual(args.slice(0, 4), [
        'repo',
        'create',
        'studio/' + expectedRepo,
        '--public',
      ]);
      assert.equal(
        args[args.indexOf('--homepage') + 1],
        request.siteUrl + '/admin/',
      );
      assert.equal(
        creates++,
        0,
        'a retry must never create another repository',
      );
      rows.set('studio/' + expectedRepo, {
        id: 3,
        full_name: 'studio/' + expectedRepo,
        description: args[args.indexOf('--description') + 1],
        html_url: 'https://github.com/studio/' + expectedRepo,
        private: false,
        default_branch: 'main',
        permissions: { admin: true },
      });
      if (loseCreate) {
        loseCreate = false;
        throw new Error('lost repository creation response');
      }
    },
    getRemote: () => remote,
    build: async (recipe, s, tmp) => {
      if (failRender) {
        failRender = false;
        throw new Error('interrupted render');
      }
      return render(
        {
          ...recipe,
          gitlinks: {},
          materialize: async ({ targetDir }) =>
            writeFile(join(targetDir, 'page.txt'), 'sample'),
        },
        s,
        tmp,
        { sourceDir: root },
      );
    },
  };
  const linked = [];
  const conn = {
    selectSetupAccount: (id) => ({ id }),
    linkSetupAccount: (s, session) => linked.push([s.repo, session.id]),
  };
  assert.equal((await githubOwners(options.github)).email, request.adminEmail);
  await assert.rejects(
    createHostedSite(request, conn, options),
    /interrupted render/,
  );
  const [pending] = (await installations()).installations;
  assert.equal(pending.hosted, true);
  assert.equal(pending.published, false);
  assert.equal(pending.deployed, false);
  assert.equal(pending.settings.repo, expectedRepo);
  assert.equal(pending.repositoryUrl, undefined);
  assert.equal(pending.directory, undefined);
  assert.equal(pending.onboardingAccountId, request.onboardingAccountId);
  assert.equal(
    (await stat(ownerSettingsFile(pending.settings))).mode & 0o777,
    0o600,
  );
  assert.deepEqual(linked, [[expectedRepo, request.onboardingAccountId]]);
  await assert.rejects(
    createHostedSite({ ...request, visibility: 'private' }, conn, options),
    /different setup options/,
  );
  await assert.rejects(
    createHostedSite({ ...request, name: 'different' }, conn, options),
    /settings changed/i,
  );
  actor = 'U_other';
  await assert.rejects(
    createHostedSite({ requestId: request.requestId }, conn, options),
    /account that started/,
  );
  actor = 'U_1';
  allowed = false;
  await assert.rejects(
    createHostedSite(request, conn, options),
    /organization/,
  );
  allowed = true;
  const resume = { requestId: request.requestId };
  await assert.rejects(
    createHostedSite(resume, conn, options),
    /lost repository creation response/,
  );
  await assert.rejects(
    createHostedSite(resume, conn, options),
    /lost response after push/,
  );
  assert.equal(creates, 1);
  const newOwnerCheckout = join(root, 'owner-change');
  await git(root, 'clone', '-q', remote, newOwnerCheckout);
  await writeFile(join(newOwnerCheckout, 'page.txt'), 'owner edit');
  await git(newOwnerCheckout, 'add', '-A');
  await git(newOwnerCheckout, 'commit', '-qm', 'Owner edit');
  await git(newOwnerCheckout, 'push', '-q', 'origin', 'main');
  const ownerHead = (await git(remote, 'rev-parse', 'main')).trim();
  const published = await createHostedSite(resume, conn, options);
  assert.equal(
    published.repositoryUrl,
    'https://github.com/studio/' + expectedRepo,
  );
  assert.equal(published.published, true);
  assert.equal(published.visibility, 'public');
  assert.equal(published.deployed, false);
  assert.equal((await git(remote, 'rev-parse', 'main')).trim(), ownerHead);
  const publicReceipt = await git(
    projectPath(published.settings),
    'show',
    'HEAD:' + receiptPath,
  );
  assert.ok(!publicReceipt.includes(request.adminEmail));
  assert.ok(!publicReceipt.includes(request.requestId));
  assert.ok(!publicReceipt.includes(request.onboardingAccountId));
  assert.doesNotMatch(
    await git(remote, 'log', '--all', '--format=%ae %ce'),
    /private@example/,
  );
  await saveJson(await stateFile(published.settings, '.providers'), {
    worker: request.workerName,
    deployed: 'revision-1',
  });
  assert.equal(
    (await createHostedSite({ ...request, repo: expectedRepo }, conn, options))
      .deployed,
    true,
  );
  rows.get('studio/' + expectedRepo).id = 4;
  await assert.rejects(
    createHostedSite(resume, conn, options),
    /identity changed/,
  );
  assert.equal(creates, 1);
  await assert.rejects(
    createHostedSite(
      {
        ...request,
        onboardingAccountId: undefined,
        requestId: randomUUID(),
        repo: 'studio.github.io',
        siteUrl: 'https://studio.github.io',
      },
      conn,
      options,
    ),
    /root GitHub Pages repository already exists/,
  );
  assert.equal((await installations()).installations.length, 1);
  const racing = {
    ...request,
    repo: 'racing',
    visibility: 'private',
    requestId: randomUUID(),
  };
  failRender = true;
  await assert.rejects(
    createHostedSite(racing, conn, options),
    /interrupted render/,
  );
  rows.set('studio/racing', {
    id: 7,
    description: 'Different project',
    private: true,
  });
  await assert.rejects(
    createHostedSite({ requestId: racing.requestId }, conn, options),
    /already in use/,
  );
  assert.equal(creates, 1);
  const held = (await installations()).installations.find(
    (row) => row.requestId === racing.requestId,
  );
  assert.equal(held.settings.repo, 'racing');
  assert.equal(held.published, false);
});

test('GitHub verified primary email is optional for a Codespace without email permission', async () => {
  const { githubOwners } = await import('../src/github-setup.mjs');
  const profile = [
    {
      data: {
        viewer: { id: 'user', login: 'studio', organizations: { nodes: [] } },
      },
    },
  ];
  for (const mode of ['denied', 'unverified']) {
    const result = await githubOwners(async (path) => {
      if (path === 'graphql') return profile;
      if (mode === 'denied') throw new Error('403');
      return [
        [
          { primary: true, verified: false, email: 'wrong@example.org' },
          { primary: false, verified: true, email: 'secondary@example.org' },
        ],
      ];
    });
    assert.equal(result.login, 'studio');
    assert.equal(result.email, undefined);
  }
});
