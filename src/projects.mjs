import {
  access,
  link,
  mkdtemp,
  mkdir,
  rename,
  rm,
  readdir,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { mergeSettings } from './settings-merge.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { home, directory, git, jsonFile, run, saveJson } from './runtime.mjs';
import { destination, recipeFor, settingsFor } from './catalog.mjs';

export const receiptPath = '.dust-wave/install.json';
const sha = /^[a-f0-9]{40}$/;
const fetching = new Map();
const productCheckout = {
  portfolio: 'rhiannon-portfolio',
  scheduler: 'scheduler',
  pool: 'pool',
  store: 'store',
};
export const projectPath = (s) =>
  join(home, s.owner.toLowerCase(), s.repo.toLowerCase());
const remoteUrl = (s) =>
  'https://github.com/' + s.owner + '/' + s.repo + '.git';
async function exists(path) {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
// Only the creator can initialize an ownership receipt; other callers read the same complete file.
export async function newPrivateState(file, data) {
  const temp = join(await directory(dirname(file)), '.request-' + randomUUID());
  try {
    await writeFile(temp, JSON.stringify(data) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    try {
      await link(temp, file);
      return data;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      return jsonFile(file);
    }
  } finally {
    await rm(temp, { force: true });
  }
}
async function checkout(recipe) {
  if (!sha.test(recipe.source.commit))
    throw new Error(
      'This product release is missing a pinned source revision.',
    );
  const parent = await directory(join(home, '.sources'));
  const path = join(parent, recipe.id + '-' + recipe.source.commit);
  if (fetching.has(path)) return fetching.get(path);
  async function prepare() {
    async function verify() {
      if (
        (await git(path, 'rev-parse', 'HEAD')).trim() !==
          recipe.source.commit ||
        (await git(path, 'status', '--porcelain', '--untracked-files=all'))
          .length
      )
        throw new Error(
          'Cached product source changed. Remove its cache directory and retry.',
        );
    }
    if (await exists(path)) {
      await verify();
      return path;
    }
    const tmp = await mkdtemp(join(parent, '.download-'));
    try {
      const local = process.env.DUST_WAVE_SOURCE_MIRRORS;
      const source = local
        ? join(local, productCheckout[recipe.id])
        : recipe.source.url;
      if (local)
        await git(tmp, 'clone', '--shared', '--no-checkout', source, '.');
      else {
        await git(tmp, 'init', '-q');
        await git(tmp, 'remote', 'add', 'origin', source);
        await git(tmp, 'config', 'remote.origin.promisor', 'true');
        await git(
          tmp,
          'config',
          'remote.origin.partialclonefilter',
          'blob:none',
        );
        await git(
          tmp,
          'fetch',
          '--depth=1',
          '--filter=blob:none',
          'origin',
          recipe.source.commit,
        );
      }
      if (recipe.sparse?.length)
        await git(
          tmp,
          'sparse-checkout',
          'set',
          '--no-cone',
          '--',
          ...recipe.sparse,
        );
      await git(tmp, 'checkout', '-q', '--detach', recipe.source.commit);
      try {
        await rename(tmp, path);
      } catch (e) {
        if (!(await exists(path))) throw e;
      }
      await verify();
      return path;
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  fetching.set(
    path,
    prepare().finally(() => fetching.delete(path)),
  );
  return fetching.get(path);
}
export async function tree(dir, rev = 'HEAD') {
  const entries = new Map();
  for (const entry of (await git(dir, 'ls-tree', '-rz', rev))
    .split('\0')
    .filter(Boolean)) {
    const sep = entry.indexOf('\t');
    const [mode, , hash] = entry.slice(0, sep).split(' ');
    entries.set(entry.slice(sep + 1), { mode, hash });
  }
  return entries;
}
export function compareTrees(expected, current, recipe) {
  const changes = [];
  for (const file of new Set([...expected.keys(), ...current.keys()])) {
    if (file === receiptPath) continue;
    const a = expected.get(file),
      b = current.get(file);
    if (a?.mode === b?.mode && a?.hash === b?.hash) continue;
    if (
      recipe.content(file) &&
      (!a || a.mode === '100644') &&
      (!b || b.mode === '100644')
    )
      continue;
    changes.push(file);
  }
  return changes.sort();
}
export async function render(recipe, settings, target, { sourceDir } = {}) {
  await recipe.materialize({
    sourceDir: sourceDir || (await checkout(recipe)),
    targetDir: target,
    settings,
  });
  await git(target, 'init', '-q', '-b', 'main');
  await git(target, 'config', 'core.autocrlf', 'false');
  const links = Object.entries(recipe.gitlinks || {});
  const modules = [];
  for (const [path, link] of links) {
    if (
      !/^shared\/[a-z\d-]+$/.test(path) ||
      !sha.test(link.commit) ||
      !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\.git)?$/.test(link.url)
    )
      throw new Error('Invalid product submodule pin.');
    modules.push(
      '[submodule "' + path + '"]',
      '\tpath = ' + path,
      '\turl = ' + link.url,
    );
    await mkdir(join(target, path), { recursive: true });
  }
  if (modules.length)
    await writeFile(join(target, '.gitmodules'), modules.join('\n') + '\n');
  await git(target, 'add', '-A');
  for (const [path, link] of links)
    await git(
      target,
      'update-index',
      '--add',
      '--cacheinfo',
      '160000,' + link.commit + ',' + path,
    );
  const baseline = (await git(target, 'write-tree')).trim();
  const { adminEmail, ...publicSettings } = settings;
  const receipt = {
    format: 1,
    product: recipe.id,
    version: recipe.version,
    source: recipe.source.commit,
    baseline,
    settings: publicSettings,
  };
  await directory(join(target, '.dust-wave'));
  await saveJson(join(target, receiptPath), receipt);
  await git(target, 'add', '-f', receiptPath);
  await git(
    target,
    'commit',
    '-qm',
    'Install ' + recipe.name + ' ' + recipe.version,
  );
  return receipt;
}
function sameSettings(a, b) {
  return Object.keys(b).every((k) => a[k] === b[k]);
}
export async function localProject(input) {
  const s = settingsFor(input),
    dir = projectPath(s);
  const receipt = await jsonFile(join(dir, receiptPath), null);
  const { adminEmail, ...publicSettings } = s;
  if (!receipt || !sameSettings(receipt.settings, publicSettings))
    throw new Error(
      'Choose the settings of the local installation or create a new repository.',
    );
  return { s, dir, receipt };
}
export function ownerSettingsFile(s) {
  return join(
    home,
    '.state',
    s.owner.toLowerCase() + '_' + s.repo.toLowerCase() + '.owner.json',
  );
}
export async function install(
  input,
  { onboardingAccountId, build = render } = {},
) {
  const s = settingsFor(input),
    recipe = await recipeFor(s.product);
  const dir = projectPath(s);
  if (!(await exists(dir))) {
    const parent = await directory(join(home, s.owner.toLowerCase()));
    const tmp = await mkdtemp(join(parent, '.install-'));
    try {
      await build(recipe, s, tmp);
      await rename(tmp, dir);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  await localProject(s);
  await directory(join(home, '.state'));
  const ownerFile = ownerSettingsFile(s);
  // Keep provider choices on this machine. The app receipt is portable and public.
  const previous = await jsonFile(ownerFile, {});
  const selectedAccount = onboardingAccountId || previous.onboardingAccountId;
  const localOptions = selectedAccount
    ? { onboardingAccountId: selectedAccount }
    : {};
  await saveJson(ownerFile, { ...previous, ...s, ...localOptions });
  return {
    ...localOptions,
    directory: dir,
    commit: (await git(dir, 'rev-parse', 'HEAD')).trim(),
    message:
      'Your local repository is ready. Publish it to your GitHub account to continue.',
  };
}
export async function ghApi(path, ...args) {
  try {
    return JSON.parse(
      (
        await run('gh', ['api', '--hostname', 'github.com', path, ...args])
      ).trim() || 'null',
    );
  } catch (e) {
    if (e.stderr?.includes('HTTP 404'))
      throw Object.assign(
        new Error('The GitHub repository was not found or access was denied.'),
        { http: 404 },
      );
    throw e;
  }
}
export async function stateFile(s, suffix = '') {
  const dir = await directory(join(home, '.state'));
  return join(
    dir,
    s.owner.toLowerCase() + '_' + s.repo.toLowerCase() + suffix + '.json',
  );
}
async function repositoryReadiness(s, row, github) {
  const slug = s.owner + '/' + s.repo;
  const base = 'https://github.com/' + slug;
  const notes = [];
  const links = [{ label: 'Open repository', url: base }];
  if (row.default_branch !== 'main' || !row.permissions?.admin) {
    notes.push(
      row.default_branch !== 'main'
        ? 'Select main as the repository’s default branch in GitHub.'
        : 'Confirm repository administrator access in GitHub to finish provider setup.',
    );
    links.push({ label: 'Open repository settings', url: base + '/settings' });
  } else
    notes.push(
      'GitHub confirmed main is the default branch and you have administrator access.',
    );
  if (s.product !== 'scheduler') {
    try {
      const policy = await github('repos/' + slug + '/actions/permissions');
      if (
        !policy.enabled ||
        (policy.allowed_actions && policy.allowed_actions !== 'all')
      ) {
        notes.push(
          'Review the Actions policy for this repository so the Pages build can run.',
        );
        links.push({
          label: 'Review Actions permissions',
          url: base + '/settings/actions',
        });
      } else notes.push('GitHub Actions is enabled for publishing.');
    } catch {
      notes.push(
        'Check Actions access in GitHub to finish static publishing setup.',
      );
      links.push({
        label: 'Check Actions settings',
        url: base + '/settings/actions',
      });
    }
  }
  return { message: notes.join(' '), links };
}

export async function checkPublishedRepository(s, github = ghApi) {
  const state = await jsonFile(await stateFile(s), {});
  if (!state.id) throw new Error('Publish this installation to GitHub first.');
  const row = await github('repos/' + s.owner + '/' + s.repo);
  if (
    row.id !== state.id ||
    (row.full_name &&
      row.full_name.toLowerCase() !== (s.owner + '/' + s.repo).toLowerCase())
  )
    throw new Error(
      'The repository identity changed. Check the original installation in GitHub.',
    );
  return repositoryReadiness(s, row, github);
}
export async function publish(
  input,
  {
    github = ghApi,
    command = run,
    getRemote = remoteUrl,
    dashboard = false,
  } = {},
) {
  const visibility = input.visibility ?? 'private';
  if (!['private', 'public'].includes(visibility))
    throw new Error('Choose a private or public repository.');
  const { s, dir } = await localProject(input);
  const path = 'repos/' + s.owner + '/' + s.repo;
  const file = await stateFile(s);
  let state = await jsonFile(file, null);
  if (!state) {
    const fresh = { marker: 'Dust Wave installation ' + randomUUID() };
    if (dashboard) state = await newPrivateState(file, fresh);
    else {
      state = fresh;
      await saveJson(file, state);
    }
  }
  let row,
    created = false;
  try {
    row = await github(path);
  } catch (e) {
    if (e.http !== 404) throw e;
    if (state.id)
      throw new Error(
        'This installation’s repository was removed or access changed. Check the original repository in GitHub.',
      );
    await command(
      'gh',
      [
        'repo',
        'create',
        s.owner + '/' + s.repo,
        '--' + visibility,
        '--description',
        state.marker,
        ...(dashboard ? ['--homepage', s.siteUrl + '/admin/'] : []),
      ],
      { cwd: dir },
    );
    row = await github(path);
    created = true;
  }
  if (
    !Number.isSafeInteger(row.id) ||
    (state.id ? row.id !== state.id : row.description !== state.marker)
  )
    throw new Error(
      'This repository name is already in use. Choose a new name.',
    );
  if (
    row.full_name &&
    row.full_name.toLowerCase() !== (s.owner + '/' + s.repo).toLowerCase()
  )
    throw new Error(
      'The repository moved. Review its owner and name before publishing.',
    );
  if (
    (created || (dashboard && !state.published)) &&
    row.private !== (visibility === 'private')
  )
    throw new Error(
      'The repository visibility differs from the requested setting. Review its visibility in GitHub before publishing.',
    );
  state.id = row.id;
  await saveJson(file, state);
  let previous = '';
  if ((await git(dir, 'remote')).trim().split('\n').includes('origin'))
    previous = (await git(dir, 'remote', 'get-url', 'origin')).trim();
  if (previous && previous !== getRemote(s))
    throw new Error('This repository points to another GitHub project.');
  if (!previous) await git(dir, 'remote', 'add', 'origin', getRemote(s));
  let needsPush = true;
  if (
    dashboard &&
    !created &&
    !state.published &&
    (await git(dir, 'ls-remote', 'origin', 'refs/heads/main')).trim()
  ) {
    // A disconnected response can leave the initial commit on GitHub. Preserve subsequent owner commits.
    await git(dir, 'fetch', '--no-tags', 'origin', 'refs/heads/main');
    const head = (await git(dir, 'rev-parse', 'HEAD')).trim();
    const base = (
      await git(dir, 'merge-base', 'HEAD', 'FETCH_HEAD').catch(() => '')
    ).trim();
    if (base !== head)
      throw new Error(
        'The repository contains a different history. Inspect its main branch before resuming setup.',
      );
    needsPush = false;
  }
  if (needsPush) await git(dir, 'push', '-u', 'origin', 'main');
  row = await github(path);
  if (
    row.id !== state.id ||
    (row.full_name &&
      row.full_name.toLowerCase() !== (s.owner + '/' + s.repo).toLowerCase())
  )
    throw new Error(
      'The repository identity changed during publication. Check GitHub before continuing.',
    );
  if (
    created &&
    row.default_branch &&
    row.default_branch !== 'main' &&
    row.permissions?.admin
  ) {
    row = await github(path, '-X', 'PATCH', '-f', 'default_branch=main');
  }
  state.published = true;
  await saveJson(file, state);
  const readiness = await repositoryReadiness(s, row, github);
  return {
    message:
      'Published to your ' +
      (row.private ? 'private' : 'public') +
      ' GitHub repository. ' +
      readiness.message,
    url: row.html_url,
    links: readiness.links,
  };
}
export function changedPaths(oldTree, newTree) {
  return [...new Set([...oldTree.keys(), ...newTree.keys()])].filter(
    (p) =>
      oldTree.get(p)?.hash !== newTree.get(p)?.hash ||
      oldTree.get(p)?.mode !== newTree.get(p)?.mode,
  );
}
export async function withUpdate(
  input,
  apply = false,
  {
    getRelease = recipeFor,
    getRemote = remoteUrl,
    buildRelease = render,
    github = ghApi,
    discover = discoverRelease,
  } = {},
) {
  const s = destination(input);
  const dir = await mkdtemp(
    join(await directory(join(home, '.work')), 'update-'),
  );
  try {
    const live = await directory(join(dir, 'owner'));
    await git(
      live,
      'clone',
      '--no-checkout',
      '--depth=1',
      '--no-recurse-submodules',
      getRemote(s),
      '.',
    );
    const branch = (await git(live, 'branch', '--show-current')).trim();
    const head = (await git(live, 'rev-parse', 'HEAD')).trim();
    let receipt;
    try {
      receipt = JSON.parse(await git(live, 'show', 'HEAD:' + receiptPath));
    } catch {
      return {
        status: 'unavailable',
        message: 'No supported Dust Wave install receipt was found.',
      };
    }
    const settings = settingsFor({
      ...receipt.settings,
      adminEmail: 'local@example.invalid',
    });
    if (
      receipt.format !== 1 ||
      settings.product !== receipt.product ||
      settings.owner.toLowerCase() !== s.owner.toLowerCase() ||
      settings.repo.toLowerCase() !== s.repo.toLowerCase()
    )
      return {
        status: 'review',
        message:
          'The installation receipt does not match the selected repository.',
      };
    const latest = await getRelease(receipt.product);
    const old = [latest, ...(latest.previousReleases || [])].find(
      (r) =>
        r.version === receipt.version && r.source.commit === receipt.source,
    );
    if (!old)
      return {
        status: 'review',
        message:
          'This installed version has no verified upgrade path in this launcher.',
      };
    const original = await directory(join(dir, 'baseline'));
    const regenerated = await buildRelease(old, settings, original);
    if (regenerated.baseline !== receipt.baseline)
      return {
        status: 'review',
        message: 'The original application baseline could not be verified.',
      };
    const installed = await tree(live),
      expected = await tree(original);
    let paths = compareTrees(expected, installed, old);
    let ownerConfig, originalConfig;
    const configPath = '_config.yml';
    const mixed =
      paths.includes(configPath) &&
      ['pool', 'store'].includes(old.id) &&
      installed.get(configPath)?.mode === '100644' &&
      expected.get(configPath)?.mode === '100644';
    if (mixed) {
      originalConfig = await git(original, 'show', 'HEAD:' + configPath);
      ownerConfig = await git(live, 'show', 'HEAD:' + configPath);
      try {
        const merged = mergeSettings(
          originalConfig,
          ownerConfig,
          originalConfig,
        );
        if (!merged.conflicts.length)
          paths = paths.filter((p) => p !== configPath);
      } catch {
        /* Unsupported or malformed configuration is a manual review. */
      }
    }
    const versions = { version: old.version, targetVersion: latest.version };
    if (paths.length)
      return {
        status: 'review',
        ...versions,
        paths,
        message:
          'These application files have changed. Review them before updating.',
      };
    if (old === latest) return { ...versions, ...(await discover(latest)) };
    const next = await directory(join(dir, 'target'));
    await buildRelease(latest, settings, next);
    const updated = await tree(next);
    let mergedConfig;
    if (ownerConfig !== undefined) {
      if (!updated.has(configPath))
        return {
          status: 'review',
          ...versions,
          paths: [configPath],
          message: 'This release removes your settings file.',
        };
      const targetConfig = await git(next, 'show', 'HEAD:' + configPath);
      const merged = mergeSettings(originalConfig, ownerConfig, targetConfig);
      if (merged.conflicts.length)
        return {
          status: 'review',
          ...versions,
          paths: merged.conflicts.map((k) => configPath + ' / ' + k),
          message: 'Your settings and this release changed the same fields.',
        };
      mergedConfig = merged.value;
    }
    const allChanges = changedPaths(expected, updated);
    const conflicts = allChanges.filter(
      (path) =>
        path !== receiptPath &&
        old.content(path) !== latest.content(path) &&
        installed.has(path),
    );
    const changes = allChanges.filter(
      (path) => path === receiptPath || !latest.content(path),
    );
    if (conflicts.length)
      return {
        status: 'review',
        ...versions,
        paths: conflicts,
        message: 'The release changes a path used by your content.',
      };
    if (!apply)
      return {
        status: 'ready',
        ...versions,
        message: 'This installation is eligible for a reviewed update.',
        releaseNotes: latest.releaseNotes,
      };
    // A non-forced update branch remains based on the exact revision that we inspected.
    const updateBranch =
      'dust-wave/update-' +
      createHash('sha256')
        .update(head + latest.source.commit + latest.version)
        .digest('hex')
        .slice(0, 16);
    await git(live, 'fetch', '--no-tags', next, 'HEAD');
    await git(live, 'read-tree', 'HEAD');
    const rows = [];
    for (const file of changes) {
      const item = updated.get(file);
      if (!item) await git(live, 'update-index', '--force-remove', '--', file);
      else if (file === configPath && mergedConfig !== undefined) {
        const f = join(dir, 'merged-settings.yml');
        await writeFile(f, mergedConfig);
        rows.push([
          item.mode,
          (await git(live, 'hash-object', '-w', f)).trim(),
          file,
        ]);
      } else rows.push([item.mode, item.hash, file]);
    }
    for (const [mode, hash, file] of rows)
      await git(
        live,
        'update-index',
        '--add',
        '--cacheinfo',
        mode + ',' + hash + ',' + file,
      );
    const root = (await git(live, 'write-tree')).trim();
    const commit = (
      await git(
        live,
        'commit-tree',
        root,
        '-p',
        head,
        '-m',
        'Update ' + latest.name + ' to ' + latest.version,
      )
    ).trim();
    const tip = (
      await git(live, 'ls-remote', 'origin', 'refs/heads/' + branch)
    ).split(/\s/)[0];
    if (tip !== head)
      throw new Error(
        'The repository changed during review. Check for updates again.',
      );
    const api = 'repos/' + s.owner + '/' + s.repo + '/pulls';
    const open = await github(
      api +
        '?state=open&head=' +
        encodeURIComponent(s.owner + ':' + updateBranch),
    );
    if (open.length)
      return {
        status: 'ready',
        ...versions,
        url: open[0].html_url,
        message: 'Your update pull request is ready.',
      };
    const remoteBranch = (
      await git(live, 'ls-remote', 'origin', 'refs/heads/' + updateBranch)
    ).split(/\s/)[0];
    if (remoteBranch) {
      await git(live, 'fetch', '--depth=1', 'origin', remoteBranch);
      if (
        (await git(live, 'rev-parse', remoteBranch + '^{tree}')).trim() !== root
      )
        throw new Error(
          'An existing update branch differs. Review it on GitHub.',
        );
    } else
      await git(live, 'push', 'origin', commit + ':refs/heads/' + updateBranch);
    const pr = await github(
      api,
      '-X',
      'POST',
      '-f',
      'title=Update ' + latest.name + ' to ' + latest.version,
      '-f',
      'head=' + updateBranch,
      '-f',
      'base=' + branch,
      '-f',
      'body=Review product checks before merging and deploying this release.',
    );
    return {
      status: 'ready',
      ...versions,
      url: pr.html_url,
      message: 'Your update pull request is ready.',
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function ownerInstallations() {
  const state = await directory(join(home, '.state'));
  const files = (await readdir(state))
    .filter((name) => name.endsWith('.owner.json'))
    .sort();
  return Promise.all(files.map((name) => jsonFile(join(state, name))));
}

export async function hostedSummary(record) {
  const settings = settingsFor(record);
  const [saved, provider] = await Promise.all([
    jsonFile(await stateFile(settings), {}),
    jsonFile(await stateFile(settings, '.providers'), {}),
  ]);
  const published = Boolean(saved.id && saved.published);
  return {
    settings,
    hosted: true,
    ...(record.native && { native: true, ready: false }),
    requestId: record.requestId,
    visibility: record.visibility,
    published,
    deployed:
      published &&
      provider.worker === settings.workerName &&
      Boolean(provider.deployed),
    ...(published
      ? {
          repositoryUrl:
            'https://github.com/' + settings.owner + '/' + settings.repo,
        }
      : {}),
    ...(record.onboardingAccountId
      ? { onboardingAccountId: record.onboardingAccountId }
      : {}),
  };
}

export async function installations() {
  const result = [];
  for (const input of await ownerInstallations()) {
    if (input.hosted === true) {
      // A saved request is resumable even when the first render or remote creation was interrupted.
      result.push(await hostedSummary(input));
      continue;
    }
    try {
      const { s, dir } = await localProject(input);
      result.push({
        settings: s,
        directory: dir,
        ...(input.onboardingAccountId && {
          onboardingAccountId: input.onboardingAccountId,
        }),
      });
    } catch {
      /* A moved or removed desktop checkout is not a resumable setup. */
    }
  }
  return { installations: result };
}

function newer(version, installed) {
  const parts = (v) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number);
  const a = parts(version),
    b = parts(installed);
  if (!a || !b) return false;
  const index = a.findIndex((val, n) => val !== b[n]);
  return index >= 0 && a[index] > b[index];
}
export async function discoverRelease(recipe, installerRepo = 'aindaco1/dust-wave-installer') {
  const packageJson = await jsonFile(
    new URL('../package.json', import.meta.url),
  );
  const upstream = new URL(recipe.source.url).pathname
    .slice(1)
    .replace(/\.git$/, '');
  const [launcher, product] = await Promise.all(
    [installerRepo, upstream].map(async (repo) => {
      try {
        return await ghApi('repos/' + repo + '/releases/latest');
      } catch (e) {
        return e.http === 404 ? {} : null;
      }
    }),
  );
  if (launcher && newer(launcher.tag_name, packageJson.version))
    return {
      status: 'unavailable',
      message: process.env.DUST_WAVE_NATIVE === '1'
        ? 'A newer Dust Wave Installer is available. Choose Help → Check for Installer Updates, then check your site again.'
        : 'A newer Dust Wave Installer is available. Download it and run this check again.',
      url: launcher.html_url,
    };
  if (product && newer(product.tag_name, recipe.version))
    return {
      status: 'unavailable',
      message:
        'The product has released ' +
        product.tag_name +
        '. A reviewed installer export is needed before a guided update.',
      url: product.html_url,
    };
  return {
    status: 'current',
    message:
      launcher && product
        ? 'You have the current supported release.'
        : 'Your copy matches this installer. GitHub release discovery could not be verified.',
  };
}
