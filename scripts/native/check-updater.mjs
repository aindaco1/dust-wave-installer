// Exercise the released OS package with Tauri's real updater in a disposable GitHub runner.
// The previous-version fixture is never uploaded. Its signer and loopback feed are test-only.
import assert from 'node:assert/strict';
import { previousCargoVersion } from '../../tests/native-updater/fixture-version.mjs';
import { execFileSync, spawn } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../../', import.meta.url));
const app = join(root, 'src-tauri');
const config = JSON.parse(await readFile(join(app, 'tauri.conf.json'), 'utf8'));
const win = process.platform === 'win32';
const syntaxCheck = process.argv[2] === '--compile-fixture';
if (!syntaxCheck) {
  assert(
    ['win32', 'linux'].includes(process.platform) && process.arch === 'x64',
  );
  assert(
    process.env.GITHUB_ACTIONS === 'true' &&
      process.env.RUNNER_ENVIRONMENT === 'github-hosted',
    'OS installation acceptance must run on a disposable GitHub-hosted runner.',
  );
}
const temp = await mkdtemp(
  join(
    process.env.RUNNER_TEMP || (await import('node:os')).tmpdir(),
    'dwi-updater-',
  ),
);
const project = join(temp, 'fixture'),
  crate = join(project, 'src-tauri');
const target = resolve(
  process.env.CARGO_TARGET_DIR ||
    (syntaxCheck ? join(temp, 'target') : join(app, 'target')),
);
const version = config.version,
  previous = '0.0.1';
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.notEqual(version, previous);
assert.equal(
  config.plugins?.updater?.requireSignedVersion,
  true,
  'The shipping updater must require version-bound signatures.',
);
const type = win ? 'nsis' : 'deb';
const platform = win ? 'windows-x86_64-nsis' : 'linux-x86_64-deb';
const files = join(target, 'release/bundle', type);
const npm = [
  process.env.npm_execpath,
  join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
  join(dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
].find((path) => path && existsSync(path));
assert(npm, 'Could not locate npm in the pinned Node distribution.');
const run = (cmd, args, options = {}) =>
  execFileSync(cmd, args, {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    ...options,
  });
const cleanEnv = { ...process.env };
for (const key of Object.keys(cleanEnv)) {
  if (
    /^TAURI_(SIGNING|UPDATER)|^(GH_TOKEN|GITHUB_TOKEN|TAURI_CONFIG)$/.test(key)
  )
    delete cleanEnv[key];
}
const cli = (args, options = {}) =>
  run(
    process.execPath,
    [
      npm,
      'exec',
      '--yes',
      '--package=@tauri-apps/cli@2.13.0',
      '--',
      'tauri',
      ...args,
    ],
    { env: cleanEnv, ...options },
  );
const content = async (path) => (await readFile(path, 'utf8')).trim();
async function onlyArtifact(dir, v) {
  const entries = (await readdir(dir)).filter(
    (name) =>
      name.includes('_' + v + '_') &&
      name.endsWith(win ? '-setup.exe' : '.deb'),
  );
  assert.equal(
    entries.length,
    1,
    'Expected exactly one ' + type + ' package for ' + v,
  );
  return join(dir, entries[0]);
}
async function until(fn, message, timeout = 60000) {
  const end = Date.now() + timeout;
  do {
    const value = await fn();
    if (value) return value;
    await delay(600);
  } while (Date.now() < end);
  throw Error(message);
}
const marker = join(temp, 'verified.txt');
const password = randomUUID(),
  keyFile = join(temp, 'test.key');
const windowsDir = join(temp, 'installed');
function windowsState(stop = false) {
  const output = run(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      join(root, 'tests/native-updater/windows-state.ps1'),
      '-InstallDir',
      windowsDir,
      ...(stop ? ['-Stop'] : []),
    ],
    { timeout: 20000 },
  );
  return stop ? null : JSON.parse(output);
}
let server,
  fixtureBundle,
  fixtureProcess,
  launched,
  runtimeChecked = false;
let standaloneBackup;
try {
  await mkdir(join(crate, 'src'), { recursive: true });
  await mkdir(join(crate, 'startup'));
  await Promise.all([
    ...['Cargo.toml', 'Cargo.lock', 'build.rs', 'icons'].map((file) =>
      cp(join(app, file), join(crate, file), { recursive: true }),
    ),
    cp(join(root, 'tests/native-updater/main.rs'), join(crate, 'src/main.rs')),
    writeFile(
      join(crate, 'startup/index.html'),
      '<title>Updater acceptance</title>',
    ),
    writeFile(
      join(project, 'package.json'),
      JSON.stringify({
        name: 'update-acceptance',
        version: previous,
        private: true,
      }),
    ),
  ]);
  // Keep both the OS metadata and Tauri's runtime package_info on the older version.
  for (const file of ['Cargo.toml', 'Cargo.lock']) {
    const path = join(crate, file),
      before = await readFile(path, 'utf8');
    await writeFile(path, previousCargoVersion(before, version, previous));
  }
  cli(['signer', 'generate', '--ci', '-p', password, '-w', keyFile], {
    stdio: 'ignore',
  });
  const pubkey = await content(keyFile + '.pub');
  const fixtureConfig = {
    ...config,
    version: previous,
    build: { frontendDist: 'startup' },
    plugins: {
      updater: {
        pubkey,
        requireSignedVersion: true,
        dangerousInsecureTransportProtocol: true,
        endpoints: ['http://127.0.0.1/unused'],
        windows: { installMode: 'quiet' },
      },
    },
    bundle: {
      ...config.bundle,
      createUpdaterArtifacts: false,
      resources: [],
      externalBin: [],
    },
  };
  await writeFile(
    join(crate, 'tauri.conf.json'),
    JSON.stringify(fixtureConfig),
  );
  if (syntaxCheck) {
    run(
      'cargo',
      ['check', '--locked', '--manifest-path', join(crate, 'Cargo.toml')],
      { env: { ...cleanEnv, CARGO_TARGET_DIR: target }, stdio: 'inherit' },
    );
  } else {
    const artifact = await onlyArtifact(files, version);
    const copy = join(temp, basename(artifact));
    await cp(artifact, copy);
    const sign = async (path) => {
      cli(
        [
          'signer',
          'sign',
          '-f',
          keyFile,
          '-p',
          password,
          '--app-version',
          version,
          path,
        ],
        { stdio: 'ignore' },
      );
      return content(path + '.sig');
    };
    const signature = await sign(copy);
    const probe = join(temp, 'version-probe');
    await writeFile(probe, 'Signed version check');
    const probeSignature = await sign(probe);
    const executable = 'dust-wave-installer' + (win ? '.exe' : '');
    const standalone = join(target, 'release', executable);
    if (existsSync(standalone)) {
      standaloneBackup = join(temp, executable);
      await cp(standalone, standaloneBackup);
    }
    cli(['build', '--bundles', type, '--', '--locked'], {
      cwd: project,
      stdio: 'inherit',
      env: { ...cleanEnv, CARGO_TARGET_DIR: target },
    });
    fixtureBundle = await onlyArtifact(files, previous);
    let installed, pkg;
    if (win) {
      const directory = join(temp, 'installed');
      run(fixtureBundle, ['/S', '/D=' + directory], { timeout: 180000 });
      installed = join(directory, executable);
    } else {
      pkg = run('dpkg-deb', ['-f', artifact, 'Package']).trim();
      assert.match(pkg, /^[a-z0-9][a-z0-9.+-]+$/);
      assert.equal(
        run('dpkg-deb', ['-f', fixtureBundle, 'Package']).trim(),
        pkg,
      );
      assert.equal(
        run('dpkg-deb', ['-f', artifact, 'Version']).trim(),
        version,
      );
      assert.equal(
        run('dpkg-deb', ['-f', artifact, 'Architecture']).trim(),
        'amd64',
      );
      run('sudo', ['-n', 'dpkg', '-i', fixtureBundle], { stdio: 'inherit' });
      assert.equal(
        run('dpkg-query', ['-W', '-f=${Version}', pkg]).trim(),
        previous,
      );
      installed = run('dpkg-query', ['-L', pkg])
        .split('\n')
        .find((path) => path === '/usr/bin/' + executable);
      assert(
        installed,
        'The Debian package did not install the expected executable.',
      );
    }
    assert(existsSync(installed));
    let origin;
    const hits = new Set();
    server = createServer((req, res) => {
      const path = req.url;
      hits.add(path);
      if (path === '/artifact' || path === '/version-probe') {
        const file = path === '/artifact' ? copy : probe;
        stat(file)
          .then((info) => {
            res.writeHead(200, {
              'content-type': 'application/octet-stream',
              'content-length': info.size,
            });
            createReadStream(file).pipe(res);
          })
          .catch(() => res.destroy());
        return;
      }
      if (!['/candidate', '/wrong-platform', '/wrong-version'].includes(path)) {
        res.writeHead(404).end();
        return;
      }
      const mismatch = path === '/wrong-version';
      const targetKey =
        path === '/wrong-platform'
          ? win
            ? 'windows-x86_64-msi'
            : 'linux-x86_64-appimage'
          : platform;
      const feed = {
        version: mismatch ? '9999.0.0' : version,
        platforms: {
          [targetKey]: {
            url: origin + (mismatch ? '/version-probe' : '/artifact'),
            signature: mismatch ? probeSignature : signature,
          },
          [win ? 'linux-aarch64-deb' : 'windows-aarch64-nsis']: {
            url: origin + '/unexpected',
            signature,
          },
        },
      };
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify(feed));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
    const env = {
      ...cleanEnv,
      DWI_FIXTURE_ORIGIN: origin,
      DWI_FIXTURE_VERSION: version,
      DWI_FIXTURE_EVIDENCE: marker,
    };
    if (!win) {
      // Exercise the updater's real passwordless sudo/dpkg fallback on an unattended runner.
      const bin = join(temp, 'headless-path');
      await mkdir(bin);
      await symlink('/usr/bin/sudo', join(bin, 'sudo'));
      env.PATH = bin;
    }
    fixtureProcess = spawn(installed, [], {
      env,
      stdio: 'inherit',
      timeout: 180000,
    });
    const [code] = await once(fixtureProcess, 'close');
    assert.equal(code, 0, 'The installed updater fixture failed.');
    assert.equal(await content(marker), previous + ' -> ' + version);
    assert.deepEqual([...hits].sort(), [
      '/artifact',
      '/candidate',
      '/version-probe',
      '/wrong-platform',
      '/wrong-version',
    ]);
    if (win) {
      // NSIS copies the main executable before the resources and sidecars. Its registration
      // is updated after all of those files, then /R launches the new app.
      await until(
        () => {
          const state = windowsState();
          return (
            state.registeredHere &&
            state.registeredVersion === version &&
            [version, version + '.0'].includes(state.exeVersion)
          );
        },
        'NSIS did not finish registering the target in the fixture installation directory.',
        180000,
      );
      run(
        process.execPath,
        [join(root, 'scripts/native/check-runtime.mjs'), windowsDir],
        { stdio: 'inherit', timeout: 120000 },
      );
      runtimeChecked = true;
      await until(
        async () => {
          for (const port of windowsState().ports) {
            if (!Number.isSafeInteger(port) || port < 1 || port > 65535)
              continue;
            try {
              const res = await fetch('http://127.0.0.1:' + port + '/', {
                redirect: 'error',
                signal: AbortSignal.timeout(3000),
              });
              if (
                res.ok &&
                (await res.text()).includes(
                  '<title>Dust Wave Installer</title>',
                )
              )
                return true;
            } catch {
              /* The service can still be starting. */
            }
          }
          return false;
        },
        'The desktop app launched by NSIS did not serve the installer GUI from its bundled sidecar.',
        120000,
      );
    } else {
      assert.equal(
        run('dpkg-query', ['-W', '-f=${Version}', pkg]).trim(),
        version,
      );
      const offlineProxy = 'http://127.0.0.1:9';
      launched = spawn(installed, [], {
        env: {
          ...cleanEnv,
          HTTPS_PROXY: offlineProxy,
          HTTP_PROXY: offlineProxy,
          NO_PROXY: '127.0.0.1,localhost',
        },
        stdio: 'ignore',
      });
      await until(() => {
        if (launched.exitCode !== null)
          throw Error(
            'The updated application exited before opening the installer.',
          );
        try {
          return run('ps', ['-o', 'args=', '--ppid', String(launched.pid)], {
            stdio: ['ignore', 'pipe', 'ignore'],
          }).includes('native-launch.mjs');
        } catch {
          return false;
        }
      }, 'The upgraded desktop app did not start its bundled installer service.');
    }
    console.log(
      'Verified ' +
        platform +
        ' update from the ' +
        previous +
        ' test package to ' +
        version +
        ' and relaunched the installed product.',
    );
  }
} catch (error) {
  if (win && existsSync(windowsDir)) {
    try {
      console.error(
        'Windows installation evidence',
        JSON.stringify(windowsState()),
      );
    } catch (inspectError) {
      console.error(inspectError.message);
    }
    if (!runtimeChecked) {
      try {
        run(
          process.execPath,
          [join(root, 'scripts/native/check-runtime.mjs'), windowsDir],
          { stdio: 'inherit', timeout: 120000 },
        );
      } catch {
        console.error(
          'Upgraded runtime verification failed. See its check above.',
        );
      }
    }
  }
  throw error;
} finally {
  if (win && existsSync(windowsDir)) windowsState(true);
  if (launched?.exitCode === null) {
    const stopped = once(launched, 'close');
    launched.kill();
    await stopped;
  }
  const uninstaller = join(temp, 'installed', 'uninstall.exe');
  if (win && existsSync(uninstaller)) {
    // Remove this fixture's registration before the next Windows package acceptance step.
    run(uninstaller, ['/S'], { timeout: 90000, stdio: 'ignore' });
    await until(
      () => !existsSync(join(temp, 'installed', 'dust-wave-installer.exe')),
      'The disposable Windows installation did not close.',
      90000,
    );
  }
  if (fixtureProcess?.exitCode === null) fixtureProcess.kill();
  if (server) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
  if (fixtureBundle) await rm(fixtureBundle, { force: true });
  if (standaloneBackup)
    await cp(
      standaloneBackup,
      join(target, 'release', basename(standaloneBackup)),
    );
  await rm(temp, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 250,
  });
}
