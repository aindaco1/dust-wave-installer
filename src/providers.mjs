import { createHash } from 'node:crypto';
import { installationId, hostingSettings } from './catalog.mjs';
import { api } from './transport.mjs';
import { checkStripeSandbox, setupStripeEndpoint, stripeEndpointKey } from './stripe-setup.mjs';
import { githubOwners, githubRepoCheck, localTools } from './github-setup.mjs';
import { cloudflareDomains, checkHosting } from './cloudflare-hosting.mjs';
import { emailDomain, resendDomains, applyEmailDns, checkTestEmail } from './resend-setup.mjs';
import { googleCalendar } from './google-calendar.mjs';
export { emailDomain };
import { configureGithubPages } from './github-pages.mjs';
import {
  run,
  saveJson,
  jsonFile,
  home,
  directory,
  ghSecret,
} from './runtime.mjs';
import { localProject, ownerSettingsFile, ghApi, checkPublishedRepository } from './projects.mjs';
import { join } from 'node:path';

const cf = 'https://api.cloudflare.com/client/v4';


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
  const key = stripeEndpointKey(input, s);
  const c = cfConnection(input), state = await installState(s);
  if (state.data.worker !== s.workerName || state.data.account !== input.accountId)
    throw new Error('Deploy and verify this installation’s Worker first.');
  const settings = await workerSettings(s, c);
  if (!ownsWorker(s, settings) || !settings.bindings.some(b => b.name === 'APP_MODE' && b.text === 'test'))
    throw new Error('The Worker changed since setup. Verify its owner and test mode before connecting Stripe.');
  return setupStripeEndpoint(input, s, state, {
    bindings: settings.bindings,
    revision: await deployedRevision(c, s.workerName),
    saveSecret: async (name, value) => {
      await putWorkerSecret(c, s.workerName, name, value);
      return deployedRevision(c, s.workerName);
    },
  }, key);
}
export async function provider(
  input,
  {
    project = localProject, native = false, deployStatus,
    resendKey,
    connectResend, resendStatus,
    connectGithub, githubStatus, githubToken,
    githubManifest,
    deploy,
    connectCloudflare,
    cloudflareKey,
    selectSetupAccount,
  } = {},
) {
  const action = input.action;
  if (native && action === 'github-token') return githubToken(input.githubToken);
  if (native && action === 'github-status') return githubStatus();
  if (native && action === 'github-connect') return connectGithub();
  if (action === 'github-status') {
    const user = await ghApi('user');
    return { message: 'Signed in to GitHub as ' + user.login + '.' };
  }
  if (action === 'github-login') return connectGithub();
  if (native && (action === 'setup-tools' || action.startsWith('google-')))
    throw Error('Use the guided account setup in the desktop app.');
  if (action === 'setup-tools') return localTools(input.product);
  if (action === 'github-owners') return githubOwners();
  if (action === 'github-repo-check') return githubRepoCheck(input);
  if (action === 'setup-cloudflare-status') return connectCloudflare(null, null, { approvalId: input.approvalId || '' });
  if (action === 'setup-cloudflare-connect')
    return connectCloudflare(
      null,
      input.cloudflareToken &&
        credential(input.cloudflareToken, 'your Cloudflare setup token'),
      { product: input.product },
    );
  if (
    action === 'setup-cloudflare-domains' ||
    action === 'setup-cloudflare-check'
  ) {
    const session = selectSetupAccount(input.accountId);
    const c = cfConnection({
      accountId: input.accountId,
      cloudflareToken: session.token,
    });
    return action === 'setup-cloudflare-domains'
      ? cloudflareDomains(c)
      : checkHosting(hostingSettings(input), c, workerSettings, native && session.browserApproval);
  }
  const { s, dir } = await project(input);
  if (['google-projects', 'google-calendar-status', 'google-calendar-enable'].includes(action))
    return googleCalendar(input, s);
  if (action === 'github-repo-settings') return checkPublishedRepository(s);
  if (action === 'cloudflare-status') return connectCloudflare(s, null, { approvalId: input.approvalId || '' });
  if (action === 'cloudflare-connect')
    return connectCloudflare(s, input.cloudflareToken && credential(input.cloudflareToken, 'your Cloudflare setup token'));
  if (!input.cloudflareToken)
    input = { ...input, cloudflareToken: cloudflareKey?.(s, input.accountId) };
  if (action === 'github-manifest') return githubManifest(s);
  if (action === 'resend-connect') return connectResend(s);
  if (action === 'resend-status') return resendStatus(s);
  if (['pages', 'workflow-access', 'pages-dns'].includes(action)) {
    const slug = s.owner + '/' + s.repo,
      repositoryPath = 'repos/' + slug;
    const row = await ghApi(repositoryPath);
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
      return {
        message: 'GitHub Actions can now deploy this app’s Cloudflare Worker.',
        links: [
          {
            label: 'Open Worker deployment workflow',
            url: 'https://github.com/' + slug + '/actions/workflows/worker.yml',
          },
        ],
      };
    }
    return configureGithubPages(s, action, {
      connection: action === 'pages-dns' ? cfConnection(input) : undefined,
    });
  }
  if (action === 'cf-check') {
    const c = cfConnection(input);
    const r = await api(c.base, { key: c.key });
    return {
      message: 'Connected to Cloudflare account ' + r.result.name + '.',
    };
  }
  if (action === 'turnstile') return turnstile(input, s);
  if (action === 'stripe-sandbox') return checkStripeSandbox(input, s, await installState(s));
  if (action === 'stripe-webhook' || action === 'stripe-status') return webhook(input, s);
  if (typeof action === 'string' && action.startsWith('email-')) {
    const key = credential(input.resendSetupKey || input.resendKey || resendKey?.(s), 'a Resend setup key or connect Resend above');
    if (action === 'email-domains') return resendDomains(key);
    if (['email-domain', 'email-verify', 'email-status'].includes(action))
      return emailDomain(input, { key });
    const state = await installState(s);
    if (action === 'email-dns') {
      if (state.data.account && state.data.account !== input.accountId)
        throw new Error('Select the Cloudflare account used for this installation.');
      return applyEmailDns(input, key, cfConnection(input));
    }
    if (['email-test', 'email-test-status'].includes(action)) {
      const owner = await jsonFile(ownerSettingsFile(s), {});
      if (!owner.adminEmail || owner.adminEmail !== s.adminEmail)
        throw new Error('Reopen this installation to use its saved owner email address.');
      return checkTestEmail(s, input, key, state);
    }
  }
  if (native && action === 'deploy-status') return deployStatus(input, s);
  if (action === 'deploy') return deploy(input, s, dir);
  throw new Error('Unknown provider action.');
}
