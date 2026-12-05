import { api, button, copyValue, el, links, safeLink, task } from './ui.js';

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
  const deviceUrl = 'https://github.com/login/device';
  const message = resultBox();
  const codeBox = el('div', { hidden: true });
  const signIn = button('Sign in with GitHub', () => run('github-connect'));
  const signup = safeLink('Create a GitHub account', 'https://github.com/signup');
  const retry = button('Check approval', () => check(), true);
  retry.hidden = true;
  const token = el('input', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', maxlength: 512 });
  const create = safeLink('Create a GitHub setup token', githubTokenSettings);
  const alternative = el('details', { class: 'help', hidden: true },
    el('summary', {}, 'Use a personal access token'),
    notice('For manual setup, choose a short expiration and the permissions selected on GitHub.'),
    create, el('label', {}, 'GitHub setup token', token),
    button('Connect this GitHub account', submit, true),
    safeLink('Manage or revoke GitHub tokens', githubTokenSettings));
  const element = el('div', {}, row(signIn, signup), codeBox, message, retry,
    el('details', { class: 'help' }, el('summary', {}, 'What access am I granting?'),
      notice('GitHub asks Dust Wave Installer for access to public repositories and workflows, your profile, email and organization memberships. This includes other public repositories you can manage.'),
      notice('This sign-in lasts for the current installer session. You can revoke access on GitHub.'),
      safeLink('Manage authorized GitHub apps', 'https://github.com/settings/applications')), alternative);
  let generation = 0, timer, displayedCode;
  function stopPolling() {
    clearTimeout(timer);
    window.removeEventListener('focus', check);
  }
  function schedule(delay) {
    stopPolling();
    timer = setTimeout(check, Math.max(1000, delay || 5000));
    window.addEventListener('focus', check, { once: true });
  }
  async function apply(data, initiated, attempt) {
    if (attempt !== generation || !element.isConnected) return;
    const pending = data.status === 'pending';
    const connected = data.status === 'connected';
    signIn.hidden = pending || connected;
    signup.hidden = connected;
    retry.hidden = codeBox.hidden = !pending;
    const url = githubTokenLink(data.createUrl);
    alternative.hidden = !url || connected || pending;
    if (url) create.href = url;
    if (pending) {
      if (data.verificationUrl !== deviceUrl || !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(data.userCode))
        throw Error('GitHub returned an unexpected approval page. Start sign-in again.');
      if (data.userCode !== displayedCode) {
        displayedCode = data.userCode;
        codeBox.replaceChildren(copyValue('GitHub code', displayedCode), safeLink('Open GitHub again', deviceUrl));
      }
      const waiting = 'Enter this code on GitHub and approve Dust Wave Installer. Return here to continue.';
      if (message.textContent !== waiting) message.textContent = waiting;
      schedule(data.pollAfterMs);
      // Tauri sends external HTTPS navigation to the system browser and keeps this window open.
      if (initiated) window.location.assign(deviceUrl);
      return;
    }
    stopPolling();
    codeBox.replaceChildren();
    displayedCode = undefined;
    if (connected && data.login) {
      token.value = '';
      alternative.open = false;
      message.textContent = 'Signed in as ' + data.login + '.';
      if (onIdentity) await onIdentity(data.login);
    } else {
      message.textContent = data.message || 'Use the GitHub account that will own this installation.';
    }
  }
  async function check() {
    stopPolling();
    if (!element.isConnected) return;
    const attempt = ++generation;
    try {
      await apply(await api('POST', 'provider', { action: 'github-status' }), false, attempt);
    } catch (error) {
      if (attempt !== generation || !element.isConnected) return;
      message.textContent = error.message;
      if (displayedCode) schedule(8000);
      else signIn.hidden = false;
    }
  }
  function run(action, fields = {}) {
    stopPolling();
    const attempt = ++generation;
    return task({ target: message, progress: 'Connecting to GitHub…', run: async () => {
      const data = await api('POST', 'provider', { action, ...fields });
      await apply(data, action === 'github-connect', attempt);
    } });
  }
  function submit() {
    const value = token.value.trim();
    token.value = '';
    if (value) return run('github-token', { githubToken: value });
    message.textContent = 'Enter your GitHub setup token.';
    token.focus();
  }
  token.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); submit(); }
  });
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

export function nativeCloudflareAccess(settings, connected, reset = () => {}) {
  const setup = !settings.repo;
  const action = setup ? 'setup-cloudflare' : 'cloudflare';
  const status = resultBox(), prompt = el('div');
  const signIn = button('Sign in with Cloudflare', start);
  const again = button('Check approval', poll, true);
  again.hidden = true;
  const element = el('div', {}, row(signIn), status, prompt, again);
  let timer, generation = 0, approvalId, opened = false, checking = false;
  function stop() {
    ++generation;
    clearTimeout(timer);
    window.removeEventListener('focus', poll);
    approvalId = undefined;
    checking = opened = false;
    signIn.disabled = false;
    again.hidden = true;
    prompt.replaceChildren();
    status.textContent = '';
  }
  async function update(data, current) {
    if (!element.isConnected || current !== generation) return;
    if (!data.pendingApproval) {
      stop();
      try { await connected(data); } catch (error) { status.textContent = error.message; }
      return;
    }
    if (!data.approvalId) throw Error('Start Cloudflare sign-in again.');
    approvalId = data.approvalId;
    again.hidden = false;
    timer = setTimeout(poll, 3500);
    window.addEventListener('focus', poll, { once: true });
    if (data.verificationUrl && !opened) {
      if (!['https://dash.cloudflare.com/oauth2/device', 'https://dash.cloudflare.com/oauth2/device/verify'].includes(data.verificationUrl) ||
          !/^[A-Z0-9-]{4,24}$/i.test(data.userCode))
        throw Error('Cloudflare returned an unexpected approval page. Sign in again.');
      const approval = new URL(data.verificationUrl);
      approval.searchParams.set('user_code', data.userCode);
      opened = true;
      prompt.replaceChildren(copyValue('Cloudflare code', data.userCode),
        safeLink('Open Cloudflare again', approval.href));
      status.textContent = 'Confirm the matching code and approve Cloudflare Wrangler in your browser. The installer will continue automatically.';
      window.location.assign(approval.href);
    }
  }
  async function poll() {
    if (!approvalId || checking) return;
    if (!element.isConnected) { stop(); return; }
    clearTimeout(timer);
    window.removeEventListener('focus', poll);
    checking = true;
    const current = generation;
    try {
      const data = await api('POST', 'provider', { ...settings, action: action + '-status', approvalId });
      await update(data, current);
    } catch (error) {
      if (current === generation) { stop(); status.textContent = error.message; }
    } finally {
      if (current === generation) checking = false;
    }
  }
  async function start() {
    stop();
    reset();
    const current = generation;
    signIn.disabled = true;
    status.textContent = 'Opening Cloudflare sign-in…';
    try {
      const data = await api('POST', 'provider', { ...settings, action: action + '-connect' });
      await update(data, current);
    } catch (error) {
      if (element.isConnected && current === generation) { stop(); status.textContent = error.message; }
    }
  }
  return { element, stop };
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
  const clearAccount = () => {
    state.accountId = '';
    state.discovery = null;
    state.accounts = [];
    state.address = null;
    region.replaceChildren();
    accountChoices();
    renderAddress();
  };
  async function foundAccounts(data) {
    state.accounts = data.accounts || [];
    accountChoices();
    if (hosted && state.accounts.length === 1) {
      await loadDomains(state.accounts[0].id);
      return;
    }
    region.textContent = state.accounts.length
      ? 'Choose the Cloudflare account for your installation.'
      : 'No accounts were returned. Check your Cloudflare access or enter addresses below.';
  }
  const access = options.native ? nativeCloudflareAccess({ product }, foundAccounts, clearAccount) : null;
  function connect(useKey) {
    if (useKey && !token.value.trim()) {
      token.focus();
      region.textContent = 'Enter your scoped setup token first.';
      return;
    }
    access?.stop();
    const input = useKey ? { cloudflareToken: token.value.trim() } : { product };
    token.value = '';
    clearAccount();
    return request(region, 'setup-cloudflare-connect', input,
      'Connecting to Cloudflare. Complete any approval in the browser…', async (data) => {
        if (data.pendingApproval) {
          region.append(row(button('Check Cloudflare approval', () => connect(false), true)));
          return;
        }
        await foundAccounts(data);
      });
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
      button('Use scoped token', () => connect(true), true),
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
    access ? access.element : row(button('Connect Cloudflare', () => connect(false), true)),
    el(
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
