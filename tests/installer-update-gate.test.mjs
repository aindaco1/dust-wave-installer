import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';

test('native restart waits for active work and prevents new work until the reservation is released', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'dwi-update-service-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  process.env.DUST_WAVE_INSTALLER_HOME = home;
  const { launch } = await import('../src/server.mjs');
  const entered = Promise.withResolvers(), finish = Promise.withResolvers();
  const app = await launch({ native: true, createSite: async () => { entered.resolve(); await finish.promise; return { published: true }; } });
  t.after(() => { app.drain.dispose(); app.server.closeAllConnections(); app.server.close(); });
  const post = (path) => fetch(app.origin + '/api/' + path, { method: 'POST', headers: { authorization: 'Bearer ' + app.token, 'content-type': 'application/json' }, body: '{}' });
  const creating = post('create-site');
  await entered.promise;
  assert.equal(app.reserveUpdate(), false);
  finish.resolve();
  assert.equal((await creating).status, 200);
  assert.equal(app.reserveUpdate(), true);
  assert.match((await (await post('create-site')).json()).error, /restarting/);
  app.cancelUpdate();
  assert.equal((await post('create-site')).status, 200);
  assert.equal((await post('prepare-update')).status, 404);
});

test('the native shell reserves and releases an idle service through its private pipes', { timeout: 15000 }, async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'dwi-update-pipes-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const service = spawn(process.execPath, ['src/native-launch.mjs'], {
    env: { ...process.env, DUST_WAVE_INSTALLER_HOME: home, DUST_WAVE_GH: process.execPath, GH_CONFIG_DIR: home },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  t.after(() => { if (service.exitCode === null) service.kill(); });
  const lines = createInterface({ input: service.stdout })[Symbol.asyncIterator]();
  const entry = new URL((await lines.next()).value);
  assert.equal(entry.hostname, '127.0.0.1');
  service.stdin.write('prepare-update 71\n');
  assert.equal((await lines.next()).value, 'update-ready 71');
  const attempt = () => fetch(entry.origin + '/api/plan', { method: 'POST', headers: {
    authorization: 'Bearer ' + entry.hash.slice('#token='.length), 'content-type': 'application/json' }, body: '{}' }).then(response => response.json());
  assert.match((await attempt()).error, /restarting/);
  service.stdin.write('resume\n');
  // A second reservation acknowledges both FIFO messages.
  service.stdin.write('prepare-update 72\n');
  assert.equal((await lines.next()).value, 'update-ready 72');
  const closed = once(service, 'close');
  service.stdin.end();
  assert.equal((await closed)[0], 0);
});
