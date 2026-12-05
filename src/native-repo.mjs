import { randomUUID } from 'node:crypto';
import { destination, settingsFor } from './catalog.mjs';
import { nativeStarter, blobSha, jsonText, treeSha } from './native-starter.mjs';
import { githubClient } from './native-github.mjs';
import { createHostedSite } from './hosted-site.mjs';
import { hostedSummary, newPrivateState, ownerSettingsFile, stateFile, receiptPath } from './projects.mjs';
import { jsonFile, saveJson } from './runtime.mjs';

const author = { name: 'Dust Wave Installer', email: 'installer@users.noreply.github.com' };
const gitId = /^[a-f0-9]{40}$/;

export async function nativeProject(input) {
  const s = destination(input);
  const record = await jsonFile(ownerSettingsFile(s), {});
  if (!record.native || !record.requestId) throw Error('Reopen this installation in the desktop app.');
  return { s: settingsFor(record) };
}

async function verifiedRepo(s, state, client) {
  const slug = s.owner + '/' + s.repo;
  const repo = await client('repos/' + slug);
  if (!Number.isSafeInteger(repo.id) || repo.full_name.toLowerCase() !== slug.toLowerCase() ||
      repo.private !== false || !repo.permissions?.admin ||
      (state.id ? repo.id !== state.id : repo.description !== state.marker)) {
    throw Error('The public repository’s owner, identity or permissions changed. Check it in GitHub before continuing.');
  }
  return repo;
}

export async function writeTree(client, base, files, baseTree) {
  const tree = [];
  for (const [path, file] of files) {
    const item = { path, mode: file.mode, type: file.mode === '160000' ? 'commit' : 'blob' };
    if (file.bytes && (file.bytes.includes(0) || !Buffer.from(file.bytes.toString('utf8')).equals(file.bytes))) {
      const blob = await client(base + '/git/blobs', 'POST', { encoding: 'base64', content: file.bytes.toString('base64') });
      if (blob.sha !== file.sha) throw Error('GitHub returned an unexpected file revision.');
      item.sha = blob.sha;
    } else if (file.bytes) item.content = file.bytes.toString('utf8');
    else item.sha = file.sha;
    tree.push(item);
  }
  const res = await client(base + '/git/trees', 'POST', { tree, ...(baseTree && { base_tree: baseTree }) });
  if (!gitId.test(res.sha) || (!baseTree && res.sha !== treeSha(files))) throw Error('GitHub did not confirm the starter tree.');
  return res.sha;
}

export async function commitTree(client, base, tree, parent, message) {
  const commit = await client(base + '/git/commits', 'POST', { tree, parents: [parent], message, author, committer: author });
  if (!gitId.test(commit.sha)) throw Error('GitHub did not confirm the starter commit.');
  return commit.sha;
}

function headOf(client, base) {
  return client(base + '/git/ref/heads/main').then(ref => ref.object.sha);
}

async function publishPending(client, base, file, state) {
  const pending = state.pending;
  if (!pending) return;
  const head = await headOf(client, base);
  if (head === pending.parent) {
    await client(base + '/git/refs/heads/main', 'PATCH', { sha: pending.commit, force: false });
  } else if (head !== pending.commit) {
    throw Error('The main branch has changed. Your changes are preserved. Review the repository before continuing.');
  }
  state.head = pending.commit;
  state.published = true;
  state.publicSettings = pending.publicSettings;
  delete state.pending;
  await saveJson(file, state);
}

async function writeInstallation(input, state, client) {
  const { files, recipe, settings } = await nativeStarter(input);
  const { adminEmail, ...publicSettings } = settings;
  const base = 'repos/' + settings.owner + '/' + settings.repo;
  const file = await stateFile(settings);
  await publishPending(client, base, file, state);
  const head = await headOf(client, base);
  if (head !== state.head) throw Error('Your repository has changed. Review the new commits before deploying from the installer.');
  if (state.published && JSON.stringify(publicSettings) === JSON.stringify(state.publicSettings))
    return { head, priorHead: head, repoId: state.id };
  const baseline = await writeTree(client, base, files);
  const receipt = { format: 1, native: true, product: recipe.id, version: recipe.version, source: recipe.source.commit, baseline, settings: publicSettings };
  const bytes = Buffer.from(jsonText(receipt));
  const root = await writeTree(client, base, new Map([[receiptPath, { mode: '100644', sha: blobSha(bytes), bytes }]]), baseline);
  const commit = await commitTree(client, base, root, head, state.published ? 'Configure public installation settings' : 'Install ' + recipe.name + ' ' + recipe.version);
  state.pending = { parent: head, commit, publicSettings };
  await saveJson(file, state);
  await publishPending(client, base, file, state);
  return { head: commit, priorHead: head, repoId: state.id };
}

export async function configureNativeRelease(input, { client } = {}) {
  const { s } = await nativeProject(input);
  const settings = settingsFor({ ...s, databaseId: input.databaseId, turnstileSiteKey: input.turnstileSiteKey, stripePublishableKey: input.stripePublishableKey });
  const state = await jsonFile(await stateFile(s));
  if (!state.id || !state.published) throw Error('Create the public repository first.');
  client ??= await githubClient();
  await verifiedRepo(s, state, client);
  return writeInstallation(settings, state, client);
}

async function publishNative(record, profile, client) {
  const s = settingsFor(record), base = 'repos/' + s.owner + '/' + s.repo;
  const file = await stateFile(s);
  const state = await newPrivateState(file, { marker: 'Dust Wave installation ' + randomUUID() });
  let repo;
  try {
    repo = await verifiedRepo(s, state, client);
  } catch (error) {
    if (error.http !== 404 || state.id) throw error;
    const path = profile.login.toLowerCase() === s.owner.toLowerCase() ? 'user/repos' : 'orgs/' + s.owner + '/repos';
    await client(path, 'POST', {
      name: s.repo, private: false, auto_init: true, description: state.marker,
      homepage: s.siteUrl + '/admin/',
    });
    repo = await verifiedRepo(s, state, client);
  }
  if (!state.id) { state.id = repo.id; await saveJson(file, state); }
  if (!state.head) {
    if (repo.default_branch !== 'main') {
      await client(base + '/branches/' + encodeURIComponent(repo.default_branch) + '/rename', 'POST', { new_name: 'main' });
    }
    const head = await headOf(client, base);
    const initial = await client(base + '/git/commits/' + head);
    const initFiles = await client(base + '/git/trees/' + initial.tree.sha);
    if (initial.parents.length || initFiles.tree.length !== 1 || initFiles.tree[0].path !== 'README.md')
      throw Error('The repository has edits. Check it in GitHub before attempting installation.');
    state.head = head;
    await saveJson(file, state);
  }
  if (!state.published || state.pending) await writeInstallation(s, state, client);
  return { ...await hostedSummary(record), native: true, message: 'Your public GitHub repository is ready. Continue with service setup.' };
}

export async function createNativeSite(input, conn, { client, github } = {}) {
  if (input.visibility && input.visibility !== 'public') throw Error('Desktop installs create public repositories.');
  return createHostedSite({ ...input, visibility: 'public' }, conn, {
    github, nativePublish: async (record, profile) => publishNative(record, profile, client || await githubClient()),
  });
}
