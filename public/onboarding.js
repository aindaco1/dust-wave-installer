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
      done?.(data);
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

export function githubGuide(state, read, apply, fields) {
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
  const find = () => {
    state.owners = [];
    displayOwners();
    return request(status, 'github-owners', {}, 'Finding your GitHub accounts…', (data) => {
      state.owners = data.owners || [];
      state.login = data.login;
      const fillPersonal = !read().owner && state.owners.some(owner => owner.login === data.login);
      if (fillPersonal) apply({owner:data.login});
      displayOwners();
      status.textContent = fillPersonal
        ? 'Filled in your GitHub username. You can choose a different owner below.'
        : state.owners.length ? 'Choose the account that will own this repository.'
        : 'GitHub returned no accounts. Check your sign-in or enter the owner below.';
    });
  };
  displayOwners();
  const init = button(
    'Sign in to GitHub',
    () => {
      state.owners = [];
      displayOwners();
      return request(status, 'github-login', {}, 'Opening GitHub sign-in…', (data) => {
        if (data.url) status.append(safeLink('Continue on GitHub', data.url));
        status.append(notice('After approval, return here and choose Find GitHub accounts.'));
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
  const section = el(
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
  return {
    section,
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

export function cloudflareGuide(product, state, read, apply, fields) {
  const staticSite = product !== 'scheduler';
  const region = resultBox(),
    selection = el('div'),
    addressEditor = el('div');
  const pagesHint = el('p', { class: 'hint' }),
    pagesStatus = resultBox();
  let changedPreview = () => {};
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
    if (!state.accounts?.length) return;
    selection.append(
      displayChoice(
        'cf-accounts',
        'Available Cloudflare accounts',
        state.accounts.map((a) => ({ value: a.id, label: a.name || a.id })),
        state.accountId,
        'Find domains and addresses',
        (accountId) => {
          state.accountId = '';
          state.discovery = null;
          state.address = null;
          renderAddress();
          request(
            region,
            'setup-cloudflare-domains',
            { accountId },
            'Looking up domains and the workers.dev address…',
            (data) => {
              state.accountId = accountId;
              state.discovery = data;
              if (!data.message)
                region.prepend(
                  'Selected ' +
                    (state.accounts.find((a) => a.id === accountId)?.name || accountId) +
                    '.',
                );
              renderAddress();
            },
          );
        },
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
  function renderAddress() {
    addressEditor.replaceChildren();
    changedPreview = () => {};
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
      ...(workers ? [option('workers', 'workers.dev')] : []),
      ...zoneOptions(),
    ]);
    const siteChoice = site && site.querySelector('select'),
      workerChoice = worker.querySelector('select');
    const parts = state.address || {};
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
    const sitePart = subdomain('site-prefix', 'Site subdomain', parts.sitePart, product);
    const workerPart = subdomain(
      'worker-prefix',
      'Worker subdomain',
      parts.workerPart,
      staticSite ? product + '-api' : product,
    );
    const preview = el('dl', { class: 'summary guide-preview', 'aria-label': 'Address preview' });
    const checked = resultBox(),
      actions = el('div', { class: 'stack spaced' });
    let proposal = null;
    function refresh() {
      const settings = read(),
        gh = pages(settings.owner);
      sitePart.wrap.hidden = !staticSite || siteChoice.value === 'github';
      workerPart.wrap.hidden = workerChoice.value === 'workers';
      const sitePrefix = sitePart.entry.value.trim().toLowerCase();
      const workerPrefix = workerPart.entry.value.trim().toLowerCase();
      state.address = {
        site: siteChoice?.value,
        worker: workerChoice.value,
        sitePart: sitePrefix,
        workerPart: workerPrefix,
      };
      const host = (prefix, zone) => (prefix ? prefix + '.' + zone : zone);
      const workerHost =
        workerChoice.value === 'workers'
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
      add(staticSite ? 'Public site' : 'Scheduler site and Worker', proposal.siteUrl);
      if (staticSite) add('Worker', proposal.workerUrl);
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
    guidedFields.addEventListener('input', refresh);
    addressEditor.append(guidedFields, preview, row(checkButton), checked, actions);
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
    request(
      region,
      'setup-cloudflare-connect',
      input,
      'Connecting to Cloudflare. Complete any approval in the browser…',
      (data) => {
        state.accounts = data.accounts || [];
        accountChoices();
        if (!data.message)
          region.textContent = state.accounts.length
            ? 'Choose the Cloudflare account for your installation.'
            : 'No accounts were returned. Check your Cloudflare access or enter addresses below.';
      },
    );
  }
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
    fields.workerName,
    row(button('Connect Cloudflare', () => connect(false), true)),
    el(
      'details',
      { class: 'help' },
      el('summary', {}, 'Connect with a scoped token'),
      el(
        'div',
        { class: 'token-entry' },
        el('label', { for: token.id }, 'Cloudflare discovery token'),
        token,
        notice('Use an account-scoped token that can list accounts and read zones, DNS records and Workers.'),
        safeLink('Create a Cloudflare token', 'https://dash.cloudflare.com/profile/api-tokens'),
        row(button('Use scoped token', () => connect(true), true)),
      ),
    ),
    region,
    selection,
    addressEditor,
    root || null,
    fields.addresses,
  );
  accountChoices();
  renderAddress();
  changed();
  return { section, changed };
}
