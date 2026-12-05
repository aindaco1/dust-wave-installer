import assert from 'node:assert/strict';

const primary = { id: '8'.repeat(32), name: 'Sample Studio' };
const secondary = { id: '7'.repeat(32), name: 'Example Team' };
const setupToken = 'fake-setup-token-for-browser-qa';
const zone = 'sample.test';
const secondZone = 'second.test';

export function onboardingFixture(input) {
  switch (input.action) {
    case 'setup-tools':
      return {
        message: 'Git is ready. Install GitHub CLI to continue.',
        links: [{ label: 'Get GitHub CLI', url: 'https://cli.github.com/' }],
      };
    case 'github-login':
      return {
        message: 'Authorize this test session on GitHub.',
        links: [
          { label: 'Open GitHub device authorization', url: 'https://github.com/login/device' },
        ],
      };
    case 'github-owners':
      return { login: 'sample-user', owners: [{ login: 'sample-user' }, { login: 'sample-org' }] };
    case 'github-repo-check': {
      const available = input.repo !== 'already-taken';
      return {
        available,
        ...(!available && { suggestion: 'already-taken-2' }),
        message: available
          ? 'This repository name is available.'
          : 'This repository already exists.',
      };
    }
    case 'setup-cloudflare-connect':
      return { accounts: [primary, secondary], message: 'Choose your Cloudflare account.' };
    case 'setup-cloudflare-domains': {
      assert.ok([primary.id, secondary.id].includes(input.accountId));
      const name = input.accountId === primary.id ? zone : secondZone;
      return {
        zones: [{ id: 'a'.repeat(32), name }],
        subdomain: input.accountId === primary.id ? 'studio-workers' : 'team-workers',
      };
    }
    case 'setup-cloudflare-check': {
      const available = ![input.siteUrl, input.workerUrl].some((url) =>
        new URL(url).hostname.startsWith('taken.'),
      );
      return {
        available,
        message: available
          ? 'These hostnames are available.'
          : 'This hostname already serves another site.',
      };
    }
  }
}

export async function exerciseOnboarding({ browser, origin, token, calls, accessibility, checks }) {
  const context = await browser.newContext({
    timezoneId: 'Pacific/Auckland',
    viewport: { width: 1080, height: 850 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const requests = calls.length;
  const button = (name) => page.getByRole('button', { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const visibleText = (text) => page.getByText(text, { exact: true }).waitFor();
  const last = (path, action) =>
    calls
      .slice(requests)
      .findLast((row) => row.path === path && (!action || row.data.action === action))?.data;
  const site = field('Public site address'),
    worker = field('Worker address');
  async function start(name) {
    await button('Set up ' + name).click();
    await field('Site name').fill('Sample ' + name);
    await field('Email address for admin sign-in').fill('owner@example.test');
  }
  async function findDomains(account) {
    await field('Available Cloudflare accounts').selectOption(account.id);
    await button('Find domains and addresses').click();
    await field('Worker address source').waitFor();
    assert.equal(last('/api/provider', 'setup-cloudflare-domains').accountId, account.id);
  }
  async function applyAddresses() {
    await button('Check these addresses').click();
    await visibleText('These hostnames are available.');
    await button('Use these addresses').click();
  }
  try {
    await page.goto(origin + '/#token=' + token);
    await start('Portfolio');
    await button('Check this computer').click();
    await visibleText('Git is ready. Install GitHub CLI to continue.');
    assert.equal(
      await page.getByRole('link', { name: 'Get GitHub CLI', exact: true }).getAttribute('href'),
      'https://cli.github.com/',
    );
    const name = field('Site name'),
      repo = field('Repository name'),
      workerName = field('Cloudflare Worker name');
    for (const [input, expectedRepo, expectedWorker] of [
      ['工房', 'my-portfolio', 'my-portfolio'],
      ['X', 'x', 'x-portfolio'],
      ['123', '123', 'portfolio-123'],
      ['A'.repeat(65), 'a'.repeat(50), 'a'.repeat(42)],
    ]) {
      await name.fill(input);
      assert.equal(await repo.inputValue(), expectedRepo);
      assert.equal(await workerName.inputValue(), expectedWorker);
    }
    await name.fill('Sample Portfolio');
    const signup = page.getByRole('link', { name: 'Create a GitHub account' });
    assert.equal(new URL(await signup.getAttribute('href')).origin, 'https://github.com');
    assert.match(new URL(await signup.getAttribute('href')).pathname, /^\/signup\/?$/);
    await button('Sign in to GitHub').click();
    await visibleText('Authorize this test session on GitHub.');
    assert.ok(last('/api/provider', 'github-login'));
    await button('Find GitHub accounts').click();
    await page.getByText('Filled in your GitHub username.', {exact:false}).waitFor();
    assert.equal(await field('GitHub owner').inputValue(), 'sample-user');
    await field('Available GitHub owners').selectOption('sample-org');
    await button('Use this owner').click();
    assert.equal(await field('GitHub owner').inputValue(), 'sample-org');
    await field('Repository name').fill('already-taken');
    await button('Check repository name').click();
    await visibleText('This repository already exists.');
    await button('Use suggested name').click();
    assert.equal(await repo.inputValue(), 'already-taken-2');
    await name.fill('Sample Design Studio');
    assert.equal(await repo.inputValue(), 'already-taken-2');
    await name.fill('Sample Portfolio');
    await button('Check repository name').click();
    await visibleText('This repository name is available.');
    assert.equal(last('/api/provider', 'github-repo-check').owner, 'sample-org');
    assert.equal(last('/api/provider', 'github-repo-check').repo, 'already-taken-2');
    const timezone = page.getByRole('combobox', { name: 'Time zone', exact: true });
    assert.equal(await timezone.inputValue(), 'Pacific/Auckland');
    await timezone.selectOption('Europe/Paris');
    assert.equal(await timezone.inputValue(), 'Europe/Paris');
    await button('Connect Cloudflare').click();
    await findDomains(primary);
    await field('Site address source').selectOption({ label: zone });
    await field('Site subdomain').fill('taken');
    await field('Worker address source').selectOption({ label: zone });
    await field('Worker subdomain').fill('editor');
    await button('Check these addresses').click();
    await visibleText('This hostname already serves another site.');
    assert.equal(await button('Use these addresses').count(), 0);
    assert.equal(await site.inputValue(), '');
    await field('Site subdomain').fill('portfolio');
    await applyAddresses();
    assert.equal(await site.inputValue(), 'https://portfolio.' + zone);
    assert.equal(await worker.inputValue(), 'https://editor.' + zone);
    await accessibility('guided hosting selection', page);
    await button('Review installation').click();
    await page.getByRole('heading', { name: 'Review your installation' }).waitFor();
    let plan = last('/api/plan');
    assert.equal(plan.owner, 'sample-org');
    assert.equal(plan.timezone, 'Europe/Paris');
    assert.equal(plan.siteUrl, 'https://portfolio.' + zone);
    assert.equal(plan.workerUrl, 'https://editor.' + zone);
    assert.equal(plan.onboardingAccountId, undefined);
    await page.getByRole('button', { name: /Installation settings/ }).click();
    assert.equal(await timezone.inputValue(), 'Europe/Paris');
    assert.equal(await worker.inputValue(), 'https://editor.' + zone);
    await field('Available Cloudflare accounts').selectOption(secondary.id);
    assert.equal(await field('Worker address source').count(), 0);
    assert.equal(await button('Use these addresses').count(), 0);
    await findDomains(secondary);
    await field('Site address source').selectOption({ label: 'GitHub Pages' });
    await field('Worker address source').selectOption({ label: 'workers.dev' });
    await applyAddresses();
    assert.equal(await site.inputValue(), 'https://sample-org.github.io');
    assert.equal(await field('Repository name').inputValue(), 'sample-org.github.io');
    assert.equal(await worker.inputValue(), 'https://sample-portfolio.team-workers.workers.dev');
    await button('Review installation').click();
    await button('Create local installation').click();
    await page.getByRole('heading', { name: 'Local repository' }).waitFor();
    const installed = last('/api/install');
    assert.equal(installed.onboardingAccountId, secondary.id);
    assert.equal(installed.siteUrl, 'https://sample-org.github.io');
    assert.equal(installed.workerUrl, 'https://sample-portfolio.team-workers.workers.dev');
    assert.equal(installed.timezone, 'Europe/Paris');
    await button('Install an app').click();
    await start('Scheduler');
    await field('GitHub owner').fill('manual-owner');
    await page.getByText('Connect with a scoped token', { exact: true }).click();
    await field('Cloudflare discovery token').fill(setupToken);
    const submitToken = button('Use scoped token');
    await submitToken.focus();
    await page.keyboard.press('Enter');
    await findDomains(primary);
    assert.equal(await field('Site address source').count(), 0);
    await field('Worker address source').selectOption({ label: zone });
    await field('Worker subdomain').fill('calendar');
    await applyAddresses();
    assert.equal(await site.inputValue(), 'https://calendar.' + zone);
    await button('Review installation').click();
    await page.getByRole('heading', { name: 'Review your installation' }).waitFor();
    plan = last('/api/plan');
    assert.equal(plan.siteUrl, plan.workerUrl);
    assert.equal(plan.workerUrl, 'https://calendar.' + zone);
    await page.getByRole('button', { name: /Installation settings/ }).click();
    await field('Worker address source').selectOption({ label: 'workers.dev' });
    await applyAddresses();
    assert.equal(await site.inputValue(), 'https://sample-scheduler.studio-workers.workers.dev');
    await button('Review installation').click();
    await button('Create local installation').click();
    await page.getByRole('heading', { name: 'Local repository' }).waitFor();
    assert.equal(last('/api/install').workerUrl, last('/api/install').siteUrl);
    assert.equal(last('/api/install').onboardingAccountId, primary.id);
    const carryingToken = calls
      .slice(requests)
      .filter((c) => JSON.stringify(c.data).includes(setupToken));
    assert.deepEqual(carryingToken, [
      {
        path: '/api/provider',
        data: { action: 'setup-cloudflare-connect', cloudflareToken: setupToken },
      },
    ]);
    assert.equal(
      await page.evaluate(
        (value) =>
          JSON.stringify(sessionStorage).includes(value) ||
          JSON.stringify(localStorage).includes(value),
        setupToken,
      ),
      false,
    );
    assert.deepEqual(errors, []);
    checks.push(
      'Guided GitHub owner and repository checks, device time zone and override, two Cloudflare accounts, custom and default hostnames, review/back and account transfer passed.',
    );
  } finally {
    await context.close();
  }
}
