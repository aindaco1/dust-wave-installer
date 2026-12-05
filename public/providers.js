import { stripeCredentialImport } from './stripe-credentials.js';
import { copyValue, api, button, el, field, links, readForm, task } from './ui.js';
import { cloudflareTokenHelp, nativeCloudflareAccess, nativeGithubAccess } from './onboarding.js';
import { emailSetup } from './email-setup.js';
import { googleCalendarPanel } from './google-calendar.js';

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
const providerUrls = {
  github: 'https://cli.github.com/manual/gh_auth_login',
  cloudflare: 'https://dash.cloudflare.com/',
  tokens: 'https://dash.cloudflare.com/profile/api-tokens',
  turnstile: 'https://dash.cloudflare.com/?to=/:account/turnstile',
  stripe: 'https://dashboard.stripe.com/apikeys',
  stripeEndpoints: 'https://dashboard.stripe.com/test/webhooks',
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
  pattern: '(sk|rk)_test_.+',
  hint: 'Reveal the secret key beginning with sk_test_ or a restricted key beginning with rk_test_. The Worker uses it to contact Stripe.',
};
const publishableKey = {
  name: 'publishableKey',
  label: 'Stripe test publishable key',
  pattern: 'pk_test_[a-zA-Z0-9_]+',
  hint: 'Copy the key beginning with pk_test_ from the same sandbox. The storefront uses it in the browser.',
};
const captcha = [
  { name: 'siteKey', label: 'Turnstile site key' },
  { name: 'turnstileSecret', label: 'Turnstile secret key', type: 'password', secret: true },
];

export function recordList(records) {
  if (!Array.isArray(records) || !records.length) return null;
  return el(
    'ul',
    { class: 'paths' },
    records.map((record) =>
      el(
        'li',
        {},
        el('strong', {}, record.type + (record.status ? ' · ' + record.status : '')),
        copyValue('Name', record.name),
        copyValue('Value', record.value),
        record.priority == null ? null : copyValue('Priority', record.priority),
      ),
    ),
  );
}

function panel(settings, definition, { onResult, onStart, panels }) {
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
  const advanced =
    definition.advanced &&
    el(
      'details',
      { class: 'help' },
      el('summary', {}, definition.advanced.label),
      el(
        'div',
        { class: 'form-grid' },
        definition.advanced.fields.map((config) => field(config)),
      ),
    );
  const form = el(
    'form',
    { autocomplete: 'off', novalidate: true },
    controls,
    advanced,
    actionRow,
    result,
  );
  async function submit(action) {
    let values = {};
    if (action !== definition.connect) {
      const names = action.inputs;
      const invalid = [...form.elements].find(
        (input) => input.name && (!names || names.includes(input.name)) && !input.checkValidity(),
      );
      if (invalid) {
        const details = invalid.closest('details.help');
        if (details) details.open = true;
        invalid.reportValidity();
        return;
      }
      const all = readForm(form);
      values = names ? Object.fromEntries(names.map((name) => [name, all[name]])) : all;
    }
    lastAction.replaceChildren();
    onStart?.(action.id);
    await task({
      target: result,
      progress: action.progress,
      run: async () => {
        definition.check?.(values, action);
        const data = await api('POST', 'provider', { ...settings, ...values, action: action.id }).catch(error => {
          definition.onError?.(action.id);
          throw error;
        });
        if (data.url || data.pendingApproval) lastAction.textContent = 'Continue approval';
        else if (data.status) {
          lastAction.textContent = String(data.status).replace(/[-_]/g, ' ');
          lastAction.classList.toggle(
            'follow-up',
            !['active', 'verified', 'delivered', 'connected', 'ready'].includes(data.status),
          );
        } else {
          const states = {
            'cf-check': 'Account checked',
            'cloudflare-connect': 'Account access checked',
            deploy: 'Worker deployed',
            'github-status': 'Signed in',
            'github-login': 'Check sign-in',
            pages: 'Build requested',
            'pages-dns': 'DNS configured',
            turnstile: 'Widget configured',
            'workflow-access': 'Access saved',
          };
          lastAction.textContent = states[action.id] || 'Response received';
        }
        result.replaceChildren(el('span', {}, data.message || 'Step finished.'));
        if (!definition.deploymentReceipt) {
          const records = recordList(data.records);
          if (records) result.append(records);
          result.append(links(data.links || []));
        }
        if (data.url && action.id !== 'resend-connect') {
          const label =
            action.id === 'github-manifest'
              ? 'Approve publishing on GitHub'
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
    { class: 'provider', 'data-provider': primary.id },
    el('summary', {}, el('span', {}, definition.title), ' ', lastAction),
    el('p', {}, definition.text),
    definition.help,
    definition.steps
      ? el(
          'ol',
          { class: 'steps spaced' },
          definition.steps.map((text) => el('li', {}, text)),
        )
      : null,
    definition.suggestion
      ? button(definition.suggestion.label, () => definition.suggestion.apply(panels), true)
      : null,
    definition.preview ? definition.preview.map(([label, value]) => copyValue(label, value)) : null,
    links(definition.links),
    form,
  );
}

export function providerSetup(
  settings,
  onboardingAccountId = '',
  { hosted = false, native = false, onDeploy } = {},
) {
  const repoUrl =
    'https://github.com/' +
    encodeURIComponent(settings.owner) +
    '/' +
    encodeURIComponent(settings.repo);
  const isScheduler = settings.product === 'scheduler';
  const commerce = ['store', 'pool'].includes(settings.product);
  const panels = el('div', { class: 'panel providers' });
  const stripeImport = commerce ? stripeCredentialImport(panels, el) : null;
  const usesPages = !isScheduler;
  const email = emailSetup(settings, { cfAccount, cfToken, native });
  const definitions = [
    {
      title: 'GitHub connection',
      text: 'Check which GitHub account will own the repository. GitHub asks for workflow access so the installer can publish the app’s deployment files.',
      links: [
        native
          ? link('Open GitHub', 'https://github.com/')
          : link('GitHub sign-in help', providerUrls.github),
      ],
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
        {
          id: 'github-repo-settings',
          label: 'Check repository settings',
          progress: 'Reading the published repository’s settings…',
        },
      ],
    },
    {
      title: 'Cloudflare account',
      help: native ? cloudflareTokenHelp(settings.product) : null,
      text: native
        ? 'Approve access in your browser. The installer finds the Cloudflare accounts you can use.'
        : 'Authorize setup in Cloudflare, then choose your account. You can also check access with an account ID and scoped token.',
      connect: native
        ? null
        : {
            id: 'cloudflare-connect',
            label: 'Connect Cloudflare',
            progress:
              'Approve the connection in Cloudflare. Keep this tab open while the installer reads the available accounts…',
          },
      fields: native ? [] : [cfAccount, cfToken],
      advanced: native ? { label: 'Account details and scoped-token setup', fields: [cfAccount, cfToken] } : null,
      links: cfLinks,
      check: (values, action) => {
        if (action.token && !values.cloudflareToken)
          throw new Error('Enter your scoped setup token first.');
      },
      actions: [
        {
          id: 'cf-check',
          label: 'Check Cloudflare account',
          progress: 'Checking Cloudflare access…',
        },
        ...(hosted
          ? [
              {
                id: 'cloudflare-connect',
                token: true,
                inputs: ['cloudflareToken'],
                label: 'Connect using a scoped token',
                progress: 'Checking this token’s Cloudflare accounts…',
              },
            ]
          : []),
      ],
    },
  ];
  const siteHost = new URL(settings.siteUrl).hostname;
  const pagesHost = settings.owner.toLowerCase() + '.github.io';
  const pagesSettings = link('Open Pages settings for my repository', repoUrl + '/settings/pages');
  if (usesPages) {
    const serviceNote = commerce
      ? ' Visitors check out through your Cloudflare Worker and Stripe.'
      : '';
    definitions.push({
      title: 'GitHub Pages',
      text: native
        ? 'Deployment enables GitHub Pages and requests the first build. If the Pages build needs another attempt, use this step.' +
          serviceNote
        : 'Publish your static site from the repository’s GitHub Actions workflow.' +
          serviceNote +
          ' Availability depends on your GitHub plan and repository visibility.',
      links: [pagesSettings],
      actions: [
        {
          id: 'pages',
          label: 'Set up GitHub Pages',
          progress: 'Configuring GitHub Pages and requesting the site build…',
        },
      ],
    });
    if (siteHost !== pagesHost)
      definitions.push({
        title: 'Point the site address to Pages',
        text: native
          ? 'Deployment tries to connect your site address automatically. If it asks you to finish DNS, add this CNAME in Cloudflare or copy it to the provider that manages your domain.'
          : 'Once the custom domain is set in GitHub Pages, add this CNAME in Cloudflare. If another provider hosts your DNS, copy the record there.',
        preview: [
          ['Type', 'CNAME'],
          ['Hostname', siteHost],
          ['Target', pagesHost],
        ],
        fields: [cfAccount, cfToken],
        links: [pagesSettings, ...cfLinks],
        actions: [
          {
            id: 'pages-dns',
            label: 'Add Pages DNS record',
            progress: 'Checking the existing record and adding the GitHub Pages destination…',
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
  definitions.push(...email.definitions);
  if (commerce)
    definitions.push({
      title: 'Stripe sandbox',
      help: stripeImport.element,
      check: stripeImport.confirm,
      text:
        'Use a Stripe sandbox to set up checkout for this ' +
        (settings.product === 'pool' ? 'campaign site.' : 'storefront.'),
      steps: [
        'Create a Stripe account or sign in. In the account picker, choose Switch to sandbox and select or create the sandbox for this app.',
        'Open API keys in that sandbox. Import both test keys together, or paste the publishable key and a restricted or secret key into their fields.',
        'Choose Check Stripe sandbox. Confirm the account shown and use its API keys link to check the publishable key. These fields carry over to deployment.',
      ],
      links: [
        link('Create a Stripe account', 'https://dashboard.stripe.com/register'),
        link('Set up a Stripe sandbox', 'https://docs.stripe.com/sandboxes/dashboard/manage'),
        link('Open API keys in Stripe', providerUrls.stripe),
      ],
      fields: [
        {
          ...stripeKey,
          more: settings.product === 'pool'
            ? 'The sandbox check reads Checkout Sessions. Pool creates Checkout Sessions and customers, attaches payment methods, and creates PaymentIntents when a campaign settles.'
            : 'The sandbox check reads PaymentIntents. Store creates PaymentIntents for orders. Refunds and optional subscriptions use additional Stripe permissions.',
        },
        { ...publishableKey, optional: true },
      ],
      actions: [
        {
          id: 'stripe-sandbox',
          label: 'Check Stripe sandbox',
          progress: 'Reading the sandbox account and payment capabilities…',
        },
      ],
    });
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
          publishableKey,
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
      title: native ? 'Deploy your app' : 'Deploy to Cloudflare',
      deploymentReceipt: native,
      text: native
        ? 'Start a build in your own GitHub repository. The installer places deployment credentials in a temporary GitHub Actions environment to deploy the app to your Cloudflare account. Return here to check its progress.'
        : 'Create or configure the app resources in your selected Cloudflare account and deploy the Worker at ' +
          settings.workerUrl +
          '. Review resource usage and billing in Cloudflare.',
      links: [
        ...cfLinks,
        ...(isScheduler
          ? []
          : [
              commerce
                ? link(
                    'Open GitHub token settings',
                    'https://github.com/settings/personal-access-tokens',
                  )
                : link('Open installed GitHub Apps', repoUrl + '/settings/installations'),
            ]),
      ],
      fields: [cfAccount, cfToken, email.from, ...extra],
      check: stripeImport?.confirm,
      advanced: { label: 'Resend keys for deployment', fields: [email.setupKey, email.sendingKey] },
      actions: [
        {
          id: 'deploy',
          label: native ? 'Deploy app' : 'Deploy Worker',
          progress: native
            ? 'Preparing your GitHub Actions deployment…'
            : 'Configuring resources and deploying the Worker…',
        },
      ],
    });
  }
  if (commerce && !native)
    definitions.push({
      title: 'Repository deployment access',
      text: 'Optional. After deploying your Worker, save a scoped Cloudflare token in this repository’s GitHub Actions secrets and the account ID in its Actions variables. The repository can then deploy future Worker updates.',
      fields: [
        cfAccount,
        {
          name: 'workflowToken',
          label: 'Cloudflare token for GitHub Actions',
          type: 'password',
          secret: true,
          hint: 'Use a separate token with Workers Scripts Edit access for this account and the Worker resources used by your app.',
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
      text: 'After deploying the Worker, register its webhook using the key you entered under Stripe sandbox. The installer stores the signing secret in the Worker. Open Event deliveries in Stripe after a test checkout and look for an HTTP 2xx response.',
      preview: [['Webhook address', new URL('/webhooks/stripe', settings.workerUrl).href]],
      fields: [cfAccount, cfToken],
      advanced: {
        label: 'Webhook credentials and retries',
        fields: [
          {
            ...stripeKey,
            name: 'stripeSetupKey',
            label: 'Separate Stripe webhook setup key (optional)',
            optional: true,
            hint: 'For a restricted storefront key, use a separate test key from the same sandbox with permission to manage webhook endpoints. This key stays out of the Worker deployment.',
          },
          {
            name: 'webhookSecret',
            label: 'Signing secret for a retry (optional)',
            type: 'password',
            secret: true,
            optional: true,
            hint: 'Use when the installer asks for the existing endpoint’s secret. Open the endpoint in Stripe and reveal its signing secret.',
          },
        ],
      },
      check(values) {
        if (values.stripeSetupKey) return;
        values.stripeKey = panels
          .querySelector('[data-provider="stripe-sandbox"] input[name="stripeKey"]')
          .value.trim();
        if (!values.stripeKey)
          throw new Error(
            'Enter your test key under Stripe sandbox or add a separate webhook setup key here.',
          );
      },
      links: [link('Open test webhooks', providerUrls.stripeEndpoints)],
      actions: [
        {
          id: 'stripe-webhook',
          label: 'Set up test webhook',
          progress: 'Checking the sandbox endpoint and Worker…',
        },
        {
          id: 'stripe-status',
          label: 'Check webhook status',
          progress: 'Reading the registered endpoint and Worker signing-secret status…',
          inputs: ['accountId', 'cloudflareToken', 'stripeSetupKey'],
        },
      ],
    });
  function onResult(action, data, values) {
    if (action === 'cloudflare-connect' && data.pendingApproval) {
      return button(
        'Check Cloudflare approval',
        () => panels.querySelector('[data-provider="cf-check"] form > button').click(),
        true,
      );
    }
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
      if (hosted && choices.length === 1) {
        choices[0].click();
        return selected;
      }
      return el(
        'div',
        {},
        el('p', {}, 'Choose the account for this installation.'),
        el('div', { class: 'stack' }, choices),
        selected,
      );
    }
    if (action === 'deploy') {
      if (!native || ['building', 'pages-pending', 'ready'].includes(data.status))
        email.finish(panels);
      onDeploy?.(data);
    }
    if (action === 'resend-connect' || action.startsWith('email-')) return email.result(action, data, values, panels);
    if (action === 'stripe-sandbox' && data.stripeAccountId)
      return copyValue('Stripe sandbox account', data.stripeAccountId);
    if (action === 'turnstile') {
      for (const key of ['siteKey', 'turnstileSecret']) {
        const input = panels.querySelector('input[name="' + key + '"]');
        if (input && typeof data[key] === 'string') input.value = data[key];
      }
    }
  }
  const recovery = new Set(['github-status', 'cf-check', 'pages', 'pages-dns']);
  if (native)
    definitions.sort(
      (a, b) => Number(recovery.has(a.actions[0].id)) - Number(recovery.has(b.actions[0].id)),
    );
  for (const def of definitions) {
    if (native && def.actions[0].id === 'cf-check') {
      const selected = el('div');
      const access = nativeCloudflareAccess(settings, data => {
        selected.replaceChildren(onResult('cloudflare-connect', data, {}));
      }, () => {
        selected.replaceChildren();
        for (const input of panels.querySelectorAll('input[name="accountId"],input[name="cloudflareToken"],input[name="workflowToken"]'))
          input.value = '';
      });
      panels.append(panel(settings, {
        ...def, help: el('div', {}, access.element, selected, def.help),
      }, { onResult, onStart: () => { access.stop(); selected.replaceChildren(); }, panels }));
      continue;
    }
    if (native && def.actions[0].id === 'github-status') {
      const access = nativeGithubAccess();
      const connection = panel(
        settings,
        {
          ...def,
          help: access.element,
          links: [],
          actions: def.actions.filter((action) => action.id === 'github-repo-settings'),
        },
        { panels },
      );
      connection.addEventListener('toggle', () => {
        if (connection.open) access.check();
      });
      panels.append(connection);
      continue;
    }
    if (isScheduler && def.actions[0].id === 'deploy') {
      panels.append(
        googleCalendarPanel(settings, {
          hosted,
          native,
          copyValue,
          setCredentials: (credentials) => {
            for (const key of ['googleClientId', 'googleClientSecret']) {
              const input = panels.querySelector('input[name="' + key + '"]');
              if (input) input.value = credentials[key] || '';
            }
          },
        }),
      );
    }
    panels.append(
      panel(settings, def, { onResult, onStart: (action) => email.start(action, panels), panels }),
    );
  }
  email.attach(panels);
  if (onboardingAccountId) {
    for (const input of panels.querySelectorAll('input[name="accountId"]'))
      input.value = onboardingAccountId;
  }
  const reusable = new Set([
    'accountId',
    'cloudflareToken',
    'stripeKey',
    'publishableKey',
    'domain',
    'emailFrom',
    'resendSetupKey',
  ]);
  panels.addEventListener('input', (event) => {
    const source = event.target;
    if (!reusable.has(source.name)) return;
    email.changed(source, panels);
    if (source.name === 'stripeKey' || source.name === 'publishableKey') {
      for (const status of panels.querySelectorAll(
        ':is([data-provider="stripe-sandbox"],[data-provider="stripe-webhook"]) :is(.last-action,.result)',
      ))
        status.replaceChildren();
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
      native
        ? 'Start with ' +
            (settings.product === 'portfolio' ? 'Portfolio publishing access' : 'Connect Resend') +
            '. Work down the service steps, then choose Deploy app. You can reopen this installation to check the build.'
        : 'Choose a service to set it up. Shared fields carry over within this installation tab. Setup keys are never saved in the form.',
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
            'To offer Zoom meetings, register this redirect URI in your Zoom app, then connect it in Scheduler.',
          ),
          copyValue(
            'Zoom redirect URI',
            new URL('/api/admin/callback/zoom', settings.siteUrl).href,
          ),
          links([link('Create a Zoom app (optional)', providerUrls.zoom)]),
        )
      : null,
  );
}
