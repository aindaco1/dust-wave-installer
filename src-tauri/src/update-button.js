// Only the desktop window installs this control, including on its recovery page.
window.addEventListener('DOMContentLoaded', () => {
  const toolbar = document.querySelector('[data-installer-toolbar]');
  if (!toolbar || window !== window.top) return;

  const button = document.createElement('button');
  button.id = 'installer-update';
  button.type = 'button';
  button.title = 'Check for Installer Updates…';
  button.setAttribute('aria-label', button.title);
  button.innerHTML = `<svg aria-hidden="true" focusable="false" width="22" height="22"
    viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"
    stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="9"/><path d="M12 7.5v9m-4-4 4 4 4-4"/>
  </svg>`;
  button.addEventListener('click', () => location.assign('/check-installer-updates'));
  toolbar.prepend(button);
}, { once: true });
