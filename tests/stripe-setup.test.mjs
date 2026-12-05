import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  checkStripeSandbox,
  setupStripeEndpoint,
} from '../src/stripe-setup.mjs';

const account = {
  object: 'account',
  id: 'acct_sandbox',
  charges_enabled: true,
  capabilities: { card_payments: 'active' },
  email: 'private@example.invalid',
};
const project = {
  product: 'store',
  owner: 'owner',
  repo: 'studio',
  workerUrl: 'https://orders.example',
  siteUrl: 'https://studio.example',
};
const input = { action: 'stripe-webhook', stripeKey: 'sk_test_fixture' };
const url = project.workerUrl + '/webhooks/stripe';
const marker =
  'dust-wave-' +
  createHash('sha256')
    .update('owner/studio/' + url)
    .digest('hex');
const storeEvents = [
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'payment_intent.canceled',
];
const poolEvents = [
  'checkout.session.completed',
  'payment_intent.payment_failed',
];
const row = {
  id: 'we_owned',
  url,
  livemode: false,
  metadata: { installer: marker },
  status: 'enabled',
  enabled_events: storeEvents,
  api_version: '2026-02-25.clover',
};
const binding = { name: 'STRIPE_WEBHOOK_SECRET_TEST', type: 'secret_text' };
const page = (...data) => ({ object: 'list', data, has_more: false });
function owner(data = {}) {
  return { data: { deployed: 'r1', ...data }, save: async () => {} };
}
function cloud(bindings = []) {
  return {
    revision: 'r1',
    bindings,
    saved: [],
    async saveSecret(name, value) {
      this.saved.push([name, value]);
      return 'r2';
    },
  };
}

function stripe(t, replies) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const u = new URL(url);
    assert.equal(u.origin, 'https://api.stripe.com');
    assert.equal(options.headers.Authorization, 'Bearer sk_test_fixture');
    assert.equal(options.redirect, 'error');
    requests.push({
      method: options.method,
      path: u.pathname,
      query: u.searchParams,
      form: options.body,
      headers: options.headers,
    });
    if (!replies.length) throw Error('Unexpected Stripe request');
    const next = replies.shift();
    return typeof next === 'number'
      ? Response.json({}, { status: next })
      : Response.json(next);
  });
  return requests;
}

test('checks sandbox account and read access without creating checkout objects or retaining keys', async (t) => {
  const calls = stripe(t, [account, page()]),
    state = owner();
  const result = await checkStripeSandbox(
    { ...input, publishableKey: 'pk_test_fixture' },
    project,
    state,
  );
  assert.equal(result.stripeAccountId, account.id);
  assert.equal(result.cardPayments, 'active');
  assert.equal(state.data.stripeAccount, account.id);
  assert.deepEqual(
    calls.map((x) => [x.method, x.path]),
    [
      ['GET', '/v1/account'],
      ['GET', '/v1/payment_intents'],
    ],
  );
  assert.doesNotMatch(
    JSON.stringify([result, state.data]),
    /sk_test_|private@example/,
  );
});

test('rejects live keys locally and a different deployed sandbox before touching its webhooks', async (t) => {
  const calls = stripe(t, [account]);
  await assert.rejects(
    checkStripeSandbox(
      { ...input, stripeKey: 'sk_live_example' },
      project,
      owner(),
    ),
    /sandbox/,
  );
  await assert.rejects(
    checkStripeSandbox(
      input,
      project,
      owner({ worker: 'studio', stripeAccount: 'acct_another' }),
    ),
    /acct_another/,
  );
  assert.equal(calls.length, 1);
});

for (const [product, events] of [
  ['store', storeEvents],
  ['pool', poolEvents],
]) {
  test(
    product +
      ' creates a versioned sandbox endpoint, subscribes to actual worker events and installs a hidden signing secret',
    async (t) => {
      const calls = stripe(t, [
          account,
          page(),
          { ...row, enabled_events: events, secret: 'whsec_fixture' },
        ]),
        state = owner(),
        worker = cloud();
      const result = await setupStripeEndpoint(
        input,
        { ...project, product },
        state,
        worker,
      );
      const create = calls.find((x) => x.method === 'POST');
      assert.deepEqual(create.form.getAll('enabled_events[]'), events);
      assert.equal(create.form.get('api_version'), row.api_version);
      assert.equal(create.form.get('url'), url);
      assert.equal(create.form.get('metadata[installer]'), marker);
      assert.ok(create.headers['Idempotency-Key'].includes(marker));
      assert.equal(state.data.stripeSaved, row.id);
      assert.equal(state.data.deployed, 'r2');
      assert.deepEqual(worker.saved, [[binding.name, 'whsec_fixture']]);
      assert.doesNotMatch(
        JSON.stringify([result, state.data]),
        /whsec_|sk_test_/,
      );
      assert.equal(result.status, 'awaiting-delivery');
      assert.ok(result.links.some((l) => l.url.endsWith('/' + row.id)));
    },
  );
}

test('read-only status distinguishes an enabled endpoint, missing binding, disabled endpoint and manual version review', async (t) => {
  const status = { ...input, action: 'stripe-status' };
  const state = owner({
    stripeSaved: row.id,
    stripeEndpoint: row.id,
    stripeAccount: account.id,
  });
  const calls = stripe(t, [
    account,
    page(row),
    account,
    page(row),
    account,
    page({ ...row, status: 'disabled' }),
    account,
    page({ ...row, api_version: '2030-01-01' }),
  ]);
  assert.equal(
    (await setupStripeEndpoint(status, project, state, cloud([binding])))
      .status,
    'awaiting-delivery',
  );
  assert.equal(
    (await setupStripeEndpoint(status, project, state, cloud())).status,
    'signing-secret-needed',
  );
  assert.equal(
    (await setupStripeEndpoint(status, project, state, cloud([binding])))
      .status,
    'repair-needed',
  );
  assert.equal(
    (await setupStripeEndpoint(status, project, state, cloud([binding])))
      .status,
    'version-review',
  );
  assert.ok(calls.every((x) => x.method === 'GET'));
});

test('repairs only owned subscriptions, retaining additional events and leaving an existing secret alone', async (t) => {
  const state = owner({
      stripeSaved: row.id,
      stripeEndpoint: row.id,
      stripeAccount: account.id,
    }),
    worker = cloud([binding]);
  const ext = 'charge.refunded';
  const calls = stripe(t, [
    account,
    page({ ...row, status: 'disabled', enabled_events: [ext] }),
    { ...row, enabled_events: [ext, ...storeEvents] },
  ]);
  const result = await setupStripeEndpoint(input, project, state, worker);
  assert.equal(result.status, 'awaiting-delivery');
  assert.deepEqual(calls[2].form.getAll('enabled_events[]'), [
    ext,
    ...storeEvents,
  ]);
  assert.equal(calls[2].form.get('disabled'), 'false');
  assert.deepEqual(worker.saved, []);
});

test('foreign, duplicate, or paginated conflicts cannot be silently adopted', async (t) => {
  const foreign = { ...row, id: 'we_foreign', metadata: {} };
  const calls = stripe(t, [
    account,
    page(foreign),
    account,
    { ...page(row), has_more: true },
    page(foreign),
  ]);
  await assert.rejects(
    setupStripeEndpoint(input, project, owner(), cloud()),
    /another installation/,
  );
  await assert.rejects(
    setupStripeEndpoint(input, project, owner(), cloud()),
    /Several Stripe/,
  );
  assert.equal(calls.at(-1).query.get('starting_after'), row.id);
  assert.ok(calls.every((c) => c.method === 'GET'));
});

test('missing endpoint status is read-only and a lost create response can recover through Workbench', async (t) => {
  const state = owner(),
    worker = cloud();
  const calls = stripe(t, [
    account,
    page(),
    account,
    page(row),
    account,
    page(row),
  ]);
  assert.equal(
    (
      await setupStripeEndpoint(
        { ...input, action: 'stripe-status' },
        project,
        state,
        worker,
      )
    ).status,
    'not-configured',
  );
  assert.equal(
    (await setupStripeEndpoint(input, project, state, worker)).status,
    'signing-secret-needed',
  );
  assert.equal(
    (
      await setupStripeEndpoint(
        { ...input, webhookSecret: 'whsec_pasted' },
        project,
        state,
        worker,
      )
    ).status,
    'awaiting-delivery',
  );
  assert.deepEqual(worker.saved, [[binding.name, 'whsec_pasted']]);
  assert.ok(calls.every((c) => c.method === 'GET'));
});

test('restricted runtime credentials can use a distinct same-account endpoint key without storing it', async (t) => {
  const calls = stripe(t, [
    account,
    page(row),
    { ...account, id: 'acct_wrong' },
  ]);
  const state = owner({
    worker: 'app',
    stripeAccount: account.id,
    stripeEndpoint: row.id,
    stripeSaved: row.id,
  });
  const setup = {
    ...input,
    action: 'stripe-status',
    stripeKey: 'rk_test_checkout',
    stripeSetupKey: input.stripeKey,
  };
  assert.equal(
    (await setupStripeEndpoint(setup, project, state, cloud([binding]))).status,
    'awaiting-delivery',
  );
  await assert.rejects(
    setupStripeEndpoint(setup, project, state, cloud()),
    /Choose the Stripe sandbox/,
  );
  assert.deepEqual(
    calls.map((c) => c.path),
    ['/v1/account', '/v1/webhook_endpoints', '/v1/account'],
  );
  assert.doesNotMatch(JSON.stringify(state.data), /[sr]k_test_/);
});

test('verifies Pool checkout access and flags an account still activating card payments', async (t) => {
  const calls = stripe(t, [
    {
      ...account,
      charges_enabled: false,
      capabilities: { card_payments: 'pending' },
    },
    page(),
  ]);
  const result = await checkStripeSandbox(
    input,
    { ...project, product: 'pool' },
    owner(),
  );
  assert.equal(result.status, 'attention');
  assert.equal(result.chargesEnabled, false);
  assert.ok(calls.some((c) => c.path === '/v1/checkout/sessions'));
});

test('preserves an existing Worker signing secret after an unrelated deployment', async (t) => {
  stripe(t, [account, page(row), account, page(row)]);
  const state = owner({
    stripeSaved: row.id,
    stripeEndpoint: row.id,
    stripeAccount: account.id,
  });
  const worker = cloud([binding]);
  worker.revision = 'owner-redeploy';
  assert.equal(
    (
      await setupStripeEndpoint(
        { ...input, action: 'stripe-status' },
        project,
        state,
        worker,
      )
    ).status,
    'awaiting-delivery',
  );
  await assert.rejects(
    setupStripeEndpoint(
      { ...input, webhookSecret: 'whsec_rotated' },
      project,
      state,
      worker,
    ),
    /changed Worker deployment/,
  );
  assert.deepEqual(worker.saved, []);
});

test('an imported sandbox ID must match the server credential before lookup or saving', async t => {
  const calls = stripe(t, [account, { ...account, business_profile: { name: 'Sample Studio' } }, page()]);
  const state = owner();
  await assert.rejects(checkStripeSandbox({...input,expectedStripeAccount:'acct_other'},project,state),/different Stripe account/);
  assert.equal(state.data.stripeAccount,undefined);
  assert.deepEqual(calls.map(row=>row.path),['/v1/account']);
  const checked = await checkStripeSandbox({...input,expectedStripeAccount:account.id},project,state);
  assert.match(checked.message,/Sample Studio/);
  assert.equal(state.data.stripeAccount,account.id);
  assert.doesNotMatch(JSON.stringify([checked,state.data]),/private@example|sk_test_/);
});
