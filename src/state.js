/**
 * The workflow state machine, persisted in <workspace>/.workflow/state.json.
 *
 *   PLAN -> DESIGN -> IMPLEMENT -> READY_FOR_PR -> COMPLETED
 *
 * Only the Gatekeeper moves the workflow forward. A failed review re-opens the
 * stage owned by the root cause and locks everything after it.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

export const STAGES = ['PLAN', 'DESIGN', 'IMPLEMENT'];
export const ROLES = { PLAN: 'PLANNER', DESIGN: 'DESIGNER', IMPLEMENT: 'IMPLEMENTER' };

/** Markdown headings each artifact must contain. */
export const REQUIRED_SECTIONS = {
  PLAN: ['Steps', 'Affected files', 'Edge cases'],
  DESIGN: ['Architecture', 'Data flow', 'Interface design'],
  IMPLEMENT: ['Changes', 'Testing'],
};

const workflowDir = (root) => path.join(root, '.workflow');
const stateFile = (root) => path.join(workflowDir(root), 'state.json');

export async function loadState(root) {
  try {
    return JSON.parse(await fs.readFile(stateFile(root), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`Cannot read ${stateFile(root)}: ${error.message}`);
  }
}

/** Atomic write, so a crash cannot leave a half-written state file. */
export async function saveState(root, state) {
  await fs.mkdir(workflowDir(root), { recursive: true });
  state.updatedAt = new Date().toISOString();
  const temp = `${stateFile(root)}.tmp`;
  await fs.writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  await fs.rename(temp, stateFile(root));
}

export async function saveArtifact(root, taskId, stage, revision, content) {
  const relative = path.join('.workflow', 'artifacts', taskId, `${stage.toLowerCase()}-r${revision}.md`);
  await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
  await fs.writeFile(path.join(root, relative), content, 'utf8');
  return relative.replace(/\\/g, '/');
}

export async function readArtifact(root, state, stage) {
  const file = state.stages[stage].artifact;
  return file ? fs.readFile(path.join(root, file), 'utf8') : '';
}

export async function archiveState(root, state) {
  const target = path.join(workflowDir(root), 'archive', `${state.taskId}-${Date.now()}.json`);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.rename(stateFile(root), target);
}

export function createState(fields) {
  const stage = (status) => ({ status, revision: 0, artifact: null, feedback: null });
  return {
    version: 1,
    ...fields,
    phase: 'PLAN',
    stages: { PLAN: stage('ACTIVE'), DESIGN: stage('LOCKED'), IMPLEMENT: stage('LOCKED') },
    checks: null,
    diffReview: null,
    approvedTree: null,
    pullRequest: null,
    history: [],
    createdAt: new Date().toISOString(),
  };
}

export function log(state, event, details = {}) {
  state.history.push({ at: new Date().toISOString(), event, ...details });
}

const CHECKLISTS = { PLAN: ['plan'], DESIGN: ['design'], IMPLEMENT: ['develop', 'test'] };

/** The owner's checklist items that apply to a stage. */
export const checklistFor = (state, stage) => CHECKLISTS[stage].flatMap((name) => state.checklists?.[name] ?? []);

/** Approval needs every item, passed and with evidence. */
export function assertChecklist(state, stage, answers = []) {
  const open = checklistFor(state, stage).filter(
    (item) => !answers.some((answer) => answer.item === item && answer.passed && answer.evidence.trim().length >= 5),
  );
  if (open.length) throw new Error(`Cannot approve: checklist items not passed with evidence: ${open.join(' | ')}`);
}

export function missingSections(stage, content) {
  const headings = [...content.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map((match) => match[1].toLowerCase());
  return REQUIRED_SECTIONS[stage].filter(
    (section) => !headings.some((heading) => heading.includes(section.toLowerCase())),
  );
}

export function assertStage(state, stage) {
  if (state.phase !== stage) {
    throw new Error(
      `Stage lock: ${stage} is not the current stage (current: ${state.phase}). ${nextAction(state).instruction}`,
    );
  }
}

export function approve(state, stage, feedback) {
  state.stages[stage].status = 'APPROVED';
  state.stages[stage].feedback = null;
  const next = STAGES[STAGES.indexOf(stage) + 1];
  if (next) {
    state.stages[next].status = 'ACTIVE';
    state.phase = next;
  } else {
    state.phase = 'READY_FOR_PR';
  }
  log(state, 'APPROVED', { stage, feedback });
}

/** Re-open the root-cause stage and lock everything downstream of it. */
export function reject(state, reviewedStage, routeBackTo, feedback) {
  const target = STAGES.find((stage) => ROLES[stage] === routeBackTo);
  const targetIndex = STAGES.indexOf(target);
  if (targetIndex > STAGES.indexOf(reviewedStage)) {
    throw new Error(`Cannot route a ${reviewedStage} failure forward to ${routeBackTo}.`);
  }
  STAGES.forEach((stage, index) => {
    if (index === targetIndex) Object.assign(state.stages[stage], { status: 'ACTIVE', feedback });
    else if (index > targetIndex) Object.assign(state.stages[stage], { status: 'LOCKED', feedback: null });
  });
  state.phase = target;
  state.checks = null;
  state.diffReview = null;
  state.approvedTree = null;
  log(state, 'REJECTED', { stage: reviewedStage, routeBackTo, feedback });
}

/** Tells the model which role to adopt and what to do next. */
export function nextAction(state) {
  if (!state) return { role: 'NONE', instruction: 'Call init_task to start a task.' };
  if (state.phase === 'COMPLETED') {
    return { role: 'NONE', instruction: `Task complete: ${state.pullRequest?.url}. Call init_task for a new task.` };
  }
  if (state.phase === 'BLOCKED') {
    return { role: 'NONE', instruction: 'The task is blocked until a human answers on the issue. Call list_issues or init_task for other work.' };
  }
  if (state.phase === 'READY_FOR_PR') {
    return { role: 'GATEKEEPER', instruction: 'All stages are approved. Call create_github_pr.' };
  }
  const stage = state.phase;
  const { status, feedback } = state.stages[stage];
  const items = checklistFor(state, stage);
  const checklist = items.length ? { checklist: items } : {};
  if (status === 'IN_REVIEW') {
    const extra =
      stage === 'IMPLEMENT'
        ? ' First call run_project_checks, then read the whole git_diff, then give your verdict.'
        : '';
    return { role: 'GATEKEEPER', instruction: `Review the ${stage} artifact critically.${extra} Call gatekeeper_verdict.`, ...checklist };
  }
  const work = {
    PLAN: 'Explore the repository with list_files and read_file, then submit the plan with submit_artifact.',
    DESIGN: 'Design from the approved plan, then submit it with submit_artifact.',
    IMPLEMENT: 'Edit code with write_file and edit_file following the approved plan and design, then call submit_artifact.',
  };
  return {
    role: ROLES[stage],
    instruction: `${work[stage]} Required headings: ${REQUIRED_SECTIONS[stage].join(', ')}.`,
    ...(feedback ? { gatekeeperFeedback: feedback } : {}),
    ...checklist,
  };
}

export function summary(state) {
  return {
    task: state.task,
    repository: state.repository,
    branch: state.branch,
    baseBranch: state.baseBranch,
    phase: state.phase,
    stages: state.stages,
    pullRequest: state.pullRequest,
    nextAction: nextAction(state),
  };
}
