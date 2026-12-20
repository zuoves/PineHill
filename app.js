const list = document.getElementById('jobs');
const count = document.getElementById('count');
const locationSelect = document.getElementById('location');
let jobs = [];

document.getElementById('year').textContent = new Date().getFullYear();

function postedText(dateStr) {
  const posted = new Date(dateStr + 'T00:00:00');
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((today - posted) / 86400000);
  if (days <= 0) return 'Posted Today';
  if (days === 1) return 'Posted Yesterday';
  if (days < 30) return `Posted ${days} Days Ago`;
  return 'Posted 30+ Days Ago';
}

function render() {
  const loc = locationSelect.value;
  const shown = jobs
    .filter(j => !loc || j.location === loc)
    .sort((a, b) => b.posted.localeCompare(a.posted));

  count.textContent = `${shown.length} ${shown.length === 1 ? 'Job' : 'Jobs'} Found`;
  list.innerHTML = '';

  if (shown.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No open positions right now. Check back soon!';
    list.appendChild(li);
    return;
  }

  for (const job of shown) {
    const li = document.createElement('li');
    li.className = 'job';
    li.innerHTML = `
      <button class="job-title" aria-expanded="false"></button>
      <div class="job-posted">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7v5h4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        <span></span>
      </div>
      <div class="job-meta"></div>
      <div class="job-details" hidden><p></p></div>`;
    li.querySelector('.job-title').textContent = job.title;
    li.querySelector('.job-posted span').textContent = postedText(job.posted);
    li.querySelector('.job-meta').textContent = `${job.location} · ${job.type} · ${job.id}`;
    li.querySelector('.job-details p').textContent = job.description;
    const btn = li.querySelector('.job-title');
    const details = li.querySelector('.job-details');
    btn.addEventListener('click', () => {
      const open = details.hidden;
      details.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
    });
    list.appendChild(li);
  }
}

locationSelect.addEventListener('change', render);

fetch('jobs.json', { cache: 'no-store' })
  .then(r => r.json())
  .then(data => { jobs = data; render(); })
  .catch(() => { count.textContent = 'Could not load jobs. Please try again later.'; });
