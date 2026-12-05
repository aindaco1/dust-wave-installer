import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { onboardingFixture, exerciseOnboarding } from './onboarding-browser.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const { chromium, webkit } = require('playwright');
const axe = require.resolve('axe-core/axe.min.js');
const engine = process.env.DUST_WAVE_UI_ENGINE === 'webkit' ? webkit : chromium;
const browser = await engine.launch();
const calls = [];
let latest = null;
let vstatus = 'review';
let failPlan = true;
const specs = [
  ['portfolio', 'Publish projects, galleries and writing on your own artist website.'],
  ['scheduler', 'Let guests book time on your calendar.'],
  ['store', 'Sell products, downloads and tickets through your own storefront.'],
  ['pool', 'Run all-or-nothing crowdfunding campaigns for creative work.'],
];
const products = specs.map(([id, description]) => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  description,
  version: '0.1.0',
}));
const token = 'browser_fixture_01234567890123456789';
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path.startsWith('/api/')) {
    try {
      assert.equal(req.headers.authorization, 'Bearer ' + token);
      let body = '';
      for await (const chunk of req) body += chunk;
      const data = body ? JSON.parse(body) : {};
      calls.push({ path, data });
      let result = {};
      if (path === '/api/catalog') result = { products };
      else if (path === '/api/installations') result = { installations: latest ? [latest] : [] };
      else if (path === '/api/plan') {
        if (failPlan) {
          failPlan = false;
          res.statusCode = 400;
          result = { error: 'Use an HTTPS domain.' };
        } else
          result = {
            steps: [{ label: 'Prepare repository', detail: 'Create a new clean starter.' }],
          };
      } else if (path === '/api/install') {
        latest = {
          settings: data,
          commit: 'a12b34c',
          directory: '/owner/portfolio',
          message: 'Local copy prepared.',
        };
        result = latest;
      } else if (path === '/api/publish')
        result = {
          message: 'Published ' + data.visibility + ' repository.',
          links: [{ label: 'View GitHub repository', url: 'https://github.com/example/notes' }],
        };
      else if (path === '/api/update-check')
        result = {
          status: vstatus,
          ...(vstatus === 'unavailable'
            ? { url: 'https://github.com/example/releases/tag/v2' }
            : {}),
          version: '0.1.0',
          targetVersion: '0.2.0',
          paths: vstatus === 'review' ? ['assets/site.css'] : [],
        };
      else if (path === '/api/update')
        result = {
          message: 'Pull request prepared.',
          url: 'https://github.com/example/notes/pull/1',
        };
      else if (path === '/api/provider')
        result = onboardingFixture(data) || {
          message: 'Received ' + data.action,
          ...(data.action === 'cloudflare-connect'
            ? { accounts: [{ id: '0'.repeat(32), name: 'Example Studio' }] }
            : {}),
          ...(data.action === 'github-manifest'
            ? { url: origin + '/connect/github/fixture123' }
            : {}),
          ...(data.action === 'resend-connect'
            ? { url: 'https://resend.com/oauth/authorize?state=fixture' }
            : {}),
          ...(data.action === 'turnstile'
            ? { siteKey: 'test-site-key', turnstileSecret: 'test-secret-key' }
            : {}),
          records:
            data.action === 'email-verify'
              ? [{ type: 'TXT', name: 'dkim', value: 'test=example' }]
              : [],
        };
      else {
        res.statusCode = 404;
        result = { error: 'Missing route' };
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(result));
    } catch (e) {
      res.writeHead(403);
      res.end(JSON.stringify({ error: 'Test token required.' }));
    }
  } else
    try {
      const name = path === '/' ? 'index.html' : path.slice(1);
      assert(/^(index\.html|[a-z][a-z-]*\.js|style\.css)$/.test(name));
      const ext = name.split('.').pop();
      res.writeHead(200, {
        'Content-Type': { html: 'text/html', js: 'text/javascript', css: 'text/css' }[ext],
      });
      res.end(await readFile(join(root, 'public', name)));
    } catch {
      res.writeHead(404);
      res.end();
    }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const output = process.env.DUST_WAVE_UI_EVIDENCE;
if (output) await mkdir(output, { recursive: true });
const page = await browser.newPage({ viewport: { width: 1240, height: 800 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
const checks = [];
async function accessibility(stage, subject = page) {
  await subject.addScriptTag({ path: axe });
  const report = await subject.evaluate(() =>
    axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
    }),
  );
  checks.push(stage + ': ' + report.violations.length + ' axe violations');
  assert.deepEqual(
    report.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    [],
  );
}
try {
  await page.goto(origin + '/#token=' + token);
  await page.getByRole('heading', { name: 'Choose an app' }).waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await accessibility('desktop catalog');
  if (output) await page.screenshot({ path: join(output, 'catalog.png') });
  // macOS WebKit uses Option-Tab for links when system keyboard navigation is at its default.
  await page.keyboard.press(engine === webkit && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'skip');
  await page.getByRole('button', { name: 'Set up Portfolio', exact: true }).click();
  await accessibility('installation settings');
  await page.getByLabel('Site name', { exact: true }).fill('Field Notes');
  assert.equal(
    await page.getByLabel('Repository name', { exact: true }).inputValue(),
    'field-notes',
  );
  await page.getByLabel('GitHub owner', { exact: true }).fill('example');
  await page
    .getByLabel('Email address for admin sign-in', { exact: true })
    .fill('owner@example.com');
  await page.getByLabel('Public site address', { exact: true }).fill('https://example.com');
  await page.getByLabel('Worker address', { exact: true }).fill('https://api.example.com');
  await page.getByText('About github owner', { exact: true }).focus();
  await page.keyboard.press('Enter');
  assert(await page.getByText('Enter the GitHub username', { exact: false }).isVisible());
  await page.keyboard.press('Escape');
  assert.equal(
    await page.getByText('Enter the GitHub username', { exact: false }).isVisible(),
    false,
  );
  await page.getByRole('button', { name: 'Review installation' }).click();
  await page.getByText('Use an HTTPS domain.').waitFor();
  assert.equal(await page.getByLabel('Site name', { exact: true }).inputValue(), 'Field Notes');
  await page.getByRole('button', { name: 'Review installation' }).click();
  await page.getByRole('heading', { name: 'Review your installation' }).waitFor();
  await accessibility('review');
  await page.getByRole('button', { name: 'Create local installation' }).click();
  await page.getByRole('heading', { name: 'Local repository' }).waitFor();
  assert.equal(calls.filter((c) => c.path === '/api/publish').length, 0);
  await accessibility('handoff');
  assert.equal(await page.getByLabel('Visibility for the new repository').inputValue(), 'private');
  await page
    .getByText(
      'A public repository exposes every committed file, including saved editor drafts and uploaded media.',
      { exact: false },
    )
    .waitFor();
  await page.getByRole('button', { name: 'Publish private repository' }).click();
  await page.getByText('Published private repository.').waitFor();
  assert.equal(calls.find((c) => c.path === '/api/publish').data.visibility, 'private');
  await page.locator('summary').getByText('GitHub connection', { exact: true }).click();
  await page.getByRole('button', { name: 'Check repository settings', exact: true }).click();
  await page.getByText('Received github-repo-settings', { exact: true }).waitFor();
  assert.equal(calls.find((c) => c.path === '/api/install').data.visibility, undefined);
  assert.equal(await page.getByText('Stripe test webhook').count(), 0);
  await page.getByText('Point the site address to Pages', { exact: true }).click();
  const pagesDns = page
    .locator('details.provider')
    .filter({ has: page.getByText('Point the site address to Pages', { exact: true }) });
  await pagesDns.getByText('example.github.io', { exact: true }).waitFor();
  await pagesDns.getByLabel('Cloudflare account ID', { exact: true }).fill('0'.repeat(32));
  await pagesDns.getByLabel('Cloudflare setup token', { exact: true }).fill('fixture-cf');
  await pagesDns.getByRole('button', { name: 'Add Pages DNS record' }).click();
  await pagesDns.getByText('Received pages-dns').waitFor();
  await page.getByText('Portfolio publishing access', { exact: true }).click();
  await page.getByRole('button', { name: 'Prepare GitHub approval' }).click();
  assert.equal(
    await page.getByRole('link', { name: 'Approve publishing on GitHub' }).getAttribute('href'),
    origin + '/connect/github/fixture123',
  );
  await page.locator('summary').getByText('Connect Resend', { exact: true }).click();
  await page.getByRole('button', { name: 'Connect Resend', exact: true }).click();
  assert.equal(
    await page.getByRole('link', { name: 'Authorize in Resend' }).getAttribute('href'),
    'https://resend.com/oauth/authorize?state=fixture',
  );
  await page.getByText('Email sending domain', { exact: true }).click();
  const email = page
    .locator('details')
    .filter({ has: page.locator('summary').getByText('Email sending domain', { exact: true }) });
  await email.getByLabel('Sending domain', { exact: true }).fill('example.com');
  await email
    .getByLabel('Resend setup key (if using a key)', { exact: true })
    .fill('secret-browser-fixture');
  await email.getByRole('button', { name: 'Check domain verification' }).click();
  await page.getByText('Received email-verify').waitFor();
  assert.equal(
    await page.evaluate(() => JSON.stringify(sessionStorage).includes('secret-browser-fixture')),
    false,
  );
  await page.getByText('Apply email DNS records', { exact: true }).click();
  const dns = page
    .locator('details.provider')
    .filter({ has: page.getByText('Apply email DNS records', { exact: true }) });
  await dns.getByLabel('Cloudflare account ID', { exact: true }).fill('0'.repeat(32));
  await dns.getByLabel('Cloudflare setup token', { exact: true }).fill('fixture');
  await dns.getByLabel('Sending domain', { exact: true }).fill('other.example.com');
  await dns.getByRole('button', { name: 'Add reviewed records' }).click();
  await dns
    .getByText('Find your sending domain and review its records above before applying DNS changes.')
    .waitFor();
  assert.equal(calls.filter((item) => item.data.action === 'email-dns').length, 0);
  await dns.getByLabel('Sending domain', { exact: true }).fill('example.com');
  await dns.getByRole('button', { name: 'Add reviewed records' }).click();
  await dns.getByText('Received email-dns').waitFor();
  await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
  await page.getByRole('button', { name: 'Check repository' }).click();
  await page.getByRole('heading', { name: 'Custom changes need review' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Prepare update pull request' }).count(), 0);
  vstatus = 'unavailable';
  await page.getByRole('button', { name: 'Check repository' }).click();
  assert.equal(
    await page.getByRole('link', { name: 'View release' }).getAttribute('href'),
    'https://github.com/example/releases/tag/v2',
  );
  vstatus = 'ready';
  await page.getByRole('button', { name: 'Check repository' }).click();
  await page.getByRole('button', { name: 'Prepare update pull request' }).click();
  await page.getByRole('link', { name: 'Review update on GitHub' }).waitFor();
  await page.setViewportSize({ width: 360, height: 780 });
  await page.getByRole('button', { name: 'Install an app', exact: true }).click();
  await page.getByText('Prepared on this computer').waitFor();
  await accessibility('mobile catalog');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (output) await page.screenshot({ path: join(output, 'mobile.png') });
  await page.getByRole('button', { name: 'Continue setup' }).click();
  await page.getByRole('heading', { name: 'Local repository' }).waitFor();
  await page.getByRole('button', { name: 'Install an app', exact: true }).click();
  await page.getByRole('button', { name: 'Set up Scheduler' }).click();
  assert.equal(await page.getByLabel('Worker address', { exact: true }).count(), 0);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  for (const item of [
    ['Site name', 'Test Scheduler'],
    ['GitHub owner', 'example'],
    ['Email address for admin sign-in', 'hello@example.com'],
    ['Public site address', 'https://schedule.example.com'],
  ])
    await page.getByLabel(item[0], { exact: true }).fill(item[1]);
  await page.getByRole('button', { name: 'Review installation' }).click();
  await page.getByRole('button', { name: 'Create local installation' }).click();
  await page.getByText('Calendar callbacks', { exact: true }).waitFor();
  await page.getByLabel('Visibility for the new repository').selectOption('public');
  await page.getByRole('button', { name: 'Publish public repository' }).click();
  await page.getByText('Published public repository.').waitFor();
  assert.equal(
    calls.find((c) => c.path === '/api/publish' && c.data.product === 'scheduler').data.visibility,
    'public',
  );
  assert.equal(latest.settings.siteUrl, latest.settings.workerUrl);
  await page.getByText('Turnstile widget', { exact: true }).click();
  const widget = page
    .locator('details.provider')
    .filter({ has: page.getByText('Turnstile widget', { exact: true }) });
  await widget.getByLabel('Cloudflare account ID', { exact: true }).fill('0'.repeat(32));
  await widget.getByLabel('Cloudflare setup token', { exact: true }).fill('fixture-cf');
  await widget.getByRole('button', { name: 'Set up Turnstile' }).click();
  await widget.getByText('Received turnstile').waitFor();
  await page.getByText('Deploy to Cloudflare', { exact: true }).click();
  const deploy = page
    .locator('details.provider')
    .filter({ has: page.getByText('Deploy to Cloudflare', { exact: true }) });
  assert.equal(
    await deploy.getByLabel('Turnstile secret key', { exact: true }).inputValue(),
    'test-secret-key',
  );
  assert.equal(
    await deploy.getByLabel('Cloudflare setup token', { exact: true }).inputValue(),
    'fixture-cf',
  );
  await page.getByRole('button', { name: 'Install an app', exact: true }).click();
  await page.getByRole('button', { name: 'Set up Store' }).click();
  for (const [label, value] of [
    ['Site name', 'Art Prints'],
    ['GitHub owner', 'example'],
    ['Email address for admin sign-in', 'owner@example.com'],
    ['Public site address', 'https://prints.example.com'],
    ['Worker address', 'https://orders.example.com'],
  ])
    await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByRole('button', { name: 'Review installation' }).click();
  await page.getByRole('button', { name: 'Create local installation' }).click();
  await page.locator('summary').getByText('GitHub Pages', { exact: true }).waitFor();
  await page.locator('summary').getByText('Cloudflare account', { exact: true }).click();
  const cf = page
    .locator('details.provider')
    .filter({ has: page.locator('summary').getByText('Cloudflare account', { exact: true }) });
  assert.equal(await cf.getByLabel('Cloudflare account ID', { exact: true }).inputValue(), '');
  await cf.getByRole('button', { name: 'Connect Cloudflare' }).click();
  await cf.getByRole('button', { name: 'Use Example Studio' }).click();
  await cf.getByText('Selected Example Studio for this installation.').waitFor();
  assert.equal(
    await cf.getByLabel('Cloudflare account ID', { exact: true }).inputValue(),
    '0'.repeat(32),
  );

  await page.getByText('Point the site address to Pages', { exact: true }).click();
  const commerceDns = page.locator('details.provider').filter({
    has: page.locator('summary').getByText('Point the site address to Pages', { exact: true }),
  });
  assert.equal(await commerceDns.getByText('example.github.io', { exact: true }).count(), 1);
  assert.equal(
    await commerceDns.getByLabel('Cloudflare account ID', { exact: true }).inputValue(),
    '0'.repeat(32),
  );
  assert.equal(
    await commerceDns.getByLabel('Cloudflare setup token', { exact: true }).inputValue(),
    '',
  );
  await page.locator('summary').getByText('GitHub Pages', { exact: true }).click();
  await page.getByRole('button', { name: 'Set up GitHub Pages' }).click();
  await page.getByText('Received pages', { exact: true }).waitFor();
  await commerceDns.getByRole('button', { name: 'Add Pages DNS record' }).click();
  await commerceDns.getByText('Received pages-dns').waitFor();
  const linkedPages = calls.find(
    (c) => c.data.action === 'pages' && c.data.product === 'store',
  ).data;
  assert.equal(linkedPages.accountId, undefined);
  assert.equal(linkedPages.cloudflareToken, undefined);
  const dnsRequest = calls.find(
    (c) => c.data.action === 'pages-dns' && c.data.product === 'store',
  ).data;
  assert.equal(dnsRequest.accountId, '0'.repeat(32));
  assert.equal(dnsRequest.cloudflareToken, '');
  assert.equal(
    calls.filter((c) => c.data.action === 'pages-dns' && c.data.product === 'store').length,
    1,
  );
  await cf.getByLabel('Cloudflare setup token', { exact: true }).fill('broad-fixture-cf');
  await page.getByText('Repository deployment access', { exact: true }).click();
  const workflow = page
    .locator('details.provider')
    .filter({ has: page.getByText('Repository deployment access', { exact: true }) });
  assert.equal(
    await workflow.getByLabel('Cloudflare token for GitHub Actions', { exact: true }).inputValue(),
    '',
  );
  await workflow
    .getByLabel('Cloudflare token for GitHub Actions', { exact: true })
    .fill('dedicated-fixture-cf');
  await workflow.getByRole('button', { name: 'Save deployment access on GitHub' }).click();
  await workflow.getByText('Received workflow-access').waitFor();
  const supplied = calls.find((item) => item.data.action === 'workflow-access').data;
  assert.equal(supplied.workflowToken, 'dedicated-fixture-cf');
  assert.equal(supplied.cloudflareToken, undefined);
  await accessibility('commerce handoff at phone width');

  await page.reload();
  await page.getByRole('heading', { name: 'Choose an app' }).waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await exerciseOnboarding({ browser, origin, token, calls, accessibility, checks });
  assert.deepEqual(pageErrors, []);
  checks.push(
    'API authorization verified on ' + calls.length + ' requests; zero browser exceptions.',
  );
  checks.push(
    'Passed selection, keyboard help, plan error retry, save, explicit publish, domain verification, drift, update PR, phone widths, resume, reload.',
  );
  checks.push(
    'Provider contract checks covered GitHub manifest, Pages DNS, Resend OAuth, DNS review, Turnstile, isolated deployment token.',
  );
  console.log(checks.join('\n'));
  if (output) await writeFile(join(output, 'checks.txt'), checks.join('\n') + '\n');
} finally {
  await browser.close();
  server.close();
}
