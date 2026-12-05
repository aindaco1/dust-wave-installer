import assert from 'node:assert/strict';
import test from 'node:test';
import { googleCalendar } from '../src/google-calendar.mjs';
import { googleCallback, maxClientBytes, readWebClient } from '../public/google-calendar-config.js';

const s = { product: 'scheduler', siteUrl: 'https://calendar.example.org' };
const id = 'my-scheduler';
const account = 'owner@example.org';
const service = 'calendar-json.googleapis.com';
const callback = googleCallback(s.siteUrl);
const web = {
  project_id: id,
  client_id: '123456-fixture.apps.googleusercontent.com',
  client_secret: 'fixture-secret-never-print',
  redirect_uris: [callback],
  auth_uri: 'https://accounts.google.com/o/oauth2/auth',
  token_uri: 'https://oauth2.googleapis.com/token',
};

test('OAuth import requires the selected Google web project, exact redirect URI, and complete credentials', () => {
  const client = (raw) => readWebClient(raw, s.siteUrl, id);
  assert.deepEqual(client(JSON.stringify({ web })), {
    projectId: id,
    googleClientId: web.client_id,
    googleClientSecret: web.client_secret,
  });
  for (const data of [
    { installed: web },
    { installed: {}, web },
    { type: 'service_account', web },
    { web: { ...web, project_id: 'other-site' } },
    { web: { ...web, redirect_uris: [callback + '/'] } },
    {
      web: {
        ...web,
        redirect_uris: [callback.replace('calendar.example.org', 'other.example.org')],
      },
    },
    { web: { ...web, token_uri: 'https://example.org' } },
    { web: { ...web, auth_uri: 'https://example.org' } },
    { web: { ...web, client_id: 'other-client' } },
    { web: { ...web, client_secret: '' } },
    { web: { ...web, client_secret: 'GOCSPX-********' } },
  ])
    assert.throws(
      () => client(JSON.stringify(data)),
      (error) => !error.message.includes(web.client_secret),
    );
  assert.throws(() => client('x'.repeat(maxClientBytes + 1)), /32 KB/);
  assert.throws(() => client('{"web":'), /JSON/);
});

function gcloudMock({ initiallyEnabled = false, active = account } = {}) {
  const calls = [];
  let enabled = initiallyEnabled;
  return {
    calls,
    command: async (args) => {
      calls.push(args);
      assert.ok(args.includes('--quiet') && args.includes('--format=json'));
      const name = args.slice(0, 2).join(' ');
      if (name === 'auth list') return JSON.stringify([{ account: active, status: 'ACTIVE' }]);
      assert.ok(args.includes('--account=' + active));
      if (name === 'projects list')
        return JSON.stringify([
          { projectId: id, name: 'Scheduler' },
          { projectId: '../invalid', name: 'Invalid' },
        ]);
      assert.ok(args.includes('--project=' + id));
      if (name === 'services list')
        return JSON.stringify(enabled ? [{ config: { name: service } }] : []);
      if (name === 'services enable') {
        assert.equal(args[2], service);
        enabled = true;
        return '';
      }
      throw new Error('Unexpected command');
    },
  };
}
const request = (action) => ({ action, projectId: id, googleAccount: account });

test('only a separate explicit enable action changes the selected project, and retries verify its actual API state', async () => {
  const { command, calls } = gcloudMock();
  const projects = await googleCalendar(request('google-projects'), s, command);
  assert.deepEqual(projects.projects, [{ id, name: 'Scheduler' }]);
  assert.equal(projects.account, account);
  assert.equal(
    (await googleCalendar(request('google-calendar-status'), s, command)).enabled,
    false,
  );
  assert.equal(
    calls.some((args) => args[1] === 'enable'),
    false,
  );
  assert.equal((await googleCalendar(request('google-calendar-enable'), s, command)).enabled, true);
  assert.equal((await googleCalendar(request('google-calendar-enable'), s, command)).enabled, true);
  assert.equal(calls.filter((args) => args[1] === 'enable').length, 1);
  assert.equal(calls.at(-1)[1], 'list');
});

test('Scheduler rejects malformed projects, missing CLI access and a switched Google account before enabling any API', async () => {
  const { command, calls } = gcloudMock({ active: 'other@example.org' });
  await assert.rejects(
    googleCalendar(request('google-calendar-enable'), { product: 'portfolio' }, command),
    /Scheduler installation/,
  );
  await assert.rejects(
    googleCalendar({ ...request('google-calendar-enable'), projectId: '--quiet' }, s, command),
    /project ID/,
  );
  assert.equal(calls.length, 0);
  await assert.rejects(
    googleCalendar(request('google-calendar-enable'), s, command),
    /account changed/,
  );
  assert.equal(calls.length, 1);
  await assert.rejects(
    googleCalendar(request('google-projects'), s, async () => {
      throw new Error('private diagnostic');
    }),
    (error) =>
      error.message.includes('Google Cloud Console') &&
      !error.message.includes('private diagnostic'),
  );
});
