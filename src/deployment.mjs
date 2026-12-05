import { randomBytes, createPrivateKey } from 'node:crypto';
import { mkdtemp, rm, readFile, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { toolkitNpm as npm, wranglerCli } from './cloudflare-login.mjs';
import { tmpdir } from 'node:os';
import { api } from './transport.mjs';
import {
  cfConnection,
  installState,
  emailDomain,
  deployedRevision,
  ownsWorker,
  workerSettings,
} from './providers.mjs';
import { git, jsonFile, run } from './runtime.mjs';
import { prepareSampleBucket, installSampleDownload } from './store-sample.mjs';
import { installationId, recipeFor } from './catalog.mjs';
import { render, tree, receiptPath, changedPaths } from './projects.mjs';

const cleanSecret = (v, name) => {
  if (typeof v !== 'string' || !v.trim() || v.length > 16384)
    throw new Error('Enter ' + name + ' before deployment.');
  return v.trim();
};
const sendAddress = (v) => {
  if (!/^[a-z\d._%+-]+@[a-z\d.-]+\.[a-z]{2,}$/i.test(v || ''))
    throw new Error('Enter a verified sender email address.');
  return v;
};
const stagedSenders = new Map();
const nonce = () => randomBytes(32).toString('hex');
const exists = (path) =>
  access(path).then(
    () => true,
    () => false,
  );

async function preflightHostname(s, c, accountId) {
  const host = new URL(s.workerUrl).hostname;
  if (host.endsWith('.workers.dev')) {
    const r = await api(c.base + '/workers/subdomain', { key: c.key });
    if (host !== s.workerName + '.' + r.result.subdomain + '.workers.dev')
      throw new Error(
        'The Worker URL must match the selected Worker name and account subdomain.',
      );
  } else {
    const rows = await api(
      c.base + '/workers/domains?hostname=' + encodeURIComponent(host),
      { key: c.key },
    );
    if (
      rows.result.some((r) => r.hostname === host && r.service !== s.workerName)
    )
      throw new Error(
        'This hostname belongs to another Worker. Choose a new hostname.',
      );
    if (!rows.result.some((r) => r.hostname === host)) {
      let suffix = host;
      while (suffix.includes('.')) {
        const zones = await api(
          'https://api.cloudflare.com/client/v4/zones?account.id=' +
            accountId +
            '&name=' +
            suffix,
          { key: c.key },
        );
        if (zones.result.length) {
          const dns = await api(
            'https://api.cloudflare.com/client/v4/zones/' +
              zones.result[0].id +
              '/dns_records?name=' +
              host,
            { key: c.key },
          );
          if (dns.result.some((r) => ['A', 'AAAA', 'CNAME'].includes(r.type)))
            throw new Error(
              'An existing DNS record serves the Worker hostname. Choose an unused hostname.',
            );
          return;
        }
        suffix = suffix.slice(suffix.indexOf('.') + 1);
      }
      throw new Error(
        'The Worker hostname needs a DNS zone in the selected Cloudflare account.',
      );
    }
  }
}
async function database(c, s, state) {
  const url = c.base + '/d1/database',
    name = s.workerName + '-sessions';
  const list = await api(url + '?name=' + encodeURIComponent(name), {
    key: c.key,
  });
  let row = list.result.find((r) => r.name === name);
  if (row && row.uuid !== state.data.db)
    throw new Error(
      'A database with this name already exists and its ID has not been recorded for this installation. Review it in Cloudflare before binding it.',
    );
  if (!row) {
    if (state.data.db)
      throw new Error(
        'The session database was removed. Review recovery before replacing it.',
      );
    state.data.creatingDb = true;
    await state.save(state.data);
    row = (await api(url, { method: 'POST', key: c.key, json: { name } }))
      .result;
  }
  state.data.db = row.uuid;
  delete state.data.creatingDb;
  await state.save(state.data);
  return row.uuid;
}
async function proveFresh(s, dir) {
  const url = 'https://github.com/' + s.owner + '/' + s.repo + '.git';
  const current = (await git(dir, 'rev-parse', 'HEAD')).trim();
  if ((await git(dir, 'status', '--porcelain')).trim())
    throw new Error(
      'The local installation has edits. Commit them and use the product’s deployment instructions.',
    );
  const origin = (await git(dir, 'remote', 'get-url', 'origin')).trim();
  if (origin !== url)
    throw new Error(
      'Publish this installation to its selected GitHub repository first.',
    );
  if (
    (await git(dir, 'ls-remote', 'origin', 'refs/heads/main')).split(
      /\s/,
    )[0] !== current
  )
    throw new Error(
      'Your GitHub copy changed. Review it before continuing setup.',
    );
  return current;
}
async function recordConfig(stage, dir, s, head) {
  const installed = await tree(dir),
    next = await tree(stage);
  const changes = changedPaths(installed, next);
  if (!changes.length) return head;
  const allowed = new Set([
    receiptPath,
    'worker/wrangler.jsonc',
    'wrangler.jsonc',
    '_config.yml',
  ]);
  if (changes.some((file) => !allowed.has(file)))
    throw new Error(
      'Your starter files differ from the reviewed initial install. Use the product’s deployment instructions.',
    );
  const root = (await git(stage, 'rev-parse', 'HEAD^{tree}')).trim();
  await git(dir, 'fetch', '--no-tags', stage, 'HEAD');
  const commit = (
    await git(
      dir,
      'commit-tree',
      root,
      '-p',
      head,
      '-m',
      'Configure installation bindings and public site keys',
    )
  ).trim();
  await git(dir, 'push', 'origin', commit + ':refs/heads/main');
  await git(dir, 'merge', '--ff-only', commit);
  return commit;
}
async function build(stage, s) {
  await git(
    stage,
    'submodule',
    'update',
    '--init',
    '--recursive',
    '--depth',
    '1',
  );
  if (['pool', 'store'].includes(s.product)) {
    await npm(stage, ['ci', '--prefix', 'worker', '--no-audit', '--no-fund']);
    await run(process.execPath, ['scripts/prepare-worker.mjs'], { cwd: stage });
    return join(stage, 'worker/wrangler.deploy.json');
  }
  await npm(stage, ['ci', '--no-audit', '--no-fund']);
  if (s.product === 'scheduler') {
    await run('ruby', ['-S', 'bundle', 'install'], {
      cwd: stage,
      env: { BUNDLE_PATH: join(stage, 'vendor/bundle') },
    });
    await run(process.execPath, ['scripts/build.mjs'], {
      cwd: stage,
      env: { BUNDLE_PATH: join(stage, 'vendor/bundle') },
    });
    return join(stage, 'wrangler.jsonc');
  }
  return join(stage, 'worker/wrangler.jsonc');
}
export async function deploy(i, s, dir, conn) {
  const c = cfConnection(i),
    rc = await recipeFor(s.product),
    state = await installState(s);
  const head = await proveFresh(s, dir);
  const baseline = await mkdtemp(join(tmpdir(), 'dw-initial-'));
  try {
    const receipt = await jsonFile(join(dir, receiptPath));
    const regenerated = await render(
      rc,
      { ...s, ...receipt.settings },
      baseline,
    );
    if (
      regenerated.baseline !== receipt.baseline ||
      changedPaths(await tree(dir), await tree(baseline)).length
    ) {
      throw new Error(
        'Your repository has changed since initial setup. Use its deployment workflow to preserve those edits.',
      );
    }
  } finally {
    await rm(baseline, { recursive: true, force: true });
  }
  if (state.data.account && state.data.account !== i.accountId)
    throw new Error(
      'Select the Cloudflare account originally used for this installation.',
    );
  await preflightHostname(s, c, i.accountId);
  const id = installationId(s);
  const live = await workerSettings(s, c);
  if (live && !ownsWorker(s, live))
    throw new Error(
      'Another Worker already uses this name. Choose a new Worker name.',
    );
  if (
    live &&
    state.data.deployed &&
    state.data.deployed !== (await deployedRevision(c, s.workerName))
  )
    throw new Error(
      'Cloudflare reports a later Worker change. Review it before redeployment.',
    );
  const email = sendAddress(i.emailFrom),
    secrets = { EMAIL_FROM: email },
    settings = { ...s };
  const oldSecrets = new Set(
    (live?.bindings || [])
      .filter((b) => b.type === 'secret_text')
      .map((b) => b.name),
  );
  const addRandom = (name) => {
    if (!oldSecrets.has(name)) secrets[name] = nonce();
  };
  const createSender = !i.resendKey && !oldSecrets.has('RESEND_API_KEY');
  if (i.resendKey)
    secrets.RESEND_API_KEY = cleanSecret(
      i.resendKey,
      'the sending-only Resend key',
    );
  if (createSender && !conn.resendKey(s))
    throw new Error(
      'Connect Resend or provide a sending-only key for this Worker.',
    );
  const senderSession = i.accountId + '/' + s.workerName;
  if (
    createSender &&
    state.data.senderKeyId &&
    !stagedSenders.has(senderSession)
  )
    throw new Error(
      'A sending key was issued during an earlier setup. Supply a sending-only key from Resend to finish this Worker.',
    );
  const commerce = ['pool', 'store'].includes(s.product);
  if (s.product === 'portfolio') {
    const g = i.githubPrivateKey ? i : await conn.githubKeys(s);
    secrets.EDITOR_EMAILS = s.adminEmail;
    secrets.GITHUB_APP_CLIENT_ID = cleanSecret(
      g.githubClientId,
      'the publishing app client ID',
    );
    secrets.GITHUB_APP_INSTALLATION_ID = cleanSecret(
      g.githubInstallationId,
      'the publishing app installation ID',
    );
    try {
      secrets.GITHUB_APP_PRIVATE_KEY = createPrivateKey(
        cleanSecret(g.githubPrivateKey, 'the publishing app private key'),
      )
        .export({ type: 'pkcs8', format: 'pem' })
        .toString();
    } catch {
      throw new Error(
        'Enter a valid publishing app private key or connect the app in GitHub.',
      );
    }
  } else {
    settings.turnstileSiteKey = cleanSecret(
      i.siteKey,
      'the public Turnstile site key',
    );
    if (!/^[\w-]{8,128}$/.test(settings.turnstileSiteKey))
      throw new Error('Check the public Turnstile site key.');
    secrets.TURNSTILE_SECRET_KEY = cleanSecret(
      i.turnstileSecret,
      'the Turnstile secret',
    );
    if (commerce) {
      if (
        !/^pk_test_[a-z\d_]+$/i.test(i.publishableKey || '') ||
        !/^(sk|rk)_test_/.test(i.stripeKey || '')
      )
        throw new Error(
          'Enter sandbox Stripe keys to set up the test storefront.',
        );
      settings.stripePublishableKey = i.publishableKey;
      Object.assign(secrets, {
        STRIPE_SECRET_KEY_TEST: i.stripeKey,
        ADMIN_BOOTSTRAP_EMAILS: s.adminEmail,
        SUPPORT_EMAIL: email,
        UPDATES_EMAIL_FROM: email,
        [s.product === 'store' ? 'ORDERS_EMAIL_FROM' : 'PLEDGES_EMAIL_FROM']:
          email,
        GITHUB_TOKEN: cleanSecret(
          i.publishingToken,
          'a publishing token for this repository',
        ),
      });
      for (const n of [
        'ADMIN_SESSION_SECRET',
        'ADMIN_SECRET',
        'CHECKOUT_INTENT_SECRET',
        'MAGIC_LINK_SECRET',
        ...(s.product === 'store' ? ['STORE_DOWNLOAD_SECRET'] : []),
      ])
        addRandom(n);
    } else {
      Object.assign(secrets, {
        ADMIN_EMAIL: s.adminEmail,
        GOOGLE_CLIENT_ID: cleanSecret(
          i.googleClientId,
          'the Google OAuth client ID',
        ),
        GOOGLE_CLIENT_SECRET: cleanSecret(
          i.googleClientSecret,
          'the Google OAuth client secret',
        ),
      });
      addRandom('SESSION_SECRET');
      addRandom('ENCRYPTION_KEY');
    }
  }
  state.data.account = i.accountId;
  await state.save(state.data);
  if (s.product === 'portfolio')
    settings.databaseId = await database(c, s, state);
  const stage = await mkdtemp(join(tmpdir(), 'dw-deploy-'));
  const secure = await mkdtemp(join(tmpdir(), 'dw-secrets-'));
  try {
    await render(rc, settings, stage);
    // Persist public bindings through a normal fast-forward commit, before builds create ignored files.
    await recordConfig(stage, dir, s, head);
    const config = await build(stage, s),
      cli = await wranglerCli();
    const spec = JSON.parse(await readFile(config, 'utf8'));
    if (s.product === 'store') {
      const bucket = await prepareSampleBucket(c, s, state);
      if (
        !spec.r2_buckets?.some(
          (b) => b.binding === 'STORE_DOWNLOADS' && b.bucket_name === bucket,
        )
      )
        throw new Error(
          'The prepared Store configuration uses a different downloads bucket.',
        );
    }
    spec.vars = { ...spec.vars, DUST_WAVE_INSTALL_ID: id };
    spec.account_id = i.accountId;
    await writeFile(config, JSON.stringify(spec, null, 2));
    const env = {
      CLOUDFLARE_API_TOKEN: c.key,
      CLOUDFLARE_ACCOUNT_ID: i.accountId,
      WRANGLER_SEND_METRICS: 'false',
      CI: 'true',
    };
    if (s.product === 'portfolio')
      await run(
        process.execPath,
        [
          cli,
          'd1',
          'migrations',
          'apply',
          'DB',
          '--remote',
          '--config',
          config,
        ],
        { cwd: stage, env },
      );
    if (createSender && stagedSenders.has(senderSession))
      secrets.RESEND_API_KEY = stagedSenders.get(senderSession);
    else if (createSender) {
      const setupKey = conn.resendKey(s),
        domain = email.split('@')[1];
      const info = await emailDomain(
        { domain },
        { key: setupKey, action: 'lookup' },
      );
      if (info.status !== 'verified')
        throw new Error('Verify the Resend sender domain before deploying.');
      const row = await api('https://api.resend.com/api-keys', {
        key: setupKey,
        method: 'POST',
        json: {
          name: s.workerName + ' sender',
          permission: 'sending_access',
          domain_id: info.id,
        },
      });
      secrets.RESEND_API_KEY = cleanSecret(
        row.token,
        'the new Resend sending key',
      );
      stagedSenders.set(senderSession, secrets.RESEND_API_KEY);
      state.data.senderKeyId = row.id;
      await state.save(state.data);
    }
    const file = join(secure, 'secrets.json');
    await writeFile(file, JSON.stringify(secrets), { mode: 0o600 });
    await run(
      process.execPath,
      [cli, 'deploy', '--config', config, '--secrets-file', file],
      { cwd: stage, env, timeout: 600000 },
    );
    if (!ownsWorker(s, await workerSettings(s, c)))
      throw new Error(
        'Upload finished, but the Worker ownership check is pending. Check Cloudflare before retrying.',
      );
    state.data.worker = s.workerName;
    state.data.deployed = await deployedRevision(c, s.workerName);
    await state.save(state.data);
    stagedSenders.delete(senderSession);
    await conn.forget(s);
    const sample = await installSampleDownload(c, s, state, stage);
    return {
      message:
        'Worker deployment verified in Cloudflare. ' +
        (sample?.message || 'Open the app and complete its owner-side checks.'),
      links: [
        { label: 'Open site', url: s.siteUrl },
        { label: 'Open admin', url: s.siteUrl + '/admin/' },
        ...(sample?.links || []),
      ],
    };
  } finally {
    await rm(secure, { recursive: true, force: true });
    await rm(stage, { recursive: true, force: true });
  }
}
