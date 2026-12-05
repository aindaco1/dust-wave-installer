import { readBoundedJson } from '@dustwave/worker-core/response-body';
import { run } from './runtime.mjs';

export async function githubClient() {
  const token = (await run('gh', ['auth', 'token', '--hostname', 'github.com'], { limit: 4096 })).trim();
  if (!token) throw Error('Sign in to GitHub to continue.');
  return async (path, method = 'GET', body) => {
    const url = new URL('https://api.github.com/' + path);
    if (url.origin !== 'https://api.github.com') throw Error('Invalid GitHub endpoint.');
    const response = await fetch(url, {
      method, headers: {
        Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10', Authorization: 'Bearer ' + token,
        'User-Agent': 'Dust-Wave-Installer', 'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(90000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      const hint = response.status === 403 ? ' Check your repository and workflow permissions.' :
        response.status === 422 ? ' Review the repository name and check whether its branch changed.' : '';
      throw Object.assign(Error('GitHub returned HTTP ' + response.status + '.' + hint), { http: response.status });
    }
    if (response.status === 204 || response.status === 202 && !response.headers.get('content-type')?.includes('json')) {
      await response.body?.cancel();
      return {};
    }
    return readBoundedJson(response, 16 * 1024 * 1024);
  };
}
