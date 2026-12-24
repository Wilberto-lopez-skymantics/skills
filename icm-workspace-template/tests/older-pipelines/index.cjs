'use strict';
/**
 * What `sdd.cjs upgrade` reads of the pipeline it replaces, for the versions of the template that were released:
 * the version header of the routing file, the stage folders, whether the pipeline had the tools (scripts/sdd.cjs),
 * whether it kept its own copy of the entry point (_config/entrypoint.md), and the entry files as it shipped them.
 *
 * Taken from the history of this repository: `git show <commit>:icm-workspace-template/CLAUDE.md` is the entry-*.md
 * file named here, byte for byte, and `git ls-tree <commit>:icm-workspace-template/specs/.sdd` gives the folders.
 * The stage contracts and the tools themselves are not kept: the upgrade reads neither, so `install` writes a
 * stand-in where one stood.
 *
 * Not a test file (the suite runs tests/*.test.cjs); upgrade-older.test.cjs uses it.
 */
const fs = require('fs');
const path = require('path');

const BEFORE_PROTOTYPE = ['00_backprop', '01_brainstorming', '01b_adoption', '02_adversarial_swarm_analysis', '03_interactive_wireframing', '04_writing_implementation_phases', '05_development_swarm', '06_visual_acceptance_testing', '07_verification_before_completion'];
const PROTOTYPE_AFTER_CONTRACTS = [...BEFORE_PROTOTYPE.slice(0, 5), '03p_prototype', ...BEFORE_PROTOTYPE.slice(5)];
const PROTOTYPE_FIRST = ['00_backprop', '01_brainstorming', '01b_adoption', '02_prototype', '03_hardening', '04_writing_implementation_phases', '05_development_swarm', '06_visual_acceptance_testing', '07_verification_before_completion'];

// `companion`: the pipeline had a scripts/ folder for the visual companion (server.cjs), and no sdd.cjs in it.
const PIPELINES = [
  { version: '2026.05.27', commit: 'c83a6dd', entry: 'entry-v1-2026.05.27.md', entryFiles: ['CLAUDE.md', '.cursorrules'], entryInPipeline: false, tools: false, companion: false, stages: BEFORE_PROTOTYPE.filter(s => s !== '01b_adoption') },
  { version: '2026.05.28', commit: '11ab3ab', entry: 'entry-v1-2026.05.28.md', entryFiles: ['CLAUDE.md', '.cursorrules'], entryInPipeline: false, tools: false, companion: true, stages: BEFORE_PROTOTYPE },
  { version: '2026.09.28-v2', commit: '515bcf9', entry: 'entry-v2.md', entryFiles: ['CLAUDE.md', '.cursorrules'], entryInPipeline: false, tools: false, companion: true, stages: BEFORE_PROTOTYPE },
  { version: '2026.10.01-v3', commit: '1da0f40', entry: 'entry-v3.0.md', entryFiles: ['CLAUDE.md', 'AGENTS.md', '.cursorrules'], entryInPipeline: true, tools: true, companion: false, stages: BEFORE_PROTOTYPE },
  { version: '2026.10.18-v3.1-prototype-first', commit: '32ead83', entry: 'entry-v3.1-to-v3.3.md', entryFiles: ['CLAUDE.md', 'AGENTS.md', '.cursorrules'], entryInPipeline: true, tools: true, companion: false, stages: PROTOTYPE_AFTER_CONTRACTS },
  { version: '2026.10.18-v3.3-prototype-first', commit: 'c429529', entry: 'entry-v3.1-to-v3.3.md', entryFiles: ['CLAUDE.md', 'AGENTS.md', '.cursorrules'], entryInPipeline: true, tools: true, companion: false, stages: PROTOTYPE_AFTER_CONTRACTS },
  { version: '2026.10.20-v3.4-prototype-first', commit: '0133fed', entry: 'entry-v3.4-to-v3.5.md', entryFiles: ['CLAUDE.md', 'AGENTS.md', '.cursorrules'], entryInPipeline: true, tools: true, companion: false, stages: PROTOTYPE_FIRST },
  // v3.5 as it stood before the review of December 2026, which kept the version name and changed the entry point.
  { version: '2026.10.21-v3.5-prototype-first', commit: 'ee82470', entry: 'entry-v3.4-to-v3.5.md', entryFiles: ['CLAUDE.md', 'AGENTS.md', '.cursorrules'], entryInPipeline: true, tools: true, companion: false, stages: PROTOTYPE_FIRST },
];

const entryText = pipeline => fs.readFileSync(path.join(__dirname, pipeline.entry), 'utf8');

function byVersion(version) {
  const found = PIPELINES.find(x => x.version === version);
  if (!found) throw new Error(`no older pipeline ${version} (${PIPELINES.map(x => x.version).join(', ')})`);
  return found;
}

/** Lay that pipeline out in a project: specs/.sdd as the upgrade finds it, and the entry files as that version shipped them. */
function install(root, pipeline) {
  const sdd = path.join(root, 'specs/.sdd');
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(sdd, rel)), { recursive: true }); fs.writeFileSync(path.join(sdd, rel), text); };
  write('WORKSPACE_ROUTING.md', `<!-- SDD Workspace Routing -->\n<!-- version: ${pipeline.version} -->\n\n# Stand-in for the routing file of ${pipeline.version}\n`);
  for (const stage of pipeline.stages) write(`${stage}/CONTEXT.md`, `# Stand-in for the contract of ${stage} in ${pipeline.version}\n`);
  write('_config/sdd-state.json.template', JSON.stringify({ lastCompletedStep: 0, stepName: 'Project Initialization', projectType: '' }, null, 2) + '\n');
  if (pipeline.entryInPipeline) write('_config/entrypoint.md', entryText(pipeline));
  if (pipeline.tools) write('scripts/sdd.cjs', `// Stand-in for the tool of ${pipeline.version}: the upgrade asks only whether a pipeline had one.\n`);
  if (pipeline.companion) write('scripts/server.cjs', `// Stand-in for the visual companion of ${pipeline.version}.\n`);
  for (const f of pipeline.entryFiles) fs.writeFileSync(path.join(root, f), entryText(pipeline));
}

module.exports = { PIPELINES, byVersion, entryText, install };
