// All server text is rendered with textContent, never as HTML.
const $ = (selector) => document.querySelector(selector);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
};
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const POSITIONS = { PLANNER: [140, 90], DESIGNER: [400, 90], IMPLEMENTER: [660, 90], GATEKEEPER: [400, 320] };
const LISTS = ['plan', 'design', 'develop', 'test'];

// Lists are rebuilt only when their data changes, so clicks and focus are not lost.
const drawn = {};
function changed(name, value) {
  const next = JSON.stringify(value);
  if (drawn[name] === next) return false;
  drawn[name] = next;
  return true;
}

let apps = [];
let jobs = [];
let editing = null;
let selected = null;
let events = [];
let lastEvent = 0;
let playlist = [];
let playing = false;
let playback = 0;

async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(`/api/${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== 'login') showLogin();
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
  return data;
}

const report = (error) => ($('#notice').textContent = error.message);
const run = (action) => async (event) => {
  event?.preventDefault();
  $('#notice').textContent = '';
  try {
    await action(event);
  } catch (error) {
    report(error);
  }
};

function showLogin() {
  $('#main').hidden = true;
  $('#login').hidden = false;
}

async function refresh() {
  [apps, jobs] = await Promise.all([api('apps'), api('jobs')]);
  $('#login').hidden = true;
  $('#main').hidden = false;
  renderApps();
  renderJobs();
  if (selected) await poll();
}

function renderApps() {
  if (!changed('apps', apps)) return;
  $('#apps').replaceChildren(
    ...apps.map((app) =>
      el('li', {},
        el('strong', { textContent: app.name }),
        el('div', { className: 'hint', textContent: `${app.repo}${app.paused ? ' · paused' : ''}` }),
        el('div', { className: 'row' },
          el('button', { className: 'small', textContent: 'Edit', onclick: () => openForm(app) }),
          el('button', {
            className: 'small',
            textContent: app.paused ? 'Resume' : 'Pause',
            onclick: run(async () => {
              await api(`apps/${app.id}`, { method: 'PUT', body: { paused: !app.paused } });
              await refresh();
            }),
          }),
        ),
      ),
    ),
  );
  const select = $('#command-app');
  const current = select.value;
  select.replaceChildren(...apps.map((app) => el('option', { value: app.id, textContent: app.name })));
  if (current) select.value = current;
}

function renderJobs() {
  // Keep keyboard focus: do not rebuild the list while the owner is inside it.
  if ($('#jobs').contains(document.activeElement) || !changed('jobs', [jobs, selected])) return;
  $('#jobs').replaceChildren(
    ...jobs.map((job) => {
      const active = ['queued', 'running'].includes(job.status);
      return el('li', { className: job.id === selected ? 'selected' : '' },
        el('button', { className: 'open', onclick: run(() => select(job.id)) },
          el('span', { className: `badge ${job.status}`, textContent: job.status }),
          el('span', { textContent: `#${job.id} ${job.app_name}: ${job.command.slice(0, 90)}` }),
        ),
        job.result && el('div', { className: 'hint', textContent: job.result.slice(0, 300) }),
        el('div', { className: 'row' },
          job.pr_url && el('a', { href: job.pr_url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open pull request' }),
          el('button', {
            className: 'small',
            textContent: active ? 'Cancel' : 'Run again',
            onclick: run(async () => {
              let note = '';
              if (!active) {
                note = prompt('Optional note or answer for the agents:', '');
                if (note === null) return;
              }
              await api(`jobs/${job.id}/${active ? 'cancel' : 'requeue'}`, { method: 'POST', body: { note } });
              document.activeElement.blur();
              await refresh();
            }),
          }),
        ),
      );
    }),
  );
}

function openForm(app) {
  editing = app?.id ?? null;
  const form = $('#app-form');
  form.reset();
  $('#app-form-title').textContent = app ? `Edit ${app.name}` : 'New app';
  if (app) {
    for (const field of ['name', 'repo', 'description']) form.elements[field].value = app[field];
    for (const list of LISTS) form.elements[list].value = (app.checklists[list] ?? []).join('\n');
  }
  form.hidden = false;
  form.elements.name.focus();
}

function resetFlow() {
  playback += 1;
  playlist = [];
  playing = false;
  document.querySelectorAll('.agent').forEach((node) => node.setAttribute('class', 'agent'));
  $('#packet').setAttribute('cx', -40);
  $('#packet').setAttribute('cy', -40);
  $('#timeline').replaceChildren();
  $('#checklist').replaceChildren();
}

async function select(id) {
  selected = id;
  events = [];
  lastEvent = 0;
  resetFlow();
  $('#speech').textContent = 'Waiting for the laptop to pick this up.';
  $('#flow-title').textContent = `Command #${id}`;
  $('#replay').hidden = false;
  document.activeElement.blur();
  renderJobs();
  await poll();
}

async function poll() {
  const id = selected;
  const fresh = await api(`events?job=${id}&after=${lastEvent}`);
  if (id !== selected || !fresh.length || fresh[0].id <= lastEvent) return;
  lastEvent = fresh.at(-1).id;
  events.push(...fresh);
  playlist.push(...fresh);
  play();
}

const node = (role) => document.querySelector(`.agent[data-role="${role}"]`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function move(from, to, type) {
  const packet = $('#packet');
  packet.setAttribute('class', type);
  const [x1, y1] = POSITIONS[from];
  const [x2, y2] = POSITIONS[to];
  if (reducedMotion) return Promise.resolve();
  return new Promise((resolve) => {
    const started = performance.now();
    const step = (time) => {
      const progress = Math.min((time - started) / 900, 1);
      const eased = progress < 0.5 ? 2 * progress * progress : 1 - (-2 * progress + 2) ** 2 / 2;
      packet.setAttribute('cx', x1 + (x2 - x1) * eased);
      packet.setAttribute('cy', y1 + (y2 - y1) * eased);
      if (progress < 1 && !document.hidden) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });
}

async function show(event, token) {
  $('#timeline').prepend(
    el('li', {},
      el('time', { textContent: new Date(event.at).toLocaleTimeString() }),
      el('span', { className: `badge ${event.type === 'rejected' ? 'fail' : ''}`, textContent: event.type }),
      el('span', { textContent: event.message }),
    ),
  );
  for (const item of event.data?.checklist ?? []) {
    $('#checklist').prepend(
      el('li', {},
        el('span', { className: `badge ${item.passed ? 'pass' : 'fail'}`, textContent: item.passed ? 'pass' : 'fail' }),
        el('span', { textContent: `${event.stage}: ${item.item}` }),
        el('div', { className: 'hint', textContent: item.evidence }),
      ),
    );
  }
  $('#speech').textContent = [event.from && event.to ? `${event.from} → ${event.to}` : event.from ?? event.to, event.message]
    .filter(Boolean)
    .join(': ');

  document.querySelectorAll('.agent.active').forEach((item) => item.classList.remove('active'));
  if (POSITIONS[event.from] && POSITIONS[event.to] && event.from !== event.to) await move(event.from, event.to, event.type);
  if (token !== playback) return;
  if (event.type === 'approved') node(event.from === 'GATEKEEPER' ? { PLAN: 'PLANNER', DESIGN: 'DESIGNER', IMPLEMENT: 'IMPLEMENTER' }[event.stage] : event.from)?.setAttribute('class', 'agent approved');
  if (event.type === 'rejected') node(event.to)?.setAttribute('class', 'agent rejected');
  else if (!['done', 'blocked', 'failed', 'cancelled'].includes(event.type)) node(event.to ?? event.from)?.classList.add('active');
}

async function play() {
  if (playing) return;
  playing = true;
  const token = playback;
  while (playlist.length && token === playback) {
    // Catch up instantly when far behind; animate only the recent steps.
    const fast = playlist.length > 12;
    await show(playlist.shift(), token);
    if (!fast) await wait(reducedMotion ? 100 : 600);
  }
  if (token === playback) playing = false;
}

$('#login').onsubmit = async (event) => {
  event.preventDefault();
  $('#login-error').textContent = '';
  try {
    await api('login', { method: 'POST', body: { password: $('#password').value } });
    $('#password').value = '';
    await refresh();
  } catch (error) {
    $('#login-error').textContent = error.message;
  }
};
$('#logout').onclick = run(async () => {
  await api('logout', { method: 'POST', body: {} });
  showLogin();
});
$('#new-app').onclick = () => openForm(null);
$('#close-form').onclick = () => ($('#app-form').hidden = true);
$('#app-form').onsubmit = run(async () => {
  const fields = $('#app-form').elements;
  const body = {
    name: fields.name.value,
    repo: fields.repo.value.trim(),
    description: fields.description.value,
    checklists: Object.fromEntries(
      LISTS.map((list) => [list, fields[list].value.split('\n').map((line) => line.trim()).filter(Boolean)]),
    ),
  };
  await api(editing ? `apps/${editing}` : 'apps', { method: editing ? 'PUT' : 'POST', body });
  $('#app-form').hidden = true;
  await refresh();
});
$('#command-form').onsubmit = run(async () => {
  const { id } = await api('jobs', { method: 'POST', body: { appId: Number($('#command-app').value), command: $('#command').value } });
  $('#command').value = '';
  await refresh();
  await select(id);
});
$('#replay').onclick = () => {
  resetFlow();
  playlist = [...events];
  play();
};

setInterval(() => {
  if (!document.hidden && !$('#main').hidden) refresh().catch(report);
}, 3000);
refresh().catch(() => showLogin());
