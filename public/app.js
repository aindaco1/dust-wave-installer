import { api, button, el, field, help, isBusy, links, readForm, safeLink, task } from './ui.js';
import { providerSetup, recordList } from './providers.js';
import {
  cloudflareGuide,
  computerCheck,
  detectedTimezone,
  githubGuide,
  nativeGithubAccess,
  timezoneField,
} from './onboarding.js';

const view = document.querySelector('#view');
const notice = document.querySelector('#notice');
const navInstall = document.querySelector('#nav-install');
const navUpdate = document.querySelector('#nav-update');
let guided = false;
let native = false;
let hostedIntent = null;
let identityRequest = null;
const browserInstaller = 'https://codespaces.new/aindaco1/dust-wave-installer?quickstart=1';
function githubIdentity(force = false) {
  if (force || !identityRequest) {
    identityRequest = api('POST', 'provider', { action: 'github-owners' });
    identityRequest.catch(() => {});
  }
  return identityRequest;
}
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
      JSON.stringify({ ...draft, customNames: [...customNames], hostedIntent }),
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
  if (!guided)
    view.append(
      el(
        'section',
        { class: 'browser-start' },
        el('h2', {}, 'Install in your browser'),
        el(
          'p',
          {},
          'Sign in to GitHub and create a private Codespace. In its .local/OPEN-INSTALLER.md start file, follow the link to the installer.',
        ),
        el(
          'div',
          { class: 'stack' },
          safeLink('Start browser setup', browserInstaller, 'button'),
          safeLink('Create a GitHub account', 'https://github.com/signup'),
        ),
      ),
      el('h2', { class: 'desktop-choice' }, 'Or install on this computer'),
      el('p', { class: 'fine' }, 'For optional desktop setup, choose an app below.'),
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
              hostedIntent = null;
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
  const resumable = [...installs];
  if (
    guided &&
    hostedIntent?.settings &&
    !resumable.some((row) => row.requestId === hostedIntent.requestId)
  ) {
    resumable.unshift({ ...hostedIntent, fromTab: true });
  }
  if (resumable.length) {
    const list = el('ul', { class: 'resume' });
    for (const row of resumable) {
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
          button(
            'Continue setup',
            () =>
              guided && !row.published ? review(p, data, {}, row) : handoff(p, data, row, true),
            true,
          ),
        ),
      );
    }
    if (list.children.length)
      view.append(
        el(
          'section',
          { class: 'resume-section' },
          el('h2', {}, guided ? 'Your installations' : 'Prepared on this computer'),
          list,
        ),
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
async function hostedDestinations(settings, gh, cf) {
  if (!discovery.login) throw new Error('Connect your GitHub account before reviewing your site.');
  const suggested = cf.suggestion();
  const selected = (key) => {
    if (customNames.has(key) || !discovery.accountId) return settings[key];
    return suggested?.[key] || '';
  };
  let siteUrl = selected('siteUrl'),
    workerUrl = settings.product === 'scheduler' ? siteUrl : selected('workerUrl');
  if (!siteUrl || !workerUrl) {
    cf.openOptions();
    throw new Error(
      'Connect Cloudflare to find your addresses, or enter the addresses you own under Change hosting addresses.',
    );
  }
  const rootHost = settings.owner.toLowerCase() + '.github.io';
  let repo = settings.repo;
  if (settings.product !== 'scheduler' && siteUrl === 'https://' + rootHost) {
    if (customNames.has('repo') && repo.toLowerCase() !== rootHost) {
      cf.openOptions();
      throw new Error(
        'Choose a custom site domain for this repository name, or name the repository ' +
          rootHost +
          '.',
      );
    }
    repo = rootHost;
  }
  const repoCheck = await api('POST', 'provider', {
    action: 'github-repo-check',
    owner: settings.owner,
    repo,
    product: settings.product,
  });
  if (!repoCheck.available) {
    if (repoCheck.suggestion && !customNames.has('repo') && repo !== rootHost)
      repo = repoCheck.suggestion;
    else {
      if (repo === rootHost) cf.openOptions();
      else gh.openOptions();
      throw new Error(
        repoCheck.message || 'Choose another repository name or custom site address.',
      );
    }
  }
  let workerName = settings.workerName;
  let manualDns;
  if (discovery.accountId) {
    const checkHosts = () =>
      api('POST', 'provider', {
        action: 'setup-cloudflare-check',
        accountId: discovery.accountId,
        product: settings.product,
        owner: settings.owner,
        repo,
        workerName,
        siteUrl,
        workerUrl,
      });
    let check = await checkHosts();
    if (
      !check.available &&
      suggested &&
      !['workerName', 'workerUrl', 'siteUrl'].some((key) => customNames.has(key)) &&
      !discovery.address?.manualSite &&
      !discovery.address?.manualWorker
    ) {
      const base = settings.workerName;
      // Only change generated host labels. Root Pages and the owner's zone stay intact.
      const next = (address, name) => {
        const url = new URL(address),
          [label, ...domain] = url.hostname.split('.');
        if (url.hostname !== rootHost && (label === base || label === base + '-api'))
          url.hostname = [name + label.slice(base.length), ...domain].join('.');
        return url.origin;
      };
      const firstSite = siteUrl,
        firstWorker = workerUrl;
      for (const suffix of ['-2', '-3']) {
        workerName = base.slice(0, 42 - suffix.length).replace(/-$/, '') + suffix;
        siteUrl = next(firstSite, workerName);
        workerUrl = next(firstWorker, workerName);
        check = await checkHosts();
        if (check.available) break;
      }
    }
    if (!check.available) {
      cf.openOptions();
      throw new Error(check.message || 'Choose another site or Worker address.');
    }
    manualDns = check.manualDns;
  }
  const applied = { repo, siteUrl, workerName };
  if (settings.product !== 'scheduler') applied.workerUrl = workerUrl;
  return { applied, manualDns };
}
function configure(p) {
  mode = 'install';
  updateNav();
  clear();
  const intro = head(
    'Set up ' + p.name,
    guided
      ? 'Name your site and connect your accounts. You’ll review its address before creating it on GitHub.'
      : 'Choose the name and destinations for your copy. You’ll review these details before the installer creates the local repository.',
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
  const form = el('form', {
    autocomplete: 'off',
    novalidate: guided,
    class: guided ? 'hosted-form' : null,
  });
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
  const apply = (values, manual = true) => {
    for (const [key, value] of Object.entries(values)) {
      form.elements[key].value = value;
      if (manual && (key === 'repo' || (guided && ['owner', 'siteUrl', 'workerUrl'].includes(key))))
        customNames.add(key);
    }
    save();
    gh.changed();
    cf.changed();
  };
  const settingsForGuide = () => (form.isConnected ? read() : draft);
  const guideOptions = {
    hosted: guided,
    native,
    identity: guided ? githubIdentity : null,
    edited: (key) => customNames.has(key),
    useSuggestion: (key) => {
      customNames.delete(key);
      applyDraft();
    },
  };
  const gh = githubGuide(discovery, settingsForGuide, apply, repository, guideOptions);
  const cf = cloudflareGuide(
    p.id,
    discovery,
    settingsForGuide,
    apply,
    {
      workerName,
      addresses,
    },
    guideOptions,
  );
  form.append(
    panel('Installation settings', identity),
    gh.section,
    cf.section,
    el(
      'div',
      { class: 'stack' },
      el(
        'button',
        { type: 'submit', class: 'button' },
        guided ? 'Review site' : 'Review installation',
      ),
    ),
  );
  form.addEventListener('input', (event) => {
    const key = event.target.name;
    if (guided && ['siteUrl', 'workerUrl', 'owner', 'adminEmail'].includes(key))
      customNames.add(key);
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
    if (guided) {
      for (const key of ['name', 'adminEmail']) {
        if (!form.elements[key].reportValidity()) return;
      }
    }
    save();
    task({
      target: notice,
      progress: 'Checking your settings and addresses…',
      run: async () => {
        const destinations = guided && await hostedDestinations(read(), gh, cf);
        if (destinations) apply(destinations.applied, false);
        const settings = read();
        const data = await api('POST', 'plan', settings);
        review(p, settings, { ...data, manualDns: destinations?.manualDns });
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
    guided ? form : el('div', { class: 'book configure' }, side, form),
  );
  focusTitle();
  if (guided) gh.discover();
}
function githubAccountActions(settings = {}) {
  if (native) {
    const access = nativeGithubAccess();
    queueMicrotask(access.check);
    return access.element;
  }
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
        action === 'github-login' ? 'Opening GitHub authorization…' : 'Checking GitHub sign-in…',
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
function review(p, settings, plan, resume) {
  clear();
  const visibility = repositoryVisibility(settings);
  if (!native && hostedIntent?.visibility) visibility.select.value = hostedIntent.visibility;
  if (resume) {
    if (!native) visibility.select.value = resume.visibility;
    visibility.select.disabled = true;
  }
  const chosenVisibility = () => (native ? 'public' : visibility.select.value);
  function install() {
    return task({
      target: notice,
      progress: guided
        ? 'Creating your repository on GitHub. Keep this tab open…'
        : 'Preparing your local repository. Leave the installer open while it copies and checks the release…',
      run: async () => {
        const input = {
          ...settings,
          ...(discovery.accountId ? { onboardingAccountId: discovery.accountId } : {}),
        };
        let data;
        if (guided) {
          const signature = JSON.stringify({ ...settings, visibility: chosenVisibility() });
          if (!resume && hostedIntent?.signature !== signature) {
            hostedIntent = {
              signature,
              settings,
              onboardingAccountId: discovery.accountId || undefined,
              requestId: crypto.randomUUID(),
              visibility: chosenVisibility(),
            };
            applyDraft();
          }
          data = await api(
            'POST',
            'create-site',
            resume
              ? resume.fromTab
                ? {
                    ...resume.settings,
                    visibility: native ? 'public' : resume.visibility,
                    onboardingAccountId: resume.onboardingAccountId,
                    requestId: resume.requestId,
                  }
                : { requestId: resume.requestId }
              : {
                  ...input,
                  visibility: chosenVisibility(),
                  requestId: hostedIntent.requestId,
                },
          );
          if (!data.published || !data.repositoryUrl)
            throw new Error(
              'GitHub has not yet confirmed the repository. Continue this request to check its status.',
            );
          hostedIntent = null;
          applyDraft();
        } else data = await api('POST', 'install', input);
        await loadInstalls();
        handoff(p, data.settings || settings, data);
      },
    });
  }
  view.append(
    resume ? back('All apps', () => choose()) : back('Installation settings', () => configure(p)),
    stages(2),
    head(
      guided ? 'Review your site' : 'Review your installation',
      guided
        ? 'Create your app in your own GitHub account, then finish its services and open the admin page.'
        : 'The next step creates a local repository. You choose when to publish it to GitHub and connect services.',
      true,
    ),
    el(
      'div',
      { class: guided ? 'hosted-form' : 'book' },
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
        plan?.manualDns ? el('p', { class: 'hint' }, plan.manualDns) : null,
        native
          ? el('p', { class: 'hint' }, publicRepositoryNote(settings.product))
          : guided
            ? panel('Repository visibility', visibility.element)
            : plan.steps?.length
              ? panel('Setup steps', renderSteps(plan.steps))
              : null,
        button(
          guided
            ? resume
              ? 'Continue creating site'
              : native
                ? 'Create public repository'
                : 'Create site'
            : 'Create local installation',
          install,
        ),
      ),
      guided
        ? null
        : el(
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
function publicRepositoryNote(product) {
  const repositoryContents = {
    pool: 'Saved campaign drafts, uploaded campaign media and campaign report recipients’ email addresses can be visible on GitHub before you publish.',
    store:
      'Draft products, uploaded catalog media and daily-report recipients’ email addresses can be visible on GitHub before you publish.',
    portfolio: 'Saved drafts and uploaded media can be visible on GitHub before you publish.',
  };
  return (
    'Anyone can read files and their history in a public repository.' +
    (repositoryContents[product] ? ' ' + repositoryContents[product] : '')
  );
}
function repositoryVisibility(settings) {
  const visibility = el(
    'select',
    { id: 'publish-visibility', name: 'visibility', 'aria-describedby': 'visibility-hint' },
    el('option', { value: 'private' }, 'Private'),
    el('option', { value: 'public' }, 'Public'),
  );
  return {
    select: visibility,
    element: el(
      'div',
      {},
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
          ? 'On GitHub Free, choose Public to publish with GitHub Pages. Private Pages requires an eligible GitHub plan. '
          : '') + publicRepositoryNote(settings.product),
      ),
    ),
  };
}
function nativeDeployment(p, settings, data) {
  const status = el('p', { class: 'receipt', role: 'status' });
  const actions = el('div', { class: 'stack spaced' });
  const runLinks = el('div');
  const admin = safeLink(
    'Open ' + p.name + ' admin',
    new URL('/admin/', settings.siteUrl).href,
    'button',
  );
  const publicSite = safeLink('Open public site', settings.siteUrl);
  const review = button(
    'Review deployment settings',
    () => {
      const step = view.querySelector('[data-provider="deploy"]');
      if (step) {
        step.open = true;
        step.querySelector('summary').focus();
      }
    },
    true,
  );
  const manualCheck = button('Check deployment status', () => check(true), true);
  actions.append(admin, publicSite);
  if (data.repositoryUrl) actions.append(safeLink('Open GitHub repository', data.repositoryUrl));
  actions.append(manualCheck, review);
  let timer;
  let revision = 0;
  let previousDetails;
  function show(response = {}) {
    revision++;
    clearTimeout(timer);
    const ready = response.status === 'ready' && response.deployed === true;
    // Insert verified destinations only after both this deployment and its public site are ready.
    const destination = ready && response.adminUrl ? safeLink('', response.adminUrl) : null;
    admin.hidden = !destination || destination.origin !== new URL(settings.siteUrl).origin;
    if (!admin.hidden) admin.href = destination.href;
    else admin.removeAttribute('href');
    publicSite.hidden = !ready;
    if (ready) publicSite.href = new URL(settings.siteUrl).href;
    else publicSite.removeAttribute('href');
    review.hidden = response.status !== 'failed';
    const detail =
      (response.status && response.message) ||
      (ready
        ? 'Your site is ready. Open its admin page to finish setup.'
        : 'Your repository is ready. Connect the services below and deploy your app to enable its admin page.');
    if (status.textContent !== detail) status.textContent = detail;
    const entries = (response.links || []).filter(({ url }) => {
      const link = safeLink('', url);
      return (
        link &&
        link.href !== data.repositoryUrl &&
        ![settings.siteUrl, settings.workerUrl].includes(link.origin)
      );
    });
    if (response.runUrl && !entries.some(({ url }) => url === response.runUrl))
      entries.push({ label: 'View deployment on GitHub', url: response.runUrl });
    const details = JSON.stringify([entries, response.records || []]);
    if (details !== previousDetails) {
      previousDetails = details;
      runLinks.replaceChildren(links(entries));
      const records = recordList(response.records);
      if (records)
        runLinks.append(
          el(
            'p',
            { class: 'hint' },
            'Add these records at the provider that manages your domain, then check deployment status again.',
          ),
          records,
        );
    }
    if (['building', 'pages-pending'].includes(response.status)) scheduleCheck();
  }
  function scheduleCheck() {
    timer = setTimeout(() => {
      if (!status.isConnected) return;
      if (isBusy()) scheduleCheck();
      else check();
    }, 15000);
  }
  async function check(manual = false) {
    if (manualCheck.getAttribute('aria-disabled') === 'true') return;
    const attempt = ++revision;
    clearTimeout(timer);
    manualCheck.setAttribute('aria-disabled', 'true');
    if (manual) status.textContent = 'Checking the latest deployment…';
    try {
      const accountId = view
        .querySelector('[data-provider="deploy"] input[name="accountId"]')
        ?.value.trim();
      const info = await api('POST', 'provider', {
        ...settings,
        action: 'deploy-status',
        ...(accountId ? { accountId } : {}),
      });
      if (attempt === revision && status.isConnected) show(info);
    } catch (error) {
      if (attempt === revision && status.isConnected)
        show({ status: 'unverified', message: error.message });
    } finally {
      manualCheck.removeAttribute('aria-disabled');
    }
  }
  return { body: [status, actions, runLinks], show, check };
}

function hostedHandoff(p, settings, data, resumed) {
  const adminUrl = new URL('/admin/', settings.siteUrl).href;
  const receipt = el('p', { class: 'receipt', role: 'status' });
  const desktop = native && nativeDeployment(p, settings, data);
  function show(response) {
    if (desktop) return desktop.show(response);
    receipt.textContent = response.deployed
      ? p.id === 'scheduler'
        ? 'Your Worker is deployed. Open the admin page to finish setup.'
        : 'Your Worker is deployed. Check the GitHub Pages build before opening the public site and admin page.'
      : 'Your repository is ready. Complete the service steps below to deploy the site and enable its admin page.';
  }
  show(native && resumed ? {} : data);
  view.append(
    back('All apps', () => choose()),
    stages(3),
    head(
      settings.name,
      'Your ' + p.name + ' installation belongs to ' + settings.owner + '.',
      true,
    ),
    panel(
      'Your site',
      desktop
        ? desktop.body
        : [
            receipt,
            el(
              'div',
              { class: 'stack spaced' },
              safeLink('Open ' + p.name + ' admin', adminUrl, 'button'),
              safeLink('Open public site', settings.siteUrl),
              data.repositoryUrl ? safeLink('Open GitHub repository', data.repositoryUrl) : null,
            ),
            data.links?.length
              ? links(
                  data.links.filter(
                    (link) =>
                      link.url !== data.repositoryUrl &&
                      link.url !== adminUrl &&
                      link.url !== settings.siteUrl,
                  ),
                )
              : null,
          ],
      data.message && !(native && data.status) ? el('p', { class: 'hint' }, data.message) : null,
    ),
    native
      ? el(
          'p',
          { class: 'hint' },
          {
            scheduler:
              'Scheduler starts paused. In admin, replace the sample meeting, review your hours and activate the booking page.',
            portfolio:
              'Your gallery starts empty. Open admin to replace the fictional project, writing sample and bio before publishing.',
            pool: 'The campaigns, rewards and media are sample content. Replace them in admin and test checkout before launch.',
            store:
              'The catalog and media are sample content. Replace them in admin, enter real inventory and test checkout before launch.',
          }[p.id],
        )
      : null,
    providerSetup(settings, data.onboardingAccountId || '', {
      hosted: true,
      native,
      onDeploy: (response) => show(native ? response : { deployed: true }),
    }),
  );
  focusTitle();
  if (native && (resumed || (data.deployed && !data.status))) desktop.check();
}
function handoff(p, settings, data, resumed = false) {
  mode = 'install';
  updateNav();
  clear();
  current = { p, settings, data };
  if (guided) return hostedHandoff(p, settings, data, resumed);
  const result = el('div', {
    class: 'result',
    role: 'status',
    'aria-live': 'polite',
    tabindex: '-1',
  });
  const choice = repositoryVisibility(settings);
  const visibility = choice.select;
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
      choice.element,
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
          ['Target release', response.targetVersion !== response.version && response.targetVersion],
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
      native ? 'Check for site updates' : 'Check for updates',
      'Compare your site with the app version included in this installer. Eligible updates preserve your content and open a pull request for you to review.',
    ),
    ...(native ? [el('p', { class: 'hint' }, 'To update Dust Wave Installer itself, open Help → Check for Installer Updates in the app menu.')] : []),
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
    const { customNames: edited, hostedIntent: savedIntent, ...values } = saved;
    hostedIntent = savedIntent || null;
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
  native = catalog.native === true;
  if (native) navUpdate.textContent = 'Check for site updates';
  guided = native || catalog.hosted === true;
  if (guided && !native) githubIdentity();
  products = Array.isArray(catalog.products) ? [...catalog.products] : [];
  if (native) {
    const order = ['scheduler', 'store', 'pool', 'portfolio'];
    products.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  }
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
