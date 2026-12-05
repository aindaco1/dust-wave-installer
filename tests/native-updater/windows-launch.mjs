// Exercise a retained package on an otherwise empty, disposable Windows runner.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { servingWindowsGui, windowsState } from './windows-probe.mjs';

assert(process.platform === 'win32' && process.arch === 'x64');
assert(
  process.env.GITHUB_ACTIONS === 'true' &&
    process.env.RUNNER_ENVIRONMENT === 'github-hosted',
);
const [packageFile, version] = process.argv.slice(2);
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(
  basename(packageFile),
  'Dust Wave Installer_' + version + '_x64-setup.exe',
);
const installDir = join(
  mkdtempSync(join(process.env.RUNNER_TEMP, 'dust-wave-diagnostic-')),
  'installed',
);
assert.deepEqual(windowsState(installDir).desktopPids, []);
let desktop;
try {
  execFileSync(packageFile, ['/S', '/D=' + installDir], {
    timeout: 180000,
    stdio: 'inherit',
  });
  const installed = windowsState(installDir);
  console.log('Fresh Windows installation', installed);
  assert(
    installed.registeredHere &&
      installed.registeredVersion === version &&
      [version, version + '.0'].includes(installed.exeVersion),
  );
  execFileSync(
    process.execPath,
    ['scripts/native/check-runtime.mjs', installDir],
    { timeout: 120000, stdio: 'inherit' },
  );
  desktop = spawn(join(installDir, 'dust-wave-installer.exe'), [], {
    stdio: 'ignore',
  });
  const deadline = Date.now() + 120000;
  do {
    assert(
      desktop.exitCode === null,
      'The freshly installed desktop app exited before serving its GUI.',
    );
    if (await servingWindowsGui(installDir)) {
      console.log(
        'The freshly installed Windows GUI served the installer from its bundled loopback service.',
      );
      break;
    }
    if (Date.now() >= deadline)
      throw Error(
        'The freshly installed Windows GUI did not serve its installer.',
      );
    await delay(600);
  } while (true);
} finally {
  console.log('Windows process and service evidence', windowsState(installDir));
  windowsState(installDir, true);
  const uninstaller = join(installDir, 'uninstall.exe');
  if (existsSync(uninstaller))
    execFileSync(uninstaller, ['/S'], { timeout: 90000 });
}
