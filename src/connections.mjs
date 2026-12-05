import { randomBytes, createHash, createPrivateKey, sign } from 'node:crypto';
import { spawn } from 'node:child_process';
import { cloudflareLogin, hostedCloudflareLogin, cloudflareAccounts } from './cloudflare-login.mjs';
import { nativeGithubAuth } from './native-auth.mjs';
import { api } from './transport.mjs';
import { ghApi as ghPublic } from './projects.mjs';

const rnd = () => randomBytes(32).toString('base64url');
const key = (s) => (s.owner + '/' + s.repo).toLowerCase();
const enc = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
export function openBrowser(url) {
  const [cmd, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
        : ['xdg-open', [url]];
  const child = spawn(cmd, args, {
    stdio: 'ignore',
    shell: false,
    detached: true,
  });
  child.on('error', () => {});
  child.unref();
}
async function nativeDeviceLogin(...args) {
  const { nativeCloudflareLogin } = await import('./native-cloudflare.mjs');
  return nativeCloudflareLogin(...args);
}
export function connections(getOrigin, { hosted = false, native = false, deviceLogin = native ? nativeDeviceLogin : hostedCloudflareLogin } = {}) {
  const pending = new Map(),
    granted = new Map(),
    publishing = new Map();
  const cloudflare = new Map();
  const deviceApprovals = new Map();
  const resendAttempts = new Map();
  let githubLogin, setupSession;
  const cloudflareAttempts = new Map();
  function remember(value) {
    for (const [k, p] of pending) if (p.until < Date.now()) pending.delete(k);
    const id = rnd();
    pending.set(id, { ...value, until: Date.now() + 15 * 60_000 });
    return id;
  }
  function take(id, kind) {
    const row = pending.get(id);
    if (!row || row.kind !== kind || row.until < Date.now())
      throw new Error(
        'Approval link expired. Start this connection again in the installer.',
      );
    pending.delete(id);
    return row;
  }
  async function clearResend(s) {
    const id = key(s);
    resendAttempts.delete(id);
    const value = granted.get(id);
    granted.delete(id);
    if (value) await revokeResend(value);
  }
  async function revokeResend(value) {
    await fetch('https://api.resend.com/oauth/revoke', {
      method: 'POST',
      body: new URLSearchParams({ token: value.token, client_id: value.client }),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  }
  function resendStatus(s) {
    const attempt = resendAttempts.get(key(s));
    if (!attempt) return { status: 'idle', message: 'Connect Resend to choose a sending domain.' };
    if (['pending', 'connected'].includes(attempt.status) && attempt.until <= Date.now()) {
      attempt.status = 'expired';
      granted.delete(key(s));
    }
    const messages = {
      pending: 'Waiting for approval in Resend.',
      connected: 'Resend connected.',
      denied: 'Resend approval was declined. You can connect again or use a setup key.',
      expired: 'Resend access expired. Connect again to continue.',
      failed: 'Resend could not finish the connection. Start a new approval.',
    };
    return {
      status: attempt.status,
      message: messages[attempt.status],
      expiresAt: attempt.until,
      ...(attempt.status === 'pending' && attempt.url ? { url: attempt.url } : {}),
    };
  }
  async function connectResend(s) {
    // A late approval from an earlier account selection must never restore its grant.
    await clearResend(s);
    const attempt = { status: 'pending', until: Date.now() + 15 * 60_000 };
    resendAttempts.set(key(s), attempt);
    const redirect = getOrigin() + '/oauth/resend';
    const client = await api('https://api.resend.com/oauth/register', {
      method: 'POST',
      json: {
        client_name: 'Dust Wave Installer',
        redirect_uris: [redirect],
        grant_types: ['authorization_code'],
        response_types: ['code'],
        scope: 'full_access',
        token_endpoint_auth_method: 'none',
      },
    }).catch((error) => {
      attempt.status = 'failed';
      throw error;
    });
    if (!client?.client_id) {
      attempt.status = 'failed';
      throw Error('Resend did not register the connection. Start a new approval.');
    }
    if (resendAttempts.get(key(s)) !== attempt)
      throw Error('A newer Resend connection was started. Use the latest approval link.');
    const verifier = rnd();
    const state = remember({
      kind: 'resend',
      attempt,
      s,
      client: client.client_id,
      verifier,
    });
    const params = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: redirect,
      response_type: 'code',
      scope: 'full_access',
      state,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    });
    attempt.url = 'https://api.resend.com/oauth/authorize?' + params;
    return {
      ...resendStatus(s),
      message: 'Approve one setup session in Resend, then return here.',
    };
  }
  async function githubManifest(s) {
    const githubUser = await ghPublic('users/' + s.owner);
    const prefix =
      githubUser.type === 'Organization'
        ? 'organizations/' + s.owner + '/settings/apps/new'
        : 'settings/apps/new';
    const nonce = remember({ kind: 'form', s, prefix });
    return {
      url: getOrigin() + '/connect/github/' + nonce,
      message: 'Open GitHub to register a publishing app for this repository.',
    };
  }
  async function callback(url) {
    if (url.pathname.startsWith('/connect/github/')) {
      const { s, prefix } = take(url.pathname.split('/').at(-1), 'form');
      const state = remember({ kind: 'github', s });
      const manifest = {
        name: ('Publish ' + s.repo + ' ' + rnd().slice(0, 5)).slice(0, 34),
        url: s.siteUrl,
        redirect_url: getOrigin() + '/oauth/github',
        public: false,
        default_permissions: { contents: 'write', actions: 'read' },
        hook_attributes: { active: false },
      };
      return {
        html:
          '<h1>Register your publishing app</h1><p>GitHub will ask you to create this app. Install it on the repository you selected.</p><form method="post" action="https://github.com/' +
          prefix +
          '?state=' +
          state +
          '"><input type="hidden" name="manifest" value="' +
          escapeHtml(JSON.stringify(manifest)) +
          '"><button>Continue to GitHub</button></form>',
      };
    }
    const type = url.pathname === '/oauth/github' ? 'github' : 'resend';
    const r = take(url.searchParams.get('state'), type),
      code = url.searchParams.get('code');
    const validCode = code && /^[\w.-]+$/.test(code) && code.length <= 1500;
    if (type === 'resend') {
      if (resendAttempts.get(key(r.s)) !== r.attempt)
        throw Error(
          'A newer Resend connection was started. Return to the installer and use its latest approval link.',
        );
      if (resendStatus(r.s).status === 'expired')
        throw Error('Approval link expired. Start a new Resend connection.');
      if (url.searchParams.has('error') || !code) {
        r.attempt.status = url.searchParams.get('error') === 'access_denied' ? 'denied' : 'failed';
        return {
          html:
            '<h1>Resend connection incomplete</h1><p>' +
            resendStatus(r.s).message +
            ' Return to Dust Wave Installer.</p>',
        };
      }
      if (!validCode) r.attempt.status = 'failed';
    }
    if (!validCode)
      throw new Error(
        'The provider did not approve this connection. You can retry from the installer.',
      );
    if (type === 'github') {
      const client = await api(
        'https://api.github.com/app-manifests/' + encodeURIComponent(code) + '/conversions',
        {
          method: 'POST',
          headers: {
            'User-Agent': 'Dust-Wave-Installer',
            Accept: 'application/vnd.github+json',
          },
        },
      );
      if (
        client.owner?.login?.toLowerCase() !== r.s.owner.toLowerCase() ||
        !/^[a-z\d-]+$/.test(client.slug)
      )
        throw new Error('The publishing app belongs to a different GitHub owner.');
      publishing.set(key(r.s), { clientId: client.client_id, pem: client.pem, installApprovalUntil: Date.now() + 15 * 60_000 });
      return {
        html:
          '<h1>Choose your publishing repository</h1><p>On GitHub, select only ' +
          escapeHtml(r.s.repo) +
          '. Then return to the installer and deploy the Worker.</p><a href="https://github.com/apps/' +
          client.slug +
          '/installations/new">Install publishing app on GitHub</a>',
      };
    }
    const token = await api('https://api.resend.com/oauth/token', {
      method: 'POST',
      form: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: getOrigin() + '/oauth/resend',
        client_id: r.client,
        code_verifier: r.verifier,
      }),
    }).catch((error) => {
      r.attempt.status = 'failed';
      throw error;
    });
    if (!token.access_token) {
      r.attempt.status = 'failed';
      throw new Error('Resend did not return an authorization grant.');
    }
    const grant = { token: token.access_token, client: r.client };
    if (resendAttempts.get(key(r.s)) !== r.attempt || resendStatus(r.s).status === 'expired') {
      await revokeResend(grant);
      throw new Error('The Resend connection changed. Use the latest approval link.');
    }
    r.attempt.status = 'connected';
    const lifetime = Number(token.expires_in);
    r.attempt.until = Date.now() + Math.min(lifetime > 0 ? lifetime : 900, 900) * 1000;
    granted.set(key(r.s), grant);
    return {
      html: '<h1>Resend connected</h1><p>Return to Dust Wave Installer. It will show the sending domains available to this installation.</p>',
    };
  }
  async function githubKeys(s) {
    const g = publishing.get(key(s));
    if (!g) return {};
    const now = Math.floor(Date.now() / 1000);
    const unsigned =
      enc({ alg: 'RS256', typ: 'JWT' }) +
      '.' +
      enc({ iat: now - 60, exp: now + 300, iss: g.clientId });
    const jwt =
      unsigned +
      '.' +
      sign('RSA-SHA256', Buffer.from(unsigned), g.pem).toString('base64url');
    const install = await api(
      'https://api.github.com/repos/' +
        s.owner +
        '/' +
        s.repo +
        '/installation',
      { key: jwt, headers: { 'User-Agent': 'Dust-Wave-Installer' } },
    );
    if (install.account?.login?.toLowerCase() !== s.owner.toLowerCase())
      throw new Error(
        'The publishing app is not installed on the selected repository.',
      );
    delete g.installApprovalUntil;
    return {
      githubClientId: g.clientId,
      githubInstallationId: String(install.id),
      githubPrivateKey: createPrivateKey(g.pem)
        .export({ type: 'pkcs8', format: 'pem' })
        .toString(),
    };
  }
  function connectGithub() {
    if (!githubLogin || githubLogin.done) {
      const job = {
        message: 'Opening GitHub device authorization.',
        done: false,
      };
      githubLogin = job;
      const child = spawn(
        process.env.DUST_WAVE_GH || 'gh',
        [
          'auth',
          'login',
          '--hostname',
          'github.com',
          '--git-protocol',
          'https',
          '--scopes',
          'workflow,read:user,user:email',
          '--web',
        ],
        { stdio: ['ignore', 'pipe', 'pipe'], shell: false },
      );
      let notify;
      job.ready = new Promise((resolve) => {
        notify = resolve;
      });
      let tail = '';
      const observe = (buf) => {
        // A device code can be split across output chunks.
        tail = (tail + buf.toString()).slice(-1024);
        const code = tail.match(/\b[A-Z\d]{4}-[A-Z\d]{4}\b/);
        if (code) {
          job.message =
            'Enter ' +
            code[0] +
            ' on GitHub, then check your GitHub connection.';
          notify();
        }
      };
      child.stdout.on('data', observe);
      child.stderr.on('data', observe);
      child.on('error', () => {
        job.message = native ? 'Reopen Dust Wave Installer and try signing in again.' : 'Install GitHub CLI and try connecting again.';
        job.done = true;
        notify();
      });
      child.on('close', (code) => {
        if (!job.done)
          job.message = code
            ? 'GitHub login did not complete.'
            : 'GitHub login complete.';
        job.done = true;
        notify();
      });
      const timeout = setTimeout(() => child.kill(), 300000);
      timeout.unref();
      child.on('close', () => clearTimeout(timeout));
    }
    const job = githubLogin;
    return Promise.race([
      job.ready,
      new Promise((resolve) => {
        const timer = setTimeout(resolve, 6000);
        timer.unref();
      }),
    ]).then(() => ({
      message: job.message,
      links: [
        {
          label: 'Open GitHub device authorization',
          url: 'https://github.com/login/device',
        },
      ],
    }));
  }
  function cloudflareDeviceApproval(target, product) {
    let job = deviceApprovals.get(target);
    if (!job) {
      const controller = new AbortController();
      const ready = Promise.withResolvers();
      job = { id: rnd(), controller, ready: ready.promise, response: { pendingApproval: true, message: 'Preparing Cloudflare approval. Check the connection in a moment.' } };
      deviceApprovals.set(target, job);
      deviceLogin(prompt => { job.response = prompt; ready.resolve(); }, controller.signal, product)
        .then(session => { job.session = session; }, error => { job.error = error; })
        .finally(() => ready.resolve());
    }
    return job;
  }
  async function connectCloudflare(s, suppliedKey, { approvalId, product = s?.product } = {}) {
    const target = s ? key(s) : '';
    if (approvalId !== undefined && (!approvalId || deviceApprovals.get(target)?.id !== approvalId))
      throw Error('This Cloudflare approval has ended. Sign in again.');
    const attempt = Symbol();
    cloudflareAttempts.set(target, attempt);
    if (s) cloudflare.delete(target);
    else setupSession = undefined;
    let session;
    if ((hosted || native) && !suppliedKey) {
      if (native && approvalId === undefined) {
        deviceApprovals.get(target)?.controller.abort();
        deviceApprovals.delete(target);
      }
      const job = cloudflareDeviceApproval(target, product);
      let timer;
      try {
        await Promise.race([job.ready, new Promise(resolve => { timer = setTimeout(resolve, 5000); })]);
      } finally {
        clearTimeout(timer);
      }
      if (deviceApprovals.get(target) !== job)
        throw new Error('A newer Cloudflare connection was started. Check that connection.');
      if (!job.error && !job.session) return { ...job.response, approvalId: job.id };
      deviceApprovals.delete(target);
      if (job.error) throw job.error;
      session = { ...job.session, browserApproval: true };
    } else {
      deviceApprovals.get(target)?.controller.abort();
      deviceApprovals.delete(target);
      session = suppliedKey
        ? { token: suppliedKey, accounts: await cloudflareAccounts(suppliedKey) }
        : await cloudflareLogin();
    }
    if (cloudflareAttempts.get(target) !== attempt)
      throw new Error('A newer Cloudflare connection was started. Select an account from that connection.');
    if (s) cloudflare.set(target, session);
    else setupSession = session;
    return {
      message: 'Connected. Select the Cloudflare account for this installation.',
      accounts: session.accounts,
    };
  }
  function selectSetupAccount(accountId) {
    if (!setupSession?.accounts.some((a) => a.id === accountId))
      throw new Error(
        'Connect Cloudflare and select an account from this session.',
      );
    return { token: setupSession.token, accounts: [{ id: accountId }], ...(setupSession.browserApproval && { browserApproval: true }) };
  }
  return {
    connectCloudflare,
    hasPendingApproval() {
      const now = Date.now();
      return [...pending.values()].some(p => p.until > now && (
        p.kind !== 'resend' || (resendAttempts.get(key(p.s)) === p.attempt && p.attempt.status === 'pending' && p.attempt.until > now)
      )) || [...deviceApprovals.values()].some(job => !job.error && !job.session)
        || [...publishing.values()].some(app => app.installApprovalUntil > now);
    },
    stopApprovals: () => {
      for (const job of deviceApprovals.values()) job.controller.abort();
      deviceApprovals.clear();
    },
    selectSetupAccount,
    linkSetupAccount: (s, session) => cloudflare.set(key(s), session),
    cloudflareKey: (s, accountId) => {
      const session = cloudflare.get(key(s));
      if (
        session &&
        accountId &&
        !session.accounts.some((a) => a.id === accountId)
      )
        throw new Error(
          'Choose the Cloudflare account connected to this installation or reconnect.',
        );
      return session?.token;
    },
    connectResend,
    resendStatus,
    githubManifest,
    githubKeys,
    callback,
    ...(native ? nativeGithubAuth() : { connectGithub }),
    resendKey: (s) => resendStatus(s).status === 'connected' ? granted.get(key(s))?.token : undefined,
    forget: async (s) => {
      publishing.delete(key(s));
      await clearResend(s);
    },
  };
}
function escapeHtml(s) {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;');
}
