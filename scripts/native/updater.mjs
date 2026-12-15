import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import {
  access,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundledRecipes, installerReleaseRepo } from '../../src/catalog.mjs';
import { sha256File } from '@dustwave/release-core/file-integrity';
import {
  createTauriUpdateManifest,
  githubReleaseAssetUrl,
} from '@dustwave/release-core/tauri-updater';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const dist = join(repo, 'dist/native');
const kinds = {
  app: { platform: 'darwin-aarch64-app', tail: 'macOS-arm64.app.tar.gz' },
  nsis: {
    platform: 'windows-x86_64-nsis',
    tail: 'Windows-x64.exe',
    artifact: 'Windows-x64',
  },
  deb: {
    platform: 'linux-x86_64-deb',
    tail: 'Linux-amd64.deb',
    artifact: 'Linux-amd64',
  },
};
const execute = (command, args, options = {}) =>
  execFileSync(command, args, {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  }).trim();
const json = async (file) => JSON.parse(await readFile(file, 'utf8'));
const gitSha = () => execute('git', ['rev-parse', 'HEAD']);
const current = async () =>
  checkedVersion((await json(join(repo, 'package.json'))).version);
function checkedVersion(version) {
  assert.match(
    version,
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/,
    'Expected a stable desktop release version.',
  );
  return version;
}
export function assetName(version, tail) {
  return 'Dust-Wave-Installer-' + checkedVersion(version) + '-' + tail;
}
const updates = (version) =>
  Object.values(kinds).map(({ platform, tail }) => ({
    platform,
    file: assetName(version, tail),
  }));
const urlFor = (version, file, repository = installerReleaseRepo) =>
  githubReleaseAssetUrl(
    'https://github.com/' +
      repository +
      '/releases/download/v' +
      version,
    file,
  );
// The four published feeds predate the repository rename. Their original URLs
// are covered by SHA256SUMS.txt and redirect to the same GitHub assets.
export function verifiedAssetUrl(version, file, url) {
  if (/^0\.5\.[0-3]$/.test(version) &&
      url === urlFor(version, file, 'aindaco1/dust-wave-installer-releases'))
    return url;
  assert.equal(url, urlFor(version, file), 'Unexpected release asset URL.');
  return url;
}
async function checksumText(dir, names) {
  const lines = [];
  for (const name of [...names].sort()) {
    const path = join(dir, name);
    assert.ok(
      (await lstat(path)).isFile(),
      'Expected a regular release asset: ' + name,
    );
    lines.push(sha256File(path) + '  ' + name + '\n');
  }
  return lines.join('');
}
const namesFor = (version) => [
  assetName(version, 'macOS-arm64.dmg'),
  'latest.json',
  ...updates(version).flatMap(({ file }) => [file, file + '.sig']),
];
async function record(kind, output) {
  const spec = kinds[kind];
  assert.ok(spec?.artifact, 'Expected nsis or deb.');
  const version = await current(),
    revision = gitSha();
  if (process.env.GITHUB_SHA) assert.equal(process.env.GITHUB_SHA, revision);
  const folder = join(repo, 'src-tauri/target/release/bundle', kind);
  const candidates = (await readdir(folder)).filter((f) =>
    kind === 'deb' ? f.endsWith('.deb') : f.endsWith('-setup.exe'),
  );
  assert.equal(candidates.length, 1, 'Expected one tested package.');
  const name = assetName(version, spec.tail);
  const dest = join(output, name);
  await mkdir(output, { recursive: true });
  await copyFile(join(folder, candidates[0]), dest, constants.COPYFILE_EXCL);
  await writeFile(
    join(output, 'verified.json'),
    JSON.stringify(
      { revision, version, name, sha256: sha256File(dest) },
      null,
      2,
    ) + '\n',
    { flag: 'wx' },
  );
}
async function minisign() {
  if (process.env.DUST_WAVE_MINISIGN) return process.env.DUST_WAVE_MINISIGN;
  const cached = join(
    homedir(),
    'Library/Caches/dust-wave-installer/release-tools/minisign',
  );
  return await access(cached).then(
    () => cached,
    () => 'minisign',
  );
}
async function verifyAsset(dir, file, signature, version, pubkey) {
  // Verify both the archive signature and its signed trusted comment with upstream Minisign.
  const work = await mkdtemp(join(tmpdir(), 'dwi-signature-'));
  try {
    const sig = Buffer.from(signature, 'base64');
    const raw = join(work, 'artifact.minisig');
    await writeFile(raw, sig);
    const lines = Buffer.from(pubkey, 'base64')
      .toString('utf8')
      .trimEnd()
      .split('\n');
    assert.equal(lines.length, 2);
    execute(await minisign(), [
      '-V',
      '-P',
      lines[1],
      '-x',
      raw,
      '-m',
      join(dir, file),
    ]);
    const trusted = sig.toString('utf8').trimEnd().split('\n')[2]?.split('\t');
    assert.ok(
      trusted?.includes('file:' + file) &&
        trusted?.includes('version:' + checkedVersion(version)),
      'Wrong signed file or version.',
    );
    assert.equal(trusted.filter((x) => x.startsWith('version:')).length, 1);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
const publicKey = async () =>
  (await json(join(repo, 'src-tauri/tauri.conf.json'))).plugins.updater.pubkey;
export async function verifyRelease(dir, version) {
  checkedVersion(version);
  const names = namesFor(version);
  assert.deepEqual(
    (await readdir(dir)).sort(),
    [...names, 'SHA256SUMS.txt'].sort(),
    'Unexpected release file list.',
  );
  assert.equal(
    await readFile(join(dir, 'SHA256SUMS.txt'), 'utf8'),
    await checksumText(dir, names),
    'Checksum mismatch.',
  );
  const feed = await json(join(dir, 'latest.json')),
    pubkey = await publicKey();
  assert.equal(feed.version, version);
  assert.ok(
    feed.notes?.trim() &&
      new Date(feed.pub_date).toISOString() === feed.pub_date,
  );
  assert.deepEqual(
    Object.keys(feed.platforms).sort(),
    updates(version)
      .map((x) => x.platform)
      .sort(),
  );
  for (const { platform, file } of updates(version)) {
    const signature = (await readFile(join(dir, file + '.sig'), 'utf8')).trim();
    assert.deepEqual(feed.platforms[platform], {
      url: verifiedAssetUrl(version, file, feed.platforms[platform].url),
      signature,
    });
    await verifyAsset(dir, file, signature, version, pubkey);
  }
}
async function signAsset(dir, file, version) {
  const key = join(
    homedir(),
    'Library/Application Support/Dust Wave Installer Release/updater.key',
  );
  for (const p of [dirname(key), key]) {
    const info = await lstat(p);
    assert.ok(
      !info.isSymbolicLink() &&
        info.uid === process.getuid() &&
        (info.mode & 0o077) === 0,
      'Release key must be owner-only.',
    );
  }
  const env = { ...process.env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '' };
  delete env.TAURI_SIGNING_PRIVATE_KEY;
  delete env.TAURI_SIGNING_PRIVATE_KEY_PATH;
  execute(
    'npm',
    [
      'exec',
      '--yes',
      '--package=@tauri-apps/cli@2.13.0',
      '--',
      'tauri',
      'signer',
      'sign',
      '-f',
      key,
      '--app-version',
      version,
      join(dir, file),
    ],
    { env },
  );
  const signature = (await readFile(join(dir, file + '.sig'), 'utf8')).trim();
  await verifyAsset(dir, file, signature, version, await publicKey());
  return signature;
}
async function checkedMac(version) {
  const file = assetName(version, kinds.app.tail),
    dmg = assetName(version, 'macOS-arm64.dmg');
  const record = await json(join(dist, file + '.build.json'));
  assert.deepEqual(
    record,
    {
      version,
      revision: gitSha(),
      archive: sha256File(join(dist, file)),
      dmg: sha256File(join(dist, dmg)),
    },
    'Rebuild and notarize this revision before signing.',
  );
  const approval = await json(join(dist, dmg + '.notary.json'));
  for (const kind of ['app', 'dmg']) {
    assert.equal(approval[kind]?.status, 'Accepted');
    assert.match(
      approval[kind].id,
      /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i,
    );
  }
  execute('xcrun', ['stapler', 'validate', join(dist, dmg)]);
  execute('spctl', [
    '--assess',
    '--type',
    'open',
    '--context',
    'context:primary-signature',
    join(dist, dmg),
  ]);
  return { file, dmg };
}
export async function releaseNotes(summary) {
  assert.ok(summary.trim(), 'Provide a release summary.');
  const rows = (await bundledRecipes()).map(({ name, version }) => `| ${name} | ${version} |`);
  return [summary.trim(), '', '## Included app versions', '', '| App | Version |',
    '| --- | --- |', ...rows].join('\n');
}

async function prepare(runId, destination, notesPath) {
  assert.match(runId, /^[1-9]\d+$/);
  const version = await current(),
    revision = gitSha();
  const notes = await releaseNotes(await readFile(notesPath, 'utf8'));
  assert.ok(
    notes && Buffer.byteLength(notes) < 32_000,
    'Provide concise release notes.',
  );
  const gh = (args) => execute('gh', args);
  const run = JSON.parse(
    gh([
      'run',
      'view',
      runId,
      '--repo',
      installerReleaseRepo,
      '--json',
      'workflowName,status,conclusion,headSha',
    ]),
  );
  assert.deepEqual(
    run,
    {
      workflowName: 'Native desktop packages',
      status: 'completed',
      conclusion: 'success',
      headSha: revision,
    },
    'Select the successful native workflow for this source revision.',
  );
  const mac = await checkedMac(version);
  await mkdir(dirname(destination), { recursive: true });
  const stage = await mkdtemp(join(dirname(destination), '.dwi-release-'));
  const scratch = await mkdtemp(join(tmpdir(), 'dwi-actions-'));
  try {
    for (const { artifact, tail } of [kinds.nsis, kinds.deb]) {
      const folder = join(scratch, artifact);
      gh([
        'run',
        'download',
        runId,
        '--repo',
        installerReleaseRepo,
        '--name',
        'Dust-Wave-Installer-' + artifact,
        '--dir',
        folder,
      ]);
      const name = assetName(version, tail);
      assert.deepEqual(
        (await readdir(folder)).sort(),
        [name, 'verified.json'].sort(),
      );
      const payload = join(folder, name);
      assert.ok((await lstat(payload)).isFile());
      assert.deepEqual(await json(join(folder, 'verified.json')), {
        revision,
        version,
        name,
        sha256: sha256File(payload),
      });
      await copyFile(payload, join(stage, name));
    }
    for (const name of [mac.file, mac.dmg])
      await copyFile(join(dist, name), join(stage, name));
    const platforms = {};
    for (const { platform, file } of updates(version))
      platforms[platform] = {
        url: urlFor(version, file),
        signature: await signAsset(stage, file, version),
      };
    await writeFile(
      join(stage, 'latest.json'),
      JSON.stringify(
        createTauriUpdateManifest({
          version,
          notes,
          pubDate: new Date().toISOString(),
          platforms,
        }),
        null,
        2,
      ) + '\n',
    );
    await writeFile(
      join(stage, 'SHA256SUMS.txt'),
      await checksumText(stage, namesFor(version)),
    );
    await verifyRelease(stage, version);
    await rename(stage, destination);
  } finally {
    await Promise.all([
      rm(stage, { recursive: true, force: true }),
      rm(scratch, { recursive: true, force: true }),
    ]);
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [command, arg1, arg2, arg3] = process.argv.slice(2);
  if (command === 'record') await record(arg1, resolve(arg2));
  else if (command === 'prepare')
    await prepare(arg1, resolve(arg2), resolve(arg3));
  else if (command === 'verify') await verifyRelease(resolve(arg1), arg2);
  else if (command === 'sign-mac') {
    const version = await current();
    const { file } = await checkedMac(version);
    await signAsset(dist, file, version);
  } else throw Error('Use record, prepare, verify or sign-mac.');
}
