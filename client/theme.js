(() => {
  const key = 'ownrefine.appearance';
  const system = matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  let mode = 'system';
  function apply(value) {
    mode = ['light', 'dark'].includes(value) ? value : 'system';
    root.dataset.appearance = mode;
    root.dataset.theme = mode === 'system' ? (system.matches ? 'dark' : 'light') : mode;
    document.querySelectorAll('[data-appearance]').forEach(el => el.value = mode);
    const icon = document.querySelector('link[rel="icon"]');
    if (icon) icon.href = root.dataset.theme === 'dark' ? './ownrefine-icon-inverse.svg' : './favicon.svg';
  }
  try { mode = localStorage.getItem(key) ?? localStorage.getItem('ownleaf.appearance'); } catch {}
  apply(mode);
  document.addEventListener('DOMContentLoaded', () => apply(mode));
  system.addEventListener('change', () => apply(mode));
  window.addEventListener('storage', e => { if (e.key === key) apply(e.newValue); });
  document.addEventListener('change', e => {
    if (!e.target.matches('[data-appearance]')) return;
    apply(e.target.value);
    try { localStorage.setItem(key, mode); } catch {}
  });
})();
