import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyRuntimeFiles } from './runtime-files.mjs';
import { copyWrangler } from './wrangler.mjs';
import { recipeFor } from '../../src/catalog.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const stage = join(root, 'src-tauri/staging');
const runtime = join(stage, 'runtime');
const nodeVersion = '26.12.1',
  ghVersion = '2.106.1';
const target = execFileSync('rustc', ['-vV'], { encoding: 'utf8' }).match(
  /^host: ([\w-]+)$/m,
)[1];
// Checksums are from nodejs.org/dist/v26.12.1/SHASUMS256.txt and cli/cli's official v2.106.1 checksums.
const releases = {
  'aarch64-apple-darwin': [
    'darwin-arm64.tar.gz',
    '1901d539912c02afa10d1cc126943a8855a7eedebe830119463470db5e6c59e8',
    'macOS_arm64.zip',
    '629e8b6ea3d0e915091e65ef6477515c839885eba7c188383dc8773702c746d1',
  ],
  'x86_64-apple-darwin': [
    'darwin-x64.tar.gz',
    'b85c2ea4420ad0bc4abf2dc6cf1f55130ed681f1cabf60cf3f526e4c9e2712ff',
    'macOS_amd64.zip',
    '58e9120d5a62718d5e9f467478e58177fe27a5764c421181742bcd10d961a5ba',
  ],
  'x86_64-unknown-linux-gnu': [
    'linux-x64.tar.xz',
    '6170b2d474e1c626f43cff3adc118df9fe3b573258a4fc3d850c8dbc6b079bbd',
    'linux_amd64.tar.gz',
    '1bbab1a7006c882dcfb729ea48dd592958b0a681b38da26692018f941955266d',
  ],
  'x86_64-pc-windows-msvc': [
    'win-x64.zip',
    'b3efd5c70cba3308ed46e7e699a9b8aac075bbc6b027fcb39c84c31acc25e2b4',
    'windows_amd64.zip',
    '13a7ffb0aee8d0a172a6749916dd6d7b6b5013d4c3b08ef0533c6be769f61425',
  ],
};
const release = releases[target];
if (!release) throw new Error('Unsupported native build target: ' + target);
const [nodeFile, nodeHash, ghFile, ghHash] = release;
const stagingBin =
  process.platform === 'linux' ? join(runtime, 'bin') : join(stage, 'bin');
const suffix =
  (process.platform === 'linux' ? '' : '-' + target) +
  (process.platform === 'win32' ? '.exe' : '');
const scratch = await mkdtemp(join(tmpdir(), 'dw-native-tools-'));
const cache = join(root, '.local', 'native-downloads');
await mkdir(cache, { recursive: true });
async function copy(from, to) {
  if (!(await lstat(from)).isFile())
    throw new Error('Expected a regular input: ' + from);
  await mkdir(dirname(to), { recursive: true });
  await copyFile(from, to);
}
async function download(url, expected, binaryName, outputName) {
  const file = join(cache, basename(url));
  async function valid() {
    try {
      const hash = createHash('sha256');
      for await (const data of createReadStream(file)) hash.update(data);
      return hash.digest('hex') === expected;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      return false;
    }
  }
  if (!(await valid())) {
    execFileSync('curl', [
      '--fail',
      '--location',
      '--silent',
      '--show-error',
      '--retry',
      '3',
      '--output',
      file,
      url,
    ]);
    if (!(await valid()))
      throw new Error('Official archive checksum failed: ' + basename(url));
  }
  const tar = process.platform === 'win32' ? 'tar.exe' : 'tar';
  const unpack =
    basename(file).endsWith('.zip') && process.platform !== 'win32'
      ? 'unzip'
      : tar;
  const windows = process.platform === 'win32';
  const entries = execFileSync(
    unpack,
    unpack === 'unzip' ? ['-Z1', file] : ['-tf', file],
    { encoding: 'utf8' },
  )
    .trim()
    .split(/\r?\n/);
  const name = binaryName + (windows ? '.exe' : '');
  const binary = entries.find(
    (path) =>
      path.endsWith('/bin/' + name) ||
      path === 'bin/' + name ||
      (windows && binaryName === 'node' && path.endsWith('/' + name)),
  );
  const license = entries.find((path) =>
    /^(?:[^/]+\/)?LICENSE(?:\.txt)?$/i.test(path),
  );
  if (!binary || !license)
    throw new Error(
      'Missing binary or license in the official ' + name + ' archive',
    );
  const work = join(scratch, binaryName);
  await mkdir(work);
  execFileSync(
    unpack,
    unpack === 'unzip'
      ? ['-q', file, binary, license, '-d', work]
      : ['-xf', file, '-C', work, binary, license],
  );
  await copy(
    join(work, license),
    join(runtime, 'licenses', binaryName + '-LICENSE.txt'),
  );
  const dest = join(stagingBin, outputName + suffix);
  await copy(join(work, binary), dest);
  await chmod(dest, 0o755);
}
try {
  await rm(runtime, { recursive: true, force: true });
  await copyRuntimeFiles(root, (from, to) => {
    // Product patches compare against upstream files and are only used to build the neutral packs.
    if (
      to.startsWith('recipes/') &&
      (to.endsWith('.patch') || to.endsWith('.test.mjs'))
    )
      return;
    return copy(from, join(runtime, to));
  });
  {
    await lstat(join(runtime, 'src/native-launch.mjs'));
    const workflowFiles = execFileSync(
      'git',
      ['ls-files', '-z', '--', 'scripts/native-workflow'],
      { cwd: root, encoding: 'utf8' },
    )
      .split('\0')
      .filter(Boolean);
    if (!workflowFiles.length)
      throw new Error(
        'Native deployment workflow templates must be in the Git index before packaging.',
      );
    for (const file of workflowFiles)
      await copy(join(root, file), join(runtime, file));
    for (const app of ['portfolio', 'scheduler', 'pool', 'store']) {
      const current = await recipeFor(app);
      const names = [
        app + '.json.gz',
        ...(current.previousReleases || []).map((prior) => {
          if (!/^[a-f0-9]{40}$/.test(prior.source.commit))
            throw new Error('Invalid prior release commit');
          return app + '-' + prior.source.commit + '.json.gz';
        }),
      ];
      for (const name of names)
        await copy(
          join(root, 'native-starters', name),
          join(runtime, 'native-starters', name),
        );
    }
  }
  const [wrangler] = await Promise.all([
    copyWrangler(root, runtime, copy),
    download(
      'https://nodejs.org/dist/v' +
        nodeVersion +
        '/node-v' +
        nodeVersion +
        '-' +
        nodeFile,
      nodeHash,
      'node',
      'dwi-node',
    ),
    download(
      'https://github.com/cli/cli/releases/download/v' +
        ghVersion +
        '/gh_' +
        ghVersion +
        '_' +
        ghFile,
      ghHash,
      'gh',
      'gh',
    ),
  ]);
  await writeFile(
    join(runtime, 'licenses/tools.json'),
    JSON.stringify(
      {
        target,
        node: { version: nodeVersion, archive: nodeFile, sha256: nodeHash },
        gh: { version: ghVersion, archive: ghFile, sha256: ghHash },
        wrangler,
      },
      null,
      2,
    ) + '\n',
  );
} finally {
  await rm(scratch, { recursive: true, force: true });
}
