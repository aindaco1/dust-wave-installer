import assert from 'node:assert/strict';
import test from 'node:test';
import { parseStripeCredentials } from '../public/stripe-credentials.js';

const stripeKey = 'rk_test_Fixture01';
const publishableKey = 'pk_test_Fixture02';
const expectedStripeAccount = 'acct_Studio';
const expected = { stripeKey, publishableKey, expectedStripeAccount };

test('imports only the selected Stripe keys and optional account from dotenv or JSON', () => {
  assert.deepEqual(
    parseStripeCredentials(
      [
        '# local sandbox',
        'export STRIPE_SECRET_KEY_TEST="' + stripeKey + '"',
        "STRIPE_PUBLISHABLE_KEY='" + publishableKey + "' # browser",
        'STRIPE_ACCOUNT_ID=' + expectedStripeAccount,
        'EMAIL_TOKEN=unrelated',
      ].join('\n'),
    ),
    expected,
  );
  assert.deepEqual(
    parseStripeCredentials(
      JSON.stringify({
        restricted_key: stripeKey,
        publishable_key: publishableKey,
        account_id: expectedStripeAccount,
        ignored: 'unrelated',
      }),
    ),
    expected,
  );
});
test('accepts a two-key paste in either order', () => {
  assert.deepEqual(
    parseStripeCredentials(
      'Publishable key\n' + publishableKey + '\nRestricted key\n' + stripeKey,
    ),
    { stripeKey, publishableKey },
  );
  assert.deepEqual(parseStripeCredentials(stripeKey + ' ' + publishableKey), {
    stripeKey,
    publishableKey,
  });
});
test('rejects mixed-mode, mislabeled, incomplete, ambiguous and oversized imports without echoing the source', () => {
  for (const bad of [
    stripeKey + ' ' + publishableKey + ' sk_live_private',
    stripeKey + ' ' + publishableKey + ' pk_test_Another',
    'STRIPE_PUBLISHABLE_KEY=' + stripeKey + '\nSTRIPE_SECRET_KEY=' + stripeKey,
    '{invalid',
    stripeKey,
    'x'.repeat(16 * 1024 + 1),
    JSON.stringify({
      secret_key: { bad: true },
      publishable_key: publishableKey,
    }),
    'STRIPE_ACCOUNT_ID=sk_test_private\n' + stripeKey + ' ' + publishableKey,
  ]) {
    assert.throws(
      () => parseStripeCredentials(bad),
      (error) =>
        error instanceof Error &&
        !/(?:sk|rk|pk)_(?:live|test)_/.test(error.message),
    );
  }
});
