import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'yaml';
import { installerReleaseRepo } from '../src/catalog.mjs';
import { verifiedAssetUrl } from '../scripts/native/updater.mjs';

const read = (file) => readFile(new URL('../' + file, import.meta.url), 'utf8');

test('desktop updates, manual downloads and publishing use the installer repository', async () => {
  assert.equal(installerReleaseRepo, 'aindaco1/dust-wave-installer');
  const latest = 'https://github.com/' + installerReleaseRepo + '/releases/latest';
  const config = JSON.parse(await read('src-tauri/tauri.conf.json'));
  assert.deepEqual(config.plugins.updater.endpoints, [latest + '/download/latest.json']);
  assert.ok(config.plugins.updater.requireSignedVersion);
  assert.ok((await read('src-tauri/src/updates.rs')).includes('"' + latest + '"'));
  assert.ok((await read('README.md')).includes('](' + latest + ')'));
});

test('only the four original updater feeds may point to the old download path', () => {
  const file = 'installer.exe';
  const url = (version, suffix = '') =>
    `https://github.com/${installerReleaseRepo}${suffix}/releases/download/v${version}/${file}`;
  for (const version of ['0.5.0', '0.5.1', '0.5.2', '0.5.3']) {
    const original = url(version, '-releases');
    assert.equal(verifiedAssetUrl(version, file, original), original);
    assert.throws(() => verifiedAssetUrl(version, file, original + '.other'));
  }
  const next = '0.5.4';
  assert.equal(verifiedAssetUrl(next, file, url(next)), url(next));
  assert.throws(() => verifiedAssetUrl(next, file, url(next, '-releases')));
  assert.throws(() => verifiedAssetUrl(next, file, url('0.5.3')));
});

test('the source launcher cannot upload its archives to a native release', async () => {
  const tags = async (name) =>
    parse(await read('.github/workflows/' + name + '.yml')).on.push.tags;
  assert.deepEqual(await tags('native'), ['v*']);
  assert.deepEqual(await tags('release'), ['launcher-v*']);
});
