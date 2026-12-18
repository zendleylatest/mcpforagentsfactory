// Router, data and screens.
import { $, el, badge } from './dom.js';
import * as flow from './flow.js';

const LISTS = [
  ['plan', 'Planning'],
  ['design', 'Design'],
  ['develop', 'Development'],
  ['test', 'Testing'],
];
const TITLES = { dashboard: 'Dashboard', apps: 'Apps', commands: 'Commands', flow: 'Live flow', checklists: 'Checklists' };
const ACTIVE = ['queued', 'running'];

let apps = [];
let jobs = [];
let editing = null;
let signedIn = false;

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

function report(error) {
  $('#notice').textContent = error.message;
  $('#notice').hidden = false;
}

/** Wrap an event handler: clear the last error and show a new one. */
const run = (action) => async (event) => {
  event?.preventDefault();
  $('#notice').hidden = true;
  try {
    await action(event);
  } catch (error) {
    report(error);
  }
};

function showLogin() {
  signedIn = false;
  $('#main').hidden = true;
  $('#login').hidden = false;
}

// Tables are rebuilt only when their data changes, so clicks and focus are not lost.
const drawn = {};
function fill(selector, key, rows, empty, columns) {
  const next = JSON.stringify(key);
  if (drawn[selector] === next) return;
  drawn[selector] = next;
  $(selector).replaceChildren(
    ...(rows.length ? rows : [el('tr', {}, el('td', { colSpan: columns, className: 'hint', textContent: empty }))]),
  );
}

const cell = (...children) => el('td', {}, ...children);
const link = (href, textContent, className = '') => el('a', { href, textContent, className });
const externalLink = (href, textContent) => el('a', { href, textContent, target: '_blank', rel: 'noopener noreferrer' });

/* ---------------------------------------------------------------- screens */

function renderDashboard() {
  const count = (...statuses) => jobs.filter((job) => statuses.includes(job.status)).length;
  const stats = [
    ['Apps', apps.length],
    ['Queued', count('queued')],
    ['Running', count('running')],
    ['Done', count('done')],
    ['Need your attention', count('blocked', 'failed')],
  ];
  $('#stats').replaceChildren(
    ...stats.map(([label, value]) =>
      el('div', { className: 'card' }, el('strong', { textContent: value }), el('span', { className: 'hint', textContent: label })),
    ),
  );
  const recent = jobs.slice(0, 8);
  fill(
    '#recent', recent,
    recent.map((job) =>
      el('tr', {},
        cell(link(`#/flow/${job.id}`, `#${job.id}`)),
        cell(job.app_name),
        cell(job.command.slice(0, 120)),
        cell(badge(job.status)),
      ),
    ),
    'No commands yet. Add an app to begin.', 4,
  );
}

function renderApps() {
  const last = (app) => jobs.find((job) => job.app_id === app.id)?.status ?? 'new';
  fill(
    '#apps', [apps, apps.map(last)],
    apps.map((app) =>
      el('tr', {},
        cell(el('strong', { textContent: app.name }), app.paused && el('div', { className: 'hint', textContent: 'paused' })),
        cell(externalLink(`https://github.com/${app.repo}`, app.repo)),
        cell(String(LISTS.reduce((sum, [list]) => sum + (app.checklists[list]?.length ?? 0), 0))),
        cell(badge(last(app))),
        cell(
          el('div', { className: 'row' },
            el('button', { className: 'small primary', textContent: 'Command', onclick: () => newCommand(app.id) }),
            link(`#/apps/${app.id}`, 'Edit', 'button small'),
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
    ),
    'No apps yet. Use "+ Add app".', 5,
  );
}

function newCommand(appId) {
  location.hash = '#/commands';
  setTimeout(() => {
    $('#command-app').value = appId;
    $('#command').focus();
  });
}

function options(selector, items) {
  const next = JSON.stringify(items);
  if (drawn[selector] === next) return;
  drawn[selector] = next;
  const current = $(selector).value;
  $(selector).replaceChildren(...items.map(([value, textContent]) => el('option', { value, textContent })));
  if (items.some(([value]) => String(value) === current)) $(selector).value = current;
}

function renderCommands() {
  options('#command-app', apps.map((app) => [app.id, app.name]));
  fill(
    '#jobs', jobs,
    jobs.map((job) => {
      const active = ACTIVE.includes(job.status);
      return el('tr', {},
        cell(`#${job.id}`),
        cell(job.app_name),
        cell(job.command.slice(0, 200)),
        cell(badge(job.status)),
        cell(
          job.result && el('div', { textContent: job.result.slice(0, 300) }),
          job.pr_url && externalLink(job.pr_url, 'Open pull request'),
        ),
        cell(
          el('div', { className: 'row' },
            link(`#/flow/${job.id}`, 'Watch', 'button small'),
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
                await refresh();
              }),
            }),
          ),
        ),
      );
    }),
    'No commands yet.', 6,
  );
}

function renderFlow() {
  options(
    '#flow-job',
    jobs.map((job) => [job.id, `#${job.id} ${job.app_name}: ${job.command.slice(0, 60)} (${job.status})`]),
  );
  if (flow.currentJob()) $('#flow-job').value = flow.currentJob();
}

/** One card of checkboxes: the usual items plus the app's own, ticked when the app uses them. */
function checklistCard(list, label, available, chosen) {
  const box = el('div');
  const item = (text, checked) =>
    el('label', { className: 'check' }, el('input', { type: 'checkbox', name: list, value: text, checked }), el('span', { textContent: text }));
  box.append(...[...new Set([...available, ...chosen])].map((text) => item(text, chosen.includes(text))));
  const input = el('input', { placeholder: 'Add your own item', maxLength: 300 });
  const add = () => {
    const value = input.value.trim();
    if (value) box.append(item(value, true));
    input.value = '';
  };
  input.onkeydown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      add();
    }
  };
  return el('div', { className: 'card' }, el('h2', { textContent: label }), box,
    el('div', { className: 'add-item' }, input, el('button', { type: 'button', textContent: 'Add', onclick: add })));
}

async function openAppForm(id) {
  editing = null;
  $('#app-checklists').replaceChildren();
  const templates = await api('checklists');
  const app = apps.find((item) => item.id === id);
  editing = app?.id ?? null;
  const form = $('#app-form');
  form.reset();
  if (app) for (const field of ['name', 'repo', 'description']) form.elements[field].value = app[field];
  $('#start-row').hidden = Boolean(app);
  $('#app-checklists').replaceChildren(
    ...LISTS.map(([list, label]) => checklistCard(list, label, templates[list], app ? app.checklists[list] ?? [] : templates[list])),
  );
}

async function openChecklists() {
  const templates = await api('checklists');
  $('#templates').replaceChildren(
    ...LISTS.map(([list, label]) =>
      el('div', { className: 'card' },
        el('h2', { textContent: label }),
        el('textarea', { name: list, rows: 8, value: templates[list].join('\n') }),
      ),
    ),
  );
}

/* ----------------------------------------------------------------- router */

function parseRoute() {
  const [view = '', id] = location.hash.replace(/^#\//, '').split('/');
  return { view: TITLES[view] ? view : 'dashboard', id };
}

function render() {
  const { view, id } = parseRoute();
  if (view === 'dashboard') renderDashboard();
  if (view === 'apps' && !id) renderApps();
  if (view === 'commands') renderCommands();
  if (view === 'flow') renderFlow();
}

async function navigate() {
  const { view, id } = parseRoute();
  const screen = view === 'apps' && id ? 'app-form' : view;
  $('#notice').hidden = true;
  document.querySelectorAll('[data-view]').forEach((section) => (section.hidden = section.dataset.view !== screen));
  document.querySelectorAll('[data-nav]').forEach((item) => {
    if (item.dataset.nav === view) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  $('#title').textContent = screen === 'app-form' ? (id === 'new' ? 'Add app' : 'Edit app') : TITLES[view];
  $('#actions').replaceChildren(...(screen === 'apps' ? [link('#/apps/new', '+ Add app', 'button primary')] : []));
  render();
  if (screen === 'app-form') await openAppForm(Number(id));
  if (view === 'checklists') await openChecklists();
  if (view === 'flow') {
    await flow.watch(Number(id) || flow.currentJob() || jobs[0]?.id || null, api);
    renderFlow();
  }
}

async function refresh() {
  [apps, jobs] = await Promise.all([api('apps'), api('jobs')]);
  $('#login').hidden = true;
  $('#main').hidden = false;
  render();
  if (parseRoute().view === 'flow') await flow.poll(api);
}

async function start() {
  await refresh();
  signedIn = true;
  await navigate();
}

/* ----------------------------------------------------------------- events */

$('#login').onsubmit = async (event) => {
  event.preventDefault();
  $('#login-error').textContent = '';
  try {
    await api('login', { method: 'POST', body: { password: $('#password').value } });
    $('#password').value = '';
    await start();
  } catch (error) {
    $('#login-error').textContent = error.message;
  }
};
$('#logout').onclick = run(async () => {
  await api('logout', { method: 'POST', body: {} });
  showLogin();
});

$('#app-form').onsubmit = run(async () => {
  const form = $('#app-form');
  const body = {
    name: form.elements.name.value,
    // Accept a full GitHub URL as well as owner/name.
    repo: form.elements.repo.value.trim().replace(/^https:\/\/github\.com\//i, '').replace(/(\.git)?\/*$/i, ''),
    description: form.elements.description.value,
    checklists: Object.fromEntries(
      LISTS.map(([list]) => [list, [...form.querySelectorAll(`input[name="${list}"]:checked`)].map((box) => box.value)]),
    ),
  };
  const creating = !editing;
  const saved = await api(creating ? 'apps' : `apps/${editing}`, { method: creating ? 'POST' : 'PUT', body });
  if (creating && form.elements.start.checked) {
    const command = `Build "${body.name}" as described for this app and satisfy every checklist item.`;
    const job = await api('jobs', { method: 'POST', body: { appId: saved.id, command } });
    await refresh();
    location.hash = `#/flow/${job.id}`;
  } else {
    await refresh();
    location.hash = '#/apps';
  }
});

$('#command-form').onsubmit = run(async () => {
  const { id } = await api('jobs', { method: 'POST', body: { appId: Number($('#command-app').value), command: $('#command').value } });
  $('#command').value = '';
  await refresh();
  location.hash = `#/flow/${id}`;
});

$('#template-form').onsubmit = run(async () => {
  const fields = $('#template-form').elements;
  const checklists = Object.fromEntries(
    LISTS.map(([list]) => [list, fields[list].value.split('\n').map((line) => line.trim()).filter(Boolean)]),
  );
  await api('checklists', { method: 'PUT', body: { checklists } });
  await openChecklists();
});
$('#reset-templates').onclick = run(async () => {
  if (!confirm('Replace your checklists with the defaults?')) return;
  await api('checklists', { method: 'PUT', body: { reset: true } });
  await openChecklists();
});

$('#flow-job').onchange = () => (location.hash = `#/flow/${$('#flow-job').value}`);
$('#replay').onclick = flow.replay;
window.onhashchange = () => signedIn && navigate().catch(report);

setInterval(() => {
  if (signedIn && !document.hidden) refresh().catch(report);
}, 3000);
start().catch(showLogin);
