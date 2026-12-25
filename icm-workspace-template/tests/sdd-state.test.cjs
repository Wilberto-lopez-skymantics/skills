#!/usr/bin/env node
/**
 * Regression tests for sdd.cjs pipeline state: stage order, Stage 00 resume, slice cap, swarm round count.
 * Black-box: each test runs the real CLI with --root against a throwaway project.
 * Lives outside specs/ so projects created from the template do not copy it.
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

const TEMPLATE = path.resolve(__dirname, '..');
const SDD = path.join(TEMPLATE, 'specs/.sdd/scripts/sdd.cjs');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');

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

/** A throwaway project; with `example`, its specs/ is the notes-service frozen set (sdd.cjs check passes). */
function project({ example = false } = {}) {
  const root = tmp('sdd-test-');
  const specs = path.join(root, 'specs');
  if (example) fs.cpSync(EXAMPLE, specs, { recursive: true });
  fs.mkdirSync(path.join(specs, '.sdd/_config'), { recursive: true });
  fs.mkdirSync(path.join(specs, 'logs'), { recursive: true });
  const at = rel => path.join(root, rel);
  return {
    root,
    at,
    write: (rel, text) => fs.writeFileSync(at(rel), text),
    read: rel => fs.readFileSync(at(rel), 'utf8'),
    json: rel => JSON.parse(fs.readFileSync(at(rel), 'utf8')),
    state: s => fs.writeFileSync(at('specs/.sdd/_config/sdd-state.json'), JSON.stringify({ projectType: 'backend-service', ...s })),
    sdd: (...args) => {
      const r = spawnSync(process.execPath, [SDD, ...args, '--root', root], { encoding: 'utf8' });
      return { code: r.status, out: r.stdout + r.stderr };
    },
  };
}

// A freeze is of a page: `sdd.cjs preview` writes it first (freeze-preview.test.cjs).
const freeze = p => { const pv = p.sdd('preview'); assert.equal(pv.code, 0, pv.out); assert.equal(p.sdd('freeze', '--reason', 'test', '--approved-by', 'tester').code, 0); };
/** Copy the template's pipeline (specs/.sdd) into the project so the lock pins a real version. */
const withPipeline = p => { fs.cpSync(path.join(TEMPLATE, 'specs/.sdd'), p.at('specs/.sdd'), { recursive: true, filter: f => !/sdd-state\.json$/.test(f) }); return p; };
const bumpPipeline = (p, version) => p.write('specs/.sdd/WORKSPACE_ROUTING.md', p.read('specs/.sdd/WORKSPACE_ROUTING.md').replace(/<!-- version: .*? -->/, `<!-- version: ${version} -->`));
const swarmLog = n => Array.from({ length: n }, (_, i) => `## 🔄 Iteration ${i + 1} (round ${i + 1} of max 3 — full)\n`).join('\n');

// ---------- A1: Stage 00 resume and stage order ----------

test('A1: Stage 00 --resume 04 leads to Stage 04, not back to the prototype', () => {
  const p = project({ example: true });
  freeze(p);
  p.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  p.write('specs/backprop-log.md', '## SCR-001\n');
  const t = p.sdd('transition', '--completed', '00', '--resume', '04');
  assert.equal(t.code, 0, t.out);
  assert.equal(p.json('specs/.sdd/_config/sdd-state.json').lastCompletedStep, 3);
  assert.match(p.sdd('status').out, /Next stage: 04_writing_implementation_phases/);
  assert.match(p.sdd('transition', '--completed', '04').out, /✓ resuming after Stage 00/);
});

test('A1: Stage 00 --resume 02 reworks the prototype; --resume 03 re-hardens', () => {
  const p = project({ example: true });
  freeze(p);
  p.write('specs/backprop-log.md', '## SCR-001\n');
  p.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  assert.equal(p.sdd('transition', '--completed', '00', '--resume', '02').code, 0);
  assert.match(p.sdd('status').out, /Next stage: 02_prototype/);
  p.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  assert.equal(p.sdd('transition', '--completed', '00', '--resume', '03').code, 0);
  assert.match(p.sdd('status').out, /Next stage: 03_hardening/);
});

test('A1: Stage 04 is out of order before hardening', () => {
  const p = project({ example: true });
  p.state({ lastCompletedStep: 2, stepName: '02_prototype' });
  assert.match(p.sdd('status').out, /Next stage: 03_hardening/);
  assert.match(p.sdd('transition', '--completed', '04').out, /✗ 04_writing_implementation_phases is out of order: lastCompletedStep=2/);
});

test('A1: --resume accepts only 01|01b|02|03|04|05', () => {
  const p = project({ example: true });
  for (const target of ['06', '00', '07']) {
    const t = p.sdd('transition', '--completed', '00', '--resume', target);
    assert.notEqual(t.code, 0);
    assert.match(t.out, /is not a resume target: use one of 01\|01b\|02\|03\|04\|05/);
  }
  assert.equal(p.sdd('transition', '--completed', '00', '--resume', '03p').code, 2, 'the old 03p stage id is gone');
});

test('A1: every project type goes 01 → 02 prototype → 03 hardening → 04', () => {
  const p = project({ example: true });
  p.state({ lastCompletedStep: 1, stepName: '01_brainstorming' });
  assert.match(p.sdd('status').out, /Next stage: 02_prototype/);
  assert.match(p.sdd('transition', '--completed', '02').out, /✓ prototype of the slice brief/);
  assert.match(p.sdd('transition', '--completed', '03').out, /✗ 03_hardening is out of order/);
  p.state({ lastCompletedStep: 1, stepName: '01b_adoption' });
  assert.match(p.sdd('transition', '--completed', '02').out, /✓ walkthrough of the adopted system as the prototype/);
  assert.match(p.sdd('transition', '--completed', '04').out, /✗ 04_writing_implementation_phases is out of order/, 'no freeze-as-is shortcut: an adopted codebase still goes through 02 and 03');
});

test('01b: inventory + draft — the same gates as 01 (draft sections, interview log, placeholders allowed), then 02 is the walkthrough', () => {
  const p = project({ example: true });
  fs.rmSync(p.at('specs/contracts'), { recursive: true });
  fs.rmSync(p.at('specs/logs/01-interview.md'));
  p.state({ lastCompletedStep: -1, stepName: 'Pending Adoption' });
  assert.match(p.sdd('status').out, /Next stage: 01b_adoption/);
  p.write('specs/SPEC.md', p.read('specs/SPEC.md').replace('## 13. Limits & Non-Functional', '## 13. Limits & Non-Functional\nTBD — Stage 03\n'));
  let t = p.sdd('transition', '--completed', '01b', '--project-type', 'backend-service');
  assert.equal(t.code, 1);
  assert.match(t.out, /✓ adoption of an existing codebase/);
  assert.match(t.out, /✓ SPEC.md draft: §0, §1, §3, §4, §5 filled \(placeholders elsewhere are allowed until Stage 03\)/);
  assert.match(t.out, /✗ missing specs\/logs\/01-interview.md \(one row per question asked\)/);
  p.write('specs/logs/01-interview.md', '# Interview\n| # | Question | Answer | Recorded in |\n|---|---|---|---|\n| 1 | Is the published state intended to be terminal? | Yes | DEC002 |\n');
  t = p.sdd('transition', '--completed', '01b', '--project-type', 'backend-service');
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /✓ specs\/logs\/01-interview.md: 1 question\(s\) \(budget 12\)/);
  assert.match(p.sdd('status').out, /Next stage: 02_prototype/);
});

// ---------- A2: slice cap counts the slice, not the whole contract ----------

test('A2: first slice counts every declared outcome', () => {
  const p = project({ example: true });
  assert.match(p.sdd('readiness').out, /slice:\s+30 new declared outcome\(s\) \(cap 150\); 30 in total/);
});

test('A2: freeze records outcomes; the next slice counts only new ones', () => {
  const p = project({ example: true });
  freeze(p);
  const lock = p.json('specs/spec.lock.json');
  assert.equal(lock.outcomes.length, 30);
  assert.match(p.sdd('verify').out, /frozen set intact/, 'outcomes are not part of the lock hash');
  assert.match(p.sdd('readiness').out, /slice:\s+0 new declared outcome\(s\) \(cap 150\); 30 in total/);

  // Simulate a previous slice that froze only 10 of today's outcomes, with a cap of 15.
  p.write('specs/spec.lock.json', JSON.stringify({ ...lock, outcomes: lock.outcomes.slice(0, 10) }));
  const manifest = p.json('specs/contracts/manifest.json');
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...manifest, sliceCap: 15 }));
  const over = p.sdd('readiness').out;
  assert.match(over, /slice:\s+20 new declared outcome\(s\) \(cap 15\); 30 in total/);
  assert.match(over, /✗ slice adds 20 declared outcome\(s\), cap 15 \(30 in total\)/);

  p.write('specs/spec.lock.json', JSON.stringify({ ...lock, outcomes: lock.outcomes.slice(0, 20) }));
  const under = p.sdd('readiness').out;
  assert.match(under, /slice:\s+10 new declared outcome\(s\) \(cap 15\)/);
  assert.doesNotMatch(under, /slice adds/);
});

test('A2: a lock that predates outcome recording reports the slice as unknown', () => {
  const p = project({ example: true });
  freeze(p);
  const { outcomes, ...legacy } = p.json('specs/spec.lock.json');
  p.write('specs/spec.lock.json', JSON.stringify(legacy));
  assert.match(p.sdd('readiness').out, /slice:\s+unknown \(lock predates outcome recording\) \(cap 150\); 30 in total/);
});

// ---------- A3: swarm rounds count only the current iteration ----------

test('A3: swarm rounds restart at the transition that opens a new iteration', () => {
  const p = project({ example: true });
  p.write('specs/logs/03-swarm.md', swarmLog(3));
  assert.match(p.sdd('readiness').out, /Red Team 3\/3 round\(s\)/);

  p.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  const t = p.sdd('transition', '--completed', '01');
  assert.equal(t.code, 0, t.out);
  const last = p.read('specs/logs/transitions.jsonl').trim().split('\n').pop();
  assert.equal(JSON.parse(last).swarmHeadings, 3);
  assert.match(p.sdd('readiness').out, /Red Team 0\/3 round\(s\)/, 'no rounds logged in the new iteration yet');

  p.write('specs/logs/03-swarm.md', swarmLog(3) + '\n' + swarmLog(1));
  assert.match(p.sdd('readiness').out, /Red Team 1\/3 round\(s\)/);
});

// ---------- A4: Stage 00 needs a lock ----------

test('A4: Stage 00 refuses before the first freeze and points to GAPS.md', () => {
  const p = project({ example: true });
  p.state({ lastCompletedStep: 2, stepName: '02_prototype' });
  p.write('specs/backprop-log.md', '## SCR-001\n');
  const t = p.sdd('transition', '--completed', '00', '--resume', '05');
  assert.equal(t.code, 1);
  assert.match(t.out, /✗ no specs\/spec\.lock\.json: nothing is frozen yet, so a defect is not a Class 2 change/);
  assert.equal(p.json('specs/.sdd/_config/sdd-state.json').lastCompletedStep, 2, 'state unchanged');
  assert.match(p.sdd('status').out, /lock:\s+none .* specs\/GAPS\.md row instead of running Stage 00/);
});

// ---------- Prototype-first order: 01 → 02 prototype → 03 hardening (+ wireframes for UI) → 04 ----------

const L = require('../specs/.sdd/scripts/sdd-lib.cjs');
/** How many cases the example holds: `gen-profile-cases` and `gen-probes` decide that, not this file. */
const HELD = (() => {
  const { cases } = L.loadCases(L.projectPaths(path.dirname(EXAMPLE)));
  return { cases: cases.length, probes: cases.filter(c => c.probe).length, graded: cases.filter(c => !c.probe).length };
})();
const uiManifest = p => {
  const m = p.json('specs/contracts/manifest.json');
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, projectType: 'fullstack-app', interfaces: ['http', 'browser'] }));
};
const PROTOTYPE_RECORD = '# Prototype record\n**Run:** docker compose up -d\n\n| Version | Date | Changed | Gaps closed | Decisions |\n|---|---|---|---|---|\n| v0 | 2026-01-01 | first demo | — | — |\n';

test('order: the same linear path for UI and non-UI projects; 06 only for UI', () => {
  const p = project({ example: true });
  p.state({ lastCompletedStep: 2, stepName: '02_prototype' });
  assert.match(p.sdd('status').out, /Next stage: 03_hardening/);
  p.state({ lastCompletedStep: 3, stepName: '03_hardening' });
  assert.match(p.sdd('status').out, /Next stage: 04_writing_implementation_phases/);
  assert.match(p.sdd('transition', '--completed', '04').out, /✓ next stage after lastCompletedStep=3/);
  p.state({ lastCompletedStep: 4, stepName: '04_writing_implementation_phases' });
  assert.match(p.sdd('transition', '--completed', '06').out, /✗ 06_visual_acceptance_testing applies only to UI projects/);

  uiManifest(p);
  p.state({ lastCompletedStep: 2, stepName: '02_prototype' });
  assert.match(p.sdd('status').out, /Next stage: 03_hardening/);
  const t = p.sdd('transition', '--completed', '03').out;
  assert.match(t, /✗ no wireframes in specs\/wireframes\/ \(UI project: capture every screen state from the prototype/);
  assert.match(t, /✗ DESIGN.md §Approved Wireframes links wireframes/);
  p.state({ lastCompletedStep: 5, stepName: '05_development_swarm' });
  assert.match(p.sdd('status').out, /Next stage: 06_visual_acceptance_testing/);
});

test('02: acceptance comes from --approved-by, never from a line the agent types; no contracts or rounds yet', () => {
  const p = project({ example: true });
  p.state({ lastCompletedStep: 1, stepName: '01_brainstorming' });
  fs.rmSync(p.at('specs/contracts'), { recursive: true });
  p.write('specs/logs/02-prototype.md', '# Prototype record\n**Run:** docker compose up -d\n**User acceptance:** ACCEPTED\n');
  let t = p.sdd('transition', '--completed', '02');
  assert.equal(t.code, 1);
  assert.match(t.out, /✗ missing --approved-by "<user>"/);
  assert.match(t.out, /✗ specs\/logs\/02-prototype.md: no Versions table/);
  assert.doesNotMatch(t.out, /Red Team|check --contracts|rulings/, 'the prototype stage asks for no hardening artifact');
  p.write('specs/logs/02-prototype.md', PROTOTYPE_RECORD);
  t = p.sdd('transition', '--completed', '02');
  assert.match(t.out, /✓ specs\/logs\/02-prototype.md: run command recorded, 1 prototype version\(s\) shown/);
  assert.match(p.sdd('transition', '--completed', '02', '--approved-by', 'Wil').out, /✓ prototype accepted by Wil/);
  assert.doesNotMatch(p.sdd('readiness').out, /missing --approved-by/, 'readiness is a report, not a transition');
  const rec = JSON.parse(p.read('specs/logs/transitions.jsonl').trim().split('\n').pop());
  assert.equal(rec.approvedBy, 'Wil');
});

test('03: hardening needs valid contracts, a complete spec, the Outcome Table, the inventory, rounds, rulings and the sampled diff', () => {
  const p = project({ example: true });
  p.state({ lastCompletedStep: 2, stepName: '02_prototype' });
  fs.rmSync(p.at('specs/logs/03-swarm.md'), { force: true });
  let t = p.sdd('transition', '--completed', '03').out;
  assert.match(t, /✓ sdd.cjs check --contracts passes \(contracts valid, spec complete\)/);
  assert.match(t, /✗ missing specs\/logs\/03-swarm.md \(Outcome Table \+ Red Team rounds\)/);
  assert.match(t, /✗ specs\/logs\/03-decisions.md was not updated during this stage|✓ specs\/logs\/03-decisions.md/);
  assert.match(t, /✗ no Red Team round logged \(round 1 attacks the whole slice with the prototype running; `## 🔄 Iteration 1` heading in specs\/logs\/03-swarm.md\)/);
  assert.match(t, /✗ no interpretation diff of the Outcome Table/);
  assert.doesNotMatch(t, /--approved-by/, 'acceptance was given in Stage 02');
  // A placeholder left in the spec blocks hardening (it was fine in Stages 01–02).
  p.write('specs/SPEC.md', p.read('specs/SPEC.md').replace('## 13. Limits & Non-Functional', '## 13. Limits & Non-Functional\n- Retention: TBD — Stage 03\n'));
  t = p.sdd('transition', '--completed', '03').out;
  assert.match(t, /✗ sdd.cjs check --contracts: 1 error\(s\) \(contracts valid, spec complete: no placeholders, every section\)/);
});

test('02 on an iteration: existing cases must stay green unless DECISION_LOG names them', () => {
  const p = project({ example: true });
  freeze(p);
  p.state({ lastCompletedStep: 1, stepName: '01_brainstorming', timestamp: '2026-01-01T00:00:00Z' });
  p.write('specs/logs/02-prototype.md', PROTOTYPE_RECORD);
  fs.mkdirSync(p.at('specs/logs/oracle'), { recursive: true });
  const report = results => p.write('specs/logs/oracle/run-default.json', JSON.stringify({
    target: 'default', fixturesHash: L.hashTree(p.at('specs/fixtures/cases')), filtered: false, finishedAt: new Date().toISOString(),
    total: results.length, passed: results.filter(r => r.status === 'pass').length, failed: results.filter(r => r.status !== 'pass').length, errored: 0, results,
  }));
  assert.match(p.sdd('readiness').out, /✗ iteration regression .*: no unfiltered oracle run/);
  report([{ id: 'NOTE-001', status: 'pass' }, { id: 'NOTE-002', status: 'fail' }]);
  assert.match(p.sdd('readiness').out, /✗ iteration regression .*: 1 existing case\(s\) fail without a DECISION_LOG entry naming them \(NOTE-002\)/);
  fs.appendFileSync(p.at('specs/DECISION_LOG.md'), '| DEC007 | Change X | a, b | b | user decided | NOTE-002 |\n');
  // readiness prints only failing gates; the passing gate shows in the transition output.
  assert.match(p.sdd('transition', '--completed', '02').out, /✓ iteration regression .*: 1\/2 passed; 1 declared behavior change\(s\)/);
});

test('07: default target L1 certifies one build with no diff; equivalenceTarget 2 asks for the dual-build diff', () => {
  const p = project({ example: true });
  freeze(p);
  p.state({ lastCompletedStep: 6, stepName: '05_development_swarm' });
  assert.match(p.sdd('check', '--contracts').out, /equivalence target: L1 \(one build\)/);
  p.write('specs/EQUIVALENCE_REPORT.md', '# Equivalence Report\n| Certified level | L1 Oracle-conformant |\n');
  const t = p.sdd('transition', '--completed', '07').out;
  assert.match(t, /✓ equivalence target L1: one build \(default\); no second build or diff required/);
  assert.doesNotMatch(t, /no oracle diff report/);
  const m = p.json('specs/contracts/manifest.json');
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, equivalenceTarget: 2 }));
  freeze(p);
  assert.match(p.sdd('check', '--contracts').out, /equivalence target: L2 \(second build and diff at Stage 07\)/);
  assert.match(p.sdd('transition', '--completed', '07').out, /✗ no oracle diff report between two independent builds/);
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, equivalenceTargetDecision: 'DEC999' }));
  assert.match(p.sdd('check', '--contracts').out, /✗ manifest.equivalenceTargetDecision must cite a DECnnn entry/);
});

test('07: equivalenceCadence "release" certifies L1 with an explicit L2 pending row unless --release', () => {
  const p = project({ example: true });
  freeze(p);
  p.state({ lastCompletedStep: 6, stepName: '05_development_swarm' });
  const m = p.json('specs/contracts/manifest.json');
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, equivalenceTarget: 2, equivalenceCadence: 'release' }));
  freeze(p); // the manifest is frozen
  p.write('specs/EQUIVALENCE_REPORT.md', '# Equivalence Report\n| Certified level | L1 Oracle-conformant |\n');
  assert.match(p.sdd('transition', '--completed', '07').out, /✗ equivalenceCadence "release": EQUIVALENCE_REPORT.md must state "L2 pending"/);
  p.write('specs/EQUIVALENCE_REPORT.md', '# Equivalence Report\n| Certified level | L1 Oracle-conformant, L2 pending |\n');
  const t = p.sdd('transition', '--completed', '07').out;
  assert.match(t, /✓ equivalenceCadence "release": this slice certifies L1/);
  assert.doesNotMatch(t, /no oracle diff report/);
  assert.match(p.sdd('transition', '--completed', '07', '--release').out, /✗ no oracle diff report between two independent builds/);
});

test('check: warns when SPEC.md is too large to be read in one pass', () => {
  const p = project({ example: true });
  assert.doesNotMatch(p.sdd('check', '--contracts').out, /SPEC.md is \d+ KB/);
  p.write('specs/SPEC.md', p.read('specs/SPEC.md') + '\n' + 'x'.repeat(130 * 1024));
  assert.match(p.sdd('check', '--contracts').out, /specs\/SPEC.md is 1\d\d KB \(> 120 KB\)/);
});

test('status: deferred gaps are shown as next-slice candidates', () => {
  const p = project({ example: true });
  p.write('specs/GAPS.md', '# Gaps\n| ID | Stage | Kind | Gap | Draft assumption | Status |\n|---|---|---|---|---|---|\n| G-001 | 01 | policy | Tags on notes | none (DEC001) | deferred |\n| G-002 | 03 | builder | Toast text | "Saved" | open |\n');
  assert.match(p.sdd('status').out, /gaps:\s+1 open in specs\/GAPS.md \(0 policy, need the user\), 1 deferred \(next-slice candidates\)/);
});

// ---------- Spec text checks (the mechanical half of the former self-review), modules, exemption classes ----------

test('check: spec modules under specs/spec/ are frozen, must be linked from SPEC.md, and contribute invariants', () => {
  const p = project({ example: true });
  fs.mkdirSync(p.at('specs/spec'), { recursive: true });
  p.write('specs/spec/publishing.md', '# Publishing\n\n- **V9:** a published note is never edited.\n');
  let out = p.sdd('check').out;
  assert.match(out, /✗ specs\/spec\/publishing.md is not linked from specs\/SPEC.md/);
  p.write('specs/SPEC.md', p.read('specs/SPEC.md') + '\n## Modules\n- [Publishing](spec/publishing.md)\n');
  out = p.sdd('check').out;
  assert.doesNotMatch(out, /is not linked/);
  assert.match(out, /spec: 2 file\(s\), \d+ KB \(1 module\(s\)/);
  assert.match(out, /invariants in SPEC.md: 5/);
  assert.match(out, /uncovered .*inv:V9/, 'a module invariant needs coverage like any other');
  p.write('specs/spec/publishing.md', '# Publishing\n\nPublished notes are read-only (SPEC §5.2, V2).\n');
  freeze(p);
  assert.match(p.read('specs/spec.lock.json'), /specs\/spec\/publishing.md/, 'modules are part of the frozen set');
});

test('check: placeholders are errors, hedged parameters are warnings, missing sections are errors', () => {
  const p = project({ example: true });
  const spec = p.read('specs/SPEC.md');
  p.write('specs/SPEC.md', spec.replace('## 13. Limits & Non-Functional', '## 13. Limits & Non-Functional\n- Retention: TBD\n- Cleanup runs periodically, approximately 5 minutes apart\n'));
  const out = p.sdd('check', '--contracts').out;
  assert.match(out, /✗ specs\/SPEC.md:\d+: placeholder "TBD"/);
  assert.match(out, /⚠ 2 unquantified parameter\(s\)/);
  assert.match(out, /interval not defined: "periodically"/);
  p.write('specs/SPEC.md', spec.replace('## 12. Configuration', '## Configuration'));
  assert.match(p.sdd('check', '--contracts').out, /✗ spec is missing section\(s\) §12/);
});

test('check --spec: the Stage 01 draft may keep placeholders; the sections a prototype needs must be filled', () => {
  const p = project({ example: true });
  fs.rmSync(p.at('specs/contracts'), { recursive: true });
  p.state({ lastCompletedStep: 0, stepName: 'Project Initialization', projectType: 'backend-service' });
  const spec = p.read('specs/SPEC.md');
  p.write('specs/SPEC.md', spec.replace('## 13. Limits & Non-Functional', '## 13. Limits & Non-Functional\nTBD — Stage 03\n').replace('## 12. Configuration', '## Configuration'));
  let out = p.sdd('check', '--spec');
  assert.equal(out.code, 0, out.out);
  assert.match(out.out, /· draft: 1 placeholder\(s\) left for Stage 03/);
  assert.match(out.out, /⚠ spec is missing section\(s\) §12/);
  assert.match(out.out, /· draft sections filled: §0, §1, §3, §4, §5 \(the prototype can be built\)/);
  // The 01 gate: §5 reduced to a placeholder blocks the transition; a placeholder in §13 does not.
  p.write('specs/logs/01-interview.md', '# Interview\n| # | Question | Answer | Recorded in |\n|---|---|---|---|\n| 1 | Q? | A | DEC001 |\n');
  let t = p.sdd('transition', '--completed', '01', '--project-type', 'backend-service');
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /✓ SPEC.md draft: §0, §1, §3, §4, §5 filled \(placeholders elsewhere are allowed until Stage 03\)/);
  p.write('specs/SPEC.md', p.read('specs/SPEC.md').replace(/## 5\. Operations[\s\S]*?(?=## 6\.)/, '## 5. Operations\nTBD\n\n'));
  t = p.sdd('transition', '--completed', '01', '--project-type', 'backend-service');
  assert.equal(t.code, 1);
  assert.match(t.out, /✗ SPEC.md draft: section\(s\) §5 missing or still a placeholder/);
  assert.match(p.sdd('check', '--spec').out, /draft sections still to fill before the prototype: §5/);
});

test('check: profile overrides must agree between SPEC §11 and the manifest', () => {
  const p = project({ example: true });
  const m = p.json('specs/contracts/manifest.json');
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, profileOverrides: [{ rule: 'PAGE-1', override: 'default page size 50 instead of 20', decision: 'DEC006' }] }));
  assert.match(p.sdd('check', '--contracts').out, /✗ profile override PAGE-1 is in manifest.profileOverrides but not in SPEC §11/);
  // \r?\n: the example is checked out with CRLF line endings on Windows (core.autocrlf).
  const before = p.read('specs/SPEC.md');
  const edited = before.replace(/## 11\. Equivalence Profile Overrides\r?\nNone\./, '## 11. Equivalence Profile Overrides\n| Rule | Override | Decision |\n|---|---|---|\n| PAGE-1 | default 50 | DEC006 |\n| IDEM-2 | 48h window | DEC006 |');
  assert.notEqual(edited, before, 'the example\'s §11 was found and replaced');
  p.write('specs/SPEC.md', edited);
  const out = p.sdd('check', '--contracts').out;
  assert.doesNotMatch(out, /PAGE-1 is in manifest/);
  assert.match(out, /✗ profile override IDEM-2 is in SPEC §11 but not in manifest.profileOverrides/);
});

test('check: coverage exemptions accept wildcards and reviewable classes', () => {
  const p = project({ example: true });
  const m = p.json('specs/contracts/manifest.json');
  p.write('specs/contracts/manifest.json', JSON.stringify({
    ...m,
    coverageExempt: { 'error:INTERNAL_*': { class: 'fault-injection-only' }, 'op:getHealth:422': 'Health takes no input, so its 422 is declared only by the shared Problem response and cannot be triggered.' },
    coverageExemptClasses: { 'fault-injection-only': 'Cannot be triggered black-box without fault injection, which the spec does not define.', 'unused-class': 'A class nothing cites, to check the warning text here.' },
  }));
  const out = p.sdd('check').out;
  assert.match(out, /coverage exemptions: fault-injection-only 1 · \(uncategorized\) 1/);
  assert.match(out, /⚠ manifest.coverageExemptClasses "unused-class" is used by no exemption/);
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, coverageExempt: { 'error:INTERNAL_ERROR': { class: 'nope' } } }));
  assert.match(p.sdd('check').out, /✗ manifest.coverageExempt "error:INTERNAL_ERROR" cites class "nope", which is not in manifest.coverageExemptClasses/);
});

test('transition: every record carries stage metrics (counts, never a score)', () => {
  const p = project({ example: true });
  p.write('specs/GAPS.md', '# Gaps\n| ID | Stage | Kind | Gap | Draft assumption | Status |\n|---|---|---|---|---|---|\n| G-001 | 01 | policy | Tags | later (DEC001) | deferred |\n');
  p.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  assert.equal(p.sdd('transition', '--completed', '01').code, 0);
  const rec = JSON.parse(p.read('specs/logs/transitions.jsonl').trim().split('\n').pop());
  assert.deepEqual(rec.metrics, { swarmRounds: 0, oracle: {}, gapsOpen: 0, gapsDeferred: 1, gapsTotal: 1, rulings: 6, interviewQuestions: 6, prototypeVersions: 3, declaredOutcomes: 30, cases: HELD.cases, probes: HELD.probes });
});

test('diff-expect: notational differences are not gaps (anchored literal regex, $eq, $oneOf order)', () => {
  const p = project({ example: true });
  const ORACLE = path.join(TEMPLATE, 'specs/.sdd/scripts/oracle.cjs');
  const mk = (expectBody) => ({ suite: 'interp', cases: [{ id: 'X-001', title: 'Predict: GET /notes', phase: 1, derivedFrom: ['SPEC §5.1'], steps: [{ http: { method: 'GET', path: '/notes' }, expect: { status: 200, body: expectBody } }] }] });
  fs.mkdirSync(p.at('a')); fs.mkdirSync(p.at('b'));
  p.write('a/c.json', JSON.stringify(mk({ status: 'draft', kind: { $oneOf: ['a', 'b'] }, etag: '"v1"', n: 1 })));
  p.write('b/c.json', JSON.stringify(mk({ status: { $regex: '^draft$' }, kind: { $oneOf: ['b', 'a'] }, etag: { $eq: '"v1"' }, n: 2 })));
  const r = spawnSync(process.execPath, [ORACLE, 'diff-expect', '--a', p.at('a'), '--b', p.at('b'), '--label', 't', '--root', p.root], { encoding: 'utf8' });
  const out = r.stdout + r.stderr;
  assert.match(out, /1 case\(s\) compared: 1 with gaps, 1 gap\(s\)/, out);
  assert.match(out, /steps\[0\]\.expect\.body\.n: different values/);
  assert.doesNotMatch(out, /body\.status|body\.kind|body\.etag/);
});

// ---------- diff-expect: a prediction cannot agree by saying little ----------

const ORACLE_CLI = path.join(TEMPLATE, 'specs/.sdd/scripts/oracle.cjs');
const LOCATION = { $regex: `^/notes/${L.idPattern('uuidv7')}$` };
/** The full response to one request: status, the contractual headers it carries, the whole body. */
const FULL = { status: 201, headers: { 'Content-Type': 'application/json', Location: LOCATION, ETag: '"v1"' }, body: { id: { $type: 'uuidv7' }, title: 'a', body: '', status: 'draft', version: 1 } };
const oneCase = (expect, derivedFrom = ['SPEC §5.1']) => ({ suite: 'interp', cases: [{ id: 'X-001', title: 'Predict: POST /notes', phase: 1, derivedFrom, steps: [{ http: { method: 'POST', path: '/notes', body: { title: 'a' } }, expect }] }] });
const oracle = (p, ...args) => {
  const r = spawnSync(process.execPath, [ORACLE_CLI, ...args, '--root', p.root], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
};
/** Write side A (into `aDir`) and side B, run diff-expect, return the exit code, the output and the report. */
function diffExpect(p, a, b, aDir = 'a') {
  for (const [dir, set] of [[aDir, a], ['b', b]]) { fs.mkdirSync(p.at(dir), { recursive: true }); p.write(`${dir}/c.json`, JSON.stringify(set)); }
  return { ...oracle(p, 'diff-expect', '--a', p.at(aDir), '--b', p.at('b'), '--label', 't'), report: () => p.json('specs/logs/oracle/expectdiff-t.json') };
}

test('diff-expect: one freedom spelled in two ways is not a gap; an id of another type is', () => {
  const V7 = L.idPattern('uuidv7');
  const pair = (a, b) => diffExpect(project(), oneCase({ ...FULL, headers: { ...FULL.headers, Location: a } }), oneCase({ ...FULL, headers: { ...FULL.headers, Location: b } }));
  const same = [
    // an escaped slash is a slash
    [{ $regex: `^/notes/${V7}$` }, { $regex: `^\\/notes\\/${V7}$` }],
    // "a UUID": as record wrote it before it wrote the pattern of the type, as the standard's example used to show it, and as the pattern of its type
    [{ $regex: '^/notes/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' }, { $regex: '^/notes/[0-9a-f-]{36}$' }],
    [{ $regex: `^/notes/${L.idPattern('uuid')}$` }, { $regex: '^/notes/[0-9a-f-]{36}$' }],
    // a template inside an anchored pattern of plain text is text: the pattern is the template string
    [{ $regex: '^\\/notes\\/{{noteId}}$' }, '/notes/{{noteId}}'],
  ];
  for (const [a, b] of same) {
    const r = pair(a, b);
    assert.equal(r.code, 0, `${JSON.stringify(a)} vs ${JSON.stringify(b)}\n${r.out}`);
  }
  // uuid on one side and uuidv7 on the other: the two authors read the id rule differently, in a pattern as in a $type
  const typed = pair({ $regex: `^/notes/${V7}$` }, { $regex: '^/notes/[0-9a-f-]{36}$' });
  assert.equal(typed.code, 1, typed.out);
  assert.ok(typed.out.includes('expect.headers.location: the two authors declare different freedoms; A={"$regex":"^/notes/<uuidv7>$"} B={"$regex":"^/notes/<uuid>$"}'), typed.out);
  // a pattern that is one template and nothing else is not the template string, which keeps the JSON type of the value
  const lone = pair({ $regex: '^{{loc}}$' }, '{{loc}}');
  assert.equal(lone.code, 1, lone.out);
  assert.match(lone.out, /expect\.headers\.location: A declares a degree of freedom that B pins to a value/);
});

test('check: a {{template}} inside a $regex is text, not pattern syntax; a pattern that does not compile is still reported', () => {
  const p = project({ example: true });
  const file = 'specs/fixtures/cases/create.json';
  const checkWith = regex => {
    const data = p.json(file);
    data.cases.find(c => c.id === 'NOTE-010').steps[1].expect.body.id = { $regex: regex };
    p.write(file, JSON.stringify(data, null, 2));
    return p.sdd('check').out;
  };
  assert.doesNotMatch(checkWith('^{{noteId}}$'), /invalid \$regex/);
  assert.match(checkWith('^{{noteId}}($'), /NOTE-010[^\n]*expect\.body\.id: invalid \$regex/);
});

test('diff-expect: a prediction that states less than the other side is a gap, whichever side it is on', () => {
  const little = { status: 201, bodyMatch: 'subset', body: {} };
  const r = diffExpect(project(), oneCase(FULL), oneCase(little));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /expect\.bodyMatch: B is a spec-only prediction and must state the full response/);
  for (const k of ['id', 'title', 'body', 'status', 'version']) assert.match(r.out, new RegExp(`expect\\.body\\.${k}: only A expects this`));
  for (const h of ['content-type', 'location', 'etag']) assert.match(r.out, new RegExp(`expect\\.headers\\.${h}: only A expects this contractual header`));
  assert.match(r.out, /1 case\(s\) compared: 1 with gaps, 9 gap\(s\); A states 9 value\(s\), B states 2/);
  assert.deepEqual(r.report().statedValues, { a: 9, b: 2 });
  // the same prediction on side A is no better: neither position is excused
  const swapped = diffExpect(project(), oneCase(little), oneCase(FULL));
  assert.equal(swapped.code, 1, swapped.out);
  assert.match(swapped.out, /expect\.bodyMatch: A is a spec-only prediction/);
  assert.match(swapped.out, /expect\.headers\.etag: only B expects this contractual header/);
  assert.match(swapped.out, /9 gap\(s\)/);
});

test('diff-expect: a recorded case may be a subset; silence agrees with $absent; a header outside the contract is optional', () => {
  const partial = {
    status: 201,
    bodyMatch: 'subset',
    headers: { 'content-type': 'Application/JSON; charset=utf-8', location: LOCATION, etag: '"v1"', 'retry-after': { $absent: true } },
    body: { title: 'a', status: 'draft', deleted_at: { $absent: true } },
  };
  const prediction = { ...FULL, headers: { ...FULL.headers, 'Cache-Control': 'no-store' } };
  const ok = diffExpect(project(), oneCase(partial, ['SPEC §5.1', 'recorded:default@2026-01-01T00:00:00.000Z']), oneCase(prediction));
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /1 case\(s\) compared: 0 with gaps, 0 gap\(s\)/);
  // without the recorded provenance the same expectation is a prediction, and may not be a subset
  const bad = diffExpect(project(), oneCase(partial), oneCase(prediction));
  assert.equal(bad.code, 1, bad.out);
  assert.match(bad.out, /expect\.bodyMatch: A is a spec-only prediction/);
  assert.match(bad.out, /expect\.body\.id: only B expects this/);
  assert.doesNotMatch(bad.out, /deleted_at|retry-after|cache-control|content-type/);
});

test('diff-expect: a side read from specs/fixtures/cases is the frozen oracle; a contractual header only the prediction states is still a gap', () => {
  const frozenSubset = { status: 201, bodyMatch: 'subset', headers: FULL.headers, body: { title: 'a' } };
  const ok = diffExpect(project(), oneCase(frozenSubset), oneCase(FULL), 'specs/fixtures/cases');
  assert.equal(ok.code, 0, ok.out);
  const noEtag = { ...FULL, headers: { 'content-type': 'application/json', location: LOCATION } };
  const r = diffExpect(project(), oneCase(noEtag), oneCase(FULL), 'specs/fixtures/cases');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /expect\.headers\.etag: only B expects this contractual header/);
  assert.match(r.out, /1 with gaps, 1 gap\(s\)/);
});

// ---------- record: what a running build does, written as the full response ----------

const { spawn } = require('child_process');

/**
 * A small HTTP build. It runs in a process of its own, because spawnSync (the CLI under test) blocks this one.
 * It keeps no state, so the same requests get the same answers on every run. `mode` breaks it on purpose:
 * `no-count` leaves out a header SPEC adds to the contract; `stray` sends an ETag on an error and on a 204.
 */
const BUILD = `
const http = require('http');
const { randomUUID } = require('crypto');
const mode = process.argv[2] || '';
const send = (res, status, headers, body) => { res.writeHead(status, headers); res.end(JSON.stringify(body)); };
const server = http.createServer((req, res) => {
  let text = '';
  req.on('data', d => { text += d; });
  req.on('end', () => {
    const body = text ? JSON.parse(text) : {};
    if (req.method === 'POST' && req.url === '/notes') {
      const id = randomUUID();
      const headers = { 'Content-Type': 'application/json; charset=utf-8', Location: '/notes/' + id, ETag: '"v1"', 'X-Request-Id': randomUUID() };
      if (mode !== 'no-count') headers['X-Total-Count'] = '1';
      return send(res, 201, headers, { id, title: body.title });
    }
    if (req.method === 'PUT' && req.url === '/notes/n1') {
      return body.version === 1
        ? send(res, 200, { 'Content-Type': 'application/json', ETag: '"v2"' }, { version: 2 })
        : send(res, 412, { 'Content-Type': 'application/problem+json', ...(mode === 'stray' ? { ETag: '"v1"' } : {}) }, { status: 412, code: 'VERSION_MISMATCH' });
    }
    if (req.method === 'DELETE' && req.url === '/notes/n1') { res.writeHead(204, mode === 'stray' ? { ETag: '"v2"' } : {}); return res.end(); }
    send(res, 404, { 'Content-Type': 'application/problem+json' }, { status: 404, code: 'NOT_FOUND' });
  });
});
server.listen(0, '127.0.0.1', () => console.log(server.address().port));
`;

/** Start the build on a free port; `stop()` ends that one process and waits for it. */
function startBuild(p, mode = '') {
  p.write('build.cjs', BUILD);
  const child = spawn(process.execPath, [p.at('build.cjs'), mode], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', d => {
      out += d;
      const m = /^(\d+)\r?\n/.exec(out);
      if (m) resolve({ url: `http://127.0.0.1:${m[1]}`, stop: () => new Promise(done => { child.once('exit', done); child.kill(); }) });
    });
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`the build exited with ${code} before it listened`)));
  });
}
const target = (p, build) => p.write('specs/fixtures/oracle.config.json', JSON.stringify({ targets: { default: { baseUrl: build.url } }, observedHeaders: ['x-total-count'] }));

test('record: writes the full response — the headers SPEC adds to the contract, each concurrent response — and what it wrote is graded', async () => {
  const p = project();
  fs.mkdirSync(p.at('specs/fixtures/cases'), { recursive: true });
  fs.mkdirSync(p.at('requests'));
  p.write('requests/c.json', JSON.stringify({ suite: 'requests', cases: [
    { id: 'R-001', title: 'Predict: POST /notes', derivedFrom: ['SPEC §5.1'], steps: [{ http: { method: 'POST', path: '/notes', body: { title: 'a' } } }] },
    { id: 'R-002', title: 'Predict: PUT /notes/n1 twice at once', derivedFrom: ['SPEC §5.2'], steps: [{ parallel: [
      { method: 'PUT', path: '/notes/n1', body: { version: 1 } },
      { method: 'PUT', path: '/notes/n1', body: { version: 7 } },
    ] }] },
  ] }));
  let build = await startBuild(p);
  try {
    target(p, build);
    const rec = oracle(p, 'record', '--target', 'default', '--cases-dir', p.at('requests'), '--out', p.at('recorded/recorded.json'));
    assert.equal(rec.code, 0, rec.out);
    const recorded = p.json('recorded/recorded.json');
    const [post, race] = recorded.cases;
    assert.ok(post.derivedFrom.some(L.isRecordedCitation), 'the provenance of a recording');
    const { location, ...headers } = post.steps[0].expect.headers;
    // content-type as the grader reads it; x-total-count because oracle.config.json declares it contractual;
    // x-request-id, date and the other transport headers are not part of the contract and are left out
    assert.deepEqual(headers, { 'content-type': 'application/json', etag: '"v1"', 'x-total-count': '1' });
    assert.deepEqual(location, { $regex: `^/notes/${L.idPattern('uuid')}$` }, 'a new id inside a string: a pattern, the id as the pattern of its type, the slashes as they are');
    assert.deepEqual({ status: post.steps[0].expect.status, body: post.steps[0].expect.body }, { status: 201, body: { id: { $type: 'uuid' }, title: 'a' } });
    assert.deepEqual(race.steps[0].expect.responses, [
      { status: 200, headers: { 'content-type': 'application/json', etag: '"v2"' }, body: { version: 2 } },
      { status: 412, headers: { 'content-type': 'application/problem+json' }, body: { status: 412, code: 'VERSION_MISMATCH' } },
    ]);

    // what was recorded is what the grader holds a build to
    p.write('specs/fixtures/cases/recorded.json', JSON.stringify(recorded));
    const green = oracle(p, 'run');
    assert.equal(green.code, 0, green.out);
    assert.match(green.out, /✓ R-001/);
    assert.match(green.out, /✓ R-002/);
    await build.stop();
    build = await startBuild(p, 'no-count');
    target(p, build);
    const red = oracle(p, 'run');
    assert.equal(red.code, 1, red.out);
    assert.match(red.out, /✗ R-001[^\n]*\n[^\n]*headers\.x-total-count: missing header/);
    assert.match(red.out, /✓ R-002/);

    // and diff-expect holds a spec-only prediction to the same header
    const prediction = drop => ({ suite: 'b', cases: recorded.cases.map(c => {
      const steps = JSON.parse(JSON.stringify(c.steps));
      if (drop && steps[0].http) delete steps[0].expect.headers[drop];
      if (steps[0].parallel) steps[0].expect.responses.reverse();
      return { ...c, derivedFrom: c.derivedFrom.filter(d => !L.isRecordedCitation(d)), steps };
    }) });
    fs.mkdirSync(p.at('b'));
    p.write('b/c.json', JSON.stringify(prediction()));
    const same = oracle(p, 'diff-expect', '--a', p.at('recorded/recorded.json'), '--b', p.at('b'), '--label', 'r');
    assert.equal(same.code, 0, same.out);
    assert.match(same.out, /2 case\(s\) compared: 0 with gaps, 0 gap\(s\)/);
    p.write('b/c.json', JSON.stringify(prediction('x-total-count')));
    const less = oracle(p, 'diff-expect', '--a', p.at('recorded/recorded.json'), '--b', p.at('b'), '--label', 'r');
    assert.equal(less.code, 1, less.out);
    assert.match(less.out, /R-001 steps\[0\]\.expect\.headers\.x-total-count: only A expects this contractual header/);
    assert.match(less.out, /1 with gaps, 1 gap\(s\)/);
  } finally {
    await build.stop();
  }
});

// ---------- Interactive path: open gaps allowed out of 01, interview budget, readiness path ----------

test('01: open policy gaps are allowed (the prototype builds the provisional answer); the interview log is required', () => {
  const p = project({ example: true });
  fs.rmSync(p.at('specs/logs/01-interview.md'));
  p.write('specs/GAPS.md', '# Gaps\n| ID | Stage | Kind | Gap | Draft assumption | Status |\n|---|---|---|---|---|---|\n| G-001 | 01 | policy | Who may delete a shared note? | Owner only | open |\n');
  let t = p.sdd('transition', '--completed', '01', '--project-type', 'backend-service');
  assert.equal(t.code, 1);
  assert.match(t.out, /✗ missing specs\/logs\/01-interview.md \(one row per question asked\)/);
  assert.match(t.out, /✓ specs\/GAPS.md: 1 row\(s\), 1 open \(allowed until Stage 04\)/);
  const rows = Array.from({ length: 14 }, (_, i) => `| ${i + 1} | Q${i + 1}? | A${i + 1} | DEC001 |`).join('\n');
  p.write('specs/logs/01-interview.md', `# Interview\n| # | Question | Answer | Recorded in |\n|---|---|---|---|\n${rows}\n`);
  t = p.sdd('transition', '--completed', '01', '--project-type', 'backend-service');
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /✓ specs\/logs\/01-interview.md: 14 question\(s\) \(budget 12\) — over budget: the rest belongs in the prototype demos/);
});

test('01 → 02 without any contract: the status after the interview asks only for the prototype', () => {
  const p = project({ example: true });
  fs.rmSync(p.at('specs/contracts'), { recursive: true });
  fs.rmSync(p.at('specs/logs/02-prototype.md'));
  p.state({ lastCompletedStep: 1, stepName: '01_brainstorming' });
  const out = p.sdd('status').out;
  assert.match(out, /Exit gates for 02/);
  assert.doesNotMatch(out, /Red Team round|rulings|check --contracts|Outcome Table/);
  assert.match(out, /✗ missing specs\/logs\/02-prototype.md \(prototype record\)/);
  assert.match(p.sdd('readiness').out, /slice:\s+no contracts yet \(Stage 03 compiles them against the accepted prototype\)/);
});

test('readiness: budgets, the user\'s open questions verbatim, and the path to a full spec', () => {
  const p = project({ example: true });
  p.state({ lastCompletedStep: 1, stepName: '01_brainstorming' });
  p.write('specs/GAPS.md', '# Gaps\n| ID | Stage | Kind | Gap | Draft assumption | Status |\n|---|---|---|---|---|---|\n| G-001 | 01 | policy | Who may delete a shared note? | Owner only (DEC001, provisional) | open |\n| G-002 | 03 | builder | Toast text | "Saved" | open |\n');
  const out = p.sdd('readiness').out;
  assert.match(out, /budget:\s+interview 6\/12 question\(s\) · prototype 3\/3 version\(s\) · Red Team 0\/3 round\(s\)/);
  assert.match(out, /your questions \(1 open policy gap\(s\)/);
  assert.match(out, /G-001: Who may delete a shared note\? — provisional: Owner only \(DEC001, provisional\)/);
  assert.match(out, /agent questions: 1 open technical\/builder/);
  assert.match(out, /path to a full \(frozen\) spec:\n\s+→ 02: prototype demos/);
  assert.match(out, /\n\s+03: contracts compiled against the prototype, spec completed, Red Team rounds, sampled interpretation diff \(agent/);
  assert.match(out, /\n\s+04: oracle recorded/);
  assert.match(out, /next action \(yours\): try the prototype/);
  assert.match(out, /gates \(all spec stages, freshness ignored\):\n\s+✓ 01 \d+\/\d+\n\s+✓ 02 \d+\/\d+\n\s+✗ 03 \d+\/\d+/);
  const m = p.json('specs/contracts/manifest.json');
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, budgets: { interviewQuestions: 5 } }));
  assert.match(p.sdd('readiness').out, /interview 6\/5 question\(s\) ⚠ over budget/);
  uiManifest(p);
  assert.match(p.sdd('readiness').out, /03: contracts compiled .*, wireframes captured from the prototype \(agent/);
});

// ---------- v3.5: citations credit invariants, rolling cadence, append-only log, agenda, metrics, outline, specgen, upgrade ----------

test('check: invariants credited from derivedFrom citations (explicit covers remains the stronger claim)', () => {
  const p = project({ example: true });
  let out = p.sdd('check').out;
  assert.match(out, /coverage: .*inv 4\/4/);
  // Drop every explicit `covers: inv:` entry: the cases still cite the invariants in derivedFrom, so coverage holds.
  for (const f of fs.readdirSync(p.at('specs/fixtures/cases'))) {
    const doc = p.json(`specs/fixtures/cases/${f}`);
    for (const c of doc.cases) if (c.covers) c.covers = c.covers.filter(x => !x.startsWith('inv:'));
    p.write(`specs/fixtures/cases/${f}`, JSON.stringify(doc));
  }
  out = p.sdd('check').out;
  assert.match(out, /invariants credited from derivedFrom citations: 3/);
  assert.match(out, /coverage: .*inv 3\/4/, 'V2–V4 are cited in derivedFrom; V1 was covered only by an explicit covers entry');
  assert.match(out, /✗ uncovered .*inv:V1/);
});

test('order: rolling cadence lets the next slice\'s brief follow an accepted prototype; the cap still applies at 03', () => {
  const p = project({ example: true });
  p.state({ lastCompletedStep: 2, stepName: '02_prototype' });
  assert.match(p.sdd('transition', '--completed', '01').out, /✗ 01_brainstorming is out of order/);
  const m = p.json('specs/contracts/manifest.json');
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, prototypeCadence: 'rolling' }));
  assert.match(p.sdd('status').out, /rolling cadence: `transition --completed 01` for the next slice is also in order/);
  assert.match(p.sdd('transition', '--completed', '01').out, /✓ rolling prototypes \(manifest.prototypeCadence\)/);
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, prototypeCadence: 'sometimes' }));
  assert.match(p.sdd('check', '--contracts').out, /✗ specs\/contracts\/manifest.json: .*prototypeCadence/);
});

test('decision log: a transition fingerprints the rows; rewriting or removing an earlier row is reported', () => {
  const p = project({ example: true });
  p.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  assert.equal(p.sdd('transition', '--completed', '01').code, 0);
  assert.ok(fs.existsSync(p.at('specs/logs/decisions.fingerprint.json')));
  assert.doesNotMatch(p.sdd('check', '--contracts').out, /append-only/);
  const log = p.read('specs/DECISION_LOG.md');
  p.write('specs/DECISION_LOG.md', log.replace('| DEC002 | Editing published notes', '| DEC002 | Editing published notes (reworded)'));
  let out = p.sdd('check', '--contracts').out;
  assert.match(out, /⚠ DECISION_LOG.md is append-only, but 1 row\(s\) recorded at .* were rewritten since: DEC002/);
  assert.match(p.sdd('status').out, /log:\s+⚠ DECISION_LOG.md rows rewritten or removed since .*: DEC002/);
  p.write('specs/DECISION_LOG.md', log.split('\n').filter(l => !l.startsWith('| DEC003 ')).join('\n'));
  out = p.sdd('check', '--contracts').out;
  assert.match(out, /⚠ DECISION_LOG.md: 1 row\(s\) recorded at .* are gone: DEC003/);
});

test('agenda: open policy gaps and [PENDING-<ROLE>] decisions, grouped by role; readiness counts the tags', () => {
  const p = project({ example: true });
  p.write('specs/GAPS.md', '# Gaps\n| ID | Stage | Kind | Gap | Draft assumption | Status |\n|---|---|---|---|---|---|\n| G-001 | 01 | policy | Who may delete a shared note? | Owner only (DEC001, provisional) | open |\n| G-002 | 03 | builder | Toast text | "Saved" | open |\n');
  fs.appendFileSync(p.at('specs/DECISION_LOG.md'), '| DEC007 | Ghost timeout [PENDING-SME] | 5, 7 | 7 min | until experts confirm | SPEC §4 |\n| DEC008 | Retention [PENDING-LEGAL] | 1y, 7y | 7y | regulation unknown | SPEC §6 |\n');
  const out = p.sdd('agenda').out;
  assert.match(out, /## Open policy questions for the product owner \(1\)/);
  // Each question is a block somebody can answer in (tests/agenda-answers.test.cjs reads the answers back).
  assert.match(out, /### G-001 \(ref [0-9a-f]{8}\)\n\n\*\*Question:\*\* Who may delete a shared note\?\n\n\*\*Until decided, the prototype does:\*\* Owner only \(DEC001, provisional\)\n\n- \[ \] agree/);
  assert.doesNotMatch(out, /G-002|Toast text/, 'a builder gap is nobody\'s question outside');
  assert.match(out, /## Working assumptions pending LEGAL \(1\)[\s\S]*DEC008/);
  assert.match(out, /## Working assumptions pending SME \(1\)[\s\S]*DEC007/);
  assert.match(p.sdd('readiness').out, /pending:\s+2 \[PENDING-<ROLE>\] tag\(s\)/);
  assert.equal(p.sdd('agenda', '--write').code, 0);
  assert.match(p.read('specs/logs/agenda.md'), /# Agenda/);
});

test('agenda: a row that says `supersedes DECnnn` drops the pending row from agenda, readiness and the dashboard; check warns on a citation without the word and errors on an unknown id', () => {
  const p = project({ example: true });
  fs.appendFileSync(p.at('specs/DECISION_LOG.md'), '| DEC007 | Ghost timeout [PENDING-SME] | 5, 7 | 7 min | until experts confirm | SPEC §4 |\n| DEC008 | Retention [PENDING-LEGAL] | 1y, 7y | 7y | regulation unknown | SPEC §6 |\n| DEC009 | Ghost timeout confirmed | 5, 7 | 7 min | experts confirmed DEC007 | SPEC §4 |\n');
  let out = p.sdd('check', '--contracts').out;
  assert.match(out, /⚠ DECISION_LOG.md: DEC009 cites pending DEC007 without superseding it — .*write "supersedes DEC007"/);
  assert.match(p.sdd('agenda').out, /## Working assumptions pending SME \(1\)[\s\S]*DEC007/, 'a citation alone is not an answer');
  assert.match(p.sdd('readiness').out, /pending:\s+2 \[PENDING-<ROLE>\] tag\(s\)/);
  fs.appendFileSync(p.at('specs/DECISION_LOG.md'), '| DEC010 | Ghost timeout: 7 min — Supersedes DEC007 | 5, 7 | 7 min | experts confirmed | SPEC §4 |\n');
  out = p.sdd('check', '--contracts').out;
  assert.doesNotMatch(out, /cites pending DEC007/, 'the superseding row silences the warning');
  assert.match(out, /→ PASS/);
  const agenda = p.sdd('agenda').out;
  assert.doesNotMatch(agenda, /DEC007/);
  assert.doesNotMatch(agenda, /pending SME/);
  assert.match(agenda, /## Working assumptions pending LEGAL \(1\)[\s\S]*DEC008/);
  assert.match(p.sdd('readiness').out, /pending:\s+1 \[PENDING-<ROLE>\] tag\(s\)/);
  const j = JSON.parse(p.sdd('dashboard', '--json').out);
  assert.equal(j.pending.tags, 1);
  assert.deepEqual(j.pending.byRole.map(r => r.role), ['LEGAL']);
  fs.appendFileSync(p.at('specs/DECISION_LOG.md'), '| DEC011 | Retention: 7y, supersedes DEC042 and DEC008 | 1y, 7y | 7y | legal confirmed | SPEC §6 |\n');
  out = p.sdd('check', '--contracts').out;
  assert.match(out, /✗ DECISION_LOG.md: DEC011 supersedes DEC042, which is not in specs\/DECISION_LOG.md/);
  assert.doesNotMatch(p.sdd('agenda').out, /DEC008/, 'several ids after one `supersedes`');
  assert.doesNotMatch(p.sdd('readiness').out, /pending:/);
});

test('metrics: one row per transition; spec-outline: section sizes', () => {
  const p = project({ example: true });
  assert.match(p.sdd('metrics').out, /No transitions yet/);
  p.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  assert.equal(p.sdd('transition', '--completed', '01').code, 0);
  const out = p.sdd('metrics').out;
  assert.match(out, /date\s+stage completed\s+elapsed\s+oracle\s+runs\s+diffs\s+accepted\s+quest\s+vers\s+rounds/);
  // no start is recorded for the first transition, and the oracle wrote no report: no time, none run, then the counts
  assert.match(out, new RegExp(`01_brainstorming\\s+·\\s+0s\\s+0\\s+0\\s+6\\s+3\\s+0\\s+0\\s+1\\s+6\\s+30\\s+${HELD.cases}\\s+${HELD.probes}\\b`));
  const o = p.sdd('spec-outline').out;
  assert.match(o, /specs\/SPEC.md — \d+ KB/);
  assert.match(o, /5\. Operations/);
  assert.match(o, /Rule of thumb: one module per surface/);
});

test('ui-specgen: one smoke test per capture record, test ids asserted, observe recorded', () => {
  const p = project({ example: true });
  fs.mkdirSync(p.at('specs/wireframes'), { recursive: true });
  p.write('specs/wireframes/notes-list.capture.json', JSON.stringify({ name: 'notes-list', url: 'http://x/notes', path: '/notes', setup: null, wait: '[data-testid=notes-list]', viewport: { width: 1280, height: 800 }, testids: ['notes-list', 'note-row', 'note-row'], covers: ['inv:V3'] }));
  p.write('specs/wireframes/notes-empty.capture.json', JSON.stringify({ name: 'notes-empty', url: 'http://x/notes', path: '/notes?empty=1', setup: 'specs/wireframes/setup-empty.cjs', wait: null, viewport: { width: 1280, height: 800 }, testids: ['notes-list-empty'], covers: [] }));
  const r = spawnSync(process.execPath, [path.join(TEMPLATE, 'specs/.sdd/scripts/ui-specgen.cjs'), '--root', p.root], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /generated-wireframes.spec.ts: 2 screen state\(s\), 3 test-id assertions/);
  const spec = p.read('specs/fixtures/ui/generated-wireframes.spec.ts');
  assert.match(spec, /test\("wireframe: notes-list"/);
  assert.match(spec, /\/\/ covers: inv:V3/);
  assert.match(spec, /getByTestId\("note-row"\)\.first\(\)\)\.toBeAttached\(\)/);
  assert.match(spec, /waitForSelector\("\[data-testid=notes-list\]"/);
  assert.match(spec, /require\(require\('path'\)\.resolve\(__dirname, ROOT, "specs\/wireframes\/setup-empty\.cjs"\)\)/);
  assert.match(spec, /observe\(page, "notes-empty"\)/);
  assert.equal((spec.match(/^test\(/gm) || []).length, 2);
});

test('upgrade: swaps specs/.sdd from a template, keeps the state, renames legacy logs, regenerates entry files, writes the log', () => {
  const p = project({ example: true });
  // An "old" template: today's files with an older version header and a stage folder that no longer exists.
  const old = tmp('sdd-old-');
  fs.cpSync(path.join(TEMPLATE, 'specs/.sdd'), path.join(old, 'specs/.sdd'), { recursive: true });
  fs.writeFileSync(path.join(old, 'specs/.sdd/WORKSPACE_ROUTING.md'), fs.readFileSync(path.join(old, 'specs/.sdd/WORKSPACE_ROUTING.md'), 'utf8').replace(/<!-- version: .*? -->/, '<!-- version: 2026.10.18-v3.3-prototype-first -->'));
  fs.mkdirSync(path.join(old, 'specs/.sdd/03p_prototype'));
  fs.writeFileSync(path.join(old, 'specs/.sdd/03p_prototype/CONTEXT.md'), '# old stage\n');
  fs.rmSync(p.at('specs/.sdd'), { recursive: true, force: true });
  fs.cpSync(path.join(old, 'specs/.sdd'), p.at('specs/.sdd'), { recursive: true });
  p.state({ lastCompletedStep: 2, stepName: '02_prototype', notes: 'keep me' });
  p.write('specs/logs/02-swarm.md', swarmLog(1));
  p.write('CLAUDE.md', fs.readFileSync(path.join(old, 'specs/.sdd/_config/entrypoint.md'), 'utf8'));
  p.write('AGENTS.md', 'custom agent file\n');
  const t = p.sdd('upgrade', '--from', TEMPLATE);
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /Upgraded specs\/.sdd: 2026.10.18-v3.3-prototype-first → 2026\.10\.21-v3\.5-prototype-first/);
  assert.match(t.out, /renamed specs\/logs\/02-swarm.md → specs\/logs\/03-swarm.md/);
  assert.match(t.out, /CLAUDE.md: regenerated/);
  assert.match(t.out, /AGENTS.md: left as is \(customized/);
  assert.ok(!fs.existsSync(p.at('specs/.sdd/03p_prototype')), 'removed stage folder is gone');
  assert.equal(p.json('specs/.sdd/_config/sdd-state.json').notes, 'keep me');
  assert.equal(p.read('CLAUDE.md'), fs.readFileSync(path.join(TEMPLATE, 'specs/.sdd/_config/entrypoint.md'), 'utf8'));
  assert.equal(p.read('AGENTS.md'), 'custom agent file\n');
  const log = p.read('specs/logs/upgrade-2026.10.21-v3.5-prototype-first.md');
  assert.match(log, /# Upgrade to pipeline 2026\.10\.21-v3\.5-prototype-first/);
  assert.match(log, /03p_prototype\/CONTEXT.md/);
  assert.match(log, /SDD status[\s\S]*Next stage: 03_hardening/);
  assert.match(log, /## Next actions/);
});

test('upgrade: the log says what the new pipeline asks that the old one did not (_config/upgrade-notes.md)', () => {
  const p = project({ example: true });
  const version = fs.readFileSync(path.join(TEMPLATE, 'specs/.sdd/WORKSPACE_ROUTING.md'), 'utf8').match(/<!-- version: (.*?) -->/)[1];
  const notes = fs.readFileSync(path.join(TEMPLATE, 'specs/.sdd/_config/upgrade-notes.md'), 'utf8').replace(/\r\n/g, '\n');
  const entries = [...notes.matchAll(/^## ([a-z0-9-]+): (.+)$/gm)].map(m => ({ id: m[1], title: m[2].trim() }));
  const ids = entries.map(e => e.id);
  assert.ok(ids.includes('headers-stated-as-a-set') && ids.includes('one-build-observed-twice'), ids.join(', '));
  assert.equal(new Set(ids).size, ids.length, 'an id names one entry');
  const log = n => p.read(`specs/logs/upgrade-${version}${n > 1 ? `-${n}` : ''}.md`);
  const HEADING = '## What this pipeline asks that the previous one did not\n';

  // The pipeline being replaced predates the notes: every entry is new to it.
  fs.rmSync(p.at('specs/.sdd/_config/upgrade-notes.md'), { force: true });
  const first = p.sdd('upgrade', '--from', TEMPLATE);
  assert.equal(first.code, 0, first.out);
  assert.ok(first.out.includes(`asks of this project (${ids.length}): ${ids.join(', ')} — each is in the log with what to do`), first.out);
  assert.ok(log(1).includes(`${HEADING}_From \`specs/.sdd/_config/upgrade-notes.md\`: ${ids.length} change(s)`));
  for (const e of entries) assert.ok(log(1).includes(`### ${e.title}\n\n- **What changed:**`), e.id);
  assert.ok(log(1).indexOf(HEADING) < log(1).indexOf('## What the tooling says'), 'before the status, so it is read first');

  // The pipeline being replaced had every entry but one: that one is asked, the others are not repeated.
  p.write('specs/.sdd/_config/upgrade-notes.md', notes.split(/^(?=## )/m).filter(s => !s.startsWith('## one-build-observed-twice:')).join(''));
  const second = p.sdd('upgrade', '--from', TEMPLATE);
  assert.match(second.out, /asks of this project \(1\): one-build-observed-twice — /);
  assert.ok(log(2).includes('### Stages 04 and 07 ask for `oracle.cjs repeat`'));
  assert.equal(log(2).split('\n### ').length - 1, 1 + 2, 'one entry besides "Files added" and "Files removed"');

  // The same pipeline again: nothing is new.
  const third = p.sdd('upgrade', '--from', TEMPLATE);
  assert.doesNotMatch(third.out, /asks of this project/);
  assert.ok(log(3).includes(`${HEADING}- nothing: the previous pipeline already had every entry`));
});

test('order: next slice before contracts exist — the cadence is the user\'s call at acceptance until Stage 03 declares it', () => {
  const p = project({ example: true });
  fs.rmSync(p.at('specs/contracts'), { recursive: true, force: true });
  p.state({ lastCompletedStep: 2, stepName: '02_prototype' });
  assert.match(p.sdd('status').out, /no contracts yet: `transition --completed 01` for another slice is also in order/);
  assert.match(p.sdd('transition', '--completed', '01').out, /✓ next slice before hardening \(no contracts yet/);
});

test('dashboard: one self-contained page from the same data as status/readiness; --json for other tools; transitions rewrite it', () => {
  const p = project({ example: true });
  freeze(p);
  p.state({ lastCompletedStep: 3, stepName: '03_hardening' });
  const t = p.sdd('dashboard');
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /Wrote specs\/logs\/dashboard.html: next 04 Oracle \+ freeze/);
  const html = p.read('specs/logs/dashboard.html');
  assert.match(html, /<!doctype html>/);
  assert.doesNotMatch(html, /<script/, 'no scripts: the page is inert');
  assert.match(html, /class="stage done"><div class="num">01<\/div>/);
  assert.match(html, /class="stage next"><div class="num">04<\/div>/);
  assert.match(html, /Next action \(yours\):<\/b> approve the freeze/);
  assert.match(html, /v1 intact/);
  assert.match(html, /Interview questions/);
  const j = JSON.parse(p.sdd('dashboard', '--json').out);
  assert.equal(j.next.id, '04');
  assert.equal(j.stages.filter(s => s.done).length, 3);
  assert.ok(j.gates.length > 0 && j.gates.every(g => typeof g.ok === 'boolean'));
  assert.equal(j.lock.intact, true);
  assert.equal(j.settings.prototypeCadence, 'slice (default)');
  // a transition rewrites the page
  fs.rmSync(p.at('specs/logs/dashboard.html'));
  p.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  const tr = p.sdd('transition', '--completed', '01');
  assert.equal(tr.code, 0, tr.out);
  assert.match(tr.out, /dashboard: specs\/logs\/dashboard.html/);
  assert.match(p.read('specs/logs/dashboard.html'), /class="stage next"><div class="num">02<\/div>/);
});

test('upgrade: legacy state names are mapped to today\'s numbering (03p accepted = Stage 02 complete) and an earlier log is kept', () => {
  const p = project({ example: true });
  p.state({ lastCompletedStep: 3, stepName: '03p_prototype', notes: 'Completed 03p_prototype; prototype accepted by Ada' });
  p.write('specs/logs/upgrade-2026.10.21-v3.5-prototype-first.md', 'filled in by the agent\n');
  const t = p.sdd('upgrade', '--from', TEMPLATE);
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /state mapped: 03p_prototype \(lastCompletedStep=3\) → 02_prototype \(2\)/);
  const s = p.json('specs/.sdd/_config/sdd-state.json');
  assert.equal(s.lastCompletedStep, 2);
  assert.equal(s.stepName, '02_prototype');
  assert.match(s.notes, /prototype accepted by Ada; upgrade .*: mapped legacy stage 03p_prototype → 02_prototype/);
  assert.match(p.sdd('status').out, /Next stage: 03_hardening/);
  assert.equal(p.read('specs/logs/upgrade-2026.10.21-v3.5-prototype-first.md'), 'filled in by the agent\n', 'the filled-in log is kept');
  assert.match(p.read('specs/logs/upgrade-2026.10.21-v3.5-prototype-first-2.md'), /State file mapped: 03p_prototype/);
});

// ---------- v3.5: the pipeline is one lock entry ----------

test('lock: pipeline pin — a pipeline change is one line (never a file list); a spec file still reports by name; the re-freeze is one line too', () => {
  const p = withPipeline(project({ example: true }));
  p.state({ lastCompletedStep: 3, stepName: '03_hardening' });
  freeze(p);
  const lock = p.json('specs/spec.lock.json');
  assert.equal(lock.pipeline.version, '2026.10.21-v3.5-prototype-first');
  assert.match(lock.pipeline.hash, /^[0-9a-f]{64}$/);
  assert.ok(Object.keys(lock.files).length > 0 && Object.keys(lock.files).every(f => !f.startsWith('specs/.sdd/')), 'lock.files holds the spec content only');
  assert.match(p.sdd('verify').out, /✓ frozen set intact: lock v1 \([0-9a-f]{12}\), \d+ spec file\(s\) \+ pipeline 2026\.10\.21-v3\.5-prototype-first/);
  // one pipeline file changes (a template upgrade)
  bumpPipeline(p, '2026.10.22-v3.6-prototype-first');
  const v = p.sdd('verify');
  assert.equal(v.code, 1);
  assert.match(v.out, /~ pipeline 2026\.10\.21-v3\.5-prototype-first → 2026\.10\.22-v3\.6-prototype-first — re-freeze with the user's approval: `sdd\.cjs preview` \(its page says that only the pipeline differs\), then `sdd\.cjs freeze --reason "upgrade: 2026\.10\.22-v3\.6-prototype-first"/);
  assert.doesNotMatch(v.out, /specs\/\.sdd\//, 'no pipeline file is listed');
  assert.doesNotMatch(v.out, /~ specs\//, 'no spec file is listed');
  const st = p.sdd('status').out;
  assert.match(st, /lock:\s+v1 [0-9a-f]{12} — MODIFIED \(pipeline only\)\n\s+pipeline 2026\.10\.21-v3\.5-prototype-first → 2026\.10\.22-v3\.6-prototype-first/);
  const gate = p.sdd('transition', '--completed', '04').out;
  assert.match(gate, /✗ frozen set modified since lock v1: pipeline 2026\.10\.21-v3\.5-prototype-first → 2026\.10\.22-v3\.6-prototype-first\n/);
  assert.doesNotMatch(gate, /specs\/\.sdd\//);
  const j = JSON.parse(p.sdd('dashboard', '--json').out);
  assert.deepEqual([j.lock.intact, j.lock.modified, j.lock.pipeline.changed, j.lock.pipeline.from, j.lock.pipeline.to], [false, [], true, '2026.10.21-v3.5-prototype-first', '2026.10.22-v3.6-prototype-first']);
  assert.equal(p.sdd('dashboard').code, 0);
  assert.match(p.read('specs/logs/dashboard.html'), /pipeline changed/);
  // a spec file changes too: still reported by name, next to the pipeline line
  p.write('specs/SPEC.md', p.read('specs/SPEC.md') + '\n<!-- edited -->\n');
  const v2 = p.sdd('verify').out;
  assert.match(v2, /~ pipeline 2026\.10\.21-v3\.5-prototype-first → 2026\.10\.22-v3\.6-prototype-first/);
  assert.match(v2, /~ specs\/SPEC\.md/);
  assert.match(p.sdd('status').out, /MODIFIED \(spec files: 1 changed, 0 added, 0 removed; pipeline, see below\)/);
  assert.match(p.sdd('transition', '--completed', '04').out, /frozen set modified since lock v1: pipeline [^;]+; ~specs\/SPEC\.md/);
  // the re-freeze after an upgrade
  assert.equal(p.sdd('preview').code, 0);
  const f = p.sdd('freeze', '--reason', 'upgrade: 2026.10.22-v3.6-prototype-first', '--approved-by', 'Ada');
  assert.equal(f.code, 0, f.out);
  assert.match(f.out, /Re-freezing \(v1 → v2\)\. Changes:\n  ~ pipeline 2026\.10\.21-v3\.5-prototype-first → 2026\.10\.22-v3\.6-prototype-first\n  ~ specs\/SPEC\.md\n/);
  const lock2 = p.json('specs/spec.lock.json');
  assert.equal(lock2.pipeline.version, '2026.10.22-v3.6-prototype-first');
  assert.equal(lock2.history[0].pipeline, '2026.10.21-v3.5-prototype-first');
  assert.match(p.sdd('verify').out, /✓ frozen set intact: lock v2/);
});

test('lock: an old-format lock (pipeline hashed file by file, no pipeline entry) reads as a modified pipeline, never crashes', () => {
  const p = withPipeline(project({ example: true }));
  p.state({ lastCompletedStep: 3, stepName: '03_hardening' });
  freeze(p);
  const lock = p.json('specs/spec.lock.json');
  const files = { ...lock.files };
  for (const f of L.pipelineFiles(p.root)) files[f] = L.hashFile(p.at(f));
  const { pipeline, ...rest } = lock;
  p.write('specs/spec.lock.json', JSON.stringify({ ...rest, toolVersion: '2026.10.20-v3.4', hash: L.manifestHash(files), files }));
  const v = p.sdd('verify');
  assert.equal(v.code, 1);
  assert.match(v.out, /~ pipeline unpinned → 2026\.10\.21-v3\.5-prototype-first \(the lock predates the pipeline pin/);
  assert.doesNotMatch(v.out, /lock edited by hand/, 'the old hash formula is still recognized');
  assert.doesNotMatch(v.out, /~ specs\//, 'the spec files match: only the pin is missing');
  const st = p.sdd('status');
  assert.equal(st.code, 0, st.out);
  assert.match(st.out, /MODIFIED \(pipeline only\)/);
  assert.match(p.sdd('transition', '--completed', '04').out, /frozen set modified since lock v1: pipeline unpinned → 2026\.10\.21-v3\.5-prototype-first/);
  const j = JSON.parse(p.sdd('dashboard', '--json').out);
  assert.deepEqual([j.lock.intact, j.lock.pipeline.changed, j.lock.pipeline.version, j.lock.modified], [false, true, null, []]);
  // a user-approved re-freeze pins it
  assert.equal(p.sdd('preview').code, 0);
  assert.equal(p.sdd('freeze', '--reason', 'upgrade: 2026.10.21-v3.5-prototype-first', '--approved-by', 'Ada').code, 0);
  assert.equal(p.json('specs/spec.lock.json').pipeline.version, '2026.10.21-v3.5-prototype-first');
  assert.match(p.sdd('verify').out, /✓ frozen set intact: lock v2/);
});

test('upgrade: on a locked project the log says the lock now differs only by the pipeline pin', () => {
  const p = withPipeline(project({ example: true }));
  bumpPipeline(p, '2026.10.18-v3.3-prototype-first');
  p.state({ lastCompletedStep: 3, stepName: '03_hardening' });
  freeze(p);
  const t = p.sdd('upgrade', '--from', TEMPLATE);
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /lock: The lock v1 now differs only by the pipeline pin: pipeline 2026\.10\.18-v3\.3-prototype-first → 2026\.10\.21-v3\.5-prototype-first\. Re-freeze with the user's approval: `sdd\.cjs preview` \(its page says what differs from the lock\), then `sdd\.cjs freeze --reason "upgrade: 2026\.10\.21-v3\.5-prototype-first" --approved-by "<user>"`/);
  const log = p.read('specs/logs/upgrade-2026.10.21-v3.5-prototype-first.md');
  assert.match(log, /now differs only by the pipeline pin: pipeline 2026\.10\.18-v3\.3-prototype-first → 2026\.10\.21-v3\.5-prototype-first/);
  assert.match(log, /lock:\s+v1 [0-9a-f]{12} — MODIFIED \(pipeline only\)/, 'the status captured in the log shows the one-line diff');
});

test('export: the build-B workspace holds the spec files plus every pipeline file, its lock verifies, and --update drops stale pipeline files', () => {
  const p = withPipeline(project({ example: true }));
  p.state({ lastCompletedStep: 3, stepName: '03_hardening' });
  freeze(p);
  const out = tmp('sdd-b-');
  const e = p.sdd('export', out);
  assert.equal(e.code, 0, e.out);
  const lock = p.json('specs/spec.lock.json');
  const pipeline = L.pipelineFiles(p.root);
  assert.match(e.out, new RegExp(`Exported ${Object.keys(lock.files).length + pipeline.length} frozen file\\(s\\) \\(${Object.keys(lock.files).length} spec \\+ pipeline 2026\\.10\\.21-v3\\.5-prototype-first\\)`));
  const expected = new Set([...Object.keys(lock.files), ...pipeline, 'specs/spec.lock.json', 'specs/IMPLEMENTATION_PHASES.md', 'specs/.sdd/_config/sdd-state.json', 'AGENTS.md', 'CLAUDE.md', '.cursorrules']);
  const actual = new Set(L.listFiles(out).map(f => L.rel(out, f))); // forward slashes, like the lock's keys
  assert.deepEqual([...actual].sort(), [...expected].sort(), 'exactly the frozen set, the lock, the phases, the state and the entry files');
  const bv = spawnSync(process.execPath, [SDD, 'verify', '--root', out], { encoding: 'utf8' });
  assert.match(bv.stdout, /✓ frozen set intact: lock v1/, 'B is on the same intact lock');
  // B has no decision log (it is outside the frozen set): the cases' DECnnn citations cannot be looked up there, and check still passes
  const bc = spawnSync(process.execPath, [SDD, 'check', '--root', out], { encoding: 'utf8' });
  assert.equal(bc.status, 0, bc.stdout + bc.stderr);
  assert.match(bc.stdout, /5 decision citation\(s\) not looked up: this workspace has no specs\/DECISION_LOG\.md/);
  // --update: a pipeline file that no longer exists in the template is removed from B
  fs.writeFileSync(path.join(out, 'specs/.sdd/03p_prototype.md'), 'stale\n');
  assert.equal(p.sdd('export', out, '--update').code, 0);
  assert.ok(!fs.existsSync(path.join(out, 'specs/.sdd/03p_prototype.md')), 'stale pipeline file removed');
  assert.deepEqual([...new Set(L.listFiles(out).map(f => L.rel(out, f)))].sort(), [...expected].sort());
});

// ---------- Rolling cadence: the cap reads per accepted slice, from the outcomes each Stage 02 row records ----------

const lastRow = p => JSON.parse(p.read('specs/logs/transitions.jsonl').trim().split('\n').pop());

test('rolling cap: two accepted slices each under the cap pass Stage 03 although their sum exceeds it; default cadence counts the whole set', () => {
  const p = project({ example: true });
  const manifest = p.json('specs/contracts/manifest.json');
  const spec = p.read('specs/SPEC.md');
  fs.renameSync(p.at('specs/contracts'), p.at('contracts-later')); // prototypes come before the contracts, as a rolling project runs
  // Slice 1: §5 names the service and collection operations only (9 outcomes once the contracts are compiled).
  p.write('specs/SPEC.md', spec.replace(/### 5\.2 Single note[\s\S]*?(?=## 6\.)/, ''));
  p.state({ lastCompletedStep: 1, stepName: '01_brainstorming' });
  p.write('specs/logs/02-prototype.md', PROTOTYPE_RECORD);
  let t = p.sdd('transition', '--completed', '02', '--approved-by', 'Wil');
  assert.equal(t.code, 0, t.out);
  let rec = lastRow(p);
  assert.equal(rec.approvedBy, 'Wil');
  assert.deepEqual(rec.outcomes, ['spec:getHealth', 'spec:createNote', 'spec:listNotes'], 'no contracts yet: the operations SPEC.md §5 names');
  assert.equal(rec.outcomesSource, 'spec');
  // Slice 2: the single-note operations (21 outcomes).
  // Each of its stages writes into its file: a question asked, a version shown. The file of the first slice, saved again, is not of this one.
  p.write('specs/logs/01-interview.md', p.read('specs/logs/01-interview.md'));
  t = p.sdd('transition', '--completed', '01');
  assert.equal(t.code, 1, t.out);
  assert.match(t.out, /✗ specs\/logs\/01-interview\.md was not updated during this stage: it says what it said when the stage began/);
  p.write('specs/logs/01-interview.md', `${p.read('specs/logs/01-interview.md')}| 7 | Is one note read, changed and removed on its own? | Yes: the second slice | SPEC §5.2 |\n`);
  t = p.sdd('transition', '--completed', '01');
  assert.equal(t.code, 0, t.out);
  p.write('specs/SPEC.md', spec);
  p.write('specs/logs/02-prototype.md', PROTOTYPE_RECORD);
  t = p.sdd('transition', '--completed', '02', '--approved-by', 'Wil');
  assert.equal(t.code, 1, t.out);
  assert.match(t.out, /✗ specs\/logs\/02-prototype\.md was not updated during this stage: it says what it said when the stage began/);
  p.write('specs/logs/02-prototype.md', `${PROTOTYPE_RECORD}| v1 | 2026-01-08 | the single-note operations | — | — |\n`);
  t = p.sdd('transition', '--completed', '02', '--approved-by', 'Wil');
  assert.equal(t.code, 0, t.out);
  assert.equal(lastRow(p).outcomes.length, 7);
  // Stage 03 compiles the contracts and declares the cadence. Cap 25: 9 and 21 each pass; 30 together would not.
  fs.renameSync(p.at('contracts-later'), p.at('specs/contracts'));
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...manifest, prototypeCadence: 'rolling', sliceCap: 25 }));
  t = p.sdd('transition', '--completed', '03').out;
  assert.match(t, /✓ rolling cadence: 2 accepted slice\(s\) since the last lock, each within cap 25 — #1 9, #2 21 new declared outcome\(s\); 30 in total/);
  assert.match(p.sdd('readiness').out, /slice:\s+rolling cadence — 2 accepted slice\(s\) since the last lock: #1 9, #2 21 new declared outcome\(s\) \(cap 25 per slice\); 30 in total across 7 operation\(s\)/);
  const j = JSON.parse(p.sdd('dashboard', '--json').out);
  assert.equal(j.slice.cadence, 'rolling');
  assert.deepEqual(j.slice.slices.map(s => [s.n, s.size, s.source, s.approvedBy]), [[1, 9, 'spec', 'Wil'], [2, 21, 'spec', 'Wil']]);
  assert.equal(p.sdd('dashboard').code, 0);
  assert.match(p.read('specs/logs/dashboard.html'), /25 declared outcomes per accepted slice.*per accepted slice since the last lock: #1 9 · #2 21 new · 30 in total/);
  // Default cadence, same rows: the whole set is one slice and the cap refuses.
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...manifest, sliceCap: 25 }));
  t = p.sdd('transition', '--completed', '03').out;
  assert.match(t, /✗ slice adds 30 declared outcome\(s\), cap 25 \(30 in total\)/);
  assert.match(p.sdd('readiness').out, /slice:\s+30 new declared outcome\(s\) \(cap 25\); 30 in total/);
});

test('rolling cap: a single accepted slice over the cap still fails; with no accepted row since the lock the whole set is one slice', () => {
  const p = project({ example: true });
  p.state({ lastCompletedStep: 1, stepName: '01_brainstorming' });
  p.write('specs/logs/02-prototype.md', PROTOTYPE_RECORD);
  const t = p.sdd('transition', '--completed', '02', '--approved-by', 'Wil');
  assert.equal(t.code, 0, t.out);
  const rec = lastRow(p);
  assert.equal(rec.outcomesSource, 'contracts');
  assert.equal(rec.outcomes.length, 30, 'contracts exist: the declared outcome keys');
  assert.ok(rec.outcomes.includes('op:updateNote:412'));
  const m = p.json('specs/contracts/manifest.json');
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, prototypeCadence: 'rolling', sliceCap: 25 }));
  assert.match(p.sdd('transition', '--completed', '03').out, /✗ rolling cadence: slice #1 \(accepted \d{4}-\d{2}-\d{2} by Wil\) adds 30 declared outcome\(s\), cap 25 per slice — slices since the last lock: #1 30; 30 in total: split the slice with the user/);
  // After a freeze the row predates the lock: nothing new, no slice to count.
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, prototypeCadence: 'rolling' }));
  freeze(p);
  const lock = p.json('specs/spec.lock.json');
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, prototypeCadence: 'rolling', sliceCap: 15 }));
  assert.match(p.sdd('readiness').out, /slice:\s+rolling cadence — 0 new declared outcome\(s\) \(no accepted prototype recorded its outcomes since the last lock: counted as one slice\) \(cap 15 per slice\); 30 in total/);
  // A lock that froze only 10 of today's outcomes, no accepted prototype since: the whole set is one slice, as under the default cadence.
  p.write('specs/spec.lock.json', JSON.stringify({ ...lock, outcomes: lock.outcomes.slice(0, 10) }));
  assert.match(p.sdd('readiness').out, /✗ rolling cadence, but no accepted prototype recorded its outcomes since the last lock: the whole set counts as one slice — 20 new declared outcome\(s\), cap 15 \(30 in total\)/);
  const { outcomes, ...legacy } = lock;
  p.write('specs/spec.lock.json', JSON.stringify(legacy));
  assert.match(p.sdd('readiness').out, /slice:\s+rolling cadence — unknown \(lock predates outcome recording\) \(cap 15 per slice\); 30 in total/);
});

// ---------- phases: verify what the build already does before rebuilding it ----------

const PLAN = 'specs/IMPLEMENTATION_PHASES.md';
const gradedIds = (p, phase) => L.loadCases(L.projectPaths(p.root)).cases.filter(c => !c.probe && (phase === undefined || c.phase === phase)).map(c => c.id);
/** The report `oracle.cjs run` writes: every graded case passes except `failing`; `only` makes it a filtered run. */
function runReport(p, { failing = [], only = null, lockHash = p.json('specs/spec.lock.json').hash } = {}) {
  const results = L.loadCases(L.projectPaths(p.root)).cases.filter(c => !c.probe && (!only || only.includes(c.id)))
    .map(c => ({ id: c.id, title: c.title, suite: c.suite, phase: c.phase, status: failing.includes(c.id) ? 'fail' : 'pass', failures: [] }));
  fs.mkdirSync(p.at('specs/logs/oracle'), { recursive: true });
  p.write('specs/logs/oracle/run-default.json', JSON.stringify({
    tool: 'sdd-oracle', mode: 'run', target: 'default', lockHash, lockValid: true, filtered: !!only, finishedAt: new Date().toISOString(),
    total: results.length, passed: results.filter(r => r.status === 'pass').length, failed: results.filter(r => r.status === 'fail').length, errored: 0, results,
  }));
}
const boxes = p => ({ open: (p.read(PLAN).match(/^- \[ \]/gm) || []).length, done: (p.read(PLAN).match(/^- \[x\]/gm) || []).length });

test('phases: --tick checks the tasks of the phases whose cases all pass in the latest run on the lock, and no others', () => {
  const p = project({ example: true });
  const plan = p.read(PLAN);
  assert.match(p.sdd('phases', '--tick').out, /✗ no specs\/spec\.lock\.json/);
  freeze(p);
  const none = p.sdd('phases');
  assert.equal(none.code, 1);
  assert.match(none.out, /✗ no oracle run on target "default"/);

  const [bad] = gradedIds(p, 3);
  runReport(p, { failing: [bad] });
  const r = p.sdd('phases');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /✓ Phase 1: Service skeleton — (\d+)\/\1 case\(s\) pass · 0\/3 task\(s\) checked → sdd\.cjs phases --tick/);
  assert.match(r.out, new RegExp(`✗ Phase 3: List — \\d+/\\d+ case\\(s\\) pass; failing: ${bad} · 0/2 task\\(s\\) checked`));
  assert.match(r.out, /Not green: phase 3 → the Stage 05 loop/);
  assert.deepEqual(boxes(p), { open: 14, done: 0 }, 'a report checks nothing');

  const t = p.sdd('phases', '--tick');
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /✓ Phase 2: Create and read — .* · 4\/4 task\(s\) checked \(4 now\)/);
  assert.match(t.out, /Checked 12 task\(s\)/);
  assert.deepEqual(boxes(p), { open: 2, done: 12 });
  assert.match(p.read(PLAN), /## Phase 3: List\r?\n- \[ \] Task 1/, 'the phase with a failing case stays open');
  assert.equal((p.read(PLAN).match(/\r\n/g) || []).length, (plan.match(/\r\n/g) || []).length, 'line endings are kept');
  assert.equal(p.sdd('verify').code, 0, 'the plan is outside the lock');

  // a run made against another lock shows progress; it is not evidence
  runReport(p, { lockHash: 'f'.repeat(64) });
  assert.match(p.sdd('phases').out, /⚠ that run was not made against the current, intact lock/);
  const off = p.sdd('phases', '--tick');
  assert.equal(off.code, 1);
  assert.match(off.out, /✗ the latest oracle run on "default" was not made against the current, intact lock/);
  assert.deepEqual(boxes(p), { open: 2, done: 12 });

  // a case that did not run has not passed: a filtered run cannot check the phases it left out
  p.write(PLAN, plan);
  const [skipped, ...ranOfPhase2] = gradedIds(p, 2);
  runReport(p, { only: [...gradedIds(p, 1), ...ranOfPhase2] });
  const part = p.sdd('phases', '--tick');
  assert.match(part.out, /✓ Phase 1: .* 3\/3 task\(s\) checked \(3 now\)/);
  assert.match(part.out, new RegExp(`✗ Phase 2: .*; not in this run: ${skipped} · 0/4 task\\(s\\) checked`));
  assert.deepEqual(boxes(p), { open: 11, done: 3 });

  // a checked phase whose cases fail later is reported and left as it is
  runReport(p, { failing: [gradedIds(p, 1)[0]] });
  const back = p.sdd('phases', '--tick');
  assert.match(back.out, /✗ Phase 1: .* ⚠ 3 checked although its cases do not all pass/);
  assert.match(back.out, /Not green: phase 1 →/);
  assert.deepEqual(boxes(p), { open: 0, done: 14 });
});

test('phases: a phase without oracle cases is green when the frozen UI specs pass', () => {
  const p = project({ example: true });
  const m = p.json('specs/contracts/manifest.json');
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, interfaces: ['http', 'browser'] }));
  fs.mkdirSync(p.at('specs/fixtures/ui'), { recursive: true });
  p.write('specs/fixtures/ui/playwright.config.ts', 'export default { retries: 0 };\n');
  p.write('specs/fixtures/ui/notes.spec.ts', '// covers: screen:notes\n');
  p.write(PLAN, `${p.read(PLAN)}\n## Phase 6: Screens\n- [ ] Task 1: the notes list screen\n`);
  freeze(p);
  runReport(p);
  const before = p.sdd('phases', '--tick');
  assert.match(before.out, /✗ Phase 6: Screens — no oracle cases; no specs\/logs\/ui-e2e\.json/);
  assert.deepEqual(boxes(p), { open: 1, done: 14 });
  // the report of a run that began after the freeze, as the JSON reporter of Playwright writes it (2 s ahead: later than the lock on any clock)
  p.write('specs/logs/ui-e2e.json', JSON.stringify({ suites: [{ file: 'notes.spec.ts' }], stats: { startTime: new Date(Date.now() + 2000).toISOString(), duration: 900, expected: 2, unexpected: 0, flaky: 0 } }));
  const after = p.sdd('phases', '--tick');
  assert.match(after.out, /✓ Phase 6: Screens — no oracle cases; UI specs: 2 passed, 0 failed, 0 flaky · 1\/1 task\(s\) checked \(1 now\)/);
  assert.match(after.out, /Every phase is green/);
  assert.deepEqual(boxes(p), { open: 0, done: 15 });
});

test('export: check passes in the build-B workspace, which has no decision log: the decisions the manifest and the cases name cannot be looked up there', () => {
  const p = withPipeline(project({ example: true }));
  p.state({ lastCompletedStep: 3, stepName: '03_hardening' });
  // a two-build project with a profile override: the manifest names two decisions
  const m = p.json('specs/contracts/manifest.json');
  const l2 = { ...m, equivalenceTarget: 2, equivalenceTargetDecision: 'DEC002', profileOverrides: [{ rule: 'PAGE-2', override: 'changed for this project', decision: 'DEC003' }] };
  p.write('specs/contracts/manifest.json', JSON.stringify(l2));
  p.write('specs/SPEC.md', p.read('specs/SPEC.md').replace(/## 11\. Equivalence Profile Overrides\r?\nNone\./, '## 11. Equivalence Profile Overrides\n| Rule | Override | Decision |\n|---|---|---|\n| PAGE-2 | changed for this project | DEC003 |'));
  assert.match(p.read('specs/SPEC.md'), /\| PAGE-2 \| changed for this project \| DEC003 \|/);
  // where the log exists, a decision that is not in it is still an error
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...l2, equivalenceTargetDecision: 'DEC999' }));
  assert.match(p.sdd('check').out, /✗ manifest.equivalenceTargetDecision must cite a DECnnn entry/);
  p.write('specs/contracts/manifest.json', JSON.stringify(l2));
  // an overridden rule drops the generated cases that state it: the profile cases are derived again, then the probes
  assert.match(p.sdd('check').out, /✗ specs\/fixtures\/cases\/generated-profile\.json is not what `oracle\.cjs gen-profile-cases` derives/);
  assert.equal(oracle(p, 'gen-profile-cases').code, 0);
  assert.equal(oracle(p, 'gen-probes').code, 0);
  freeze(p);
  const out = tmp('sdd-b-');
  const e = p.sdd('export', out);
  assert.equal(e.code, 0, e.out);
  assert.ok(!fs.existsSync(path.join(out, 'specs/DECISION_LOG.md')), 'the decision log is not part of the frozen set');
  const b = spawnSync(process.execPath, [SDD, 'check', '--root', out], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  assert.match(b.stdout, /equivalence target: L2/);
  assert.match(b.stdout, /1 documented profile override\(s\)/);
  assert.match(b.stdout, /generated profile cases: \d+, as `oracle\.cjs gen-profile-cases` derives them \(6 not generated: /, 'derived again in the workspace of build B, from the frozen set alone');
  assert.match(b.stdout, /5 decision citation\(s\) not looked up: this workspace has no specs\/DECISION_LOG\.md/);
});

// ---------- citations: every derivedFrom entry names something that exists ----------

/**
 * A hand-written case added to the example, whose citations are the test's to replace. No coverage depends on
 * it: the generated cases state the same outcome. (The example itself writes no profile-only case by hand.)
 */
function citing(p) {
  const file = 'specs/fixtures/cases/extra.json';
  const good = ['profile HTTP-6'];
  const c = { id: 'EXTRA-001', title: 'The health endpoint answers ok', phase: 1, derivedFrom: good, steps: [{ http: { method: 'GET', path: '/healthz' }, expect: { status: 200, headers: { 'content-type': 'application/json' }, body: { status: 'ok' } } }] };
  return { id: c.id, good, check: cites => { p.write(file, JSON.stringify({ suite: 'extra', cases: [{ ...c, derivedFrom: cites }] })); return p.sdd('check').out; } };
}

test('check: a citation that names no section, invariant, profile rule, contract entry or decision fails, with the case and the citation', () => {
  const p = project({ example: true });
  // the hand-written cases cite SPEC.md and the decisions; how often the generated ones cite the profile and the contracts is the generator's business
  assert.match(p.sdd('check').out, new RegExp(`citations in ${HELD.graded} case\\(s\\): SPEC 16 · profile \\d+ · contracts \\d+ · decisions 5 · recordings 0\\n`));
  const { id, good, check } = citing(p);
  const bad = {
    'SPEC §99': 'SPEC\\.md and its modules have no section 99',
    'SPEC V99': 'SPEC declares no invariant V99',
    'spec/orders.md §1': 'there is no spec module specs/spec/orders\\.md',
    'profile HTTP-99': 'the Equivalence Profile has no rule HTTP-99',
    'openapi nopeOperation 200': 'the openapi contract names no "nopeOperation"',
    'openapi createNote 599': 'createNote declares no 599 response in openapi',
    'errors NOPE': 'the errors contract names no "NOPE"',
    'statecharts note.archive': 'the statecharts contract names no "note\\.archive"',
    'schema invoices': 'the schema contract names no "invoices"',
    'schema notes.price': 'the schema contract names no "notes\\.price"',
    'cli add': 'specs/contracts/ has no cli contract',
    DEC999: 'DECISION_LOG\\.md has no row DEC999',
  };
  const out = check([...good, ...Object.keys(bad)]);
  for (const [cite, why] of Object.entries(bad)) assert.match(out, new RegExp(`✗ \\S+ ${id}: derivedFrom "${L.escapeRegex(cite)}" names nothing: ${why}\\n`));
  assert.match(out, /FAIL: 12 error\(s\)/);
  // every form the example uses resolves, with words after the recognized part left alone
  assert.match(check(['SPEC.md §5.2 delete', 'SPEC §8 V2', 'profile HTTP-9 steps 4-5', 'openapi createNote 201', 'openapi NoteCreate', 'openapi /notes methods', 'errors NOT_FOUND', 'statecharts note.publish', 'statecharts note.draft', 'statecharts illegalTransitionError', 'errors typeBaseUri', 'schema notes.title', 'schema NOTES', 'DEC002']), /PASS \(0 warning\(s\)\)/);
});

test('check: a decision row and a recording are not sources; free text is reported, not refused; an overridden rule is cited with SPEC §11', () => {
  const p = project({ example: true });
  const { id, good, check } = citing(p);
  assert.match(check(['DEC002', 'recorded:default@2026-01-01T00:00:00.000Z']), new RegExp(`✗ \\S+ ${id}: derivedFrom cites no source in the frozen set`));
  const free = check(['see the design notes']);
  assert.match(free, new RegExp(`⚠ 1 derivedFrom entry is in a form no tool can check \\(oracle-standard\\.md §Citations\\): ${id} "see the design notes"`));
  assert.match(free, /PASS \(1 warning\(s\)\)/);
  // a numbered clause that is a list item or a table row can be cited like a heading
  p.write('specs/SPEC.md', `${p.read('specs/SPEC.md')}\n- **5.2.7** Deleting a note twice answers 404 the second time.\n`);
  assert.match(check([...good, 'SPEC §5.2.7']), /PASS \(0 warning\(s\)\)/);
  assert.match(check([...good, 'SPEC §5.2.8']), /derivedFrom "SPEC §5\.2\.8" names nothing: SPEC\.md and its modules have no section 5\.2\.8/);
  // SPEC §11 overrides the rule this case cites
  const rule = L.citationTargets(good[0])[0].id;
  const m = p.json('specs/contracts/manifest.json');
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, profileOverrides: [{ rule, override: 'changed for this project', decision: 'DEC002' }] }));
  p.write('specs/SPEC.md', p.read('specs/SPEC.md').replace(/## 11\. Equivalence Profile Overrides\r?\nNone\./, `## 11. Equivalence Profile Overrides\n| Rule | Override | Decision |\n|---|---|---|\n| ${rule} | changed for this project | DEC002 |`));
  assert.match(check(good), new RegExp(`⚠ \\d+ case\\(s\\) cite profile ${rule}, which SPEC §11 overrides, without citing SPEC §11: .*${id}`));
  assert.doesNotMatch(check([...good, 'SPEC §11']), new RegExp(`without citing SPEC §11: [^\\n]*${id}\\b`));
});

test('cites: the cases behind a section (with its subsections), a rule, a contract entry or a decision', () => {
  const p = project({ example: true });
  const all = p.sdd('cites').out;
  assert.match(all, /^ {3}6 {2}SPEC §5\.2$/m);
  assert.match(all, new RegExp(`\\d+ cited target\\(s\\) in ${HELD.graded} graded case\\(s\\)`));
  const sec = p.sdd('cites', 'SPEC §5').out;
  assert.match(sec, /7 graded case\(s\) cite "SPEC §5":/);
  assert.match(sec, /oracle\.cjs run --case NOTE-010,NOTE-065,NOTE-067,NOTE-069,NOTE-053,NOTE-050,NOTE-070/);
  assert.match(p.sdd('cites', 'SPEC.md §5.1').out, /1 graded case\(s\) cite "SPEC\.md §5\.1":\n {2}NOTE-010 /);
  // a contract entry is cited by the generated cases that state it; an operation, through each of its outcomes
  const outcome = /(\d+) graded case\(s\) cite "openapi getNote 404":\n {2}PROF-\d{3} {2}phase 2 {2}getNote: /.exec(p.sdd('cites', 'openapi getNote 404').out);
  const operation = /(\d+) graded case\(s\) cite "openapi getNote":\n {2}NOTE-010 /.exec(p.sdd('cites', 'openapi getNote').out);
  assert.ok(outcome && operation && Number(operation[1]) > Number(outcome[1]), `${outcome} / ${operation}`);
  assert.match(p.sdd('cites', 'DEC004').out, /1 graded case\(s\) cite "DEC004":\n {2}NOTE-059 /);
  assert.match(p.sdd('cites', 'SPEC §99').out, /No graded case cites "SPEC §99"/);
});

test('diff-expect: a prediction that cites only decision rows has no source in the frozen set', () => {
  const cited = derivedFrom => oneCase(FULL, derivedFrom);
  const r = diffExpect(project(), cited(['SPEC §5.1']), cited(['DEC002']));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /X-001 : B cites only decision rows/);
  assert.match(r.out, /1 with gaps, 1 gap\(s\)/);
  assert.equal(diffExpect(project(), cited(['SPEC §5.1']), cited(['DEC002', 'profile HTTP-1'])).code, 0);
});

test('check: an operation outcome that no step states headers for is reported, since oracle run holds it to none there', () => {
  const p = project({ example: true });
  const ok = p.sdd('check');
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /response headers stated: 30\/30 operation outcome\(s\)/);
  assert.doesNotMatch(ok.out, /no step that states headers/);
  // Editing a published note is a domain rule with one case: without its headers, nothing holds that response to the contractual set.
  const file = 'specs/fixtures/cases/publish.json';
  const data = p.json(file);
  delete data.cases.find(c => c.id === 'NOTE-053').steps.find(s => s.expect.status === 409).expect.headers;
  p.write(file, JSON.stringify(data, null, 2));
  const r = p.sdd('check');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /response headers stated: 29\/30 operation outcome\(s\)/);
  assert.match(r.out, /⚠[^\n]*1 operation outcome\(s\) have no step that states headers — a contractual header sent there by mistake passes oracle run \(state `headers` on one step of each; `\{\}` says "none"\): op:updateNote:409\n/);
});

// ---------- run: headers are stated as a set (profile HTTP-10) ----------

test('run: a step that states headers states every contractual header of the response; a step without headers is held to none', async () => {
  const p = project();
  fs.mkdirSync(p.at('specs/fixtures/cases'), { recursive: true });
  fs.mkdirSync(p.at('requests'));
  const create = { method: 'POST', path: '/notes', body: { title: 'a' } };
  const all = { 'content-type': 'application/json', location: { $regex: '^/notes/' }, etag: '"v1"', 'x-total-count': '1' };
  const but = name => Object.fromEntries(Object.entries(all).filter(([k]) => k !== name));
  const one = (id, title, expect, http = create) => ({ id, title, phase: 1, derivedFrom: ['SPEC §5.1'], steps: [{ http, expect }] });
  p.write('specs/fixtures/cases/h.json', JSON.stringify({ suite: 'h', cases: [
    one('H-001', 'Every contractual header named; X-Request-Id is outside the contract', { status: 201, headers: all }),
    one('H-002', 'No headers stated', { status: 201 }),
    one('H-003', 'ETag not named', { status: 201, headers: but('etag') }),
    one('H-004', 'A header SPEC adds to the contract, not named', { status: 201, headers: but('x-total-count') }),
    one('H-005', 'An empty set says none', { status: 201, headers: {} }),
    one('H-006', 'Named as absent, and sent', { status: 201, headers: { ...all, etag: { $absent: true } } }),
    { id: 'H-007', title: 'Each concurrent response states its own', phase: 1, derivedFrom: ['SPEC §5.2'], steps: [{
      parallel: [{ method: 'PUT', path: '/notes/n1', body: { version: 1 } }, { method: 'PUT', path: '/notes/n1', body: { version: 7 } }],
      expect: { responses: [{ status: 412, headers: { 'content-type': 'application/problem+json' } }, { status: 200, headers: { 'content-type': 'application/json', etag: '"v2"' } }] },
    }] },
  ] }));
  p.write('requests/d.json', JSON.stringify({ suite: 'requests', cases: [{ id: 'H-008', title: 'Predict: DELETE /notes/n1', derivedFrom: ['SPEC §5.3'], steps: [{ http: { method: 'DELETE', path: '/notes/n1' } }] }] }));
  const unnamed = h => new RegExp(`[^\\n]*\\n[^\\n]*headers\\.${h}: contractual header the expectation does not name \\(HTTP-10: it appears only where its rule requires\\)`);
  let build = await startBuild(p);
  try {
    target(p, build);
    // A response with no contractual header and no body is recorded as exactly that.
    const rec = oracle(p, 'record', '--target', 'default', '--cases-dir', p.at('requests'), '--out', p.at('recorded/recorded.json'));
    assert.equal(rec.code, 0, rec.out);
    const recorded = p.json('recorded/recorded.json');
    assert.deepEqual(recorded.cases[0].steps[0].expect, { status: 204, headers: {}, body: { $absent: true } });
    p.write('specs/fixtures/cases/recorded.json', JSON.stringify(recorded));

    const r = oracle(p, 'run');
    assert.equal(r.code, 1, r.out);
    for (const id of ['H-001', 'H-002', 'H-007', 'H-008']) assert.match(r.out, new RegExp(`✓ ${id}`));
    assert.match(r.out, new RegExp('✗ H-003' + unnamed('etag').source));
    assert.match(r.out, new RegExp('✗ H-004' + unnamed('x-total-count').source));
    assert.match(r.out, new RegExp('✗ H-005' + unnamed('content-type').source));
    assert.match(r.out, /✗ H-006[^\n]*\n[^\n]*headers\.etag: expected header to be absent/);
    const failed = Object.fromEntries(p.json('specs/logs/oracle/run-default.json').results.filter(x => x.status === 'fail').map(x => [x.id, x.failures.map(f => f.path)]));
    assert.deepEqual(failed, { 'H-003': ['headers.etag'], 'H-004': ['headers.x-total-count'], 'H-005': ['headers.content-type', 'headers.location', 'headers.etag', 'headers.x-total-count'], 'H-006': ['headers.etag'] });

    // An ETag on an error and on a 204: no rule puts one there.
    await build.stop();
    build = await startBuild(p, 'stray');
    target(p, build);
    const s = oracle(p, 'run', '--case', 'H-001,H-007,H-008');
    assert.equal(s.code, 1, s.out);
    assert.match(s.out, /✓ H-001/);
    assert.match(s.out, /✗ H-007[^\n]*\n[^\n]*responses: no order-insensitive assignment of responses matches the expectations/);
    assert.match(s.out, new RegExp('✗ H-008' + unnamed('etag').source));
  } finally {
    await build.stop();
  }
});

// ---------- one build, observed twice (oracle.cjs repeat) and held against its baseline ----------

/** A project at the door of Stage 07 with everything but the repeat report: lock, green run, checked tasks, reconciliation, report. */
function certifiable() {
  const p = project({ example: true });
  freeze(p);
  p.state({ lastCompletedStep: 6, stepName: '05_development_swarm', timestamp: '2026-01-01T00:00:00Z' });
  runReport(p);
  assert.equal(p.sdd('phases', '--tick').code, 0);
  assert.equal(boxes(p).open, 0);
  p.write('specs/dev-swarm-reconciliation.md', '| Area | Contract | Drift |\n|---|---|---|\n| endpoints | openapi.yaml | ✅ |\n');
  equivalenceReport(p);
  return p;
}

/** The Stage 07 report: the certified level, and what one build leaves open as the tool prints it now (proof-facts.test.cjs). Each certification writes it anew. */
function equivalenceReport(p) {
  const open = p.sdd('proof-facts');
  assert.equal(open.code, 0, open.out);
  p.write('specs/EQUIVALENCE_REPORT.md', `# Equivalence Report\n| Certified level | L1 Oracle-conformant |\n\n## What one build leaves open\n\n${open.out}`);
}

/** A report as `oracle.cjs repeat` writes it, with the observations file beside it. `over` changes fields. */
function repeatReport(p, over = {}) {
  const lock = fs.existsSync(p.at('specs/spec.lock.json')) ? p.json('specs/spec.lock.json') : null;
  fs.mkdirSync(p.at('specs/logs/oracle'), { recursive: true });
  p.write('specs/logs/oracle/observed-default.json', JSON.stringify({ target: 'default', cases: { 'NOTE-001': { gen: { named: [], seq: [] }, steps: [] } } }) + '\n');
  p.write('specs/logs/oracle/repeat-default.json', JSON.stringify({
    tool: 'sdd-oracle', mode: 'repeat', target: 'default', twin: null,
    lockHash: lock ? lock.hash : null, lockValid: !!lock, lockVersion: lock ? lock.lockVersion : null,
    fixturesHash: L.hashTree(p.at('specs/fixtures/cases')), configHash: L.hashTree(p.at('specs/fixtures/oracle.config.json')),
    filtered: false, finishedAt: new Date().toISOString(), totalCases: 163, divergentCases: 0, errored: 0, divergences: [], errors: [], baseline: null,
    observed: { file: 'observed-default.json', hash: L.hashFile(p.at('specs/logs/oracle/observed-default.json')), cases: 1 },
    ...over,
  }));
}
const differs = id => ({ divergentCases: 1, divergences: [{ case: id, step: 1, where: 'body', path: '$.id', reason: 'value differs' }] });

test('07: one build is observed twice — a fresh, unfiltered repeat report on the lock, with nothing divergent', () => {
  const p = certifiable();
  const gate = () => p.sdd('transition', '--completed', '07').out;
  assert.match(gate(), /✗ no oracle repeat report on target "default": every case and probe observed twice on the one build \(oracle\.cjs repeat\)/);
  repeatReport(p, { lockHash: 'another' });
  assert.match(gate(), /✗ oracle repeat: the latest report was not made against the current, intact lock; re-run/);
  repeatReport(p, { filtered: true });
  assert.match(gate(), /✗ oracle repeat was filtered \(--phase\/--case\/--suite\); run it unfiltered/);
  repeatReport(p, { finishedAt: '2025-12-31T00:00:00.000Z' });
  assert.match(gate(), /✗ latest oracle repeat \(2025-12-31T00:00:00\.000Z\) predates this stage/);
  repeatReport(p, { errored: 1, errors: [{ case: 'GEN-007', a: 'timed out after 10000ms', b: null }] });
  assert.match(gate(), /✗ oracle repeat on "default": 1 case\(s\) errored \(GEN-007\)/);
  repeatReport(p, differs('GEN-012'));
  assert.match(gate(), /✗ oracle repeat on "default": 1 case\(s\) differ between two observations of one build \(GEN-012\) — a value that varies is declared in SPEC §9 and variablePaths \(Stage 00\); anything else is nondeterminism in the build or a reset hook that leaves state behind/);
  repeatReport(p);
  fs.appendFileSync(p.at('specs/logs/oracle/observed-default.json'), ' ');
  assert.match(gate(), /✗ oracle repeat: the observations of the report \(specs\/logs\/oracle\/observed-default\.json\) are missing or changed; re-run/);
  assert.equal(fs.existsSync(p.at('specs/logs/oracle/baseline.json')), false, 'a refused transition keeps no baseline');

  repeatReport(p, { twin: 'a' });
  assert.match(p.sdd('status').out, /repeat: 163 case\(s\) observed twice on "default" and "a": 0 divergent, 0 errored at /);
  assert.deepEqual(JSON.parse(p.sdd('dashboard', '--json').out).oracle.repeat, { target: 'default', twin: 'a', cases: 163, divergent: 0, changed: null, at: p.json('specs/logs/oracle/repeat-default.json').finishedAt, filtered: false });
  const t = p.sdd('transition', '--completed', '07');
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /✓ oracle repeat on "default" and its second instance "a": 163 case\(s\) and probe\(s\) observed twice, zero divergences; these observations become the baseline of this lock\n/);
  assert.match(t.out, /baseline: what the build answered to 1 case\(s\) and probe\(s\) → specs\/logs\/oracle\/baseline\.json/);
  assert.match(t.out, /✓ EQUIVALENCE_REPORT\.md states what one build leaves open as `sdd\.cjs proof-facts` prints it \(5 rows; no value in them is refused/);
  const base = p.json('specs/logs/oracle/baseline.json');
  assert.deepEqual([base.mode, base.target, base.lockHash, Object.keys(base.cases)], ['baseline', 'default', p.json('specs/spec.lock.json').hash, ['NOTE-001']]);
  const record = JSON.parse(p.read('specs/logs/transitions.jsonl').trim().split('\n').pop());
  assert.deepEqual(record.baseline, { cases: 1, observedAt: base.observedAt, hash: L.hashFile(p.at('specs/logs/oracle/baseline.json')), comparedWith: null });
  assert.match(p.read('specs/logs/dashboard.html'), /<dt>Repeat<\/dt>/);
});

test('07 again on the same lock: the build is held against what it answered when it was certified', () => {
  const p = certifiable();
  repeatReport(p);
  assert.equal(p.sdd('transition', '--completed', '07').code, 0);
  const base = p.json('specs/logs/oracle/baseline.json');
  // A change that leaves the frozen set alone (Class 0: 05 → 07). The state is set by hand so that reports written now are fresh.
  p.state({ lastCompletedStep: 6, stepName: '05_development_swarm', timestamp: '2026-01-01T00:00:00Z' });
  equivalenceReport(p);
  const gate = () => p.sdd('transition', '--completed', '07');
  const compared = over => ({ baseline: { lockHash: base.lockHash, observedAt: base.observedAt, certifiedAt: base.certifiedAt, comparedCases: 163, divergentCases: 0, divergences: [], missing: [], ...over } });

  repeatReport(p);
  assert.match(gate().out, new RegExp(`✗ oracle repeat: the report was not compared with the baseline of this lock \\(specs/logs/oracle/baseline\\.json, kept ${base.certifiedAt.replace(/\./g, '\\.')}\\); re-run`));
  repeatReport(p, compared({ divergentCases: 2, divergences: [{ case: 'GEN-074', step: 2, where: 'status', path: 'status', reason: 'status differs' }, { case: 'GEN-083', step: 2, where: 'status', path: 'status', reason: 'status differs' }] }));
  assert.match(gate().out, /✗ oracle repeat: 2 case\(s\) no longer behave as when this lock was certified on [^ ]+ \(GEN-074, GEN-083\) — a change that leaves the frozen set alone leaves the behaviour alone: undo it, or pin the new behaviour \(Stage 00\)/);
  assert.match(p.sdd('status').out, /repeat: 163 case\(s\) observed twice on "default": 0 divergent, 0 errored, 2 changed since certification at /);
  assert.equal(p.json('specs/logs/oracle/baseline.json').certifiedAt, base.certifiedAt, 'a refused transition leaves the baseline as it was');

  // The baseline cannot be dropped or emptied to pass: the transition that certified this lock recorded it.
  const written = p.read('specs/logs/oracle/baseline.json');
  const gone = /✗ oracle repeat: this lock was certified on [^ ,]+, and the observations kept then \(specs\/logs\/oracle\/baseline\.json\) are missing or are not the ones that transition wrote; restore the file from version control/;
  p.write('specs/logs/oracle/baseline.json', JSON.stringify({ ...base, cases: {} }) + '\n');
  repeatReport(p, compared());
  assert.match(gate().out, gone);
  fs.rmSync(p.at('specs/logs/oracle/baseline.json'));
  repeatReport(p);
  assert.match(gate().out, gone);
  p.write('specs/logs/oracle/baseline.json', written.replace(/\n/g, '\r\n')); // as a checkout with other line endings restores it

  repeatReport(p, compared());
  const t = gate();
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /✓ oracle repeat on "default": 163 case\(s\) and probe\(s\) observed twice, zero divergences; same behaviour as when this lock was certified on /);
  const next = p.json('specs/logs/oracle/baseline.json');
  assert.ok(next.certifiedAt > base.certifiedAt, 'the baseline is the latest certified build');
  assert.equal(JSON.parse(p.read('specs/logs/transitions.jsonl').trim().split('\n').pop()).baseline.comparedWith, base.certifiedAt);

  // A baseline that is lost for good: the loss is a row of the decision log, and the certification says what it compared with.
  p.state({ lastCompletedStep: 6, stepName: '05_development_swarm', timestamp: '2026-01-01T00:00:00Z' });
  // the lock was certified before this change: the report of the certification before says "the first", and is refused
  assert.match(gate().out, /✗ EQUIVALENCE_REPORT\.md states "Spec changes after the freeze" otherwise than the tools recorded/);
  equivalenceReport(p);
  fs.rmSync(p.at('specs/logs/oracle/baseline.json'));
  repeatReport(p);
  assert.match(gate().out, gone);
  p.write('specs/DECISION_LOG.md', p.read('specs/DECISION_LOG.md') + `| DEC900 | 2026-01-02 | The observations kept at ${next.certifiedAt} (baseline.json) were lost with the logs folder | this certification is compared with nothing | user |\n`);
  const lost = gate();
  assert.equal(lost.code, 0, lost.out);
  assert.match(lost.out, new RegExp(`zero divergences; the baseline of ${next.certifiedAt.replace(/\./g, '\\.')} is lost \\(recorded in DECISION_LOG\\): these observations become the baseline of this lock`));
  assert.equal(fs.existsSync(p.at('specs/logs/oracle/baseline.json')), true);

  // The frozen set changes (a new lock): the cases are the regression guard across that change, and the baseline starts again.
  p.write('specs/SPEC.md', p.read('specs/SPEC.md') + '\n<!-- a Spec Change Request -->\n');
  freeze(p);
  p.state({ lastCompletedStep: 6, stepName: '05_development_swarm', timestamp: '2026-01-01T00:00:00Z' });
  equivalenceReport(p);
  assert.match(p.read('specs/EQUIVALENCE_REPORT.md'), /\| Spec changes after the freeze \| 1 re-freeze\(s\) after lock v1 \(\d{4}-\d\d-\d\d\), certified before this change: v2 "test"; /);
  runReport(p);
  repeatReport(p);
  const again = gate();
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /zero divergences; these observations become the baseline of this lock/);
  assert.equal(p.json('specs/logs/oracle/baseline.json').lockHash, p.json('specs/spec.lock.json').hash);
});

test('04: the prototype is observed twice before the freeze, on the cases and the oracle configuration as they are', () => {
  const p = project({ example: true });
  p.state({ lastCompletedStep: 3, stepName: '03_hardening', timestamp: '2026-01-01T00:00:00Z' });
  const gate = () => p.sdd('transition', '--completed', '04').out;
  assert.match(gate(), /✗ no oracle repeat report on target "default"/);
  repeatReport(p); // no lock yet: the report is bound to the cases and the configuration
  assert.match(gate(), /✓ oracle repeat on "default": 163 case\(s\) and probe\(s\) observed twice, zero divergences\n/);
  repeatReport(p, differs('GEN-012'));
  assert.match(gate(), /✗ oracle repeat on "default": 1 case\(s\) differ between two observations of one build \(GEN-012\) — a value that varies is declared in SPEC §9 and variablePaths \(before the freeze\)/);
  repeatReport(p);
  const config = p.json('specs/fixtures/oracle.config.json');
  p.write('specs/fixtures/oracle.config.json', JSON.stringify({ ...config, variablePaths: [...config.variablePaths, '$.trace'] }));
  assert.match(gate(), /✗ oracle repeat: the latest report was not made with the current cases and oracle\.config\.json; re-run/);
});

test('L2: two observations of one build are not a second build', () => {
  const p = certifiable();
  const m = p.json('specs/contracts/manifest.json');
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...m, equivalenceTarget: 2 }));
  freeze(p);
  runReport(p);
  repeatReport(p, { twin: 'b' });
  const gate = () => p.sdd('transition', '--completed', '07').out;
  assert.match(gate(), /✓ oracle repeat on "default" and its second instance "b"/);
  assert.match(gate(), /✗ no oracle diff report between two independent builds/);
  const lock = p.json('specs/spec.lock.json');
  // A diff whose "build B workspace" is this very workspace carries the right lock by construction.
  p.write('specs/logs/oracle/diff-a-b.json', JSON.stringify({ mode: 'diff', a: 'a', b: 'b', lockHash: lock.hash, lockValid: true, bRoot: p.root, bLockHash: lock.hash, bLockValid: true, filtered: false, finishedAt: new Date().toISOString(), totalCases: 163, divergentCases: 0, errored: 0, divergences: [], errors: [] }));
  assert.match(gate(), /✗ oracle diff: build B's workspace \(--b-root\) is this workspace; two instances of one build are not a second build/);
  const o = oracle(p, 'diff', '--b-root', p.root);
  assert.equal(o.code, 2, o.out);
  assert.match(o.out, /--b-root is this workspace\. Build B lives in its own exported workspace \(sdd\.cjs export\); two instances of one build are not a second build\. To observe one build twice: oracle\.cjs repeat/);
});
