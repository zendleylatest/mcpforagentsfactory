// The animated view of one command.
import { $, el } from './dom.js';

const POSITIONS = { PLANNER: [140, 90], DESIGNER: [400, 90], IMPLEMENTER: [660, 90], GATEKEEPER: [400, 320] };
const STAGE_ROLE = { PLAN: 'PLANNER', DESIGN: 'DESIGNER', IMPLEMENT: 'IMPLEMENTER' };
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

let jobId = null;
let events = [];
let playlist = [];
let playing = false;
let playback = 0;

const node = (role) => document.querySelector(`.agent[data-role="${role}"]`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const currentJob = () => jobId;

function reset(message) {
  playback += 1;
  playlist = [];
  playing = false;
  document.querySelectorAll('.agent').forEach((item) => item.setAttribute('class', 'agent'));
  $('#packet').setAttribute('cx', -40);
  $('#packet').setAttribute('cy', -40);
  $('#timeline').replaceChildren();
  $('#checklist').replaceChildren();
  $('#speech').textContent = message;
}

export async function watch(id, api) {
  if (id !== jobId) {
    jobId = id;
    events = [];
    reset(id ? 'Waiting for the laptop to pick this up.' : 'Choose a command to watch.');
  }
  await poll(api);
}

export async function poll(api) {
  const id = jobId;
  if (!id) return;
  const fresh = await api(`events?job=${id}&after=${events.at(-1)?.id ?? 0}`);
  // Ignore an answer for another command, or one already handled by a parallel poll.
  if (id !== jobId || !fresh.length || fresh[0].id <= (events.at(-1)?.id ?? 0)) return;
  events.push(...fresh);
  playlist.push(...fresh);
  play();
}

export function replay() {
  if (!events.length) return;
  reset('Replaying.');
  playlist = [...events];
  play();
}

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
      el('span', { textContent: ` ${event.message}` }),
    ),
  );
  for (const item of event.data?.checklist ?? []) {
    $('#checklist').prepend(
      el('li', {},
        el('span', { className: `badge ${item.passed ? 'pass' : 'fail'}`, textContent: item.passed ? 'pass' : 'fail' }),
        el('span', { textContent: ` ${event.stage}: ${item.item}` }),
        el('div', { className: 'hint', textContent: item.evidence }),
      ),
    );
  }
  const route = event.from && event.to ? `${event.from} → ${event.to}` : event.from ?? event.to;
  $('#speech').textContent = [route, event.message].filter(Boolean).join(': ');

  document.querySelectorAll('.agent.active').forEach((item) => item.classList.remove('active'));
  if (POSITIONS[event.from] && POSITIONS[event.to] && event.from !== event.to) await move(event.from, event.to, event.type);
  if (token !== playback) return;
  if (event.type === 'approved') node(STAGE_ROLE[event.stage])?.setAttribute('class', 'agent approved');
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
