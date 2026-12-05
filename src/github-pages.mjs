import { api } from './transport.mjs';
import {
  dnsForHostname,
  pointsToPages,
  addressesInUse,
} from './cloudflare-hosting.mjs';
import { ghApi } from './projects.mjs';
import { run } from './runtime.mjs';

async function dispatchWorkflow(repo, workflow) {
  await run('gh', [
    'workflow',
    'run',
    workflow,
    '--repo',
    repo,
    '--ref',
    'main',
  ]);
}

export async function configureGithubPages(
  s,
  action,
  {
    connection,
    github = ghApi,
    request = api,
    dispatch = dispatchWorkflow,
  } = {},
) {
  if (s.product === 'scheduler')
    throw new Error('Scheduler serves its frontend from its Worker.');
  const repo = s.owner + '/' + s.repo;
  const path = 'repos/' + repo + '/pages';
  const target = s.owner.toLowerCase() + '.github.io';
  const host = new URL(s.siteUrl).hostname;
  if (
    host.endsWith('.github.io') &&
    (host !== target || s.repo.toLowerCase() !== target)
  )
    throw new Error(
      'Choose a custom domain or the owner’s root GitHub Pages repository.',
    );
  if (action === 'pages-dns') {
    if (host === target)
      throw new Error('GitHub manages DNS for this hostname.');
    if ((await github(path)).cname?.toLowerCase() !== host)
      throw new Error(
        'Set the custom domain in this repository’s GitHub Pages settings before adding its DNS record.',
      );
    const dns = await dnsForHostname(host, connection, request);
    if (dns) {
      if (pointsToPages(dns.records, target))
        return { message: 'The DNS record already points to GitHub Pages.' };
      if (addressesInUse(dns.records))
        throw new Error(
          'A DNS record already serves this hostname. Review it with your DNS provider before changing hosting.',
        );
      await request(dns.url, {
        key: connection.key,
        method: 'POST',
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
          'The DNS record now points to GitHub Pages. Certificate issuance can take time.',
      };
    }
    throw new Error(
      'This account does not host the zone. Create the displayed CNAME with your DNS provider.',
    );
  }

  let site;
  try {
    site = await github(path);
  } catch (error) {
    if (error.http !== 404) throw error;
    await github(path, '-X', 'POST', '-f', 'build_type=workflow');
    site = await github(path);
  }
  if (site.cname && site.cname.toLowerCase() !== host)
    throw new Error(
      'This Pages site already serves another hostname. Review its settings in GitHub.',
    );
  const updates = [];
  if (site.build_type !== 'workflow') updates.push('-f', 'build_type=workflow');
  if (host !== target && site.cname?.toLowerCase() !== host)
    updates.push('-f', 'cname=' + host);
  if (updates.length) await github(path, '-X', 'PUT', ...updates);
  const workflow = s.product === 'portfolio' ? 'pages.yml' : 'deploy.yml';
  await dispatch(repo, workflow);
  return {
    message:
      'GitHub Pages is configured. Follow the static site build in Actions.',
    records:
      host === target ? [] : [{ type: 'CNAME', name: host, value: target }],
    links: [
      {
        label: 'Open Pages settings',
        url: 'https://github.com/' + repo + '/settings/pages',
      },
      {
        label: 'Check site deployment',
        url: 'https://github.com/' + repo + '/actions/workflows/' + workflow,
      },
    ],
  };
}
