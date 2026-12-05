import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { copyFiles, writeFile } from '../files.mjs';
import { starterCatalogs } from './seed.mjs';

const upstream = [
  '.gitignore', '.gitmodules', '.github/workflows/pages.yml', '_layouts/default.html',
  'Gemfile', 'Gemfile.lock', 'package.json', 'package-lock.json', 'platform.json',
  'admin/admin.css', 'admin/admin.mjs', 'admin/index.html', 'admin/session.mjs',
  'assets/css/site.css', 'assets/js/site.js',
  'lib/content.mjs', 'lib/views.mjs', 'lib/video-response.mjs',
  'scripts/build.mjs', 'scripts/check-pin.mjs', 'scripts/dev.mjs', 'scripts/local-store.mjs',
  'worker/auth.mjs', 'worker/github-store.mjs', 'worker/api.mjs', 'worker/index.mjs',
  'worker/migrations/0001_editor_sessions.sql',
];
const localTemplate = (leaf) => readFile(new URL('./templates/' + leaf, import.meta.url));
const json = (value) => JSON.stringify(value, null, 2) + '\n';

function configuration(settings) {
  const { published, draft } = starterCatalogs(settings);
  const database = { binding: 'DB', database_name: settings.workerName + '-sessions', migrations_dir: 'migrations' };
  if (settings.databaseId) database.database_id = settings.databaseId;
  const workerHost = new URL(settings.workerUrl).hostname;
  const workersDev = workerHost.endsWith('.workers.dev');
  const config = { name: settings.workerName, main: 'index.mjs', compatibility_date: '2026-11-17',
    workers_dev: workersDev, preview_urls: false,
    ...(!workersDev && { routes: [{ pattern: workerHost, custom_domain: true }] }),
    vars: { GITHUB_BRANCH: 'main',
      ADMIN_ORIGIN: settings.siteUrl, GITHUB_OWNER: settings.owner, GITHUB_REPO: settings.repo },
    d1_databases: [database],
  };
  return {
    'content/catalog.json': published, '_editor/catalog.json': json(draft),
    'admin/config.json': json({ apiBase: settings.workerUrl }),
    'worker/wrangler.jsonc': json(config),
  };
}

async function materialize({ sourceDir, targetDir, settings }) {
  await copyFiles(sourceDir, targetDir, upstream);
  await promisify(execFile)('git', ['apply', '--no-index', fileURLToPath(new URL('./neutral.patch', import.meta.url))], { cwd: targetDir });
  const pkg = JSON.parse(await readFile(join(sourceDir, 'package.json'), 'utf8'));
  const lock = JSON.parse(await readFile(join(sourceDir, 'package-lock.json'), 'utf8'));
  pkg.name = lock.name = lock.packages[''].name = 'portfolio';
  pkg.scripts = { dev: 'node scripts/dev.mjs', build: 'node scripts/build.mjs',
    'build:production': 'node scripts/build.mjs --production', 'check:pin': 'node scripts/check-pin.mjs',
    test: 'node --test tests/*.test.mjs', check: 'npm test && npm run build:production' };
  const outputs = {
    ...configuration(settings), 'package.json': json(pkg), 'package-lock.json': json(lock),
    '_config.yml': 'title: Portfolio\nlang: en-US\nmarkdown: kramdown\nplugins: []\n',
    'assets/favicon.svg': await localTemplate('favicon.svg'),
    'README.md': await localTemplate('README.md'),
    'tests/content.test.mjs': await localTemplate('content-test.txt'),
  };
  for (const path of ['sample-tiles.png', 'sample-detail.png']) outputs['assets/media/' + path] = await localTemplate(path);
  for (const [path, data] of Object.entries(outputs)) await writeFile(targetDir, path, data);
}

export default {
  id: 'portfolio', name: 'Portfolio', version: '0.1.0',
  source: { url: 'https://github.com/aindaco1/rhiannon-portfolio.git', commit: 'e8b91becaaaf3dc4e5ddafb8e15a556f314a3fe3' },
  sparse: upstream.map((path) => '/' + path),
  gitlinks: { 'shared/dust-wave-platform': { url: 'https://github.com/aindaco1/dust-wave-platform.git', commit: '0fa34d34b0a61f0a74a2d495cc4a5c2e62d99d68' } },
  content(path) {
    return path === 'content/catalog.json' || path === '_editor/catalog.json' ||
      /^assets\/media\/[a-z0-9][a-z0-9-]*\.(?:jpe?g|png|webp)$/.test(path) ||
      /^assets\/(?:videos\/[a-f0-9]{64}\.mp4|documents\/[a-f0-9]{64}\.pdf)$/.test(path);
  },
  configuration, materialize,
};
