// Fito M15 · The preference is per tab. No account or training data.
(() => {
  if (!window.DBA_FEATURES?.seaPreview || !window.DBA_FEATURES.siteDesignV154) return;
  const url = new URL(location.href);
  const mode = url.searchParams.get('ui');
  const key = 'fito.sea.preview';
  let enabled = mode === 'sea';
  try {
    if (enabled) sessionStorage.setItem(key, '1');
    else if (mode === 'classic') sessionStorage.removeItem(key);
    else enabled = sessionStorage.getItem(key) === '1';
  } catch { /* Private mode can deny session storage. */ }
  if (!enabled) return;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = './assets/sea-preview.css?v=1.54.1';
  document.head.append(css);
  document.documentElement.classList.add('sea');
  const off = document.createElement('button');
  off.type = 'button';
  off.id = 'sea-off';
  off.textContent = 'Вернуть прежний вид';
  off.onclick = () => {
    try { sessionStorage.removeItem(key); } catch { /* Same fallback as above. */ }
    const here = new URL(location.href);
    here.searchParams.delete('ui');
    history.replaceState(history.state, '', here);
    document.documentElement.classList.remove('sea');
    css.remove();
    off.remove();
  };
  document.addEventListener('DOMContentLoaded', () => document.body.append(off), { once: true });
})();
