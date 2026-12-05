import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeGithubAuth } from '../src/native-auth.mjs';
import { run, ghSecret } from '../src/runtime.mjs';

test('native mode cannot adopt GitHub CLI keyring credentials for API requests or secrets', async () => {
  const { DUST_WAVE_NATIVE, GH_TOKEN } = process.env;
  try {
    process.env.DUST_WAVE_NATIVE = '1';
    delete process.env.GH_TOKEN;
    await assert.rejects(run('gh', ['auth', 'token']), /Connect your GitHub/);
    await assert.rejects(ghSecret('owner/project', 'NAME', 'example'), /Connect your GitHub/);
  } finally {
    if (DUST_WAVE_NATIVE === undefined) delete process.env.DUST_WAVE_NATIVE; else process.env.DUST_WAVE_NATIVE = DUST_WAVE_NATIVE;
    if (GH_TOKEN === undefined) delete process.env.GH_TOKEN; else process.env.GH_TOKEN = GH_TOKEN;
  }
});

test('native sign-in validates public repository and workflow permissions before accepting a session', async () => {
  const env = {}, token = 'ghp_fixture_token_for_native_test';
  let scopes = 'public_repo';
  const auth = nativeGithubAuth({ env, request: async (url, {headers,redirect}) => {
    assert.equal(url, 'https://api.github.com/user');
    assert.equal(redirect, 'error');
    assert.equal(headers.Authorization, 'Bearer ' + token);
    return Response.json({ id: 222, login: 'example-owner' }, {headers:{'x-oauth-scopes':scopes}});
  }});
  const initial = await auth.githubStatus();
  assert.equal(initial.status,'signed-out');
  assert.equal(new URL(initial.createUrl).origin, 'https://github.com');
  await assert.rejects(auth.githubToken(token), /workflow access/);
  assert.equal(env.GH_TOKEN,undefined);
  scopes = 'public_repo, workflow';
  const owner = await auth.githubToken(token);
  assert.equal(owner.login,'example-owner');
  assert.equal(env.GH_TOKEN, token);
  assert.deepEqual(await auth.githubStatus(),owner);
  assert.ok(!JSON.stringify(owner).includes(token));
});

function deviceFixture() {
  let clock = 0, issued = 0, polls = 0;
  const env = {}, responses = [];
  const auth = nativeGithubAuth({ clientId: 'test-client', env, now: () => clock, request: async (url, init) => {
    assert.equal(init.redirect, 'error');
    if (url.endsWith('/login/device/code')) {
      issued++;
      assert.equal(init.body.get('client_id'), 'test-client');
      assert.deepEqual(new Set(init.body.get('scope').split(' ')), new Set(['public_repo', 'workflow', 'read:user', 'user:email', 'read:org']));
      return Response.json({ device_code: 'private-device-code', user_code: 'WXYZ-1234', interval: 5, expires_in: 900, verification_uri: 'https://github.com/login/device' });
    }
    if (url.endsWith('/login/oauth/access_token')) {
      polls++;
      assert.equal(init.body.get('device_code'), 'private-device-code');
      assert.equal(init.body.get('grant_type'), 'urn:ietf:params:oauth:grant-type:device_code');
      assert.equal(init.body.has('client_secret'), false);
      return Response.json(responses.shift() || {error:'authorization_pending'});
    }
    assert.equal(url,'https://api.github.com/user');
    assert.equal(init.headers.Authorization,'Bearer granted-session-token');
    return Response.json({id:1, login:'studio'}, {headers:{'x-oauth-scopes':'public_repo, workflow, read:org, user:email, read:user'}});
  }});
  return { auth, env, responses, advance: ms => { clock += ms; }, counts: () => [issued, polls] };
}

test('browser approval is the default, waits for GitHub and returns only the verified identity', async () => {
  const { auth, env, responses, advance, counts } = deviceFixture();
  assert.equal((await auth.githubStatus()).status,'signed-out');
  const [prompt, same] = await Promise.all([auth.connectGithub(), auth.connectGithub()]);
  assert.deepEqual(prompt,same);
  assert.equal(auth.githubApprovalPending(),true);
  assert.equal(prompt.verificationUrl,'https://github.com/login/device');
  assert.equal(prompt.userCode,'WXYZ-1234');
  assert.ok(!JSON.stringify(prompt).includes('private-device-code'));
  await auth.githubStatus();
  assert.deepEqual(counts(),[1,0]);
  advance(5000); responses.push({error:'slow_down',interval:14});
  assert.equal((await auth.githubStatus()).pollAfterMs,14000);
  advance(13999); await auth.githubStatus();
  assert.deepEqual(counts(),[1,1]);
  advance(1); responses.push({access_token:'granted-session-token',expires_in:30});
  const [owner, again] = await Promise.all([auth.githubStatus(),auth.githubStatus()]);
  assert.equal(owner.login,'studio');
  assert.equal(auth.githubApprovalPending(),false);
  assert.deepEqual(owner,again);
  assert.ok(!JSON.stringify(owner).includes('granted-session-token'));
  assert.equal(env.GH_TOKEN,'granted-session-token');
  assert.deepEqual(counts(),[1,2]);
  advance(30000);
  assert.equal((await auth.githubStatus()).status,'signed-out');
  assert.equal(env.GH_TOKEN,undefined);
});

test('a declined or expired approval can be restarted without a token', async () => {
  const {auth, env, responses, advance, counts} = deviceFixture();
  await auth.connectGithub(); advance(5000); responses.push({error:'access_denied'});
  assert.match((await auth.githubStatus()).message,/declined/);
  assert.equal((await auth.connectGithub()).status,'pending');
  advance(900000);
  assert.match((await auth.githubStatus()).message,/expired/);
  assert.equal((await auth.connectGithub()).status,'pending');
  assert.deepEqual(counts(),[3,1]);
  assert.equal(env.GH_TOKEN,undefined);
});
