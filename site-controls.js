// Staff → Site manager → Site controls. Only the site manager gets this tab, and the
// database refuses the change from anyone else (supabase/update-12-site-theme.sql).
window.PHSiteControls = {
  async view(target, { db, el, body, msg }) {
    const NEW_YEAR = PHTheme.NEW_YEAR;
    const { data, error } = await db.from('site_theme').select('theme').eq('id', 1).maybeSingle();
    if (error || !data) {
      const missing = !error || error.code === 'PGRST205' || error.code === '42P01';
      target.replaceChildren(body(el('h1', { class: 'page-title' }, 'Site controls'),
        msg(missing ? 'Run update-12-site-theme.sql in the Supabase SQL Editor first, then reload this page.' : PH.errorText(error))));
      return;
    }
    let on = data.theme === NEW_YEAR;
    PHTheme.set(data.theme);

    const state = el('span', { class: 'switch-state' });
    const note = el('p', { class: 'form-ok', role: 'status' });
    const toggle = el('button', { type: 'button', class: 'switch', role: 'switch', 'aria-labelledby': 'ny-label', 'aria-describedby': 'ny-help' });
    const draw = () => { toggle.setAttribute('aria-checked', String(on)); state.textContent = on ? 'On' : 'Off'; };
    toggle.addEventListener('click', async () => {
      const theme = on ? 'default' : NEW_YEAR;
      toggle.disabled = true; note.className = 'form-ok'; note.textContent = 'Saving…';
      const { data: saved, error: err } = await db.from('site_theme').update({ theme }).eq('id', 1).select('theme').maybeSingle();
      toggle.disabled = false;
      if (err || !saved) {
        note.className = 'form-error';
        note.textContent = err ? PH.errorText(err) : 'Not saved. Only the site manager can change this.';
        return;
      }
      on = saved.theme === NEW_YEAR;
      draw();
      PHTheme.set(saved.theme);
      note.textContent = on ? "New Year's mode is on for everyone." : 'The site is back to its normal look for everyone.';
    });
    draw();
    target.replaceChildren(body(
      el('h1', { class: 'page-title' }, 'Site controls'),
      el('div', { class: 'control-row' },
        el('div', {},
          el('div', { class: 'app-title', id: 'ny-label' }, "New Year's 2027 mode"),
          el('p', { class: 'small', id: 'ny-help' }, 'Fireworks, a torchlight parade and a countdown to midnight in each visitor\'s time zone, on every page for every visitor.')),
        el('div', { class: 'switch-wrap' }, state, toggle)),
      note));
  }
};
