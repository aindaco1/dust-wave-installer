import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { clearPreparedSender, prepareNativeDeployment } from './deployment.mjs';
import { cfConnection, installState, ownsWorker, deployedRevision } from './providers.mjs';
import { installSampleDownload } from './store-sample.mjs';
import { configureGithubPages } from './github-pages.mjs';
import { githubClient } from './native-github.mjs';
import { configureNativeRelease } from './native-repo.mjs';
import { api } from './transport.mjs';
import { setupActions, optional } from './native-actions.mjs';

const templates = new URL('../scripts/native-workflow/', import.meta.url);
export async function nativeWorkflow(product) {
  if (!['scheduler', 'pool', 'store', 'portfolio'].includes(product)) throw Error('Unknown starter.');
  const [workflow, runner] = await Promise.all(['setup.yml', 'runner.mjs'].map(
    path => readFile(new URL(path, templates), 'utf8')));
  return {
    '.github/workflows/dust-wave-setup.yml': workflow.replace('__BUNDLER__', String(product === 'scheduler')),
    '.dust-wave/runner.mjs': runner,
  };
}

const defaults = {
  state: installState, github: githubClient, prepare: prepareNativeDeployment, configure: configureNativeRelease,
  pages: configureGithubPages, request: api, revision: deployedRevision, sample: installSampleDownload,
};
function inputWithSession(input, s, conn, state) {
  const accountId = input.accountId || state.data.account;
  return { ...input, accountId, cloudflareToken: input.cloudflareToken || conn.cloudflareKey?.(s, accountId) };
}
function report(status, message, s, job, extras = {}) {
  const repoUrl = 'https://github.com/' + s.owner + '/' + s.repo;
  const runUrl = job?.runId && repoUrl + '/actions/runs/' + job.runId;
  const links = runUrl ? [{ label: 'View installation run', url: runUrl }] : [];
  return { status, deployed: status === 'ready', message, links, ...(runUrl && { runUrl }),
    ...(status === 'ready' && { adminUrl: new URL('/admin/', s.siteUrl).href }), ...extras };
}
async function pagesReady(s, job, client) {
  const base = 'repos/' + s.owner + '/' + s.repo;
  const pages = await optional(() => client(base + '/pages'));
  const host = new URL(s.siteUrl).hostname;
  if (!pages?.html_url || pages.build_type !== 'workflow') return false;
  const published = new URL(pages.html_url);
  if (published.hostname !== host || published.pathname !== '/') return false;
  const custom = host !== s.owner.toLowerCase() + '.github.io';
  if (custom && pages.cname?.toLowerCase() !== host) return false;
  const [latest] = await client(base + '/deployments?environment=github-pages&per_page=1');
  if (latest?.environment !== 'github-pages' || latest.sha !== job.head || !Number.isSafeInteger(latest.id)) return false;
  const [status] = await client(base + '/deployments/' + latest.id + '/statuses?per_page=1');
  if (status?.state !== 'success') return false;
  if (custom) {
    const health = await optional(() => client(base + '/pages/health'));
    const domain = health?.domain;
    if (domain?.host?.toLowerCase() !== host || !domain.is_served_by_pages || !domain.responds_to_https || domain.https_error) return false;
  }
  return true;
}

async function verifiedWorker(s, job, c, d) {
  const script = c.base + '/workers/scripts/' + encodeURIComponent(s.workerName);
  const read = url => d.request(url, { key: c.key, allow: [404] }).then(result => result?.result);
  const deployment = (await read(script + '/deployments'))?.deployments?.[0];
  const version = deployment?.versions?.[0];
  if (!deployment?.id || deployment.versions.length !== 1 || version?.percentage !== 100 ||
      !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(version.version_id)) return null;
  const active = await read(script + '/versions/' + version.version_id);
  const has = (name, value) => active?.resources?.bindings?.some(binding => binding.name === name && binding.text === value);
  if (active?.id !== version.version_id || !ownsWorker(s, active.resources) ||
      !has('DUST_WAVE_RELEASE_SHA', job.head) || !has('DUST_WAVE_SETUP_RUN', String(job.runId))) return null;
  const host = new URL(s.workerUrl).hostname;
  if (host.endsWith('.workers.dev')) {
    const subdomain = await read(c.base + '/workers/subdomain');
    if (host !== s.workerName + '.' + subdomain?.subdomain + '.workers.dev' ||
        !(await read(script + '/subdomain'))?.enabled) return null;
  } else {
    const domains = await read(c.base + '/workers/domains?hostname=' + encodeURIComponent(host));
    if (!domains?.some(binding => binding.hostname === host && binding.service === s.workerName)) return null;
  }
  return (await d.revision(c, s.workerName)) === deployment.id ? deployment.id : null;
}

async function configureFrontend(s, plan, d) {
  if (s.product === 'scheduler') return {};
  const pages = await d.pages(s, 'pages', { connection: plan.c });
  if (!pages.records?.length) return {};
  try {
    await d.pages(s, 'pages-dns', { connection: plan.c });
    return {};
  } catch (error) {
    return { records: pages.records, dnsMessage: error.message };
  }
}

export async function nativeDeploy(input, s, conn, deps = {}) {
  const d = { ...defaults, ...deps };
  let state = await d.state(s);
  if (state.data.nativeRun && state.data.nativeRun.phase !== 'failed')
    return nativeDeployStatus(input, s, conn, d);
  if (state.data.nativeRun && !state.data.nativeRun.cleaned)
    throw Error('Check the previous installation to finish removing its temporary GitHub credentials.');
  const client = await d.github();
  const i = inputWithSession(input, s, conn, state);
  const plan = await d.prepare(i, s, conn);
  state = plan.state;
  const { head, repoId } = await d.configure(plan.settings, { client });
  if (!/^[a-f\d]{40}$/.test(head) || !Number.isSafeInteger(repoId)) throw Error('GitHub did not confirm the repository or release.');
  const frontend = await configureFrontend(s, plan, d);
  const job = { head, repoId, tag: 'dust-wave-setup-' + randomUUID(), phase: 'preparing',
    created: Date.now(), previous: state.data.deployed || null, domain: plan.domain, ...frontend };
  state.data.nativeRun = job;
  const save = () => state.save(state.data);
  await save();
  const actions = setupActions(s, job, client, save, d.secret);
  try {
    await actions.stage(plan, i.accountId);
  } catch (error) {
    job.phase = 'failed';
    await save();
    await actions.clean();
    throw error;
  }
  job.phase = 'dispatched';
  job.dispatched = Date.now();
  await save(); // An uncertain response must be reconciled by tag before another run is started.
  try { await actions.dispatch(); } catch (error) {
    if (!error.http || error.http >= 500) return report('building', 'Waiting for GitHub to acknowledge this installation run.', s, job);
    job.phase = 'failed';
    await save();
    await actions.clean();
    throw error;
  }
  return report('building', 'GitHub Actions is building the verified release and deploying your Worker.', s, job);
}

export async function nativeDeployStatus(input, s, conn, deps = {}) {
  const d = { ...defaults, ...deps };
  const state = await d.state(s);
  const job = state.data.nativeRun;
  if (!job) return report('not-started', 'This installation is ready for service setup.', s);
  const save = () => state.save(state.data);
  const client = await d.github();
  const actions = setupActions(s, job, client, save, d.secret);
  await actions.verifyRepository();
  const i = inputWithSession(input, s, conn, state);
  if (i.accountId !== state.data.account) throw Error('Reconnect the Cloudflare account used for this installation.');
  const done = () => report('ready', 'Cloudflare verified the release' + (s.product === 'scheduler' ? '.' : ' and GitHub Pages verified the site.') +
    (job.sample?.message ? ' ' + job.sample.message : ''), s, job,
    { links: [...report('ready', '', s, job).links, ...(job.sample?.links || [])] });
  if (job.phase === 'ready' && !i.cloudflareToken) return done();
  if (job.phase === 'failed' || job.phase === 'preparing') {
    job.phase = 'failed';
    await save();
    await actions.clean();
    return report('failed', 'The installation stopped before verification. Check GitHub Actions, then deploy again.', s, job);
  }
  if (job.phase === 'dispatched') {
    let run;
    try {
      run = await actions.run();
    } catch (error) {
      if (!error.runMismatch) throw error;
      job.phase = 'failed';
      await save();
      await actions.clean();
      return report('failed', error.message, s, job);
    }
    if (!run && Date.now() - job.dispatched > 10 * 60_000) {
      job.phase = 'failed';
      await save();
      await actions.clean();
      return report('failed', 'GitHub did not confirm a run for this setup tag. Deploy again.', s, job);
    }
    if (!run || run.status !== 'completed') return report('building', 'The GitHub installation run is waiting or building.', s, job);
    job.phase = run.conclusion === 'success' ? 'verify' : 'failed';
    await save();
    await actions.clean();
    if (job.phase === 'failed') return report('failed', 'The GitHub installation run ended with ' + run.conclusion + '. Check its build log and deploy again.', s, job);
  }
  await actions.clean();
  if (!i.cloudflareToken) throw Error('Reconnect Cloudflare to verify the deployed Worker.');
  const c = cfConnection(i);
  const revision = await verifiedWorker(s, job, c, d);
  if (!revision) {
    const message = 'Waiting for Cloudflare to route this hostname to the exact version from the installation run.';
    return report('building', message, s, job, { links: [...report('building','',s,job).links,
      { label: 'Check Worker deployments and routing', url: 'https://dash.cloudflare.com/' + i.accountId + '/workers/services/view/' + s.workerName }] });
  }
  if (s.product !== 'scheduler' && !await pagesReady(s, job, client)) {
    const message = 'Waiting for GitHub Pages to publish the matching release and serve your hostname over HTTPS.';
    return report('pages-pending', message + (job.dnsMessage ? ' ' + job.dnsMessage : ''), s, job, {
      records: job.records || [], links: [...report('pages-pending', '', s, job).links,
        { label: 'Check Pages and domain', url: 'https://github.com/' + s.owner + '/' + s.repo + '/settings/pages' },
        { label: 'Review or rerun the site build', url: 'https://github.com/' + s.owner + '/' + s.repo + '/actions/workflows/' + (s.product === 'portfolio' ? 'pages.yml' : 'deploy.yml') }],
    });
  }
  if (job.phase !== 'ready') {
    job.sample = await d.sample(c, s, state);
    job.phase = 'ready';
    state.data.deployed = revision;
    state.data.worker = s.workerName;
    state.data.senderDomain = job.domain;
    await save();
    clearPreparedSender(s, i.accountId, job.domain);
    await conn.forget?.(s);
  }
  return done();
}
