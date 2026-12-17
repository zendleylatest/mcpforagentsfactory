/**
 * Build the self-contained plugin payload in plugin/: one bundled server file
 * (no node_modules needed), the system prompt, and the workflow skill.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = path.join(root, 'plugin');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const version = JSON.parse(read('package.json')).version;

const manifest = JSON.parse(read('plugin/.claude-plugin/plugin.json'));
if (manifest.version !== version) throw new Error(`plugin.json is ${manifest.version}, package.json is ${version}.`);

await build({
  entryPoints: [path.join(root, 'src', 'server.js')],
  outfile: path.join(out, 'server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node18',
  legalComments: 'none',
  // Some bundled CommonJS dependencies call require() for Node built-ins.
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
});

const prompt = read('prompts/system-prompt.md');
fs.mkdirSync(path.join(out, 'prompts'), { recursive: true });
fs.writeFileSync(path.join(out, 'prompts', 'system-prompt.md'), prompt);

const skill = path.join(out, 'skills', 'agent-workflow');
fs.mkdirSync(skill, { recursive: true });
fs.writeFileSync(
  path.join(skill, 'SKILL.md'),
  `---
name: agent-workflow
description: Use whenever the user talks about building or specifying any system, app, website, tool, feature or bug fix, or works on a GitHub issue. First shows a menu (plan, test, HTML + Tailwind design, complete implementation), delivers the choices in chat with a Download as PDF option, and runs the Planner, Designer, Implementer and Gatekeeper workflow with the agents-factory tools for implementations.
---

${prompt}`,
);
const scheduled = read('prompts/scheduled-run.md');
fs.writeFileSync(path.join(out, 'prompts', 'scheduled-run.md'), scheduled);
const scheduledSkill = path.join(out, 'skills', 'scheduled-run');
fs.mkdirSync(scheduledSkill, { recursive: true });
fs.writeFileSync(
  path.join(scheduledSkill, 'SKILL.md'),
  `---
name: scheduled-run
description: Use only for unattended scheduled runs, when the request starts with SCHEDULED RUN. Takes the next ready GitHub issue, implements it through the agents-factory workflow and opens a pull request, without asking questions.
---

${scheduled}`,
);
const panelRun = read('prompts/panel-run.md');
fs.writeFileSync(path.join(out, 'prompts', 'panel-run.md'), panelRun);
const panelSkill = path.join(out, 'skills', 'panel-run');
fs.mkdirSync(panelSkill, { recursive: true });
fs.writeFileSync(
  path.join(panelSkill, 'SKILL.md'),
  `---
name: panel-run
description: Use only when the request starts with PANEL RUN. Runs the next command from the owner's admin panel through the agents-factory workflow without asking questions.
---

${panelRun}`,
);
console.log('Built plugin/server.mjs, plugin/prompts and plugin/skills.');
