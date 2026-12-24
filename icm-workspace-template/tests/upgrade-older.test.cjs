#!/usr/bin/env node
/**
 * `sdd.cjs upgrade` on a project that ran on an older pipeline. Each project here is laid out as a released version
 * of the template left it (tests/older-pipelines: its version header, its stage folders, its entry files as shipped,
 * tools or none), and is upgraded the way the README says: by the template's own script, with --root.
 *
 * The upgrade tests of sdd-state.test.cjs build their "old" pipeline from today's files with an older header. That
 * cannot show what these show: an entry file that differs from today's, a stage order that no longer exists, a
 * manifest written when two builds were the default, a pipeline that had no tools.
 *
 *   node --test tests/*.test.cjs
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const OLDER = require('./older-pipelines/index.cjs');

const TEMPLATE = path.resolve(__dirname, '..');
const SDD = path.join(TEMPLATE, 'specs/.sdd/scripts/sdd.cjs');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');
const ENTRY = fs.readFileSync(path.join(TEMPLATE, 'specs/.sdd/_config/entrypoint.md'), 'utf8');
const VERSION = fs.readFileSync(path.join(TEMPLATE, 'specs/.sdd/WORKSPACE_ROUTING.md'), 'utf8').match(/<!-- version: (.*?) -->/)[1];
const LOG = `specs/logs/upgrade-${VERSION}.md`;
const ENTRY_FILES = ['CLAUDE.md', 'AGENTS.md', '.cursorrules'];
const lf = s => s.replace(/\r\n/g, '\n');

/** A throwaway directory, removed when this process ends (set SDD_TEST_KEEP=1 to look at what a test left). */
const scratch = [];
process.on('exit', () => {
  if (process.env.SDD_TEST_KEEP) return;
  for (const dir of scratch) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a locked file: left to the system */ } }
});
function tmp(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  scratch.push(dir);
  return dir;
}

/** A throwaway project. `pipeline`: laid out as that older version left it; without one, specs/.sdd is today's. */
function project({ pipeline = null, example = false } = {}) {
  const root = tmp('sdd-older-');
  if (example) fs.cpSync(EXAMPLE, path.join(root, 'specs'), { recursive: true });
  fs.mkdirSync(path.join(root, 'specs/logs'), { recursive: true });
  if (pipeline) OLDER.install(root, pipeline);
  else fs.cpSync(path.join(TEMPLATE, 'specs/.sdd'), path.join(root, 'specs/.sdd'), { recursive: true, filter: f => !/sdd-state\.json$/.test(f) });
  const at = rel => path.join(root, rel);
  // The template's script with --root: how the README says a project is upgraded.
  const sdd = (...args) => {
    const r = spawnSync(process.execPath, [SDD, ...args, '--root', root], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  return {
    root,
    at,
    sdd,
    write: (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); },
    read: rel => fs.readFileSync(at(rel), 'utf8'),
    json: rel => JSON.parse(fs.readFileSync(at(rel), 'utf8')),
    has: rel => fs.existsSync(at(rel)),
    state: s => fs.writeFileSync(at('specs/.sdd/_config/sdd-state.json'), JSON.stringify(s)),
    upgrade: (...more) => sdd('upgrade', '--from', TEMPLATE, ...more),
  };
}
const older = (version, opts = {}) => project({ ...opts, pipeline: OLDER.byVersion(version) });

/** Every file under a folder with what it says: two of these are equal when nothing was changed. */
function snapshot(dir, base = dir, out = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) snapshot(f, base, out);
    else out[path.relative(base, f).split(path.sep).join('/')] = fs.readFileSync(f, 'utf8');
  }
  return out;
}

// ---------- entry files ----------

test('entry files: one its project never changed is regenerated, whichever pipeline wrote it', () => {
  for (const pl of OLDER.PIPELINES) {
    const p = older(pl.version);
    const shipped = OLDER.entryText(pl);
    assert.notEqual(lf(shipped), lf(ENTRY), `${pl.version}: its entry point is today's, so this would show nothing`);
    // One of them as a Windows checkout has it: the same text with CRLF line ends.
    p.write(pl.entryFiles[0], lf(shipped).replace(/\n/g, '\r\n'));
    const t = p.upgrade();
    assert.equal(t.code, 0, `${pl.version}: ${t.out}`);
    for (const f of ENTRY_FILES) {
      assert.ok(t.out.includes(`  ${f}: regenerated\n`), `${pl.version}, ${f}: ${t.out}`);
      assert.equal(lf(p.read(f)), lf(ENTRY), `${pl.version}: ${f} is today's entry point`);
    }
    assert.ok(p.read(LOG).includes('- Entry files: CLAUDE.md: regenerated; AGENTS.md: regenerated; .cursorrules: regenerated.'), pl.version);
  }
});

test('entry files: one the project changed is left as it is, and the upgrade says which', () => {
  for (const version of ['2026.09.28-v2', '2026.10.18-v3.3-prototype-first', '2026.10.21-v3.5-prototype-first']) {
    const p = older(version);
    const mine = `${OLDER.entryText(OLDER.byVersion(version))}\nOur own rule: run the linter before a commit.\n`;
    p.write('CLAUDE.md', mine);
    const t = p.upgrade();
    assert.equal(t.code, 0, t.out);
    assert.ok(t.out.includes('  CLAUDE.md: left as is (customized; put the new entry point in by hand, in place of the earlier pipeline\'s rules — specs/.sdd/_config/entrypoint.md)\n'), `${version}: ${t.out}`);
    assert.equal(p.read('CLAUDE.md'), mine, `${version}: not a byte of it changed`);
    for (const f of ['AGENTS.md', '.cursorrules']) assert.equal(lf(p.read(f)), lf(ENTRY), `${version}: ${f}`);
    assert.match(p.read(LOG), /- Entry files: CLAUDE\.md: left as is \(customized; .*\); AGENTS\.md: regenerated; \.cursorrules: regenerated\./);
  }
});

// ---------- the stage a project stood at ----------

test('state: the wireframe stage of v3.1 to v3.3 followed an accepted prototype (Stage 02 complete); before v3.1 no prototype had run (Stage 01 complete)', () => {
  const row = (ts, completed, more = {}) => JSON.stringify({ ts, completed, lastCompletedStep: 3, ...more });
  const AFTER = /state mapped: 03_interactive_wireframing \(lastCompletedStep=3\) → 02_prototype \(2\): wireframes were captured from the accepted prototype \(03p, then 03, in the older pipeline\): the acceptance stands, so Stage 02 is complete; hardening \(03\) is next/;
  const BEFORE = /state mapped: 03_interactive_wireframing \(lastCompletedStep=3\) → 01_brainstorming \(1\): wireframes were approved before a prototype ran \(older pipeline\): the prototype \(02\) is next/;
  const cases = [
    // [pipeline, rows of specs/logs/transitions.jsonl (null: no log was kept), what the upgrade says, the state it writes, the stage ahead]
    ['2026.10.18-v3.3-prototype-first', null, AFTER, [2, '02_prototype'], '03_hardening'],
    ['2026.10.18-v3.1-prototype-first', [row('2026-10-19T10:00:00.000Z', '03p_prototype', { approvedBy: 'Ada' }), row('2026-10-19T11:00:00.000Z', '03_interactive_wireframing')], AFTER, [2, '02_prototype'], '03_hardening'],
    // A log with rows and no 03p row: the wireframe stage was reached by an override, and no prototype was accepted.
    ['2026.10.18-v3.3-prototype-first', [row('2026-10-19T10:00:00.000Z', '02_adversarial_swarm_analysis'), row('2026-10-19T11:00:00.000Z', '03_interactive_wireframing', { note: 'override DEC007' })], BEFORE, [1, '01_brainstorming'], '02_prototype'],
    ['2026.10.01-v3', null, BEFORE, [1, '01_brainstorming'], '02_prototype'],
    ['2026.09.28-v2', null, BEFORE, [1, '01_brainstorming'], '02_prototype'],
  ];
  for (const [version, rows, says, [num, name], ahead] of cases) {
    const p = older(version);
    p.state({ lastCompletedStep: 3, stepName: '03_interactive_wireframing', projectType: 'fullstack-app', notes: 'kept' });
    if (rows) p.write('specs/logs/transitions.jsonl', rows.join('\n') + '\n');
    const label = `${version}, ${rows ? `${rows.length} row(s)` : 'no log'}`;
    const t = p.upgrade();
    assert.equal(t.code, 0, `${label}: ${t.out}`);
    assert.match(t.out, says, label);
    const s = p.json('specs/.sdd/_config/sdd-state.json');
    assert.deepEqual([s.lastCompletedStep, s.stepName, s.projectType], [num, name, 'fullstack-app'], label);
    assert.match(s.notes, new RegExp(`^kept; upgrade .*: mapped legacy stage 03_interactive_wireframing → ${name}$`), label);
    assert.match(p.sdd('status').out, new RegExp(`Next stage: ${ahead} `), label);
    assert.match(p.read(LOG), /State file mapped: 03_interactive_wireframing/, label);
  }
});

test('state: an accepted prototype is Stage 02 complete where the acceptance row is all that is left of the older pipeline', () => {
  // specs/.sdd is already today's (copied by hand over a v3.3 project), the state still has the older name: the row decides.
  const p = project();
  p.state({ lastCompletedStep: 3, stepName: '03_interactive_wireframing', projectType: 'fullstack-app' });
  p.write('specs/logs/transitions.jsonl', JSON.stringify({ ts: '2026-10-19T10:00:00.000Z', completed: '03p_prototype', lastCompletedStep: 3, approvedBy: 'Ada' }) + '\n');
  const t = p.upgrade();
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /state mapped: 03_interactive_wireframing \(lastCompletedStep=3\) → 02_prototype \(2\)/);
  assert.equal(p.json('specs/.sdd/_config/sdd-state.json').stepName, '02_prototype');
});

// ---------- the second build ----------

test('second build: a manifest that says 2 and cites no decision is put to the user, in what the upgrade prints and in its log', () => {
  const SAID = '  second build: specs/contracts/manifest.json says equivalenceTarget 2 and cites no decision. That was the default of older pipelines; in this one it is the user\'s request. Ask the user whether to keep it: the log says how to do either\n';
  const HEADING = '## The second build: the user\'s decision\n';
  const edit = (p, more) => p.write('specs/contracts/manifest.json', JSON.stringify({ ...p.json('specs/contracts/manifest.json'), ...more }, null, 2));
  const freeze = p => { assert.equal(p.sdd('preview').code, 0); assert.equal(p.sdd('freeze', '--reason', 'test', '--approved-by', 'tester').code, 0); };

  // Not frozen yet: an edit of the manifest.
  const a = project({ example: true });
  edit(a, { equivalenceTarget: 2 });
  const ta = a.upgrade();
  assert.equal(ta.code, 0, ta.out);
  assert.ok(ta.out.includes(SAID), ta.out);
  const la = a.read(LOG);
  assert.ok(la.includes(HEADING));
  assert.ok(la.indexOf(HEADING) < la.indexOf('## What this pipeline asks that the previous one did not'), 'before the list of changes: it is the one thing here that only the user can settle');
  assert.match(la, /Stage 07 asks this project for build B and a diff with zero divergences on every slice\./);
  assert.match(la, /- \*\*One build:\*\* remove `equivalenceTarget` from the manifest \(or set it to 1\), cite in `equivalenceTargetDecision` the `DECnnn` that records the user's decision.* Nothing is frozen yet: it is an edit of the manifest\./);
  assert.match(la, /- \*\*Keep the second build:\*\* record the user's request as a `DECnnn` in `specs\/DECISION_LOG\.md` and cite it in `manifest\.equivalenceTargetDecision`\. A later upgrade then says nothing about it\./);
  assert.match(la, /Ask the user which it is, and never choose for them/);

  // Frozen under an older pipeline: the change goes into the re-freeze the upgrade needs anyway.
  const b = project({ example: true });
  b.write('specs/.sdd/WORKSPACE_ROUTING.md', b.read('specs/.sdd/WORKSPACE_ROUTING.md').replace(/<!-- version: .*? -->/, '<!-- version: 2026.10.20-v3.4-prototype-first -->'));
  edit(b, { equivalenceTarget: 2, equivalenceCadence: 'release' });
  b.state({ lastCompletedStep: 3, stepName: '03_hardening', projectType: 'backend-service' });
  freeze(b);
  const tb = b.upgrade();
  assert.equal(tb.code, 0, tb.out);
  assert.ok(tb.out.includes(SAID), tb.out);
  const lb = b.read(LOG);
  assert.match(lb, /zero divergences before a release \(`equivalenceCadence: "release"`; a slice before that certifies L1 with "L2 pending"\)\./);
  assert.match(lb, /The manifest is frozen: the change goes into the re-freeze this upgrade needs anyway, and the page of `sdd\.cjs preview` shows it beside the pipeline line\./);
  assert.match(lb, /cite it in `manifest\.equivalenceTargetDecision` \(the same re-freeze\)\./);

  // Frozen, and the upgrade moves nothing (the same pipeline): the change still ends in a re-freeze, its own.
  const c = project({ example: true });
  edit(c, { equivalenceTarget: 2 });
  c.state({ lastCompletedStep: 3, stepName: '03_hardening', projectType: 'backend-service' });
  freeze(c);
  const tc = c.upgrade();
  assert.ok(tc.out.includes(SAID), tc.out);
  assert.match(c.read(LOG), /The manifest is frozen: the change ends in a re-freeze that the user approves \(`sdd\.cjs preview`, then `sdd\.cjs freeze`\)\./);

  // The request is on record, or there is no second build: nothing to ask.
  for (const more of [{ equivalenceTarget: 2, equivalenceTargetDecision: 'DEC002' }, {}]) {
    const p = project({ example: true });
    edit(p, more);
    const t = p.upgrade();
    assert.equal(t.code, 0, t.out);
    assert.doesNotMatch(t.out, /second build/, JSON.stringify(more));
    assert.ok(!p.read(LOG).includes(HEADING), JSON.stringify(more));
  }
});

// ---------- a pipeline that kept no tools ----------

test('no tools, state from Stage 04 on: the upgrade changes nothing until --restart says where the project starts again', () => {
  const p = older('2026.09.28-v2');
  p.write('specs/SPEC.md', '# Spec written under v2\n');
  p.write('specs/DECISION_LOG.md', '# Decisions\n');
  p.write('specs/contracts/openapi.yaml', 'openapi: 3.0.0\n');
  p.write('specs/fixtures/api/create.json', '{}\n');
  p.write('specs/fixtures/golden.json', '[]\n');
  p.state({ lastCompletedStep: 5, stepName: '05_development_swarm', projectType: 'backend-service', instanceId: 'kept', notes: 'Completed 05' });
  const before = snapshot(p.root);

  const refused = p.upgrade();
  assert.equal(refused.code, 2, refused.out);
  assert.match(refused.out, /^upgrade: nothing was changed\. The pipeline of this project \(2026\.09\.28-v2\) kept no tools and no lock, and its state says 05_development_swarm \(lastCompletedStep=5\)\. In this pipeline a state from Stage 04 on stands on a lock/);
  assert.match(refused.out, /\n {2}--restart 01b {2}the project has working code: Stage 01b adopts it/);
  assert.match(refused.out, /\n {2}--restart 01 {3}the project has no working code: Stage 01 takes the earlier spec as the brief/);
  assert.match(refused.out, /\nCommit first: specs\/\.sdd\/ is replaced/);
  assert.deepEqual(snapshot(p.root), before, 'nothing was changed');

  // Only a stage that starts the pipeline is a place to start again.
  const wrong = p.upgrade('--restart', '02');
  assert.equal(wrong.code, 2, wrong.out);
  assert.match(wrong.out, /^upgrade --restart says where the project starts again:\n {2}--restart 01b/);
  assert.deepEqual(snapshot(p.root), before);

  const started = new Date().toISOString();
  const t = p.upgrade('--restart', '01b');
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /^Upgraded specs\/\.sdd: 2026\.09\.28-v2 → /);
  assert.ok(t.out.includes('  state started again: 05_development_swarm (lastCompletedStep=5) → Project Initialization (-1), next 01b_adoption: the project has working code: Stage 01b adopts it'), t.out);
  assert.doesNotMatch(t.out, /asks of this project/, 'no work passed under an older pipeline: nothing between two pipelines applies');
  for (const f of ENTRY_FILES) assert.equal(lf(p.read(f)), lf(ENTRY), f);
  assert.ok(!p.has('specs/.sdd/02_adversarial_swarm_analysis') && p.has('specs/.sdd/scripts/sdd.cjs') && p.has('specs/.sdd/01b_adoption/CONTEXT.md'), 'the pipeline is today\'s');
  assert.equal(p.read('specs/SPEC.md'), '# Spec written under v2\n', 'what the project wrote is where it was');

  const s = p.json('specs/.sdd/_config/sdd-state.json');
  assert.deepEqual([s.lastCompletedStep, s.stepName, s.projectType, s.instanceId], [-1, 'Project Initialization', 'backend-service', 'kept']);
  assert.ok(s.timestamp >= started, 'the stage begins now: a file written under the older pipeline is not a file of this stage');
  assert.match(s.notes, /^upgrade .*: started again at 01b_adoption; was 05_development_swarm \(lastCompletedStep=5\) under 2026\.09\.28-v2, a pipeline that kept no tools and no lock$/);

  // Adoption is the stage ahead, and every report says so.
  const st = p.sdd('status');
  assert.equal(st.code, 0, st.out);
  assert.match(st.out, /Next stage: 01b_adoption → read specs\/\.sdd\/01b_adoption\/CONTEXT\.md/);
  assert.match(p.sdd('transition', '--completed', '01b').out, /✓ adoption of an existing codebase/);
  assert.match(p.sdd('transition', '--completed', '01').out, /✓ pipeline start/, 'the other way to start is in order too');
  assert.match(p.sdd('transition', '--completed', '04').out, /✗ 04_writing_implementation_phases is out of order: lastCompletedStep=-1/);
  const rd = p.sdd('readiness').out;
  assert.match(rd, /path to a full \(frozen\) spec:\n {4}→ 01b: inventory of what the code does today → draft spec, decisions, gap register with the slicing plan\n {6}02: /);
  assert.doesNotMatch(rd, /spec frozen/);
  const j = JSON.parse(p.sdd('dashboard', '--json').out);
  assert.deepEqual([j.next.id, j.path.stages[0].id, j.path.stages.length], ['01b', '01b', 4]);

  const log = p.read(LOG);
  assert.match(log, /State file started again: 05_development_swarm \(lastCompletedStep=5\) → Project Initialization \(-1\), next 01b_adoption/);
  assert.match(log, /--restart 01b`\. No lock exists yet/);
  assert.ok(log.includes('## The project starts again at 01b_adoption\n'));
  // What it left is named file by file for the folders a freeze locks whole: nothing else tells an earlier file from a new one.
  assert.ok(log.includes('What the earlier pipeline left in `specs/` (as found by this upgrade):\n- `specs/SPEC.md`\n- `specs/DECISION_LOG.md`\n- `specs/contracts/`, 1 file(s): `openapi.yaml`\n- `specs/fixtures/`, 2 file(s): `api/create.json`, `golden.json`\n'), log.split('## The project starts again')[1].slice(0, 900));
  assert.match(log, /Any other one is read by nothing, and `sdd\.cjs check` names it from the first stage on \(`check --spec`\) until it is declared or taken out of those folders\. Before the freeze of Stage 04, every file listed above for those folders has been replaced or is gone\./);
  // And it does: the draft check of the project that started again names what the earlier pipeline left where a freeze would lock it.
  const draft = p.sdd('check', '--spec').out;
  assert.ok(draft.includes('⚠ specs/contracts/ holds 1 file and no manifest.json to declare it: openapi.yaml. Contracts are written in Stage 03, against the accepted prototype, and a file that is there before is an input to that stage.'), draft);
  assert.ok(draft.includes('⚠ specs/fixtures/ holds 2 files that nothing reads: api/create.json, golden.json.'), draft);
  assert.match(log, /The project has working code, so it is adopted \(`specs\/\.sdd\/01b_adoption\/CONTEXT\.md`\)/);
  assert.match(log, /`sdd\.cjs transition --completed 01` is in order from this state as well/);
  assert.ok(log.includes('## What this pipeline asks that the previous one did not\n- nothing to carry over: the project starts again'));
  assert.match(log, /SDD status[\s\S]*Next stage: 01b_adoption/, 'the status kept in the log is of the new state');
});

test('no tools, --restart 01: the earlier spec is the brief and the project starts at Stage 01', () => {
  const p = older('2026.05.28');
  p.write('specs/SPEC.md', '# Spec written under v1\n');
  p.state({ lastCompletedStep: 4, stepName: '04_writing_implementation_phases', projectType: 'backend-service' });
  assert.equal(p.upgrade().code, 2);
  const t = p.upgrade('--restart', '01');
  assert.equal(t.code, 0, t.out);
  assert.ok(t.out.includes('  state started again: 04_writing_implementation_phases (lastCompletedStep=4) → Project Initialization (0), next 01_brainstorming: the project has no working code'), t.out);
  const s = p.json('specs/.sdd/_config/sdd-state.json');
  assert.deepEqual([s.lastCompletedStep, s.stepName], [0, 'Project Initialization']);
  assert.match(p.sdd('status').out, /Next stage: 01_brainstorming /);
  assert.match(p.sdd('transition', '--completed', '01b').out, /✓ adoption of an existing codebase/);
  const log = p.read(LOG);
  assert.ok(log.includes('## The project starts again at 01_brainstorming\n'));
  assert.match(log, /The project has no working code, so the earlier spec is the brief, not the spec \(`specs\/\.sdd\/01_brainstorming\/CONTEXT\.md`, Process step 1\)/);
  assert.match(log, /`sdd\.cjs transition --completed 01b` is in order from this state as well/);
});

test('no tools, state before Stage 04: upgraded as it stands, with the stage names mapped; --restart is there for whoever wants it', () => {
  // The brief, the contracts or the wireframes of a pipeline without a prototype: Stage 01 complete, the prototype is next.
  for (const [version, state, name, ahead] of [
    ['2026.09.28-v2', { lastCompletedStep: 2, stepName: '02_adversarial_swarm_analysis' }, '01_brainstorming', '02_prototype'],
    ['2026.05.28', { lastCompletedStep: 1, stepName: '01_brainstorming' }, '01_brainstorming', '02_prototype'],
    ['2026.05.27', { lastCompletedStep: 0, stepName: 'Project Initialization' }, 'Project Initialization', '01_brainstorming'],
  ]) {
    const p = older(version);
    p.state({ ...state, projectType: 'backend-service' });
    const t = p.upgrade();
    assert.equal(t.code, 0, `${version}: ${t.out}`);
    assert.equal(p.json('specs/.sdd/_config/sdd-state.json').stepName, name, version);
    assert.match(p.sdd('status').out, new RegExp(`Next stage: ${ahead} `), version);
    assert.match(t.out, /asks of this project \(\d+\): /, `${version}: a state that carries over is told what changed`);
  }
  // A v2 project that had adopted existing code and stands before Stage 04 may still start again at 01b.
  const p = older('2026.09.28-v2');
  p.state({ lastCompletedStep: 2, stepName: '02_adversarial_swarm_analysis', projectType: 'backend-service' });
  const t = p.upgrade('--restart', '01b');
  assert.equal(t.code, 0, t.out);
  assert.equal(p.json('specs/.sdd/_config/sdd-state.json').lastCompletedStep, -1);
  // No state file at all: nothing to carry, nothing to start again from. The upgrade is an install.
  const fresh = older('2026.09.28-v2');
  const tf = fresh.upgrade();
  assert.equal(tf.code, 0, tf.out);
  assert.ok(!fresh.has('specs/.sdd/_config/sdd-state.json'));
  assert.match(fresh.sdd('status').out, /lastCompletedStep=0 \(Project Initialization\)[\s\S]*Next stage: 01_brainstorming /);
});

test('--restart is refused where the state carries over: a pipeline that had the tools, or no pipeline at all', () => {
  const p = older('2026.10.18-v3.3-prototype-first');
  p.state({ lastCompletedStep: 3, stepName: '03p_prototype', projectType: 'backend-service' });
  const before = snapshot(p.root);
  const t = p.upgrade('--restart', '01b');
  assert.equal(t.code, 2, t.out);
  assert.match(t.out, /^upgrade --restart is for a project whose pipeline kept no tools \(before v3\.0\)\. This one \(2026\.10\.18-v3\.3-prototype-first\) has them: its state carries over, and so does a lock\. Run the upgrade without --restart\./);
  assert.deepEqual(snapshot(p.root), before, 'nothing was changed');

  const empty = tmp('sdd-empty-');
  const r = spawnSync(process.execPath, [SDD, 'upgrade', '--from', TEMPLATE, '--restart', '01', '--root', empty], { encoding: 'utf8' });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /has no specs\/\.sdd: there is nothing to start again\. Run the upgrade without --restart\./);
  assert.deepEqual(fs.readdirSync(empty), []);
});
