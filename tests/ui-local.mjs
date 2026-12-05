// DUST_WAVE_SOURCE_MIRRORS can point to local source checkouts for an offline run.
// Run with --all to also exercise Scheduler, Store and Pool.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const home = await mkdtemp(join(tmpdir(), 'dust-wave-ui-local-'));
process.env.DUST_WAVE_INSTALLER_HOME = home;
if (process.env.DUST_WAVE_SOURCE_MIRRORS) {
  process.env.DUST_WAVE_SOURCE_MIRRORS = resolve(process.env.DUST_WAVE_SOURCE_MIRRORS);
}
const { launch } = await import('../src/server.mjs');
const { server, url } = await launch();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1180, height: 850 } });
const failures = [];
page.on('pageerror', (error) => failures.push(error.message));
const evidence = process.env.DUST_WAVE_UI_EVIDENCE && resolve(process.env.DUST_WAVE_UI_EVIDENCE);
page.setDefaultTimeout(120000);

async function exerciseInstall(name) {
  const product = name.toLowerCase();
  const rootPages = product === 'pool';
  const repo = rootPages ? 'fixture-owner.github.io' : 'sample-' + product;
  const host = 'https://' + (rootPages ? repo : product + '.example.org');
  await page.getByRole('button', { name: 'Set up ' + name, exact: true }).click();
  const fields = [
    ['Site name', 'Sample ' + name],
    ['GitHub owner', 'fixture-owner'],
    ['Repository name', repo],
    ['Email address for admin sign-in', 'artist@example.org'],
    ['Public site address', host],
  ];
  if (product !== 'scheduler')
    fields.push(['Worker address', 'https://api-' + product + '.example.org']);
  for (const [label, value] of fields) await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByRole('button', { name: 'Review installation' }).click();
  await page.getByRole('heading', { name: 'Review your installation' }).waitFor();
  await page.getByRole('button', { name: 'Create local installation' }).click();
  const ready = page.getByRole('heading', { name: 'Local repository' });
  await ready.or(page.locator('#notice.error')).waitFor();
  assert.equal(
    await page.locator('#notice.error').count(),
    0,
    await page.locator('#notice').textContent(),
  );
  const root = join(home, 'fixture-owner', repo);
  const receipt = JSON.parse(await readFile(join(root, '.dust-wave/install.json'), 'utf8'));
  assert.equal(receipt.product, product);
  const summary = { version: receipt.version, source: receipt.source };
  if (product === 'portfolio') {
    const draft = JSON.parse(await readFile(join(root, '_editor/catalog.json'), 'utf8'));
    const published = JSON.parse(await readFile(join(root, 'content/catalog.json'), 'utf8'));
    assert.ok(draft.catalog.entries.some((entry) => entry.kind === 'project' && entry.sample));
    assert.ok(draft.catalog.entries.some((entry) => entry.kind === 'post' && entry.sample));
    assert.equal(published.entries.filter((entry) => entry.sample).length, 0);
    assert.equal(published.profile.name, 'Sample Portfolio');
    summary.publicProjects = published.entries.length;
    summary.draftSamples = draft.catalog.entries.filter((entry) => entry.sample).length;
  }
  assert.equal(
    await page.getByRole('link', { name: 'Open site', exact: true }).getAttribute('href'),
    host + '/',
  );
  assert.equal(
    await page.getByRole('link', { name: 'Open admin', exact: true }).getAttribute('href'),
    host + '/admin/',
  );
  assert.equal(
    await page.getByRole('link', { name: 'Open repository', exact: true }).getAttribute('href'),
    'https://github.com/fixture-owner/' + repo,
  );
  const githubPages = page.locator('summary').getByText('GitHub Pages', { exact: true });
  const dns = page.getByText('Point the site address to Pages', { exact: true });
  assert.equal(await githubPages.count(), product === 'scheduler' ? 0 : 1);
  assert.equal(await dns.count(), product === 'scheduler' || rootPages ? 0 : 1);
  assert.equal(await page.getByLabel('Visibility for the new repository').inputValue(), 'private');
  if (product !== 'scheduler') {
    await githubPages.click();
    assert.equal(
      await page
        .getByRole('link', { name: 'Open Pages settings for my repository', exact: true })
        .first()
        .getAttribute('href'),
      'https://github.com/fixture-owner/' + repo + '/settings/pages',
    );
    if (!rootPages) {
      await dns.click();
      await page.getByText('fixture-owner.github.io', { exact: true }).waitFor();
    }
  }
  if (product === 'store' || product === 'pool') {
    await page.getByText('Repository deployment access', { exact: true }).click();
    assert.equal(
      await page.getByLabel('Cloudflare token for GitHub Actions', { exact: true }).inputValue(),
      '',
    );
  }
  await page.reload();
  await page.getByText('Prepared on this computer', { exact: true }).waitFor();
  await page
    .locator('.resume li')
    .filter({ hasText: 'fixture-owner/' + repo })
    .getByRole('button', { name: 'Continue setup' })
    .click();
  await ready.waitFor();
  assert.ok(await page.getByText(root, { exact: true }).isVisible());
  if (evidence && product === 'portfolio')
    await page.screenshot({ path: join(evidence, 'local-handoff.png'), fullPage: true });
  await page.getByRole('button', { name: 'Install an app', exact: true }).click();
  return { ...summary, resumed: true };
}

try {
  if (evidence) await mkdir(evidence, { recursive: true });
  await page.goto(url);
  await page.getByRole('heading', { name: 'Choose an app' }).waitFor();
  assert.equal(new URL(page.url()).hash, '');
  const products = ['Portfolio', 'Scheduler', 'Store', 'Pool'];
  for (const product of products)
    assert.equal(
      await page.getByRole('button', { name: 'Set up ' + product, exact: true }).count(),
      1,
    );
  const results = {};
  for (const name of process.argv.includes('--all') ? products : ['Portfolio']) {
    results[name] = await exerciseInstall(name);
    console.log('Actual local installation and resume passed for ' + name);
  }
  assert.deepEqual(failures, []);
  if (evidence)
    await writeFile(
      join(evidence, 'local-check.json'),
      JSON.stringify({ results, pageErrors: failures }, null, 2) + '\n',
    );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(home, { recursive: true, force: true });
}
