import { api } from './transport.mjs';

const zonesUrl = 'https://api.cloudflare.com/client/v4/zones';

export async function cloudflareList(url, key, request = api) {
  const address = new URL(url);
  address.searchParams.set('per_page', '50');
  const rows = [];
  for (let page = 1; ; page++) {
    address.searchParams.set('page', String(page));
    const data = await request(address.href, { key });
    rows.push(...data.result);
    if (
      page >= (data.result_info?.total_pages ?? 1) ||
      data.result.length === 0
    )
      return rows;
  }
}

export async function cloudflareDomains(connection) {
  const accountId = connection.base.split('/').at(-1);
  const [zones, subdomain] = await Promise.allSettled([
    cloudflareList(
      zonesUrl + '?account.id=' + accountId + '&status=active',
      connection.key,
    ),
    api(connection.base + '/workers/subdomain', {
      key: connection.key,
      allow: [404],
    }),
  ]);
  const name = subdomain.value?.result?.subdomain || null;
  const messages = [];
  const links = [];
  if (zones.status !== 'fulfilled') {
    messages.push(
      'Cloudflare could not list domains. Check the connection or use a token with Zone Read access.',
    );
  } else if (!zones.value.length) {
    messages.push(
      'This account has no active domains. You can use a workers.dev address for the Worker.',
    );
    links.push({
      label: 'Add a domain to Cloudflare',
      url: 'https://dash.cloudflare.com/' + accountId + '/add-site',
    });
  }
  if (!name) {
    messages.push(
      subdomain.status === 'rejected'
        ? 'Cloudflare could not read the Workers subdomain.'
        : 'Register a Workers subdomain to use the free workers.dev address.',
    );
    links.push({
      label: 'Open Workers onboarding',
      url: 'https://dash.cloudflare.com/' + accountId + '/workers/onboarding',
    });
  }
  return {
    zones: (zones.value || []).map(({ id, name }) => ({ id, name })),
    subdomain: name,
    message: messages.join(' '),
    links,
  };
}

export async function activeDnsZone(host, connection, request = api) {
  const account = connection.base.split('/').at(-1);
  let suffix = host;
  while (suffix.includes('.')) {
    const zone = (
      await request(zonesUrl + '?account.id=' + account + '&name=' + suffix, {
        key: connection.key,
      })
    ).result[0];
    if (zone) {
      if (zone.status && zone.status !== 'active')
        throw new Error(
          'Activate this DNS zone in Cloudflare before using its addresses.',
        );
      return {
        name: suffix,
        recordsUrl:
          zonesUrl + '/' + encodeURIComponent(zone.id) + '/dns_records',
      };
    }
    suffix = suffix.slice(suffix.indexOf('.') + 1);
  }
  return null;
}

export async function dnsForHostname(host, connection, request = api) {
  const zone = await activeDnsZone(host, connection, request);
  if (!zone) return null;
  const records = await cloudflareList(
    zone.recordsUrl + '?name=' + encodeURIComponent(host),
    connection.key,
    request,
  );
  return { url: zone.recordsUrl, records };
}

export function addressesInUse(records) {
  return records.some((r) => ['A', 'AAAA', 'CNAME'].includes(r.type));
}

export function pointsToPages(records, target) {
  return records.some(
    (r) =>
      r.type === 'CNAME' &&
      r.content.toLowerCase().replace(/\.$/, '') === target,
  );
}

function unavailable(message) {
  return Object.assign(new Error(message), { conflict: true });
}

export async function checkWorkerHostname(s, c) {
  const host = new URL(s.workerUrl).hostname;
  if (host.endsWith('.workers.dev')) {
    const r = await api(c.base + '/workers/subdomain', {
      key: c.key,
      allow: [404],
    });
    if (
      !r?.result?.subdomain ||
      host !== s.workerName + '.' + r.result.subdomain + '.workers.dev'
    )
      throw unavailable(
        'Choose the workers.dev address for this Worker and the selected Cloudflare account.',
      );
    return;
  }
  const rows = await api(
    c.base + '/workers/domains?hostname=' + encodeURIComponent(host),
    { key: c.key },
  );
  const binding = rows.result.find((r) => r.hostname === host);
  if (binding) {
    if (binding.service !== s.workerName)
      throw unavailable(
        'This hostname belongs to another Worker. Choose a new hostname.',
      );
    return;
  }
  const dns = await dnsForHostname(host, c);
  if (!dns)
    throw unavailable(
      'Choose a Worker hostname inside an active DNS zone in the selected Cloudflare account.',
    );
  if (addressesInUse(dns.records))
    throw unavailable(
      'An existing DNS record serves this Worker hostname. Choose an unused hostname.',
    );
}

// A Wrangler browser grant can read zones but cannot list their DNS records.
// Public resolution can identify an occupied Pages hostname. A later DNS write
// still requires a successful authoritative read and explicit DNS permission.
async function publicPagesAddress(host, pages) {
  const normalize = value => value.toLowerCase().replace(/\.$/, '');
  const answers = await Promise.all(['A', 'AAAA'].map(async type => {
    const url = new URL('https://cloudflare-dns.com/dns-query');
    url.search = new URLSearchParams({ name: host, type });
    const result = await api(url, { headers: { Accept: 'application/dns-json' } });
    if (![0, 3].includes(result.Status) || result.TC)
      throw Error('Public DNS could not confirm this site address. Check the hostname and try again.');
    return (result.Answer || []).filter(row => normalize(row.name) === host);
  }));
  const occupied = answers.flat().some(row => [1, 28].includes(row.type) ||
    (row.type === 5 && normalize(row.data) !== pages));
  if (occupied) return { available: false, message: 'This public site address already points elsewhere. Choose another hostname.' };
  const manualDns = 'After deployment, review the DNS record for ' + host + ' and point its CNAME at ' + pages + '. The installer will show the record to copy.';
  return { available: true, manualDns, message: manualDns };
}

export async function checkHosting(s, c, getWorker, browserApproval = false) {
  const existing = await getWorker(s, c);
  if (existing)
    return {
      available: false,
      message: 'This Worker name is already in use. Choose a new Worker name.',
    };
  try {
    await checkWorkerHostname(s, c);
  } catch (error) {
    if (browserApproval && error.http === 403 && !new URL(s.workerUrl).hostname.endsWith('.workers.dev'))
      throw Error('Cloudflare sign-in cannot check DNS for this custom Worker address. Choose the free workers.dev address under Change hosting addresses, or connect a scoped token with DNS access.');
    if (!error.conflict) throw error;
    return { available: false, message: error.message };
  }
  const host = new URL(s.siteUrl).hostname;
  const pages = s.owner.toLowerCase() + '.github.io';
  if (s.product !== 'scheduler' && host !== pages) {
    let dns;
    try {
      dns = await dnsForHostname(host, c);
    } catch (error) {
      if (browserApproval && error.http === 403) return publicPagesAddress(host, pages);
      throw error;
    }
    if (!dns)
      return {
        available: true,
        message:
          'Worker address checked. Confirm the public site DNS with the provider that manages this domain.',
      };
    if (addressesInUse(dns.records) && !pointsToPages(dns.records, pages))
      return {
        available: false,
        message:
          'An existing DNS record serves the public site address. Choose another hostname.',
      };
  }
  return {
    available: true,
    message:
      'Cloudflare checked the Worker name and addresses. The installer will check again before deployment.',
  };
}
