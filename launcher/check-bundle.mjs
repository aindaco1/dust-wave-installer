import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const release = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const system = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[process.platform];
const extension = process.platform === 'linux' ? '.tar.gz' : '.zip';
const name = ['Dust-Wave-Installer', release.version, system, process.arch].join('-') + extension;
const archive = join(root, 'dist', name);
const hash = createHash('sha256');
for await (const bytes of createReadStream(archive)) hash.update(bytes);
assert.equal(await readFile(archive + '.sha256', 'utf8'), hash.digest('hex') + '  ' + name + '\n');

const extracted = await mkdtemp(join(tmpdir(), 'dust-wave-launcher-smoke-'));
const windows = process.platform === 'win32';
let child;
let childDone;
try {
  if (process.platform === 'darwin') execFileSync('unzip', ['-q', archive, '-d', extracted]);
  else execFileSync(windows ? 'tar.exe' : 'tar', ['-xf', archive, '-C', extracted]);
  const folder = join(extracted, 'Dust Wave Installer');
  const dirs = await readdir(join(folder, 'node_modules'));
  assert.deepEqual(dirs.sort(), ['@dustwave', 'yaml']);
  const report = JSON.parse(await readFile(join(folder, 'build.json'), 'utf8'));
  assert.equal(report.arch, process.arch);
  assert.equal(report.node, process.version);
  const ext = { darwin: 'command', linux: 'sh', win32: 'cmd' }[process.platform];
  const launcher = 'Launch Dust Wave Installer.' + ext;
  const executable = windows ? process.env.ComSpec || 'cmd.exe' : join(folder, launcher);
  const args = windows ? ['/d', '/c', 'call "' + launcher + '" --no-open'] : ['--no-open'];
  // Keep inherited provider credentials and real settings out of the isolated launch.
  const env = { DUST_WAVE_INSTALLER_HOME: join(extracted, 'projects') };
  for (const key of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'ComSpec', 'PATHEXT']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  child = spawn(executable, args, { cwd: folder, env, windowsHide: true, windowsVerbatimArguments: windows, stdio: ['ignore', 'pipe', 'pipe'] });
  childDone = once(child, 'close');
  let output = '';
  child.stdout.on('data', chunk => { output = (output + chunk).slice(-4096); });
  let url;
  for (let attempt = 0; attempt < 150; attempt++) {
    const address = output.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[A-Za-z0-9_-]+/u);
    if (address) { url = new URL(address[0]); break; }
    if (child.exitCode !== null) throw new Error('Extracted launcher exited before serving its GUI.');
    await new Promise(done => setTimeout(done, 100));
  }
  assert.ok(url, 'Extracted launcher must print a local browser URL');
  const page = await fetch(url.origin);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Dust Wave Installer/u);
  const token = new URLSearchParams(url.hash.slice(1)).get('token');
  for (const module of ['onboarding.js', 'providers.js', 'email-setup.js', 'google-calendar.js', 'google-calendar-config.js']) {
    const script = await fetch(url.origin + '/' + module);
    assert.equal(script.status, 200, module);
    assert.match(script.headers.get('content-type'), /javascript/, module);
    assert.ok((await script.text()).length > 0, module);
  }
  const response = await fetch(url.origin + '/api/catalog', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(response.status, 200);
  const { products } = await response.json();
  assert.deepEqual(products.map(p => p.id).sort(), ['pool', 'portfolio', 'scheduler', 'store']);
  console.log(name + ': verified checksum, extracted launcher, browser HTML and all four product recipes.');
} finally {
  if (child?.pid && child.exitCode === null) {
    if (windows) execFileSync('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    else child.kill('SIGTERM');
  }
  if (childDone) await childDone;
  await rm(extracted, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
}
