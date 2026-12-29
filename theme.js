// Site-wide theme. The site manager picks it under Staff → Site controls; every page loads this file.
// The last known theme is remembered so returning visitors don't see the page change after it loads.
window.PHTheme = (() => {
  const cfg = window.PH_CONFIG || {};
  const NEW_YEAR = 'newyear2027';
  const KEY = 'ph-theme';
  const base = new URL('.', document.currentScript.src).href;   // also right on the 404 page
  let current = 'default';
  let changedHere = 0;   // so a slow check can't undo a change just made on this page

  const ready = (fn) => document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn, { once: true }) : fn();

  let scriptLoad = null;
  function loadNewYear() {
    if (!document.getElementById('ny-css')) {
      const css = document.createElement('link');
      css.id = 'ny-css'; css.rel = 'stylesheet'; css.href = base + 'newyear.css';
      document.head.append(css);
    }
    scriptLoad = scriptLoad || new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = base + 'newyear.js'; s.onload = resolve;
      s.onerror = () => { scriptLoad = null; s.remove(); reject(new Error('Could not load the theme.')); };
      document.head.append(s);
    });
    return scriptLoad;
  }

  function apply(theme) {
    theme = theme === NEW_YEAR ? NEW_YEAR : 'default';
    try { localStorage.setItem(KEY, theme); } catch (e) { /* storage blocked */ }
    if (theme === current) return;
    current = theme;
    const on = theme === NEW_YEAR;
    document.documentElement.classList.toggle('ny', on);
    const color = document.querySelector('meta[name="theme-color"]');
    if (color) color.content = on ? '#0a1030' : '#123378';
    if (on) {
      loadNewYear().then(() => ready(() => { if (current === NEW_YEAR) window.PHNewYear.start(); })).catch(() => {});
    } else if (window.PHNewYear) window.PHNewYear.stop();
  }

  async function check() {
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) return;
    const started = Date.now();
    try {
      const res = await fetch(`${cfg.supabaseUrl}/rest/v1/site_settings?id=eq.1&select=theme`,
        { headers: { apikey: cfg.supabaseAnonKey }, cache: 'no-store' });
      if (!res.ok) return;
      const [row] = await res.json();
      if (row && changedHere < started) apply(row.theme);
    } catch (e) { /* offline: keep what we have */ }
  }

  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) { /* storage blocked */ }
  if (saved === NEW_YEAR) apply(saved);
  check();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });

  return { NEW_YEAR, set: (theme) => { changedHere = Date.now(); apply(theme); } };
})();
