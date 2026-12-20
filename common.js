// Shared helpers for every page.
const PH = (() => {
  const cfg = window.PH_CONFIG || {};
  const configured = Boolean(cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase);
  const db = configured ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey) : null;

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (v === true) node.setAttribute(k, '');
      else node.setAttribute(k, v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  function postedText(iso) {
    const posted = new Date(iso); posted.setHours(0, 0, 0, 0);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const days = Math.round((today - posted) / 86400000);
    if (days <= 0) return 'Posted Today';
    if (days === 1) return 'Posted Yesterday';
    if (days < 30) return `Posted ${days} Days Ago`;
    return 'Posted 30+ Days Ago';
  }

  function jobCode(id) { return 'PH' + String(id).padStart(4, '0'); }

  function clockIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7v5h4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
    return svg;
  }

  function errorText(err) {
    if (!err) return 'Something went wrong.';
    return err.message || String(err);
  }

  function notConfigured(target) {
    target.replaceChildren(el('div', { class: 'notice' }, 'Job listings are coming soon. Check back later!'));
  }

  document.addEventListener('DOMContentLoaded', () => {
    const y = document.getElementById('year');
    if (y) y.textContent = new Date().getFullYear();
  });

  return { db, configured, el, postedText, jobCode, clockIcon, errorText, notConfigured };
})();
