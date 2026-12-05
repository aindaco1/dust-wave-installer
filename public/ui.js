export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'on') {
      for (const [event, fn] of Object.entries(value)) node.addEventListener(event, fn);
    } else node.setAttribute(key, value === true ? '' : String(value));
  }
  node.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined));
  return node;
}

export function safeLink(label, value, className = 'resource') {
  try {
    const url = new URL(value, location.origin);
    const isLocalApproval =
      url.origin === location.origin && /^\/connect\/github\/[a-zA-Z0-9_-]+$/.test(url.pathname);
    if ((url.protocol !== 'https:' && !isLocalApproval) || url.username || url.password)
      return null;
    return el(
      'a',
      { href: url.href, target: '_blank', rel: 'noopener noreferrer', class: className },
      label,
    );
  } catch {
    return null;
  }
}

export function help(label, text) {
  return el('details', { class: 'help' }, el('summary', {}, label), el('p', {}, text));
}

let fieldCount = 0;
export function field({
  name,
  label,
  value = '',
  type = 'text',
  hint,
  more,
  wide,
  optional = false,
  placeholder,
  pattern,
  multiline = false,
  secret = false,
}) {
  const id = 'field-' + ++fieldCount;
  const description = hint ? id + '-hint' : null;
  const input = el(multiline ? 'textarea' : 'input', {
    id,
    name,
    type: multiline ? null : type,
    required: !optional,
    placeholder,
    pattern,
    spellcheck: 'false',
    autocapitalize: 'none',
    autocomplete: secret ? 'new-password' : 'off',
    'aria-describedby': description,
  });
  input.value = value;
  return el(
    'div',
    { class: 'field' + (wide ? ' wide' : '') },
    el('label', { for: id }, label),
    input,
    hint ? el('p', { id: description, class: 'hint' }, hint) : null,
    more ? help('About ' + label.toLowerCase(), more) : null,
  );
}

export function links(entries = []) {
  if (!Array.isArray(entries)) return null;
  return el(
    'div',
    { class: 'links' },
    entries.map(({ label, url }) => safeLink(label, url)),
  );
}

export function button(label, fn, secondary = false) {
  return el(
    'button',
    { type: 'button', class: 'button' + (secondary ? ' secondary' : ''), on: { click: fn } },
    label,
  );
}

export function copyValue(label, value) {
  const text = String(value);
  const code = el('code', {}, text);
  const row = el('div', { class: 'copy-row' }, el('span', { class: 'fine' }, label), code);
  if (navigator.clipboard)
    row.append(
      button(
        'Copy ' + label.toLowerCase(),
        async (event) => {
          const control = event.currentTarget;
          try {
            await navigator.clipboard.writeText(text);
            control.textContent = 'Copied';
            control.setAttribute('aria-label', 'Copy ' + label.toLowerCase() + ' again');
          } catch {
            const range = document.createRange();
            range.selectNodeContents(code);
            const selection = document.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            control.textContent = 'Selected for copying';
          }
        },
        true,
      ),
    );
  return row;
}

export function readForm(form) {
  return Object.fromEntries(
    [...new FormData(form)].map(([key, value]) => [key, String(value).trim()]),
  );
}

let busy = false;
export function isBusy() {
  return busy;
}

export async function task({ target, progress, run }) {
  if (busy) return;
  busy = true;
  const initiator = document.activeElement;
  const disabled = [
    ...document.querySelectorAll(
      'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])',
    ),
  ];
  for (const control of disabled) control.disabled = true;
  target.classList.remove('error');
  target.textContent = progress;
  try {
    await run();
  } catch (error) {
    target.classList.add('error');
    target.textContent = error.message || 'The operation could not finish. Try again.';
    target.focus();
  } finally {
    busy = false;
    for (const control of disabled) control.disabled = false;
    if (initiator?.isConnected && document.activeElement === document.body)
      initiator.focus({ preventScroll: true });
  }
}

const tokenKey = 'dw-installer-token';
const hash = location.hash.slice(1);
const fragment = new URLSearchParams(hash);
let token = fragment.get('token') || (/^[A-Za-z0-9_-]{20,}$/.test(hash) ? hash : '');
try {
  if (token) sessionStorage.setItem(tokenKey, token);
  else token = sessionStorage.getItem(tokenKey) || '';
} catch {
  /* The URL token continues to work in this tab. */
}
if (hash) history.replaceState(null, '', location.pathname + location.search);

const forwarded = location.protocol === 'https:';
const reopen = forwarded
  ? 'Open the private launch link in .local/OPEN-INSTALLER.md in your Codespace.'
  : 'Open the link from the Dust Wave Installer launcher to connect this tab.';

export async function api(method, path, payload) {
  if (!token) throw new Error(reopen);
  const headers = forwarded ? { 'X-Dust-Wave-Session': token } : { Authorization: 'Bearer ' + token };
  if (payload !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch('/api/' + path, {
      method,
      headers,
      body: payload === undefined ? undefined : JSON.stringify(payload),
      credentials: forwarded ? 'same-origin' : 'omit',
      cache: 'no-store',
      redirect: 'error',
    });
  } catch {
    throw new Error('The installer could not be reached. ' + reopen);
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(
      'The installer returned an unreadable response. Reopen the launcher and try again.',
    );
  }
  if (!response.ok) {
    const message =
      (typeof data?.error === 'string' ? data.error : data?.error?.message) || data?.message;
    throw new Error(message || 'This step could not finish (HTTP ' + response.status + ').');
  }
  return data;
}
