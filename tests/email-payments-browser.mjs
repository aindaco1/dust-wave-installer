import assert from 'node:assert/strict';

const record = { type: 'TXT', name: 'resend._domainkey', value: 'public-test-dkim' };
let approvals = 0;
export function emailPaymentsFixture(data) {
  switch (data.action) {
    case 'resend-connect':
      approvals++;
      return {
        status: 'pending',
        url: 'https://api.resend.com/oauth/authorize?state=fixture',
        message: 'Waiting for Resend.',
      };
    case 'resend-status':
      return approvals ? { status: 'connected', message: 'Resend connected.' } : { status: 'idle' };
    case 'email-domains':
      return {
        domains: [
          { name: 'example.com', status: 'pending' },
          { name: 'other.example', status: 'verified' },
        ],
        message: 'Domains found.',
      };
    case 'email-domain':
    case 'email-verify':
    case 'email-status':
    case 'email-dns':
      return {
        id: 'domain1',
        status: data.action === 'email-dns' ? 'verified' : 'pending',
        records: [record],
        sendingEnabled: true,
        reviewId: 'review-' + data.domain,
        message: 'Received ' + data.action,
      };
    case 'email-test':
      return { status: 'queued', message: 'Resend accepted the setup message.' };
    case 'email-test-status':
      return {
        status: 'delivered',
        message: 'Resend reports the latest delivery event as delivered.',
      };
    case 'stripe-sandbox':
      return {
        stripeAccountId: 'acct_testfixture',
        chargesEnabled: true,
        cardPayments: 'active',
        status: 'connected',
        message: 'Stripe reports active card payments for the sandbox.',
      };
    case 'stripe-webhook':
      return {
        endpointId: 'we_fixture',
        status: 'configured',
        message: 'Sandbox endpoint configured.',
      };
    case 'stripe-status':
      return {
        endpointId: 'we_fixture',
        status: 'configured',
        message: 'Confirm a successful test delivery in Stripe.',
        links: [
          {
            label: 'Open sandbox endpoint',
            url: 'https://dashboard.stripe.com/test/webhooks/we_fixture',
          },
        ],
      };
  }
}
const section = (page, id) => page.locator('[data-provider="' + id + '"]');
const button = (node, name) => node.getByRole('button', { name, exact: true });
const label = (node, name) => node.getByLabel(name, { exact: true });
const last = (calls, action) => calls.findLast((c) => c.data.action === action)?.data;
async function open(node) {
  if (!(await node.evaluate((el) => el.open))) await node.locator(':scope > summary').click();
}

export async function exerciseResend(page, calls, accessibility) {
  const connect = section(page, 'email-domains'),
    email = section(page, 'email-domain'),
    dns = section(page, 'email-dns'),
    test = section(page, 'email-test'),
    deploy = section(page, 'deploy');
  const from = label(test, 'Sender email address'),
    secret = label(email, 'Resend setup key (if using a key)');
  await page
    .context()
    .route('https://api.resend.com/oauth/authorize?state=fixture', (r) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: 'Resend approval fixture' }),
    );
  await open(connect);
  const firstPopup = page.waitForEvent('popup');
  await button(connect, 'Connect Resend').click();
  const providerPage = await firstPopup;
  await providerPage.waitForURL('https://api.resend.com/oauth/authorize?state=fixture');
  assert.equal(await providerPage.evaluate(() => window.opener), null);
  await providerPage.close();
  assert.equal(
    await connect.getByRole('link', { name: 'Authorize in Resend' }).getAttribute('href'),
    'https://api.resend.com/oauth/authorize?state=fixture',
  );
  await label(connect, 'Domains in this Resend team').waitFor();
  assert.equal(await from.inputValue(), 'hello@other.example');
  assert.equal(await label(deploy, 'Sender email address').inputValue(), 'hello@other.example');
  assert.equal(last(calls, 'email-domain'), undefined);
  assert.equal(last(calls, 'email-dns'), undefined);
  assert.equal(last(calls, 'email-test'), undefined);
  await label(connect, 'Domains in this Resend team').selectOption('example.com');
  await button(connect, 'Use this sending domain').click();
  assert.equal(await label(email, 'Sending domain').inputValue(), 'example.com');
  await email.getByText('Enter a Resend setup key', { exact: true }).click();
  await secret.fill('secret-browser-fixture');
  await button(email, 'Find or add domain').click();
  await email.getByText(record.name, { exact: true }).waitFor();
  await button(email, 'Start domain verification').click();
  await email.getByText('Received email-verify', { exact: true }).waitFor();
  await open(dns);
  await label(dns, 'Cloudflare account ID').fill('0'.repeat(32));
  await label(dns, 'Cloudflare setup token').fill('fixture');
  await label(dns, 'Sending domain').fill('other.example.com');
  await label(dns, 'Sending domain').fill('example.com');
  const apply = button(dns, 'Add reviewed records');
  const needsReview =
    'Find your sending domain and review its records above before applying DNS changes.';
  await apply.click();
  await dns.getByText(needsReview).waitFor();
  assert.equal(last(calls, 'email-dns'), undefined);
  await button(email, 'Refresh verification status').click();
  await email.getByText('Received email-status').waitFor();
  await secret.fill('other-secret-fixture');
  await apply.click();
  await dns.getByText(needsReview).waitFor();
  assert.equal(last(calls, 'email-dns'), undefined);
  await button(email, 'Refresh verification status').click();
  await email.getByText('Received email-status').waitFor();
  await apply.click();
  await dns.getByText('Received email-dns').waitFor();
  const dnsRequest = last(calls, 'email-dns');
  assert.equal(dnsRequest.reviewId, 'review-example.com');
  assert.equal(dnsRequest.resendSetupKey, 'other-secret-fixture');
  assert.equal(dnsRequest.resendKey, undefined);
  await open(test);
  assert.equal(await from.inputValue(), 'hello@example.com');
  assert.equal(await label(deploy, 'Sender email address').inputValue(), 'hello@example.com');
  assert.equal(await label(deploy, 'Resend sending key (if using a key)').inputValue(), '');
  await from.fill('studio@example.com');
  assert.equal(await label(deploy, 'Sender email address').inputValue(), 'studio@example.com');
  assert.equal(last(calls, 'email-test'), undefined);
  await button(test, 'Send test email to owner@example.com').click();
  await test.getByText('Resend accepted the setup message.').waitFor();
  assert.equal(last(calls, 'email-test').emailFrom, 'studio@example.com');
  assert.equal(last(calls, 'email-test').to, undefined);
  await from.fill('');
  await button(test, 'Check test email delivery').click();
  await test.getByText('Resend reports the latest delivery event as delivered.').waitFor();
  assert.equal(last(calls, 'email-test-status').emailFrom, undefined);
  const nextPopup = page.waitForEvent('popup');
  await button(connect, 'Connect Resend').click();
  const retryPage = await nextPopup;
  await retryPage.waitForURL('https://api.resend.com/oauth/authorize?state=fixture');
  await retryPage.close();
  await page.bringToFront();
  await connect.getByRole('link', { name: 'Authorize in Resend' }).waitFor();
  await apply.click();
  await dns.getByText(needsReview).waitFor();
  assert.equal(calls.filter((c) => c.data.action === 'email-dns').length, 1);
  assert.equal(await secret.inputValue(), '');
  assert.equal(
    await page.evaluate(() =>
      [localStorage, sessionStorage].some((s) => JSON.stringify(s).includes('secret-fixture')),
    ),
    false,
  );
  await from.fill('studio@example.com');
  await label(connect, 'Domains in this Resend team').waitFor();
  assert.equal(await from.inputValue(), 'studio@example.com');
  assert.equal(await label(email, 'Sending domain').inputValue(), 'example.com');
  await secret.fill('re_managementfixture');
  await open(deploy);
  await deploy.getByText('Resend keys for deployment', { exact: true }).click();
  const sendingKey = label(deploy, 'Resend sending key (if using a key)');
  await sendingKey.fill('re_sendingfixture');
  await button(deploy, 'Deploy Worker').click();
  await deploy.getByText('Received deploy', { exact: true }).waitFor();
  const deployment = last(calls, 'deploy');
  assert.equal(deployment.resendSetupKey, 're_managementfixture');
  assert.equal(deployment.resendKey, 're_sendingfixture');
  assert.equal(await secret.inputValue(), '');
  assert.equal(await sendingKey.inputValue(), '');
  assert.equal(await from.inputValue(), 'studio@example.com');
  await accessibility('guided Resend setup');
}

export async function exerciseStripe(page, calls, accessibility) {
  const sandbox = section(page, 'stripe-sandbox'),
    webhook = section(page, 'stripe-webhook'),
    deploy = section(page, 'deploy');
  await open(sandbox);
  const key = label(sandbox, 'Stripe test secret key');
  await key.fill('sk_live_fake');
  await button(sandbox, 'Check Stripe sandbox').click();
  assert.equal(last(calls, 'stripe-sandbox'), undefined);
  await key.fill('sk_test_keyfixture');
  await label(sandbox, 'Stripe test publishable key').fill('pk_test_browserfixture');
  await button(sandbox, 'Check Stripe sandbox').click();
  await sandbox.getByText('acct_testfixture', { exact: true }).waitFor();
  assert.equal(last(calls, 'stripe-sandbox').stripeKey, 'sk_test_keyfixture');
  assert.equal(
    await label(deploy, 'Stripe test publishable key').inputValue(),
    'pk_test_browserfixture',
  );
  assert.equal(await label(deploy, 'Stripe test secret key').inputValue(), 'sk_test_keyfixture');
  assert.equal(await label(deploy, 'Cloudflare account ID').inputValue(), '0'.repeat(32));
  assert.equal(
    await page.evaluate(() =>
      [localStorage, sessionStorage].some((s) => JSON.stringify(s).includes('test_keyfixture')),
    ),
    false,
  );
  await open(webhook);
  await webhook.getByText('https://orders.example.com/webhooks/stripe', { exact: true }).waitFor();
  await webhook.getByText('Webhook credentials and retries', { exact: true }).click();
  await label(webhook, 'Signing secret for a retry (optional)').fill('whsec_fixture');
  await button(webhook, 'Set up test webhook').click();
  await webhook.getByText('Sandbox endpoint configured.').waitFor();
  assert.equal(last(calls, 'stripe-webhook').webhookSecret, 'whsec_fixture');
  assert.equal(last(calls, 'stripe-webhook').stripeKey, 'sk_test_keyfixture');
  await label(webhook, 'Separate Stripe webhook setup key (optional)').fill('rk_test_setupfixture');
  await button(webhook, 'Check webhook status').click();
  await webhook.getByText('Confirm a successful test delivery in Stripe.').waitFor();
  assert.equal(last(calls, 'stripe-status').webhookSecret, undefined);
  assert.equal(last(calls, 'stripe-status').stripeKey, undefined);
  assert.equal(last(calls, 'stripe-status').stripeSetupKey, 'rk_test_setupfixture');
  assert.equal(await label(deploy, 'Stripe test secret key').inputValue(), 'sk_test_keyfixture');
  assert.equal(
    await webhook.getByRole('link', { name: 'Open sandbox endpoint' }).getAttribute('href'),
    'https://dashboard.stripe.com/test/webhooks/we_fixture',
  );
  await sandbox.getByText('Import both sandbox keys together', { exact: true }).click();
  const file = sandbox.getByLabel('Choose Stripe sandbox key file');
  const before = calls.filter((call) => call.data.action === 'stripe-sandbox').length;
  await file.setInputFiles({
    name: 'stripe.env',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      [
        'STRIPE_SECRET_KEY=rk_test_imported',
        'STRIPE_PUBLISHABLE_KEY=pk_test_imported',
        'STRIPE_ACCOUNT_ID=acct_testfixture',
        'OTHER_SERVICE=neveruploaded',
      ].join('\n'),
    ),
  });
  await sandbox.getByText(/Both keys are filled in/).waitFor();
  assert.equal(await label(deploy, 'Stripe test secret key').inputValue(), 'rk_test_imported');
  assert.equal(calls.filter((call) => call.data.action === 'stripe-sandbox').length, before);
  await button(sandbox, 'Check Stripe sandbox').click();
  await sandbox.getByText('acct_testfixture', { exact: true }).waitFor();
  assert.equal(last(calls, 'stripe-sandbox').expectedStripeAccount, 'acct_testfixture');
  assert(!JSON.stringify(last(calls, 'stripe-sandbox')).includes('neveruploaded'));
  const paste = sandbox.getByLabel('Paste both Stripe sandbox keys', { exact: true });
  await paste.evaluate((node) => {
    const transfer = new DataTransfer();
    transfer.setData('text/plain', 'sk_live_wrong pk_live_wrong');
    node.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  });
  await sandbox.getByText(/includes a live Stripe key/).waitFor();
  assert.equal(await label(deploy, 'Stripe test secret key').inputValue(), 'rk_test_imported');
  await paste.evaluate((node) => {
    const transfer = new DataTransfer();
    transfer.setData('text/plain', 'pk_test_paste\nrk_test_paste');
    node.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  });
  assert.equal(await label(deploy, 'Stripe test secret key').inputValue(), 'rk_test_paste');
  assert.equal(await paste.inputValue(), '');
  await accessibility('guided Stripe setup');
}

export async function nativeResendApproval(page) {
  const base = 'https://api.resend.com/oauth/authorize?state=';
  let attempt = 0,
    opened = 0,
    status = 'idle',
    lists = 0;
  await page.route(base + '*', async (route) => {
    opened++;
    await route.fulfill({ status: 204 });
  });
  function respond(action) {
    if (action === 'resend-connect') {
      ++attempt;
      status = 'pending';
      return {
        status,
        url: attempt === 1 ? 'https://example.org/oauth/authorize?state=bad' : base + attempt,
      };
    }
    if (action === 'resend-status') return { status, message: 'Resend status: ' + status };
    if (action === 'email-domains') {
      assert.equal(status, 'connected');
      lists++;
      return {
        domains: [
          { name: 'one.example', status: 'verified' },
          { name: 'two.example', status: 'verified' },
        ],
      };
    }
    throw Error('Unexpected Resend request ' + action);
  }
  async function exercise() {
    const card = section(page, 'email-domains');
    await open(card);
    const connect = () => button(card, 'Connect Resend').click();
    await connect();
    await card.getByText('Resend returned an unexpected approval link. Connect again.').waitFor();
    assert.equal(opened, 0);
    for (const [index, next] of ['denied', 'expired', 'connected'].entries()) {
      await connect();
      await card.getByRole('link', { name: 'Authorize in Resend' }).waitFor();
      status = next;
      await page.clock.fastForward(3500);
      await card.getByText('Resend status: ' + next, { exact: true }).waitFor();
      assert.equal(opened, index + 1);
      if (next !== 'connected') assert.equal(lists, 0);
    }
    const choices = label(card, 'Domains in this Resend team');
    await choices.waitFor();
    assert.equal(await choices.inputValue(), '');
    const from = label(section(page, 'deploy'), 'Sender email address');
    assert.equal(await from.inputValue(), '');
    await choices.selectOption('two.example');
    await button(card, 'Use this sending domain').click();
    assert.equal(await from.inputValue(), 'hello@two.example');
    assert.equal(lists, 1);
  }
  return { respond, exercise };
}
