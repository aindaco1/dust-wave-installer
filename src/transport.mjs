import { readBoundedJson } from '@dustwave/worker-core/response-body';
export async function api(
  url,
  { method = 'GET', key, json, form, headers = {}, allow = [] } = {},
) {
  const opts = {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    headers: { ...headers },
  };
  if (key) opts.headers.Authorization = 'Bearer ' + key;
  if (json !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(json);
  }
  if (form) opts.body = form;
  const res = await fetch(url, opts);
  if (!res.ok && !allow.includes(res.status)) {
    await res.body?.cancel();
    const hint = [401, 403].includes(res.status)
      ? ' Check the account and permissions.'
      : res.status === 409
        ? ' Check the existing resource before trying again.'
        : '';
    throw Object.assign(new Error(
      new URL(url).hostname + ' returned HTTP ' + res.status + '.' + hint,
    ), { http: res.status });
  }
  if (allow.includes(res.status)) {
    await res.body?.cancel();
    return null;
  }
  return res.status === 204 ? {} : await readBoundedJson(res, 1024 * 1024);
}
