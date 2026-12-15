// Publish only the files verified by the updater release builder. A retry can
// finish an interrupted draft without replacing files in an existing release.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installerReleaseRepo } from '../../src/catalog.mjs';
import { verifyRelease } from './updater.mjs';

const [directory] = process.argv.slice(2);
if (!directory)
  throw Error(
    'Usage: node scripts/native/publish.mjs <verified-release-directory>',
  );
const root = fileURLToPath(new URL('../../', import.meta.url));
const { version } = JSON.parse(
  await readFile(join(root, 'package.json'), 'utf8'),
);
const tag = 'v' + version;
const revision = execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: root,
  encoding: 'utf8',
}).trim();
const directoryPath = resolve(directory);
const gh = (...args) =>
  execFileSync('gh', [...args, '--repo', installerReleaseRepo], {
    encoding: 'utf8',
    input: args.includes('--notes-file') ? notes : undefined,
  }).trim();
const readRelease = (name) =>
  JSON.parse(gh('release', 'view', name, '--json', 'isDraft,assets,url'));

await verifyRelease(directoryPath, version);
const { notes } = JSON.parse(await readFile(join(directoryPath, 'latest.json'), 'utf8'));
const sums = await readFile(join(directoryPath, 'SHA256SUMS.txt'), 'utf8');
const expected = new Map(
  sums
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const match = /^([a-f0-9]{64})  ([A-Za-z0-9_.-]+)$/.exec(line);
      if (!match) throw Error('Unexpected checksum entry.');
      return [match[2], 'sha256:' + match[1]];
    }),
);
expected.set(
  'SHA256SUMS.txt',
  'sha256:' + createHash('sha256').update(sums).digest('hex'),
);

const listReleases = () =>
  JSON.parse(
    gh('release', 'list', '--limit', '100', '--json', 'tagName,isLatest'),
  );
const releases = listReleases();
const existing = releases.find((row) => row.tagName === tag);
const latest = releases.find((row) => row.isLatest);
if (
  latest &&
  !existing &&
  tag.localeCompare(latest.tagName, 'en', { numeric: true }) <= 0
)
  throw Error('The public channel already has an equal or newer release.');
if (!existing)
  gh(
    'release',
    'create',
    tag,
    '--draft',
    '--target',
    revision,
    '--title',
    'Dust Wave Installer ' + version,
    '--notes-file',
    '-',
  );
const before = readRelease(tag);
for (const asset of before.assets)
  assert.equal(
    asset.digest,
    expected.get(asset.name),
    'Unexpected or different release asset: ' + asset.name,
  );
for (const file of expected.keys()) {
  if (before.assets.some((asset) => asset.name === file)) continue;
  assert.ok(before.isDraft, 'Published releases are immutable.');
  gh('release', 'upload', tag, join(directoryPath, file));
}
const checked = readRelease(tag);
assert.equal(checked.assets.length, expected.size);
for (const asset of checked.assets)
  assert.equal(
    asset.digest,
    expected.get(asset.name),
    'Release upload verification failed: ' + asset.name,
  );
if (checked.isDraft) {
  const current = listReleases().find((row) => row.isLatest);
  if (
    current &&
    tag.localeCompare(current.tagName, 'en', { numeric: true }) <= 0
  )
    throw Error(
      'A newer public release already exists. This draft was not promoted.',
    );
  gh('release', 'edit', tag, '--target', revision, '--notes-file', '-', '--draft=false', '--latest');
}
console.log(readRelease(tag).url);
