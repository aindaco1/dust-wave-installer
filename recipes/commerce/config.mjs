const shellExcludes = [
  'README.md', 'LICENSE', 'scripts', 'worker', 'starter-assets', 'node_modules', 'vendor',
  'package.json', 'package-lock.json', 'wrangler.json', '_campaign_drafts', 'shared',
];

export function siteConfig(recipe, settings, defaults) {
  const { name, siteUrl, workerUrl, timezone } = settings;
  const logo = '/assets/images/defaults/mark.svg';
  const platform = {
    name, version: recipe.version, release_label: recipe.version, company_name: name,
    support_email: '', site_url: siteUrl, worker_url: workerUrl,
    default_creator_name: name, timezone, logo_path: logo, footer_logo_path: logo,
    favicon_path: logo, default_social_image_path: logo,
  };
  return {
    title: name, author: name, description: 'Sample content — replace before launch.',
    url: siteUrl, markdown: 'kramdown', permalink: 'pretty', exclude: shellExcludes,
    ...defaults, platform, seo: { default_social_image_alt: name, same_as: [] },
    admin: { production_site_url: siteUrl, production_worker_url: workerUrl, turnstile_site_key: settings.turnstileSiteKey || '',
      users: [] },
    admin_production_site_url: siteUrl, admin_production_worker_url: workerUrl,
    checkout: { stripe_publishable_key: settings.stripePublishableKey || '', hold_seconds: 600 },
    launch_reminders: { enabled: false, turnstile_site_key: settings.turnstileSiteKey || '' }, show_test_campaigns: true,
    pricing: { sales_tax_rate: 0, flat_shipping_rate: 0, default_tip_percent: 0, max_tip_percent: 0 },
    tax: { provider: 'flat', origin_country: 'US' }, email: { outbox_enabled: true },
    add_ons: { enabled: false, products: [] }, marketing: { default_utm_source: 'catalog' },
  };
}

// Keep common setting paths on separate YAML lines so each product's editor can update them.
export function yaml(object, indent = '') {
  return Object.entries(object).map(([key, value]) => {
    if (value && value.constructor === Object && Object.keys(value).length) {
      return indent + key + ':\n' + yaml(value, indent + '  ');
    }
    return indent + key + ': ' + JSON.stringify(value) + '\n';
  }).join('');
}

export function workerConfig(recipe, settings) {
  const pool = recipe.id === 'pool';
  const bindings = pool
    ? { CHECKOUT_INTENTS: 'CheckoutIntentNonceCoordinator', TIER_INVENTORY_COORDINATOR: 'TierInventoryCoordinator', SETTLEMENT_COORDINATOR: 'SettlementCoordinator' }
    : { STORE_INVENTORY_COORDINATOR: 'StoreInventoryCoordinator' };
  const config = {
    name: settings.workerName, main: 'entry.mjs', keep_vars: true, workers_dev: new URL(settings.workerUrl).hostname.endsWith('.workers.dev'), preview_urls: false,
    compatibility_date: pool ? '2026-05-03' : '2026-07-09', compatibility_flags: ['nodejs_compat'],
    kv_namespaces: (pool ? ['PLEDGES','VOTES','RATELIMIT'] : ['STORE_STATE','RATELIMIT']).map(binding => ({ binding })),
    durable_objects: { bindings: Object.entries(bindings).map(([name, class_name]) => ({ name, class_name })) },
    migrations: [{ tag: 'starter-v1', new_sqlite_classes: Object.values(bindings) }],
    triggers: { crons: ['* * * * *'] },
    vars: {
      APP_MODE: 'test', SITE_BASE: settings.siteUrl, WORKER_BASE: settings.workerUrl,
      CANONICAL_SITE_BASE: settings.siteUrl, CANONICAL_WORKER_BASE: settings.workerUrl, CORS_ALLOWED_ORIGIN: settings.siteUrl,
      GITHUB_OWNER: settings.owner, GITHUB_REPO: settings.repo, GITHUB_REF: 'main',
      PLATFORM_NAME: settings.name, PLATFORM_COMPANY_NAME: settings.name, PLATFORM_AUTHOR: settings.name,
      PLATFORM_DEFAULT_CREATOR_NAME: settings.name, PLATFORM_TIMEZONE: settings.timezone,
      SITE_TITLE: settings.name,
      EMAIL_LOGO_PATH: '/assets/images/defaults/mark.svg', TAX_PROVIDER: 'flat',
      SALES_TAX_RATE: '0', FLAT_SHIPPING_RATE: '0', SHIPPING_FALLBACK_FLAT_RATE: '0',
      FREE_SHIPPING_DEFAULT: 'true', USPS_ENABLED: 'false', SOFTWARE_LICENSING_ENABLED: 'false',
      PODCAST_BENEFITS_ENABLED: 'false', DEFAULT_PLATFORM_TIP_PERCENT: '0', MAX_PLATFORM_TIP_PERCENT: '0',
      PAYMENT_RECONCILIATION_ENABLED: 'true', EMAIL_OUTBOX_ENABLED: 'true',
    },
  };
  if (!config.workers_dev) config.routes = [{pattern:new URL(settings.workerUrl).hostname, custom_domain:true}];
  if (settings.turnstileSiteKey) config.vars.TURNSTILE_SITE_KEY = settings.turnstileSiteKey;
  if (settings.stripePublishableKey) config.vars.STRIPE_PUBLISHABLE_KEY = settings.stripePublishableKey;
  if (!pool) config.r2_buckets = [{ binding: 'STORE_DOWNLOADS', bucket_name: settings.workerName + '-files' }];
  return config;
}
