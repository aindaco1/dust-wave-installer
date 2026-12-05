export const calendarService = 'calendar-json.googleapis.com';
// Current Cloud project IDs are 6–30 lowercase letters, digits and hyphens.
export const validProjectId = (id) =>
  typeof id === 'string' && id.trim() === id && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(id);
export const googleCallback = (siteUrl) => new URL('/api/admin/callback/google', siteUrl).href;
export const maxClientBytes = 32768;

export function readWebClient(raw, siteUrl, selectedProject = '') {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > maxClientBytes)
    throw new Error('Choose a Google web client JSON file under 32 KB.');
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('Choose the JSON downloaded when Google created your web client.');
  }
  const web = data?.web;
  if (!web || typeof web !== 'object' || Array.isArray(web) || data.installed || data.type)
    throw new Error('Choose a Web application OAuth client from Google Auth Platform.');
  if (!validProjectId(web.project_id) || (selectedProject && web.project_id !== selectedProject))
    throw new Error('The project ID in the file must match your selected Google Cloud project.');
  if (!Array.isArray(web.redirect_uris) || !web.redirect_uris.includes(googleCallback(siteUrl)))
    throw new Error(
      'Add this Scheduler redirect URI to the Google web client exactly as shown, then use credentials for the updated client.',
    );
  if (
    typeof web.client_id !== 'string' ||
    web.client_id.trim() !== web.client_id ||
    web.client_id.length > 255 ||
    !/^\d+(?:-[A-Za-z0-9-]+)?\.apps\.googleusercontent\.com$/.test(web.client_id) ||
    typeof web.client_secret !== 'string' ||
    web.client_secret.trim() !== web.client_secret ||
    !/^[A-Za-z0-9+/_=-]{8,512}$/.test(web.client_secret)
  )
    throw new Error('This file needs the Google web client ID and complete client secret.');
  if (
    (web.auth_uri !== undefined &&
      ![
        'https://accounts.google.com/o/oauth2/auth',
        'https://accounts.google.com/o/oauth2/v2/auth',
      ].includes(web.auth_uri)) ||
    (web.token_uri !== undefined && web.token_uri !== 'https://oauth2.googleapis.com/token')
  )
    throw new Error('Choose a web client file issued by Google.');
  return {
    projectId: web.project_id,
    googleClientId: web.client_id,
    googleClientSecret: web.client_secret,
  };
}
