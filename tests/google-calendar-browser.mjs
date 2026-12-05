import assert from 'node:assert/strict';

const projectId = 'fixture-scheduler',
  account = 'owner@example.test';
export function googleFixture(data) {
  if (data.action === 'google-projects')
    return {
      projects: [{ id: projectId, name: 'Fixture calendar' }],
      account,
      message: 'Choose a Google Cloud project.',
    };
  if (data.action === 'google-calendar-status' || data.action === 'google-calendar-enable') {
    assert.equal(data.projectId, projectId);
    assert.equal(data.googleAccount, account);
    return {
      enabled: data.action === 'google-calendar-enable',
      projectId,
      message:
        data.action === 'google-calendar-enable'
          ? 'Enabled API for fixture Scheduler.'
          : 'API is disabled for fixture Scheduler.',
    };
  }
}
export async function exerciseGoogleCalendar(page, calls, accessibility) {
  const panel = page
    .locator('details.provider')
    .filter({ has: page.locator('summary').getByText('Google Calendar', { exact: true }) });
  await panel.locator('summary').first().click();
  const callback = new URL(
    '/api/admin/callback/google',
    calls.findLast((r) => r.path === '/api/install').data.siteUrl,
  ).href;
  assert.equal(await panel.getByText(callback, { exact: true }).count(), 1);
  await panel.getByRole('button', { name: 'Find Google Cloud projects' }).click();
  await panel.getByLabel('Available Google Cloud projects').selectOption(projectId);
  assert.equal(await panel.getByLabel('Google Cloud project ID').inputValue(), projectId);
  const calendarLink = new URL(
    await panel
      .getByRole('link', { name: 'Open Calendar API in Google Cloud' })
      .getAttribute('href'),
  );
  assert.equal(calendarLink.host, 'console.cloud.google.com');
  assert.equal(calendarLink.searchParams.get('project'), projectId);
  await panel.getByText('Use an existing Internal or External Google app', { exact: true }).click();
  for (const label of [
    'Branding',
    'Audience and test users',
    'Data access',
    'Create OAuth client',
  ]) {
    const url = new URL(
      await panel.getByRole('link', { name: label, exact: true }).getAttribute('href'),
    );
    assert.equal(url.searchParams.get('project'), projectId);
  }
  if (accessibility) await accessibility('guided Google Calendar setup', page);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await panel.getByRole('button', { name: 'Check Calendar API status' }).click();
  await panel.getByText('API is disabled for fixture Scheduler.').waitFor();
  assert.equal(
    calls.some((row) => row.data.action === 'google-calendar-enable'),
    false,
  );
  await panel.getByRole('button', { name: 'Enable Calendar API in ' + projectId }).click();
  await panel.getByText('Enabled API for fixture Scheduler.').waitFor();
  const input = panel.getByLabel('Google web client JSON'),
    secret = 'only-local-fixture-secret';
  const id = '12345-testclient.apps.googleusercontent.com';
  const deploy = page
    .locator('details.provider')
    .filter({ has: page.getByText('Deploy to Cloudflare', { exact: true }) });
  const setFile = (uris) =>
    input.setInputFiles({
      name: 'client.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          web: { project_id: projectId, client_id: id, client_secret: secret, redirect_uris: uris },
        }),
      ),
    });
  await setFile([callback + '/']);
  await panel.getByRole('button', { name: 'Use OAuth client file' }).click();
  await panel.getByText('Add this Scheduler redirect URI', { exact: false }).waitFor();
  assert.equal(await deploy.getByLabel('Google web client secret').inputValue(), '');
  await setFile([callback]);
  const before = calls.length;
  await panel.getByRole('button', { name: 'Use OAuth client file' }).click();
  await panel.getByText('The project and redirect URI match.', { exact: false }).waitFor();
  assert.equal(await deploy.getByLabel('Google web client ID').inputValue(), id);
  assert.equal(await deploy.getByLabel('Google web client secret').inputValue(), secret);
  assert.equal(calls.length, before);
  assert.equal(
    await page.evaluate(
      (s) => JSON.stringify(localStorage).includes(s) || JSON.stringify(sessionStorage).includes(s),
      secret,
    ),
    false,
  );
  assert.equal(
    await panel.getByRole('link', { name: 'Open Scheduler admin' }).getAttribute('href'),
    new URL('/admin/', callback).href,
  );
  await panel.getByLabel('Google Cloud project ID').fill('changed-project');
  assert.equal(await deploy.getByLabel('Google web client secret').inputValue(), '');
  await panel.locator('summary').first().click();
}
