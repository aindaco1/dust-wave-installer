import { destination, recipeFor, settingsFor } from './catalog.mjs';
import { changedPaths, compareTrees, discoverRelease, receiptPath } from './projects.mjs';
import { mergeSettings } from './settings-merge.mjs';
import { nativeStarter, jsonText, blobSha, treeSha } from './native-starter.mjs';
import { githubClient } from './native-github.mjs';
import { commitTree, writeTree } from './native-repo.mjs';

const releases = 'aindaco1/dust-wave-installer-releases';
const review = (message, paths = []) => ({ status: 'review', message, paths });
const indexed = files => new Map([...files].map(([path, file]) => [path, { mode: file.mode, hash: file.sha }]));

async function blob(client, base, sha) {
  const row = await client(base + '/git/blobs/' + sha);
  const bytes = Buffer.from(row.content, 'base64');
  if (row.encoding !== 'base64' || blobSha(bytes) !== sha) throw Error('GitHub returned an unexpected file.');
  return bytes.toString('utf8');
}

export async function nativeUpdate(input, apply = false, { client, getRelease = recipeFor, build = nativeStarter, discover = discoverRelease } = {}) {
  const s = destination(input);
  client ??= await githubClient();
  const base = 'repos/' + s.owner + '/' + s.repo;
  const repository = await client(base);
  if (repository.full_name.toLowerCase() !== (s.owner + '/' + s.repo).toLowerCase())
    return review('The selected repository moved. Check the owner and name in GitHub.');
  const branch = repository.default_branch;
  const tip = () => client(base + '/git/ref/heads/' + encodeURIComponent(branch)).then(r => r.object.sha);
  const head = await tip();
  const current = await client(base + '/git/trees/' + head + '?recursive=1');
  if (current.truncated) return review('The repository is too large for a complete update check.');
  const live = new Map(current.tree.filter(r => r.type !== 'tree').map(r => [r.path, { mode: r.mode, hash: r.sha }]));
  if (live.get(receiptPath)?.mode !== '100644') return review('This repository has no supported installation receipt.');
  const receipt = JSON.parse(await blob(client, base, live.get(receiptPath).hash));
  const settings = settingsFor({ ...receipt.settings, adminEmail: 'updates@example.invalid' });
  if (receipt.format !== 1 || settings.product !== receipt.product || settings.owner.toLowerCase() !== s.owner.toLowerCase() || settings.repo.toLowerCase() !== s.repo.toLowerCase())
    return review('The installation receipt does not match this repository.');
  const latest = await getRelease(receipt.product);
  const old = [latest, ...(latest.previousReleases || [])].find(r => r.source.commit === receipt.source && r.version === receipt.version);
  if (!old) return review('This release does not have a reviewed migration in this installer.');
  const original = (await build(settings, { recipe: old, legacy: !receipt.native })).files;
  if (treeSha(original) !== receipt.baseline) return review('The original starter files could not be verified.');
  const expected = indexed(original);
  let drift = compareTrees(expected, live, old);
  const config = '_config.yml';
  let ownerConfig;
  if (drift.includes(config) && ['store','pool'].includes(old.id) && live.get(config)?.mode === '100644') {
    ownerConfig = await blob(client, base, live.get(config).hash);
    const initial = original.get(config).bytes.toString();
    try {
      if (!mergeSettings(initial, ownerConfig, initial).conflicts.length) drift = drift.filter(p => p !== config);
    } catch { /* Unrecognized YAML remains in the review list. */ }
  }
  if (drift.length) return review('Review your code changes before updating.', drift);
  if (old === latest) return { version: old.version, ...await discover(latest, releases) };
  const next = (await build(settings, { recipe: latest, legacy: !receipt.native })).files;
  const changes = changedPaths(expected, indexed(next));
  const moving = changes.filter(p => old.content(p) !== latest.content(p) && live.has(p));
  if (moving.length) return review('This release changes paths containing your content.', moving);
  const delta = new Map();
  for (const path of changes.filter(p => !latest.content(p))) {
    delta.set(path, next.get(path) || { mode: original.get(path).mode, sha: null });
  }
  if (ownerConfig !== undefined && delta.has(config)) {
    if (!next.has(config)) return review('The next release removes your settings.', [config]);
    const merged = mergeSettings(original.get(config).bytes.toString(), ownerConfig, next.get(config).bytes.toString());
    if (merged.conflicts.length) return review('Your settings and this release changed the same fields.', merged.conflicts);
    const bytes = Buffer.from(merged.value);
    delta.set(config, { mode: '100644', bytes, sha: blobSha(bytes) });
  }
  const info = { version: old.version, targetVersion: latest.version, status: 'ready' };
  if (!apply) return { ...info, message: 'Your installation is eligible for a reviewed update.' };
  const bytes = Buffer.from(jsonText({ ...receipt, version: latest.version, source: latest.source.commit, baseline: treeSha(next) }));
  delta.set(receiptPath, { mode: '100644', bytes, sha: blobSha(bytes) });
  const tree = await writeTree(client, base, delta, current.sha);
  const updateBranch = 'dust-wave/update-' + tree.slice(0, 16);
  if (await tip() !== head) throw Error('The repository changed during review. Check again.');
  const pulls = base + '/pulls';
  const list = await client(pulls + '?state=open&head=' + encodeURIComponent(s.owner + ':' + updateBranch) + '&base=' + encodeURIComponent(branch));
  if (list.length) return { ...info, url: list[0].html_url, message: 'Your update pull request is open.' };
  let ref;
  try { ref = await client(base + '/git/ref/heads/' + updateBranch); }
  catch (error) { if (error.http !== 404) throw error; }
  if (ref) {
    const existing = await client(base + '/git/commits/' + ref.object.sha);
    if (existing.tree.sha !== tree || existing.parents[0]?.sha !== head) return review('The existing update branch needs review in GitHub.');
  } else {
    const sha = await commitTree(client, base, tree, head, 'Update ' + latest.name + ' to ' + latest.version);
    await client(base + '/git/refs', 'POST', { ref: 'refs/heads/' + updateBranch, sha });
  }
  const pr = await client(pulls, 'POST', { title: 'Update ' + latest.name + ' to ' + latest.version, head: updateBranch, base: branch, body: 'Review the product checks before merging and deploying this release.' });
  return { ...info, message: 'Your update pull request is ready.', url: pr.html_url };
}
