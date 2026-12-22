(async () => {
  const { el, db } = PH;
  const root = document.getElementById('job');
  if (!PH.configured) { PH.notConfigured(root); return; }

  const id = Number(new URLSearchParams(location.search).get('id'));
  const { data: job, error } = id
    ? await db.from('listings').select('id, title, description, sections, after_submit, status, created_at, closes_on, header_image_path').eq('id', id).maybeSingle()
    : { data: null, error: null };

  if (error || !job || job.status !== 'open' || (PH.closing(job.closes_on) || {}).closed) {
    root.replaceChildren(el('div', { class: 'panel-body' },
      el('h1', { class: 'page-title' }, 'This job is no longer available'),
      el('p', {}, el('a', { href: './' }, 'See all open jobs'))));
    return;
  }

  document.title = `${job.title} | Pine Hill Resorts Careers`;
  const sections = Array.isArray(job.sections) ? job.sections : [];

  function field(q, qi, si) {
    const name = `s${si}q${qi}`;
    const label = el('span', { class: 'q-label' }, q.label, q.required ? el('span', { class: 'req', title: 'Required' }, ' *') : null);
    const help = q.help ? el('span', { class: 'q-help' }, q.help) : null;
    if (q.type === 'multi') {
      return el('fieldset', { class: 'question' },
        el('legend', {}, label), help,
        ...(q.options || []).map(opt => el('label', { class: 'choice' },
          el('input', { type: 'checkbox', name, value: opt }), ' ', opt)));
    }
    if (q.type === 'choice') {
      return el('fieldset', { class: 'question' },
        el('legend', {}, label), help,
        ...(q.options || []).map((opt, oi) => el('label', { class: 'choice' },
          el('input', { type: 'radio', name, value: opt, required: q.required && oi === 0 }), ' ', opt)));
    }
    const input = q.type === 'long'
      ? el('textarea', { name, rows: 5, maxlength: 4000, required: q.required })
      : el('input', { name, type: 'text', maxlength: 300, required: q.required });
    return el('label', { class: 'question' }, label, help, input);
  }

  let captcha = null;
  const form = el('form', { class: 'apply-form', novalidate: false },
    ...sections.map((s, si) => el('section', { class: 'form-section' },
      el('h2', {}, s.title || `Section ${si + 1}`),
      s.description ? el('p', { class: 'section-desc' }, s.description) : null,
      ...(s.questions || []).map((q, qi) => field(q, qi, si)))),
    (captcha = PH.turnstile()) ? captcha.element : null,
    el('div', { class: 'form-actions' },
      el('button', { class: 'btn', type: 'submit' }, 'Submit application'),
      el('span', { class: 'form-error', role: 'alert' })));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = form.querySelector('.form-error');
    const btn = form.querySelector('button[type=submit]');
    errBox.textContent = '';
    const fd = new FormData(form);
    const value = (n) => fd.getAll(n).map(v => String(v).trim()).filter(Boolean).join(', ');
    const answers = [];
    sections.forEach((s, si) => (s.questions || []).forEach((q, qi) => {
      answers.push({ section: s.title || `Section ${si + 1}`, question: q.label, answer: value(`s${si}q${qi}`), ...(q.field ? { field: q.field } : {}) });
    }));
    const missing = sections.flatMap((s, si) => (s.questions || []).filter((q, qi) => q.required && !value(`s${si}q${qi}`)));
    if (missing.length) { errBox.textContent = `Please answer: ${missing[0].label}`; return; }

    if (captcha && !captcha.token()) { errBox.textContent = 'Please complete the verification check above.'; return; }

    btn.disabled = true; btn.textContent = 'Submitting…';
    let code = null, failure = null, blacklisted = false, reason = null;
    const readResult = (r) => {
      if (r && typeof r === 'object') { code = r.code || null; blacklisted = !!r.blacklisted; reason = r.reason || null; } else code = r || null;
    };
    if (captcha) {
      const { data, error } = await db.functions.invoke('submit-application', {
        body: { listing_id: job.id, answers, token: captcha.token() } });
      if (error) {
        let text = 'Could not submit your application. Please try again.';
        try { const b = await error.context.json(); if (b && b.error) text = b.error; } catch { /* keep default */ }
        failure = text;
      } else readResult(data);
      if (!code && !failure) failure = 'Could not submit your application. Please try again.';
    } else {
      const { data, error } = await db.rpc('submit_application', { p_listing_id: job.id, p_answers: answers });
      if (error) failure = PH.errorText(error); else readResult(data);
    }
    if (failure) {
      btn.disabled = false; btn.textContent = 'Submit application';
      errBox.textContent = failure;
      if (captcha) captcha.reset();
      return;
    }
    if (blacklisted) {
      root.replaceChildren(el('div', { class: 'panel-body' },
        el('div', { class: 'blacklist-notice', role: 'alert' },
          el('h1', { class: 'page-title' }, 'Blacklisted from hiring'),
          el('p', {}, 'You are no longer allowed to apply for staff positions at Pine Hill Resorts.'),
          el('p', {}, 'If you believe this is a mistake, please contact ', el('strong', {}, 'zuoves'), ' on Discord.'),
          el('p', { class: 'bl-reason' }, el('strong', {}, 'Reason: '), reason || 'No reason given.')),
        el('p', {}, el('a', { href: './' }, 'Back to all jobs'))));
      window.scrollTo(0, 0);
      return;
    }
    const copyBtn = el('button', { class: 'btn secondary', type: 'button', onclick: async () => {
      try { await navigator.clipboard.writeText(code); copyBtn.textContent = 'Copied!'; } catch { /* ignore */ }
    } }, 'Copy code');
    root.replaceChildren(el('div', { class: 'panel-body' },
      el('h1', { class: 'page-title' }, 'Application submitted!'),
      el('p', {}, `Thanks for applying for ${job.title}. Your tracking code is:`),
      el('div', { class: 'code-box' }, el('code', {}, code), copyBtn),
      el('p', { class: 'warn' }, 'Write this code down or copy it now. It is the only way to check your status, and it will not be shown again.'),
      job.after_submit ? el('p', { class: 'section-desc' }, job.after_submit) : null,
      el('p', {}, el('a', { href: `status.html?code=${encodeURIComponent(code)}` }, 'Check your status'), ' · ', el('a', { href: './' }, 'Back to all jobs'))));
    window.scrollTo(0, 0);
  });

  root.replaceChildren(
    el('div', { class: 'panel-body' },
      el('a', { class: 'back', href: './' }, '← All jobs'),
      el('h1', { class: 'page-title' }, job.title),
      job.header_image_path ? el('img', { class: 'job-header', src: PH.headerUrl(job.header_image_path), alt: '' }) : null,
      el('div', { class: 'job-posted' }, PH.clockIcon(), el('span', {}, PH.postedText(job.created_at))),
    PH.closingLine(job.closes_on),
      el('div', { class: 'job-meta' }, `Pine Hill Resorts · ${PH.jobCode(job.id)}`),
      job.description ? el('div', { class: 'description' }, job.description) : null),
    el('div', { class: 'panel-body apply' }, el('h2', { class: 'apply-title' }, 'Apply'), form));
})();
