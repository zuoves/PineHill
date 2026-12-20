(() => {
  const { el, db } = PH;
  const form = document.getElementById('status-form');
  const input = document.getElementById('code');
  const result = document.getElementById('result');
  const labels = {
    pending: ['Under review', 'Your application has been received and is waiting to be reviewed.'],
    accepted: ['Accepted', 'Congratulations! Your application was accepted. Watch the announcements channel for next steps.'],
    denied: ['Not accepted', 'Unfortunately your application was not accepted this time. You may apply again when applications reopen.']
  };

  async function check(code) {
    if (!PH.configured) { PH.notConfigured(result); return; }
    result.replaceChildren(el('p', {}, 'Checking…'));
    const { data, error } = await db.rpc('check_application', { p_code: code });
    if (error) { result.replaceChildren(el('p', { class: 'form-error' }, 'Could not check right now. Please try again later.')); return; }
    if (!data || data.length === 0) {
      result.replaceChildren(el('p', { class: 'form-error' }, 'No application found with that code. Check it and try again.'));
      return;
    }
    const app = data[0];
    const [title, text] = labels[app.status] || [app.status, ''];
    result.replaceChildren(el('div', { class: `status-card ${app.status}` },
      el('div', { class: 'status-job' }, app.job_title),
      el('div', { class: 'status-badge' }, title),
      el('p', {}, text),
      el('p', { class: 'small' }, `Submitted ${new Date(app.submitted_at).toLocaleDateString()}`)));
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); check(input.value.trim()); });
  const preset = new URLSearchParams(location.search).get('code');
  if (preset) { input.value = preset; check(preset); }
})();
