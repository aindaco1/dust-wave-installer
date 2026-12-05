import { createHash } from 'node:crypto';
import { api } from './transport.mjs';

const stripe = 'https://api.stripe.com/v1';
// Both pinned commerce Workers issue requests using this version and consume snapshot events.
const stripeVersion = '2026-02-25.clover';
const subscriptions = {
  pool: ['checkout.session.completed', 'payment_intent.payment_failed'],
  store: [
    'payment_intent.succeeded',
    'payment_intent.payment_failed',
    'payment_intent.canceled',
  ],
};
const endpointId = (id) => typeof id === 'string' && /^we_[a-z\d]+$/i.test(id);
const dashboard = (account) =>
  'https://dashboard.stripe.com/' + account + '/test';
const secretBinding = 'STRIPE_WEBHOOK_SECRET_TEST';

function sandboxKey(input, s) {
  if (!Object.hasOwn(subscriptions, s.product))
    throw new Error('Choose a commerce application.');
  if (
    typeof input.stripeKey !== 'string' ||
    !/^(?:sk|rk)_test_[a-z\d_]+$/i.test(input.stripeKey)
  )
    throw new Error(
      'Use a Stripe sandbox credential (test secret or restricted API key).',
    );
  if (
    input.publishableKey &&
    (typeof input.publishableKey !== 'string' ||
      !/^pk_test_[a-z\d_]+$/i.test(input.publishableKey))
  )
    throw new Error(
      'Choose a test publishable key from the same Stripe sandbox.',
    );
  return input.stripeKey;
}

function endpointIdentity(s) {
  const url = s.workerUrl + '/webhooks/stripe';
  const marker =
    'dust-wave-' +
    createHash('sha256')
      .update(s.owner + '/' + s.repo + '/' + url)
      .digest('hex');
  return { url, marker };
}

async function stripeAccount(key) {
  const account = await api(stripe + '/account', { key });
  if (
    !/^acct_[a-z\d]+$/i.test(account?.id || '') ||
    account.object !== 'account'
  )
    throw new Error(
      'Stripe did not identify the account for this sandbox key.',
    );
  return account;
}

function confirmAccount(account, state) {
  if (
    state.data.stripeAccount &&
    state.data.stripeAccount !== account.id &&
    (state.data.worker || state.data.stripeEndpoint)
  )
    throw new Error(
      'Choose the Stripe sandbox used by this installation (' +
        state.data.stripeAccount +
        ').',
    );
}

export async function checkStripeSandbox(input, s, state) {
  const key = sandboxKey(input, s);
  if (input.expectedStripeAccount && !/^acct_[A-Za-z0-9]+$/.test(input.expectedStripeAccount))
    throw new Error('Check the Stripe account ID in the imported sandbox credentials.');
  const account = await stripeAccount(key);
  if (input.expectedStripeAccount && account.id !== input.expectedStripeAccount)
    throw new Error('The server key belongs to a different Stripe account from the imported account ID. Choose both keys from one sandbox.');
  confirmAccount(account, state);
  const checkout =
    s.product === 'pool'
      ? { path: '/checkout/sessions', label: 'Checkout Sessions' }
      : { path: '/payment_intents', label: 'PaymentIntents' };
  // Inspect the mode only. Checkout details and customer fields stay out of the result and receipt.
  let list;
  try {
    list = await api(stripe + checkout.path + '?limit=1', { key });
  } catch (error) {
    throw new Error(
      'Stripe could not read ' +
        checkout.label +
        ' with this sandbox key. ' +
        error.message,
    );
  }
  if (
    !Array.isArray(list.data) ||
    list.data.some((item) => item.livemode !== false)
  )
    throw new Error('Stripe did not return a sandbox checkout list.');
  // Receipts from earlier installers recorded only the endpoint. Authenticate it before binding an account.
  if (state.data.stripeEndpoint && !state.data.stripeAccount) {
    const known = await api(
      stripe +
        '/webhook_endpoints/' +
        encodeURIComponent(state.data.stripeEndpoint),
      { key },
    );
    verifyEndpoint(known, endpointIdentity(s));
  }
  if (state.data.stripeAccount !== account.id) {
    state.data.stripeAccount = account.id;
    await state.save(state.data);
  }
  const chargesEnabled =
    typeof account.charges_enabled === 'boolean'
      ? account.charges_enabled
      : null;
  const cardPayments = account.capabilities?.card_payments || 'not reported';
  const displayName = [account.business_profile?.name, account.settings?.dashboard?.display_name]
    .find(value => typeof value === 'string' && value.trim())?.trim().slice(0, 120);
  return {
    stripeAccountId: account.id,
    chargesEnabled,
    cardPayments,
    status:
      chargesEnabled === false || ['inactive', 'pending'].includes(cardPayments)
        ? 'attention'
        : 'connected',
    message:
      'Connected to Stripe sandbox account ' +
      account.id + (displayName ? ' (' + displayName + ')' : '') +
      '. Read access to ' +
      checkout.label +
      ' verified. ' +
      'Charges: ' +
      (chargesEnabled === null
        ? 'not reported'
        : chargesEnabled
          ? 'enabled'
          : 'disabled') +
      '. Card payments: ' +
      cardPayments +
      '. Use this sandbox’s API keys page to confirm the publishable key.',
    links: [
      {
        label: 'Open this sandbox’s API keys',
        url: dashboard(account.id) + '/apikeys',
      },
    ],
  };
}

function verifyEndpoint(ep, identity) {
  if (
    !endpointId(ep?.id) ||
    ep.livemode !== false ||
    ep.application ||
    ep.url !== identity.url ||
    ep.metadata?.installer !== identity.marker
  )
    throw new Error(
      'This Stripe destination belongs to another installation or has moved. Review its URL and ownership in Workbench.',
    );
}

async function findEndpoint(key, identity) {
  const matches = [];
  const seen = new Set();
  let after = '';
  do {
    const page = await api(
      stripe +
        '/webhook_endpoints?limit=100' +
        (after ? '&starting_after=' + after : ''),
      { key },
    );
    if (!Array.isArray(page.data))
      throw new Error('Stripe did not return a valid webhook list.');
    matches.push(
      ...page.data.filter(
        (ep) =>
          ep.url === identity.url || ep.metadata?.installer === identity.marker,
      ),
    );
    after = page.has_more ? page.data.at(-1)?.id : '';
    if (page.has_more && (!endpointId(after) || seen.has(after)))
      throw new Error(
        'Stripe did not advance the webhook list. Retry the check.',
      );
    seen.add(after);
  } while (after);
  if (matches.length > 1)
    throw new Error(
      'Several Stripe destinations match this installation. Review them in Workbench before continuing.',
    );
  if (matches[0]) verifyEndpoint(matches[0], identity);
  return matches[0];
}

function endpointOptions(account, ep, s) {
  return [
    {
      label: 'Open this endpoint’s event deliveries',
      url: dashboard(account.id) + '/webhooks/' + ep.id,
    },
    { label: 'Open the sandbox storefront', url: s.siteUrl },
  ];
}

function report(account, ep, s, status, message) {
  return {
    status,
    endpointId: ep.id,
    stripeAccountId: account.id,
    message,
    links: endpointOptions(account, ep, s),
  };
}

export function stripeEndpointKey(input, s) {
  return sandboxKey({ stripeKey: input.stripeSetupKey || input.stripeKey }, s);
}

export async function setupStripeEndpoint(
  input,
  s,
  state,
  worker,
  key = stripeEndpointKey(input, s),
) {
  const inspect = input.action === 'stripe-status';
  if (
    !inspect &&
    (!state.data.deployed || worker.revision !== state.data.deployed)
  )
    throw new Error(
      'The Worker changed since setup. Review the changed Worker deployment before configuring its Stripe endpoint.',
    );
  const account = await stripeAccount(key);
  confirmAccount(account, state);
  const { url, marker } = endpointIdentity(s);
  const events = subscriptions[s.product];
  let ep = await findEndpoint(key, { url, marker });
  const priorId = state.data.stripeEndpoint;
  if (priorId && !ep) {
    const prior = await api(
      stripe + '/webhook_endpoints/' + encodeURIComponent(priorId),
      { key, allow: [404] },
    );
    if (prior) verifyEndpoint(prior, { url, marker });
    ep = prior;
    if (!ep && !state.data.stripeAccount)
      throw new Error(
        'The previous endpoint is missing from this Stripe account. Verify the original sandbox before creating a replacement.',
      );
  }
  if (ep && priorId && priorId !== ep.id)
    throw new Error(
      'The recorded Stripe endpoint ID differs from the matching destination. Review it in Workbench.',
    );
  if (!ep && inspect)
    return {
      status: 'not-configured',
      message:
        'This sandbox has no destination for ' +
        url +
        '. Run the webhook setup to create it.',
      links: [
        {
          label: 'Open sandbox webhooks',
          url: dashboard(account.id) + '/webhooks',
        },
      ],
    };
  let secret = input.webhookSecret || '';
  if (secret && !/^whsec_[a-z\d]+$/i.test(secret))
    throw new Error('Copy the endpoint signing secret from this sandbox.');
  if (!ep) {
    const form = new URLSearchParams({
      url,
      api_version: stripeVersion,
      'metadata[installer]': marker,
    });
    for (const event of events) form.append('enabled_events[]', event);
    ep = await api(stripe + '/webhook_endpoints', {
      method: 'POST',
      key,
      form,
      headers: {
        'Idempotency-Key': marker + '-clover-' + (priorId || 'first'),
      },
    });
    verifyEndpoint(ep, { url, marker });
    secret = ep.secret || '';
  }
  const baseUrl = stripe + '/webhook_endpoints/' + ep.id;
  const incompatible = ep.api_version && ep.api_version !== stripeVersion;
  if (incompatible)
    return report(
      account,
      ep,
      s,
      'version-review',
      'This destination uses Stripe API ' +
        ep.api_version +
        '. Review the Worker’s expected snapshot version ' +
        stripeVersion +
        ' in Workbench.',
    );
  if (!Array.isArray(ep.enabled_events))
    throw new Error('Stripe did not report the endpoint’s subscriptions.');
  const missing = events.filter(
    (event) =>
      !ep.enabled_events.includes('*') && !ep.enabled_events.includes(event),
  );
  if (missing.length || ep.status !== 'enabled') {
    if (inspect)
      return report(
        account,
        ep,
        s,
        'repair-needed',
        'The endpoint is ' +
          ep.status +
          (missing.length ? ' and needs ' + missing.join(', ') : '') +
          '. Run webhook setup to repair it.',
      );
    const form = new URLSearchParams({ disabled: 'false' });
    if (missing.length)
      for (const event of [...ep.enabled_events, ...missing])
        form.append('enabled_events[]', event);
    ep = await api(baseUrl, { method: 'POST', key, form });
    verifyEndpoint(ep, { url, marker });
    if (
      ep.status !== 'enabled' ||
      !events.every(
        (e) =>
          ep.enabled_events?.includes('*') || ep.enabled_events?.includes(e),
      )
    )
      throw new Error(
        'Stripe has not confirmed the enabled destination and required subscriptions. Check again.',
      );
  }
  const saved =
    state.data.stripeSaved === ep.id &&
    worker.bindings.some(
      (b) => b.type === 'secret_text' && b.name === secretBinding,
    );
  if (
    !inspect &&
    (state.data.stripeEndpoint !== ep.id ||
      state.data.stripeAccount !== account.id)
  ) {
    state.data.stripeEndpoint = ep.id;
    state.data.stripeAccount = account.id;
    await state.save(state.data);
  }
  if ((!saved && !secret) || (inspect && !saved))
    return report(
      account,
      ep,
      s,
      'signing-secret-needed',
      'Open this endpoint in Stripe, reveal its signing secret, then enter it in webhook setup to connect the Worker.',
    );
  if (!inspect && secret) {
    state.data.deployed = await worker.saveSecret(secretBinding, secret);
    state.data.stripeSaved = ep.id;
    await state.save(state.data);
  }
  const test = s.product === 'pool' ? 'a sample pledge' : 'a sample purchase';
  return report(
    account,
    ep,
    s,
    'awaiting-delivery',
    (inspect
      ? 'Stripe’s endpoint is enabled and the Worker has a signing secret.'
      : secret
        ? 'Sandbox endpoint enabled and signing secret installed.'
        : 'Sandbox endpoint already configured.') +
      ' Complete ' +
      test +
      ' with a Stripe test card, then open Event deliveries on this endpoint. Confirm Delivered and an HTTP 2xx response.' +
      (ep.api_version
        ? ''
        : ' This older endpoint uses the account’s default API version; check its payload version in Workbench.'),
  );
}
