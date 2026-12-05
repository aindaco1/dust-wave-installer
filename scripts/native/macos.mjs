import { execFileSync } from 'node:child_process';
import { sha256File } from '@dustwave/release-core/file-integrity';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin' || !process.argv[2])
  throw new Error('Run on macOS with the path to the built application.');
const root = fileURLToPath(new URL('../../', import.meta.url));
const version = JSON.parse(
  await readFile(join(root, 'src-tauri/tauri.conf.json'), 'utf8'),
).version;
const source = resolve(process.argv[2]);
const name = 'Dust Wave Installer.app';
if (basename(source) !== name || !(await lstat(source)).isDirectory())
  throw new Error('Expected the built Dust Wave Installer.app.');
const output = join(root, 'dist/native');
await mkdir(output, { recursive: true });
const run = (cmd, args) =>
  execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const identities = run('security', [
  'find-identity',
  '-v',
  '-p',
  'codesigning',
]);
const matches = [
  ...identities.matchAll(/"([^"]*Developer ID Application: [^"]+)"/g),
].map((x) => x[1]);
const identity =
  process.env.APPLE_SIGNING_IDENTITY ||
  (matches.length === 1 ? matches[0] : '');
if (!identity || !matches.includes(identity))
  throw new Error(
    'Select an installed Developer ID Application identity with APPLE_SIGNING_IDENTITY.',
  );
const profile = process.env.APPLE_NOTARY_PROFILE;
const key = process.env.APPLE_API_KEY_PATH,
  issuer = process.env.APPLE_API_ISSUER;
const id =
  process.env.APPLE_API_KEY ||
  (key && /^AuthKey_([A-Z0-9]+)\.p8$/.exec(basename(key))?.[1]);
const auth = profile
  ? ['--keychain-profile', profile]
  : key && issuer && id
    ? ['--key', key, '--key-id', id, '--issuer', issuer]
    : null;
if (!auth)
  throw new Error(
    'Provide APPLE_NOTARY_PROFILE or APPLE_API_KEY_PATH and APPLE_API_ISSUER.',
  );
const scratch = await mkdtemp(join(tmpdir(), 'dwi-sign-'));
const layout = join(scratch, 'image'),
  app = join(layout, name),
  mount = join(scratch, 'mount');
const dmgName =
  'Dust-Wave-Installer-' + version + '-macOS-' + process.arch + '.dmg';
const dmg = join(scratch, dmgName);
const archiveName = dmgName.replace(/\.dmg$/, '.app.tar.gz');
const archive = join(scratch, archiveName);
const revision = run('git', ['-C', root, 'rev-parse', 'HEAD']).trim();
const attest = {};
const sign = (path, options = []) =>
  run('codesign', [
    '--force',
    ...options,
    '--timestamp',
    '--options',
    'runtime',
    '--sign',
    identity,
    path,
  ]);
const notarize = (file, label) => {
  console.log('Waiting for Apple notarization of the ' + label + '…');
  const result = JSON.parse(
    run('xcrun', [
      'notarytool',
      'submit',
      file,
      ...auth,
      '--wait',
      '--output-format',
      'json',
    ]),
  );
  if (result.status !== 'Accepted')
    throw new Error(
      'Apple notarization ' + result.id + ' returned ' + result.status + '.',
    );
  attest[label] = { id: result.id, status: result.status };
};
const staple = (path) => {
  run('xcrun', ['stapler', 'staple', path]);
  run('xcrun', ['stapler', 'validate', path]);
};
try {
  await mkdir(layout);
  run('ditto', ['--noextattr', '--norsrc', source, app]);
  const plist = join(app, 'Contents/Info.plist');
  const value = (key) =>
    run('plutil', ['-extract', key, 'raw', '-o', '-', plist]).trim();
  if (
    value('CFBundleIdentifier') !== 'xyz.dustwave.installer' ||
    value('CFBundleShortVersionString') !== version
  )
    throw new Error('Unexpected app identifier or version.');
  for (const executable of [value('CFBundleExecutable'), 'dwi-node', 'gh']) {
    const arches = run('lipo', [
      '-archs',
      join(app, 'Contents/MacOS', executable),
    ])
      .trim()
      .split(/\s+/);
    if (!arches.includes(process.arch === 'arm64' ? 'arm64' : 'x86_64'))
      throw new Error('Native binary architecture mismatch.');
  }
  const runtime = join(app, 'Contents/Resources/runtime');
  const { wrangler } = JSON.parse(
    await readFile(join(runtime, 'licenses/tools.json'), 'utf8'),
  );
  const engine =
    'node_modules/@cloudflare/workerd-darwin-' +
    (process.arch === 'arm64' ? 'arm64' : '64') +
    '/bin/workerd';
  if (wrangler.engine !== engine)
    throw new Error('Unexpected workerd binary path.');
  sign(join(runtime, engine));
  sign(join(app, 'Contents/MacOS/gh'));
  sign(join(app, 'Contents/MacOS/dwi-node'), [
    '--entitlements',
    join(root, 'src-tauri/node-entitlements.plist'),
  ]);
  sign(app);
  run('codesign', ['--verify', '--deep', '--strict', app]);
  run(process.execPath, [join(root, 'scripts/native/check-runtime.mjs'), app]);
  const zip = join(scratch, 'app.zip');
  run('ditto', ['-c', '-k', '--keepParent', app, zip]);
  notarize(zip, 'app');
  staple(app);
  run('spctl', ['--assess', '--type', 'execute', app]);
  await symlink('/Applications', join(layout, 'Applications'));
  run('hdiutil', [
    'create',
    '-format',
    'UDZO',
    '-volname',
    'Dust Wave Installer',
    '-srcfolder',
    layout,
    dmg,
  ]);
  sign(dmg);
  notarize(dmg, 'dmg');
  staple(dmg);
  run('spctl', [
    '--assess',
    '--type',
    'open',
    '--context',
    'context:primary-signature',
    dmg,
  ]);
  await mkdir(mount);
  run('hdiutil', [
    'attach',
    '-readonly',
    '-nobrowse',
    '-mountpoint',
    mount,
    dmg,
  ]);
  try {
    if ((await readlink(join(mount, 'Applications'))) !== '/Applications')
      throw new Error('Missing Applications shortcut.');
    const mounted = join(mount, name);
    // Archive the exact stapled bundle the owner receives in the disk image.
    run('/usr/bin/tar', [
      '--no-xattrs',
      '--no-mac-metadata',
      '-czf',
      archive,
      '-C',
      mount,
      name,
    ]);
    const extracted = join(scratch, 'updater');
    await mkdir(extracted);
    run('/usr/bin/tar', ['-xzf', archive, '-C', extracted]);
    const candidate = join(extracted, name);
    run('codesign', ['--verify', '--deep', '--strict', candidate]);
    run('xcrun', ['stapler', 'validate', candidate]);
    run('spctl', ['--assess', '--type', 'execute', candidate]);
    run('codesign', ['--verify', '--deep', '--strict', mounted]);
    run('xcrun', ['stapler', 'validate', mounted]);
    run(process.execPath, [
      join(root, 'scripts/native/check-runtime.mjs'),
      mounted,
    ]);
  } finally {
    run('hdiutil', ['detach', mount]);
  }
  const hash = sha256File(dmg);
  await cp(archive, join(output, archiveName));
  await writeFile(
    join(output, archiveName + '.build.json'),
    JSON.stringify(
      { version, revision, archive: sha256File(archive), dmg: hash },
      null,
      2,
    ) + '\n',
  );
  // ditto preserves the staple and bundle metadata on filesystems with xattrs.
  run('ditto', [app, join(output, name)]);
  await cp(dmg, join(output, dmgName));
  await writeFile(
    join(output, dmgName + '.sha256'),
    hash + '  ' + dmgName + '\n',
  );
  await writeFile(
    join(output, dmgName + '.notary.json'),
    JSON.stringify(attest, null, 2) + '\n',
  );
  console.log(join(output, dmgName));
} finally {
  await rm(scratch, { recursive: true, force: true });
}
