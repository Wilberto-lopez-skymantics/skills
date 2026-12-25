#!/usr/bin/env node
/**
 * The proof build: the workspace `sdd.cjs export` writes for the second build of an L2 comparison. Its code is
 * compared with the first build and never shipped, so Stage 05 there is the Decision Inventory, the build and the
 * oracle loop: no Red Team pass, no README, no reconciliation, and no stage after it. Black-box: the real CLI with
 * --root against throwaway projects made from the example. The last test runs the real `oracle.cjs diff` between
 * two instances of the reference build (tests/reference/), with the proof workspace as --b-root.
 * Lives outside specs/ so projects created from the template do not copy it.
 *
 *   node --test tests/*.test.cjs
 *
 * What this cannot test is the builder: that a fresh session leaves out the Red Team pass and the README is what
 * the Stage 05 contract tells it (§Proof build). The tests cover what the tool asks for, refuses and reports.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { prepare } = require('./reference/harness.cjs');

const TEMPLATE = path.resolve(__dirname, '..');
const SDD = path.join(TEMPLATE, 'specs/.sdd/scripts/sdd.cjs');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');
const L = require(path.join(TEMPLATE, 'specs/.sdd/scripts/sdd-lib.cjs'));
const STATE = 'specs/.sdd/_config/sdd-state.json';
const INVENTORY = 'specs/logs/05-decisions.md';
const PLAN = 'specs/IMPLEMENTATION_PHASES.md';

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

/** A workspace: its files, and the real CLI on it. */
function workspace(root) {
  const at = rel => path.join(root, rel);
  const write = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
  return {
    root,
    at,
    write,
    exists: rel => fs.existsSync(at(rel)),
    read: rel => fs.readFileSync(at(rel), 'utf8'),
    json: rel => JSON.parse(fs.readFileSync(at(rel), 'utf8')),
    state: s => write(STATE, JSON.stringify(s)),
    sdd: (...args) => {
      const r = spawnSync(process.execPath, [SDD, ...args, '--root', root], { encoding: 'utf8' });
      return { code: r.status, out: r.stdout + r.stderr };
    },
  };
}

const pipeline = w => fs.cpSync(path.join(TEMPLATE, 'specs/.sdd'), w.at('specs/.sdd'), { recursive: true, filter: f => !/sdd-state\.json$/.test(f) });
// A freeze is of a page: `sdd.cjs preview` writes it first (freeze-preview.test.cjs).
const freeze = w => { const pv = w.sdd('preview'); assert.equal(pv.code, 0, pv.out); const r = w.sdd('freeze', '--reason', 'test', '--approved-by', 'tester'); assert.equal(r.code, 0, r.out); };

/** The main workspace: the example with the template's pipeline, frozen. With `ui`, a fullstack app with one frozen UI spec. */
function main({ ui = false } = {}) {
  const w = workspace(tmp('sdd-main-'));
  fs.cpSync(EXAMPLE, w.at('specs'), { recursive: true });
  pipeline(w);
  if (ui) {
    const m = w.json('specs/contracts/manifest.json');
    w.write('specs/contracts/manifest.json', JSON.stringify({ ...m, projectType: 'fullstack-app', interfaces: ['http', 'browser'], notApplicable: { storage: 'no object storage in this slice' } }));
    w.write('specs/DESIGN.md', '# Design\n\n## Approved Wireframes\n- [notes](wireframes/notes.html)\n');
    w.write('specs/fixtures/ui/playwright.config.ts', 'export default { retries: 0 };\n');
    w.write('specs/fixtures/ui/notes.spec.ts', '// covers: screen:notes\n');
  }
  w.state({ projectType: ui ? 'fullstack-app' : 'backend-service', lastCompletedStep: 3, stepName: '03_hardening' });
  freeze(w);
  return w;
}

/** The workspace `sdd.cjs export` writes from `a`, with what the command said. */
function exported(a) {
  const dir = path.join(tmp('sdd-proof-'), 'eqb');
  const e = a.sdd('export', dir);
  assert.equal(e.code, 0, e.out);
  return Object.assign(workspace(dir), { said: e.out });
}

/** The report `oracle.cjs run` writes when every graded case passes on the workspace's lock. */
function greenRun(w) {
  const results = L.loadCases(L.projectPaths(w.root)).cases.filter(c => !c.probe).map(c => ({ id: c.id, title: c.title, suite: c.suite, phase: c.phase, status: 'pass', failures: [] }));
  w.write('specs/logs/oracle/run-default.json', JSON.stringify({
    tool: 'sdd-oracle', mode: 'run', target: 'default', lockHash: w.json('specs/spec.lock.json').hash, lockValid: true, filtered: false, finishedAt: new Date().toISOString(),
    total: results.length, passed: results.length, failed: 0, errored: 0, results,
  }));
}
/** A new file time on a file left as it is: what a save without a change, a checkout or a copy gives it. No gate reads it. */
const touch = (w, rel) => fs.utimesSync(w.at(rel), new Date(), new Date(Date.now() + 2000));
/** The report of a UI run as the JSON reporter of Playwright writes it. `began`: when the run started, by default later than any moment the tools recorded so far. */
function greenUi(w, began = new Date(Date.now() + 2000)) {
  w.write('specs/logs/ui-e2e.json', JSON.stringify({ suites: [{ file: 'notes.spec.ts' }], stats: { startTime: began.toISOString(), duration: 1200, expected: 2, unexpected: 0, flaky: 0 } }));
}
/** The Decision Inventory of a build; `run` is its start command (null: none). */
function inventory(w, run = 'node src/server.js') {
  w.write(INVENTORY, `# Decision Inventory\n${run ? `**Run:** ${run}\n` : ''}\n| Decision | Pinned by |\n|---|---|\n| 201 with Location on create | SPEC §5.1 |\n`);
}
const complete = w => w.sdd('transition', '--completed', '05');
const gateLines = out => (out.match(/^ {2}[✓✗] /gm) || []).length;
const unchecked = w => (w.read(PLAN).match(/^- \[ \]/gm) || []).length;

test('export marks the workspace as a proof build: Stage 05 there asks for the lock, the green run and the inventory with its start command', () => {
  const a = main();
  const b = exported(a);
  assert.match(b.said, /It is a proof build: the Decision Inventory, the build and the oracle loop, complete after Stage 05 \(05_development_swarm\/CONTEXT\.md §Proof build\)/);
  assert.doesNotMatch(b.said, /is now a proof build/);
  const s = b.json(STATE);
  assert.deepEqual([s.proofBuild, s.lastCompletedStep, s.stepName], [true, 4, '04_writing_implementation_phases']);
  assert.match(s.notes, /^Proof build \(build B\) exported from lock v1 \([0-9a-f]{12}\)\. Build with Stage 05 using ONLY these files\.$/);
  assert.equal(a.json(STATE).proofBuild, undefined, 'the main workspace is not marked');
  assert.equal(b.sdd('verify').code, 0, 'the mark is outside the lock');
  // the export is the start of the one stage of that workspace: it keeps what the working files say there, which is nothing yet
  assert.equal(s.working.at, s.timestamp);
  assert.equal(s.working.files[INVENTORY], null);
  assert.equal(Object.keys(s.working.files).length, 12);
  assert.equal(a.json(STATE).working, undefined, 'the main workspace keeps it in the row of each transition');

  // what the fresh session is told, by the copy of the tool it was given
  const own = spawnSync(process.execPath, [b.at('specs/.sdd/scripts/sdd.cjs'), 'status'], { encoding: 'utf8', cwd: b.root });
  assert.equal(own.status, 0, own.stdout + own.stderr);
  assert.match(own.stdout, /build:  proof build \(build B: compared with the first build, never shipped\)\. Stage 05 is its only stage: Decision Inventory, build, oracle loop \(05_development_swarm\/CONTEXT\.md §Proof build\)/);
  const fresh = b.sdd('status').out;
  assert.match(fresh, /Next stage: 05_development_swarm/);
  assert.match(fresh, /✗ no oracle run on target "default"/);
  assert.match(fresh, /✗ missing specs\/logs\/05-decisions\.md \(the Decision Inventory of this build, written before its code\)/);
  assert.match(fresh, /✓ proof build: no Red Team pass, README or reconciliation is asked for here, and no Stage 06 or 07 follows \(05_development_swarm\/CONTEXT\.md §Proof build\)/);
  assert.doesNotMatch(fresh, /dev-swarm-reconciliation/);

  // the first build owes its Stage 05 in full
  a.state({ projectType: 'backend-service', lastCompletedStep: 4, stepName: '04_writing_implementation_phases' });
  const first = a.sdd('status').out;
  assert.match(first, /✗ missing specs\/dev-swarm-reconciliation\.md \(Stage 05 reconciliation\)/);
  assert.doesNotMatch(first, /proof build|05-decisions/);

  greenRun(b);
  const ticked = b.sdd('phases', '--tick');
  assert.equal(ticked.code, 0, ticked.out);
  assert.match(ticked.out, /Every phase is green\. A proof build owes nothing more than its Decision Inventory with the start command \(specs\/logs\/05-decisions\.md\)/);
  assert.equal(unchecked(b), 0);

  // an inventory that does not say how the build is started: a sentence about running it is not the line
  inventory(b, null);
  b.write(INVENTORY, `${b.read(INVENTORY)}\nRunning the build is described nowhere else.\n`);
  const silent = complete(b);
  assert.equal(silent.code, 1);
  assert.match(silent.out, /✓ oracle run on "default": \d+\/\d+ passed against lock/);
  assert.match(silent.out, /✗ specs\/logs\/05-decisions\.md: add a "\*\*Run:\*\* <start command>" line \(a proof build writes no README: the main workspace starts this build with that line for oracle\.cjs diff\)/);

  inventory(b);
  const done = complete(b);
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /✓ specs\/logs\/05-decisions\.md updated this stage; start command recorded \(node src\/server\.js\)/);
  assert.match(done.out, /✓ 05_development_swarm complete → lastCompletedStep=6\. Completed 05_development_swarm; proof build complete \(compared from the main workspace: no Stage 06 or 07 here\)/);
  assert.match(done.out, /Proof build complete\. Nothing else runs in this workspace: the main one compares this build with its own \(07_verification_before_completion\/CONTEXT\.md §L2\)\./);
  assert.match(done.out, /start it with: {2}node src\/server\.js {3}— with the graded configuration \(oracle\.cjs env\), on storage of its own/);
  assert.ok(done.out.includes(`node specs/.sdd/scripts/oracle.cjs diff --a a --b b --b-root ${b.root}`), done.out);
  assert.match(done.out, /gaps it raised: none \(no specs\/changes\/SCR-\*\.md\)/);
  assert.doesNotMatch(done.out, /diff-ui/, 'no browser interface, no UI comparison');
  assert.ok(!b.exists('specs/dev-swarm-reconciliation.md') && !b.exists('README.md'), 'neither was asked for');
  const row = JSON.parse(b.read('specs/logs/transitions.jsonl').trim().split('\n').pop());
  assert.deepEqual([row.completed, row.lastCompletedStep], ['05_development_swarm', 6]);
  // What the second build took is the figure the main workspace cannot give: the stage began when `export` wrote this
  // workspace, and the transition names that moment.
  assert.equal(s.stageOpenedAt, s.timestamp, 'a fresh export opens the stage');
  assert.equal(row.since, s.stageOpenedAt);
  assert.deepEqual(row.metrics.oracle, {}, 'the run report of this test was written by hand, not by the oracle');
  const took = b.sdd('metrics').out;
  assert.match(took, /\n\d{4}-\d\d-\d\d {2}05_development_swarm {2}(?:\d+s|\d+m(?: \d+s)?) +0s +0 +0 /);
  assert.match(took, /\nelapsed = wall-clock time from the export that opened the stage in this workspace to its transition, waiting included \(/);
  assert.equal(b.json(STATE).proofBuild, true, 'a transition keeps the mark');

  const after = b.sdd('status').out;
  assert.match(after, /Proof build complete\./);
  assert.doesNotMatch(after, /Next stage|Pipeline complete/);

  // the stage run once more would end a stage that began at this transition, whose row kept what the inventory says:
  // what the export kept in the state file (nothing was there yet) is of the stage before, and is read no more
  assert.equal(b.json(STATE).working.files[INVENTORY], null);
  assert.notEqual(b.json(STATE).working.at, b.json(STATE).timestamp);
  touch(b, INVENTORY);
  const twice = complete(b);
  assert.equal(twice.code, 1, twice.out);
  assert.match(twice.out, /✓ re-running 05_development_swarm/);
  assert.match(twice.out, /✗ specs\/logs\/05-decisions\.md was not updated during this stage: it says what it said when the stage began/);
});

test('a finished proof build has no next stage, for a UI project too, and says what the main workspace takes over', () => {
  const a = main({ ui: true });
  const b = exported(a);
  greenRun(b);
  greenUi(b);
  inventory(b, 'docker compose up -d');
  for (const n of ['001', '002', '003', '004', '005']) b.write(`specs/changes/SCR-${n}.md`, `# SCR-${n}: a decision the frozen set does not make\n`);
  b.write('specs/changes/SCR-001/cases.json', '{"suite":"scr","cases":[]}\n'); // the cases of a draft: not a draft of their own
  b.write('specs/changes/notes.md', 'not a change request\n');
  const done = complete(b);
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /✓ UI specs: 2 passed, 0 failed, 0 flaky/);
  assert.match(done.out, /✓ 05_development_swarm complete → lastCompletedStep=5\./);
  assert.match(done.out, /start it with: {2}docker compose up -d /);
  assert.match(done.out, /gaps it raised: 5 Spec Change Request draft\(s\) in specs\/changes\/ \(SCR-001\.md, SCR-002\.md, SCR-003\.md, SCR-004\.md, …\) → Stage 00 in the main workspace, never here/);
  assert.ok(done.out.includes(`node specs/.sdd/scripts/oracle.cjs diff-ui --a <observations of build A> --b <observations of this build> --b-root ${b.root}`), done.out);

  const status = b.sdd('status').out;
  assert.match(status, /Proof build complete\./);
  assert.doesNotMatch(status, /Next stage/);
  // the same project, as the first build, goes on to the visual acceptance
  a.state({ projectType: 'fullstack-app', lastCompletedStep: 5, stepName: '05_development_swarm' });
  assert.match(a.sdd('status').out, /Next stage: 06_visual_acceptance_testing/);

  // the stages that would follow are refused for one reason, without the list of what they would ask for
  for (const [stage, name] of [['06', '06_visual_acceptance_testing'], ['07', '07_verification_before_completion']]) {
    const r = b.sdd('transition', '--completed', stage);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`✗ ${name} does not run in a proof build, whose only stage is 05 \\(05_development_swarm/CONTEXT\\.md §Proof build\\): the visual acceptance and the certification are the main workspace's, which compares this build with its own \\(oracle\\.cjs diff --b-root\\)`));
    assert.equal(gateLines(r.out), 1, r.out);
    assert.doesNotMatch(r.out, /vat-checklist|VAT_REPORT|EQUIVALENCE_REPORT|oracle repeat/);
  }
  assert.equal(b.json(STATE).lastCompletedStep, 5, 'a refusal changes nothing');

  // the page and the report that list the spec stages do not list them as work missing here
  const page = b.sdd('dashboard');
  assert.equal(page.code, 0, page.out);
  assert.match(page.out, /proof build complete/);
  const html = b.read('specs/logs/dashboard.html');
  assert.match(html, /<b>Proof build complete\.<\/b>/);
  assert.match(html, /They ran in the main workspace: this proof build holds a copy of what was frozen there\./);
  assert.doesNotMatch(html, /Visual acceptance|Certification/, 'no stage after the build');
  assert.equal(a.sdd('dashboard').code, 0);
  assert.match(a.read('specs/logs/dashboard.html'), /Visual acceptance[\s\S]*Certification/, 'the first build has both');
  const ready = b.sdd('readiness');
  assert.equal(ready.code, 0, ready.out);
  assert.match(ready.out, /this workspace is a proof build: its frozen set is a copy of what the main workspace froze, so nothing is made ready for a freeze here/);
  assert.doesNotMatch(ready.out, /✗/);
});

test('the frozen set of a proof build is a copy: Stage 00, a freeze and every other stage are refused there, and --update brings it to the lock', () => {
  const a = main();
  const b = exported(a);
  greenRun(b);
  assert.equal(b.sdd('phases', '--tick').code, 0);
  inventory(b);
  b.write('src/server.js', '// the code of build B\n');
  assert.equal(complete(b).code, 0);

  const scr = b.sdd('transition', '--completed', '00', '--resume', '05');
  assert.equal(scr.code, 1, scr.out);
  assert.match(scr.out, /✗ 00_backprop does not run in a proof build, whose only stage is 05 \(05_development_swarm\/CONTEXT\.md §Proof build\): a gap, or a case believed wrong, is written here as specs\/changes\/SCR-NNN\.md and goes through Stage 00 in the main workspace\. `sdd\.cjs export <this workspace> --update` there brings this copy to a new lock/);
  assert.equal(gateLines(scr.out), 1, scr.out);
  const other = b.sdd('transition', '--completed', '01', '--override', 'DEC001');
  assert.equal(other.code, 1, 'no override lifts it');
  assert.match(other.out, /✗ 01_brainstorming does not run in a proof build, .*: the spec is written, hardened and frozen in the main workspace/);
  const refused = b.sdd('freeze', '--reason', 'test', '--approved-by', 'tester');
  assert.equal(refused.code, 2, refused.out);
  assert.match(refused.out, /freeze refused: this workspace is a proof build \(05_development_swarm\/CONTEXT\.md §Proof build\)\. Its frozen set is a copy: a change to the spec is made and approved in the main workspace \(Stage 00 there\)/);
  assert.equal(b.json(STATE).lastCompletedStep, 6, 'a refusal changes nothing');

  // a frozen file changed in the copy: said, never frozen here, restored from the main workspace
  const lock = b.read('specs/spec.lock.json');
  b.write('specs/SPEC.md', `${b.read('specs/SPEC.md')}\nA sentence the builder added.\n`);
  const changed = b.sdd('status').out;
  assert.match(changed, /lock:\s+v1 [0-9a-f]{12} — MODIFIED \(spec files: 1 changed/);
  assert.match(changed, /the frozen set of a proof build is a copy, never frozen here: `sdd\.cjs export .+ --update` in the main workspace restores it/);
  assert.doesNotMatch(changed, /asks:|Re-freeze/, 'no approval is ahead in a proof build');
  assert.equal(b.sdd('freeze', '--reason', 'test', '--approved-by', 'tester').code, 2);
  assert.equal(b.read('specs/spec.lock.json'), lock, 'the lock of the copy is as exported');

  const again = a.sdd('export', b.root, '--update');
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /Resynced \d+ frozen file\(s\)/);
  assert.doesNotMatch(again.out, /is now a proof build/, 'it was one already');
  assert.equal(b.read('specs/SPEC.md'), a.read('specs/SPEC.md'));
  assert.equal(b.sdd('verify').code, 0);
  const s = b.json(STATE);
  assert.deepEqual([s.proofBuild, s.lastCompletedStep], [true, 4]);
  assert.match(s.notes, /^Proof build \(build B\) resynced to lock v1 /);
  assert.equal(s.stageOpenedAt, s.timestamp, 'the build was finished: the resync opens its stage again, from now');
  assert.ok(b.exists('src/server.js'), 'the code of build B is never touched');
  assert.equal(unchecked(b), 0, 'tasks whose text is unchanged stay checked');
  // the stage is open again for what changed, and the resync kept what the inventory says: as it stands it is not of
  // this stage, whatever the time of its file
  assert.equal(s.working.at, s.timestamp);
  assert.match(s.working.files[INVENTORY], /^[0-9a-f]{64}$/);
  touch(b, INVENTORY);
  const open = b.sdd('status').out;
  assert.match(open, /Next stage: 05_development_swarm/);
  assert.match(open, /✗ specs\/logs\/05-decisions\.md was not updated during this stage: it says what it said when the stage began \(\S+\)\. Saving it again is no update; a stage that adds nothing to it says so there, in a line with its date and what it follows$/m);
  const asItWas = b.read(INVENTORY);
  b.write(INVENTORY, `${asItWas}\nResynced to the lock of ${s.timestamp.slice(0, 10)}: no decision of this build changes.\n`);
  assert.match(b.sdd('status').out, /✓ specs\/logs\/05-decisions\.md updated this stage; start command recorded \(node src\/server\.js\)/);
  b.write(INVENTORY, asItWas);

  // the pipeline of the copy changed (an upgrade run in the wrong workspace): the same answer, and no re-freeze is suggested
  const routing = 'specs/.sdd/WORKSPACE_ROUTING.md';
  b.write(routing, b.read(routing).replace(/<!-- version: .*? -->/, '<!-- version: 2026.12.31-test -->'));
  const pinned = b.sdd('status').out;
  assert.match(pinned, /MODIFIED \(pipeline only\)/);
  assert.match(pinned, /pipeline \S+ → 2026\.12\.31-test/);
  assert.doesNotMatch(pinned, /Re-freeze|asks:/);
  assert.match(pinned, /the frozen set of a proof build is a copy, never frozen here/);

  // a change request applied in the main workspace: the copy follows the new lock, and its run on the old one no longer counts
  a.write('specs/SPEC.md', `${a.read('specs/SPEC.md')}\n<!-- clarified by SCR-001 -->\n`);
  freeze(a);
  assert.equal(a.json('specs/spec.lock.json').lockVersion, 2);
  assert.equal(a.sdd('export', b.root, '--update').code, 0);
  assert.equal(b.sdd('verify').code, 0, 'the pipeline of the copy is the main workspace\'s again');
  // the build was not finished this time: its stage began at the earlier resync, and the time it took is counted from there
  assert.deepEqual([b.json(STATE).stageOpenedAt, b.json(STATE).timestamp > s.timestamp], [s.stageOpenedAt, true]);
  assert.equal(b.json('specs/spec.lock.json').hash, a.json('specs/spec.lock.json').hash);
  assert.match(b.sdd('status').out, /✗ latest oracle run on "default" was not made against the current, intact lock; re-run/);

  // a workspace exported before the mark existed owes the whole stage until its next resync
  const { proofBuild, ...old } = b.json(STATE);
  assert.equal(proofBuild, true);
  b.state(old);
  const before = b.sdd('status').out;
  assert.doesNotMatch(before, /proof build/);
  assert.match(before, /✗ missing specs\/dev-swarm-reconciliation\.md \(Stage 05 reconciliation\)/);
  const marked = a.sdd('export', b.root, '--update');
  assert.equal(marked.code, 0, marked.out);
  assert.match(marked.out, /That workspace is now a proof build: its Stage 05 no longer asks for the reconciliation and nothing follows it; it asks for a "\*\*Run:\*\* <start command>" line in specs\/logs\/05-decisions\.md\./);
  assert.equal(b.json(STATE).proofBuild, true);
});

test('oracle.cjs diff and the L2 gate read a proof workspace as they read every exported one', async () => {
  const h = await prepare({ a: {}, b: { dialect: 'alt' } });
  try {
    // the first build: an L2 project whose targets `a` and `b` are two instances of the reference build
    const a = workspace(h.root);
    pipeline(a);
    a.write('specs/contracts/manifest.json', JSON.stringify({ ...a.json('specs/contracts/manifest.json'), equivalenceTarget: 2 }));
    a.state({ projectType: 'backend-service', lastCompletedStep: 3, stepName: '03_hardening' });
    freeze(a);
    const lock = a.json('specs/spec.lock.json');

    const b = exported(a);
    greenRun(b);
    inventory(b);
    assert.equal(complete(b).code, 0);
    assert.equal(b.json('specs/spec.lock.json').hash, lock.hash);

    // the comparison, as Stage 07 §L2 runs it: bound to the lock of build B's workspace, whatever else that workspace holds
    const some = h.cases.filter(c => !c.probe).slice(0, 2).map(c => c.id).join(',');
    const d = await h.oracle('diff', '--a', 'a', '--b', 'b', '--b-root', b.root, '--case', some);
    assert.equal(d.code, 0, d.out);
    const report = h.report('diff-a-b');
    assert.equal(path.resolve(report.bRoot), path.resolve(b.root));
    assert.deepEqual([report.lockHash, report.lockValid, report.bLockHash, report.bLockValid], [lock.hash, true, lock.hash, true]);
    assert.deepEqual([report.filtered, report.divergentCases, report.errored], [true, 0, 0]);

    // the gate of the first build's Stage 07
    a.state({ projectType: 'backend-service', lastCompletedStep: 6, stepName: '05_development_swarm', timestamp: '2026-01-01T00:00:00Z' });
    const gate = () => a.sdd('transition', '--completed', '07').out;
    assert.match(gate(), /✗ oracle diff was filtered; run it unfiltered/);
    // The whole comparison takes over a minute on the reference build. The gate reads the report: here the one
    // the tool just wrote, as it reads when no case was left out.
    const whole = () => a.write('specs/logs/oracle/diff-a-b.json', JSON.stringify({ ...h.report('diff-a-b'), filtered: false, totalCases: h.cases.length }));
    whole();
    assert.match(gate(), /✓ oracle diff a vs b: \d+ observation\(s\), zero divergences/);

    // a frozen file changed in build B's copy: the comparison records it and the gate refuses, as before
    b.write('specs/SPEC.md', `${b.read('specs/SPEC.md')}\nA sentence the builder added.\n`);
    const d2 = await h.oracle('diff', '--a', 'a', '--b', 'b', '--b-root', b.root, '--case', some);
    assert.equal(d2.code, 0, d2.out);
    assert.deepEqual([h.report('diff-a-b').bLockHash, h.report('diff-a-b').bLockValid], [lock.hash, false]);
    whole();
    assert.match(gate(), /✗ oracle diff: build B's workspace \(--b-root\) is not on the same intact lock \(B [0-9a-f]{12}\); re-export and rebuild B/);
  } finally {
    await h.close();
  }
});
