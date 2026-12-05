const limit = 16 * 1024;
const formats = {
  stripeKey: /^(?:rk|sk)_test_[A-Za-z0-9_]+$/,
  publishableKey: /^pk_test_[A-Za-z0-9_]+$/,
  expectedStripeAccount: /^acct_[A-Za-z0-9]+$/,
};
const names = new Map([
  ...[
    'STRIPE_SECRET_KEY',
    'STRIPE_SECRET_KEY_TEST',
    'STRIPE_TEST_SECRET_KEY',
    'STRIPE_RESTRICTED_KEY',
    'STRIPE_RESTRICTED_KEY_TEST',
    'STRIPEKEY',
    'SECRET_KEY',
    'RESTRICTED_KEY',
  ].map((name) => [name, 'stripeKey']),
  ...[
    'STRIPE_PUBLISHABLE_KEY',
    'STRIPE_PUBLISHABLE_KEY_TEST',
    'STRIPE_TEST_PUBLISHABLE_KEY',
    'PUBLISHABLE_KEY',
    'PUBLISHABLEKEY',
  ].map((name) => [name, 'publishableKey']),
  ...['STRIPE_ACCOUNT_ID', 'ACCOUNT_ID', 'STRIPE_USER_ID'].map((name) => [
    name,
    'expectedStripeAccount',
  ]),
]);

export function parseStripeCredentials(text) {
  if (typeof text !== 'string' || text.length > limit)
    throw Error('Choose a snippet or file smaller than 16 KB.');
  if (/\b(?:sk|rk|pk)_live_/i.test(text))
    throw Error(
      'This includes a live Stripe key. Select credentials from a sandbox.',
    );
  const keys = {};
  function accept(name, value) {
    if (typeof value !== 'string' || !formats[name].test(value))
      throw Error(
        'A Stripe credential has an unexpected type. Check its label and test prefix.',
      );
    if (keys[name] && keys[name] !== value)
      throw Error(
        'This includes multiple sandboxes or keys of the same type. Import one pair at a time.',
      );
    keys[name] = value;
  }
  const source = text.trim();
  if (source.startsWith('{')) {
    let obj;
    try {
      obj = JSON.parse(source);
    } catch {
      throw Error(
        'Choose a valid JSON object or paste your two test keys on separate lines.',
      );
    }
    for (const [key, value] of Object.entries(obj || {})) {
      const name = names.get(key.toUpperCase());
      if (name) accept(name, value);
    }
  } else {
    for (const line of source.split(/\r?\n/)) {
      const raw = line.trim();
      if (!raw || raw.startsWith('#')) continue;
      const assignment = /^(?:export\s+)?([A-Za-z_][\w]*)\s*=\s*(.*)$/.exec(
        raw,
      );
      if (assignment) {
        const name = names.get(assignment[1].toUpperCase());
        if (name) {
          const value = assignment[2]
            .split(/\s+#/)[0]
            .trim()
            .replace(/^(["'])(.*)\1$/, '$2');
          accept(name, value);
        }
        continue;
      }
      for (const value of raw.split(/[\s,]+/)) {
        for (const [name, format] of Object.entries(formats))
          if (format.test(value)) accept(name, value);
      }
    }
  }
  if (!keys.stripeKey || !keys.publishableKey)
    throw Error(
      'Include a test publishable key and one test restricted or secret key. You can also enter each key in its own field.',
    );
  return keys;
}

export function stripeCredentialImport(panels, el) {
  const status = el('p', {
    class: 'hint',
    role: 'status',
    'aria-live': 'polite',
  });
  const file = el('input', {
    type: 'file',
    'aria-label': 'Choose Stripe sandbox key file',
    accept: '.env,.txt,.json,text/plain,application/json',
  });
  const paste = el('input', {
    type: 'password',
    autocomplete: 'new-password',
    'aria-label': 'Paste both Stripe sandbox keys',
    placeholder: 'Paste both test keys here',
  });
  let expectedAccount = '';
  function apply(source) {
    const parsed = parseStripeCredentials(source);
    for (const name of ['stripeKey', 'publishableKey']) {
      const field = panels.querySelector(
        '[data-provider="stripe-sandbox"] input[name="' + name + '"]',
      );
      field.value = parsed[name];
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    expectedAccount = parsed.expectedStripeAccount || '';
    status.textContent =
      'Both keys are filled in. Check the Stripe sandbox' +
      (expectedAccount
        ? ' to confirm account ' + expectedAccount
        : ' to see which account owns the server key') +
      '.';
  }
  paste.addEventListener('paste', (event) => {
    event.preventDefault();
    try {
      apply(event.clipboardData?.getData('text/plain') || '');
    } catch (error) {
      status.textContent = error.message;
    }
    paste.value = '';
  });
  // Discard typed text. Each standard key field also supports ordinary typing and password-manager fill.
  paste.addEventListener('input', () => {
    paste.value = '';
  });
  file.addEventListener('change', async () => {
    const selected = file.files?.[0];
    file.value = '';
    if (!selected) return;
    try {
      if (selected.size > limit)
        throw Error('Choose a snippet or file smaller than 16 KB.');
      apply(await selected.text());
    } catch (error) {
      status.textContent = error.message;
    }
  });
  panels.addEventListener('input', (event) => {
    if (['stripeKey', 'publishableKey'].includes(event.target.name)) {
      expectedAccount = '';
      status.textContent = '';
    }
  });
  return {
    element: el(
      'details',
      { class: 'help' },
      el('summary', {}, 'Import both sandbox keys together'),
      el(
        'p',
        {},
        'Paste both keys on separate lines, or choose a small JSON, text, or .env file on this device. The installer reads it locally and fills the two fields below.',
      ),
      el('label', {}, 'Paste both test keys', paste),
      el('label', {}, 'Choose a sandbox key file', file),
      status,
    ),
    confirm(values) {
      if (expectedAccount) values.expectedStripeAccount = expectedAccount;
    },
  };
}
