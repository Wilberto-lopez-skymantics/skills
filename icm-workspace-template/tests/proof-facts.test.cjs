#!/usr/bin/env node
/**
 * Tests for `sdd.cjs proof-facts`: what one build leaves open, in five rows of what the tools recorded, for the
 * user who decides whether to ask for a proof build; and for the Stage 07 gate that holds EQUIVALENCE_REPORT.md to
 * those rows.
 * Black-box: each test runs the real CLIs with --root against a throwaway copy of the notes-service example.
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
const SCRIPTS = path.join(TEMPLATE, 'specs/.sdd/scripts');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');
const L = require(path.join(SCRIPTS, 'sdd-lib.cjs'));

const STATE = 'specs/.sdd/_config/sdd-state.json';
const TRANSITIONS = 'specs/logs/transitions.jsonl';
const DIARY = 'specs/logs/activity.jsonl';
const REPORT = 'specs/EQUIVALENCE_REPORT.md';
const SUITES = ['create.json', 'list.json', 'publish.json', 'update.json']; // the hand-written cases of the example
const LABELS = ['Spec changes after the freeze', 'Interpretation diff', 'What no case would notice', 'Spec-only prediction', 'Spec-only author'];
const WORKSPACE = 'the prediction came out of a predictor workspace, a folder outside the project with the spec, the contracts and the requests, and without the prototype, its recordings or the logs (what else its author could read, the tool cannot see)';

const scratch = [];
process.on('exit', () => {
  if (process.env.SDD_TEST_KEEP) return;
  for (const dir of scratch) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a locked file: left to the system */ } }
});

/** The example as a project of its own, with a sibling directory for the folder of a spec-only author. */
function project() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-facts-'));
  scratch.push(base);
  const root = path.join(base, 'notes');
  fs.cpSync(EXAMPLE, path.join(root, 'specs'), { recursive: true });
  const at = rel => path.join(root, rel);
  const write = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
  const json = rel => JSON.parse(fs.readFileSync(at(rel), 'utf8'));
  const run = (tool, ...args) => {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, tool), ...args, '--root', root], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const p = { base, root, at, write, json, read: rel => fs.readFileSync(at(rel), 'utf8'), sdd: (...a) => run('sdd.cjs', ...a), oracle: (...a) => run('oracle.cjs', ...a), ws: name => path.join(base, name) };
  p.state = s => write(STATE, JSON.stringify({ projectType: 'backend-service', ...s }));
  p.state({ lastCompletedStep: 3, stepName: '03_hardening' });
  return p;
}

/** The rows by key, and the whole answer of --json. */
function facts(p) {
  const r = p.sdd('proof-facts', '--json');
  assert.equal(r.code, 0, r.out);
  const all = JSON.parse(r.out);
  assert.deepEqual(all.rows.map(x => x.label), LABELS);
  return { ...Object.fromEntries(all.rows.map(x => [x.key, x.text])), data: all.data };
}

/** A freeze is of a page: `sdd.cjs preview` writes it first. → the lock it wrote. */
function freeze(p, reason = 'the first slice') {
  const pv = p.sdd('preview');
  assert.equal(pv.code, 0, pv.out);
  const f = p.sdd('freeze', '--reason', reason, '--approved-by', 'tester');
  assert.equal(f.code, 0, f.out);
  return p.json('specs/spec.lock.json');
}
/** A change to the frozen set that `check` accepts: one more sentence at the end of the spec. */
const amend = (p, words) => fs.appendFileSync(p.at('specs/SPEC.md'), `\n${words}\n`);

/** The author at work in its folder: every case gets the expectations and citations a good reading arrives at. */
function predict(p, ws) {
  const byId = new Map();
  for (const f of SUITES) for (const c of p.json(`specs/fixtures/cases/${f}`).cases) byId.set(c.id, c);
  for (const file of L.listFiles(path.join(ws, 'predict'))) {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const c of d.cases) {
      c.derivedFrom = byId.get(c.id).derivedFrom;
      c.steps.forEach((s, i) => { s.expect = byId.get(c.id).steps[i].expect; });
    }
    fs.writeFileSync(file, JSON.stringify(d, null, 2));
  }
}
/** Export a folder for the author, let it predict the frozen cases, bring the prediction back, and compare. */
function dualAuthor(p, { author = null, label = 'final' } = {}) {
  const ws = p.ws('author');
  const e = p.sdd('export', '--predictor', ws, '--requests', p.at('specs/fixtures/cases'));
  assert.equal(e.code, 0, e.out);
  predict(p, ws);
  const out = p.at('specs/changes/oracle-b');
  const imp = p.sdd('import', '--predictor', ws, '--out', out, ...(author ? ['--author', author] : []));
  assert.equal(imp.code, 0, imp.out);
  const d = p.oracle('diff-expect', '--a', p.at('specs/fixtures/cases'), '--b', out, '--label', label);
  assert.equal(d.code, 0, d.out);
  return { ws, out, imp };
}

const now = () => new Date().toISOString();
const rec = (ts, completed, last, extra = {}) => ({ ts, completed, resume: null, lastCompletedStep: last, lockHash: null, note: `Completed ${completed}`, metrics: { swarmRounds: 0 }, ...extra });
const log = (p, records) => p.write(TRANSITIONS, records.map(r => JSON.stringify(r)).join('\n') + '\n');
const ran = (ts, cmd, failing, on = 'final') => JSON.stringify({ ts, tool: 'oracle', cmd, ms: 900, on, filtered: false, cases: 15, failing });
const scr = (id, cls) => `# ${id}: a change\n\n| Field | Value |\n|-------|-------|\n| Date | 2026-12-13 |\n${cls === null ? '' : `| Class | ${cls} |\n`}| Root cause | one sentence |\n`;

test('proof-facts: five rows of what the tools recorded, from nothing frozen to a spec that changed after its freeze', () => {
  const p = project();
  // The example's oracle: its hand-written cases, the cases generated from the profile, and the probes.
  const all = L.loadCases(L.projectPaths(p.root)).cases;
  const probes = all.filter(c => c.probe).length;
  const generated = all.filter(c => !c.probe && L.isGeneratedProfileCase(c)).length;
  const graded = all.length - probes;
  assert.deepEqual([graded - generated, generated > 0, probes > 0], [15, true, true]);

  // Nothing frozen, nothing compared: each row says what is not there, and where it would come from.
  let f = facts(p);
  assert.equal(f.changes, 'nothing is frozen yet (no specs/spec.lock.json)');
  assert.equal(f.diff, 'none on the frozen cases as they are now (oracle.cjs diff-expect, with specs/fixtures/cases as one side); runs of it on record in this iteration: none (specs/logs/activity.jsonl)');
  assert.equal(f.unnoticed, 'not listed: oracle.cjs unnoticed wrote no report (specs/logs/oracle/unnoticed-default.json)');
  assert.equal(f.prediction, 'none: no interpretation diff on the frozen cases (row "Interpretation diff")');
  assert.equal(f.author, f.prediction);
  assert.deepEqual(f.data, { changes: null, diff: { report: null, runs: 0, runsWithGaps: [] }, unnoticed: null, prediction: null, author: null });

  // A spec-only author predicts the final cases in a folder of its own; who it was is declared at the import.
  const { imp } = dualAuthor(p, { author: 'model B,\n  a fresh session | on the folder' });
  assert.match(imp.out, /^Author, as declared: "model B, a fresh session \| on the folder" \(kept with the receipt; no tool can check it\)\.$/m);
  assert.equal(p.json('specs/logs/oracle/predicted-oracle-b.json').author, 'model B, a fresh session | on the folder');
  const rep = p.json('specs/logs/oracle/expectdiff-final.json');
  f = facts(p);
  assert.equal(f.diff, `15 case(s) read by two authors, 0 gap(s) left (specs/logs/oracle/expectdiff-final.json, ${rep.finishedAt}); runs of it on record in this iteration (every label): 1, 0 of them with gaps`);
  assert.equal(f.prediction, `15 of the ${graded} case(s) with an expected result predicted from the spec alone; ${generated} generated from the profile were graded against the prototype instead; the prediction states ${rep.statedValues.b} value(s), the frozen cases ${rep.statedValues.a}; ${probes} probe(s) have no expected result to predict`);
  assert.ok(rep.statedValues.b >= rep.statedValues.a && rep.statedValues.a > 100, 'a prediction states the whole response');
  // a cell mark in the declared name would split the row: it is taken out of the row, and stays in the receipt
  assert.equal(f.author, `${WORKSPACE}; written from the files as they are now; declared at import as "model B, a fresh session on the folder" (no tool can check who wrote it)`);
  assert.deepEqual(f.data.prediction, { kind: 'prediction', predicted: 15, graded, generated, probes, stated: { prediction: rep.statedValues.b, frozen: rep.statedValues.a }, carried: null });
  assert.deepEqual(f.data.author, { workspace: true, changedSince: 0, declared: 'model B, a fresh session | on the folder' });

  // The list of what no case would notice, as `oracle.cjs unnoticed` writes it.
  const unnoticed = over => p.write('specs/logs/oracle/unnoticed-default.json', JSON.stringify({
    tool: 'sdd-oracle', mode: 'unnoticed', target: 'default', createdAt: '2026-12-12T10:00:00.000Z', complete: true,
    fixturesHash: L.hashTree(p.at('specs/fixtures/cases')), configHash: L.hashTree(p.at('specs/fixtures/oracle.config.json')),
    cases: { graded, withoutResponses: [], skipped: [] },
    alterations: { tried: 412, noticed: 380, unnoticed: 2, leftAsDeclaredFree: 30 },
    unnoticed: [{ group: 'op:createNote:201', path: 'body.title', says: 'another value of the same form passes' }, { group: 'op:listNotes:200', path: 'body.items[0].title', says: 'another value of the same form passes' }],
    ...over,
  }));
  unnoticed({});
  const listed = '2 of 412 alteration(s) of the responses a build gave would pass every case, in 2 line(s); 30 more left alone as declared free (specs/logs/oracle/unnoticed-default.json, 2026-12-12T10:00:00.000Z)';
  assert.equal(facts(p).unnoticed, listed);
  unnoticed({ configHash: 'another', complete: false, cases: { graded, withoutResponses: ['NOTE-001', 'NOTE-002'], skipped: [{ case: 'NOTE-003', reason: 'its requests changed since its responses were kept' }] } });
  assert.equal(facts(p).unnoticed, `${listed}; that list was made for other cases or another oracle.config.json than the frozen ones; incomplete: 2 case(s) without kept responses, 1 skipped`);
  // a configuration that is gone is another configuration, and stops nothing
  unnoticed({});
  const config = p.read('specs/fixtures/oracle.config.json');
  fs.rmSync(p.at('specs/fixtures/oracle.config.json'));
  assert.equal(facts(p).unnoticed, `${listed}; that list was made for other cases or another oracle.config.json than the frozen ones`);
  p.write('specs/fixtures/oracle.config.json', config);
  unnoticed({ alterations: { tried: 40, noticed: 40, unnoticed: 0, leftAsDeclaredFree: 0 }, unnoticed: [] });
  assert.equal(facts(p).unnoticed, '0 of 40 alteration(s) of the responses a build gave would pass every case; 0 more left alone as declared free (specs/logs/oracle/unnoticed-default.json, 2026-12-12T10:00:00.000Z)');
  unnoticed({});

  // The first freeze. Without a transition log the tool cannot say which lock froze this slice, and says so.
  const v1 = freeze(p);
  const day = v1.frozenAt.slice(0, 10);
  assert.equal(facts(p).changes, `none after lock v1 (${day}), the first (specs/logs/transitions.jsonl names no freeze of this slice); no Spec Change Request in specs/changes/`);
  log(p, [rec('2026-12-01T09:00:00.000Z', '01_brainstorming', 1), rec('2026-12-02T09:00:00.000Z', '02_prototype', 2), rec('2026-12-03T09:00:00.000Z', '03_hardening', 3), rec(now(), '04_writing_implementation_phases', 4, { lockHash: v1.hash })]);
  f = facts(p);
  assert.equal(f.changes, `none after lock v1 (${day}), which froze this slice; no Spec Change Request in specs/changes/`);
  assert.deepEqual(f.data.changes, { base: { lockVersion: 1, frozenAt: v1.frozenAt, why: 'slice' }, refreezes: [], requestFiles: 0, unnamed: [] });

  // Building finds a gap: a Spec Change Request, approved and frozen. A second request is only drafted.
  p.write('specs/changes/SCR-001.md', scr('SCR-001', 'C'));
  p.write('specs/changes/SCR-002.md', scr('SCR-002', 'A′ / B / C / D / E'));
  assert.equal(facts(p).changes, `none after lock v1 (${day}), which froze this slice; 2 Spec Change Request(s) that no freeze names: SCR-001 (class C), SCR-002 (class not stated)`);
  amend(p, 'An empty title is a title of no characters after trimming.');
  freeze(p, 'SCR-001: say what an empty title is');
  f = facts(p);
  assert.equal(f.changes, `1 re-freeze(s) after lock v1 (${day}), which froze this slice: v2 SCR-001 (class C); 1 Spec Change Request(s) that no freeze names: SCR-002 (class not stated)`);
  assert.deepEqual(f.data.changes.refreezes.map(x => [x.lockVersion, x.reason, x.requests]), [[2, 'SCR-001: say what an empty title is', [{ id: 'SCR-001', class: 'C', file: true }]]]);
  assert.deepEqual(f.data.changes.unnamed, [{ id: 'SCR-002', class: null }]);
  // the cases did not change, so the comparison still stands; the author read the text of before the change
  assert.equal(f.diff, `15 case(s) read by two authors, 0 gap(s) left (specs/logs/oracle/expectdiff-final.json, ${rep.finishedAt}); runs of it on record in this iteration (every label): 1, 0 of them with gaps`);
  assert.equal(f.author, `${WORKSPACE}; written from an earlier text: 1 file(s) changed since; declared at import as "model B, a fresh session on the folder" (no tool can check who wrote it)`);
  assert.equal(f.data.author.changedSince, 1);

  // More freezes: one that names a request without a file and one by its file name, one that names none.
  p.write('specs/changes/SCR-002.md', scr('SCR-002', "A'"));
  p.write('specs/changes/scr-003.md', scr('scr-003', null));
  amend(p, 'A title is compared after trimming.');
  freeze(p, 'SCR-009 and SCR-002.md: titles');
  amend(p, 'Nothing else changes.');
  freeze(p, 'upgrade: wording | `only`');
  assert.equal(facts(p).changes, `3 re-freeze(s) after lock v1 (${day}), which froze this slice: v2 SCR-001 (class C) · v3 SCR-009 (no file in specs/changes/), SCR-002 (class A′) · v4 "upgrade: wording only"; 1 Spec Change Request(s) that no freeze names: scr-003 (class not stated)`);
  // the class is read through the marks a file puts around it, and with the words that follow it
  p.write('specs/changes/SCR-004.md', '# SCR-004: another policy\n\n| Field | Value |\n|---|---|\n| **Class** | **D** — the user wants another policy |\n');
  assert.match(facts(p).changes, /; 2 Spec Change Request\(s\) that no freeze names: SCR-004 \(class D\), scr-003 \(class not stated\)$/);
  fs.rmSync(p.at('specs/changes/SCR-004.md'));
  fs.rmSync(p.at('specs/changes/scr-003.md'));
  assert.match(facts(p).changes, /; each of the 2 Spec Change Request\(s\) in specs\/changes\/ is named by a freeze$/);

  // Certified, the rows still speak of the slice that was certified: the user reads them after the certificate.
  const certified = now();
  fs.appendFileSync(p.at(TRANSITIONS), JSON.stringify(rec(certified, '07_verification_before_completion', 7)) + '\n');
  assert.match(facts(p).changes, new RegExp(`^3 re-freeze\\(s\\) after lock v1 \\(${day}\\), which froze this slice: `));
  // A change that passes no Stage 04 (a refactoring, a defect traced to the spec) starts from the certified lock.
  fs.appendFileSync(p.at(TRANSITIONS), JSON.stringify(rec(now(), '05_development_swarm', 6)) + '\n');
  assert.match(facts(p).changes, new RegExp(`^none after lock v4 \\(${day}\\), certified before this change; `));
  amend(p, 'A defect found in production.');
  freeze(p, 'SCR-002: again');
  f = facts(p);
  assert.match(f.changes, new RegExp(`^1 re-freeze\\(s\\) after lock v4 \\(${day}\\), certified before this change: v5 SCR-002 \\(class A′\\); `));
  assert.equal(f.data.changes.base.why, 'certified');
  // the comparison of the slice before is not a run of this iteration, and its one line in the diary is not counted
  assert.match(f.diff, /; runs of it on record in this iteration: none \(specs\/logs\/activity\.jsonl\)$/);
});

test('proof-facts: how often the interpretation diff found gaps on the way, and what the frozen cases were compared with', () => {
  const p = project();
  const { out } = dualAuthor(p);
  const rep = () => p.json('specs/logs/oracle/expectdiff-final.json');
  // No author was declared: the import says how to, and the row says it was not.
  let f = facts(p);
  assert.equal(f.author, `${WORKSPACE}; written from the files as they are now; who wrote it was not declared (sdd.cjs import --predictor --author)`);
  assert.equal(f.data.author.declared, null);

  // The diary of this iteration: every run of the comparison, whatever its label; a run before the last certificate is another slice's.
  log(p, [rec('2026-11-01T09:00:00.000Z', '07_verification_before_completion', 7), rec('2026-12-01T09:00:00.000Z', '01_brainstorming', 1)]);
  p.write(DIARY, [
    ran('2026-10-20T09:00:00.000Z', 'diff-expect', 6),
    ran('2026-12-02T09:00:00.000Z', 'diff-expect', 4, 'interp'),
    ran('2026-12-03T09:00:00.000Z', 'run', 7, 'default'),
    ran('2026-12-04T09:00:00.000Z', 'diff-expect', 9, 'domain'),
    'not a line of the diary',
    ran('2026-12-05T09:00:00.000Z', 'diff-expect', 0),
    ran('some day', 'diff-expect', 3),
    ran('2026-12-06T09:00:00.000Z', 'diff-expect', 1),
  ].join('\n') + '\n');
  f = facts(p);
  assert.equal(f.diff, `15 case(s) read by two authors, 0 gap(s) left (specs/logs/oracle/expectdiff-final.json, ${rep().finishedAt}); runs of it on record in this iteration (every label): 4, 3 of them with gaps (in 4, 9, 1 case(s))`);
  assert.deepEqual([f.data.diff.runs, f.data.diff.runsWithGaps, f.data.diff.gaps, f.data.diff.cases], [4, [4, 9, 1], 0, 15]);

  // A prediction changed in the project is no longer what came out of the folder: the tool cannot say where it was written.
  const file = path.join(out, 'create.json');
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  d.cases[0].steps[0].expect.status = 299;
  fs.writeFileSync(file, JSON.stringify(d, null, 2));
  assert.equal(p.oracle('diff-expect', '--a', p.at('specs/fixtures/cases'), '--b', out, '--label', 'final').code, 1);
  f = facts(p);
  assert.match(f.diff, /^15 case\(s\) read by two authors, 1 gap\(s\) left in 1 of them \(specs\/logs\/oracle\/expectdiff-final\.json, /);
  assert.match(f.diff, /; runs of it on record in this iteration \(every label\): 5, 4 of them with gaps \(in 4, 9, 1, 1 case\(s\)\)$/);
  assert.equal(f.author, 'not known to have worked apart: the prediction was not imported from a predictor workspace (sdd.cjs export --predictor), or was edited since, so the tool cannot tell what its author could read; who wrote it was not declared (sdd.cjs import --predictor --author)');
  assert.deepEqual(f.data.author, { workspace: false, changedSince: null, declared: null });

  // The frozen cases compared with a recording of the build they were recorded from: no second reading of the spec at all.
  const recorded = { suite: 'recorded', cases: SUITES.flatMap(s => p.json(`specs/fixtures/cases/${s}`).cases.map(({ phase, ...c }) => ({ ...c, derivedFrom: [...c.derivedFrom, 'recorded:default@2026-12-01'] }))) };
  p.write('specs/changes/oracle/recorded.json', JSON.stringify(recorded, null, 2));
  // (a label is the user's words: a code mark in it stays out of the row)
  p.oracle('diff-expect', '--a', p.at('specs/fixtures/cases'), '--b', p.at('specs/changes/oracle/recorded.json'), '--label', 'against `a` recording');
  f = facts(p);
  assert.match(f.diff, /\(specs\/logs\/oracle\/expectdiff-against a recording\.json, /);
  assert.equal(f.prediction, 'none: the frozen cases were compared with a recording of a build, not with a spec-only prediction');
  assert.equal(f.author, 'none: no spec-only prediction was compared (row "Spec-only prediction")');
  assert.deepEqual([f.data.prediction, f.data.author], [{ kind: 'recording' }, null]);

  // The cases changed since: no comparison is of them any more.
  const create = p.json('specs/fixtures/cases/create.json');
  create.cases[0].title = `${create.cases[0].title} (reworded)`;
  p.write('specs/fixtures/cases/create.json', JSON.stringify(create, null, 2));
  f = facts(p);
  assert.match(f.diff, /^none on the frozen cases as they are now \(oracle\.cjs diff-expect, with specs\/fixtures\/cases as one side\); runs of it on record in this iteration \(every label\): 6, /);
  assert.equal(f.prediction, 'none: no interpretation diff on the frozen cases (row "Interpretation diff")');

  // A project without oracle cases has nothing for four of the rows to count.
  fs.rmSync(p.at('specs/fixtures/cases'), { recursive: true });
  f = facts(p);
  for (const k of ['diff', 'unnoticed', 'prediction', 'author']) assert.equal(f[k], 'not applicable: this project has no oracle cases (specs/fixtures/cases)');
});

test('proof-facts: the table goes into the report as printed, and the Stage 07 gate holds the report to it', () => {
  const p = project();
  dualAuthor(p, { author: 'model B' });
  const v1 = freeze(p);
  log(p, [rec('2026-12-03T09:00:00.000Z', '03_hardening', 3), rec(now(), '04_writing_implementation_phases', 4, { lockHash: v1.hash })]);
  p.state({ lastCompletedStep: 6, stepName: '05_development_swarm', timestamp: now() });
  const gate = () => (p.sdd('transition', '--completed', '07').out.split('\n').find(l => /what one build leaves open/.test(l)) || '');
  const ASK = ': paste the table of `node specs/.sdd/scripts/sdd.cjs proof-facts` as printed (what one build leaves open: the user decides on a proof build from it, and a figure of your own is no evidence)';
  const every = LABELS.map(l => `"${l}"`).join(', ');

  // No report, and a report that says nothing of it: every row is asked for, by name.
  assert.equal(gate(), `  ✗ EQUIVALENCE_REPORT.md lacks the row(s) ${every}${ASK}`);
  const head = '# Equivalence Report — Notes Service\n\n| Item | Evidence |\n|------|----------|\n| Certified level | L1 Oracle-conformant (default: one build) |\n';
  p.write(REPORT, head);
  assert.equal(gate(), `  ✗ EQUIVALENCE_REPORT.md lacks the row(s) ${every}${ASK}`);
  assert.match(p.sdd('status').out, /✗ EQUIVALENCE_REPORT\.md lacks the row\(s\) "Spec changes after the freeze", /);

  // What the command prints: the table, then two lines that say what it is for and whose decision it serves.
  const printed = p.sdd('proof-facts');
  assert.equal(printed.code, 0, printed.out);
  const lines = printed.out.trimEnd().split('\n');
  assert.equal(lines[0], '| What one build leaves open | As the tools recorded it |');
  assert.equal(lines[1], '|---|---|');
  assert.deepEqual(lines.slice(2, 7).map(l => l.split(' | ')[0]), LABELS.map(l => `| ${l}`));
  for (const l of lines.slice(2, 7)) assert.equal(l.split('|').length, 4, `one label and one value: ${l}`);
  assert.deepEqual(lines.slice(7), [
    '',
    'These 5 rows go into specs/EQUIVALENCE_REPORT.md as printed (§ What one build leaves open; the Stage 07 gate holds the report to them).',
    'They are what the tools recorded, not a score: whether they call for a proof build (manifest.equivalenceTarget 2: a second build from the frozen set alone, and a diff) is the user\'s decision.',
  ]);
  const table = lines.slice(0, 7).join('\n');
  assert.doesNotMatch(table, /score|risk|recommend|should|%/i, 'counts and where they come from: no score, no advice');

  // Pasted as printed: the gate passes, and refuses no value.
  const OK = '  ✓ EQUIVALENCE_REPORT.md states what one build leaves open as `sdd.cjs proof-facts` prints it (5 rows; no value in them is refused: the user weighs them when deciding on a proof build)';
  p.write(REPORT, `${head}\n## What one build leaves open\n\n${table}\n`);
  assert.equal(gate(), OK);
  assert.match(p.sdd('status').out, /✓ EQUIVALENCE_REPORT\.md states what one build leaves open as `sdd\.cjs proof-facts` prints it/);
  // the marks of a report do not matter: bold labels, code marks, the width of the columns, Windows line ends
  const dressed = table.split('\n').map((l, i) => (i < 2 ? l : l.replace(/^\| ([^|]+) \| (.*) \|$/, (m, label, value) => `|  **${label}**   |   ${value.replace('specs/logs/oracle/expectdiff-final.json', '`specs/logs/oracle/expectdiff-final.json`')}  |`))).join('\r\n');
  assert.notEqual(dressed, table);
  p.write(REPORT, `${head}\r\n${dressed}\r\n`);
  assert.equal(gate(), OK);

  // A figure of the agent's own, a row left out, a row of another day: each is named.
  p.write(REPORT, `${head}\n${table.replace('15 case(s) read by two authors', '61 case(s) read by two authors')}\n`);
  assert.equal(gate(), `  ✗ EQUIVALENCE_REPORT.md states "Interpretation diff" otherwise than the tools recorded${ASK}`);
  p.write(REPORT, `${head}\n${table.split('\n').filter(l => !l.startsWith('| What no case would notice')).join('\n').replace('declared at import as "model B"', 'declared at import as "another model family"')}\n`);
  assert.equal(gate(), `  ✗ EQUIVALENCE_REPORT.md lacks the row(s) "What no case would notice" and states "Spec-only author" otherwise than the tools recorded${ASK}`);
  p.write(REPORT, `${head}\n${table}\n`);
  assert.equal(gate(), OK);
  p.write('specs/changes/SCR-001.md', scr('SCR-001', 'C'));
  assert.equal(gate(), `  ✗ EQUIVALENCE_REPORT.md states "Spec changes after the freeze" otherwise than the tools recorded${ASK}`);
  // the row is said twice, once as it is now: the report holds it
  p.write(REPORT, `${head}\n${table}\n\n${p.sdd('proof-facts').out}`);
  assert.equal(gate(), OK);
});

test('dashboard: the same five rows, once something is frozen', () => {
  const p = project();
  const data = () => { const r = p.sdd('dashboard', '--json'); assert.equal(r.code, 0, r.out); return JSON.parse(r.out); };
  assert.equal(data().leftOpen, null, 'nothing is frozen: there is no build to say it of');
  assert.equal(p.sdd('dashboard').code, 0);
  assert.doesNotMatch(p.read('specs/logs/dashboard.html'), /What one build leaves open/);
  dualAuthor(p, { author: 'model <B> & co' });
  freeze(p);
  const d = data();
  assert.deepEqual(d.leftOpen.map(x => x.label), LABELS);
  assert.deepEqual(d.leftOpen, JSON.parse(p.sdd('proof-facts', '--json').out).rows);
  assert.equal(p.sdd('dashboard').code, 0);
  const page = p.read('specs/logs/dashboard.html');
  assert.match(page, /<h2>What one build leaves open<\/h2><dl class="kv"><dt>Spec changes after the freeze<\/dt><dd>none after lock v1 \(\d{4}-\d\d-\d\d\), the first /);
  // the declared name is the user's text: it reaches the page as text
  assert.match(page, /<dt>Spec-only author<\/dt><dd>[^<]*declared at import as &quot;model &lt;B&gt; &amp; co&quot; \(no tool can check who wrote it\)<\/dd>/);
  assert.match(page, /Counts for your decision on a proof build, a second build made from the frozen set alone and compared with this one: never a score, never a block\./);
  // a proof build is the second build: the rows are the main workspace's
  p.state({ lastCompletedStep: 4, stepName: '04_writing_implementation_phases', proofBuild: true });
  assert.equal(data().leftOpen, null);
});

test('proof-facts: of two imports that hold the same bytes, the row is of the one that was compared', () => {
  const p = project();
  const { out } = dualAuthor(p, { author: 'model B, a fresh session' });
  // another author arrives at the same prediction to the letter; it is imported later, elsewhere
  const ws = p.ws('other');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at('specs/fixtures/cases')).code, 0);
  predict(p, ws);
  assert.equal(p.sdd('import', '--predictor', ws, '--out', p.at('specs/changes/oracle-c'), '--author', 'model C').code, 0);
  assert.equal(L.hashTree(out), L.hashTree(p.at('specs/changes/oracle-c')));
  assert.equal(facts(p).data.author.declared, 'model B, a fresh session');
});

test('proof-facts: refused in a proof build, and --author is words', () => {
  const p = project();
  p.state({ lastCompletedStep: 4, stepName: '04_writing_implementation_phases', proofBuild: true });
  const r = p.sdd('proof-facts');
  assert.equal(r.code, 2);
  assert.match(r.out, /^proof-facts refused: this workspace is a proof build \(05_development_swarm\/CONTEXT\.md §Proof build\)\. What one build leaves open is said of the build in the main workspace/);
  assert.equal(p.sdd('proof-facts', '--json').code, 2);

  p.state({ lastCompletedStep: 3, stepName: '03_hardening' });
  const ws = p.ws('author');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at('specs/fixtures/cases')).code, 0);
  predict(p, ws);
  const out = p.at('specs/changes/oracle-b');
  for (const args of [['--author'], ['--author', '   ']]) {
    const bad = p.sdd('import', '--predictor', ws, '--out', out, ...args);
    assert.equal(bad.code, 2, bad.out);
    assert.match(bad.out, /^import --predictor: --author takes who wrote the prediction, in words: the model and the kind of session, or a person/);
    assert.ok(!fs.existsSync(out), 'nothing was imported');
  }
  // Without it the import says how a name is kept, and keeps none.
  let imp = p.sdd('import', '--predictor', ws, '--out', out);
  assert.equal(imp.code, 0, imp.out);
  assert.match(imp.out, /^No author declared: --author "<the model and the kind of session, or a person>" keeps who wrote it with the receipt \(sdd\.cjs proof-facts repeats it to the user\)\.$/m);
  assert.ok(!('author' in p.json('specs/logs/oracle/predicted-oracle-b.json')));
  // A long declaration is kept as one line of 200 characters.
  imp = p.sdd('import', '--predictor', ws, '--out', out, '--author', `a person\n${'x'.repeat(400)}`);
  assert.equal(imp.code, 0, imp.out);
  assert.equal(p.json('specs/logs/oracle/predicted-oracle-b.json').author, `a person ${'x'.repeat(191)}`);
});

test('proof-facts: cases carried over from an earlier import are counted, and who wrote them is repeated as that import declared it', () => {
  const p = project();
  // Stage 03: a sample (here the requests of one suite), predicted by an author of its own
  const sampleWs = p.ws('sample');
  assert.equal(p.sdd('export', '--predictor', sampleWs, '--requests', p.at('specs/fixtures/cases/create.json')).code, 0);
  predict(p, sampleWs);
  const sample = p.sdd('import', '--predictor', sampleWs, '--out', p.at('specs/changes/interp/b'), '--author', 'model S | a sub-agent');
  assert.equal(sample.code, 0, sample.out);
  const sampled = p.json('specs/fixtures/cases/create.json').cases.length;
  // Stage 04: the author of the final prediction is handed those as they are, and predicts the others
  const ws = p.ws('author');
  const e = p.sdd('export', '--predictor', ws, '--requests', p.at('specs/fixtures/cases'), '--predictions', p.at('specs/changes/interp/b'));
  assert.equal(e.code, 0, e.out);
  assert.match(e.out, new RegExp(`carried over from specs/changes/interp/b \\(an earlier import\\): ${sampled}$`, 'm'));
  predict(p, ws);
  const out = p.at('specs/changes/oracle-b');
  assert.equal(p.sdd('import', '--predictor', ws, '--out', out, '--author', 'model B, a fresh session').code, 0);
  assert.equal(p.oracle('diff-expect', '--a', p.at('specs/fixtures/cases'), '--b', out, '--label', 'final').code, 0);
  let f = facts(p);
  assert.match(f.prediction, new RegExp(`; ${sampled} of its 15 case\\(s\\) carried over from an earlier import; `));
  assert.equal(f.author, `${WORKSPACE}; written from the files as they are now; declared at import as "model B, a fresh session" (no tool can check who wrote it); the ${sampled} carried case(s) came through specs/changes/interp/b, declared there as "model S a sub-agent"`);
  assert.deepEqual(f.data.prediction.carried, { cases: sampled, of: 15 });
  assert.deepEqual(f.data.author, { workspace: true, changedSince: 0, declared: 'model B, a fresh session', carried: [{ from: 'specs/changes/interp/b', author: 'model S | a sub-agent' }] });
  // an earlier import that declared no author: the row says that nothing is on record for those cases
  const receipt = p.json('specs/logs/oracle/predicted-oracle-b.json');
  receipt.carried.by = [{ from: 'specs/changes/interp/b', author: null }];
  p.write('specs/logs/oracle/predicted-oracle-b.json', JSON.stringify(receipt, null, 2));
  f = facts(p);
  assert.match(f.author, new RegExp(`; the ${sampled} carried case\\(s\\) came through specs/changes/interp/b, with no declaration on record$`));
  assert.deepEqual(f.data.author.carried, [{ from: 'specs/changes/interp/b', author: null }]);
});
