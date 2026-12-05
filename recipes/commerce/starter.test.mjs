import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { workerConfig, siteConfig } from './config.mjs';
import { neutralFollowup } from './followup.mjs';
import pool from '../pool/index.mjs';
import store from '../store/index.mjs';

const settings = {
  name:'Example studio', owner:'studio', repo:'example', adminEmail:'private-owner@example.invalid',
  siteUrl:'https://studio.example', workerUrl:'https://orders.studio.example', workerName:'studio-orders',
  timezone:'UTC', turnstileSiteKey:'test-site-key', stripePublishableKey:'pk_test_fixture',
};

for (const recipe of [pool,store]) {
  test(recipe.name + ' wires only the owner resources and public settings',() => {
    const worker = workerConfig(recipe,settings);
    const site = siteConfig(recipe,settings,{});
    assert.equal(worker.vars.APP_MODE, 'test');
    assert.equal(worker.keep_vars,true);
    assert.equal(worker.vars.STRIPE_PUBLISHABLE_KEY,settings.stripePublishableKey);
    assert.equal(site.admin.turnstile_site_key,settings.turnstileSiteKey);
    assert.equal(site.checkout.stripe_publishable_key,settings.stripePublishableKey);
    assert.deepEqual(worker.routes,[{pattern:'orders.studio.example',custom_domain:true}]);
    assert.equal(worker.workers_dev,false);
    assert.equal(workerConfig(recipe,{...settings,workerUrl:'https://studio-orders.studio.workers.dev'}).workers_dev,true);
    assert.ok(worker.kv_namespaces.every(k => !('id' in k)));
    assert.ok(!JSON.stringify({worker,site}).includes(settings.adminEmail));
  });

  test(recipe.name + ' distinguishes content and original source assets',() => {
    assert.equal(recipe.content((recipe.id === 'pool' ? '_campaigns/' : '_products/') + 'new-project.md'), true);
    assert.equal(recipe.content('assets/images/uploads/new-project/photo.jpg'), true);
    for (const file of ['assets/js/cart.js','_layouts/admin.html','assets/images/uploads/script.js','.github/workflows/deploy.yml']) {
      assert.equal(recipe.content(file),false);
    }
    assert.equal(recipe.content('es/terms.md'),true);
    assert.equal(recipe.content('assets/images/add-ons/paper.webp'),true);
    assert.equal(recipe.content('assets/images/uploads/../private/photo.jpg'),false);
    assert.equal(recipe.content('starter-assets/drawing-exercise.txt'),recipe.id === 'store');
    const source = recipe.sparse.join('\n');
    assert.doesNotMatch(source,/gambado|assets\/images\/|\/worker\/wrangler|\/generated\/catalog-snapshot|\/(?:_products|_campaigns)\//i);
    assert.ok(!recipe.sparse.includes('/_config.yml'));
  });
}

test('source-specific event language is replaced in translations and fallback code',() => {
  const key = 'mission_fallback';
  const yaml = '  store_event_followup:\n    ' + key + ': original event text\n  next:\n    a: b\n';
  assert.doesNotMatch(neutralFollowup('_data/i18n/es.yml',yaml),/original event/);
  const js = "t(\n    'store_event_followup.mission_fallback',\n    'Original event text here',\n  )";
  assert.match(neutralFollowup('worker/src/email.js',js),/Thank you for supporting this event/);
});


test('publishes the staged commerce site to GitHub Pages independently of checkout deployment', async () => {
  const template = name => readFile(new URL('./templates/' + name + '.yml', import.meta.url), 'utf8');
  const [siteFile, workerFile] = await Promise.all([template('deploy'), template('worker')]);
  const site = parse(siteFile);
  const worker = parse(workerFile);
  const upload = site.jobs.build.steps.find(step => step.uses?.startsWith('actions/upload-pages-artifact@'));
  assert.equal(upload.with.path, '_site');
  assert.equal(site.permissions.pages, 'read');
  assert.equal(site.jobs.deploy.needs, 'build');
  assert.deepEqual(site.jobs.deploy.permissions, { pages: 'write', 'id-token': 'write' });
  assert.equal(site.jobs.deploy.environment.name, 'github-pages');
  assert.ok(site.jobs.deploy.steps.some(step => step.uses?.startsWith('actions/deploy-pages@')));
  assert.doesNotMatch(siteFile, /CLOUDFLARE|wrangler/i);
  assert.ok(worker.on.push.paths.includes('_products/**'));
  assert.ok(worker.jobs.deploy.steps.some(step => step.run === 'npm --prefix worker run deploy'));
  assert.notEqual(site.concurrency.group, worker.concurrency.group);
});
