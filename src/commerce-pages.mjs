import { createHash } from 'node:crypto';
import { api } from './transport.mjs';
import { run } from './runtime.mjs';

export async function commercePages(s, connection, state) {
  const name = s.workerName + '-site';
  const base = connection.base + '/pages/projects';
  const id = createHash('sha256')
    .update(s.owner.toLowerCase() + '/' + s.repo.toLowerCase())
    .digest('hex');
  const host = new URL(s.siteUrl).hostname,
    opts = { key: connection.key };
  if (
    state.data.account &&
    state.data.account !== connection.base.split('/').at(-1)
  )
    throw new Error('Choose the Cloudflare account for this installation.');
  let project = (await api(base + '/' + name, { ...opts, allow: [404] }))
    ?.result;
  if (!project) {
    project = (
      await api(base, {
        ...opts,
        method: 'POST',
        json: {
          name,
          production_branch: 'main',
          deployment_configs: {
            production: {
              env_vars: {
                DUST_WAVE_INSTALL_ID: { type: 'plain_text', value: id },
              },
            },
          },
        },
      })
    ).result;
  } else if (
    project.id !== state.data.pagesId &&
    project.deployment_configs?.production?.env_vars?.DUST_WAVE_INSTALL_ID
      ?.value !== id
  ) {
    throw new Error(
      'A different Cloudflare Pages project already uses this name.',
    );
  }
  const target = project.subdomain;
  if (!/^[a-z0-9-]+\.pages\.dev$/.test(target))
    throw new Error('Cloudflare has not assigned the Pages hostname yet.');
  state.data.account = connection.base.split('/').at(-1);
  state.data.pagesId = project.id;
  state.data.pagesHost = target;
  await state.save(state.data);
  if (host.endsWith('.pages.dev') && host !== target)
    throw new Error(
      'The assigned Pages hostname is ' +
        target +
        '. Use it or an independently owned custom domain.',
    );
  if (host !== target) {
    const domainUrl = base + '/' + name + '/domains';
    const domain = await api(domainUrl + '/' + encodeURIComponent(host), {
      ...opts,
      allow: [404],
    });
    if (!domain)
      await api(domainUrl, { ...opts, method: 'POST', json: { name: host } });
  }
  await run('gh', [
    'variable',
    'set',
    'CLOUDFLARE_PAGES_PROJECT',
    '--repo',
    s.owner + '/' + s.repo,
    '--body',
    name,
  ]);
  if (state.data.workflowAccess)
    await run('gh', [
      'workflow',
      'run',
      'deploy.yml',
      '--repo',
      s.owner + '/' + s.repo,
      '--ref',
      'main',
    ]);
  return {
    pagesHost: target,
    message: state.data.workflowAccess
      ? 'Pages is configured. Follow the new publishing workflow in GitHub.'
      : 'Pages project ready. Connect your deployment workflow to publish the storefront.',
    records:
      host === target ? [] : [{ type: 'CNAME', name: host, value: target }],
    links: [
      {
        label: 'Open Cloudflare Pages',
        url:
          'https://dash.cloudflare.com/' +
          state.data.account +
          '/pages/view/' +
          name,
      },
    ],
  };
}
