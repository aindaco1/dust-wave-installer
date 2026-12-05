import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import portfolio from '../recipes/portfolio/index.mjs';
import { starterCatalogs } from '../recipes/portfolio/seed.mjs';
import scheduler from '../recipes/scheduler/index.mjs';

test('Portfolio starts with an owner-only public catalog and a revision-matched sample draft', () => {
  const settings = { name: 'First Studio', siteUrl: 'https://first.example', adminEmail: 'editor@private.example' };
  const { published, draft } = starterCatalogs(settings);
  const live = JSON.parse(published);
  assert.equal(live.profile.email, '');
  assert.equal(live.profile.name, settings.name);
  assert.deepEqual(live.entries, []);
  assert.equal(draft.catalog.demo, true);
  assert.deepEqual(draft.catalog.entries.map(entry => entry.kind), ['project', 'post']);
  assert.ok(draft.catalog.entries.every(entry => entry.sample && entry.status === 'draft'));
  assert.equal(draft.basePublishedRevision,
    createHash('sha1').update('blob ' + Buffer.byteLength(published) + '\0').update(published).digest('hex'));
  assert.ok(!JSON.stringify({ published, draft }).includes(settings.adminEmail));
});

test('Portfolio and Scheduler protect application files during updates', () => {
  for (const file of ['content/catalog.json', '_editor/catalog.json', 'assets/media/owner-photo.webp']) assert.ok(portfolio.content(file));
  for (const file of ['assets/js/site.js', 'assets/media/new-script.js', 'assets/media/../js/site.js', 'worker/index.mjs', '.github/workflows/pages.yml']) assert.equal(portfolio.content(file), false);
  assert.equal(scheduler.content('worker/src/scheduler.ts'), false);
  assert.equal(scheduler.content('wrangler.jsonc'), false);
});
