import assert from 'node:assert/strict';

export async function exerciseHosted({ browser, origin, token, accessibility, checks }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 845 } });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let authorized = false,
    pending = null,
    published = null,
    cfApprovals = 0,
    loseSchedulerRequest = true;
  const attempts = [],
    plans = [],
    provider = [];
  const accountId = 'b'.repeat(32);
  const apps = ['portfolio', 'scheduler', 'store', 'pool'].map((id) => ({
    id,
    name: id[0].toUpperCase() + id.slice(1),
    version: '1.0.0',
  }));
  await page.route('**/api/**', async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    assert.equal(req.headers().authorization, 'Bearer ' + token);
    const body = req.method() === 'POST' ? req.postDataJSON() : {};
    let data,
      status = 200;
    if (path === '/api/catalog') data = { hosted: true, products: apps };
    else if (path === '/api/installations')
      data = { installations: published ? [published] : pending ? [pending] : [] };
    else if (path === '/api/provider') {
      provider.push(body);
      switch (body.action) {
        case 'github-owners':
          if (!authorized) {
            status = 403;
            data = { error: 'Sign in to GitHub.' };
          } else
            data = {
              login: 'owner',
              email: 'verified@example.org',
              owners: [{ login: 'owner' }, { login: 'studio-team' }],
            };
          break;
        case 'github-login':
          authorized = true;
          data = {
            message: 'Enter ABCD-1234 on GitHub.',
            links: [{ label: 'Approve GitHub access', url: 'https://github.com/login/device' }],
          };
          break;
        case 'setup-cloudflare-connect':
        case 'cloudflare-connect':
          data =
            ++cfApprovals % 2
              ? {
                  pendingApproval: true,
                  message: 'Approve in Cloudflare.',
                  links: [
                    { label: 'Approve setup in Cloudflare', url: 'https://dash.cloudflare.com/' },
                  ],
                }
              : { accounts: [{ id: accountId, name: 'Art collective' }] };
          break;
        case 'setup-cloudflare-domains':
          data = { zones: [{ name: 'studio.example', id: 'z' }], subdomain: 'studio-host' };
          break;
        case 'github-repo-check':
          data =
            body.repo === 'first-gallery'
              ? { available: false, suggestion: 'first-gallery-2' }
              : { available: true };
          break;
        case 'setup-cloudflare-check':
          data = { available: body.workerName !== 'first-gallery' };
          break;
        default:
          throw Error('unexpected provider ' + body.action);
      }
    } else if (path === '/api/plan') {
      plans.push(body);
      data = { steps: [] };
    } else if (path === '/api/create-site') {
      attempts.push(body);
      if (body.product === 'scheduler') {
        if (loseSchedulerRequest) {
          loseSchedulerRequest = false;
          status = 503;
          data = { error: 'The request did not reach GitHub.' };
        } else {
          const { requestId, visibility, ...settings } = body;
          published = {
            published: true,
            deployed: false,
            requestId,
            visibility,
            settings,
            repositoryUrl: 'https://github.com/' + settings.owner + '/' + settings.repo,
          };
          data = published;
        }
      } else if (!pending) {
        const { requestId, onboardingAccountId, visibility, ...settings } = body;
        pending = {
          hosted: true,
          published: false,
          requestId,
          onboardingAccountId,
          visibility,
          settings,
        };
        data = { error: 'Connection interrupted during setup.' };
        status = 503;
      } else {
        published = {
          ...pending,
          published: true,
          deployed: false,
          settings: { ...pending.settings, repo: 'first-gallery-3' },
          repositoryUrl: 'https://github.com/owner/first-gallery-3',
        };
        data = published;
      }
    } else throw Error('Unexpected hosted action ' + path);
    await route.fulfill({ status, json: data });
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  try {
    await page.goto(origin + '/#token=' + token);
    await button('Set up Portfolio').click();
    await button('Sign in to GitHub').waitFor();
    assert.equal(await page.getByRole('link', { name: 'Start browser setup' }).count(), 0);
    assert.equal(await page.getByText('Tools on your computer', { exact: true }).count(), 0);
    assert.equal(await field('GitHub owner').isVisible(), false);
    assert.equal(await field('Repository name').isVisible(), false);
    assert.equal(await field('Cloudflare Worker name').isVisible(), false);
    await field('Site name').fill('First Gallery');
    await button('Sign in to GitHub').click();
    await page.getByRole('link', { name: 'Approve GitHub access' }).waitFor();
    await button('I’ve approved GitHub access').click();
    await page.getByText('Signed in as owner.', { exact: false }).waitFor();
    assert.equal(
      await field('Email address for admin sign-in').inputValue(),
      'verified@example.org',
    );
    await field('Email address for admin sign-in').fill('editor@example.org');
    await button('Connect Cloudflare').click();
    await page.getByRole('link', { name: 'Approve setup in Cloudflare' }).waitFor();
    await button('Check Cloudflare approval').click();
    await page.getByText('https://first-gallery.studio.example', { exact: true }).waitFor();
    assert.equal(
      provider.some(
        (req) => req.action === 'setup-cloudflare-domains' && req.accountId === accountId,
      ),
      true,
    );
    await accessibility('hosted site settings', page);
    await button('Review site').click();
    await page.getByRole('heading', { name: 'Review your site' }).waitFor();
    assert.deepEqual(
      { ...plans.at(-1), timezone: 'checked' },
      {
        product: 'portfolio',
        name: 'First Gallery',
        owner: 'owner',
        repo: 'first-gallery-2',
        workerName: 'first-gallery-2',
        adminEmail: 'editor@example.org',
        siteUrl: 'https://first-gallery-2.studio.example',
        workerUrl: 'https://first-gallery-2.studio-host.workers.dev',
        timezone: 'checked',
      },
    );
    assert.equal(await field('Visibility for the new repository').inputValue(), 'private');
    await field('Visibility for the new repository').selectOption('public');
    await button('Create site').click();
    await page.getByText('Connection interrupted during setup.').waitFor();
    assert.equal(attempts[0].visibility, 'public');
    assert.equal(attempts[0].onboardingAccountId, accountId);
    assert.match(attempts[0].requestId, /^[a-f\d-]{36}$/);
    await page.reload();
    await button('Continue setup').click();
    await button('Continue creating site').click();
    assert.deepEqual(attempts[1], { requestId: attempts[0].requestId });
    const admin = page.getByRole('link', { name: 'Open Portfolio admin' }),
      repository = page.getByRole('link', { name: 'Open GitHub repository' });
    await admin.waitFor();
    assert.equal(await admin.getAttribute('href'), 'https://first-gallery-2.studio.example/admin/');
    assert.equal(await repository.getAttribute('href'), 'https://github.com/owner/first-gallery-3');
    assert.equal(await button('Publish private repository').count(), 0);
    assert.equal(await page.getByRole('heading', { name: 'Local repository' }).count(), 0);
    await page.getByText('Complete the service steps below', { exact: false }).waitFor();
    await page.locator('summary').getByText('Cloudflare account', { exact: true }).click();
    await button('Connect Cloudflare').click();
    await button('Check Cloudflare approval').click();
    await page.getByText('Selected Art collective for this installation.').waitFor();
    await accessibility('hosted repository handoff', page);
    published.deployed = true;
    await page.reload();
    await button('Continue setup').click();
    await page.getByText('Your Worker is deployed.', { exact: false }).waitFor();
    await button('Install an app').click();
    await button('Set up Scheduler').click();
    await page.getByText('Signed in as owner.', { exact: false }).waitFor();
    await field('Site name').fill('Team Calendar');
    await page.getByText('Change hosting addresses', { exact: true }).click();
    await field('Public site address').fill('https://calendar.example.org');
    await button('Review site').click();
    await page.getByRole('heading', { name: 'Review your site' }).waitFor();
    assert.equal(plans.at(-1).siteUrl, plans.at(-1).workerUrl);
    assert.equal(plans.at(-1).siteUrl, 'https://calendar.example.org');
    await button('Create site').click();
    await page.getByText('The request did not reach GitHub.').waitFor();
    const lost = attempts.at(-1);
    await page.reload();
    await page
      .locator('.resume li')
      .filter({ hasText: 'Team Calendar' })
      .getByRole('button', { name: 'Continue setup' })
      .click();
    await button('Continue creating site').click();
    await page.getByRole('link', { name: 'Open Scheduler admin' }).waitFor();
    assert.deepEqual(attempts.at(-1), lost);
    assert.deepEqual(errors, []);
    checks.push(
      'Hosted setup passed device approval, owner/email discovery, address selection, repository fallback, single create action, resumed creation and admin handoff.',
    );
  } finally {
    await context.close();
  }
}
