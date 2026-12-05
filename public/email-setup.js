import { api, button, el, isBusy, safeLink } from './ui.js';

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

export function emailSetup(settings, { cfAccount, cfToken, native = false }) {
  const recipient = settings.adminEmail;
  let review = null,
    suggestedSender = '';
  let domainEdited = false,
    senderEdited = false,
    timer,
    popup,
    generation = 0;
  const observe = (action, fields = {}) =>
    api('POST', 'provider', { ...settings, action, ...fields });
  function stop() {
    clearTimeout(timer);
    generation++;
  }
  function closeBlank() {
    if (popup) {
      try {
        if (popup.location.href === 'about:blank') popup.close();
      } catch {}
      popup = null;
    }
  }
  function approvalLink(url) {
    const link = safeLink('Authorize in Resend', url);
    if (
      !link ||
      link.origin !== 'https://api.resend.com' ||
      link.pathname !== '/oauth/authorize' ||
      !new URL(link.href).searchParams.has('state')
    ) {
      closeBlank();
      throw Error('Resend returned an unexpected approval link. Connect again.');
    }
    return link;
  }
  function authorize(url) {
    const link = approvalLink(url);
    try {
      if (native) window.location.assign(link.href);
      else if (popup && !popup.closed) popup.location.replace(link.href);
    } catch {
      // The approval link remains available when the host blocks automatic navigation.
      closeBlank();
    }
    popup = null;
    return link;
  }
  const host = new URL(settings.siteUrl).hostname;
  const suggestedDomain = /\.(?:github\.io|workers\.dev|pages\.dev)$/.test(host)
    ? ''
    : 'mail.' + host;
  const definitions = [
    {
      title: 'Connect Resend',
      text: 'Resend delivers your app’s email. Create a Resend account or sign in to the team that will own its sending domain.',
      steps: [
        'Choose Connect Resend and approve access for the team that owns your sending domain. If the browser stays here, use the approval link.',
        'Return here. The installer will find your sending domains and suggest a sender when one verified domain is available.',
      ],
      links: [
        { label: 'Create a Resend account', url: 'https://resend.com/signup' },
        { label: 'Open Resend API keys', url: 'https://resend.com/api-keys' },
      ],
      help: el(
        'details',
        { class: 'help' },
        el('summary', {}, 'Why does Resend ask for full access?'),
        el(
          'p',
          {},
          'Resend requires full access to list and verify team domains or create a sending-only key for your app. You approve any DNS changes or test messages separately. You can revoke the installer in your Resend team settings.',
        ),
      ),
      onError: (action) => {
        if (action === 'resend-connect') closeBlank();
      },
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
      if (source.name === 'domain') domainEdited = true;
      if (source.name === 'resendSetupKey') {
        stop();
        if (!domainEdited) setFields(panels, 'domain', '');
      }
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
    if (source.name === 'emailFrom') {
      senderEdited = true;
      suggestedSender = '';
    }
  }
  function start(action, panels) {
    if (['resend-connect', 'email-domain', 'email-verify', 'email-status'].includes(action))
      review = null;
    if (action === 'resend-connect') {
      setFields(panels, 'resendSetupKey', '', true);
      if (!domainEdited) setFields(panels, 'domain', '');
      stop();
      closeBlank();
      if (!native) {
        try {
          popup = window.open('about:blank', '_blank');
          if (popup) {
            popup.opener = null;
            popup.document.title = 'Connecting to Resend';
            popup.document.body.textContent = 'Opening Resend for approval…';
          }
        } catch {
          closeBlank();
        }
      }
      panels.querySelector('[data-provider="email-domains"] .result')?.replaceChildren();
    }
  }
  function suggest(panels, name) {
    const from = panels.querySelector('input[name="emailFrom"]');
    if (!from || senderEdited || (from.value && from.value !== suggestedSender)) return '';
    suggestedSender = 'hello@' + name;
    setFields(panels, 'emailFrom', suggestedSender);
    return (
      'Your suggested sender is ' +
      suggestedSender +
      '. You can edit it under Sender and test email.'
    );
  }
  function watch(panels, first, approval) {
    stop();
    const attempt = generation;
    const card = panels.querySelector('[data-provider="email-domains"]');
    const badge = card.querySelector('.last-action');
    const area = card.querySelector('.result');
    const active = () => attempt === generation && panels.isConnected;
    const later = (delay) => {
      timer = setTimeout(() => {
        if (active()) {
          if (isBusy()) later(1500);
          else update();
        }
      }, delay);
    };
    let loading = false,
      lastStatus;
    async function update(data) {
      if (loading) return;
      loading = true;
      try {
        data ||= await observe('resend-status');
        if (!active() || !data.status || data.status === 'idle') return;
        if (data.status === 'pending' && lastStatus === 'pending' && area.contains(approval)) {
          later(3000);
          return;
        }
        const hadFocus = area.contains(document.activeElement);
        badge.textContent = data.status;
        badge.classList.toggle('follow-up', data.status !== 'connected');
        const next = [el('p', {}, data.message || 'Resend connection checked.')];
        if (data.status === 'pending') {
          if (data.url && !approval) approval = approvalLink(data.url);
          if (approval) next.push(approval);
          next.push(
            button(
              'Check Resend approval',
              () => {
                clearTimeout(timer);
                update();
              },
              true,
            ),
          );
          later(3000);
        } else if (data.status === 'connected') {
          const list = await observe('email-domains');
          if (!active()) return;
          next.push(result('email-domains', list, {}, panels));
          if (Number.isFinite(data.expiresAt))
            later(Math.max(1500, data.expiresAt - Date.now() + 100));
        }
        area.replaceChildren(...next.filter(Boolean));
        lastStatus = data.status;
        if (hadFocus && document.activeElement === document.body)
          area.focus({ preventScroll: true });
      } catch (error) {
        if (!active()) return;
        lastStatus = undefined;
        badge.textContent = 'Check connection';
        badge.classList.add('follow-up');
        area.replaceChildren(
          el('p', {}, error.message),
          button('Check Resend approval', () => update(), true),
        );
        if (approval) area.append(approval);
      } finally {
        loading = false;
      }
    }
    update(first);
  }
  function attach(panels) {
    const card = panels.querySelector('[data-provider="email-domains"]');
    card.addEventListener('toggle', () => {
      if (card.open && generation === 0) watch(panels);
    });
  }
  function result(action, data, values, panels) {
    if (action === 'resend-connect') {
      const approval = authorize(data.url);
      watch(panels, data, approval);
      return;
    }
    if (action === 'email-domains') {
      const domains = data.domains || [];
      if (!domains.length)
        return el('p', {}, 'Enter a domain you own in Email sending domain to add it to Resend.');
      const chosen = panels.querySelector('input[name="domain"]').value.trim().toLowerCase();
      const verified = domains.filter((d) => d.status === 'verified');
      const candidate =
        verified.find((d) => d.name === chosen) ||
        (!domainEdited && verified.length === 1 ? verified[0] : null);
      let suggested;
      if (candidate) {
        setFields(panels, 'domain', candidate.name);
        suggested = suggest(panels, candidate.name);
      }
      const picker = el(
        'select',
        { id: 'resend-domains' },
        !candidate && !chosen && verified.length > 1
          ? el('option', { value: '' }, 'Choose a sending domain')
          : null,
        domains.map((item) =>
          el('option', { value: item.name }, item.name + (item.status ? ' · ' + item.status : '')),
        ),
      );
      const selection = el('p', { hidden: !suggested }, suggested || '');
      if (candidate) picker.value = candidate.name;
      else if (domains.some((d) => d.name === chosen)) picker.value = chosen;
      return el(
        'div',
        { class: 'spaced' },
        selection,
        el('label', { for: picker.id }, 'Domains in this Resend team'),
        picker,
        el(
          'div',
          { class: 'stack spaced' },
          button(
            'Use this sending domain',
            () => {
              if (!picker.value) {
                picker.focus();
                return;
              }
              setFields(panels, 'domain', picker.value, true);
              const isVerified = verified.some((d) => d.name === picker.value);
              selection.hidden = false;
              selection.textContent = isVerified
                ? suggest(panels, picker.value) ||
                  'Selected ' + picker.value + '. Review your sender email address below.'
                : 'Verify ' +
                  picker.value +
                  ' in Email sending domain before using it as a sender.';
              const next = panels.querySelector(
                '[data-provider="' + (isVerified ? 'email-test' : 'email-domain') + '"]',
              );
              next.open = true;
              next
                .querySelector('input[name="' + (isVerified ? 'emailFrom' : 'domain') + '"]')
                .focus();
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
      const suggestion = suggest(panels, name);
      if (suggestion) return el('p', {}, suggestion);
    }
  }
  function finish(panels) {
    stop();
    review = null;
    setFields(panels, 'resendSetupKey', '');
    setFields(panels, 'resendKey', '');
    const card = panels.querySelector('[data-provider="email-domains"]');
    card.querySelector('.last-action').textContent = '';
    card.querySelector('.result').textContent =
      'Connect Resend again if you need to change or check a sending domain.';
  }
  return { definitions, changed, start, result, finish, attach, from, sendingKey, setupKey };
}

function setFields(panels, name, value, notify = false) {
  const inputs = panels.querySelectorAll('input[name="' + name + '"]');
  for (const input of inputs) input.value = value;
  if (notify) inputs[0]?.dispatchEvent(new Event('input', { bubbles: true }));
}
