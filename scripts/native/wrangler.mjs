import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

// Pinned Wrangler eagerly loads these JS packages even for its two authentication commands.
// Keep the npm package layout and original bytes. Nothing runs a simulator or bundler.
const support = [
  'cloudflare',
  'undici',
  'ws',
  'node-fetch',
  'whatwg-url',
  'webidl-conversions',
  'tr46',
  'formdata-node',
  'web-streams-polyfill',
  'agentkeepalive',
  'humanize-ms',
  'ms',
  'abort-controller',
  'event-target-shim',
  'form-data-encoder',
];
const limited = {
  wrangler: ['wrangler-dist/cli.js'],
  miniflare: ['dist/src/index.js'],
  esbuild: ['lib/main.js'],
  workerd: ['lib/main.js'],
};
const platforms = {
  'darwin-arm64': 'darwin-arm64',
  'darwin-x64': 'darwin-64',
  'linux-x64': 'linux-64',
  'win32-x64': 'windows-64',
};
const legal = /^(?:licen[cs]e|copying|notice)(?:\.[^/]*)?$/i;

export async function copyWrangler(root, runtime, copy) {
  const platform = platforms[process.platform + '-' + process.arch];
  if (!platform) throw new Error('Unsupported Wrangler host.');
  const engine = '@cloudflare/workerd-' + platform;
  const engineFile =
    'bin/workerd' + (process.platform === 'win32' ? '.exe' : '');
  const packages = {
    ...Object.fromEntries(support.map((name) => [name, null])),
    ...limited,
    [engine]: [engineFile],
  };
  const lock = JSON.parse(
    await readFile(join(root, 'package-lock.json'), 'utf8'),
  );
  const versions = {};
  for (const [name, selection] of Object.entries(packages)) {
    const rel = 'node_modules/' + name,
      source = join(root, rel),
      dest = join(runtime, rel);
    const manifest = JSON.parse(
      await readFile(join(source, 'package.json'), 'utf8'),
    );
    if (manifest.version !== lock.packages[rel]?.version)
      throw new Error('Run npm ci before bundling ' + name + '.');
    if (name === 'wrangler' && manifest.version !== '4.171.0')
      throw new Error(
        'Review Wrangler authentication package inputs for the new version.',
      );
    versions[name] = manifest.version;
    const files = new Set(['package.json', ...(selection || [])]);
    for (const file of await readdir(source, { recursive: !selection })) {
      const path = file.replaceAll('\\', '/');
      if (
        legal.test(path) ||
        (!selection &&
          /\.(?:[cm]?js|json)$/i.test(path) &&
          !/^(?:node_modules|tests?|benchmark|examples?|scripts)\//i.test(
            path,
          ) &&
          !/\.(?:test|spec)\.[cm]?js$/.test(path))
      )
        files.add(path);
    }
    for (const file of files) await copy(join(source, file), join(dest, file));
  }
  for (const name of ['workers-sdk-MIT', 'workerd-Apache-2.0', 'tr46-MIT'])
    await copy(
      join(root, 'scripts/native/licenses', name + '.txt'),
      join(runtime, 'licenses', name + '.txt'),
    );
  return {
    version: versions.wrangler,
    packages: versions,
    engine: 'node_modules/' + engine + '/' + engineFile,
  };
}
