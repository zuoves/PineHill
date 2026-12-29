(() => {
  const { el, db } = PH;
  const app = document.getElementById('app');
  const EMAIL_DOMAIN = '@pinehill.example.com';
  const ROLE_NAMES = { site_manager: 'Site manager', admin: 'Admin', reader: 'Staff' };
  const STATUS_NAMES = { pending: 'Pending', accepted: 'Accepted', denied: 'Denied' };
  let me = null;            // { id, username, role }
  let tab = 'applications';

  const isAdmin = () => me && (me.role === 'admin' || me.role === 'site_manager');
  const isManager = () => me && me.role === 'site_manager';
  const body = (...c) => el('div', { class: 'panel-body' }, ...c);
  const msg = (text, cls = 'form-error') => el('p', { class: cls, role: 'alert' }, text);
  const uid = () => Math.random().toString(36).slice(2, 10);

  // ---------------------------------------------------------------- sign in
  function showLogin(error) {
    const captcha = PH.turnstile();
    const form = el('form', { class: 'stack narrow' },
      el('h1', { class: 'page-title' }, 'Staff sign in'),
      el('label', {}, 'Username', el('input', { name: 'username', autocomplete: 'username', required: true })),
      el('label', {}, 'Password', el('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
      captcha ? captcha.element : null,
      el('button', { class: 'btn', type: 'submit' }, 'Sign in'),
      error ? msg(error) : null);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      if (captcha && !captcha.token()) { showLoginError(form, 'Please complete the verification check.'); return; }
      const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
      const { error: err } = await db.auth.signInWithPassword({
        email: String(fd.get('username')).trim().toLowerCase() + EMAIL_DOMAIN,
        password: String(fd.get('password')),
        options: captcha ? { captchaToken: captcha.token() } : undefined
      });
      if (err) { showLogin('Wrong username or password.'); return; }
      start();
    });
    app.replaceChildren(body(form));
  }

  function showLoginError(form, text) {
    form.querySelectorAll('.form-error').forEach(n => n.remove());
    form.append(msg(text));
  }

  async function start() {
    if (!PH.configured) { app.replaceChildren(body(el('p', {}, 'The staff area is not set up yet.'))); return; }
    const { data: { session } } = await db.auth.getSession();
    if (!session) { showLogin(); return; }
    const { data, error } = await db.from('staff').select('id, username, role, must_change_password, avatar_path').eq('id', session.user.id).maybeSingle();
    if (error || !data) { await db.auth.signOut(); showLogin('This account does not have staff access.'); return; }
    me = data;
    if (me.must_change_password) { showForcedPasswordChange(); return; }
    render();
  }

  // ---------------------------------------------------------------- avatars
  const avatarCache = new Map();
  async function signAvatars(paths) {
    const missing = [...new Set(paths.filter(p => p && !avatarCache.has(p)))];
    if (missing.length) {
      const { data } = await db.storage.from('avatars').createSignedUrls(missing, 3600);
      for (const row of data || []) if (row.signedUrl) avatarCache.set(row.path, row.signedUrl);
    }
  }
  function avatar(person, size = 40) {
    const url = person.avatar_path && avatarCache.get(person.avatar_path);
    const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px`;
    return url
      ? el('img', { class: 'avatar', src: url, alt: '', style })
      : el('span', { class: 'avatar initials', style, 'aria-hidden': 'true' }, (person.username || '?').slice(0, 1).toUpperCase());
  }

  // ---------------------------------------------------------------- forced password change
  function passwordForm({ title, intro, onDone }) {
    const errBox = el('p', { class: 'form-error', role: 'alert' });
    const form = el('form', { class: 'stack narrow' },
      el('h1', { class: 'page-title' }, title),
      intro ? el('p', {}, intro) : null,
      el('label', {}, 'New password', el('input', { name: 'pw', type: 'password', minlength: 8, required: true, autocomplete: 'new-password' })),
      el('label', {}, 'Repeat new password', el('input', { name: 'pw2', type: 'password', minlength: 8, required: true, autocomplete: 'new-password' })),
      el('button', { class: 'btn', type: 'submit' }, 'Change password'), errBox);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      errBox.className = 'form-error'; errBox.textContent = '';
      if (fd.get('pw') !== fd.get('pw2')) { errBox.textContent = 'The passwords do not match.'; return; }
      const btn = form.querySelector('button'); btn.disabled = true;
      const { error } = await db.auth.updateUser({ password: String(fd.get('pw')) });
      btn.disabled = false;
      if (error) {
        errBox.textContent = /different from the old/i.test(error.message || '') ? 'Your new password must be different from your temporary one.' : PH.errorText(error);
        return;
      }
      await db.rpc('mark_password_changed');
      me.must_change_password = false;
      form.reset();
      onDone(errBox);
    });
    return form;
  }

  function showForcedPasswordChange() {
    app.replaceChildren(body(
      passwordForm({ title: 'Choose a new password',
        intro: `Welcome, ${me.username}! You signed in with a temporary password. Please choose your own password to continue.`,
        onDone: () => render() }),
      el('p', {}, el('button', { class: 'link', onclick: async () => { await signOut(); } }, 'Sign out'))));
  }

  // ---------------------------------------------------------------- currently online
  const ONLINE_WINDOW_MS = 90 * 1000;
  const onlineBar = el('div', { class: 'online-bar', 'aria-live': 'polite' });
  let onlineTimer = null;
  async function heartbeat() {
    if (!me || document.hidden) return;
    await db.rpc('staff_heartbeat', { p_online: true });
    await refreshOnline();
  }
  async function refreshOnline() {
    if (!me) return;
    const since = new Date(Date.now() - ONLINE_WINDOW_MS).toISOString();
    const { data, error } = await db.from('staff').select('id, username, role, avatar_path, last_seen').gte('last_seen', since).order('username');
    if (error) { onlineBar.replaceChildren(); onlineBar.hidden = true; return; }
    const people = data || [];
    if (!people.some(p => p.id === me.id)) people.unshift(me);
    await signAvatars(people.map(p => p.avatar_path));
    onlineBar.hidden = false;
    onlineBar.replaceChildren(
      el('span', { class: 'online-title' }, el('span', { class: 'online-dot', 'aria-hidden': 'true' }), `Currently online (${people.length})`),
      el('div', { class: 'online-people' }, ...people.map(p => el('span', { class: 'online-person', title: `${p.username} · ${ROLE_NAMES[p.role]}` },
        avatar(p, 22), el('span', {}, p.username + (p.id === me.id ? ' (you)' : ''))))));
  }
  function startOnline() {
    if (onlineTimer) return;
    heartbeat();
    onlineTimer = setInterval(heartbeat, 30 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) heartbeat(); });
  }
  async function signOut() {
    if (onlineTimer) { clearInterval(onlineTimer); onlineTimer = null; }
    try { await db.rpc('staff_heartbeat', { p_online: false }); } catch (e) { /* ignore */ }
    await db.auth.signOut(); me = null; showLogin();
  }

  // ---------------------------------------------------------------- shell
  async function render() {
    await signAvatars([me.avatar_path]);
    const groups = [
      ['Applications', [['applications', 'Applications'], ['accepted', 'Accepted'], ['blacklist', 'Blacklist'],
        isAdmin() ? ['listings', 'Job listings'] : null, isAdmin() ? ['dms', 'DM messages'] : null]],
      ['Logistics', [['roster', 'Radio roster'], ['attendance', 'Attendance'], ['team', 'Team']]],
      ['Account', [isAdmin() ? ['accounts', 'Staff accounts'] : null, ['me', 'My account']]],
      isManager() ? ['Site manager', [['site', 'Site controls']]] : null
    ].filter(Boolean).map(([g, items]) => [g, items.filter(Boolean)]);
    const allTabs = groups.flatMap(([, items]) => items);
    if (!allTabs.some(([k]) => k === tab)) tab = 'applications';

    const content = el('div', { class: 'tab-content' }, body(el('p', {}, 'Loading…')));
    app.replaceChildren(
      onlineBar,
      el('div', { class: 'staff-bar' },
        el('div', { class: 'whoami' }, avatar(me, 28), ` ${me.username} · ${ROLE_NAMES[me.role]}`),
        el('button', { class: 'link', onclick: async () => { await signOut(); } }, 'Sign out')),
      el('div', { class: 'staff-layout' },
        el('nav', { class: 'side-nav', 'aria-label': 'Staff sections' }, ...groups.map(([g, items]) => el('div', { class: 'nav-group' },
          el('div', { class: 'nav-title' }, g),
          ...items.map(([k, label]) => el('button', { class: 'nav-item' + (k === tab ? ' active' : ''), 'aria-current': k === tab ? 'page' : null,
            onclick: () => { tab = k; render(); } }, label))))),
        content));
    const rosterCtx = { db, el, body, msg, isAdmin };
    const views = { site: (t) => PHSiteControls.view(t, rosterCtx), dms: viewDms, roster: (t) => PHRoster.viewRoster(t, rosterCtx), attendance: (t) => PHRoster.viewAttendance(t, rosterCtx), blacklist: viewBlacklist, accepted: viewAccepted, team: viewTeam, applications: viewApplications, listings: viewListings, accounts: viewAccounts, me: viewMe };
    views[tab](content);
    startOnline();
  }

  // ---------------------------------------------------------------- applications
  // A listing counts as closed if it was closed by hand or its closing date has passed.
  function isListingClosed(l) {
    return l.status !== 'open' || !!(l.closes_on && PH.closing(l.closes_on).closed);
  }

  async function viewApplications(target) {
    const { data: listings, error: lErr } = await db.from('listings').select('id, title, status, closes_on').order('created_at', { ascending: false });
    if (lErr) { target.replaceChildren(body(msg(PH.errorText(lErr)))); return; }
    if (listings.length === 0) {
      target.replaceChildren(body(el('p', {}, isAdmin() ? 'There are no job listings yet.' : 'You have not been given access to any job listings yet. Ask an admin to add you to one.')));
      return;
    }
    const listingSel = el('select', {}, el('option', { value: '' }, 'All my listings'),
      ...listings.map(l => el('option', { value: l.id }, l.title + (isListingClosed(l) ? ' (closed)' : ''))));
    const statusSel = el('select', {}, el('option', { value: 'pending' }, 'Pending'), el('option', { value: 'accepted' }, 'Accepted'),
      el('option', { value: 'denied' }, 'Denied'), el('option', { value: '' }, 'All statuses'));
    const list = el('div', { class: 'app-list' });
    const countLine = el('div', { class: 'app-count' });
    const titles = Object.fromEntries(listings.map(l => [l.id, l.title]));

    async function load() {
      list.replaceChildren(el('p', {}, 'Loading…'));
      let q = db.from('applications').select('id, listing_id, status, tracking_code, created_at, answers, reviewed_at, blacklisted, dm_status, dm_for, dm_error').order('created_at', { ascending: false });
      if (listingSel.value) q = q.eq('listing_id', Number(listingSel.value));
      const { data: all, error } = await q;
      if (error) { countLine.replaceChildren(); list.replaceChildren(msg(PH.errorText(error))); return; }
      // Applicant count: every application for the chosen job (or all jobs), whatever the status filter.
      const n = (st) => all.filter(a => a.status === st).length;
      const where = listingSel.value ? `for ${titles[listingSel.value]}` : 'across all listings';
      countLine.replaceChildren(
        el('strong', {}, `${all.length} ${all.length === 1 ? 'applicant' : 'applicants'}`), ` ${where}`,
        el('span', { class: 'app-count-split' }, ` · ${n('pending')} pending · ${n('accepted')} accepted · ${n('denied')} denied`));
      const data = statusSel.value ? all.filter(a => a.status === statusSel.value) : all;
      if (data.length === 0) { list.replaceChildren(el('p', { class: 'empty' }, 'No applications here.')); return; }
      if (isAdmin()) {
        const { data: ips } = await db.from('application_ips').select('application_id, ip').in('application_id', data.map(a => a.id));
        const byApp = Object.fromEntries((ips || []).map(r => [r.application_id, r.ip]));
        data.forEach(a => { a.ip = byApp[a.id] || null; });
      }
      list.replaceChildren(...data.map(a => appCard(a, titles[a.listing_id] || 'Job', load)));
    }
    listingSel.addEventListener('change', load);
    statusSel.addEventListener('change', load);
    target.replaceChildren(body(
      el('div', { class: 'toolbar' }, el('h1', { class: 'page-title' }, 'Applications'),
        el('div', { class: 'filters' }, listingSel, statusSel)),
      countLine,
      list));
    load();
  }

  function appCard(a, jobTitle, reload) {
    const robloxAnswer = (a.answers || []).find(x => /roblox username/i.test(x.question || ''));
    const details = el('div', { class: 'answers', hidden: true },
      ...(a.answers || []).map(x => el('div', { class: 'answer' },
        el('div', { class: 'answer-q' }, x.question), el('div', { class: 'answer-a' }, x.answer || '—'))));
    const setStatus = async (status) => {
      const { error } = await db.from('applications').update({ status }).eq('id', a.id);
      if (error) { alert(PH.errorText(error)); return; }
      if (status === 'accepted' || status === 'denied') {
        // Let the Discord bot DM the applicant. Failures are shown on the card.
        await db.functions.invoke('discord-nickname', { body: { action: 'notify_application', application_id: a.id } }).catch(() => {});
      }
      reload();
    };
    const dmLine = a.blacklisted || !a.dm_status ? null
      : a.dm_status === 'sent'
        ? el('div', { class: 'dm-line ok' }, `✓ Discord DM sent (${STATUS_NAMES[a.dm_for] || a.dm_for})`)
        : el('div', { class: 'dm-line err' }, `✗ Discord DM not sent: ${a.dm_error || 'unknown error'}`,
            ' ', el('button', { class: 'link', onclick: async () => {
              await db.functions.invoke('discord-nickname', { body: { action: 'notify_application', application_id: a.id } }).catch(() => {});
              reload();
            } }, 'Try again'));
    const actions = el('div', { class: 'row-actions' },
      a.status !== 'accepted' ? el('button', { class: 'btn small accept', onclick: () => setStatus('accepted') }, 'Accept') : null,
      a.status !== 'denied' ? el('button', { class: 'btn small deny', onclick: () => setStatus('denied') }, 'Deny') : null,
      a.status !== 'pending' ? el('button', { class: 'btn small secondary', onclick: () => setStatus('pending') }, 'Move back to pending') : null,
      isAdmin() ? el('button', { class: 'btn small blacklist', onclick: async () => {
        const who = robloxAnswer && robloxAnswer.answer ? robloxAnswer.answer : 'this applicant';
        if (!confirm(`Blacklist ${who}?\n\nTheir IP address, Roblox username and Discord ID will be added to the blacklist and this application will be denied. They will not be able to apply for any job on this site again unless someone removes them from the Blacklist tab.`)) return;
        const note = prompt('Reason (optional, visible to all staff):', '') ;
        if (note === null) return;
        const { error } = await db.rpc('blacklist_application', { p_application_id: a.id, p_note: note });
        if (error) alert(PH.errorText(error)); else reload();
      } }, 'Blacklist') : null,
      isAdmin() ? el('button', { class: 'btn small danger-outline', onclick: async () => {
        if (!confirm('Delete this application permanently?')) return;
        const { error } = await db.from('applications').delete().eq('id', a.id);
        if (error) alert(PH.errorText(error)); else reload();
      } }, 'Delete') : null);
    const toggle = el('button', { class: 'link', onclick: () => { details.hidden = !details.hidden; toggle.textContent = details.hidden ? 'Show answers' : 'Hide answers'; } }, 'Show answers');
    return el('div', { class: 'app-card' },
      el('div', { class: 'app-head' },
        el('div', {},
          el('div', { class: 'app-title' }, robloxAnswer && robloxAnswer.answer ? robloxAnswer.answer : a.tracking_code),
          el('div', { class: 'job-meta' }, `${jobTitle} · ${a.tracking_code} · ${new Date(a.created_at).toLocaleString()}` + (a.ip ? ` · IP ${a.ip}` : ''))),
        el('span', { class: 'badges' },
          a.blacklisted ? el('span', { class: 'badge blacklisted' }, 'Blacklisted') : null,
          el('span', { class: `badge ${a.status}` }, STATUS_NAMES[a.status] || a.status))),
      dmLine, toggle, details, actions);
  }

  // ---------------------------------------------------------------- listings
  async function viewListings(target) {
    const [{ data: listings, error }, { data: apps }] = await Promise.all([
      db.from('listings').select('*').order('created_at', { ascending: false }),
      db.from('applications').select('listing_id, status')
    ]);
    if (error) { target.replaceChildren(body(msg(PH.errorText(error)))); return; }
    const counts = {};
    for (const a of apps || []) {
      counts[a.listing_id] = counts[a.listing_id] || { total: 0, pending: 0 };
      counts[a.listing_id].total++; if (a.status === 'pending') counts[a.listing_id].pending++;
    }
    const rows = listings.map(l => {
      const c = counts[l.id] || { total: 0, pending: 0 };
      return el('div', { class: 'listing-row' },
        el('div', {},
          el('div', { class: 'app-title' }, l.title),
          el('div', { class: 'job-meta' }, `${PH.jobCode(l.id)} · ${c.total} applications (${c.pending} pending) · created ${new Date(l.created_at).toLocaleDateString()}`
            + (l.closes_on ? ` · ${PH.closing(l.closes_on).closed ? 'closed' : 'closes'} ${PH.closing(l.closes_on).label}` : ''))),
        el('span', { class: `badge ${isListingClosed(l) ? 'denied' : 'accepted'}` }, isListingClosed(l) ? 'Closed' : 'Open'),
        el('div', { class: 'row-actions' },
          el('button', { class: 'btn small secondary', onclick: () => editListing(target, l) }, 'Edit'),
          el('button', { class: 'btn small secondary', onclick: async () => {
            const { error: e } = await db.from('listings').update({ status: l.status === 'open' ? 'closed' : 'open' }).eq('id', l.id);
            if (e) alert(PH.errorText(e)); else viewListings(target);
          } }, l.status === 'open' ? 'Close' : 'Reopen'),
          l.status === 'open' ? el('a', { class: 'btn small secondary', href: `job.html?id=${l.id}`, target: '_blank' }, 'View') : null,
          isManager() ? el('button', { class: 'btn small danger', onclick: async () => {
            if (!confirm(`Delete "${l.title}" and all of its applications permanently?`)) return;
            const { error: e } = await db.from('listings').delete().eq('id', l.id);
            if (e) alert(PH.errorText(e)); else viewListings(target);
          } }, 'Delete') : null));
    });
    target.replaceChildren(body(
      el('div', { class: 'toolbar' }, el('h1', { class: 'page-title' }, 'Job listings'),
        el('button', { class: 'btn', onclick: () => editListing(target, null) }, 'New listing')),
      rows.length ? el('div', { class: 'listing-list' }, ...rows) : el('p', { class: 'empty' }, 'No listings yet.')));
  }

  async function editListing(target, listing) {
    const draft = listing ? structuredClone(listing) : { title: '', summary: '', description: '', after_submit: '', status: 'open',
      sections: [{ title: 'Basic Information', description: '', questions: [
        { id: uid(), label: 'What is your Roblox username?', type: 'short', required: true, field: 'roblox_username' },
        { id: uid(), label: 'What is your Discord username?', type: 'short', required: true, field: 'discord_username' },
        { id: uid(), label: 'What is your Discord User ID (Discord ID)?', type: 'short', required: true, field: 'discord_id',
          help: 'Right click your username in Discord and click "Copy User ID". It looks like 820960439465803787.' }] }] };
    if (!Array.isArray(draft.sections)) draft.sections = [];

    const [{ data: readers }, { data: assigned }] = await Promise.all([
      db.from('staff').select('id, username').eq('role', 'reader').order('username'),
      listing ? db.from('listing_readers').select('user_id').eq('listing_id', listing.id) : Promise.resolve({ data: [] })
    ]);
    const assignedSet = new Set((assigned || []).map(r => r.user_id));

    const input = (label, key, attrs = {}) => el('label', {}, label,
      el(attrs.rows ? 'textarea' : 'input', { ...attrs, value: attrs.rows ? undefined : draft[key], oninput: (e) => { draft[key] = e.target.value; } },
        attrs.rows ? draft[key] : null));

    function headerPicker() {
      const wrap = el('div', { class: 'header-picker' });
      const note = el('span', { class: 'small', role: 'status' });
      const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
      file.addEventListener('change', async () => {
        const f = file.files[0]; file.value = '';
        if (!f) return;
        note.textContent = 'Uploading…';
        try {
          const blob = await resizeWide(f, 1920);
          const path = `${uid()}-${Date.now()}.jpg`;
          const { error } = await db.storage.from('job-headers').upload(path, blob, { contentType: 'image/jpeg' });
          if (error) throw error;
          draft.header_image_path = path;
          note.textContent = 'Uploaded. Click Save to keep it.';
          draw();
        } catch (e) { note.textContent = PH.errorText(e); }
      });
      function draw() {
        wrap.replaceChildren(
          el('span', { class: 'field-label' }, 'Header photo (shown under the job title)'),
          draft.header_image_path ? el('img', { class: 'job-header preview', src: PH.headerUrl(draft.header_image_path), alt: '' }) : null,
          el('div', { class: 'row-actions' },
            el('button', { type: 'button', class: 'btn small secondary', onclick: () => file.click() }, draft.header_image_path ? 'Change photo' : 'Upload photo'),
            draft.header_image_path ? el('button', { type: 'button', class: 'btn small danger-outline', onclick: () => { draft.header_image_path = null; note.textContent = 'Removed. Click Save to keep this change.'; draw(); } }, 'Remove photo') : null,
            note),
          el('span', { class: 'small' }, 'Use a 16:9 picture, like 1920 × 1080. It is shown in full, not cropped.'),
          file);
      }
      draw();
      return wrap;
    }

    const builder = el('div', { class: 'builder' });
    function move(arr, i, d) { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; drawBuilder(); }
    function drawBuilder() {
      builder.replaceChildren(...draft.sections.map((s, si) => el('div', { class: 'b-section' },
        el('div', { class: 'b-head' }, el('strong', {}, `Section ${si + 1}`),
          el('span', { class: 'row-actions' },
            el('button', { type: 'button', class: 'btn small secondary', onclick: () => move(draft.sections, si, -1) }, '↑'),
            el('button', { type: 'button', class: 'btn small secondary', onclick: () => move(draft.sections, si, 1) }, '↓'),
            el('button', { type: 'button', class: 'btn small danger-outline', onclick: () => { if (confirm('Remove this section and its questions?')) { draft.sections.splice(si, 1); drawBuilder(); } } }, 'Remove section'))),
        el('label', {}, 'Section title', el('input', { value: s.title || '', oninput: e => { s.title = e.target.value; } })),
        el('label', {}, 'Section instructions (optional)', el('textarea', { rows: 2, oninput: e => { s.description = e.target.value; } }, s.description || '')),
        ...(s.questions || []).map((q, qi) => {
          const hasOptions = (t) => t === 'choice' || t === 'multi';
          const opts = el('label', { hidden: !hasOptions(q.type) }, 'Choices (one per line)',
            el('textarea', { rows: 3, oninput: e => { q.options = e.target.value.split('\n').map(x => x.trim()).filter(Boolean); } }, (q.options || []).join('\n')));
          return el('div', { class: 'b-question' },
            el('label', {}, `Question ${qi + 1}`, el('input', { value: q.label || '', oninput: e => { q.label = e.target.value; } })),
            el('label', {}, 'Hint under the question (optional)', el('input', { value: q.help || '', oninput: e => { q.help = e.target.value; } })),
            el('div', { class: 'b-row' },
              el('label', {}, 'Answer type', el('select', { onchange: e => { q.type = e.target.value; opts.hidden = !hasOptions(q.type); } },
                ...[['short', 'Short answer'], ['long', 'Paragraph'], ['choice', 'Multiple choice (pick one)'], ['multi', 'Checkboxes (pick any)']].map(([v, t]) => el('option', { value: v, selected: q.type === v }, t)))),
              el('label', {}, 'Use answer as', el('select', { onchange: e => { if (e.target.value) q.field = e.target.value; else delete q.field; } },
                el('option', { value: '' }, '—'),
                ...Object.entries(FIELDS).map(([v, t]) => el('option', { value: v, selected: q.field === v }, t)))),
              el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: !!q.required, onchange: e => { q.required = e.target.checked; } }), ' Required'),
              el('span', { class: 'row-actions' },
                el('button', { type: 'button', class: 'btn small secondary', onclick: () => move(s.questions, qi, -1) }, '↑'),
                el('button', { type: 'button', class: 'btn small secondary', onclick: () => move(s.questions, qi, 1) }, '↓'),
                el('button', { type: 'button', class: 'btn small danger-outline', onclick: () => { s.questions.splice(qi, 1); drawBuilder(); } }, 'Remove'))),
            opts);
        }),
        el('button', { type: 'button', class: 'btn small secondary', onclick: () => { (s.questions = s.questions || []).push({ id: uid(), label: '', type: 'short', required: true }); drawBuilder(); } }, '+ Add question'))),
        el('button', { type: 'button', class: 'btn secondary', onclick: () => { draft.sections.push({ title: '', description: '', questions: [] }); drawBuilder(); } }, '+ Add section'));
    }
    drawBuilder();

    const readerBoxes = (readers || []).map(r => el('label', { class: 'check' },
      el('input', { type: 'checkbox', value: r.id, checked: assignedSet.has(r.id) }), ' ', r.username));
    const errBox = el('p', { class: 'form-error', role: 'alert' });

    async function save() {
      errBox.textContent = '';
      if (!draft.title.trim()) { errBox.textContent = 'Give the listing a title.'; return; }
      for (const s of draft.sections) for (const q of s.questions || []) {
        if (!String(q.label || '').trim()) { errBox.textContent = 'Every question needs text (or remove the empty one).'; return; }
        const withOptions = q.type === 'choice' || q.type === 'multi';
        if (withOptions && !(q.options || []).length) { errBox.textContent = `Add choices for "${q.label}".`; return; }
        if (!withOptions) delete q.options;
        if (!String(q.help || '').trim()) delete q.help;
      }
      const row = { title: draft.title.trim(), summary: draft.summary || '', description: draft.description || '', closes_on: draft.closes_on || null,
        header_image_path: draft.header_image_path || null,
        after_submit: draft.after_submit || '', sections: draft.sections };
      const res = listing
        ? await db.from('listings').update(row).eq('id', listing.id).select('id').single()
        : await db.from('listings').insert(row).select('id').single();
      if (res.error) { errBox.textContent = PH.errorText(res.error); return; }
      const listingId = res.data.id;
      const want = new Set(readerBoxes.map(b => b.querySelector('input')).filter(i => i.checked).map(i => i.value));
      const toAdd = [...want].filter(id => !assignedSet.has(id)).map(user_id => ({ listing_id: listingId, user_id }));
      const toRemove = [...assignedSet].filter(id => !want.has(id));
      if (toAdd.length) { const { error } = await db.from('listing_readers').insert(toAdd); if (error) { errBox.textContent = PH.errorText(error); return; } }
      if (toRemove.length) { const { error } = await db.from('listing_readers').delete().eq('listing_id', listingId).in('user_id', toRemove); if (error) { errBox.textContent = PH.errorText(error); return; } }
      viewListings(target);
    }

    target.replaceChildren(body(
      el('button', { class: 'link back', onclick: () => viewListings(target) }, '← Back to listings'),
      el('h1', { class: 'page-title' }, listing ? `Edit: ${listing.title}` : 'New job listing'),
      el('div', { class: 'stack' },
        input('Job title', 'title', { maxlength: 120, required: true }),
        input('Short summary (shown in the job list)', 'summary', { maxlength: 300 }),
        headerPicker(),
        input('Full description, process and requirements', 'description', { rows: 10 }),
        el('label', {}, 'Applications close on (optional, 11:59 PM Mountain Time)',
          el('input', { type: 'date', value: draft.closes_on || '', class: 'date-input', oninput: e => { draft.closes_on = e.target.value || null; } })),
        input('Message shown after someone applies (optional)', 'after_submit', { rows: 2 })),
      el('h2', { class: 'sub-title' }, 'Application form'),
      builder,
      el('h2', { class: 'sub-title' }, 'Staff who can review this job'),
      readerBoxes.length ? el('div', { class: 'checks' }, ...readerBoxes)
        : el('p', { class: 'small' }, 'No Staff-rank accounts yet. Create them under Staff accounts.'),
      el('div', { class: 'form-actions' }, el('button', { class: 'btn', onclick: save }, listing ? 'Save changes' : 'Create listing'), errBox)));
  }

  // ---------------------------------------------------------------- accounts
  async function viewAccounts(target) {
    const { data: staff, error } = await db.from('staff').select('id, username, role, created_at, avatar_path, must_change_password').order('role').order('username');
    if (error) { target.replaceChildren(body(msg(PH.errorText(error)))); return; }
    await signAvatars(staff.map(s => s.avatar_path));
    const [{ data: allListings }, { data: links }] = await Promise.all([
      db.from('listings').select('id, title, status, closes_on').order('created_at', { ascending: false }),
      db.from('listing_readers').select('listing_id, user_id')
    ]);
    const access = new Set((links || []).map(r => `${r.listing_id}:${r.user_id}`));
    function accessBoxes(s) {
      if (s.role !== 'reader' || !isAdmin()) return null;
      const note = el('span', { class: 'small access-note', role: 'status' });
      return el('div', { class: 'access' },
        el('span', { class: 'access-title' }, 'Can review applications for:'),
        (allListings || []).length ? el('div', { class: 'checks' }, ...(allListings || []).map(l => el('label', { class: 'check' },
          el('input', { type: 'checkbox', checked: access.has(`${l.id}:${s.id}`), onchange: async (e) => {
            const box = e.target; box.disabled = true; note.textContent = 'Saving…';
            const { error: err } = box.checked
              ? await db.from('listing_readers').insert({ listing_id: l.id, user_id: s.id })
              : await db.from('listing_readers').delete().eq('listing_id', l.id).eq('user_id', s.id);
            box.disabled = false;
            if (err) { box.checked = !box.checked; note.textContent = PH.errorText(err); }
            else { note.textContent = 'Saved'; setTimeout(() => { note.textContent = ''; }, 1500); }
          } }), ' ', l.title + (isListingClosed(l) ? ' (closed)' : '')))) : el('span', { class: 'small' }, 'No job listings yet.'),
        note);
    }
    const canManage = (s) => s.id !== me.id && ((s.role === 'admin' && isManager()) || (s.role === 'reader' && isAdmin()));

    const roleSel = el('select', { name: 'role' },
      el('option', { value: 'reader' }, 'Staff'),
      isManager() ? el('option', { value: 'admin' }, 'Admin') : null);
    const errBox = el('p', { class: 'form-error', role: 'alert' });
    const form = el('form', { class: 'create-account' },
      el('label', {}, 'Username', el('input', { name: 'username', required: true, pattern: '[A-Za-z0-9_]{3,20}', title: '3-20 letters, numbers or underscores' })),
      el('label', {}, 'Temporary password', el('input', { name: 'password', type: 'text', minlength: 8, required: true, autocomplete: 'off' })),
      el('label', {}, 'Rank', roleSel),
      el('button', { class: 'btn', type: 'submit' }, 'Create account'), errBox);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const { error: err } = await db.rpc('create_staff_account', { p_username: fd.get('username'), p_password: fd.get('password'), p_role: fd.get('role') });
      if (err) { errBox.textContent = PH.errorText(err); return; }
      viewAccounts(target);
    });

    const rows = staff.map(s => el('div', { class: 'listing-row' },
      el('div', { class: 'person' }, avatar(s, 40), el('div', {}, el('div', { class: 'app-title' }, s.username + (s.id === me.id ? ' (you)' : '')),
        el('div', { class: 'job-meta' }, `Created ${new Date(s.created_at).toLocaleDateString()}` + (s.must_change_password ? ' · still using temporary password' : '')))),
      el('span', { class: 'badge role' }, ROLE_NAMES[s.role]),
      accessBoxes(s),
      el('div', { class: 'row-actions' }, canManage(s) ? [
        el('button', { class: 'btn small secondary', onclick: async () => {
          const pw = prompt(`New temporary password for ${s.username} (at least 8 characters). They will have to change it the next time they sign in:`);
          if (!pw) return;
          const { error: e } = await db.rpc('reset_staff_password', { p_user_id: s.id, p_password: pw });
          if (e) alert(PH.errorText(e)); else { alert(`Done. Give ${s.username} the temporary password "${pw}".`); viewAccounts(target); }
        } }, 'Reset password'),
        el('button', { class: 'btn small danger', onclick: async () => {
          if (!confirm(`Remove ${s.username}'s account?`)) return;
          const { error: e } = await db.rpc('delete_staff_account', { p_user_id: s.id });
          if (e) alert(PH.errorText(e)); else viewAccounts(target);
        } }, 'Remove')] : null)));

    target.replaceChildren(body(
      el('h1', { class: 'page-title' }, 'Staff accounts'),
      el('p', { class: 'small' }, isManager()
        ? 'You can create admins and Staff-rank accounts. Give each person their username and temporary password. They must choose their own password the first time they sign in. Passwords are stored encrypted, so nobody can view them; if someone forgets theirs, use Reset password to give them a new temporary one.'
        : 'You can create Staff-rank accounts. Choose which jobs they can review from each job listing\'s Edit page.'),
      form,
      el('div', { class: 'listing-list' }, ...rows)));
  }

  // ---------------------------------------------------------------- accepted
  const FIELDS = { roblox_username: 'Roblox username', discord_username: 'Discord username', discord_id: 'Discord ID' };
  const FIELD_GUESS = {
    roblox_username: /roblox username/i,
    discord_username: /discord username/i,
    discord_id: /discord (user )?id/i
  };
  function pick(answers, key) {
    const list = answers || [];
    const tagged = list.find(a => a.field === key);
    if (tagged) return tagged.answer || '';
    const guessed = list.find(a => !a.field && FIELD_GUESS[key].test(a.question || ''));
    return guessed ? guessed.answer || '' : '';
  }
  function copyButton(text) {
    const b = el('button', { class: 'btn small secondary copy', title: 'Copy', onclick: async () => {
      try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1200); } catch { /* ignore */ }
    } }, 'Copy');
    return text ? b : null;
  }

  async function viewAccepted(target) {
    const [{ data: listings }, { data: apps, error }] = await Promise.all([
      db.from('listings').select('id, title').order('created_at', { ascending: false }),
      db.from('applications').select('id, listing_id, answers, tracking_code, reviewed_at, created_at').eq('status', 'accepted').order('reviewed_at', { ascending: false })
    ]);
    if (error) { target.replaceChildren(body(msg(PH.errorText(error)))); return; }
    const titles = Object.fromEntries((listings || []).map(l => [l.id, l.title]));
    const rowsAll = apps.map(a => ({
      job: titles[a.listing_id] || 'Job', listing_id: a.listing_id,
      roblox: pick(a.answers, 'roblox_username'), discordName: pick(a.answers, 'discord_username'), discordId: pick(a.answers, 'discord_id'),
      accepted: a.reviewed_at || a.created_at, code: a.tracking_code
    }));
    const listingSel = el('select', {}, el('option', { value: '' }, 'All jobs'),
      ...(listings || []).map(l => el('option', { value: l.id }, l.title)));
    const tableWrap = el('div', { class: 'table-wrap' });
    let shown = rowsAll;

    function draw() {
      shown = listingSel.value ? rowsAll.filter(r => String(r.listing_id) === listingSel.value) : rowsAll;
      if (!shown.length) { tableWrap.replaceChildren(el('p', { class: 'empty' }, 'Nobody has been accepted here yet.')); return; }
      tableWrap.replaceChildren(el('table', { class: 'accepted-table' },
        el('thead', {}, el('tr', {}, ...['Roblox username', 'Discord username', 'Discord ID', 'Job', 'Accepted'].map(h => el('th', {}, h)))),
        el('tbody', {}, ...shown.map(r => el('tr', {},
          el('td', {}, el('span', { class: 'cell' }, r.roblox || '—', copyButton(r.roblox))),
          el('td', {}, el('span', { class: 'cell' }, r.discordName || '—', copyButton(r.discordName))),
          el('td', {}, el('span', { class: 'cell mono' }, r.discordId || '—', copyButton(r.discordId))),
          el('td', {}, r.job),
          el('td', {}, new Date(r.accepted).toLocaleDateString()))))));
    }
    function downloadCsv() {
      const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [['Roblox username', 'Discord username', 'Discord ID', 'Job', 'Accepted', 'Tracking code'].map(esc).join(',')]
        .concat(shown.map(r => [r.roblox, r.discordName, r.discordId, r.job, new Date(r.accepted).toLocaleDateString(), r.code].map(esc).join(',')));
      const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
      const a = el('a', { href: url, download: 'pine-hill-accepted.csv' }); document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    listingSel.addEventListener('change', draw);
    target.replaceChildren(body(
      el('div', { class: 'toolbar' }, el('h1', { class: 'page-title' }, 'Accepted applicants'),
        el('div', { class: 'filters' }, listingSel, el('button', { class: 'btn small secondary', onclick: downloadCsv }, 'Download CSV'))),
      el('p', { class: 'small' }, 'Everyone whose application was accepted, with the details you need to add them in Roblox and Discord.'),
      tableWrap));
    draw();
  }

  // ---------------------------------------------------------------- DM messages
  async function viewDms(target) {
    const { data, error } = await db.from('site_settings').select('key, value, updated_at').in('key', ['dm_accepted', 'dm_denied']);
    if (error) { target.replaceChildren(body(msg(PH.errorText(error)))); return; }
    const current = Object.fromEntries((data || []).map(r => [r.key, r.value]));
    const box = (key, label) => {
      const ta = el('textarea', { rows: 5, maxlength: 1800, name: key }, current[key] || '');
      return el('label', {}, label, ta);
    };
    const errBox = el('p', { class: 'form-error', role: 'alert' });
    const form = el('form', { class: 'stack' },
      box('dm_accepted', 'Message when someone is accepted'),
      box('dm_denied', 'Message when someone is denied'),
      el('div', { class: 'form-actions' }, el('button', { class: 'btn', type: 'submit' }, 'Save messages'), errBox));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      errBox.className = 'form-error'; errBox.textContent = '';
      const rows = ['dm_accepted', 'dm_denied'].map(key => ({ key, value: String(fd.get(key) || '').trim(), updated_at: new Date().toISOString() }));
      if (rows.some(r => !r.value)) { errBox.textContent = 'Both messages need some text.'; return; }
      const { error: err } = await db.from('site_settings').upsert(rows);
      if (err) { errBox.textContent = PH.errorText(err); return; }
      errBox.className = 'form-ok'; errBox.textContent = 'Saved. New decisions will use these messages.';
    });
    target.replaceChildren(body(
      el('h1', { class: 'page-title' }, 'Discord DM messages'),
      el('p', { class: 'small' }, 'When an application is accepted or denied, the Discord bot DMs the applicant this message (using the Discord ID from their application). ',
        'Write {job} for the job title and {roblox} for their Roblox username. Discord formatting like **bold** works.'),
      form));
  }

  // ---------------------------------------------------------------- blacklist
  async function viewBlacklist(target) {
    const { data: rows, error } = await db.rpc('list_blacklist');
    if (error) { target.replaceChildren(body(msg(PH.errorText(error)))); return; }

    let form = null;
    if (isAdmin()) {
      const errBox = el('p', { class: 'form-error', role: 'alert' });
      form = el('form', { class: 'blacklist-form' },
        el('strong', {}, 'Add someone to the blacklist'),
        el('span', { class: 'small' }, 'Every box is optional, but fill in as many as you can. If an applicant matches any one of them, their application is denied automatically and they are told they can no longer apply.'),
        el('div', { class: 'bl-grid' },
          el('label', {}, 'Roblox username', el('input', { name: 'roblox', maxlength: 60, autocomplete: 'off' })),
          el('label', {}, 'Discord ID', el('input', { name: 'discord', maxlength: 40, inputmode: 'numeric', autocomplete: 'off', placeholder: '18-19 digit number' })),
          el('label', {}, 'IP address', el('input', { name: 'ip', maxlength: 64, autocomplete: 'off' })),
          el('label', {}, 'Reason (optional)', el('input', { name: 'note', maxlength: 300, autocomplete: 'off' }))),
        el('div', { class: 'form-actions' }, el('button', { class: 'btn', type: 'submit' }, 'Add to blacklist'), errBox));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        errBox.textContent = '';
        const { error: err } = await db.rpc('add_to_blacklist', { p_ip: fd.get('ip'), p_roblox: fd.get('roblox'), p_discord_id: fd.get('discord'), p_note: fd.get('note') });
        if (err) { errBox.textContent = PH.errorText(err); return; }
        viewBlacklist(target);
      });
    }

    const table = rows.length ? el('div', { class: 'table-wrap' }, el('table', { class: 'accepted-table' },
      el('thead', {}, el('tr', {}, ...['Roblox username', 'Discord ID', 'IP address', 'Reason', 'Added', isAdmin() ? '' : null].filter(h => h !== null).map(h => el('th', {}, h)))),
      el('tbody', {}, ...rows.map(r => el('tr', {},
        el('td', {}, r.roblox_username || '—'),
        el('td', {}, el('span', { class: 'mono' }, r.discord_id || '—')),
        el('td', {}, isAdmin() ? el('span', { class: 'mono' }, r.ip || '—') : (r.has_ip ? el('span', { class: 'small' }, 'on file') : '—')),
        el('td', {}, r.note || '—'),
        el('td', {}, new Date(r.created_at).toLocaleDateString() + (r.added_by ? ` by ${r.added_by}` : '')),
        isAdmin() ? el('td', {}, el('button', { class: 'btn small danger-outline', onclick: async () => {
          const who = r.roblox_username || r.discord_id || r.ip;
          if (!confirm(`Remove ${who} from the blacklist? They will be able to apply again.`)) return;
          const { error: err } = await db.rpc('remove_from_blacklist', { p_id: r.id });
          if (err) alert(PH.errorText(err)); else viewBlacklist(target);
        } }, 'Remove')) : null)))))
      : el('p', { class: 'empty' }, 'Nobody is blacklisted.');

    target.replaceChildren(body(
      el('h1', { class: 'page-title' }, 'Blacklist'),
      el('p', { class: 'small' }, isAdmin()
        ? 'People on this list can still fill out the form, but their application is denied automatically and they are told they can no longer apply.'
        : 'People on this list are blocked from applying. Only admins and the site manager can change it.'),
      form, table));
  }

  // ---------------------------------------------------------------- team
  async function viewTeam(target) {
    const { data: staff, error } = await db.from('staff').select('id, username, role, avatar_path').order('username');
    if (error) { target.replaceChildren(body(msg(PH.errorText(error)))); return; }
    await signAvatars(staff.map(s => s.avatar_path));
    const order = { site_manager: 0, admin: 1, reader: 2 };
    staff.sort((a, b) => order[a.role] - order[b.role] || a.username.localeCompare(b.username));
    target.replaceChildren(body(
      el('h1', { class: 'page-title' }, 'Team'),
      el('div', { class: 'team-grid' }, ...staff.map(s => el('div', { class: 'team-card' },
        avatar(s, 88), el('div', { class: 'app-title' }, s.username), el('span', { class: 'badge role' }, ROLE_NAMES[s.role]))))));
  }

  // ---------------------------------------------------------------- my account
  function resizeWide(file, maxWidth = 1600) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.naturalWidth);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale); canvas.height = Math.round(img.naturalHeight * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(img.src);
        canvas.toBlob(b => b ? resolve(b) : reject(new Error('Could not read that image.')), 'image/jpeg', 0.88);
      };
      img.onerror = () => reject(new Error('That file is not an image we can read.'));
      img.src = URL.createObjectURL(file);
    });
  }

  function resizeToSquare(file, size = 256) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
        canvas.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
        URL.revokeObjectURL(img.src);
        canvas.toBlob(b => b ? resolve(b) : reject(new Error('Could not read that image.')), 'image/jpeg', 0.9);
      };
      img.onerror = () => reject(new Error('That file is not an image we can read.'));
      img.src = URL.createObjectURL(file);
    });
  }

  function viewMe(target) {
    const picMsg = el('p', { class: 'form-error', role: 'alert' });
    const fileInput = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true });
    const preview = el('div', { class: 'me-avatar' }, avatar(me, 112));
    async function setAvatar(path) {
      const old = me.avatar_path;
      const { error } = await db.rpc('set_my_avatar', { p_path: path });
      if (error) throw error;
      if (old && old !== path) await db.storage.from('avatars').remove([old]);
      me.avatar_path = path;
    }
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0]; fileInput.value = '';
      if (!file) return;
      picMsg.className = 'form-error'; picMsg.textContent = 'Uploading…';
      try {
        const blob = await resizeToSquare(file);
        const path = `${me.id}/${Date.now()}.jpg`;
        const { error } = await db.storage.from('avatars').upload(path, blob, { contentType: 'image/jpeg' });
        if (error) throw error;
        await setAvatar(path);
        await signAvatars([path]);
        picMsg.className = 'form-ok'; picMsg.textContent = 'Profile picture updated.';
        render();
      } catch (e) { picMsg.textContent = PH.errorText(e); }
    });

    target.replaceChildren(
      body(
        el('h1', { class: 'page-title' }, 'My account'),
        el('p', {}, `Signed in as ${me.username} (${ROLE_NAMES[me.role]}).`),
        el('div', { class: 'me-pic' }, preview,
          el('div', { class: 'stack' },
            el('strong', {}, 'Profile picture'),
            el('span', { class: 'small' }, 'Only signed-in staff can see it. Square pictures work best.'),
            el('div', { class: 'row-actions' },
              el('button', { class: 'btn small', onclick: () => fileInput.click() }, me.avatar_path ? 'Change picture' : 'Upload picture'),
              me.avatar_path ? el('button', { class: 'btn small danger-outline', onclick: async () => {
                try { await setAvatar(null); render(); } catch (e) { picMsg.textContent = PH.errorText(e); }
              } }, 'Remove') : null),
            fileInput, picMsg))),
      body(passwordForm({ title: 'Change password', onDone: (box) => { box.className = 'form-ok'; box.textContent = 'Password changed.'; } })));
  }

  start();
})();
