import { api, button, el, safeLink, task } from './ui.js';
import {
  calendarService,
  googleCallback,
  maxClientBytes,
  readWebClient,
  validProjectId,
} from './google-calendar-config.js';

const result = () => el('p', { class: 'result', role: 'status', tabindex: '-1' });
const row = (...nodes) => el('div', { class: 'stack spaced' }, ...nodes);
const title = (text) => el('h3', { class: 'spaced' }, text);

export function googleCalendarPanel(
  settings,
  { copyValue, setCredentials, hosted = false, native = false },
) {
  const callback = googleCallback(settings.siteUrl);
  const deploySection = native ? 'Deploy your app' : 'Deploy to Cloudflare';
  const project = el('input', {
    id: 'google-project',
    type: 'text',
    autocomplete: 'off',
    autocapitalize: 'none',
    spellcheck: 'false',
    placeholder: 'e.g. studio-scheduler',
    'aria-describedby': 'google-project-help',
  });
  const projects = el('div'),
    accountText = el('p', { class: 'hint' });
  const consoleLinks = el('div', { class: 'links' }),
    personalLink = el('div', { class: 'links' }),
    standardLinks = el('div', { class: 'links' });
  const tools = result(),
    service = result(),
    imported = result(),
    serviceButtons = row();
  const upload = el('input', {
    type: 'file',
    id: 'google-client-file',
    accept: '.json,application/json',
    'aria-describedby': 'google-file-help',
  });
  let account = '',
    importedProject = '';

  function consoleUrl(path, params = {}) {
    const url = new URL(path, 'https://console.cloud.google.com');
    if (validProjectId(project.value.trim())) url.searchParams.set('project', project.value.trim());
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url.href;
  }
  function refresh() {
    const id = project.value.trim();
    if (importedProject && importedProject !== id) {
      setCredentials({ googleClientId: '', googleClientSecret: '' });
      importedProject = '';
      imported.textContent =
        'Project changed. Import its client file or enter its credentials in ' +
        deploySection +
        '.';
    }
    service.textContent = '';
    const list = projects.querySelector('select');
    if (list) list.value = id;
    personalLink.replaceChildren();
    standardLinks.replaceChildren();
    consoleLinks.replaceChildren();
    serviceButtons.replaceChildren();
    const invalid = id && !validProjectId(id);
    project.setAttribute('aria-invalid', invalid ? 'true' : 'false');
    if (invalid) {
      service.textContent =
        'Use the project ID from Google Cloud. It has 6–30 lowercase letters, numbers and hyphens.';
      return;
    }
    personalLink.append(
      safeLink(
        'Set up a personal Google web client',
        consoleUrl('/auth/overview/personal', { clientType: 'web' }),
      ),
    );
    consoleLinks.replaceChildren(
      safeLink('Open Calendar API in Google Cloud', consoleUrl('/apis/library/' + calendarService)),
    );
    standardLinks.replaceChildren(
      safeLink('Branding', consoleUrl('/auth/branding')),
      safeLink('Audience and test users', consoleUrl('/auth/audience')),
      safeLink('Data access', consoleUrl('/auth/scopes')),
      safeLink('Create OAuth client', consoleUrl('/auth/clients/create')),
    );
    if (account && validProjectId(id))
      serviceButtons.append(button('Check Calendar API status', () => checkService(false), true));
  }
  project.addEventListener('input', refresh);
  function checkService(enable) {
    const id = project.value.trim();
    return task({
      target: service,
      progress: enable
        ? 'Enabling Google Calendar API in ' + id + '…'
        : 'Checking Google Calendar API in ' + id + '…',
      run: async () => {
        const response = await api('POST', 'provider', {
          ...settings,
          action: enable ? 'google-calendar-enable' : 'google-calendar-status',
          projectId: id,
          googleAccount: account,
        });
        refresh();
        service.textContent = response.message;
        if (!response.enabled && !enable)
          serviceButtons.append(button('Enable Calendar API in ' + id, () => checkService(true)));
      },
    });
  }
  function find() {
    return task({
      target: tools,
      progress: 'Reading available projects from your signed-in Google Cloud CLI…',
      run: async () => {
        account = '';
        accountText.textContent = '';
        projects.replaceChildren();
        refresh();
        const data = await api('POST', 'provider', { ...settings, action: 'google-projects' });
        account = data.account;
        accountText.textContent = 'Google Cloud CLI is signed in as ' + account + '.';
        if (data.projects.length) {
          const list = el(
            'select',
            { id: 'google-project-list' },
            el('option', { value: '' }, 'Choose a project'),
            ...data.projects.map((p) => el('option', { value: p.id }, p.name + ' (' + p.id + ')')),
          );
          list.addEventListener('change', () => {
            project.value = list.value;
            refresh();
          });
          projects.append(el('label', { for: list.id }, 'Available Google Cloud projects'), list);
        }
        refresh();
        tools.textContent = data.message;
      },
    });
  }
  async function importClient() {
    const file = upload.files[0];
    return task({
      target: imported,
      progress: 'Checking the OAuth client file on this computer…',
      run: async () => {
        upload.value = '';
        if (importedProject) {
          setCredentials({ googleClientId: '', googleClientSecret: '' });
          importedProject = '';
        }
        if (!file || file.size > maxClientBytes)
          throw new Error('Choose a Google web client JSON file under 32 KB.');
        const { projectId, googleClientId, googleClientSecret } = readWebClient(
          await file.text(),
          settings.siteUrl,
          project.value.trim(),
        );
        project.value = projectId;
        refresh();
        setCredentials({ googleClientId, googleClientSecret });
        importedProject = projectId;
        imported.textContent =
          'The project and redirect URI match. The ID and secret are filled in under ' +
          deploySection +
          '.';
      },
    });
  }
  refresh();
  const standard = el(
    'details',
    { class: 'help spaced' },
    el('summary', {}, 'Use an existing Internal or External Google app'),
    el(
      'p',
      {},
      'Choose a project in Google Cloud Console or create one. Open Branding to name your application and select its support email. Under Audience, choose Internal for accounts in your Workspace organization, or External for accounts outside it. In External testing, add the Google Calendar owner as a test user.',
    ),
    safeLink('Create a Google Cloud project', 'https://console.cloud.google.com/projectcreate'),
    el(
      'p',
      {},
      'For these Calendar permissions, External testing issues a refresh token that expires after seven days. For ongoing access, review Google’s publishing and verification requirements before moving the app to production.',
    ),
    el(
      'p',
      {},
      'In Data access, add the permissions Scheduler requests. In Clients, create a Web application and add the redirect URI above.',
    ),
    copyValue(
      'Google OAuth scopes',
      'openid email https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events',
    ),
    standardLinks,
    safeLink(
      'Google OAuth verification requirements',
      'https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification',
    ),
  );
  return el(
    'details',
    { class: 'provider' },
    el('summary', {}, el('span', {}, 'Google Calendar')),
    el(
      'p',
      {},
      'Use the Google account whose calendar will receive bookings. Guests book through Scheduler. Only the calendar owner grants Google access.',
    ),
    title('Create a Google web client'),
    copyValue('Google redirect URI', callback),
    el(
      'p',
      {},
      'For a single calendar owner, choose Personal mode. Google can create a project and web client together. Personal mode is permanent for that project and only its creator can authorize it.',
    ),
    personalLink,
    el(
      'p',
      {},
      'Select Web application and add the exact redirect URI shown above under Authorized redirect URIs. Download the client JSON when Google shows the full secret.',
    ),
    standard,
    title('Enable Google Calendar API'),
    el(
      'p',
      {},
      hosted
        ? 'Open Google Cloud Console and enable Calendar API for the same project as your web client.'
        : 'Enable Calendar API in the same project as the client. With Google Cloud CLI already signed in, the installer can find the project and enable the API for you. You can also use Google Cloud Console.',
    ),
    hosted ? null : row(button('Find Google Cloud projects', find, true)),
    hosted
      ? null
      : safeLink(
          'Install Google Cloud CLI (optional)',
          'https://cloud.google.com/sdk/docs/install',
        ),
    tools,
    accountText,
    projects,
    el('label', { for: project.id }, 'Google Cloud project ID'),
    project,
    el(
      'p',
      { class: 'hint', id: 'google-project-help' },
      hosted
        ? 'Enter the project ID from Google Cloud Console or load your client file below.'
        : 'Choose a listed project, enter its ID from the Google project selector, or let the client file below fill it in. Check the project name in Console before enabling the API.',
    ),
    serviceButtons,
    service,
    consoleLinks,
    title('Load the client into this installation'),
    el('label', { for: upload.id }, 'Google web client JSON'),
    upload,
    el(
      'p',
      { id: 'google-file-help', class: 'hint' },
      native
        ? 'The file stays on this computer. The installer includes the ID and secret in your deployment to configure the Worker. You can also enter them in the deployment form.'
        : 'The file is read on this computer. Only the ID and secret go to your Worker when you deploy. You may also type them into the deployment form.',
    ),
    row(button('Use OAuth client file', importClient, true)),
    imported,
    title('Connect your calendar after deployment'),
    el(
      'p',
      {},
      'Sign in to Scheduler with your admin email. In Settings, choose Connect Google and approve calendar access. Scheduler needs your email, permission to read calendars for conflicts and permission to manage booking events. It keeps your offline grant in its encrypted storage.',
    ),
    el(
      'p',
      {},
      'Select the calendars that should block bookings and save. Choose Verify connections. Resolve any issues until Scheduler shows Ready to book, then enable bookings when you want to accept guests.',
    ),
    native ? null : safeLink('Open Scheduler admin', new URL('/admin/', settings.siteUrl).href),
    safeLink(
      'Google’s personal mode setup guide',
      'https://support.google.com/cloud/answer/15544987',
    ),
  );
}
