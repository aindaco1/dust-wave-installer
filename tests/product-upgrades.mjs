import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { recipeFor, settingsFor } from '../src/catalog.mjs';

const root = await mkdtemp(join(tmpdir(), 'dust-wave-product-upgrades-'));
process.env.DUST_WAVE_INSTALLER_HOME = join(root, 'installs');
const { render, tree, withUpdate, receiptPath } =
  await import('../src/projects.mjs');
const { git } = await import('../src/runtime.mjs');

async function editContent(product, work) {
  if (product === 'scheduler') return { entries: [] };
  if (product === 'portfolio') {
    const entries = ['content/catalog.json', '_editor/catalog.json'];
    const [published, draft] = await Promise.all(
      entries.map(async (file) =>
        JSON.parse(await readFile(join(work, file), 'utf8')),
      ),
    );
    published.profile.intro = 'Work from our studio';
    const content = JSON.stringify(published, null, 2) + '\n';
    draft.basePublishedRevision = createHash('sha1')
      .update('blob ' + Buffer.byteLength(content) + '\0')
      .update(content)
      .digest('hex');
    draft.catalog.profile.intro = 'A private draft biography';
    draft.catalog.entries = [];
    await writeFile(join(work, entries[0]), content);
    await writeFile(
      join(work, entries[1]),
      JSON.stringify(draft, null, 2) + '\n',
    );
    return { entries, removed: 'assets/media/sample-detail.png' };
  }
  const folder = product === 'pool' ? '_campaigns' : '_products';
  const sample = (await readdir(join(work, folder))).find((file) =>
    file.endsWith('.md'),
  );
  const file = folder + '/owners-work.md';
  await writeFile(
    join(work, file),
    '---\ntitle: Our new work\n---\nOriginal studio project.\n',
  );
  return { entries: [file], removed: folder + '/' + sample };
}

async function rehearse(product) {
  const work = join(root, product),
    remote = work + '.git',
    siteUrl = 'https://workshop.example.org';
  const settings = settingsFor({
    product,
    owner: 'independent-studio',
    repo: product,
    name: 'Studio',
    adminEmail: 'owner@example.org',
    siteUrl,
    workerUrl: product === 'scheduler' ? siteUrl : 'https://api.example.org',
    workerName: 'studio-' + product,
    timezone: 'UTC',
  });
  const latest = await recipeFor(product);
  const recipe = latest.previousReleases?.[0] || latest;
  await mkdir(work);
  await render(recipe, settings, work);
  // A product on its first release uses a fixture until it has a published predecessor.
  const candidate = recipe !== latest ? latest : {
    ...recipe,
    version: recipe.version + '-rehearsal',
    previousReleases: [recipe],
    async materialize(options) {
      await recipe.materialize(options);
      await appendFile(
        join(options.targetDir, 'README.md'),
        '\nRelease rehearsal.\n',
      );
    },
  };
  const { entries, removed } = await editContent(product, work);
  if (removed) await rm(join(work, removed));
  if (entries.length) {
    await git(work, 'add', '-A');
    await git(work, 'commit', '-qm', 'Publish original work');
  }
  const original = await tree(work);
  await git(root, 'clone', '--bare', work, remote);
  await git(work, 'remote', 'add', 'origin', remote);
  const options = {
    getRelease: async () => candidate,
    getRemote: () => pathToFileURL(remote).href,
    github: async (path) =>
      path.includes('?') ? [] : { html_url: 'https://example.org/pull/1' },
  };
  assert.equal((await withUpdate(settings, false, options)).status, 'ready');
  assert.equal(
    (await withUpdate(settings, true, options)).url,
    'https://example.org/pull/1',
  );
  const branch = (
    await git(
      remote,
      'for-each-ref',
      '--format=%(refname)',
      'refs/heads/dust-wave',
    )
  ).trim();
  const updated = await tree(remote, branch);
  for (const file of entries)
    assert.deepEqual(updated.get(file), original.get(file));
  if (removed) assert.equal(updated.has(removed), false);
  const changed = [...new Set([...updated.keys(), ...original.keys()])].filter(
    (f) => updated.get(f)?.hash !== original.get(f)?.hash,
  );
  const clean = join(root, product + '-target');
  await mkdir(clean);
  const targetReceipt = await render(candidate, settings, clean);
  const expected = await tree(clean);
  for (const path of new Set([...expected.keys(), ...updated.keys()])) {
    if (!candidate.content(path)) assert.deepEqual(updated.get(path), expected.get(path), path);
  }
  assert.equal(targetReceipt.version, candidate.version);
  assert.ok(changed.includes(receiptPath));
  const custom =
    product === 'portfolio'
      ? 'assets/css/site.css'
      : product === 'scheduler'
        ? 'assets/scheduler.scss'
        : 'assets/main.scss';
  await appendFile(join(work, custom), '\n/* Owner customization */\n');
  await git(work, 'commit', '-qam', 'Customize the stylesheet');
  await git(work, 'push', 'origin', 'main');
  assert.deepEqual((await withUpdate(settings, true, options)).paths, [custom]);
  console.log(
    product +
      ': reviewed update preserved owner files, code edits require review',
  );
  return {
    product,
    source: recipe.source.commit,
    from: recipe.version,
    testedRelease: candidate.version,
    protectedContent: entries,
    removed: removed || null,
    changedPaths: changed,
    declinedCustomPath: custom,
  };
}

try {
  const evidence = [];
  for (const product of ['portfolio', 'scheduler', 'store', 'pool'])
    evidence.push(await rehearse(product));
  if (process.env.DUST_WAVE_UPGRADE_EVIDENCE)
    await writeFile(
      process.env.DUST_WAVE_UPGRADE_EVIDENCE,
      JSON.stringify(evidence, null, 2) + '\n',
    );
} finally {
  await rm(root, { recursive: true, force: true });
}
