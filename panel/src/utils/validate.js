import { HttpError } from './httpError.js';

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const CHECKLISTS = ['plan', 'design', 'develop', 'test'];

export function text(value, name, max, { min = 0 } = {}) {
  const result = String(value ?? '').trim();
  if (result.length < min) throw new HttpError(400, `${name} is required.`);
  if (result.length > max) throw new HttpError(400, `${name} is too long.`);
  return result;
}

export function checklistFields(input) {
  const checklists = {};
  for (const list of CHECKLISTS) {
    const items = input?.[list] ?? [];
    if (!Array.isArray(items) || items.length > 30) throw new HttpError(400, `Checklist "${list}" allows 30 items.`);
    checklists[list] = [...new Set(items.map((item) => text(item, 'Checklist item', 300)).filter(Boolean))];
  }
  return checklists;
}

export function appFields(input) {
  const repo = text(input.repo, 'Repository', 200, { min: 3 });
  if (!REPO.test(repo) || repo.split('/').some((part) => part === '.' || part === '..')) {
    throw new HttpError(400, 'Repository must look like owner/name.');
  }
  return {
    name: text(input.name, 'Name', 100, { min: 1 }),
    repo,
    description: text(input.description, 'Description', 10_000),
    checklists: checklistFields(input.checklists),
  };
}

/** A safe numeric id from a URL or body; 0 matches nothing. */
export const toId = (value) => (Number.isSafeInteger(Number(value)) ? Number(value) : 0);
