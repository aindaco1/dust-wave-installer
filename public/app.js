import { api, button, el, field, help, isBusy, links, readForm, safeLink, task } from './ui.js';
import { providerSetup } from './providers.js';
import {
  cloudflareGuide,
  computerCheck,
  detectedTimezone,
  githubGuide,
  timezoneField,
} from './onboarding.js';

const view = document.querySelector('#view');
const notice = document.querySelector('#notice');
const navInstall = document.querySelector('#nav-install');
const navUpdate = document.querySelector('#nav-update');
let products = [];
let installs = [];
let mode = 'install';
let draft = {};
let discovery = {};
let customNames = new Set();
let current = null;
const colors = new Set(['portfolio', 'scheduler', 'store', 'pool']);
const actions = {
  portfolio: 'Publish creative work',
  scheduler: 'Schedule meetings',
  store: 'Sell products and tickets',
  pool: 'Fund creative projects',
};
const services = {
  portfolio: 'GitHub · Cloudflare · Resend',
  scheduler: 'GitHub · Cloudflare · Resend · Google',
  pool: 'GitHub · Cloudflare · Resend · Stripe',
  store: 'GitHub · Cloudflare · Resend · Stripe',
};

function clear() {
  notice.textContent = '';
  notice.classList.remove('error');
  view.replaceChildren();
}
function updateNav() {
  for (const [nav, key] of [
    [navInstall, 'install'],
    [navUpdate, 'update'],
  ]) {
    if (mode === key) nav.setAttribute('aria-current', 'page');
    else nav.removeAttribute('aria-current');
  }
}
function head(title, summary, stage = false) {
  document.title = title + ' · Dust Wave Installer';
  const h = el('h1', { tabindex: '-1', class: stage ? 'stage-title' : '' }, title);
  return el('div', {}, h, el('p', { class: 'intro' }, summary));
}
function focusTitle() {
  view.querySelector('h1')?.focus();
}
function back(label, fn) {
  return el('button', { class: 'back', type: 'button', on: { click: fn } }, '← ' + label);
}
function stages(index) {
  return el(
    'ol',
    { class: 'progress', 'aria-label': 'Installation progress' },
    ['App', 'Settings', 'Review', 'Handoff'].map((text, i) =>
      el('li', { 'aria-current': i === index ? 'step' : null }, text),
    ),
  );
}
function panel(title, ...children) {
  return el('section', { class: 'panel' }, el('h2', {}, title), ...children);
}
function summary(items) {
  return el(
    'dl',
    { class: 'summary' },
    items.map(([name, value]) => [el('dt', {}, name), el('dd', {}, String(value || '—'))]),
  );
}
function renderSteps(steps) {
  if (!Array.isArray(steps) || !steps.length) return null;
  return el(
    'ol',
    { class: 'steps' },
    steps.map((step) =>
      el(
        'li',
        {},
        el('b', {}, step.label),
        step.detail ? el('p', {}, step.detail) : null,
        step.url ? safeLink('Open ' + step.label, step.url) : null,
      ),
    ),
  );
}
function applyDraft() {
  try {
    sessionStorage.setItem(
      'dw-installer-draft',
      JSON.stringify({ ...draft, customNames: [...customNames] }),
    );
  } catch {
    /* Optional tab convenience. */
  }
}
function defaultDraft(p) {
  return {
    product: p.id,
    name: '',
    repo: '',
    owner: '',
    adminEmail: '',
    siteUrl: '',
    workerName: '',
    workerUrl: '',
    timezone: detectedTimezone() || 'UTC',
  };
}
function choose(focus = true) {
  mode = 'install';
  updateNav();
  clear();
  view.append(
    head(
      'Choose an app',
      'Install an independent copy in your own accounts. You can return here to add another app or check for updates.',
    ),
  );
  const tiles = el('div', { class: 'tiles' });
  for (const p of products) {
    const art = colors.has(p.id) ? p.id : 'portfolio';
    const label = 'Set up ' + p.name;
    const tile = el(
      'button',
      {
        type: 'button',
        class: 'tile',
        'aria-label': label,
        'aria-describedby': 'desc-' + p.id,
        on: {
          click: () => {
            if (draft.product !== p.id) {
              draft = defaultDraft(p);
              discovery = {};
              customNames.clear();
            }
            configure(p);
          },
        },
      },
      el(
        'span',
        { class: 'preview art-' + art, 'aria-hidden': 'true' },
        el('span', { class: 'sheet' }),
      ),
      el(
        'span',
        { class: 'tile-copy' },
        el('span', { class: 'tile-title' }, p.name),
        el('span', { class: 'tile-desc', id: 'desc-' + p.id }, p.description || actions[p.id]),
        el('span', { class: 'tile-services' }, services[p.id] || ''),
        el(
          'span',
          { class: 'tile-action' },
          'Set up app',
          el('span', { class: 'arrow', 'aria-hidden': 'true' }, '→'),
        ),
      ),
    );
    tiles.append(tile);
  }
  view.append(tiles);
  if (!products.length)
    view.append(
      el(
        'p',
        { class: 'result' },
        'No app releases were listed. Reopen the installer or try again.',
      ),
    );
  if (installs.length) {
    const list = el('ul', { class: 'resume' });
    for (const row of installs) {
      const data = row.settings,
        p = products.find((item) => item.id === data?.product);
      if (!p) continue;
      list.append(
        el(
          'li',
          {},
          el(
            'span',
            {},
            el('b', {}, data.name),
            el('small', {}, p.name + ' · ' + data.owner + '/' + data.repo),
          ),
          button('Continue setup', () => handoff(p, data, row), true),
        ),
      );
    }
    if (list.children.length)
      view.append(
        el('section', { class: 'resume-section' }, el('h2', {}, 'Prepared on this computer'), list),
      );
  }
  if (focus) focusTitle();
}
async function loadInstalls() {
  try {
    const data = await api('GET', 'installations');
    installs = Array.isArray(data.installations) ? data.installations : [];
  } catch {
    /* The catalog is still usable. */
  }
}
function suggestedNames(displayName, product) {
  if (!displayName.trim()) return { repo: '', workerName: '' };
  const slug =
    displayName
      .toLowerCase()
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 50)
      .replace(/-$/, '') || 'my-' + product;
  const base = /^[a-z]/.test(slug) ? slug : product + '-' + slug;
  const workerName = (base.length === 1 ? base + '-' + product : base)
    .slice(0, 42)
    .replace(/-$/, '');
  return { repo: slug, workerName };
}
function configure(p) {
  mode = 'install';
  updateNav();
  clear();
  const intro = head(
    'Set up ' + p.name,
    'Choose the name and destinations for your copy. You’ll review these details before the installer creates the local repository.',
    true,
  );
  const makeField = (name, label, config = {}) =>
    field({ name, label, value: draft[name] || '', ...config });
  const identity = el(
    'div',
    { class: 'form-grid' },
    makeField('name', 'Site name', { placeholder: 'e.g. Field Notes Studio', wide: true }),
    makeField('adminEmail', 'Email address for admin sign-in', {
      type: 'email',
      placeholder: 'you@your-domain.com',
      more: 'The app uses this address for its owner or approved editor. Use an address you control.',
    }),
  );
  const zone = timezoneField(draft.timezone);
  identity.append(zone.item);
  const repository = el(
    'div',
    { class: 'form-grid spaced' },
    makeField('owner', 'GitHub owner', {
      placeholder: 'e.g. field-notes',
      more: 'Enter the GitHub username or organization that will own the repository.',
    }),
    makeField('repo', 'Repository name', {
      placeholder: 'e.g. field-notes',
      hint: 'Suggested from the site name. You can edit it before publishing.',
    }),
  );
  const workerName = makeField('workerName', 'Cloudflare Worker name', {
    placeholder: 'e.g. field-notes',
    hint: 'Suggested from the site name. Use 2–42 lowercase letters, numbers or hyphens, starting with a letter.',
  });
  const addresses = el(
    'div',
    { class: 'form-grid spaced' },
    makeField('siteUrl', 'Public site address', {
      type: 'url',
      placeholder: 'https://your-domain.com',
      wide: true,
      hint:
        p.id === 'scheduler'
          ? 'Use the full HTTPS address for your Scheduler Worker with no path.'
          : 'Use a custom domain or the root GitHub Pages address for your account.',
    }),
  );
  if (p.id !== 'scheduler')
    addresses.append(
      makeField('workerUrl', 'Worker address', {
        type: 'url',
        wide: true,
        placeholder: 'https://api.your-domain.com',
        more: 'The Worker handles your app’s private operations. Use its HTTPS custom domain or the workers.dev address for your Cloudflare account.',
      }),
    );
  const form = el('form', { autocomplete: 'off' });
  function read() {
    const values = { product: p.id };
    for (const input of form.querySelectorAll('input[name]'))
      values[input.name] = input.value.trim();
    values.timezone = zone.value();
    if (p.id === 'scheduler') values.workerUrl = values.siteUrl;
    return values;
  }
  function save() {
    draft = read();
    applyDraft();
  }
  const apply = (values) => {
    for (const [key, value] of Object.entries(values)) {
      form.elements[key].value = value;
      if (key === 'repo') customNames.add(key);
    }
    save();
    gh.changed();
    cf.changed();
  };
  const settingsForGuide = () => (form.isConnected ? read() : draft);
  const gh = githubGuide(discovery, settingsForGuide, apply, repository);
  const cf = cloudflareGuide(p.id, discovery, settingsForGuide, apply, {
    workerName,
    addresses,
  });
  form.append(
    panel('Installation settings', identity),
    gh.section,
    cf.section,
    el(
      'div',
      { class: 'stack' },
      el('button', { type: 'submit', class: 'button' }, 'Review installation'),
    ),
  );
  form.addEventListener('input', (event) => {
    const key = event.target.name;
    if (key === 'repo' || key === 'workerName') {
      if (event.target.value) customNames.add(key);
      else customNames.delete(key);
    }
    if (key === 'name') {
      const suggestions = suggestedNames(event.target.value, p.id);
      for (const [key, value] of Object.entries(suggestions)) {
        if (!customNames.has(key)) form.elements[key].value = value;
      }
    }
    if (!key && !zone.item.contains(event.target)) return;
    save();
    if (['name', 'owner', 'repo'].includes(key)) gh.changed();
    if (['name', 'owner', 'repo', 'workerName', 'siteUrl', 'workerUrl'].includes(key)) cf.changed();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    save();
    const settings = { ...draft };
    task({
      target: notice,
      progress: 'Checking settings and preparing your installation plan…',
      run: async () => {
        const data = await api('POST', 'plan', settings);
        review(p, settings, data);
      },
    });
  });
  const side = el(
    'aside',
    { class: 'sidebar' },
    el('h2', {}, 'Tools on your computer'),
    el(
      'p',
      {},
      'Git creates the local copy. GitHub CLI connects it to your GitHub account. Worker deployment also uses npm, included with Node.js.',
    ),
    computerCheck(p.id),
    links([
      { label: 'Install Git', url: 'https://git-scm.com/install/' },
      { label: 'Install GitHub CLI', url: 'https://cli.github.com/' },
      { label: 'Install Node.js and npm', url: 'https://nodejs.org/en/download' },
    ]),
    p.version ? el('p', { class: 'code' }, 'Release ' + p.version) : null,
  );
  view.append(
    back('All apps', () => choose()),
    stages(1),
    intro,
    el('div', { class: 'book configure' }, side, form),
  );
  focusTitle();
}
function githubAccountActions(settings = {}) {
  const connectMsg = el('p', {
    class: 'result',
    role: 'status',
    'aria-live': 'polite',
    tabindex: '-1',
  });
  const gh = (action) =>
    task({
      target: connectMsg,
      progress:
        action === 'github-login'
          ? 'Opening GitHub authorization…'
          : 'Checking local GitHub sign-in…',
      run: async () => {
        const data = await api('POST', 'provider', { ...settings, action });
        connectMsg.replaceChildren(
          el(
            'span',
            {},
            data.message ||
              (action === 'github-login' ? 'Authorization started.' : 'Account checked.'),
          ),
        );
        if (data.url) connectMsg.append(links([{ label: 'Continue on GitHub', url: data.url }]));
        if (data.links) connectMsg.append(links(data.links));
      },
    });
  return el(
    'div',
    {},
    el(
      'div',
      { class: 'links' },
      button('Check sign-in', () => gh('github-status'), true),
      button('Sign in to GitHub', () => gh('github-login'), true),
    ),
    connectMsg,
  );
}
function review(p, settings, plan) {
  clear();
  function install() {
    return task({
      target: notice,
      progress:
        'Preparing your local repository. Leave the installer open while it copies and checks the release…',
      run: async () => {
        const data = await api('POST', 'install', {
          ...settings,
          ...(discovery.accountId ? { onboardingAccountId: discovery.accountId } : {}),
        });
        await loadInstalls();
        handoff(p, settings, data);
      },
    });
  }
  view.append(
    back('Installation settings', () => configure(p)),
    stages(2),
    head(
      'Review your installation',
      'The next step creates a local repository. You choose when to publish it to GitHub and connect services.',
      true,
    ),
    el(
      'div',
      { class: 'book' },
      el(
        'div',
        {},
        panel(
          p.name,
          summary([
            ['Site name', settings.name],
            ['Repository', settings.owner + '/' + settings.repo],
            ['Public site', settings.siteUrl],
            ['Worker', settings.workerName],
            ['Worker address', settings.workerUrl],
            ['Admin email', settings.adminEmail],
            ['Time zone', settings.timezone],
          ]),
        ),
        plan.steps?.length ? panel('Setup steps', renderSteps(plan.steps)) : null,
        button('Create local installation', install),
      ),
      el(
        'aside',
        { class: 'sidebar' },
        el('h2', {}, 'GitHub account'),
        el(
          'p',
          {},
          'You can prepare the local copy before signing in. Publishing later uses the GitHub CLI account on this computer.',
        ),
        githubAccountActions(settings),
      ),
    ),
  );
  focusTitle();
}
function handoff(p, settings, data) {
  mode = 'install';
  updateNav();
  clear();
  current = { p, settings, data };
  const result = el('div', {
    class: 'result',
    role: 'status',
    'aria-live': 'polite',
    tabindex: '-1',
  });
  const visibility = el(
    'select',
    { id: 'publish-visibility', name: 'visibility', 'aria-describedby': 'visibility-hint' },
    el('option', { value: 'private' }, 'Private'),
    el('option', { value: 'public' }, 'Public'),
  );
  const publish = () =>
    task({
      target: result,
      progress: 'Publishing the local copy to your GitHub account…',
      run: async () => {
        const response = await api('POST', 'publish', {
          ...settings,
          visibility: visibility.value,
        });
        result.replaceChildren(
          el('p', {}, response.message || 'Repository published.'),
          links(
            response.links || [
              {
                label: 'Open repository',
                url: 'https://github.com/' + settings.owner + '/' + settings.repo,
              },
            ],
          ),
        );
        if (response.url) result.append(safeLink('View on GitHub', response.url) || '');
      },
    });
  const publishButton = button('Publish private repository', publish);
  visibility.addEventListener('change', () => {
    publishButton.textContent = 'Publish ' + visibility.value + ' repository';
  });
  view.append(
    back('All apps', () => choose()),
    stages(3),
    head(
      settings.name,
      'Your ' +
        p.name +
        ' repository is prepared on this computer. Publish it and complete the services needed for your installation.',
      true,
    ),
    panel(
      'Local repository',
      summary([['Directory', data.directory], ...(data.commit ? [['Commit', data.commit]] : [])]),
      data.message ? el('p', { class: 'fine receipt' }, data.message) : null,
      links(data.links),
    ),
    panel(
      'Publish to GitHub',
      el(
        'p',
        { class: 'fine' },
        'Push this local copy to ' +
          settings.owner +
          '/' +
          settings.repo +
          '. A retry preserves the existing repository’s visibility.',
      ),
      el(
        'div',
        { class: 'spaced' },
        el('label', { for: 'publish-visibility' }, 'Visibility for the new repository'),
        visibility,
      ),
      el(
        'p',
        { id: 'visibility-hint', class: 'hint' },
        (settings.product !== 'scheduler'
          ? 'GitHub Pages from a private repository requires an eligible GitHub plan. '
          : '') +
          (settings.product === 'portfolio'
            ? 'A public repository exposes every committed file, including saved editor drafts and uploaded media.'
            : 'A public repository exposes every committed file.'),
      ),
      el('div', { class: 'stack spaced' }, publishButton),
      result,
    ),
    providerSetup(settings, data.onboardingAccountId || ''),
    panel(
      'After deployment',
      el(
        'p',
        { class: 'fine' },
        'Use these addresses once hosting is ready. The app has its own administration and deployment settings.',
      ),
      links([
        { label: 'Open site', url: settings.siteUrl },
        { label: 'Open admin', url: new URL('/admin/', settings.siteUrl).href },
        {
          label: 'Open repository',
          url: 'https://github.com/' + settings.owner + '/' + settings.repo,
        },
      ]),
    ),
  );
  focusTitle();
}
function updates() {
  mode = 'update';
  updateNav();
  clear();
  const region = el('div', { id: 'update-result' });
  const ownerField = field({
    name: 'owner',
    label: 'GitHub owner',
    placeholder: 'e.g. field-notes',
    value: current?.settings.owner || draft.owner || '',
  });
  const repoField = field({
    name: 'repo',
    label: 'Repository name',
    placeholder: 'e.g. studio-portfolio',
    value: current?.settings.repo || draft.repo || '',
  });
  const form = el(
    'form',
    {},
    el('div', { class: 'form-grid' }, ownerField, repoField),
    el(
      'div',
      { class: 'stack spaced' },
      el('button', { class: 'button', type: 'submit' }, 'Check repository'),
    ),
  );
  form.addEventListener('input', () => region.replaceChildren());
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = readForm(form);
    region.replaceChildren();
    task({
      target: notice,
      progress: 'Comparing your installation to the reviewed release…',
      run: async () => {
        const response = await api('POST', 'update-check', values);
        notice.textContent = '';
        const labels = {
          current: 'Up to date',
          ready: 'Ready to update',
          review: 'Custom changes need review',
          unavailable: 'Update unavailable',
        };
        const heading = el('h2', { tabindex: '-1' }, labels[response.status] || 'Check complete');
        const contents = [heading];
        if (response.message) contents.push(el('p', { class: 'fine receipt' }, response.message));
        const revisions = [
          ['Installed release', response.version],
          ['Target release', response.targetVersion],
        ].filter(([, value]) => value);
        if (revisions.length) contents.push(summary(revisions));
        if (response.url) contents.push(links([{ label: 'View release', url: response.url }]));
        if (response.paths?.length)
          contents.push(
            el(
              'ul',
              { class: 'paths' },
              response.paths.map((path) => el('li', {}, el('code', {}, path))),
            ),
          );
        if (response.status === 'ready')
          contents.push(
            el(
              'div',
              { class: 'stack spaced' },
              button('Prepare update pull request', () =>
                task({
                  target: notice,
                  progress: 'Preparing the update pull request…',
                  run: async () => {
                    const update = await api('POST', 'update', values);
                    notice.textContent = update.message || 'Update prepared.';
                    if (update.url)
                      region.append(links([{ label: 'Review update on GitHub', url: update.url }]));
                  },
                }),
              ),
            ),
          );
        region.append(el('section', { class: 'panel' }, contents));
        heading.focus();
      },
    });
  });
  view.append(
    head(
      'Check for updates',
      'Check an owner-controlled repository created with Dust Wave Installer. Content and supported settings can stay in place during a guided update.',
    ),
    el(
      'div',
      { class: 'book' },
      el('div', {}, panel('Find your installation', form), region),
      el(
        'aside',
        { class: 'sidebar' },
        el('h2', {}, 'Your GitHub account'),
        el(
          'p',
          {},
          'Use an account with access to the repository. The installer checks for custom code changes before offering an update.',
        ),
        githubAccountActions(),
      ),
    ),
  );
  focusTitle();
}
navInstall.addEventListener('click', () => {
  if (!isBusy()) choose();
});
navUpdate.addEventListener('click', () => {
  if (!isBusy()) updates();
});
document.querySelector('#home').addEventListener('click', (event) => {
  event.preventDefault();
  if (!isBusy()) choose();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  const details = document.activeElement?.closest('details[open]');
  if (details) {
    details.open = false;
    details.querySelector('summary')?.focus();
  }
});
try {
  const saved = JSON.parse(sessionStorage.getItem('dw-installer-draft') || 'null');
  if (saved && typeof saved === 'object') {
    const { customNames: edited, ...values } = saved;
    draft = values;
    const suggestions = suggestedNames(String(values.name || ''), values.product);
    const inferred = Object.keys(suggestions).filter(
      (key) => values[key] && values[key] !== suggestions[key],
    );
    customNames = new Set(Array.isArray(edited) ? edited : inferred);
  }
} catch {
  /* A fresh form is always usable. */
}
try {
  const catalog = await api('GET', 'catalog');
  products = Array.isArray(catalog.products) ? catalog.products : [];
  await loadInstalls();
  choose(false);
} catch (error) {
  clear();
  updateNav();
  navInstall.disabled = true;
  navUpdate.disabled = true;
  view.append(
    head('Connect the installer', error.message),
    button('Try again', () => location.reload(), true),
  );
}
