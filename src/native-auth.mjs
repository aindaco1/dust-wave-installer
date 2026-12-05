const scopes = ['public_repo', 'workflow', 'read:user', 'user:email', 'read:org'];
const tokenUrl = new URL('https://github.com/settings/tokens/new');
tokenUrl.search = new URLSearchParams({ description: 'Dust Wave Installer', scopes: scopes.join(',') });
const tokenStep = { status: 'token-required', createUrl: tokenUrl.href, message: 'Create a short-lived token on GitHub and paste it here.' };

export function nativeGithubAuth({ clientId = process.env.DUST_WAVE_GITHUB_CLIENT_ID, request = fetch, env = process.env } = {}) {
  let identity, approval;
  async function accept(value) {
    const token = String(value || '').trim();
    if (!/^[A-Za-z0-9_]{15,512}$/.test(token)) throw Error('Paste the complete GitHub access token.');
    const res = await request('https://api.github.com/user', {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'User-Agent': 'Dust-Wave-Installer' },
      redirect: 'error', signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) { await res.body?.cancel(); throw Error('GitHub could not verify that token. Check its expiry and permissions.'); }
    const granted = new Set((res.headers.get('x-oauth-scopes') || '').split(',').map(s => s.trim()));
    if (!(granted.has('public_repo') || granted.has('repo')) || !granted.has('workflow'))
      throw Error('Create a GitHub token with public repository and workflow access using the link in the installer.');
    const owner = await res.json();
    if (!Number.isSafeInteger(owner.id) || !/^[\w-]{1,39}$/.test(owner.login || '')) throw Error('GitHub could not confirm your account.');
    env.GH_TOKEN = token;
    approval = undefined;
    identity = { status: 'connected', login: owner.login, message: 'Signed in to GitHub as ' + owner.login + '.' };
    return identity;
  }
  async function device(path, params) {
    const res = await request('https://github.com/' + path, { method: 'POST', body: new URLSearchParams(params),
      redirect: 'error', signal: AbortSignal.timeout(20000), headers: { Accept: 'application/json' } });
    if (!res.ok) { await res.body?.cancel(); throw Error('GitHub could not start device authorization. Try the token option.'); }
    return res.json();
  }
  async function connect() {
    if (!clientId) return tokenStep;
    if (approval && Date.now() < approval.until) return approval.prompt;
    const res = await device('login/device/code', { client_id: clientId, scope: scopes.join(' ') });
    if (!res.device_code || !res.user_code || res.verification_uri !== 'https://github.com/login/device')
      throw Error('GitHub did not enable device authorization. Use the GitHub token option.');
    const interval = Math.max(5, Number(res.interval) || 5) * 1000;
    const prompt = { status: 'pending', message: 'Enter ' + res.user_code + ' on GitHub, then check your connection.',
      links: [{ label: 'Open GitHub device authorization', url: res.verification_uri }], createUrl: tokenStep.createUrl };
    approval = { code: res.device_code, until: Date.now() + Math.min(900, Number(res.expires_in) || 900) * 1000, interval, next: Date.now() + interval, prompt };
    return prompt;
  }
  async function status() {
    if (identity) return identity;
    if (!clientId) return tokenStep;
    if (!approval || Date.now() >= approval.until) return { status: 'signed-out', createUrl: tokenStep.createUrl };
    if (Date.now() < approval.next) return approval.prompt;
    approval.next = Date.now() + approval.interval;
    const res = await device('login/oauth/access_token', { client_id: clientId, device_code: approval.code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
    if (res.access_token) return accept(res.access_token);
    if (res.error === 'slow_down') { approval.interval += 5000; approval.next = Date.now() + approval.interval; }
    else if (res.error !== 'authorization_pending') { approval = undefined; return { status: 'signed-out', message: 'Start a new GitHub approval.', createUrl: tokenStep.createUrl }; }
    return approval.prompt;
  }
  return { connectGithub: connect, githubStatus: status, githubToken: accept };
}
