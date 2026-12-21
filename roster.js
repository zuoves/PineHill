// Radio roster and attendance views for the staff dashboard.
window.PHRoster = (() => {
  const CATEGORY_ORDER = ['Leadership', 'Ski Patrol', 'Lift Operations', 'Snowmaking', 'Competitions',
    'Mountain Operations', 'Snowcat & Maintenance', 'Other'];
  const PREFIX = { S: 'Ski Patrol', OPS: 'Lift Operations', SM: 'Snowmaking', COMP: 'Competitions',
    MOUNTAIN: 'Mountain Operations', CAT: 'Snowcat & Maintenance' };

  function category(tag, rank) {
    if (/\b(co-owner|owner|developer)\b/i.test(rank || '')) return 'Leadership';
    return PREFIX[String(tag).split('-')[0]] || 'Other';
  }
  function tagSort(a, b) {
    const [pa, na] = [a.split('-')[0], parseInt(a.split('-')[1], 10)];
    const [pb, nb] = [b.split('-')[0], parseInt(b.split('-')[1], 10)];
    if (pa !== pb) return pa.localeCompare(pb);
    return (isNaN(na) ? 1e9 : na) - (isNaN(nb) ? 1e9 : nb) || a.localeCompare(b);
  }
  const normTag = (t) => String(t || '').trim().toUpperCase().replace(/\s*-\s*|\s+/g, '-');
  const fmtDate = (d) => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
  const todayISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(new Date());

  async function loadAll(db) {
    const [people, tags, ops, att] = await Promise.all([
      db.from('roster_people').select('id, name, discord_id, roblox_username, roblox_user_id, nickname_tag, sync_status, sync_error, synced_at').order('name'),
      db.from('roster_tags').select('id, person_id, tag, rank'),
      db.from('operations').select('id, op_date, host_id, notes, created_at').order('op_date', { ascending: false }).order('id', { ascending: false }),
      db.from('attendance').select('operation_id, person_id')
    ]);
    const err = people.error || tags.error || ops.error || att.error;
    if (err) throw err;
    const byId = new Map(people.data.map(p => [p.id, { ...p, tags: [], attended: 0, last: null }]));
    for (const t of tags.data) { const p = byId.get(t.person_id); if (p) p.tags.push(t); }
    for (const p of byId.values()) {
      p.tags.sort((a, b) => tagSort(a.tag, b.tag));
      if (p.nickname_tag) p.tags.sort((a, b) => (b.tag === p.nickname_tag) - (a.tag === p.nickname_tag));
    }
    const opDate = new Map(ops.data.map(o => [o.id, o.op_date]));
    const attendees = new Map();
    for (const a of att.data) {
      const p = byId.get(a.person_id); const d = opDate.get(a.operation_id);
      if (!attendees.has(a.operation_id)) attendees.set(a.operation_id, new Set());
      attendees.get(a.operation_id).add(a.person_id);
      if (p && d) { p.attended++; if (!p.last || d > p.last) p.last = d; }
    }
    return { people: byId, ops: ops.data, attendees };
  }

  // Group roster rows (one per tag) by category.
  function groupRows(people) {
    const groups = new Map(CATEGORY_ORDER.map(c => [c, []]));
    const untagged = [];
    for (const p of people.values()) {
      if (!p.tags.length) { untagged.push({ person: p, tag: null }); continue; }
      for (const t of p.tags) groups.get(category(t.tag, t.rank)).push({ person: p, tag: t });
    }
    for (const rows of groups.values()) rows.sort((a, b) => tagSort(a.tag.tag, b.tag.tag));
    if (untagged.length) groups.set('No radio tag', untagged.sort((a, b) => a.person.name.localeCompare(b.person.name)));
    return groups;
  }

  function searchBox(el, placeholder, onInput) {
    const input = el('input', { type: 'search', class: 'search', placeholder, 'aria-label': placeholder });
    input.addEventListener('input', () => onInput(input.value.trim().toLowerCase()));
    return input;
  }

  async function functionError(error) {
    let status = error && error.context && error.context.status;
    let text = '';
    try {
      const b = await error.context.clone().json();
      text = (b && (b.error || b.message || b.msg)) || '';
    } catch {
      try { text = (await error.context.text()).slice(0, 200); } catch { /* ignore */ }
    }
    if (status === 404) return 'The "discord-nickname" function was not found in Supabase. Check it is deployed with exactly that name.';
    if (status === 401 && !/sign in/i.test(text)) return `Supabase refused the call (401${text ? ': ' + text : ''}). Turn OFF "Verify JWT" on the discord-nickname function.`;
    if (!status) return `Could not reach the discord-nickname function (${(error && error.message) || 'network error'}). Check it is deployed.`;
    return text || `The discord-nickname function failed (error ${status}).`;
  }

  // ------------------------------------------------------------------ roster
  async function viewRoster(target, ctx) {
    const { db, el, body, msg, isAdmin } = ctx;
    let data;
    try { data = await loadAll(db); } catch (e) { target.replaceChildren(body(msg(PH.errorText(e)))); return; }
    const admin = isAdmin();
    let query = '';
    const listWrap = el('div', {});
    const editorWrap = el('div', {});
    const syncNote = el('span', { class: 'small', role: 'status' });

    function statusCell(p) {
      if (!p.discord_id) return el('span', { class: 'sync none', title: 'No Discord ID' }, '—');
      if (p.sync_status === 'ok') return el('span', { class: 'sync ok', title: `Nickname set ${p.synced_at ? new Date(p.synced_at).toLocaleString() : ''}` }, '✓');
      if (p.sync_status === 'error') return el('span', { class: 'sync err', title: p.sync_error || 'Error' }, '!');
      return el('span', { class: 'sync none', title: 'Not sent to Discord yet' }, '•');
    }

    function draw() {
      const groups = groupRows(data.people);
      const sections = [];
      let total = 0;
      for (const [cat, rows] of groups) {
        const shown = rows.filter(({ person: p, tag: t }) => !query ||
          [p.name, p.discord_id, p.roblox_username, t && t.tag, t && t.rank].some(v => v && String(v).toLowerCase().includes(query)));
        if (!shown.length) continue;
        total += shown.length;
        sections.push(el('section', { class: 'roster-cat' },
          el('h2', { class: 'cat-title' }, cat, el('span', { class: 'cat-count' }, String(shown.length))),
          el('div', { class: 'table-wrap' }, el('table', { class: 'accepted-table roster-table' },
            el('thead', {}, el('tr', {}, ...['Radio tag', 'Name', 'Rank', 'Discord ID', 'Roblox', 'Ops', 'Last op', 'Discord', admin ? '' : null]
              .filter(h => h !== null).map(h => el('th', {}, h)))),
            el('tbody', {}, ...shown.map(({ person: p, tag: t }) => el('tr', {},
              el('td', {}, t ? el('span', { class: 'radio-tag' }, t.tag) : '—'),
              el('td', {}, p.name, t && p.tags.length > 1 && p.nickname_tag !== t.tag ? el('span', { class: 'small' }, ` (also ${p.nickname_tag || ''})`) : null),
              el('td', {}, t ? t.rank || '—' : '—'),
              el('td', {}, el('span', { class: 'mono' }, p.discord_id || '—')),
              el('td', {}, p.roblox_username || (p.roblox_user_id ? `#${p.roblox_user_id}` : '—')),
              el('td', {}, String(p.attended)),
              el('td', {}, fmtDate(p.last)),
              el('td', {}, statusCell(p)),
              admin ? el('td', {}, el('button', { class: 'btn small secondary', onclick: () => openEditor(p) }, 'Edit')) : null)))))));
      }
      listWrap.replaceChildren(...(sections.length ? sections : [el('p', { class: 'empty' }, query ? 'Nobody matches your search.' : 'The roster is empty.')]));
      countLabel.textContent = query ? `${total} matching` : `${data.people.size} people`;
    }

    async function syncPerson(personId) {
      const { data: res, error } = await db.functions.invoke('discord-nickname', { body: { action: 'sync', person_id: personId } });
      if (!error) return { ok: true, nick: res && res.nick };
      return { ok: false, error: await functionError(error) };
    }

    function openEditor(person) {
      const isNew = !person;
      const draft = {
        name: person ? person.name : '', discord_id: person ? person.discord_id || '' : '',
        roblox_username: person ? person.roblox_username || '' : '',
        tags: person ? person.tags.map(t => ({ tag: t.tag, rank: t.rank })) : [{ tag: '', rank: '' }],
        nickname_tag: person ? person.nickname_tag : null
      };
      const errBox = el('p', { class: 'form-error', role: 'alert' });
      const tagsWrap = el('div', { class: 'tag-rows' });
      const preview = el('div', { class: 'nick-preview' });

      function updatePreview() {
        const nickTag = normTag(draft.nickname_tag) || normTag((draft.tags[0] || {}).tag);
        const nick = nickTag ? `[${nickTag}] ${draft.name.trim()}` : draft.name.trim();
        preview.replaceChildren(el('span', {}, 'Discord nickname: ', el('strong', {}, nick.slice(0, 32) || '—'),
          nick.length > 32 ? el('span', { class: 'form-error' }, ' (cut to 32 characters, Discord\'s limit)') : null));
      }
      function drawTags() {
        tagsWrap.replaceChildren(...draft.tags.map((t, i) => el('div', { class: 'tag-row' },
          el('label', {}, 'Radio tag', el('input', { value: t.tag, placeholder: 'e.g. OPS-12', maxlength: 16,
            oninput: e => { t.tag = e.target.value; updatePreview(); } })),
          el('label', { class: 'grow' }, 'Rank / division', el('input', { value: t.rank, placeholder: 'e.g. Lift Operator', maxlength: 80,
            oninput: e => { t.rank = e.target.value; } })),
          draft.tags.length > 1 ? el('label', { class: 'check' }, el('input', { type: 'radio', name: 'nicktag',
            checked: normTag(draft.nickname_tag || draft.tags[0].tag) === normTag(t.tag),
            onchange: () => { draft.nickname_tag = t.tag; updatePreview(); } }), ' Use in nickname') : null,
          el('button', { type: 'button', class: 'btn small danger-outline', onclick: () => { draft.tags.splice(i, 1); drawTags(); } }, 'Remove'))),
          el('button', { type: 'button', class: 'btn small secondary', onclick: () => { draft.tags.push({ tag: '', rank: '' }); drawTags(); } }, '+ Add another tag'));
        updatePreview();
      }
      drawTags();

      async function save() {
        errBox.className = 'form-error'; errBox.textContent = '';
        const tags = draft.tags.map(t => ({ tag: normTag(t.tag), rank: t.rank.trim() })).filter(t => t.tag);
        const { data: id, error } = await db.rpc('save_roster_person', {
          p_id: person ? person.id : null, p_name: draft.name, p_discord_id: draft.discord_id.trim(),
          p_tags: tags, p_nickname_tag: normTag(draft.nickname_tag) });
        if (error) { errBox.textContent = PH.errorText(error); return; }
        if (!person || (person.roblox_username || '') !== draft.roblox_username.trim()) {
          const { error: rErr } = await db.rpc('set_roster_roblox', { p_id: id, p_username: draft.roblox_username.trim(), p_user_id: null });
          if (rErr) { errBox.textContent = `Saved, but the Roblox username was not: ${PH.errorText(rErr)}`; person = { ...(person || {}), id }; return; }
        }
        if (draft.discord_id.trim()) {
          errBox.className = 'form-ok'; errBox.textContent = 'Saved. Updating Discord nickname…';
          const r = await syncPerson(id);
          if (!r.ok) { alert(`Saved on the roster, but the Discord nickname was not changed:\n\n${r.error}`); }
        }
        viewRoster(target, ctx);
      }
      async function remove() {
        if (!confirm(`Remove ${person.name} from the roster? Their Discord nickname will be set back to what it was before, and their attendance history will be deleted.`)) return;
        let { error } = await db.functions.invoke('discord-nickname', { body: { action: 'remove', person_id: person.id } });
        if (error) {
          const text = await functionError(error);
          if (!confirm(`${text}\n\nRemove ${person.name} from the roster anyway? Their Discord nickname will stay as it is.`)) return;
          ({ error } = await db.rpc('delete_roster_person', { p_id: person.id }));
          if (error) { errBox.textContent = PH.errorText(error); return; }
        }
        viewRoster(target, ctx);
      }

      editorWrap.replaceChildren(el('div', { class: 'roster-editor' },
        el('h2', { class: 'sub-title first' }, isNew ? 'Add a person' : `Edit ${person.name}`),
        el('div', { class: 'b-row' },
          el('label', { class: 'grow' }, 'Name (used in their Discord nickname)', el('input', { value: draft.name, maxlength: 40,
            oninput: e => { draft.name = e.target.value; updatePreview(); } })),
          el('label', { class: 'grow' }, 'Discord ID', el('input', { value: draft.discord_id, maxlength: 21, inputmode: 'numeric',
            placeholder: 'Right click them in Discord → Copy User ID', oninput: e => { draft.discord_id = e.target.value; } })),
          el('label', { class: 'grow' }, 'Roblox username', el('input', { value: draft.roblox_username, maxlength: 20,
            placeholder: 'e.g. BoldnBrash', oninput: e => { draft.roblox_username = e.target.value; } }))),
        tagsWrap, preview,
        el('div', { class: 'form-actions' },
          el('button', { class: 'btn', onclick: save }, isNew ? 'Add to roster' : 'Save'),
          el('button', { class: 'btn secondary', onclick: () => editorWrap.replaceChildren() }, 'Cancel'),
          !isNew ? el('button', { class: 'btn danger-outline', onclick: remove }, 'Remove from roster') : null,
          errBox)));
      editorWrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    async function syncAll() {
      const list = [...data.people.values()].filter(p => p.discord_id);
      if (!confirm(`Set the Discord nickname of all ${list.length} people with a Discord ID? This takes about ${Math.ceil(list.length * 0.7 / 60)} minute(s). Keep this page open.`)) return;
      let done = 0; const failed = [];
      for (const p of list) {
        syncNote.textContent = `Updating ${++done} of ${list.length}: ${p.name}…`;
        const r = await syncPerson(p.id);
        if (!r.ok) failed.push(`${p.name}: ${r.error}`);
        // Stop early if the bot itself isn't working (same setup error for the first 3).
        if (done === 3 && failed.length === 3 && new Set(failed.map(f => f.split(': ').slice(1).join(': '))).size === 1) {
          syncNote.textContent = '';
          alert(`Stopped: the first 3 all failed with the same problem, so it's a setup issue:\n\n${failed[0].split(': ').slice(1).join(': ')}`);
          viewRoster(target, ctx);
          return;
        }
        await new Promise(res => setTimeout(res, 600));
      }
      alert(failed.length ? `Done. ${list.length - failed.length} updated, ${failed.length} failed:\n\n${failed.slice(0, 25).join('\n')}${failed.length > 25 ? '\n…' : ''}` : `Done. All ${list.length} nicknames updated.`);
      viewRoster(target, ctx);
    }

    const countLabel = el('span', { class: 'small' });
    target.replaceChildren(body(
      el('div', { class: 'toolbar' }, el('h1', { class: 'page-title' }, 'Radio roster'),
        admin ? el('div', { class: 'filters' },
          el('button', { class: 'btn small secondary', onclick: syncAll }, 'Update all Discord nicknames'),
          el('button', { class: 'btn small', onclick: () => openEditor(null) }, 'Add person')) : null),
      editorWrap,
      el('div', { class: 'search-row' }, searchBox(el, 'Search name, radio tag, rank or Discord ID', (q) => { query = q; draw(); }), countLabel),
      syncNote,
      listWrap));
    draw();
  }

  // ------------------------------------------------------------------ attendance
  async function viewAttendance(target, ctx) {
    const { db, el, body, msg, isAdmin } = ctx;
    let data;
    try { data = await loadAll(db); } catch (e) { target.replaceChildren(body(msg(PH.errorText(e)))); return; }
    const editorWrap = el('div', {});
    const personLabel = (p) => p ? `${p.nickname_tag || (p.tags[0] && p.tags[0].tag) ? `[${p.nickname_tag || p.tags[0].tag}] ` : ''}${p.name}` : 'Unknown';

    function openEditor(op) {
      const chosen = new Set(op ? [...(data.attendees.get(op.id) || [])] : []);
      const dateInput = el('input', { type: 'date', value: op ? op.op_date : todayISO(), required: true, class: 'date-input' });
      const people = [...data.people.values()].sort((a, b) => a.name.localeCompare(b.name));
      const hostSel = el('select', {}, el('option', { value: '' }, 'Choose the host'),
        ...people.map(p => el('option', { value: p.id, selected: op && op.host_id === p.id }, personLabel(p))));
      const notes = el('input', { value: op ? op.notes : '', maxlength: 300, placeholder: 'Optional' });
      const countEl = el('span', { class: 'small' });
      const errBox = el('p', { class: 'form-error', role: 'alert' });
      const listWrap = el('div', { class: 'attend-list' });
      let query = '';
      const refreshCount = () => { countEl.textContent = `${chosen.size} selected`; };

      // One checkbox per person, under the category of their nickname tag.
      function drawList() {
        const groups = new Map(CATEGORY_ORDER.map(c => [c, []]));
        groups.set('No radio tag', []);
        for (const p of people) {
          const t = p.tags.find(x => x.tag === p.nickname_tag) || p.tags[0];
          groups.get(t ? category(t.tag, t.rank) : 'No radio tag').push({ p, t });
        }
        const sections = [];
        for (const [cat, rows] of groups) {
          rows.sort((a, b) => a.t && b.t ? tagSort(a.t.tag, b.t.tag) : a.p.name.localeCompare(b.p.name));
          const shown = rows.filter(({ p }) => !query || [p.name, p.discord_id, ...p.tags.map(t => t.tag), ...p.tags.map(t => t.rank)]
            .some(v => v && String(v).toLowerCase().includes(query)));
          if (!shown.length) continue;
          sections.push(el('fieldset', { class: 'attend-cat' }, el('legend', {}, cat),
            el('div', { class: 'attend-grid' }, ...shown.map(({ p, t }) => el('label', { class: 'attend-item' + (chosen.has(p.id) ? ' on' : '') },
              el('input', { type: 'checkbox', checked: chosen.has(p.id), onchange: e => {
                if (e.target.checked) chosen.add(p.id); else chosen.delete(p.id);
                e.target.closest('.attend-item').classList.toggle('on', e.target.checked); refreshCount();
              } }),
              el('span', { class: 'radio-tag' }, t ? t.tag : '—'), ' ', p.name)))));
        }
        listWrap.replaceChildren(...(sections.length ? sections : [el('p', { class: 'empty' }, 'Nobody matches your search.')]));
      }

      async function save() {
        errBox.textContent = '';
        if (!dateInput.value) { errBox.textContent = 'Pick the date of the operation.'; return; }
        const { error } = await db.rpc('save_operation', { p_id: op ? op.id : null, p_date: dateInput.value,
          p_host_id: hostSel.value ? Number(hostSel.value) : null, p_notes: notes.value, p_people: [...chosen] });
        if (error) { errBox.textContent = PH.errorText(error); return; }
        viewAttendance(target, ctx);
      }
      async function del() {
        if (!confirm(`Delete the operation on ${fmtDate(op.op_date)} and its attendance?`)) return;
        const { error } = await db.from('operations').delete().eq('id', op.id);
        if (error) { errBox.textContent = PH.errorText(error); return; }
        viewAttendance(target, ctx);
      }

      editorWrap.replaceChildren(el('div', { class: 'roster-editor' },
        el('h2', { class: 'sub-title first' }, op ? `Edit operation on ${fmtDate(op.op_date)}` : 'Log an operation'),
        el('div', { class: 'b-row' },
          el('label', {}, 'Date', dateInput),
          el('label', { class: 'grow' }, 'Host', hostSel),
          el('label', { class: 'grow' }, 'Notes', notes)),
        el('div', { class: 'search-row' }, searchBox(el, 'Search people', (q) => { query = q; drawList(); }), countEl),
        listWrap,
        el('div', { class: 'form-actions sticky-actions' },
          el('button', { class: 'btn', onclick: save }, op ? 'Save changes' : 'Save attendance'),
          el('button', { class: 'btn secondary', onclick: () => editorWrap.replaceChildren() }, 'Cancel'),
          op && isAdmin() ? el('button', { class: 'btn danger-outline', onclick: del }, 'Delete operation') : null,
          errBox)));
      drawList(); refreshCount();
      editorWrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    // History
    const history = data.ops.length ? el('div', { class: 'table-wrap' }, el('table', { class: 'accepted-table' },
      el('thead', {}, el('tr', {}, ...['Date', 'Host', 'Attended', 'Notes', ''].map(h => el('th', {}, h)))),
      el('tbody', {}, ...data.ops.map(o => el('tr', {},
        el('td', {}, fmtDate(o.op_date)),
        el('td', {}, o.host_id ? personLabel(data.people.get(o.host_id)) : '—'),
        el('td', {}, String((data.attendees.get(o.id) || new Set()).size)),
        el('td', {}, o.notes || '—'),
        el('td', {}, el('button', { class: 'btn small secondary', onclick: () => openEditor(o) }, 'Open')))))))
      : el('p', { class: 'empty' }, 'No operations logged yet.');

    // Stats
    let statQuery = '';
    const statsWrap = el('div', { class: 'table-wrap' });
    function drawStats() {
      const rows = [...data.people.values()]
        .filter(p => !statQuery || [p.name, ...p.tags.map(t => t.tag)].some(v => v && v.toLowerCase().includes(statQuery)))
        .sort((a, b) => b.attended - a.attended || a.name.localeCompare(b.name));
      const totalOps = data.ops.length;
      statsWrap.replaceChildren(el('table', { class: 'accepted-table' },
        el('thead', {}, el('tr', {}, ...['Name', 'Ops attended', 'Attendance', 'Last attended'].map(h => el('th', {}, h)))),
        el('tbody', {}, ...rows.map(p => el('tr', {},
          el('td', {}, personLabel(p)),
          el('td', {}, String(p.attended)),
          el('td', {}, totalOps ? `${Math.round(p.attended / totalOps * 100)}%` : '—'),
          el('td', {}, fmtDate(p.last)))))));
    }

    target.replaceChildren(
      body(
        el('div', { class: 'toolbar' }, el('h1', { class: 'page-title' }, 'Attendance'),
          el('div', { class: 'filters' },
            el('button', { class: 'btn secondary', onclick: () => viewAttendance(target, ctx) }, 'Refresh'),
            el('button', { class: 'btn', onclick: () => openEditor(null) }, 'Log an operation'))),
        editorWrap,
        el('h2', { class: 'sub-title first' }, `Operation history (${data.ops.length})`),
        history),
      body(
        el('h2', { class: 'sub-title first' }, 'Stats'),
        el('div', { class: 'search-row' }, searchBox(el, 'Search people', (q) => { statQuery = q; drawStats(); })),
        statsWrap));
    drawStats();
  }

  return { viewRoster, viewAttendance };
})();
