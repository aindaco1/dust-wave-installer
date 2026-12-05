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
  const auth = nativeGithubAuth({ clientId: '', env, request: async (url, {headers,redirect}) => {
    assert.equal(url, 'https://api.github.com/user');
    assert.equal(redirect, 'error');
    assert.equal(headers.Authorization, 'Bearer ' + token);
    return Response.json({ id: 222, login: 'example-owner' }, {headers:{'x-oauth-scopes':scopes}});
  }});
  const initial = await auth.githubStatus();
  assert.equal(initial.status,'token-required');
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
