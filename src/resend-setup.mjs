import { createHash } from 'node:crypto';
import { activeDnsZone, cloudflareList } from './cloudflare-hosting.mjs';
import { api } from './transport.mjs';

const base = 'https://api.resend.com';
const domainPattern = /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/;

function domainName(value) {
  const domain = String(value || '')
    .trim()
    .toLowerCase();
  if (domain.length > 253 || !domainPattern.test(domain))
    throw new Error('Enter the sending domain, such as mail.example.com.');
  return domain;
}

export function senderAddress(value) {
  const parts = String(value || '')
    .trim()
    .split('@');
  if (
    parts.length !== 2 ||
    !/^[a-z\d._%+-]{1,64}$/i.test(parts[0]) ||
    value.length > 254
  )
    throw new Error('Enter a verified sender email address.');
  return parts[0] + '@' + domainName(parts[1]);
}

async function* domainPages(key) {
  const seen = new Set();
  let after;
  do {
    const page = await api(
      base +
        '/domains?limit=100' +
        (after ? '&after=' + encodeURIComponent(after) : ''),
      { key },
    );
    yield page.data;
    if (!page.has_more) return;
    after = page.data.at(-1)?.id;
    if (!after || seen.has(after))
      throw new Error('Resend did not advance its domain list. Try again.');
    seen.add(after);
  } while (after);
}

export async function resendDomains(key) {
  const domains = [];
  for await (const page of domainPages(key))
    for (const { name, status, capabilities } of page)
      if (capabilities?.sending !== 'disabled') domains.push({ name, status });
  return {
    domains,
    message: domains.length
      ? 'Choose a domain from this Resend account or add a domain you own.'
      : 'Add a domain you own to start sending with this Resend account.',
  };
}

function fingerprint(parts) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

export async function emailDomain(
  input,
  { key = input.resendSetupKey || input.resendKey, action = input.action } = {},
) {
  if (!key) throw new Error('Connect Resend or enter its setup key.');
  const name = domainName(input.domain);
  let match;
  for await (const page of domainPages(key)) {
    match = page.find((row) => row.name.toLowerCase() === name);
    if (match) break;
  }
  if (!match && action !== 'email-domain')
    throw new Error('Add the sending domain first.');
  if (!match) {
    match = await api(base + '/domains', {
      method: 'POST',
      key,
      json: { name },
      headers: { 'Idempotency-Key': 'domain-' + name },
    });
  }
  const url = base + '/domains/' + encodeURIComponent(match.id);
  if (
    action === 'email-verify' &&
    match.status !== 'verified' &&
    match.capabilities?.sending !== 'disabled'
  )
    await api(url + '/verify', { method: 'POST', key });
  const row = await api(url, { key });
  if (
    typeof row.id !== 'string' ||
    !row.id ||
    row.id !== match.id ||
    (row.name && row.name.toLowerCase() !== name)
  )
    throw new Error(
      'Resend returned a different sending domain. Find the domain again.',
    );
  // An existing domain can also receive mail or track links. Only its sender records belong to this installer.
  const records = (row.records || [])
    .filter((r) => ['SPF', 'DKIM'].includes(r.record))
    .map((r) => ({
      type: r.type,
      name: r.name,
      value: r.value,
      priority: r.priority,
      status: r.status,
    }));
  const reviewId = fingerprint([
    row.id,
    name,
    records
      .map((r) => JSON.stringify([r.type, r.name, r.value, r.priority]))
      .sort(),
  ]);
  const sendingEnabled = row.capabilities?.sending !== 'disabled';
  const message = !sendingEnabled
    ? 'Enable sending for this domain in Resend or choose another domain.'
    : row.status === 'verified'
      ? 'Resend verified ' + name + ' for sending.'
      : 'Sending domain ' +
        name +
        ' is ' +
        row.status +
        '. Review the records below. After DNS updates, check verification again.';
  return {
    id: row.id,
    status: row.status,
    sendingEnabled,
    records,
    reviewId,
    message,
    links: [
      {
        label: 'Open domain in Resend',
        url: 'https://resend.com/domains/' + encodeURIComponent(row.id),
      },
    ],
  };
}

export async function verifiedSendingDomain(domain, key) {
  const info = await emailDomain({ domain }, { key });
  if (!info.sendingEnabled || info.status !== 'verified')
    throw new Error('Verify your sending domain in Resend before continuing.');
  return info.id;
}

export async function createSendingKey(workerName, domainId, key) {
  if (!domainId) throw new Error('Select your verified sending domain first.');
  const row = await api(base + '/api-keys', {
    key,
    method: 'POST',
    json: {
      name: workerName + ' sender',
      permission: 'sending_access',
      domain_id: domainId,
    },
  });
  if (!row.id || !row.token)
    throw new Error('Check the new sending key in Resend before continuing.');
  return row;
}

function dnsName(label, domain, zone) {
  const raw = String(label || '')
    .toLowerCase()
    .replace(/\.$/, '');
  if (raw === '@') return domain;
  if (!/^[\w-]+(?:\.[\w-]+)*$/.test(raw))
    throw new Error('Review this record name with your DNS provider.');
  if (raw === domain || raw.endsWith('.' + domain)) return raw;
  if (label.endsWith('.') || raw === zone || raw.endsWith('.' + zone))
    throw new Error(
      'Review the DNS record outside your sending domain in Resend.',
    );
  // A subdomain's records can be returned relative to the parent zone (send.mail) or the sending domain (send).
  const inZone = raw + '.' + zone;
  return inZone.endsWith('.' + domain) ? inZone : raw + '.' + domain;
}

function normalizedValue(type, value) {
  return type === 'TXT'
    ? value.replace(/"\s+"/g, '').replace(/^"|"$/g, '')
    : value.toLowerCase().replace(/\.$/, '');
}

export async function applyEmailDns(input, key, connection) {
  const domain = domainName(input.domain);
  const info = await emailDomain({ domain }, { key });
  if (!info.sendingEnabled) throw new Error(info.message);
  if (!info.records.length || info.reviewId !== input.reviewId)
    throw new Error(
      'Find the sending domain and review its current DNS records before applying them.',
    );
  const zone = await activeDnsZone(domain, connection);
  if (!zone)
    throw new Error(
      'Open your domain in Resend for DNS provider setup, or copy the displayed records into your DNS settings.',
    );

  const missing = [];
  for (const r of info.records) {
    if (!['TXT', 'MX', 'CNAME'].includes(r.type) || typeof r.value !== 'string')
      throw new Error('Review this record type in your DNS dashboard.');
    const name = dnsName(r.name, domain, zone.name);
    const rows = await cloudflareList(
      zone.recordsUrl + '?name=' + encodeURIComponent(name),
      connection.key,
    );
    const exact = rows.some(
      (row) =>
        row.type === r.type &&
        normalizedValue(r.type, row.content) ===
          normalizedValue(r.type, r.value) &&
        (r.type !== 'MX' || row.priority === r.priority) &&
        (r.type !== 'CNAME' || !row.proxied),
    );
    if (exact) continue;
    if (
      rows.some(
        (row) =>
          row.type === r.type || row.type === 'CNAME' || r.type === 'CNAME',
      )
    )
      throw new Error(
        'An existing DNS record needs review at ' +
          name +
          '. Open the domain in Resend for DNS setup.',
      );
    missing.push({
      name,
      type: r.type,
      content: r.value,
      ttl: 1,
      ...(r.type === 'MX' ? { priority: r.priority } : {}),
      ...(r.type === 'CNAME' ? { proxied: false } : {}),
    });
  }
  // Check every name before the first write. On retry, records that already match are skipped.
  for (const record of missing)
    await api(zone.recordsUrl, {
      method: 'POST',
      key: connection.key,
      json: record,
    });
  return emailDomain({ domain }, { key, action: 'email-verify' });
}

export async function checkTestEmail(s, input, key, state) {
  if (input.action === 'email-test-status') {
    const id = state.data.testEmailId;
    if (!id) throw new Error('Send a setup email to the owner first.');
    const email = await api(base + '/emails/' + encodeURIComponent(id), {
      key,
    });
    if (!email.last_event)
      throw new Error(
        'Resend has not reported a delivery event yet. Check again shortly.',
      );
    return {
      status: email.last_event,
      message:
        'Resend reports the latest delivery event as ' + email.last_event + '.',
    };
  }
  const from = senderAddress(input.emailFrom);
  await verifiedSendingDomain(from.split('@')[1], key);
  const body = {
    from,
    to: [s.adminEmail],
    subject: s.name + ' sender check',
    text:
      'You requested this message from Dust Wave Installer to check email delivery for ' +
      s.name +
      '.',
  };
  const idempotencyKey = 'setup-' + fingerprint([s.owner, s.repo, body]);
  const email = await api(base + '/emails', {
    method: 'POST',
    key,
    json: body,
    headers: { 'Idempotency-Key': idempotencyKey },
  });
  if (!email.id)
    throw new Error(
      'Resend did not return a message ID. Retry the same sender to recover the test.',
    );
  state.data.testEmailId = email.id;
  await state.save(state.data);
  return {
    status: 'accepted',
    message:
      'Resend accepted the test for ' +
      s.adminEmail +
      '. Check your inbox or request delivery status.',
  };
}
