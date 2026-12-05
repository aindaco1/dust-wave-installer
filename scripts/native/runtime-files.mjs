import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { readFile, readdir } from 'node:fs/promises';

export async function copyRuntimeFiles(root, copy) {
  const git = (args, cwd = root) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 2 * 1024 * 1024,
    });
  // The Git index is the file allowlist. Local configurations, caches and credentials are outside these roots.
  const files = git(['ls-files', '-z', '--', 'src', 'public', 'recipes'])
    .split('\0')
    .filter(Boolean);
  for (const required of [
    'src/server.mjs',
    'public/index.html',
    'recipes/portfolio/index.mjs',
    'recipes/scheduler/index.mjs',
    'recipes/pool/index.mjs',
    'recipes/store/index.mjs',
  ]) {
    if (!files.includes(required))
      throw new Error(
        'Add the required release input to Git first: ' + required,
      );
  }
  for (const file of files) {
    if (
      /(?:^|\/)(?:node_modules|\.git|\.local|dist|\.env[^/]*|\.dev\.vars[^/]*)($|\/)/.test(
        file,
      )
    )
      throw new Error('Unexpected release input: ' + file);
    await copy(join(root, file), file);
  }
  await copy(join(root, 'package.json'), 'package.json');

  const yaml = join(root, 'node_modules', 'yaml');
  const lock = JSON.parse(
    await readFile(join(root, 'package-lock.json'), 'utf8'),
  );
  const yamlPackage = JSON.parse(
    await readFile(join(yaml, 'package.json'), 'utf8'),
  );
  if (yamlPackage.version !== lock.packages['node_modules/yaml'].version)
    throw new Error('Run npm ci before bundling.');
  for (const file of ['package.json', 'LICENSE'])
    await copy(join(yaml, file), join('node_modules/yaml', file));
  const yamlDist = join(yaml, 'dist');
  for (const entry of (await readdir(yamlDist, { recursive: true })).sort()) {
    if (entry.endsWith('.js'))
      await copy(join(yamlDist, entry), join('node_modules/yaml/dist', entry));
  }

  const platform = join(root, 'shared', 'dust-wave-platform');
  const platformCommit = git([
    'rev-parse',
    ':shared/dust-wave-platform',
  ]).trim();
  if (git(['rev-parse', 'HEAD'], platform).trim() !== platformCommit)
    throw new Error(
      'Initialize the pinned Platform submodule before building.',
    );
  const packages = {
    'node-core': ['process.js', 'server-drain.js'],
    'worker-core': [
      'request-validation.js',
      'response-body.js',
      'bounded-stream.js',
    ],
  };
  for (const [name, modules] of Object.entries(packages)) {
    const source = join(platform, 'packages', name);
    const destination = 'node_modules/@dustwave/' + name;
    for (const file of [
      'package.json',
      ...modules.map((module) => 'src/' + module),
    ]) {
      git(
        ['diff', '--quiet', 'HEAD', '--', 'packages/' + name + '/' + file],
        platform,
      );
      await copy(join(source, file), destination + '/' + file);
    }
  }
  await copy(join(platform, 'LICENSE'), 'licenses/Platform-LICENSE.txt');
  if (git(['ls-files', '--', 'LICENSE']).trim())
    await copy(join(root, 'LICENSE'), 'LICENSE');
  return platformCommit;
}
