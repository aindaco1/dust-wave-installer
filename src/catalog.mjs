import { createHash } from 'node:crypto';

export const installerReleaseRepo = 'aindaco1/dust-wave-installer-releases';

export function installationId(s) {
  return createHash('sha256')
    .update(s.owner.toLowerCase() + '/' + s.repo.toLowerCase())
    .digest('hex');
}

export const descriptions = {
  portfolio:
    'Publish projects, galleries and writing on your own artist website.',
  scheduler: 'Let guests book time on your calendar.',
  store: 'Sell products, downloads and tickets through your own storefront.',
  pool: 'Run all-or-nothing crowdfunding campaigns for creative work.',
};
export async function recipeFor(product) {
  if (!Object.hasOwn(descriptions, product))
    throw new Error('Choose a listed application.');
  return (await import('../recipes/' + product + '/index.mjs')).default;
}
export function bundledRecipes() {
  return Promise.all(Object.keys(descriptions).map(recipeFor));
}

export function destination(input) {
  const owner = String(input.owner || ''),
    repo = String(input.repo || '');
  if (
    !/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(owner) ||
    !/^[a-z\d][a-z\d._-]{0,98}$/i.test(repo) ||
    /\.git$/i.test(repo)
  )
    throw new Error('Choose a valid GitHub owner and repository name.');
  return { owner, repo };
}
function origin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Enter a complete HTTPS site address.');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    url.hostname.length > 253 ||
    !/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/i.test(url.hostname)
  )
    throw new Error('Use an HTTPS domain with no path, port or credentials.');
  return url.origin;
}
export function hostingSettings(input) {
  const { owner, repo } = destination(input);
  const product = input.product;
  if (!Object.hasOwn(descriptions, product))
    throw new Error('Choose a listed application.');
  const workerName = String(input.workerName || '');
  if (!/^[a-z][a-z\d-]{0,40}[a-z\d]$/.test(workerName))
    throw new Error(
      'Use a Worker name of 2–42 lowercase letters, numbers or hyphens.',
    );
  const siteUrl = origin(input.siteUrl),
    workerUrl = origin(input.workerUrl);
  if (product !== 'scheduler') {
    const host = new URL(siteUrl).hostname;
    const githubHost = owner.toLowerCase() + '.github.io';
    if (
      host.endsWith('.github.io') &&
      (host !== githubHost || repo.toLowerCase() !== githubHost)
    )
      throw new Error(
        'For a GitHub Pages root site, name the repository ' +
          githubHost +
          ' or choose your own custom domain.',
      );
    if (host.endsWith('.pages.dev'))
      throw new Error(
        'Use your GitHub Pages hostname or a custom domain that you own.',
      );
  }
  if (product === 'scheduler' && siteUrl !== workerUrl)
    throw new Error('Scheduler serves its site and API at the same address.');
  if (product !== 'scheduler' && siteUrl === workerUrl)
    throw new Error('Use a separate API hostname for this product’s Worker.');
  return { owner, repo, product, workerName, siteUrl, workerUrl };
}
export function settingsFor(input) {
  const { product, owner, repo, siteUrl, workerUrl, workerName } =
    hostingSettings(input);
  const name = String(input.name || '').trim();
  if (!name || name.length > 80 || /[\p{C}<>]/u.test(name))
    throw new Error('Enter a plain-text display name up to 80 characters.');
  const adminEmail = String(input.adminEmail || '').trim();
  if (
    !/^[a-z\d._%+-]+@[a-z\d.-]+\.[a-z]{2,}$/i.test(adminEmail) ||
    adminEmail.length > 254
  )
    throw new Error('Enter an email address for the owner.');
  const timezone = String(input.timezone || 'UTC');
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    throw new Error('Choose a valid time zone.');
  }
  const publicBindings = {};
  for (const [key, pattern] of Object.entries({
    databaseId: /^[a-f0-9-]{36}$/i,
    turnstileSiteKey: /^[\w-]{8,128}$/,
    stripePublishableKey: /^pk_test_[a-z0-9_]{5,255}$/i,
  })) {
    if (input[key] !== undefined) {
      if (typeof input[key] !== 'string' || !pattern.test(input[key]))
        throw new Error('Invalid public binding: ' + key);
      publicBindings[key] = input[key];
    }
  }
  return {
    product,
    name,
    owner,
    repo,
    adminEmail,
    siteUrl,
    workerUrl,
    workerName,
    timezone,
    ...publicBindings,
  };
}
export function plan(input) {
  const s = settingsFor(input);
  const github = 'https://github.com/' + s.owner + '/' + s.repo;
  const steps = [
    {
      label: 'Create local project',
      detail:
        'Create a fresh repository with labeled sample content and your settings.',
    },
    {
      label: 'Publish to GitHub',
      detail:
        'Create a repository in ' + s.owner + ' after you choose Publish.',
      url: github,
    },
    {
      label: 'Configure hosting',
      detail:
        'Connect your Cloudflare account and deploy ' + s.workerName + '.',
      url: 'https://dash.cloudflare.com/',
    },
    {
      label: 'Verify email',
      detail: 'Choose a sending domain for sign-in links or notifications.',
      url: 'https://resend.com/domains',
    },
  ];
  if (s.product !== 'scheduler')
    steps.push({
      label: 'Set up Pages',
      detail:
        'Use the repository’s Pages workflow and verify your site address.',
      url: github + '/settings/pages',
    });
  if (['pool', 'store'].includes(s.product))
    steps.push({
      label: 'Connect test payments',
      detail: 'Use a Stripe sandbox to try checkout.',
      url: 'https://dashboard.stripe.com/test/apikeys',
    });
  if (s.product === 'scheduler')
    steps.push({
      label: 'Connect Google Calendar',
      detail:
        'Register this redirect address: ' +
        s.siteUrl +
        '/api/admin/callback/google',
      url: 'https://console.cloud.google.com/auth/clients',
    });
  return { steps };
}
