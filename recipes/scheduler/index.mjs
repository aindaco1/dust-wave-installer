import { readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { copyFiles, writeFile } from '../files.mjs';

const under = (prefix, names) => names.split(' ').map(name => prefix + name);
const upstream = [
  '.gitignore', '.gitmodules', 'LICENSE', 'Gemfile', 'Gemfile.lock', '_config.yml', '404.html',
  'index.html', 'robots.txt', 'sitemap.xml', '_data/services.yml', '_layouts/app.html',
  '_includes/wordmark.html', '_includes/scheduler-mark.svg', '_includes/a11y.html',
  '_plugins/scheduler_routes.rb', 'package.json', 'package-lock.json', 'tsconfig.json',
  'assets/scheduler.scss', 'assets/chevron-down.svg', 'assets/icon.svg',
  'assets/fonts/LICENSE-Inter.txt', 'assets/fonts/inter-latin-variable.woff2',
  ...under('pages/', 'alonso.html alonso-es.html admin.html admin-es.html manage.html manage-es.html privacy.html privacy-es.html'),
  ...under('scripts/', 'build.mjs build-social-assets.mjs clean.mjs project-config.mjs setup.mjs platform-pin.test.mjs'),
  ...under('web/', 'admin.ts booking-week.ts booking.ts common.ts lazy-slots.ts manage.ts privacy.ts settings-merge.ts slots.ts tsconfig.json'),
  ...under('worker/src/', 'availability.ts booking-location.ts branding.ts email.ts env.ts fresh-cache.ts gap-policy.ts holidays.ts index.ts language.ts logo-policy.ts logo.ts meeting-links.ts model.ts provider-fetch.ts public-page.ts scheduler.ts security.ts text.ts'),
  ...under('worker/src/providers/', 'google.ts ical.ts icloud.ts zoom.ts'),
  ...under('worker/test/', 'fresh-cache.test.ts holidays.test.ts settings-merge.test.ts'),
];
const json = value => JSON.stringify(value, null, 2) + '\n';
const template = leaf => readFile(new URL('./templates/' + leaf, import.meta.url));
const modelFile = 'worker/src/model.ts';

function configuration(settings, jekyll) {
  const host = new URL(settings.siteUrl).hostname;
  const workersDev = host.endsWith('.workers.dev');
  const bindings = { PUBLIC_ORIGIN: settings.siteUrl, OWNER_SLUG: 'book', OWNER_NAME: settings.name,
    OWNER_TIMEZONE: settings.timezone || 'UTC', BRAND_NAME: settings.name, TURNSTILE_SITE_KEY: settings.turnstileSiteKey || '' };
  const config = {
    name: settings.workerName, main: 'worker/src/index.ts', compatibility_date: '2026-09-09',
    compatibility_flags: ['nodejs_compat'], workers_dev: workersDev, preview_urls: false,
    ...(!workersDev && { routes: [{ pattern: host, custom_domain: true }] }),
    assets: { directory: './_site', binding: 'ASSETS', run_worker_first: true },
    durable_objects: { bindings: [{ name: 'SCHEDULER', class_name: 'Scheduler' }] },
    migrations: [{ tag: 'v1', new_sqlite_classes: ['Scheduler'] }], vars: bindings,
    secrets: { required: ['SESSION_SECRET', 'ENCRYPTION_KEY', 'ADMIN_EMAIL','RESEND_API_KEY', 'EMAIL_FROM','TURNSTILE_SECRET_KEY'] },
  };
  return {
    'wrangler.jsonc': json(config),
    '_config.yml': jekyll.replace(/^timezone: .*$/m, 'timezone: ' + JSON.stringify(bindings.OWNER_TIMEZONE)),
  };
}

async function materialize({ sourceDir, targetDir, settings }) {
  await copyFiles(sourceDir, targetDir, upstream);
  for (const suffix of ['', '-es']) {
    await rename(join(targetDir, 'pages/alonso' + suffix + '.html'), join(targetDir, 'pages/book' + suffix + '.html'));
  }
  const original = await readFile(join(sourceDir, modelFile), 'utf8');
  const start = original.indexOf('    types: [', original.indexOf('export function defaultSettings('));
  const end = original.indexOf('    locations: [],', start);
  if (start === -1 || end === -1) throw new Error('Review Scheduler default settings before packaging this release.');
  const sample = [
    { id: 'conversation', mode: 'meet', duration: 20, gap: null, enabled: true, locationIds: [],
      name: { en: 'Sample 20-minute introduction', es: 'Presentación de muestra de 20 minutos' },
      description: { en: 'Sample content — replace before launch.', es: 'Contenido de muestra. Reemplázalo antes de activar las reservas.' } },
  ];
  await writeFile(targetDir, modelFile, (original.slice(0, start) + '    types: ' + JSON.stringify(sample, null, 4) +
    ',\n' + original.slice(end)).replace('    requireIcloud: true,', '    requireIcloud: false,').replace('timezone = "America/Denver"', 'timezone = "UTC"'));
  const pkg = JSON.parse(await readFile(join(sourceDir, 'package.json'), 'utf8'));
  pkg.scripts = {
    dev: 'npm run build && wrangler dev', build: 'node scripts/build.mjs',
    types: 'wrangler types', typecheck: 'tsc --noEmit && tsc --noEmit -p web/tsconfig.json',
    test: 'vitest run', 'check:pin': 'node --test scripts/platform-pin.test.mjs',
    check: 'npm run check:pin && npm run types && npm run typecheck && npm test && npm run build',
    deploy: 'npm run check && wrangler deploy', setup: 'node scripts/setup.mjs', clean: 'node scripts/clean.mjs',
  };
  const configured = configuration(settings, await readFile(join(targetDir, '_config.yml'), 'utf8'));
  const ignore = await readFile(join(targetDir, '.gitignore'), 'utf8');
  // This source test's UTC instants describe a Mountain-time midnight boundary.
  const holidayTest = await readFile(join(sourceDir, 'worker/test/holidays.test.ts'), 'utf8');
  const build = await readFile(join(sourceDir, 'scripts/build.mjs'), 'utf8');
  // Ruby can load the Bundler executable on Windows as well as Unix.
  const bundleCommand = 'execFileSync("bundle", ["exec", "jekyll", "build"]';
  if (!build.includes(bundleCommand)) throw new Error('Review the Scheduler Jekyll build before packaging this release.');
  for (const [path, data] of Object.entries({
    ...configured, 'package.json': json(pkg),
    '.gitignore': ignore + '\nworker-configuration.d.ts\n',
    'worker/test/starter.test.ts': await template('starter-test.txt'),
    'scripts/build.mjs': build.replace(bundleCommand, 'execFileSync("ruby", ["-S", "bundle", "exec", "jekyll", "build"]'),
    'worker/test/holidays.test.ts': holidayTest.replace('const settings = defaultSettings();', 'const settings = defaultSettings("Test schedule", "America/Denver");'),
    'vitest.config.ts': "import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['worker/test/**/*.test.ts'] } });\n",
    'README.md': await template('README.md'),
  })) await writeFile(targetDir, path, data);
}

const previous = {
  id: 'scheduler', name: 'Scheduler', version: '1.0.9',
  source: { url: 'https://github.com/aindaco1/scheduler.git', commit: '77366ab3dc91f0ea99d48e308d74b714aeba684d' },
  sparse: upstream.map(file => '/' + file),
  gitlinks: {
    'shared/dust-wave-platform': { url: 'https://github.com/aindaco1/dust-wave-platform.git', commit: '816da7b52ed346025f5bbe3a7a420e9ad7c4a815' },
    'shared/dust-wave-jekyll-template': { url: 'https://github.com/aindaco1/dust-wave-jekyll-template.git', commit: '351281a5aec60fa85653a3d23391e66fb860aae6' },
  },
  content: () => false, // Meetings, hours, branding and bookings live in the owner's Durable Object.
  configuration, materialize,
};

export default {
  ...previous,
  version: '1.0.10',
  source: { ...previous.source, commit: '9766212ba07cdf62e7188126fb61b08aa3ee5749' },
  previousReleases: [{ ...previous, nativePackSha256: 'df1b98a6a8f06528a7acf0e5773bf84d9bef9b20133c2e7bdb22fa4205d96de4' }],
};
