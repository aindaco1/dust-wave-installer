import { api, button, el, field, links, readForm, task } from './ui.js';

const cfAccount = {
  name: 'accountId',
  label: 'Cloudflare account ID',
  placeholder: '32-character account ID',
  hint: 'Choose an account in the Cloudflare account step, or paste the ID from its overview.',
};
const cfToken = {
  name: 'cloudflareToken',
  label: 'Cloudflare setup token',
  type: 'password',
  secret: true,
  optional: true,
  hint: 'Leave blank to use your linked Cloudflare account, or enter a scoped setup token.',
};
const resendSetup = {
  name: 'resendKey',
  label: 'Resend setup key (if using a key)',
  type: 'password',
  secret: true,
  optional: true,
  hint: 'Leave blank if you connected Resend. A setup key needs permission to manage domains.',
};
const senderKey = {
  name: 'resendKey',
  label: 'Resend sending key (if using a key)',
  type: 'password',
  secret: true,
  optional: true,
  hint: 'Use a sending-only key for your verified domain, or connect Resend to create one during deployment.',
};
const emailFrom = {
  name: 'emailFrom',
  label: 'Sender email address',
  type: 'email',
  placeholder: 'hello@your-domain.com',
};
const domainField = {
  name: 'domain',
  label: 'Sending domain',
  placeholder: 'mail.your-domain.com',
  more: 'This is the domain after @ in the address the app sends email from. You must control its DNS records.',
};
const providerUrls = {
  github: 'https://cli.github.com/manual/gh_auth_login',
  cloudflare: 'https://dash.cloudflare.com/',
  pages: 'https://dash.cloudflare.com/?to=/:account/workers-and-pages',
  tokens: 'https://dash.cloudflare.com/profile/api-tokens',
  turnstile: 'https://dash.cloudflare.com/?to=/:account/turnstile',
  domains: 'https://resend.com/domains',
  keys: 'https://resend.com/api-keys',
  stripe: 'https://dashboard.stripe.com/test/apikeys',
  stripeEndpoints: 'https://dashboard.stripe.com/test/webhooks',
  google: 'https://console.cloud.google.com/auth/clients',
  zoom: 'https://marketplace.zoom.us/develop/create',
};
const link = (label, url) => ({ label, url });
const cfLinks = [
  link('Cloudflare account', providerUrls.cloudflare),
  link('Create a setup token', providerUrls.tokens),
];
const stripeKey = {
  name: 'stripeKey',
  label: 'Stripe test secret key',
  type: 'password',
  secret: true,
  hint: 'Use the sandbox account for this installation.',
};
const captcha = [
  { name: 'siteKey', label: 'Turnstile site key' },
  { name: 'turnstileSecret', label: 'Turnstile secret key', type: 'password', secret: true },
];

function copyValue(label, value) {
  const text = String(value);
  const code = el('code', {}, text);
  const row = el('div', { class: 'copy-row' }, el('span', { class: 'fine' }, label), code);
  if (navigator.clipboard)
    row.append(
      button(
        'Copy ' + label.toLowerCase(),
        async (event) => {
          const control = event.currentTarget;
          try {
            await navigator.clipboard.writeText(text);
            control.textContent = 'Copied';
            control.setAttribute('aria-label', 'Copy ' + label.toLowerCase() + ' again');
          } catch {
            const range = document.createRange();
            range.selectNodeContents(code);
            const selection = document.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            control.textContent = 'Selected for copying';
          }
        },
        true,
      ),
    );
  return row;
}

function panel(settings, definition, onResult) {
  const lastAction = el('span', { class: 'last-action' });
  const result = el('div', {
    class: 'result',
    role: 'status',
    'aria-live': 'polite',
    tabindex: '-1',
  });
  const controls = el(
    'div',
    { class: 'form-grid' },
    (definition.fields || []).map((config) => field(config)),
  );
  const actionRow = el('div', { class: 'stack' });
  const form = el('form', { autocomplete: 'off' }, controls, actionRow, result);
  async function submit(action) {
    if (action !== definition.connect && !form.reportValidity()) return;
    const values = action === definition.connect ? {} : readForm(form);
    await task({
      target: result,
      progress: action.progress,
      run: async () => {
        definition.check?.(values);
        const data = await api('POST', 'provider', { ...settings, ...values, action: action.id });
        if (data.url) lastAction.textContent = 'Continue approval';
        else if (data.status) lastAction.textContent = String(data.status);
        else {
          const states = {
            'cf-check': 'Account checked',
            'cloudflare-connect': 'Account access checked',
            deploy: 'Worker deployed',
            'github-status': 'Signed in',
            'github-login': 'Check sign-in',
            pages: definition.completedLabel || 'Build requested',
            'pages-dns': 'DNS configured',
            'stripe-webhook': 'Endpoint configured',
            turnstile: 'Widget configured',
            'workflow-access': 'Access saved',
          };
          lastAction.textContent = states[action.id] || 'Response received';
        }
        result.replaceChildren(el('span', {}, data.message || 'Step finished.'));
        if (data.records?.length) {
          const list = el('ul', { class: 'paths' });
          for (const record of data.records) {
            const li = el(
              'li',
              {},
              el('strong', {}, record.type + (record.status ? ' · ' + record.status : '')),
              copyValue('Name', record.name),
              copyValue('Value', record.value),
            );
            if (record.priority != null) li.append(copyValue('Priority', record.priority));
            list.append(li);
          }
          result.append(list);
        }
        result.append(links(data.links || []) || '');
        if (data.url) {
          const label =
            action.id === 'github-manifest'
              ? 'Approve publishing on GitHub'
              : action.id === 'resend-connect'
                ? 'Authorize in Resend'
                : 'Open provider';
          result.append(links([link(label, data.url)]));
        }
        const followup = onResult?.(action.id, data, values);
        if (followup) result.append(followup);
      },
    });
  }
  if (definition.connect)
    form.prepend(button(definition.connect.label, () => submit(definition.connect)));
  const [primary, ...alternatives] = definition.actions;
  actionRow.append(el('button', { type: 'submit', class: 'button' }, primary.label));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit(primary);
  });
  for (const action of alternatives)
    actionRow.append(button(action.label, () => submit(action), true));
  return el(
    'details',
    { class: 'provider' },
    el('summary', {}, el('span', {}, definition.title), ' ', lastAction),
    el('p', {}, definition.text),
    definition.preview ? definition.preview.map(([label, value]) => copyValue(label, value)) : null,
    definition.extra || null,
    links(definition.links),
    form,
  );
}

export function providerSetup(settings) {
  const repoUrl =
    'https://github.com/' +
    encodeURIComponent(settings.owner) +
    '/' +
    encodeURIComponent(settings.repo);
  const isScheduler = settings.product === 'scheduler';
  const commerce = ['store', 'pool'].includes(settings.product);
  const usesPages = !isScheduler;
  let reviewedDomain = '';
  const definitions = [
    {
      title: 'GitHub connection',
      text: 'Check which GitHub account will own the repository. GitHub asks for workflow access so the installer can publish the app’s deployment files.',
      links: [link('GitHub sign-in help', providerUrls.github)],
      actions: [
        {
          id: 'github-status',
          label: 'Check GitHub connection',
          progress: 'Checking the GitHub account…',
        },
        {
          id: 'github-login',
          label: 'Sign in to GitHub',
          progress: 'Preparing GitHub device authorization…',
        },
      ],
    },
    {
      title: 'Cloudflare account',
      text: 'Authorize setup in Cloudflare, then choose your account. You can also check access with an account ID and scoped token.',
      connect: {
        id: 'cloudflare-connect',
        label: 'Connect Cloudflare',
        progress:
          'Approve the connection in Cloudflare. Keep this tab open while the installer reads the available accounts…',
      },
      fields: [cfAccount, cfToken],
      links: cfLinks,
      actions: [
        {
          id: 'cf-check',
          label: 'Check Cloudflare account',
          progress: 'Checking Cloudflare access…',
        },
      ],
    },
  ];
  const siteHost = new URL(settings.siteUrl).hostname;
  const pagesDocs = commerce
    ? [link('Open Cloudflare Workers & Pages', providerUrls.pages), ...cfLinks]
    : [link('Open Pages settings for my repository', repoUrl + '/settings/pages')];
  if (usesPages) {
    definitions.push({
      title: commerce ? 'Cloudflare Pages' : 'GitHub Pages',
      text: commerce
        ? 'Create or confirm the Cloudflare Pages project in your account and register the public site address. Your GitHub repository supplies the site files.'
        : 'After publishing the repository, enable Pages for its existing site workflow. Availability depends on your GitHub plan and repository visibility.',
      fields: commerce ? [cfAccount, cfToken] : [],
      links: pagesDocs,
      completedLabel: commerce ? 'Project configured' : 'Build requested',
      actions: [
        {
          id: 'pages',
          label: commerce ? 'Set up Cloudflare Pages' : 'Set up Pages',
          progress: commerce
            ? 'Configuring the Cloudflare Pages project and domain…'
            : 'Checking the repository and configuring Pages…',
        },
      ],
    });
  }
  const pagesPreview = el('div', { class: 'pages-record' });
  let pagesAccount = '';
  function showPagesRecord(target) {
    if (target)
      pagesPreview.replaceChildren(
        copyValue('Type', 'CNAME'),
        copyValue('Hostname', siteHost),
        copyValue('Target', target),
      );
    else
      pagesPreview.replaceChildren(
        el(
          'p',
          {},
          'Complete Cloudflare Pages setup above to see the CNAME target assigned to this project.',
        ),
      );
  }
  if (commerce) showPagesRecord('');
  if (
    usesPages &&
    !(commerce ? siteHost.endsWith('.pages.dev') : siteHost.endsWith('.github.io'))
  ) {
    definitions.push({
      title: 'Point the site address to Pages',
      text: 'Create a Cloudflare DNS record for your public site. If DNS is hosted elsewhere, enter the record at that provider.',
      extra: commerce ? pagesPreview : null,
      preview: commerce
        ? null
        : [
            ['Type', 'CNAME'],
            ['Hostname', siteHost],
            ['Target', settings.owner.toLowerCase() + '.github.io'],
          ],
      check: commerce
        ? (values) => {
            if (!pagesAccount || pagesAccount !== values.accountId)
              throw new Error(
                'Complete Cloudflare Pages setup for this account, then review the CNAME target before adding the record.',
              );
          }
        : null,
      fields: [cfAccount, cfToken],
      links: commerce ? pagesDocs : [...pagesDocs, ...cfLinks],
      actions: [
        {
          id: 'pages-dns',
          label: 'Add Pages DNS record',
          progress: 'Checking the existing DNS record and adding the Pages destination…',
        },
      ],
    });
  }
  if (settings.product === 'portfolio')
    definitions.push({
      title: 'Portfolio publishing access',
      text: 'Register an owner-controlled GitHub App to save and publish projects. Approve its permissions and install it on this repository. Finish Worker deployment in the same launcher session.',
      links: [link('Open installed GitHub Apps', repoUrl + '/settings/installations')],
      actions: [
        {
          id: 'github-manifest',
          label: 'Prepare GitHub approval',
          progress: 'Preparing the approval link for the publishing app…',
        },
      ],
    });
  definitions.push(
    {
      title: 'Connect Resend',
      text: 'Authorize temporary full-access setup to configure a sending domain and create a sending-only key for the app. You can also enter your own keys in the steps below.',
      links: [link('Manage domains in Resend', providerUrls.domains)],
      actions: [
        {
          id: 'resend-connect',
          label: 'Connect Resend',
          progress: 'Preparing Resend authorization…',
        },
      ],
    },
    {
      title: 'Email sending domain',
      text: 'Add or find your Resend domain, then verify it after applying the DNS records. A pending record may take time to propagate.',
      fields: [domainField, resendSetup],
      links: [
        link('Open Resend domains', providerUrls.domains),
        link('Open Resend API keys', providerUrls.keys),
      ],
      actions: [
        {
          id: 'email-domain',
          label: 'Find or add domain',
          progress: 'Looking up the sending domain…',
        },
        {
          id: 'email-verify',
          label: 'Check domain verification',
          progress: 'Checking DNS verification with Resend…',
        },
      ],
    },
    {
      title: 'Apply email DNS records',
      text: 'First review the records under Email sending domain. Use this step to add them to a Cloudflare-managed zone and recheck verification.',
      check: (values) => {
        if (!reviewedDomain || reviewedDomain !== values.domain.toLowerCase())
          throw new Error(
            'Find your sending domain and review its records above before applying DNS changes.',
          );
      },
      fields: [domainField, resendSetup, cfAccount, cfToken],
      links: [link('Open DNS settings in Cloudflare', providerUrls.cloudflare)],
      actions: [
        {
          id: 'email-dns',
          label: 'Add reviewed records',
          progress: 'Comparing the DNS records and applying missing entries…',
        },
      ],
    },
  );
  if (isScheduler || commerce)
    definitions.push({
      title: 'Turnstile widget',
      text: 'Create the anti-spam widget for your site. Its keys fill the Cloudflare deployment form in this tab.',
      fields: [cfAccount, cfToken],
      links: [link('Open Turnstile', providerUrls.turnstile)],
      actions: [
        { id: 'turnstile', label: 'Set up Turnstile', progress: 'Preparing the Turnstile widget…' },
      ],
    });
  {
    const extra = commerce
      ? [
          stripeKey,
          { name: 'publishableKey', label: 'Stripe test publishable key' },
          {
            name: 'publishingToken',
            label: 'GitHub publishing token',
            type: 'password',
            secret: true,
            hint: 'Use a token scoped to this repository.',
          },
          ...captcha,
        ]
      : isScheduler
        ? [
            { name: 'googleClientId', label: 'Google web client ID' },
            {
              name: 'googleClientSecret',
              label: 'Google web client secret',
              type: 'password',
              secret: true,
            },
            ...captcha,
          ]
        : [
            {
              name: 'githubClientId',
              label: 'Publishing GitHub App client ID',
              optional: true,
              hint: 'Leave the app credentials blank if you completed Portfolio publishing access in this session.',
            },
            { name: 'githubInstallationId', label: 'GitHub App installation ID', optional: true },
            {
              name: 'githubPrivateKey',
              label: 'Publishing app private key (PEM)',
              multiline: true,
              wide: true,
              secret: true,
              optional: true,
              hint: 'For manual setup, use the private key for the GitHub App installed in this repository.',
            },
          ];
    definitions.push({
      title: 'Deploy to Cloudflare',
      text:
        'Create or configure the app resources in your selected Cloudflare account and deploy the Worker at ' +
        settings.workerUrl +
        '. Review resource usage and billing in Cloudflare.',
      links: [
        ...cfLinks,
        isScheduler
          ? link('Open Google OAuth clients', providerUrls.google)
          : commerce
            ? link(
                'Open GitHub token settings',
                'https://github.com/settings/personal-access-tokens',
              )
            : link('Open installed GitHub Apps', repoUrl + '/settings/installations'),
      ],
      fields: [cfAccount, cfToken, emailFrom, senderKey, ...extra],
      actions: [
        {
          id: 'deploy',
          label: 'Deploy Worker',
          progress: 'Configuring resources and deploying the Worker…',
        },
      ],
    });
  }
  if (commerce)
    definitions.push({
      title: 'Repository deployment access',
      text: 'After your first Worker deployment, save a deployment-scoped Cloudflare token in this repository’s GitHub Actions secrets and the account ID in its Actions variables. GitHub workflows will be able to deploy this app’s Worker and Cloudflare Pages site.',
      fields: [
        cfAccount,
        {
          name: 'workflowToken',
          label: 'Cloudflare token for GitHub Actions',
          type: 'password',
          secret: true,
          hint: 'Use a separate token with Cloudflare Pages Edit and Workers Scripts Edit access for this account and the app’s required resources.',
        },
      ],
      links: [
        link('Open Actions secrets and variables', repoUrl + '/settings/secrets/actions'),
        link('Create a deployment token', providerUrls.tokens),
      ],
      actions: [
        {
          id: 'workflow-access',
          label: 'Save deployment access on GitHub',
          progress: 'Checking the repository and saving its deployment access…',
        },
      ],
    });
  if (commerce)
    definitions.push({
      title: 'Stripe test webhook',
      text: 'Connect this app’s deployed sandbox Worker to Stripe test events. The signing secret is stored in the selected Cloudflare Worker.',
      fields: [
        cfAccount,
        cfToken,
        stripeKey,
        {
          name: 'webhookSecret',
          label: 'Signing secret for a retry (optional)',
          type: 'password',
          secret: true,
          optional: true,
          hint: 'Use only when the installer asks for the existing endpoint’s secret.',
        },
      ],
      links: [
        link('Open Stripe test API keys', providerUrls.stripe),
        link('Open test webhooks', providerUrls.stripeEndpoints),
      ],
      actions: [
        {
          id: 'stripe-webhook',
          label: 'Set up test webhook',
          progress: 'Checking the sandbox endpoint and Worker…',
        },
      ],
    });
  const panels = el('div', { class: 'panel providers' });
  function onResult(action, data, values) {
    if (action === 'cloudflare-connect' && Array.isArray(data.accounts)) {
      const accounts = data.accounts.filter((account) => /^[a-f0-9]{32}$/i.test(account?.id));
      if (!accounts.length)
        return el(
          'p',
          {},
          'No accounts were listed. Check your Cloudflare permissions or enter a scoped token.',
        );
      const selected = el('p', { class: 'fine', 'aria-live': 'polite' });
      const choices = accounts.map((account) =>
        button(
          'Use ' + (account.name || account.id),
          () => {
            const input = panels.querySelector('input[name="accountId"]');
            const changed = input.value !== account.id;
            input.value = account.id;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            for (const field of panels.querySelectorAll('input[name="cloudflareToken"]'))
              field.value = '';
            if (changed) {
              const deploymentToken = panels.querySelector('input[name="workflowToken"]');
              if (deploymentToken) deploymentToken.value = '';
            }
            selected.textContent =
              'Selected ' + (account.name || account.id) + ' for this installation.';
          },
          true,
        ),
      );
      return el(
        'div',
        {},
        el('p', {}, 'Choose the account for this installation.'),
        el('div', { class: 'stack' }, choices),
        selected,
      );
    }
    if (['email-domain', 'email-verify'].includes(action))
      reviewedDomain = data.records?.length ? values.domain.toLowerCase() : '';
    if (action === 'pages' && commerce) {
      const target =
        data.pagesHost ||
        data.records?.find((record) => record.type === 'CNAME' && record.name === siteHost)?.value;
      if (typeof target === 'string' && /^[a-z0-9-]+\.pages\.dev$/i.test(target)) {
        pagesAccount = values.accountId;
        showPagesRecord(target);
      } else {
        pagesAccount = '';
        showPagesRecord('');
      }
    }
    if (action === 'turnstile') {
      for (const key of ['siteKey', 'turnstileSecret']) {
        const input = panels.querySelector('input[name="' + key + '"]');
        if (input && typeof data[key] === 'string') input.value = data[key];
      }
    }
  }
  for (const def of definitions) panels.append(panel(settings, def, onResult));
  const reusable = new Set(['accountId', 'cloudflareToken', 'stripeKey', 'domain']);
  panels.addEventListener('input', (event) => {
    const source = event.target;
    if (!reusable.has(source.name)) return;
    if (source.name === 'accountId' && pagesAccount && source.value !== pagesAccount) {
      pagesAccount = '';
      showPagesRecord('');
    }
    for (const input of panels.querySelectorAll('input')) {
      if (input !== source && input.name === source.name) input.value = source.value;
    }
  });
  return el(
    'section',
    {},
    el('h2', {}, 'Connect services'),
    el(
      'p',
      { class: 'intro' },
      'Choose a service to set it up. Shared fields carry over within this installation tab. Setup keys are never saved in the form.',
    ),
    panels,
    isScheduler
      ? el(
          'div',
          { class: 'panel' },
          el('h3', {}, 'Calendar callbacks'),
          el(
            'p',
            { class: 'fine' },
            'Register these addresses with the providers you choose, then connect them in Scheduler.',
          ),
          copyValue(
            'Google redirect URI',
            new URL('/api/admin/callback/google', settings.siteUrl).href,
          ),
          copyValue(
            'Zoom redirect URI',
            new URL('/api/admin/callback/zoom', settings.siteUrl).href,
          ),
          links([
            link('Google OAuth clients', providerUrls.google),
            link('Zoom app creation', providerUrls.zoom),
          ]),
        )
      : null,
  );
}
