import { api, button, el, links, safeLink, task } from './ui.js';

const resultBox = () => el('div', { class: 'result', role: 'status', tabindex: '-1' });
const option = (value, label = value) => el('option', { value }, label);
const row = (...controls) => el('div', { class: 'stack spaced' }, ...controls);
const select = (id, label, options) =>
  el('div', { class: 'field' }, el('label', { for: id }, label), el('select', { id }, options));
const notice = (text) => el('p', { class: 'fine' }, text);

function request(target, action, values, progress, done) {
  return task({
    target,
    progress,
    run: async () => {
      const data = await api('POST', 'provider', { action, ...values });
      target.replaceChildren();
      if (data.message) target.append(el('p', {}, data.message));
      if (data.links?.length) target.append(links(data.links));
      await done?.(data);
    },
  });
}

export function computerCheck(product) {
  const result = resultBox();
  return el(
    'div',
    {},
    row(
      button(
        'Check this computer',
        () => request(result, 'setup-tools', { product }, 'Checking the tools for this app…'),
        true,
      ),
    ),
    result,
  );
}

export function detectedTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}

export function timezoneField(value) {
  const detected = detectedTimezone();
  let options;
  try {
    options = Intl.supportedValuesOf('timeZone');
  } catch {
    options = [
      'America/Denver',
      'America/Los_Angeles',
      'America/New_York',
      'Europe/London',
      'Asia/Tokyo',
      'Australia/Sydney',
    ];
  }
  const zones = [...new Set(['UTC', detected, value, ...options].filter(Boolean))].sort();
  const item = select('timezone', 'Time zone', [
    ...zones.map((zone) => option(zone)),
    option('other', 'Enter another time zone…'),
  ]);
  const control = item.querySelector('select');
  control.value = value || detected || 'UTC';
  control.setAttribute('aria-describedby', 'timezone-hint');
  const custom = el('input', {
    id: 'timezone-custom',
    type: 'text',
    placeholder: 'e.g. Pacific/Chatham',
    autocapitalize: 'none',
    spellcheck: 'false',
  });
  const manual = el(
    'div',
    { class: 'spaced', hidden: true },
    el('label', { for: custom.id }, 'Time zone name'),
    custom,
  );
  item.append(
    el(
      'p',
      { class: 'hint', id: 'timezone-hint' },
      detected
        ? 'Detected on this device: ' + detected + '. Choose the time zone for your app.'
        : 'Select the time zone for your app. UTC is the default.',
    ),
    manual,
  );
  control.addEventListener('change', () => {
    manual.hidden = control.value !== 'other';
    custom.required = !manual.hidden;
    if (!manual.hidden) custom.focus();
  });
  return { item, value: () => (control.value === 'other' ? custom.value.trim() : control.value) };
}

function displayChoice(id, label, items, selected, applyLabel, apply) {
  const picker = select(
    id,
    label,
    items.map((item) => option(item.value, item.label)),
  );
  const control = picker.querySelector('select');
  if (items.some((item) => item.value === selected)) control.value = selected;
  return el(
    'div',
    { class: 'choice-line' },
    picker,
    button(applyLabel, () => apply(control.value), true),
  );
}

const githubTokenSettings = 'https://github.com/settings/tokens';
function githubTokenLink(createUrl) {
  const create = safeLink('', createUrl);
  return create?.origin === 'https://github.com' && create.pathname === '/settings/tokens/new'
    ? create.href
    : null;
}

export function nativeGithubAccess(onIdentity) {
  const call = (action, fields) => api('POST', 'provider', { action, ...fields });
  const message = resultBox();
  const token = el('input', {
    type: 'password',
    autocomplete: 'new-password',
    autocapitalize: 'none',
    spellcheck: 'false',
    maxlength: 512,
  });
  const create = safeLink('Create a GitHub setup token', githubTokenSettings);
  const revocation = el(
    'details',
    { class: 'help' },
    el('summary', {}, 'What access am I granting?'),
    notice(
      'This classic token can update public repositories you can access and their workflows. The installer also reads your account, verified email and organization memberships.',
    ),
    notice(
      'The installer keeps the token in memory until you quit. To switch accounts, reopen the installer and connect the intended account. You can revoke the token in GitHub after setup.',
    ),
    safeLink('Manage or revoke GitHub tokens', githubTokenSettings),
  );
  const verify = button('Connect this GitHub account', submit, true);
  const entry = el(
    'div',
    { class: 'token-entry', hidden: true },
    notice(
      'Open GitHub, confirm you’re signed in to the account that should own this site, and create a classic token. The link selects the permissions. Choose a 7-day expiration, then copy the token.',
    ),
    create,
    el('label', {}, 'GitHub setup token', token),
    verify,
  );
  const begin = button('Sign in to GitHub', () => run('github-connect'), true);
  const approved = button('I’ve approved GitHub access', () => run('github-status'), true);
  const recheck = button('Check GitHub connection', () => run('github-status'), true);
  const manual = button(
    'Use a GitHub setup token instead',
    () => {
      entry.hidden = false;
      manual.hidden = true;
      token.focus();
    },
    true,
  );
  manual.hidden = true;
  const element = el(
    'div',
    {},
    safeLink('Create a GitHub account', 'https://github.com/signup'),
    row(begin, approved, recheck, manual),
    entry,
    revocation,
    message,
  );
  begin.hidden = true;
  approved.hidden = true;
  function submit() {
    const value = token.value.trim();
    token.value = '';
    if (!value) {
      message.textContent = 'Paste the token you just copied from GitHub.';
      token.focus();
      return;
    }
    return run('github-token', { githubToken: value });
  }
  token.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submit();
    }
  });
  let generation = 0;
  async function apply(data, initiated, attempt) {
    if (attempt !== generation || !element.isConnected) return;
    begin.hidden = true;
    approved.hidden = true;
    entry.hidden = true;
    const createUrl = githubTokenLink(data.createUrl);
    if (createUrl) create.href = createUrl;
    manual.hidden = !createUrl || ['connected', 'token-required'].includes(data.status);
    recheck.hidden = ['pending', 'signed-out', 'token-required'].includes(data.status);
    message.replaceChildren();
    if (data.status === 'connected' && data.login) {
      message.textContent = 'Signed in as ' + data.login + '.';
      if (onIdentity) await onIdentity(data.login);
    } else if (data.status === 'token-required') {
      if (!createUrl)
        throw Error('Could not obtain the GitHub setup link. Check your connection again.');
      entry.hidden = false;
      message.textContent = 'Connect the GitHub account that will own this installation.';
    } else if ((data.status === 'pending' || initiated) && (data.links?.length || data.url)) {
      message.append(
        notice(data.message || 'Approve access in your browser, then return here.'),
        links(data.links || []),
      );
      if (data.url) message.append(safeLink('Continue on GitHub', data.url));
      approved.hidden = false;
    } else {
      begin.hidden = false;
      message.textContent =
        data.message || 'Sign in to the GitHub account that will own this site.';
    }
  }
  function run(action, fields = {}) {
    const attempt = ++generation;
    return task({
      target: message,
      progress:
        action === 'github-token'
          ? 'Verifying the token and account with GitHub…'
          : 'Checking GitHub sign-in…',
      run: async () => {
        const data = await call(action, fields);
        await apply(data, action === 'github-connect', attempt);
      },
    });
  }
  async function check() {
    const attempt = ++generation;
    try {
      await apply(await call('github-status'), false, attempt);
    } catch (error) {
      if (attempt !== generation || !element.isConnected) return;
      message.textContent = error.message;
      begin.hidden = false;
    }
  }
  return { element, check };
}

export function githubGuide(state, read, apply, fields, options = {}) {
  const hosted = !!options.identity;
  const status = resultBox();
  const choices = el('div');
  const check = resultBox();
  function displayOwners() {
    choices.replaceChildren();
    if (!state.owners?.length) return;
    choices.append(
      displayChoice(
        'owner-list',
        'Available GitHub owners',
        state.owners.map((owner) => ({ value: owner.login, label: owner.login })),
        read().owner || state.login,
        'Use this owner',
        (owner) => {
          apply({ owner });
          status.textContent = 'Selected ' + owner + ' as the GitHub owner.';
        },
      ),
    );
  }
  function found(data) {
    const previousLogin = state.login;
    state.owners = data.owners || [];
    state.login = data.login;
    const personal = state.owners.some((owner) => owner.login === data.login);
    const fill = {};
    const switchedAccount = options.native && previousLogin && previousLogin !== data.login;
    if ((!read().owner || switchedAccount) && personal && (!hosted || !options.edited('owner')))
      fill.owner = data.login;
    if (switchedAccount && !options.edited('adminEmail')) fill.adminEmail = data.email || '';
    if (hosted && !read().adminEmail && !options.edited('adminEmail') && data.email)
      fill.adminEmail = data.email;
    if (Object.keys(fill).length) apply(fill, false);
    displayOwners();
    status.textContent = options.native
      ? read().owner
        ? 'Your site will belong to ' + read().owner + '.'
        : 'Choose a repository owner below.'
      : hosted
        ? 'Signed in as ' +
          data.login +
          '.' +
          (read().owner
            ? ' Your site will belong to ' + read().owner + '.'
            : ' Choose your repository owner below.')
        : fill.owner
          ? 'Filled in your GitHub username. You can choose a different owner below.'
          : state.owners.length
            ? 'Choose the account that will own this repository.'
            : 'GitHub returned no accounts. Check your sign-in or enter the owner below.';
  }
  const find = () => {
    state.owners = [];
    displayOwners();
    if (hosted) return discover(true);
    return request(status, 'github-owners', {}, 'Finding your GitHub accounts…', found);
  };
  displayOwners();
  const init = button(
    'Sign in to GitHub',
    () => {
      state.owners = [];
      displayOwners();
      return request(status, 'github-login', {}, 'Opening GitHub sign-in…', (data) => {
        if (data.url) status.append(safeLink('Continue on GitHub', data.url));
        status.append(
          notice(
            hosted
              ? 'Approve access on GitHub, then return here to continue.'
              : 'After approval, return here and choose Find GitHub accounts.',
          ),
        );
        if (hosted) {
          init.hidden = true;
          again.hidden = false;
        }
      });
    },
    true,
  );
  const repoCheck = button(
    'Check repository name',
    () => {
      const { owner, repo, product } = read();
      if (!owner || !repo) {
        check.textContent = 'Enter or select an owner and enter a repository name first.';
        return;
      }
      request(
        check,
        'github-repo-check',
        { owner, repo, product },
        'Checking the name on GitHub…',
        (data) => {
          check.classList.toggle('error', data.available === false);
          if (data.suggestion)
            check.append(
              row(
                button(
                  'Use suggested name',
                  () => {
                    apply({ repo: data.suggestion });
                    check.classList.remove('error');
                    check.textContent = 'Updated the repository name to ' + data.suggestion + '.';
                    check.focus();
                  },
                  true,
                ),
              ),
            );
          if (!data.message)
            check.prepend(
              data.available ? 'The name is available.' : 'Choose another repository name.',
            );
        },
      );
    },
    true,
  );
  const again = button('I’ve approved GitHub access', find, true);
  const overrides = el(
    'details',
    { class: 'guide-options' },
    el('summary', {}, 'Change GitHub account or repository'),
    choices,
    fields,
    row(repoCheck),
    check,
  );
  const access =
    options.native &&
    nativeGithubAccess(async (login) => {
      const data = await options.identity(true);
      if (!section.isConnected) return;
      if (data.login !== login)
        throw Error('The signed-in account changed. Check your GitHub connection again.');
      found(data);
    });
  const section = hosted
    ? el(
        'section',
        { class: 'panel guide' },
        el('h2', {}, 'GitHub account'),
        status,
        access ? access.element : row(init, again),
        overrides,
      )
    : el(
        'section',
        { class: 'panel guide' },
        el('h2', {}, 'GitHub repository'),
        notice(
          'GitHub stores the files for your installation. Sign in, then find your personal account or organization. You can also enter the owner below.',
        ),
        safeLink('Create a GitHub account', 'https://github.com/signup'),
        row(init, button('Find GitHub accounts', find, true)),
        status,
        choices,
        fields,
        row(repoCheck),
        check,
      );
  if (hosted) {
    init.hidden = true;
    again.hidden = true;
  }
  async function discover(force = false) {
    if (access) return access.check();
    status.textContent = 'Finding your GitHub account…';
    try {
      const data = await options.identity(force);
      if (!section.isConnected) return;
      if (!data.login) throw new Error('GitHub requires sign-in.');
      found(data);
      init.hidden = true;
      again.hidden = true;
    } catch {
      if (!section.isConnected) return;
      state.owners = [];
      state.login = '';
      status.textContent = 'Sign in to GitHub to create a repository in your account.';
      init.hidden = false;
      again.hidden = true;
    }
  }
  return {
    section,
    discover,
    openOptions() {
      overrides.open = true;
    },
    changed() {
      check.replaceChildren();
    },
  };
}

function pages(owner) {
  return /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(owner)
    ? owner.toLowerCase() + '.github.io'
    : '';
}

export function cloudflareTokenHelp(product) {
  const resources = {
    scheduler: 'Scheduler uses a Turnstile widget.',
    portfolio: 'Portfolio creates a D1 database for editor sessions.',
    pool: 'Pool creates Workers KV namespaces and a Turnstile widget.',
    store:
      'Store creates Workers KV namespaces, an R2 bucket for downloads and a Turnstile widget.',
  };
  return el(
    'details',
    { class: 'help' },
    el('summary', {}, 'Which Cloudflare permissions do I need?'),
    el(
      'p',
      {},
      'In API Tokens, choose Create Token. Limit access to the account that will host this app and the zones (domains) you own. Give it read access to account settings, zones, DNS and Workers to find available addresses.',
    ),
    el(
      'p',
      {},
      'To deploy with the same token, allow it to create Workers and edit the resources for this app. ' +
        resources[product] +
        ' Allow Workers Routes edits for a custom Worker domain, and DNS edits if you want the installer to add records.',
    ),
    safeLink(
      'Cloudflare’s guide to Worker access',
      'https://developers.cloudflare.com/workers/authorization/workers/',
    ),
  );
}

export function cloudflareGuide(product, state, read, apply, fields, options = {}) {
  const hosted = options.hosted;
  const staticSite = product !== 'scheduler';
  const region = resultBox(),
    selection = el('div'),
    addressEditor = el('div');
  const pagesHint = el('p', { class: 'hint' }),
    pagesStatus = resultBox();
  let changedPreview = () => {};
  let proposalForReview = () => null;
  const root =
    staticSite &&
    el(
      'div',
      { class: 'address-root' },
      el('strong', {}, 'GitHub Pages address'),
      pagesHint,
      button(
        'Use GitHub Pages address',
        () => {
          const rootHost = pages(read().owner);
          if (!rootHost) {
            pagesStatus.textContent = 'Enter or select your GitHub owner first.';
            return;
          }
          apply({ siteUrl: 'https://' + rootHost, repo: rootHost });
          pagesStatus.textContent =
            'Updated the public site and repository. Check the repository name on GitHub before publishing.';
        },
        true,
      ),
      pagesStatus,
    );
  function changed() {
    if (staticSite) {
      const host = pages(read().owner);
      pagesHint.textContent = host
        ? 'Use https://' +
          host +
          ' with a repository named ' +
          host +
          '. Each account has one root Pages address.'
        : 'Select a GitHub owner to see the free hostname for its root site.';
    }
    changedPreview();
  }
  const accountChoices = () => {
    selection.replaceChildren();
    if (!state.accounts?.length || (hosted && state.accounts.length === 1)) return;
    selection.append(
      displayChoice(
        'cf-accounts',
        'Available Cloudflare accounts',
        state.accounts.map((a) => ({ value: a.id, label: a.name || a.id })),
        state.accountId,
        'Find domains and addresses',
        (accountId) =>
          task({
            target: region,
            progress: 'Looking up hosting addresses…',
            run: () => loadDomains(accountId),
          }),
      ),
    );
    selection.querySelector('select').addEventListener('change', () => {
      state.accountId = '';
      state.discovery = null;
      state.address = null;
      renderAddress();
      region.textContent = 'Choose Find domains and addresses to use this account.';
    });
  };
  async function loadDomains(accountId) {
    state.accountId = '';
    state.discovery = null;
    state.address = null;
    renderAddress();
    const data = await api('POST', 'provider', { action: 'setup-cloudflare-domains', accountId });
    state.accountId = accountId;
    state.discovery = data;
    region.replaceChildren(
      notice(
        'Selected ' + (state.accounts.find((a) => a.id === accountId)?.name || accountId) + '.',
      ),
    );
    if (data.message) region.append(notice(data.message));
    if (data.links?.length) region.append(links(data.links));
    renderAddress();
  }
  const addressOptions = el(
    'details',
    { class: 'guide-options' },
    el('summary', {}, 'Change hosting addresses'),
  );
  function renderAddress() {
    addressEditor.replaceChildren();
    if (hosted)
      addressOptions.replaceChildren(
        el('summary', {}, 'Change hosting addresses'),
        fields.workerName,
        fields.addresses,
      );
    changedPreview = () => {};
    proposalForReview = () => null;
    const discovery = state.discovery;
    if (root) root.hidden = false;
    if (!discovery) return;
    const zones = (discovery.zones || []).map((z) => z.name).filter(Boolean);
    const workers = discovery.subdomain;
    if (!zones.length && !workers) {
      addressEditor.append(
        notice(
          'No addresses were returned. Enable a workers.dev subdomain or add your domain in Cloudflare, then find domains again. You can also enter your addresses below.',
        ),
        safeLink(
          'Manage Workers in Cloudflare',
          'https://dash.cloudflare.com/?to=/:account/workers',
        ),
      );
      return;
    }
    if (root) root.hidden = true;
    const zoneOptions = () => zones.map((z) => option(z));
    const site =
      staticSite &&
      select('guide-site', 'Site address source', [
        option('github', 'GitHub Pages'),
        ...zoneOptions(),
      ]);
    const worker = select('guide-worker', 'Worker address source', [
      ...(workers
        ? [option('workers', 'workers.dev')]
        : hosted && zones.length > 1
          ? [option('', 'Choose a domain')]
          : []),
      ...zoneOptions(),
    ]);
    const siteChoice = site && site.querySelector('select'),
      workerChoice = worker.querySelector('select');
    const parts = state.address || {};
    if (hosted && !parts.site && zones.length === 1 && staticSite) siteChoice.value = zones[0];

    function chooseSource(control, source) {
      if (control && [...control.options].some((o) => o.value === source)) control.value = source;
    }
    chooseSource(siteChoice, parts.site);
    chooseSource(workerChoice, parts.worker);
    const subdomain = (id, label, saved, example) => {
      const entry = el('input', {
        id,
        placeholder: example,
        autocomplete: 'off',
        autocapitalize: 'none',
        spellcheck: 'false',
      });
      entry.value = saved ?? example;
      return {
        entry,
        wrap: el(
          'div',
          { class: 'field' },
          el('label', { for: id }, label),
          entry,
          el('p', { class: 'hint' }, 'Leave blank to use the domain itself.'),
        ),
      };
    };
    const prefix = hosted ? read().workerName || product : product;
    const sitePart = subdomain('site-prefix', 'Site subdomain', parts.sitePart, prefix);
    const workerPart = subdomain(
      'worker-prefix',
      'Worker subdomain',
      parts.workerPart,
      staticSite ? prefix + '-api' : prefix,
    );
    const preview = el('dl', { class: 'summary guide-preview', 'aria-label': 'Address preview' });
    const checked = resultBox(),
      actions = el('div', { class: 'stack spaced' });
    let proposal = null;
    function refresh(event) {
      const settings = read(),
        gh = pages(settings.owner);
      const manualSite = state.address?.manualSite || event?.target === sitePart.entry;
      const manualWorker = state.address?.manualWorker || event?.target === workerPart.entry;
      if (hosted) {
        const prefix = settings.workerName || product;
        if (!manualSite) sitePart.entry.value = prefix;
        if (!manualWorker) workerPart.entry.value = staticSite ? prefix + '-api' : prefix;
      }
      sitePart.wrap.hidden = !staticSite || siteChoice.value === 'github';
      workerPart.wrap.hidden = workerChoice.value === 'workers';
      const sitePrefix = sitePart.entry.value.trim().toLowerCase();
      const workerPrefix = workerPart.entry.value.trim().toLowerCase();
      state.address = {
        manualSite,
        manualWorker,
        site: siteChoice?.value,
        worker: workerChoice.value,
        sitePart: sitePrefix,
        workerPart: workerPrefix,
      };
      const host = (prefix, zone) => (prefix ? prefix + '.' + zone : zone);
      const workerHost = !workerChoice.value
        ? ''
        : workerChoice.value === 'workers'
          ? settings.workerName
            ? host(settings.workerName, workers + '.workers.dev')
            : ''
          : host(workerPrefix, workerChoice.value);
      const githubSite = staticSite && siteChoice.value === 'github';
      const siteHost = staticSite
        ? githubSite
          ? gh
          : host(sitePrefix, siteChoice.value)
        : workerHost;
      proposal = {
        product,
        accountId: state.accountId,
        owner: settings.owner,
        repo: githubSite ? gh : settings.repo,
        workerName: settings.workerName,
        siteUrl: siteHost ? 'https://' + siteHost : '',
        workerUrl: workerHost ? 'https://' + workerHost : '',
      };
      preview.replaceChildren();
      const add = (label, value) =>
        preview.append(el('dt', {}, label), el('dd', {}, value || 'Enter the details above'));
      if (githubSite) add('Repository', gh);
      add(
        staticSite ? 'Public site' : 'Scheduler site and Worker',
        hosted && options.edited('siteUrl') ? settings.siteUrl : proposal.siteUrl,
      );
      if (staticSite)
        add(
          'Worker',
          hosted && options.edited('workerUrl') ? settings.workerUrl : proposal.workerUrl,
        );
      checked.replaceChildren();
      actions.replaceChildren();
    }
    const checkButton = button(
      'Check these addresses',
      () => {
        actions.replaceChildren();
        const values = { ...proposal };
        if (
          !values.owner ||
          !values.repo ||
          !values.workerName ||
          !values.siteUrl ||
          !values.workerUrl
        ) {
          checked.textContent = 'Enter the GitHub owner, repository name and Worker name first.';
          return;
        }
        request(
          checked,
          'setup-cloudflare-check',
          values,
          'Checking your proposed addresses in Cloudflare…',
          (data) => {
            checked.classList.toggle('error', data.available === false);
            if (!data.message)
              checked.prepend(
                data.available ? 'These addresses are available.' : 'Choose another address.',
              );
            if (data.available)
              actions.replaceChildren(
                button(
                  'Use these addresses',
                  () => {
                    const choice = { siteUrl: values.siteUrl };
                    if (staticSite && siteChoice.value === 'github') choice.repo = values.repo;
                    if (staticSite) choice.workerUrl = values.workerUrl;
                    apply(choice);
                    checked.textContent =
                      'The checked addresses are now in your installation settings.';
                    checked.focus();
                  },
                  true,
                ),
              );
          },
        );
      },
      true,
    );
    const guidedFields = el(
      'div',
      { class: 'form-grid spaced' },
      site || null,
      site ? sitePart.wrap : null,
      worker,
      workerPart.wrap,
    );
    guidedFields.addEventListener('input', (event) => {
      if (hosted) {
        const siteChange = event.target === siteChoice || event.target === sitePart.entry;
        options.useSuggestion(siteChange || !staticSite ? 'siteUrl' : 'workerUrl');
      }
      refresh(event);
    });
    if (hosted) {
      addressOptions.replaceChildren(
        el('summary', {}, 'Change hosting addresses'),
        guidedFields,
        fields.workerName,
        fields.addresses,
      );
      addressEditor.append(preview);
    } else addressEditor.append(guidedFields, preview, row(checkButton), checked, actions);
    proposalForReview = () => ({ ...proposal });

    changedPreview = refresh;
    refresh();
  }
  const token = el('input', {
    id: 'cf-setup-access',
    type: 'password',
    autocomplete: 'new-password',
    spellcheck: 'false',
  });
  function connect(useKey) {
    if (useKey && !token.value.trim()) {
      token.focus();
      region.textContent = 'Enter your scoped setup token first.';
      return;
    }
    const input = useKey ? { cloudflareToken: token.value.trim() } : {};
    token.value = '';
    state.accountId = '';
    state.discovery = null;
    state.accounts = [];
    state.address = null;
    accountChoices();
    renderAddress();
    return request(
      region,
      'setup-cloudflare-connect',
      input,
      'Connecting to Cloudflare. Complete any approval in the browser…',
      async (data) => {
        if (data.pendingApproval) {
          region.append(row(button('Check Cloudflare approval', () => connect(false), true)));
          return;
        }
        state.accounts = data.accounts || [];
        accountChoices();
        if (hosted && state.accounts.length === 1) {
          await loadDomains(state.accounts[0].id);
          return;
        }
        if (!data.message)
          region.textContent = state.accounts.length
            ? 'Choose the Cloudflare account for your installation.'
            : 'No accounts were returned. Check your Cloudflare access or enter addresses below.';
      },
    );
  }
  const tokenEntry = el(
    'div',
    { class: 'token-entry' },
    options.native
      ? notice(
          'Open Cloudflare in your browser and create a token for the account that will host your app. Paste it here so the installer can find your addresses.',
        )
      : null,
    safeLink('Create a Cloudflare token', 'https://dash.cloudflare.com/profile/api-tokens'),
    el('label', { for: token.id }, 'Cloudflare discovery token'),
    token,
    notice(
      'Use an account-scoped token that can list accounts and read zones, DNS records and Workers.',
    ),
    options.native ? cloudflareTokenHelp(product) : null,
    row(
      button(options.native ? 'Connect Cloudflare' : 'Use scoped token', () => connect(true), true),
    ),
  );
  const section = el(
    'section',
    { class: 'panel guide' },
    el('h2', {}, 'Hosting addresses'),
    notice(
      staticSite
        ? 'GitHub Pages serves your site. A separate Cloudflare Worker handles its app requests. Find addresses in your account, or enter your own below.'
        : 'Your Scheduler site and its API share a Cloudflare Worker. Find an address in your account, or enter your own below.',
    ),
    safeLink('Create a Cloudflare account', 'https://dash.cloudflare.com/sign-up'),
    hosted ? null : fields.workerName,
    options.native ? null : row(button('Connect Cloudflare', () => connect(false), true)),
    options.native
      ? tokenEntry
      : el(
          'details',
          { class: 'help' },
          el('summary', {}, 'Connect with a scoped token'),
          tokenEntry,
        ),
    region,
    selection,
    addressEditor,
    hosted ? null : root || null,
    hosted ? addressOptions : fields.addresses,
  );
  if (hosted) addressOptions.append(fields.workerName, fields.addresses);
  accountChoices();
  renderAddress();
  changed();
  return {
    section,
    changed,
    suggestion: () => proposalForReview(),
    openOptions: () => {
      addressOptions.open = true;
    },
  };
}
