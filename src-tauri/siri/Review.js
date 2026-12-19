(() => {
  if (location.origin !== 'http://127.0.0.1:__PORT__' || location.pathname !== '/'
      || Date.now() >= __UNTIL__ || document.querySelector('dialog[open]')) return false;
  const target = __MODE__ === 1
    ? document.querySelector('.result.error') || document.querySelector('details.provider .last-action.follow-up')
    : document.querySelector('p.receipt[role="status"]');
  if (!target || target.closest('[hidden]')) return false;
  const section = target.closest('details.provider');
  if (section) section.open = true;
  const focus = target.closest('summary') || target;
  if (focus.tabIndex < 0) focus.tabIndex = -1;
  focus.focus({ preventScroll: true });
  focus.scrollIntoView({ block: 'center' });
  return document.activeElement === focus;
})()
