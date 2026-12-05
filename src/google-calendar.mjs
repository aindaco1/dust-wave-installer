import { run } from './runtime.mjs';
import { calendarService, validProjectId } from '../public/google-calendar-config.js';

async function localGcloud(args) {
  const options = {
    timeout: 120000,
    limit: 4 * 1024 * 1024,
    env: { CLOUDSDK_CORE_DISABLE_PROMPTS: '1' },
  };
  // The Windows SDK ships a batch entry point. Every argument below is fixed or validated
  // as a project ID or account address, and none contain shell metacharacters or spaces.
  if (process.platform === 'win32')
    return run('cmd.exe', ['/d', '/v:off', '/c', 'gcloud.cmd', ...args], options);
  return run('gcloud', args, options);
}

export async function googleCalendar(input, settings, command = localGcloud) {
  if (settings.product !== 'scheduler')
    throw new Error('Choose a Scheduler installation for Google Calendar setup.');
  const action = input.action;
  if (!['google-projects', 'google-calendar-status', 'google-calendar-enable'].includes(action))
    throw new Error('Unknown Google Calendar setup action.');
  if (action !== 'google-projects' && !validProjectId(input.projectId))
    throw new Error('Choose a valid Google Cloud project ID.');
  async function google(args, hint) {
    try {
      const output = await command([...args, '--quiet', '--format=json']);
      return output.trim() ? JSON.parse(output) : null;
    } catch {
      // Never surface provider command output, which may contain local account details.
      throw new Error(hint);
    }
  }
  const accounts = await google(
    ['auth', 'list', '--filter=status:ACTIVE'],
    'Use the Google Cloud Console links below, or install Google Cloud CLI and sign in with gcloud auth login.',
  );
  const account =
    Array.isArray(accounts) && accounts.find((row) => row.status === 'ACTIVE')?.account;
  if (
    typeof account !== 'string' ||
    account.trim() !== account ||
    account.length > 254 ||
    !/^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+$/.test(account)
  )
    throw new Error(
      'Sign in to Google Cloud CLI with the Google account that manages your project, or use the Console links below.',
    );
  const identity = '--account=' + account;
  if (action === 'google-projects') {
    const rows = await google(
      [
        'projects',
        'list',
        identity,
        '--filter=lifecycleState:ACTIVE',
        '--sort-by=projectId',
        '--limit=201',
      ],
      'Google could not list projects for this account. Open Google Cloud Console to select or create your project.',
    );
    if (!Array.isArray(rows)) throw new Error('Google did not return a project list.');
    const projects = rows
      .slice(0, 200)
      .filter((p) => validProjectId(p.projectId))
      .map((p) => ({ id: p.projectId, name: String(p.name || p.projectId) }));
    return {
      account,
      projects,
      message:
        rows.length > 200
          ? 'Showing the first 200 projects. Enter your project ID if it is missing.'
          : projects.length
            ? 'Choose the Google Cloud project for Scheduler.'
            : 'No active projects found. Create a project in Google Cloud Console.',
    };
  }
  if (input.googleAccount !== account)
    throw new Error('Your active Google CLI account changed. Find Google Cloud projects again.');
  const target = '--project=' + input.projectId;
  const read = async () => {
    const rows = await google(
      [
        'services',
        'list',
        '--enabled',
        '--filter=config.name=' + calendarService,
        target,
        identity,
      ],
      'Google could not read enabled services for this project. Check the account and project in Google Cloud Console.',
    );
    if (!Array.isArray(rows)) throw new Error('Google did not return the enabled services.');
    return rows.some(
      (row) =>
        row.config?.name === calendarService || row.name?.endsWith('/services/' + calendarService),
    );
  };
  let enabled = await read();
  let submitted = false;
  if (action === 'google-calendar-enable' && !enabled) {
    await google(
      ['services', 'enable', calendarService, target, identity],
      'Google could not confirm API enablement. Check Calendar API in the selected project. Enabling APIs requires Service Usage Admin or equivalent permission.',
    );
    submitted = true;
    enabled = await read();
  }
  return {
    enabled,
    projectId: input.projectId,
    message: enabled
      ? 'Google Calendar API is enabled in ' + input.projectId + '.'
      : submitted
        ? 'Google accepted the request. Check API status again in a moment.'
        : 'Google Calendar API is disabled in ' + input.projectId + '.',
  };
}
