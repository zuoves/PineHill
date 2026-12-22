(async () => {
  const { el, db } = PH;
  const list = document.getElementById('jobs');
  const count = document.getElementById('count');
  if (!PH.configured) { count.textContent = '0 Jobs Found'; PH.notConfigured(list); return; }

  let { data, error } = await db.from('listings')
    .select('id, title, summary, created_at, closes_on')
    .eq('status', 'open')
    .order('created_at', { ascending: false });

  if (error) { count.textContent = 'Could not load jobs. Please try again later.'; return; }
  data = data.filter(j => !(PH.closing(j.closes_on) || {}).closed);
  count.textContent = `${data.length} ${data.length === 1 ? 'Job' : 'Jobs'} Found`;
  if (data.length === 0) {
    list.replaceChildren(el('li', { class: 'empty' }, 'No open positions right now. Check back soon!'));
    return;
  }
  list.replaceChildren(...data.map(job => el('li', { class: 'job' },
    el('a', { class: 'job-title', href: `job.html?id=${job.id}` }, job.title),
    el('div', { class: 'job-posted' }, PH.clockIcon(), el('span', {}, PH.postedText(job.created_at))),
    PH.closingLine(job.closes_on),
    el('div', { class: 'job-meta' }, `Pine Hill Resorts · ${PH.jobCode(job.id)}`),
    job.summary ? el('p', { class: 'job-summary' }, job.summary) : null,
  )));
})();
