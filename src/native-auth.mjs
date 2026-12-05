const scopes = ['public_repo', 'workflow', 'read:user', 'user:email', 'read:org'];
// Public identifier of Dust Wave Installer's registered GitHub OAuth application.
const installerClientId = 'Ov23liP74DpyIlG2hQy6';
const deviceUrl = 'https://github.com/login/device';
const tokenUrl = new URL('https://github.com/settings/tokens/new');
tokenUrl.search = new URLSearchParams({ description: 'Dust Wave Installer', scopes: scopes.join(',') });

export function nativeGithubAuth({ clientId = installerClientId, request = fetch, env = process.env, now = Date.now } = {}) {
  let identity, expiresAt, approval, starting;
  const signedOut = (message) => ({ status: 'signed-out', createUrl: tokenUrl.href, ...(message && { message }) });
  function connected() {
    if (identity && now() >= expiresAt) {
      delete env.GH_TOKEN;
      identity = undefined;
    }
    return identity;
  }
  async function accept(token, { session, expiresIn } = {}) {
    const res = await request('https://api.github.com/user', {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'User-Agent': 'Dust-Wave-Installer' },
      redirect: 'error', signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) { await res.body?.cancel(); throw Error('GitHub could not verify the account. Sign in again.'); }
    const granted = new Set((res.headers.get('x-oauth-scopes') || '').split(',').map(s => s.trim()));
    if (!(granted.has('public_repo') || granted.has('repo')) || !granted.has('workflow'))
      throw Error('Approve public repository and workflow access on GitHub to continue.');
    const owner = await res.json();
    if (!Number.isSafeInteger(owner.id) || !/^[\w-]{1,39}$/.test(owner.login || '')) throw Error('GitHub could not confirm your account.');
    if (session && session !== approval) return connected() || signedOut();
    env.GH_TOKEN = token;
    approval = undefined;
    expiresAt = Number.isFinite(expiresIn) ? now() + expiresIn * 1000 : Infinity;
    identity = { status: 'connected', login: owner.login, message: 'Signed in to GitHub as ' + owner.login + '.' };
    return identity;
  }
  async function device(path, params) {
    const res = await request('https://github.com/' + path, { method: 'POST', body: new URLSearchParams(params),
      redirect: 'error', signal: AbortSignal.timeout(20000), headers: { Accept: 'application/json' } });
    if (!res.ok && res.status !== 400) { await res.body?.cancel(); throw Error('GitHub could not be reached. Try again.'); }
    return res.json();
  }
  function pending(session) {
    return { status: 'pending', userCode: session.userCode, verificationUrl: deviceUrl,
      pollAfterMs: Math.max(1000, session.next - now()) };
  }
  async function start() {
    const res = await device('login/device/code', { client_id: clientId, scope: scopes.join(' ') });
    if (!res.device_code || !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(res.user_code) || res.verification_uri !== deviceUrl)
      throw Error('GitHub could not start sign-in for Dust Wave Installer. Try again.');
    if (connected()) return identity;
    const interval = Math.max(5, Number(res.interval) || 5) * 1000;
    approval = { code: res.device_code, userCode: res.user_code, until: now() + Math.min(900, Number(res.expires_in) || 900) * 1000, interval, next: now() + interval };
    return pending(approval);
  }
  async function connect() {
    if (connected()) return identity;
    if (approval && now() < approval.until) return pending(approval);
    starting ??= start().finally(() => { starting = undefined; });
    return starting;
  }
  async function poll(session) {
    session.next = now() + session.interval;
    const res = await device('login/oauth/access_token', { client_id: clientId, device_code: session.code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
    if (session !== approval) return connected() || signedOut();
    if (res.access_token) {
      try { return await accept(res.access_token, { session, expiresIn: res.expires_in }); }
      finally { if (session === approval) approval = undefined; }
    }
    if (res.error === 'slow_down') {
      session.interval = Math.max(session.interval + 5000, (Number(res.interval) || 0) * 1000);
      session.next = now() + session.interval;
    } else if (res.error !== 'authorization_pending') {
      approval = undefined;
      return signedOut(res.error === 'access_denied' ? 'You declined access on GitHub. Sign in again whenever you’re ready.' :
        'The GitHub approval ended. Sign in again to get a new code.');
    }
    return pending(session);
  }
  async function status() {
    if (connected()) return identity;
    const session = approval;
    if (!session) return signedOut();
    if (now() >= session.until) {
      approval = undefined;
      return signedOut('Your GitHub code expired. Sign in again to get a new one.');
    }
    if (session.checking) return session.checking;
    if (now() < session.next) return pending(session);
    session.checking = poll(session).finally(() => { session.checking = undefined; });
    return session.checking;
  }
  function githubToken(value) {
    const token = String(value || '').trim();
    if (!/^[A-Za-z0-9_]{15,512}$/.test(token)) throw Error('Enter the complete GitHub access token.');
    return accept(token);
  }
  return { connectGithub: connect, githubStatus: status, githubToken, githubApprovalPending: () => Boolean(starting || (approval && now() < approval.until)) };
}
