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

  // Closing dates are calendar days in Mountain Time (applications close at 11:59 PM MT).
  function todayMountain() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  }
  function closing(closesOn) {
    if (!closesOn) return null;
    const [y, m, d] = closesOn.split('-').map(Number);
    const label = new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    const closed = todayMountain() > closesOn;
    const daysLeft = Math.round((Date.UTC(y, m - 1, d) - Date.parse(todayMountain() + 'T00:00:00Z')) / 86400000);
    return { closed, label, daysLeft };
  }
  function closingBox(closesOn) {
    const c = closing(closesOn);
    if (!c) return null;
    const extra = c.closed ? '' : c.daysLeft === 0 ? ' (today!)' : c.daysLeft === 1 ? ' (tomorrow)' : ` (${c.daysLeft} days left)`;
    return el('div', { class: 'closing-box' + (c.closed ? ' closed' : '') },
      el('span', { class: 'closing-label' }, c.closed ? 'Applications closed' : 'Applications close'),
      el('span', { class: 'closing-date' }, `${c.label}${extra}`));
  }

  // "Closing in 6 days" line with a clock icon, shown under "Posted ...".
  function closingLine(closesOn) {
    const c = closing(closesOn);
    if (!c) return null;
    const text = c.closed ? 'Applications closed'
      : c.daysLeft <= 0 ? 'Closing today'
      : c.daysLeft === 1 ? 'Closing tomorrow'
      : `Closing in ${c.daysLeft} days`;
    return el('div', { class: 'job-posted closing-line', title: `Applications close ${c.label} at 11:59 PM Mountain Time` },
      clockIcon(), el('span', {}, text));
  }

  function headerUrl(path) {
    return path && cfg.supabaseUrl ? `${cfg.supabaseUrl}/storage/v1/object/public/job-headers/${path.split('/').map(encodeURIComponent).join('/')}` : null;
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

  // Cloudflare Turnstile. Returns null when not configured, else { element, token(), reset() }.
  let turnstileLoad = null;
  function turnstile() {
    const siteKey = cfg.turnstileSiteKey;
    if (!siteKey) return null;
    if (!turnstileLoad) {
      turnstileLoad = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        s.async = true; s.onload = () => resolve(window.turnstile); s.onerror = reject;
        document.head.appendChild(s);
      });
    }
    const element = el('div', { class: 'turnstile' });
    let widgetId = null, current = '';
    turnstileLoad.then(ts => {
      widgetId = ts.render(element, { sitekey: siteKey, callback: t => { current = t; },
        'expired-callback': () => { current = ''; }, 'error-callback': () => { current = ''; } });
    }).catch(() => { element.textContent = 'Could not load the verification check. Please refresh the page.'; });
    return {
      element,
      token: () => current,
      reset: () => { current = ''; if (widgetId !== null && window.turnstile) window.turnstile.reset(widgetId); }
    };
  }

  function notConfigured(target) {
    target.replaceChildren(el('div', { class: 'notice' }, 'Job listings are coming soon. Check back later!'));
  }

  document.addEventListener('DOMContentLoaded', () => {
    const y = document.getElementById('year');
    if (y) y.textContent = new Date().getFullYear();
  });

  return { db, configured, headerUrl, turnstile, closing, closingBox, closingLine, el, postedText, jobCode, clockIcon, errorText, notConfigured };
})();
