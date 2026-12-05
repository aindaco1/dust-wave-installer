import assert from 'node:assert/strict';

export async function exerciseNative({ browser, origin, token, accessibility, checks }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 845 } });
  const page = await context.newPage();
  await page.clock.install();
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const ids = ['portfolio', 'pool', 'store', 'scheduler'];
  const products = ids.map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1) }));
  const accountId = 'c'.repeat(32);
  const created = [];
  const sent = [];
  const runs = new Map();
  let signedIn = false;
  let device = false;
  let reconnect = false;
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const link = (name) => page.getByRole('link', { name, exact: true });
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    assert.equal(req.headers().authorization, 'Bearer ' + token);
    const path = new URL(req.url()).pathname;
    const body = req.method() === 'POST' ? req.postDataJSON() : {};
    sent.push({ path, body });
    let payload,
      status = 200;
    if (path === '/api/catalog') payload = { native: true, hosted: false, products };
    else if (path === '/api/installations') payload = { installations: created };
    else if (path === '/api/plan') payload = { steps: [] };
    else if (path === '/api/create-site') {
      assert.equal(body.visibility, 'public');
      assert.equal(body.onboardingAccountId, accountId);
      assert.match(body.requestId, /^[a-f\d-]{36}$/);
      assert.ok(!('cloudflareToken' in body));
      const { requestId, visibility, onboardingAccountId, ...settings } = body;
      settings.repo += '-actual';
      payload = {
        requestId,
        settings,
        published: true,
        deployed: false,
        native: true,
        visibility,
        onboardingAccountId,
        repositoryUrl: `https://github.com/${settings.owner}/${settings.repo}`,
      };
      created.push(payload);
    } else if (path === '/api/provider') {
      switch (body.action) {
        case 'github-owners':
          if (!signedIn) {
            status = 403;
            payload = { error: 'Sign in to GitHub.' };
          } else
            payload = {
              login: 'studio',
              owners: [{ login: 'studio' }],
              email: 'owner@example.org',
            };
          break;
        case 'github-status':
          payload = signedIn
            ? { status: 'connected', login: 'studio' }
            : device
              ? { status: 'signed-out' }
              : {
                  status: 'token-required',
                  createUrl:
                    'https://github.com/settings/tokens/new?description=Dust+Wave+Installer&scopes=public_repo,workflow,read:user,user:email,read:org',
                };
          break;
        case 'github-token':
          if (body.githubToken !== 'github-setup-fixture') {
            status = 403;
            payload = { error: 'The token needs workflow permission.' };
          } else {
            signedIn = true;
            payload = { status: 'connected', login: 'studio' };
          }
          break;
        case 'github-connect':
          assert.equal(device, true);
          signedIn = true;
          payload = {
            message: 'Enter EXAM-PLE1 on GitHub.',
            links: [{ label: 'Approve GitHub access', url: 'https://github.com/login/device' }],
          };
          break;
        case 'setup-cloudflare-connect':
        case 'cloudflare-connect':
          assert.equal(body.cloudflareToken, 'test-private-credential');
          reconnect = false;
          payload = { accounts: [{ id: accountId, name: 'Studio DNS' }] };
          break;
        case 'setup-cloudflare-domains':
          assert.equal(body.accountId, accountId);
          payload = { zones: [{ id: 'zone-1', name: 'studio.example' }], subdomain: 'studio' };
          break;
        case 'github-repo-check':
        case 'setup-cloudflare-check':
          payload = { available: true };
          break;
        case 'deploy':
          assert.equal(body.accountId, accountId);
          if (!runs.has(body.product)) runs.set(body.product, 0);
          payload = {
            status: 'building',
            deployed: false,
            message: 'GitHub is building your app.',
            runUrl: 'https://github.com/studio/' + body.repo + '/actions/runs/10',
          };
          break;
        case 'deploy-status': {
          assert.ok(body.repo.endsWith('-actual'));
          if (reconnect) {
            status = 403;
            payload = { error: 'Reconnect your Cloudflare account to verify deployment.' };
            break;
          }
          const check = runs.get(body.product) || 0;
          runs.set(body.product, check + 1);
          if (check === 0)
            payload = { status: 'failed', deployed: false, message: 'Setup needs attention.' };
          else if (check === 1)
            payload = {
              status: 'pages-pending',
              deployed: false,
              records:
                body.product === 'scheduler'
                  ? []
                  : [
                      {
                        type: 'CNAME',
                        name: 'studio.' + body.product + '.example',
                        value: 'studio.github.io',
                      },
                    ],
              message: 'Checking site availability.',
            };
          else
            payload = {
              status: 'ready',
              deployed: true,
              adminUrl: body.siteUrl + '/admin/',
              message: 'Your site and admin are ready.',
            };
          break;
        }
        default:
          throw new Error('Unexpected native provider: ' + body.action);
      }
    } else if (path === '/api/update-check')
      payload = { status: 'current', version: '1.0.0', message: 'Your installation is current.' };
    else throw new Error('Unexpected native API: ' + path);
    await route.fulfill({ status, json: payload });
  });
  try {
    await page.goto(origin + '/#token=' + token);
    await btn('Set up Scheduler').waitFor();
    assert.equal(
      await page.locator('.tile').first().getAttribute('aria-label'),
      'Set up Scheduler',
    );
    assert.equal(await link('Start browser setup').count(), 0);
    await accessibility('native app catalog', page);
    for (const id of ['scheduler', 'portfolio', 'store', 'pool']) {
      const p = products.find((p) => p.id === id);
      await btn('Set up ' + p.name).focus();
      await page.keyboard.press('Enter');
      const name = page.getByLabel('Site name', { exact: true });
      await name.fill('Studio ' + p.name);
      if (!signedIn) {
        const entry = page.getByLabel('GitHub setup token', { exact: true });
        const create = new URL(await link('Create a GitHub setup token').getAttribute('href'));
        assert.equal(create.origin + create.pathname, 'https://github.com/settings/tokens/new');
        assert.deepEqual(
          create.searchParams.get('scopes').split(',').sort(),
          ['public_repo', 'workflow', 'read:user', 'user:email', 'read:org'].sort(),
        );
        assert.equal(await entry.getAttribute('type'), 'password');
        await entry.fill('github-invalid-fixture');
        await entry.press('Enter');
        await page.getByText('The token needs workflow permission.').waitFor();
        assert.equal(await entry.inputValue(), '');
        await page.getByText('What access am I granting?', { exact: true }).click();
        await link('Manage or revoke GitHub tokens').waitFor();
        await accessibility('native GitHub token setup', page);
        await entry.fill('github-setup-fixture');
        await btn('Connect this GitHub account').click();
      }
      await page.getByText('Signed in as studio.', { exact: false }).waitFor();
      await page.getByLabel('Cloudflare discovery token').fill('test-private-credential');
      await btn('Connect Cloudflare').click();
      await page.getByText('Selected Studio DNS.').waitFor();
      assert.equal(await page.getByLabel('Cloudflare discovery token').inputValue(), '');
      assert.equal(await page.getByText('Tools on your computer', { exact: true }).count(), 0);
      await btn('Review site').click();
      await btn('Create public repository').waitFor();
      assert.equal(await page.getByLabel('Visibility for the new repository').count(), 0);
      if (id === 'scheduler') await accessibility('native public repository review', page);
      await btn('Create public repository').click();
      const admin = link('Open ' + p.name + ' admin');
      await link('Open GitHub repository').waitFor();
      const row = created.at(-1);
      assert.equal(await link('Open GitHub repository').getAttribute('href'), row.repositoryUrl);
      assert.equal(await admin.count(), 0);
      assert.equal(
        await page
          .locator('a[href]')
          .evaluateAll((anchors) => anchors.some((a) => a.pathname === '/admin/')),
        false,
      );
      assert.equal(await link('Open public site').count(), 0);
      assert.equal(await link('Install Google Cloud CLI (optional)').count(), 0);
      assert.equal(
        await page
          .locator('body')
          .innerText()
          .then((text) => /Codespace|local repository|Wrangler/.test(text)),
        false,
      );
      const deploy = page.locator('[data-provider="deploy"]');
      await deploy.locator(':scope > summary').focus();
      await page.keyboard.press('Enter');
      assert.equal(await deploy.getByLabel('Cloudflare account ID').inputValue(), accountId);
      for (const input of await deploy.locator('input[required]').all()) {
        if (await input.inputValue()) continue;
        const key = await input.getAttribute('name');
        const examples = {
          emailFrom: 'hello@studio.example',
          stripeKey: 'sk_test_example',
          publishableKey: 'pk_test_example',
        };
        await input.fill(examples[key] || 'test-example');
      }
      await deploy.getByRole('button', { name: 'Deploy app' }).click();
      await page.locator('.receipt').getByText('GitHub is building your app.').waitFor();
      assert.equal(await admin.count(), 0);
      await btn('Check deployment status').click();
      await btn('Review deployment settings').click();
      assert.equal(
        await deploy.locator(':scope > summary').evaluate((el) => el === document.activeElement),
        true,
      );
      await deploy.getByRole('button', { name: 'Deploy app' }).click();
      await page.locator('.receipt').getByText('GitHub is building your app.').waitFor();
      if (id === 'scheduler') await page.clock.fastForward(16000);
      else await btn('Check deployment status').click();
      await page.locator('.receipt').getByText('Checking site availability.').waitFor();
      if (id !== 'scheduler')
        await page.getByText('studio.' + id + '.example', { exact: true }).waitFor();
      assert.equal(await admin.count(), 0);
      await btn('Check deployment status').click();
      await admin.waitFor();
      assert.equal(await admin.getAttribute('href'), row.settings.siteUrl + '/admin/');
      assert.equal(
        await link('Open public site').getAttribute('href'),
        new URL(row.settings.siteUrl).href,
      );
      if (id === 'scheduler') await accessibility('native verified admin handoff', page);
      assert.equal(
        await page.evaluate(() =>
          JSON.stringify(sessionStorage).includes('test-private-credential'),
        ),
        false,
      );
      await btn('Install an app').click();
    }
    reconnect = true;
    await page.reload();
    await page
      .locator('.resume li')
      .filter({ hasText: 'Studio Scheduler' })
      .getByRole('button', { name: 'Continue setup' })
      .click();
    await page.getByText('Reconnect your Cloudflare account to verify deployment.').waitFor();
    assert.equal(await link('Open Scheduler admin').count(), 0);
    const cf = page.locator('[data-provider="cf-check"]');
    await cf.locator(':scope > summary').click();
    await cf.getByLabel('Cloudflare setup token').fill('test-private-credential');
    await cf.getByRole('button', { name: 'Connect using a scoped token' }).click();
    await page.getByText('Selected Studio DNS for this installation.').waitFor();
    await btn('Check deployment status').click();
    await link('Open Scheduler admin').waitFor();
    signedIn = false;
    device = true;
    await btn('Check for updates').click();
    await btn('Sign in to GitHub').click();
    assert.equal(
      await link('Approve GitHub access').getAttribute('href'),
      'https://github.com/login/device',
    );
    await btn('I’ve approved GitHub access').click();
    await page.getByText('Signed in as studio.', { exact: true }).waitFor();
    await btn('Check repository').click();
    await page.getByRole('heading', { name: 'Up to date' }).waitFor();
    assert.equal(
      sent.some(({ path }) => ['/api/install', '/api/publish'].includes(path)),
      false,
    );
    assert.equal(sent.filter(({ path }) => path === '/api/create-site').length, 4);
    assert.equal(
      sent.some(({ body }) => body.githubToken && body.action !== 'github-token'),
      false,
    );
    assert.equal(
      await page.evaluate(() => JSON.stringify(sessionStorage).includes('github-setup-fixture')),
      false,
    );
    assert.deepEqual(errors, []);
    checks.push(
      'Native GUI covered four public repositories, scoped-token and device approvals, canonical repo URLs, deployment failure and retry, verified admin links, resume, and update check.',
    );
  } finally {
    await context.close();
  }
}
