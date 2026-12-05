// DUST_WAVE_SOURCE_MIRRORS can point to local source checkouts for an offline run.
// Run with --all to also exercise Scheduler, Store and Pool.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const home = await mkdtemp(join(tmpdir(), 'dust-wave-ui-local-'));
process.env.DUST_WAVE_INSTALLER_HOME = home;
const fakeAccount = { id: 'd'.repeat(32), name: 'Local QA Studio' };
const fakeToken = 'fixture-only-dust-wave-setup';
const cloudflare = 'https://api.cloudflare.com/client/v4';
const accountUrl = cloudflare + '/accounts/' + fakeAccount.id;
const originalFetch = globalThis.fetch;
// Replace the provider transport for this process. Each expected lookup is read-only.
// Source checkouts still use Git and every local installation uses the real server.
globalThis.fetch = async (url, options) => {
  assert.equal(options.method, 'GET');
  assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer ' + fakeToken);
  const path = new URL(url);
  const endpoint = path.origin + path.pathname;
  if (endpoint === cloudflare + '/accounts') return Response.json({ result: [fakeAccount] });
  if (endpoint === cloudflare + '/zones') {
    assert.equal(path.searchParams.get('account.id'), fakeAccount.id);
    return Response.json({ result: [] });
  }
  if (endpoint === accountUrl + '/workers/subdomain')
    return Response.json({ result: { subdomain: 'local-qa' } });
  if (endpoint === accountUrl + '/workers/scripts/sample-scheduler/settings')
    return new Response(null, { status: 404 });
  if (endpoint === accountUrl) return Response.json({ result: fakeAccount });
  throw new Error('Unexpected provider lookup in local installation test.');
};
if (process.env.DUST_WAVE_SOURCE_MIRRORS) {
  process.env.DUST_WAVE_SOURCE_MIRRORS = resolve(process.env.DUST_WAVE_SOURCE_MIRRORS);
}
const { launch } = await import('../src/server.mjs');
const { server, url } = await launch();
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1180, height: 850 },
  timezoneId: 'Pacific/Auckland',
});
const failures = [];
const providerCalls = [];
const tokenCarriers = [];
page.on('pageerror', (error) => failures.push(error.message));
page.on('request', (req) => {
  if (req.postData()?.includes(fakeToken)) tokenCarriers.push(req.postDataJSON().action);
  if (new URL(req.url()).pathname === '/api/provider')
    providerCalls.push(req.postDataJSON()?.action);
});
const evidence = process.env.DUST_WAVE_UI_EVIDENCE && resolve(process.env.DUST_WAVE_UI_EVIDENCE);
page.setDefaultTimeout(120000);

async function exerciseInstall(name) {
  const product = name.toLowerCase();
  const rootPages = product === 'pool';
  const repo = rootPages ? 'fixture-owner.github.io' : 'sample-' + product;
  const guided = product === 'scheduler';
  const host = guided
    ? 'https://sample-scheduler.local-qa.workers.dev'
    : 'https://' + (rootPages ? repo : product + '.example.org');
  await page.getByRole('button', { name: 'Set up ' + name, exact: true }).click();
  const fields = [
    ['Site name', 'Sample ' + name],
    ['GitHub owner', 'fixture-owner'],
    ['Repository name', repo],
    ['Email address for admin sign-in', 'artist@example.org'],
  ];
  if (!guided) fields.push(['Public site address', host]);
  if (product !== 'scheduler')
    fields.push(['Worker address', 'https://api-' + product + '.example.org']);
  for (const [label, value] of fields) await page.getByLabel(label, { exact: true }).fill(value);
  const timezone = page.getByRole('combobox', { name: 'Time zone', exact: true });
  assert.equal(await timezone.inputValue(), 'Pacific/Auckland');
  if (guided) {
    await timezone.selectOption('Asia/Tokyo');
    await page.getByText('Connect with a scoped token', { exact: true }).click();
    await page.getByLabel('Cloudflare discovery token').fill(fakeToken);
    await page.getByRole('button', { name: 'Use scoped token' }).click();
    await page.getByLabel('Available Cloudflare accounts').selectOption(fakeAccount.id);
    await page.getByRole('button', { name: 'Find domains and addresses' }).click();
    await page.getByText('This account has no active domains.', { exact: false }).waitFor();
    await page.getByLabel('Worker address source').selectOption({ label: 'workers.dev' });
    await page.getByRole('button', { name: 'Check these addresses' }).click();
    await page.getByRole('button', { name: 'Use these addresses' }).click();
    assert.equal(await page.getByLabel('Public site address').inputValue(), host);
  }
  if (rootPages)
    await page.getByRole('button', { name: 'Use GitHub Pages address', exact: true }).click();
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
  assert.equal(
    receipt.settings.timezone,
    product === 'scheduler' ? 'Asia/Tokyo' : 'Pacific/Auckland',
  );
  assert.equal(receipt.settings.siteUrl, host);
  assert.equal(
    receipt.settings.workerUrl,
    product === 'scheduler' ? host : 'https://api-' + product + '.example.org',
  );
  assert.equal(Object.hasOwn(receipt.settings, 'onboardingAccountId'), false);
  assert.ok(!JSON.stringify(receipt).includes(fakeToken));
  assert.ok(!JSON.stringify(receipt).includes(fakeAccount.id));
  assert.doesNotMatch(
    JSON.stringify(receipt),
    /artist@example\.org|cloudflareToken|discoveryToken/,
  );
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
  const disclosure = await page.locator('#visibility-hint').innerText();
  assert.match(disclosure, /history in a public repository/);
  if (product === 'pool') assert.match(disclosure, /campaign drafts.*campaign media.*report recipients’ email addresses/);
  if (product === 'store') assert.match(disclosure, /Draft products.*catalog media.*report recipients’ email addresses/);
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
  if (guided) {
    const saved = await readFile(
      join(home, '.state', 'fixture-owner_' + repo + '.owner.json'),
      'utf8',
    );
    assert.equal(JSON.parse(saved).onboardingAccountId, fakeAccount.id);
    assert.equal(saved.includes(fakeToken), false);
    await page.locator('summary').getByText('Cloudflare account', { exact: true }).click();
    const panel = page
      .locator('details.provider')
      .filter({ has: page.locator('summary').getByText('Cloudflare account', { exact: true }) });
    assert.equal(await panel.getByLabel('Cloudflare account ID').inputValue(), fakeAccount.id);
    assert.equal(await panel.getByLabel('Cloudflare setup token').inputValue(), '');
    await panel.getByRole('button', { name: 'Check Cloudflare account' }).click();
    await panel
      .getByText('Connected to Cloudflare account ' + fakeAccount.name + '.', { exact: true })
      .waitFor();
  }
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
  const guided = Boolean(results.Scheduler);
  assert.deepEqual(
    providerCalls,
    guided
      ? [
          'setup-cloudflare-connect',
          'setup-cloudflare-domains',
          'setup-cloudflare-check',
          'cf-check',
        ]
      : [],
  );
  assert.deepEqual(tokenCarriers, guided ? ['setup-cloudflare-connect'] : []);
  if (evidence)
    await writeFile(
      join(evidence, 'local-check.json'),
      JSON.stringify({ results, pageErrors: failures }, null, 2) + '\n',
    );
} finally {
  globalThis.fetch = originalFetch;
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(home, { recursive: true, force: true });
}
