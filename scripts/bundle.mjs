import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const windows = process.platform === 'win32';
const systems = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };
const launchers = { darwin: 'command', win32: 'cmd', linux: 'sh' };
const system = systems[process.platform];
if (!system || !['arm64', 'x64'].includes(process.arch)) throw new Error('Unsupported desktop platform.');
if (process.env.BUNDLE_EXPECT_ARCH && process.env.BUNDLE_EXPECT_ARCH !== process.arch) throw new Error('Runner architecture mismatch.');

const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) throw new Error('Invalid package version.');
const outputDir = join(root, 'dist');
await mkdir(outputDir, { recursive: true });
const scratch = await mkdtemp(join(outputDir, '.bundle-'));
const folder = 'Dust Wave Installer';
const stage = join(scratch, folder);
const filename = ['Dust-Wave-Installer', version, system, process.arch].join('-') + (process.platform === 'linux' ? '.tar.gz' : '.zip');
const archive = join(scratch, filename);

async function copy(from, to) {
  if (!(await lstat(from)).isFile()) throw new Error('Expected a regular bundle input: ' + from);
  const dest = join(stage, to);
  await mkdir(dirname(dest), { recursive: true });
  await copyFile(from, dest);
  return dest;
}

function git(args, cwd = root) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
}

async function runtimeLicense(node) {
  for (const directory of [dirname(node), dirname(dirname(node))]) {
    const file = join(directory, 'LICENSE');
    try {
      const data = await readFile(file, 'utf8');
      if (data.includes('Node.js') && data.includes('OpenSSL')) return file;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  throw new Error('Build with an official Node distribution that includes its complete LICENSE.');
}

try {
  const node = await realpath(process.execPath);
  await copy(await runtimeLicense(node), 'licenses/Node-LICENSE.txt');
  await chmod(await copy(node, windows ? 'runtime/node.exe' : 'runtime/node'), 0o755);

  // The Git index is the file allowlist. Local configurations, caches and credentials are outside these roots.
  const files = git(['ls-files', '-z', '--', 'src', 'public', 'recipes']).split('\0').filter(Boolean);
  for (const required of ['src/server.mjs', 'public/index.html', 'recipes/portfolio/index.mjs', 'recipes/scheduler/index.mjs', 'recipes/pool/index.mjs', 'recipes/store/index.mjs']) {
    if (!files.includes(required)) throw new Error('Add the required release input to Git first: ' + required);
  }
  for (const file of files) {
    if (/(?:^|\/)(?:node_modules|\.git|\.local|dist|\.env[^/]*|\.dev\.vars[^/]*)($|\/)/.test(file)) throw new Error('Unexpected release input: ' + file);
    await copy(join(root, file), file);
  }
  await copy(join(root, 'package.json'), 'package.json');

  const yaml = join(root, 'node_modules', 'yaml');
  const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'));
  const yamlPackage = JSON.parse(await readFile(join(yaml, 'package.json'), 'utf8'));
  if (yamlPackage.version !== lock.packages['node_modules/yaml'].version) throw new Error('Run npm ci before bundling.');
  for (const file of ['package.json', 'LICENSE']) await copy(join(yaml, file), join('node_modules/yaml', file));
  const yamlDist = join(yaml, 'dist');
  for (const entry of (await readdir(yamlDist, { recursive: true })).sort()) {
    if (entry.endsWith('.js')) await copy(join(yamlDist, entry), join('node_modules/yaml/dist', entry));
  }

  const platform = join(root, 'shared', 'dust-wave-platform');
  const platformCommit = git(['rev-parse', ':shared/dust-wave-platform']).trim();
  if (git(['rev-parse', 'HEAD'], platform).trim() !== platformCommit) throw new Error('Initialize the pinned Platform submodule before building.');
  const packages = {
    'node-core': ['process.js', 'server-drain.js'],
    'worker-core': ['request-validation.js', 'response-body.js', 'bounded-stream.js'],
  };
  for (const [name, modules] of Object.entries(packages)) {
    const source = join(platform, 'packages', name);
    const destination = 'node_modules/@dustwave/' + name;
    for (const file of ['package.json', ...modules.map(module => 'src/' + module)]) {
      git(['diff', '--quiet', 'HEAD', '--', 'packages/' + name + '/' + file], platform);
      await copy(join(source, file), destination + '/' + file);
    }
  }
  await copy(join(platform, 'LICENSE'), 'licenses/Platform-LICENSE.txt');
  if (git(['ls-files', '--', 'LICENSE']).trim()) await copy(join(root, 'LICENSE'), 'LICENSE');
  await copy(join(root, 'launcher/README.txt'), 'Read me first.txt');
  await writeFile(join(stage, 'build.json'), JSON.stringify({ version, system, arch: process.arch, node: process.version, platformCommit }, null, 2) + '\n');
  const name = 'Launch Dust Wave Installer.';
  await chmod(await copy(join(root, 'launcher', name + (windows ? 'cmd' : 'command')), name + launchers[process.platform]), 0o755);

  if (process.platform === 'darwin') execFileSync('zip', ['-q', '-X', '-r', archive, folder], { cwd: scratch });
  else if (windows) execFileSync('tar.exe', ['-a', '-cf', archive, folder], { cwd: scratch });
  else execFileSync('tar', ['-czf', archive, folder], { cwd: scratch });
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  const dest = resolve(outputDir, filename);
  await rename(archive, dest);
  await writeFile(dest + '.sha256', hash.digest('hex') + '  ' + filename + '\n');
  console.log(dest);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
