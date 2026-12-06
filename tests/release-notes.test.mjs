import assert from 'node:assert/strict';
import test from 'node:test';
import { bundledRecipes } from '../src/catalog.mjs';
import { releaseNotes } from '../scripts/native/updater.mjs';

test('release notes include each bundled app and its recipe version exactly once', async () => {
  const notes = await releaseNotes('  Changes for site owners.\n');
  const [summary, table] = notes.split('\n\n## Included app versions\n\n');
  assert.equal(summary, 'Changes for site owners.');
  const rows = table.split('\n').slice(2);
  assert.deepEqual(rows, (await bundledRecipes()).map(r => `| ${r.name} | ${r.version} |`));
  assert.equal(new Set(rows).size, 4);
});
