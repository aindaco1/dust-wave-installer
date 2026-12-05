import { button, el } from './ui.js';

const domainsUrl = 'https://resend.com/domains';
const setupKey = {
  name: 'resendSetupKey',
  label: 'Resend setup key (if using a key)',
  type: 'password',
  secret: true,
  optional: true,
  hint: 'Leave blank after Resend approval. For manual setup, enter a full-access key from the team that owns your domain.',
};
const from = {
  name: 'emailFrom',
  type: 'email',
  label: 'Sender email address',
  placeholder: 'hello@your-domain.com',
  more: 'Recipients see this address in the From line. Use a domain with sending verified in Resend, and choose an address where you can receive replies.',
};
const sendingKey = {
  name: 'resendKey',
  type: 'password',
  secret: true,
  optional: true,
  label: 'Resend sending key (if using a key)',
  hint: 'Optional. The installer can create a sending-only key using your Resend approval or setup key. To supply one yourself, select Sending access for this domain in Resend.',
};
const domain = {
  name: 'domain',
  label: 'Sending domain',
  placeholder: 'mail.your-domain.com',
  more: 'Choose a domain or subdomain whose DNS you control. A dedicated subdomain such as mail.example.com lets the app send from hello@mail.example.com. A personal address at a public email provider cannot verify that provider’s domain.',
};
const domainAction = (id, label, progress) => ({ id, label, progress });

export function emailSetup(settings, { cfAccount, cfToken }) {
  const recipient = settings.adminEmail;
  let review = null,
    suggestedSender = '';
  const host = new URL(settings.siteUrl).hostname;
  const suggestedDomain = /\.(?:github\.io|workers\.dev|pages\.dev)$/.test(host)
    ? ''
    : 'mail.' + host;
  const definitions = [
    {
      title: 'Connect Resend',
      text: 'Resend delivers your app’s email. Create a Resend account or sign in to the team that will own its sending domain.',
      steps: [
        'Choose Connect Resend, open the approval link, and authorize setup in Resend.',
        'Return here and choose Find sending domains to see domains already on your team. You can also add your first domain in the next step.',
      ],
      links: [
        { label: 'Create a Resend account', url: 'https://resend.com/signup' },
        { label: 'Open Resend API keys', url: 'https://resend.com/api-keys' },
      ],
      connect: domainAction(
        'resend-connect',
        'Connect Resend',
        'Preparing the Resend approval link…',
      ),
      advanced: { label: 'Use a Resend setup key instead', fields: [setupKey] },
      actions: [
        domainAction(
          'email-domains',
          'Find sending domains',
          'Reading sending domains from Resend…',
        ),
      ],
    },
    {
      title: 'Email sending domain',
      text: 'Choose a domain from your Resend team or enter one whose DNS you control. Find or add it to see its outgoing mail records. Use the Cloudflare step below, or open the domain in Resend for instructions specific to your DNS provider.',
      fields: [domain],
      advanced: { label: 'Enter a Resend setup key', fields: [setupKey] },
      ...(suggestedDomain
        ? {
            suggestion: {
              label: 'Use ' + suggestedDomain,
              apply: (panels) => setFields(panels, 'domain', suggestedDomain, true),
            },
          }
        : {}),
      links: [{ label: 'Open Resend domains', url: domainsUrl }],
      actions: [
        domainAction('email-domain', 'Find or add domain', 'Looking up the sending domain…'),
        domainAction(
          'email-verify',
          'Start domain verification',
          'Asking Resend to verify the sending records…',
        ),
        domainAction(
          'email-status',
          'Refresh verification status',
          'Reading the sending domain’s current status…',
        ),
      ],
    },
    {
      title: 'Apply email DNS records',
      text: 'For a domain managed by Cloudflare, review Resend’s outgoing mail records above before adding them. Cloudflare checks existing entries and Resend starts verification. If the status is pending, choose Refresh verification status under Email sending domain after DNS has had time to update.',
      fields: [domain, cfAccount, cfToken],
      advanced: { label: 'Enter a Resend setup key', fields: [setupKey] },
      check: (values) => {
        if (!review || review.domain !== values.domain.toLowerCase())
          throw new Error(
            'Find your sending domain and review its records above before applying DNS changes.',
          );
        values.reviewId = review.id;
      },
      links: [{ label: 'Open DNS settings in Cloudflare', url: 'https://dash.cloudflare.com/' }],
      actions: [
        domainAction(
          'email-dns',
          'Add reviewed records',
          'Comparing and adding the reviewed outgoing DNS records…',
        ),
      ],
    },
    {
      title: 'Sender and test email',
      text:
        'Choose the address people will see when the app sends email. After domain verification, you can send one setup message to ' +
        recipient +
        ' and read its delivery status from Resend. If deployment ended your setup session, reconnect Resend first.',
      fields: [from],
      advanced: { label: 'Enter a Resend setup key', fields: [setupKey] },
      links: [{ label: 'Open sent emails in Resend', url: 'https://resend.com/emails' }],
      actions: [
        domainAction(
          'email-test',
          'Send test email to ' + recipient,
          'Sending one setup email to ' + recipient + '…',
        ),
        {
          ...domainAction(
            'email-test-status',
            'Check test email delivery',
            'Reading the most recent setup message’s status…',
          ),
          inputs: ['resendSetupKey'],
        },
      ],
    },
  ];
  function changed(source, panels) {
    if (source.name === 'domain' || source.name === 'resendSetupKey') {
      review = null;
      if (
        suggestedSender &&
        (source.name === 'resendSetupKey' ||
          suggestedSender.split('@')[1] !== source.value.trim().toLowerCase())
      ) {
        setFields(panels, 'emailFrom', '');
        suggestedSender = '';
      }
      for (const id of [
        'email-domain',
        'email-dns',
        ...(source.name === 'resendSetupKey' ? ['email-domains', 'email-test'] : []),
      ]) {
        for (const result of panels.querySelectorAll(
          '[data-provider="' + id + '"] :is(.last-action,.result)',
        ))
          result.replaceChildren();
      }
    }
    if (source.name === 'emailFrom') suggestedSender = '';
  }
  function start(action, panels) {
    if (['resend-connect', 'email-domain', 'email-verify', 'email-status'].includes(action))
      review = null;
    if (action === 'resend-connect') {
      setFields(panels, 'resendSetupKey', '', true);
      panels.querySelector('[data-provider="email-domains"] .result')?.replaceChildren();
    }
  }
  function result(action, data, values, panels) {
    if (action === 'email-domains') {
      const domains = data.domains || [];
      if (!domains.length)
        return el('p', {}, 'Enter a domain you own in Email sending domain to add it to Resend.');
      const picker = el(
        'select',
        { id: 'resend-domains' },
        domains.map((item) =>
          el('option', { value: item.name }, item.name + (item.status ? ' · ' + item.status : '')),
        ),
      );
      return el(
        'div',
        { class: 'spaced' },
        el('label', { for: picker.id }, 'Domains in this Resend team'),
        picker,
        el(
          'div',
          { class: 'stack spaced' },
          button(
            'Use this sending domain',
            () => {
              setFields(panels, 'domain', picker.value, true);
              const next = panels.querySelector('[data-provider="email-domain"]');
              next.open = true;
              next.querySelector('input[name="domain"]').focus();
            },
            true,
          ),
        ),
      );
    }
    if (!['email-domain', 'email-verify', 'email-status', 'email-dns'].includes(action)) return;
    const name = values.domain.toLowerCase();
    review =
      data.sendingEnabled !== false && data.reviewId && data.records?.length
        ? { domain: name, id: data.reviewId }
        : null;
    if (data.status === 'verified' && data.sendingEnabled === true) {
      const input = panels.querySelector('input[name="emailFrom"]');
      if (input && (!input.value || input.value === suggestedSender)) {
        suggestedSender = 'hello@' + name;
        setFields(panels, 'emailFrom', suggestedSender);
        return el(
          'p',
          {},
          'Your suggested sender is ' +
            suggestedSender +
            '. You can edit it under Sender and test email.',
        );
      }
    }
  }
  function finish(panels) {
    review = null;
    setFields(panels, 'resendSetupKey', '');
    setFields(panels, 'resendKey', '');
  }
  return { definitions, changed, start, result, finish, from, sendingKey, setupKey };
}

function setFields(panels, name, value, notify = false) {
  const inputs = panels.querySelectorAll('input[name="' + name + '"]');
  for (const input of inputs) input.value = value;
  if (notify) inputs[0]?.dispatchEvent(new Event('input', { bubbles: true }));
}
