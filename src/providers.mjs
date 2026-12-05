import { createHash } from 'node:crypto';
import { installationId } from './catalog.mjs';
import { api } from './transport.mjs';
import { commercePages } from './commerce-pages.mjs';
import {
  run,
  saveJson,
  jsonFile,
  home,
  directory,
  ghSecret,
} from './runtime.mjs';
import { localProject, ghApi } from './projects.mjs';
import { join } from 'node:path';

const cf = 'https://api.cloudflare.com/client/v4';
const resend = 'https://api.resend.com';
const stripe = 'https://api.stripe.com/v1';
function credential(v, label) {
  if (typeof v !== 'string' || !v.trim() || v.length > 16384)
    throw new Error('Enter ' + label + '.');
  return v.trim();
}
export function cfConnection(input) {
  if (!/^[a-f\d]{32}$/i.test(input.accountId || ''))
    throw new Error('Enter the 32-character Cloudflare account ID.');
  return {
    base: cf + '/accounts/' + input.accountId,
    key: credential(input.cloudflareToken, 'your Cloudflare setup token'),
  };
}
function domainName(v) {
  const name = String(v || '').toLowerCase();
  if (
    name.length > 253 ||
    !/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/.test(name)
  )
    throw new Error('Enter the sending domain, such as mail.example.com.');
  return name;
}
export async function installState(s) {
  const file = join(
    await directory(join(home, '.state')),
    s.owner.toLowerCase() + '_' + s.repo.toLowerCase() + '.providers.json',
  );
  return {
    data: await jsonFile(file, {}),
    save: (data) => saveJson(file, data),
  };
}
export async function emailDomain(input, { key, action = input.action } = {}) {
  key = credential(key || input.resendKey, 'the Resend setup credential');
  const name = domainName(input.domain);
  let match, after;
  do {
    const page = await api(
      resend +
        '/domains?limit=100' +
        (after ? '&after=' + encodeURIComponent(after) : ''),
      { key },
    );
    match = page.data.find((row) => row.name === name);
    const next = page.has_more && page.data.at(-1)?.id;
    if (next && next === after)
      throw new Error('Resend did not advance its domain list.');
    after = next;
  } while (!match && after);
  if (!match && action !== 'email-domain')
    throw new Error('Add the sending domain first.');
  if (!match)
    match = await api(resend + '/domains', {
      method: 'POST',
      key,
      json: { name },
      headers: { 'Idempotency-Key': 'domain-' + name },
    });
  const url = resend + '/domains/' + encodeURIComponent(match.id);
  if (action === 'email-verify' && match.status !== 'verified')
    await api(url + '/verify', { method: 'POST', key });
  const row = await api(url, { key });
  return {
    id: row.id,
    status: row.status,
    message: 'Sending domain ' + name + ' is ' + row.status + '.',
    records: (row.records || []).map((r) => ({
      type: r.type,
      name: r.name,
      value: r.value,
      priority: r.priority,
      status: r.status,
    })),
    links: [
      {
        label: 'Open domain in Resend',
        url: 'https://resend.com/domains/' + encodeURIComponent(row.id),
      },
    ],
  };
}
async function dns(input, s, oauthKey) {
  const { key } = cfConnection(input);
  const domain = domainName(input.domain);
  const info = await emailDomain(input, {
    key: oauthKey || input.resendKey,
    action: 'lookup',
  });
  const parts = domain.split('.');
  let zone;
  while (parts.length >= 2) {
    const page = await api(
      cf + '/zones?name=' + parts.join('.') + '&account.id=' + input.accountId,
      { key },
    );
    if (page.result.length) {
      zone = page.result[0];
      break;
    }
    parts.shift();
  }
  if (!zone)
    throw new Error(
      'This sending domain is hosted elsewhere. Copy the records into its DNS settings.',
    );
  // Resend record labels may be relative to the sending domain.
  for (const r of info.records) {
    if (!['TXT', 'MX', 'CNAME'].includes(r.type))
      throw new Error('Review this record type in your DNS dashboard.');
    const raw = r.name.toLowerCase().replace(/\.$/, '');
    const name =
      raw === '@'
        ? domain
        : raw === domain || raw.endsWith('.' + domain)
          ? raw
          : raw + '.' + domain;
    const url = cf + '/zones/' + encodeURIComponent(zone.id) + '/dns_records';
    const page = await api(url + '?name=' + encodeURIComponent(name), { key });
    const matches = page.result.filter((row) => row.type === r.type);
    if (
      matches.some(
        (row) =>
          row.content.replace(/^"|"$/g, '') === r.value.replace(/^"|"$/g, '') &&
          (r.type !== 'MX' || row.priority === r.priority),
      )
    )
      continue;
    if (matches.length || page.result.some((row) => row.type === 'CNAME'))
      throw new Error('An existing DNS record needs review at ' + name + '.');
    await api(url, {
      method: 'POST',
      key,
      json: {
        name,
        type: r.type,
        content: r.value,
        ttl: 1,
        ...(r.type === 'MX' ? { priority: r.priority } : {}),
      },
    });
  }
  return emailDomain(input, {
    key: oauthKey || input.resendKey,
    action: 'email-verify',
  });
}
export async function workerSettings(s, c) {
  const row = await api(
    c.base + '/workers/scripts/' + s.workerName + '/settings',
    { key: c.key, allow: [404] },
  );
  return row?.result;
}

export function ownsWorker(s, settings) {
  return settings?.bindings?.some(
    (b) => b.name === 'DUST_WAVE_INSTALL_ID' && b.text === installationId(s),
  );
}

export async function deployedRevision(connection, name) {
  const row = await api(
    connection.base +
      '/workers/scripts/' +
      encodeURIComponent(name) +
      '/deployments',
    { key: connection.key },
  );
  const id = row.result?.deployments?.[0]?.id;
  if (!id)
    throw new Error(
      'Cloudflare has not reported an active Worker deployment yet. Check again.',
    );
  return id;
}
export async function putWorkerSecret(connection, name, keyName, value) {
  return api(
    connection.base +
      '/workers/scripts/' +
      encodeURIComponent(name) +
      '/secrets',
    {
      method: 'PUT',
      key: connection.key,
      json: { name: keyName, type: 'secret_text', text: value },
    },
  );
}
async function turnstile(input, s) {
  const c = cfConnection(input);
  const state = await installState(s);
  if (state.data.account && state.data.account !== input.accountId)
    throw new Error('This installation belongs to another Cloudflare account.');
  const url = c.base + '/challenges/widgets',
    host = new URL(s.siteUrl).hostname;
  const label = (
    s.workerName +
    ' ' +
    createHash('sha256')
      .update(s.owner + '/' + s.repo)
      .digest('hex')
      .slice(0, 10)
  ).slice(0, 70);
  const known = state.data.widget;
  let row;
  if (known)
    row = (await api(url + '/' + encodeURIComponent(known), { key: c.key }))
      .result;
  else {
    const page = await api(url, { key: c.key });
    if (page.result.some((r) => r.name === label))
      throw new Error(
        'A widget with this name already exists. Retrieve its keys in Cloudflare.',
      );
    row = (
      await api(url, {
        method: 'POST',
        key: c.key,
        json: { name: label, domains: [host], mode: 'managed' },
      })
    ).result;
    state.data.account = input.accountId;
    state.data.widget = row.sitekey;
    await state.save(state.data);
  }
  if (!row.domains?.includes(host) || !row.secret)
    throw new Error('Check the widget hostname and secret in Cloudflare.');
  return {
    message: 'Turnstile is configured for ' + host + '.',
    siteKey: row.sitekey,
    turnstileSecret: row.secret,
  };
}
async function webhook(input, s) {
  if (!['pool', 'store'].includes(s.product))
    throw new Error('Choose a commerce application.');
  const key = credential(input.stripeKey, 'a Stripe sandbox key');
  if (!/^(rk|sk)_test_/.test(key))
    throw new Error('Use a Stripe sandbox credential for this installation.');
  const c = cfConnection(input),
    state = await installState(s);
  if (
    state.data.worker !== s.workerName ||
    state.data.account !== input.accountId
  )
    throw new Error('Deploy and verify this installation’s Worker first.');
  if (
    !ownsWorker(s, await workerSettings(s, c)) ||
    !state.data.deployed ||
    state.data.deployed !== (await deployedRevision(c, s.workerName))
  )
    throw new Error(
      'The Worker changed since setup. Review its deployment and signing secret in Cloudflare before configuring this endpoint.',
    );
  const configUrl = s.workerUrl + '/webhooks/stripe';
  const events =
    s.product === 'pool'
      ? ['checkout.session.completed', 'payment_intent.payment_failed']
      : [
          'payment_intent.succeeded',
          'payment_intent.payment_failed',
          'payment_intent.canceled',
        ];
  const id = state.data.stripeEndpoint;
  const idempotency =
    'dust-wave-' +
    createHash('sha256')
      .update(s.owner + '/' + s.repo + '/' + configUrl)
      .digest('hex');
  const form = new URLSearchParams({
    url: configUrl,
    'metadata[installer]': idempotency,
  });
  for (const event of events) form.append('enabled_events[]', event);
  let ep;
  if (id)
    ep = await api(stripe + '/webhook_endpoints/' + encodeURIComponent(id), {
      key,
    });
  else {
    let after;
    do {
      const page = await api(
        stripe +
          '/webhook_endpoints?limit=100' +
          (after ? '&starting_after=' + encodeURIComponent(after) : ''),
        { key },
      );
      ep = page.data.find((row) => row.url === configUrl);
      after = page.has_more && page.data.at(-1)?.id;
    } while (!ep && after);
    if (!ep)
      ep = await api(stripe + '/webhook_endpoints', {
        method: 'POST',
        key,
        form,
        headers: { 'Idempotency-Key': idempotency },
      });
  }
  if (
    ep.livemode !== false ||
    ep.url !== configUrl ||
    ep.metadata?.installer !== idempotency ||
    !events.every((event) => ep.enabled_events?.includes(event))
  )
    throw new Error('An existing Stripe endpoint needs review in the sandbox.');
  state.data.stripeEndpoint = ep.id;
  await state.save(state.data);
  if (state.data.stripeSaved === ep.id && !input.webhookSecret)
    return {
      message:
        'Sandbox endpoint already configured. Verify a signed test delivery in Stripe.',
      links: [
        {
          label: 'Open Stripe sandbox webhooks',
          url: 'https://dashboard.stripe.com/test/webhooks',
        },
      ],
    };
  const secret = ep.secret || input.webhookSecret;
  if (!secret?.startsWith('whsec_'))
    throw new Error(
      'The sandbox endpoint exists. Copy its signing secret from Stripe to finish.',
    );
  await putWorkerSecret(c, s.workerName, 'STRIPE_WEBHOOK_SECRET_TEST', secret);
  state.data.stripeSaved = ep.id;
  state.data.deployed = await deployedRevision(c, s.workerName);
  await state.save(state.data);
  return {
    message:
      'Sandbox endpoint registered and signing secret installed. Check a signed test delivery in Stripe.',
    links: [
      {
        label: 'Open Stripe sandbox webhooks',
        url: 'https://dashboard.stripe.com/test/webhooks',
      },
    ],
  };
}
export async function provider(
  input,
  {
    resendKey,
    connectResend,
    connectGithub,
    githubManifest,
    deploy,
    connectCloudflare,
    cloudflareKey,
  } = {},
) {
  const action = input.action;
  if (action === 'github-status') {
    const user = await ghApi('user');
    return { message: 'Signed in to GitHub as ' + user.login + '.' };
  }
  if (action === 'github-login') return connectGithub();
  const { s, dir } = await localProject(input);
  if (action === 'cloudflare-connect') return connectCloudflare(s);
  if (!input.cloudflareToken)
    input = { ...input, cloudflareToken: cloudflareKey?.(s) };
  if (action === 'github-manifest') return githubManifest(s);
  if (action === 'resend-connect') return connectResend(s);
  if (['pages', 'workflow-access', 'pages-dns'].includes(action)) {
    const slug = s.owner + '/' + s.repo,
      url = 'repos/' + slug + '/pages';
    const row = await ghApi('repos/' + slug);
    if (!row.permissions?.admin)
      throw new Error('Repository administration access is required.');
    const ps = await jsonFile(
      join(
        home,
        '.state',
        s.owner.toLowerCase() + '_' + s.repo.toLowerCase() + '.json',
      ),
      {},
    );
    if (ps.id !== row.id)
      throw new Error('Publish this installation through the wizard first.');
    if (action === 'workflow-access') {
      if (!['store', 'pool'].includes(s.product))
        throw new Error(
          'This workflow is available for commerce installations.',
        );
      const c = cfConnection({
        ...input,
        cloudflareToken: input.workflowToken,
      });
      const ownerState = await installState(s);
      if (
        ownerState.data.account !== input.accountId ||
        ownerState.data.worker !== s.workerName
      )
        throw new Error(
          'Finish this Worker deployment before enabling future deployments.',
        );
      if (!ownsWorker(s, await workerSettings(s, c)))
        throw new Error(
          'Verify this Worker belongs to the installation before enabling its publishing workflow.',
        );
      await ghSecret(slug, 'CLOUDFLARE_API_TOKEN', c.key);
      await run('gh', [
        'variable',
        'set',
        'CLOUDFLARE_ACCOUNT_ID',
        '--repo',
        slug,
        '--body',
        input.accountId,
      ]);
      ownerState.data.workflowAccess = true;
      await ownerState.save(ownerState.data);
      if (ownerState.data.pagesId)
        await run('gh', [
          'workflow',
          'run',
          'deploy.yml',
          '--repo',
          slug,
          '--ref',
          'main',
        ]);
      return {
        message:
          'The repository can publish this commerce installation. Check the publishing workflow in GitHub.',
      };
    }
    if (s.product === 'scheduler')
      throw new Error('Scheduler serves its frontend from its Worker.');
    const host = new URL(s.siteUrl).hostname,
      defaultHost = s.owner.toLowerCase() + '.github.io';
    const commerce = ['pool', 'store'].includes(s.product),
      ownerState = await installState(s);
    if (commerce && action === 'pages')
      return commercePages(s, cfConnection(input), ownerState);
    if (
      !commerce &&
      host.endsWith('.github.io') &&
      (host !== defaultHost || s.repo.toLowerCase() !== defaultHost)
    )
      throw new Error(
        'This app needs a root site address. Choose a custom domain or use the owner.github.io repository.',
      );
    if (action === 'pages-dns') {
      const commerce = ['pool', 'store'].includes(s.product),
        ownerState = await installState(s);
      if (commerce && action === 'pages')
        return commercePages(s, cfConnection(input), ownerState);
      if (!commerce && host.endsWith('.github.io'))
        throw new Error('GitHub manages DNS for this hostname.');
      if (!commerce && (await ghApi(url)).cname !== host)
        throw new Error(
          'Configure the repository Pages site first and verify its custom domain.',
        );
      const c = cfConnection(input);
      let suffix = host;
      while (suffix.includes('.')) {
        const zone = (
          await api(
            cf + '/zones?account.id=' + input.accountId + '&name=' + suffix,
            { key: c.key },
          )
        ).result[0];
        if (zone) {
          const records = cf + '/zones/' + zone.id + '/dns_records';
          const rows = (await api(records + '?name=' + host, { key: c.key }))
            .result;
          if (
            rows.some(
              (r) =>
                r.type === 'CNAME' && r.content.replace(/\.$/, '') === target,
            )
          )
            return { message: 'The Pages DNS record already matches.' };
          if (rows.some((r) => ['A', 'AAAA', 'CNAME'].includes(r.type)))
            throw new Error(
              'A DNS record already serves this name. Review it before changing hosting.',
            );
          await api(records, {
            method: 'POST',
            key: c.key,
            json: {
              type: 'CNAME',
              name: host,
              content: target,
              ttl: 1,
              proxied: false,
            },
          });
          return {
            message:
              'The Pages DNS record was created. Certificate issuance can take time.',
          };
        }
        suffix = suffix.slice(suffix.indexOf('.') + 1);
      }
      throw new Error(
        'This account does not host the zone. Create the CNAME with your DNS provider.',
      );
    }
    let site;
    try {
      site = await ghApi(url);
    } catch (e) {
      if (e.http !== 404) throw e;
      await ghApi(url, '-X', 'POST', '-f', 'build_type=workflow');
      site = await ghApi(url);
    }
    if (host !== defaultHost && site.cname !== host) {
      if (site.cname)
        throw new Error('This Pages site already serves another hostname.');
      await ghApi(url, '-X', 'PUT', '-f', 'cname=' + host);
    }
    const workflow = s.product === 'portfolio' ? 'pages.yml' : 'deploy.yml';
    await run('gh', [
      'workflow',
      'run',
      workflow,
      '--repo',
      slug,
      '--ref',
      'main',
    ]);
    return {
      message:
        'Pages is configured and the publishing workflow was requested. Follow the build in Actions.',
      links: [
        {
          label: 'Open Pages settings',
          url: 'https://github.com/' + slug + '/settings/pages',
        },
        {
          label: 'Check site deployment',
          url: 'https://github.com/' + slug + '/actions/workflows/' + workflow,
        },
      ],
    };
  }
  if (action === 'cf-check') {
    const c = cfConnection(input);
    const r = await api(c.base, { key: c.key });
    return {
      message: 'Connected to Cloudflare account ' + r.result.name + '.',
    };
  }
  if (action === 'turnstile') return turnstile(input, s);
  if (action === 'stripe-webhook') return webhook(input, s);
  if (action === 'email-domain' || action === 'email-verify')
    return emailDomain(input, { key: input.resendKey || resendKey?.(s) });
  if (action === 'email-dns') return dns(input, s, resendKey?.(s));
  if (action === 'deploy') return deploy(input, s, dir);
  throw new Error('Unknown provider action.');
}
