#!/usr/bin/env node
/**
 * "Written during this stage" is read from what a file says, never from the time of the file.
 *
 * A gate that asks for a working file written during its stage holds it against what it said when the stage began:
 * every transition keeps that (`working` in its row of specs/logs/transitions.jsonl). A clone, a checkout, a copy or
 * a `touch` gives a file a new time and nothing new to say. The UI report is read by the moment it states itself
 * (stats.startTime). The export of a proof build keeps the same in the state file it writes: proof-build.test.cjs.
 * Black-box: each test runs the real CLI with --root against a throwaway project.
 * Lives outside specs/ so projects created from the template do not copy it.
 *
 *   node --test tests/*.test.cjs
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TEMPLATE = path.resolve(__dirname, '..');
const SDD = path.join(TEMPLATE, 'specs/.sdd/scripts/sdd.cjs');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');
const STATE = 'specs/.sdd/_config/sdd-state.json';
const ROWS = 'specs/logs/transitions.jsonl';
const BACKPROP = 'specs/backprop-log.md';
const INTEGRITY = 'specs/phase-integrity-check.md';
const UI_REPORT = 'specs/logs/ui-e2e.json';
/** The working files a gate asks to be written during its stage. */
const GATED = [
  BACKPROP, 'specs/logs/01-interview.md', 'specs/logs/02-prototype.md', 'specs/logs/03-swarm.md', 'specs/logs/03-decisions.md', 'specs/logs/03-rulings.md',
  INTEGRITY, 'specs/logs/05-decisions.md', 'specs/dev-swarm-reconciliation.md', 'specs/vat-checklist.md', 'specs/VAT_REPORT.md', 'specs/EQUIVALENCE_REPORT.md',
];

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

/** The project at `root`: its files, and the real CLI on it. */
function at(root) {
  const file = rel => path.join(root, rel);
  return {
    root,
    at: file,
    write: (rel, text) => { fs.mkdirSync(path.dirname(file(rel)), { recursive: true }); fs.writeFileSync(file(rel), text); },
    read: rel => fs.readFileSync(file(rel), 'utf8'),
    json: rel => JSON.parse(fs.readFileSync(file(rel), 'utf8')),
    state: s => fs.writeFileSync(file(STATE), JSON.stringify({ projectType: 'backend-service', ...s })),
    sdd: (...args) => {
      const r = spawnSync(process.execPath, [SDD, ...args, '--root', root], { encoding: 'utf8' });
      return { code: r.status, out: r.stdout + r.stderr };
    },
  };
}
/** A throwaway project whose specs/ is the notes-service frozen set (sdd.cjs check passes), frozen. */
function project(prepare = () => {}) {
  const p = at(tmp('sdd-fresh-'));
  fs.cpSync(EXAMPLE, p.at('specs'), { recursive: true });
  fs.mkdirSync(p.at('specs/.sdd/_config'), { recursive: true });
  prepare(p);
  // A freeze is of a page: `sdd.cjs preview` writes it first (freeze-preview.test.cjs).
  const pv = p.sdd('preview');
  assert.equal(pv.code, 0, pv.out);
  assert.equal(p.sdd('freeze', '--reason', 'test', '--approved-by', 'tester').code, 0);
  return p;
}

const DAY = 86400000;
/**
 * The time of a file, set apart from what it says, `ms` from now. Later: what a save without a change, a checkout
 * or a clone gives it. Earlier: an archive unpacked with its times, a checkout that keeps the time of the commit.
 */
const fileTime = (p, rel, ms) => fs.utimesSync(p.at(rel), new Date(), new Date(Date.now() + ms));
const rows = p => p.read(ROWS).trim().split('\n').map(l => JSON.parse(l));
/** The line of one gate, as `status` or a transition prints it: the first that names `what`. */
const line = (out, what) => (out.split('\n').find(l => /^ {2}[✓✗] /.test(l) && l.includes(what)) || '').trim();
/**
 * What the tools keep of a file: its characters without their layout. No line ending, space, tab or empty line is
 * read, and a rule of dashes is one dash however long it is drawn.
 */
const says = text => crypto.createHash('sha256').update(text.split(/\r\n?|\n/).map(l => l.replace(/\s+/g, '')).map(l => (/^[|:-]*-[|:-]*$/.test(l) ? l.replace(/-+/g, '-') : l)).join('')).digest('hex');
const notUpdated = (file, began) => `✗ ${file} was not updated during this stage: it says what it said when the stage began (${began}). Saving it again is no update; a stage that adds nothing to it says so there, in a line with its date and what it follows`;

test('a working file is of this stage when it says something new: saved again, touched or spaced otherwise it is not, and changed it is, whatever the time of its file', () => {
  const p = project();
  p.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  const first = '## SCR-001\nTwo notes created in the same millisecond are listed in either order.\n';
  p.write(BACKPROP, first);
  const complete00 = () => p.sdd('transition', '--completed', '00', '--resume', '05');

  // no stage has begun yet (the state names no moment): the file only has to be there
  let t = complete00();
  assert.equal(t.code, 0, t.out);
  assert.equal(line(t.out, BACKPROP), `✓ ${BACKPROP} exists`);
  const began = p.json(STATE).timestamp;
  const row = rows(p)[0];
  assert.equal(row.ts, began);
  assert.equal(row.working[BACKPROP], says(first), 'the transition keeps what the file says');

  // a second change request, in the stage that began there. The log as it stood is not of this stage …
  t = complete00();
  assert.equal(t.code, 1, t.out);
  assert.equal(line(t.out, BACKPROP), notUpdated(BACKPROP, began));
  // … nor with a new time on its file …
  fileTime(p, BACKPROP, 5000);
  assert.ok(fs.statSync(p.at(BACKPROP)).mtime.toISOString() > began);
  t = complete00();
  assert.equal(t.code, 1, t.out);
  assert.equal(line(t.out, BACKPROP), notUpdated(BACKPROP, began));
  // … nor saved with other line endings, other spacing, a byte order mark and empty lines
  p.write(BACKPROP, `${String.fromCharCode(0xFEFF)}## SCR-001  \r\n\r\n\r\n  Two  notes created\tin the same millisecond are listed in either order.\r\n\r\n`);
  assert.notEqual(p.read(BACKPROP), first);
  assert.equal(line(complete00().out, BACKPROP), notUpdated(BACKPROP, began));
  assert.equal(p.json(STATE).timestamp, began, 'a refusal changes nothing');
  assert.equal(rows(p).length, 1);
  // … nor laid out again, as an editor that formats on saving leaves it: a table padded and its rule drawn longer,
  // a horizontal rule drawn shorter, a sentence wrapped
  const table = '## SCR-001\n\n|Case|Was|Is|\n|---|:-:|--:|\n|NOTE-030|either order|by id|\n\n-----\n\nTwo notes created in the same millisecond are listed by id.\n';
  p.write(BACKPROP, table);
  t = complete00();
  assert.equal(t.code, 0, t.out);
  const laidOut = '## SCR-001\n\n| Case     | Was          |    Is |\n| -------- | :----------: | ----: |\n| NOTE-030 | either order | by id |\n\n---\n\nTwo notes created in the same millisecond\nare listed by id.\n';
  p.write(BACKPROP, laidOut);
  assert.equal(says(laidOut), says(table));
  assert.equal(line(complete00().out, BACKPROP), notUpdated(BACKPROP, p.json(STATE).timestamp));
  // what a table says is read: another alignment of a column is another character, and so is a cell
  const aligned = laidOut.replace(':----------:', '-----------:');
  assert.notEqual(says(aligned), says(table));
  p.write(BACKPROP, aligned);
  assert.equal(complete00().code, 0, 'another alignment');
  p.write(BACKPROP, aligned.replace('by id |', 'by id, then by title |'));
  assert.equal(complete00().code, 0, 'another cell');
  // and a dash in a sentence is a character like another: only a line that is a rule is read whatever its length
  p.write(BACKPROP, `${first}Resume with --resume 05 -- never with -resume.\n`);
  assert.equal(complete00().code, 0);
  p.write(BACKPROP, `${first}Resume with -resume 05 - never with -resume.\n`);
  t = complete00();
  assert.equal(t.code, 0, t.out);
  assert.equal(line(t.out, BACKPROP), `✓ ${BACKPROP} updated this stage`);
  p.write(BACKPROP, first);
  assert.equal(complete00().code, 0);

  // a line more is something new, whatever the time of the file
  p.write(BACKPROP, `${first}\n## SCR-002\nA cursor made under another filter is refused.\n`);
  fileTime(p, BACKPROP, -DAY);
  assert.ok(fs.statSync(p.at(BACKPROP)).mtime.toISOString() < began);
  t = complete00();
  assert.equal(t.code, 0, t.out);
  assert.equal(line(t.out, BACKPROP), `✓ ${BACKPROP} updated this stage`);

  // the stage that begins there is held to what the file says now
  const next = rows(p).pop();
  assert.equal(next.ts, p.json(STATE).timestamp);
  assert.equal(next.working[BACKPROP], says(p.read(BACKPROP)));
  assert.notEqual(next.working[BACKPROP], row.working[BACKPROP]);
  assert.equal(line(complete00().out, BACKPROP), notUpdated(BACKPROP, next.ts));
  // one word changed is something else said, and a line taken out is too
  p.write(BACKPROP, p.read(BACKPROP).replace('is refused', 'is refused with 400'));
  assert.equal(complete00().code, 0);
  p.write(BACKPROP, first);
  assert.equal(complete00().code, 0, 'the file says what it said two stages ago, and not what it said when this one began');
});

test('every transition keeps what each working file says, and a file that was not there when the stage began is of the stage once it is written', () => {
  const p = project();
  p.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  p.write(BACKPROP, '## SCR-001\n');
  assert.equal(p.sdd('transition', '--completed', '00', '--resume', '04').code, 0);
  const { working, ts } = rows(p).pop();
  assert.deepEqual(Object.keys(working).sort(), [...GATED].sort());
  const there = [BACKPROP, 'specs/logs/01-interview.md', 'specs/logs/02-prototype.md', 'specs/logs/03-decisions.md', 'specs/logs/03-rulings.md'];
  for (const f of GATED) {
    if (there.includes(f)) assert.equal(working[f], says(p.read(f)), f);
    else assert.equal(working[f], null, `${f}: the example has none`);
  }
  assert.equal(p.json(STATE).timestamp, ts);
  assert.equal(p.json(STATE).working, undefined, 'the state file stays the pointer it was');

  // Stage 04 asks for its integrity check, written this stage: it was not there when the stage began
  assert.equal(line(p.sdd('status').out, INTEGRITY), `✗ missing ${INTEGRITY} (Stage 04 Part C)`);
  p.write(INTEGRITY, '# Phase integrity check\n- [x] every case of the changed section runs in a phase\n');
  fileTime(p, INTEGRITY, -DAY);
  assert.equal(line(p.sdd('status').out, INTEGRITY), `✓ ${INTEGRITY} updated this stage`);
  // an empty file is a file that was written
  p.write(INTEGRITY, '');
  assert.equal(line(p.sdd('status').out, INTEGRITY), `✓ ${INTEGRITY} updated this stage`);
  // a folder of that name says nothing
  fs.rmSync(p.at(INTEGRITY));
  fs.mkdirSync(p.at(INTEGRITY));
  assert.equal(line(p.sdd('status').out, INTEGRITY), `✗ ${INTEGRITY} cannot be read`);

  // what `status`, `readiness` and the dashboard report of the stages already past asks for no file of this stage
  const ready = p.sdd('readiness');
  assert.equal(ready.code, 0, ready.out);
  assert.doesNotMatch(ready.out, /was not updated during this stage|updated this stage/);
});

test('a clone of the project, with a new time on every file and other line endings, is where the project was: nothing in it is of this stage', () => {
  const p = project();
  p.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  p.write(BACKPROP, '## SCR-001\r\nThe cursor of another filter.\r\n');
  p.write(INTEGRITY, '# Phase integrity check\r\n\r\n- [x] every case runs in a phase\r\n');
  assert.equal(p.sdd('transition', '--completed', '00', '--resume', '04').code, 0);
  const began = p.json(STATE).timestamp;
  const here = p.sdd('status').out;
  assert.equal(line(here, INTEGRITY), notUpdated(INTEGRITY, began));

  // the copy: every file is written now, and the text files as a checkout on another system writes them
  const c = at(path.join(tmp('sdd-clone-'), 'project'));
  fs.cpSync(p.root, c.root, { recursive: true });
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  let turned = 0;
  for (const f of walk(c.at('specs')).filter(x => /\.(md|json|jsonl|yaml|yml)$/.test(x))) {
    const text = fs.readFileSync(f, 'utf8');
    const other = text.includes('\r\n') ? text.replace(/\r\n/g, '\n') : text.replace(/\n/g, '\r\n');
    if (other !== text) turned++;
    fs.writeFileSync(f, other);
    fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
  }
  assert.ok(turned > 10, `${turned} file(s) got other line endings`);
  assert.notEqual(c.read(INTEGRITY), p.read(INTEGRITY));
  assert.ok(fs.statSync(c.at(INTEGRITY)).mtime.toISOString() > began);
  const there = c.sdd('status').out;
  assert.match(there, /Next stage: 04_writing_implementation_phases/);
  assert.equal(line(there, INTEGRITY), notUpdated(INTEGRITY, began));
  const gates = out => out.split('\n').filter(l => /^ {2}[✓✗] /.test(l));
  assert.deepEqual(gates(there), gates(here), 'every gate reads the copy as it reads the project');

  // and work done in the copy is of the stage there
  c.write(INTEGRITY, `${c.read(INTEGRITY)}- [x] NOTE-070 runs in phase 4\n`);
  assert.equal(line(c.sdd('status').out, INTEGRITY), `✓ ${INTEGRITY} updated this stage`);
});

test('a start that kept nothing is judged by the time of the file, as it was before, and the line says so', () => {
  const p = project();
  const began = new Date(Date.now() - 3600000).toISOString();
  const earlier = new Date(Date.parse(began) - 1000).toISOString();
  const stage04 = (extra = {}) => p.state({ lastCompletedStep: 3, stepName: '03_hardening', timestamp: began, ...extra });
  const row = (more = {}) => JSON.stringify({ ts: began, completed: '03_hardening', lastCompletedStep: 3, ...more });
  const byTime = `✓ ${INTEGRITY} updated this stage (by the time of the file: what it said when the stage began is not on record)`;
  const tooOld = `✗ ${INTEGRITY} was not updated during this stage (older than ${began})`;
  p.write(INTEGRITY, '# Phase integrity check\n');
  // `status` says so once, above the gates, while it is so
  const said = `  stage:  began ${began} with nothing kept of what its working files said (a start under an earlier pipeline, or a row missing from specs/logs/transitions.jsonl): until the next transition, a file is of this stage by the time of the file`;
  const kept = () => { assert.ok(!p.sdd('status').out.includes('  stage:  '), 'no such line once the start kept the files'); };
  const timeDecides = what => {
    fileTime(p, INTEGRITY, 0);
    const now = p.sdd('status').out;
    assert.equal(line(now, INTEGRITY), byTime, what);
    assert.ok(now.split('\n').includes(said), `${what}\n${now}`);
    fileTime(p, INTEGRITY, -DAY);
    assert.equal(line(p.sdd('status').out, INTEGRITY), tooOld, what);
  };

  // the state names a moment and the log has no row of it: the log is lost, or the state was written by hand
  stage04();
  timeDecides('no log');
  // the row of that transition is of an earlier pipeline, which kept nothing
  p.write(ROWS, `${row()}\n`);
  timeDecides('a row without `working`');
  // what another transition kept is of another stage
  p.write(ROWS, `${JSON.stringify({ ts: earlier, completed: '02_prototype', lastCompletedStep: 2, working: { [INTEGRITY]: null } })}\n${row()}\n`);
  timeDecides('the row before it kept the file');
  // a row that names other files, or keeps of this one what is no hash
  for (const working of [[INTEGRITY], 'yes', null]) {
    p.write(ROWS, `${row({ working })}\n`);
    timeDecides(JSON.stringify(working));
  }
  // a row that kept other files, or of this one what is no hash: the time decides for this file, and the start did keep something
  for (const working of [{}, { [BACKPROP]: null }, { [INTEGRITY]: 7 }, { [INTEGRITY]: { hash: 'x' } }, { [INTEGRITY]: false }, { [INTEGRITY]: '' }, { [INTEGRITY]: 'unchanged' }, { [INTEGRITY]: says('x').slice(1) }]) {
    p.write(ROWS, `${row({ working })}\n`);
    fileTime(p, INTEGRITY, 0);
    assert.equal(line(p.sdd('status').out, INTEGRITY), byTime, JSON.stringify(working));
    fileTime(p, INTEGRITY, -DAY);
    assert.equal(line(p.sdd('status').out, INTEGRITY), tooOld, JSON.stringify(working));
    kept();
  }

  // once the row keeps the file, its time is read no more: the file a day old is of the stage, and touched it is not
  p.write(ROWS, `${row({ working: { [INTEGRITY]: null } })}\n`);
  assert.equal(line(p.sdd('status').out, INTEGRITY), `✓ ${INTEGRITY} updated this stage`);
  kept();
  p.write(ROWS, `${row({ working: { [INTEGRITY]: says(p.read(INTEGRITY)) } })}\n`);
  fileTime(p, INTEGRITY, 5000);
  assert.equal(line(p.sdd('status').out, INTEGRITY), notUpdated(INTEGRITY, began));
  // of two rows of one moment, the later one
  p.write(ROWS, `${row({ working: { [INTEGRITY]: says(p.read(INTEGRITY)) } })}\n${row({ working: { [INTEGRITY]: null } })}\n`);
  assert.equal(line(p.sdd('status').out, INTEGRITY), `✓ ${INTEGRITY} updated this stage`);

  // what an export kept in the state file (a proof build) is read for the moment it names, and for no other
  fs.rmSync(p.at(ROWS));
  fileTime(p, INTEGRITY, -DAY);
  stage04({ working: { at: began, files: { [INTEGRITY]: null } } });
  assert.equal(line(p.sdd('status').out, INTEGRITY), `✓ ${INTEGRITY} updated this stage`);
  stage04({ working: { at: earlier, files: { [INTEGRITY]: null } } });
  assert.equal(line(p.sdd('status').out, INTEGRITY), tooOld);
  stage04({ working: { at: began, files: 'none' } });
  assert.equal(line(p.sdd('status').out, INTEGRITY), tooOld);
  // a project that has not begun a stage, and one that has no stage left, have no such line
  p.state({ lastCompletedStep: 0, stepName: 'Project Initialization', timestamp: '' });
  kept();
  p.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion', timestamp: began });
  assert.match(p.sdd('status').out, /Pipeline complete/);
  kept();
});

test('the UI report is of the run it says it is: when that run began is held against the freeze and against the stage, and the time of its file is not read', () => {
  const p = project(w => {
    const m = w.json('specs/contracts/manifest.json');
    w.write('specs/contracts/manifest.json', JSON.stringify({ ...m, interfaces: ['http', 'browser'] }));
    w.write('specs/fixtures/ui/playwright.config.ts', 'export default { retries: 0 };\n');
    w.write('specs/fixtures/ui/notes.spec.ts', '// covers: screen:notes\n');
  });
  const frozenAt = p.json('specs/spec.lock.json').frozenAt;
  const frozen = Date.parse(frozenAt);
  const iso = ms => new Date(ms).toISOString();
  const stage = iso(frozen + 60000); // the stage in progress began a minute after the freeze
  /** The report as the JSON reporter of Playwright writes it; `stats` replaces or adds members (undefined: left out). */
  const report = (startTime, stats = {}) => p.write(UI_REPORT, JSON.stringify({ suites: [{ file: 'notes.spec.ts' }], stats: JSON.parse(JSON.stringify({ startTime, duration: 900, expected: 2, unexpected: 0, flaky: 0, ...stats })) }));
  const ui = () => { const out = p.sdd('status').out; return line(out, 'UI specs') || line(out, 'ui-e2e.json'); };
  const stage05 = () => p.state({ lastCompletedStep: 4, stepName: '04_writing_implementation_phases', timestamp: stage });
  const stage07 = () => p.state({ lastCompletedStep: 6, stepName: '06_visual_acceptance_testing', timestamp: stage });
  const green = '✓ UI specs: 2 passed, 0 failed, 0 flaky';
  const beforeLock = at => `✗ ${UI_REPORT} predates the current lock (its run began ${at}, the freeze is of ${frozenAt}); re-run the UI specs`;
  const beforeStage = at => `✗ ${UI_REPORT} predates this stage (its run began ${at}, the stage ${stage}); re-run the UI specs`;

  // Stage 05 holds the report to the freeze. A run of before it, in a file written now: a clone, a checkout, a copy
  stage05();
  assert.match(ui(), /^✗ no specs\/logs\/ui-e2e\.json \(/);
  report(iso(frozen - 60000));
  fileTime(p, UI_REPORT, 5000);
  assert.equal(ui(), beforeLock(iso(frozen - 60000)));
  report(frozenAt);
  assert.equal(ui(), beforeLock(frozenAt), 'a run that began at the moment of the freeze is not after it');
  // a run that began after it, in a file a day old
  report(iso(frozen + 1));
  fileTime(p, UI_REPORT, -DAY);
  assert.equal(ui(), green);

  // Stage 07 also holds it to its own start: the suite runs again in the stage that certifies
  stage07();
  assert.equal(ui(), beforeStage(iso(frozen + 1)));
  report(stage);
  assert.equal(ui(), beforeStage(stage));
  report(iso(frozen + 60001));
  fileTime(p, UI_REPORT, -DAY);
  assert.equal(ui(), green);
  // the freeze comes first where a run is of before both
  report(iso(frozen - 1));
  assert.equal(ui(), beforeLock(iso(frozen - 1)));

  // a report that does not say when its run began is no evidence of when it ran, whatever the time of its file
  const silent = `✗ ${UI_REPORT} does not say when its run began (stats.startTime, as the JSON reporter of Playwright writes it; the time of the file is not read); re-run the UI specs with --reporter=json`;
  for (const startTime of [undefined, null, frozen + 60001, 2099, 'after the freeze', '', true]) {
    report(startTime);
    fileTime(p, UI_REPORT, 5000);
    assert.equal(ui(), silent, JSON.stringify(startTime));
  }
  for (const whole of [{ suites: [{ file: 'notes.spec.ts' }] }, { suites: [], stats: [] }, [], null, 7, 'green']) {
    p.write(UI_REPORT, JSON.stringify(whole));
    assert.equal(ui(), silent, JSON.stringify(whole));
  }
  // a time written with its offset is the same moment
  const local = `${iso(frozen + 60001 + 3600000).slice(0, -1)}+01:00`;
  report(local);
  assert.equal(ui(), green);
  // … and it is read as a moment, not as text: the clock of another zone reads earlier for a later moment, and later for an earlier one
  const west = `${iso(frozen + 60001 - 7200000).slice(0, -1)}-02:00`;
  assert.ok(west < frozenAt && Date.parse(west) > Date.parse(stage));
  report(west);
  assert.equal(ui(), green);
  const east = `${iso(frozen - 60000 + 7200000).slice(0, -1)}+02:00`;
  assert.ok(east > stage && Date.parse(east) < frozen);
  report(east);
  assert.equal(ui(), beforeLock(east));
  const between = `${iso(frozen + 30000 + 7200000).slice(0, -1)}+02:00`;
  assert.ok(between > stage && Date.parse(between) > frozen && Date.parse(between) < Date.parse(stage));
  report(between);
  assert.equal(ui(), beforeStage(between));
  // and what the report says of the suite is read as before
  report(iso(frozen + 60001), { unexpected: 1 });
  assert.equal(ui(), '✗ UI specs: 2 passed, 1 failed, 0 flaky');

  // Stage 06 holds the report to its own start as well (a project with screens: the manifest says which kind it is)
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...p.json('specs/contracts/manifest.json'), projectType: 'fullstack-app' }));
  p.state({ lastCompletedStep: 5, stepName: '05_development_swarm', timestamp: stage });
  assert.match(p.sdd('status').out, /Next stage: 06_visual_acceptance_testing/);
  report(iso(frozen + 1));
  assert.equal(ui(), beforeStage(iso(frozen + 1)));
  report(iso(frozen + 60001));
  assert.equal(ui(), green);
});

test('each stage asks its own working files what they say, and no other file: the three of Stage 03, the reconciliation in Stage 05 and not again in Stage 07, the two of Stage 06', () => {
  const p = project();
  const [INTERVIEW, PROTOTYPE, SWARM, DECISIONS, RULINGS, RECON, CHECKLIST, VAT, REPORT] = [
    'specs/logs/01-interview.md', 'specs/logs/02-prototype.md', 'specs/logs/03-swarm.md', 'specs/logs/03-decisions.md', 'specs/logs/03-rulings.md',
    'specs/dev-swarm-reconciliation.md', 'specs/vat-checklist.md', 'specs/VAT_REPORT.md', 'specs/EQUIVALENCE_REPORT.md',
  ];
  // every gated file is there (the example holds four of them)
  for (const f of GATED) if (!fs.existsSync(p.at(f))) p.write(f, `# ${path.basename(f)}\n`);
  const began = new Date(Date.parse(p.json('specs/spec.lock.json').frozenAt) + 60000).toISOString();
  // a project with screens has a Stage 06: the manifest says which kind it is
  const manifest = p.json('specs/contracts/manifest.json');
  const kind = projectType => p.write('specs/contracts/manifest.json', JSON.stringify({ ...manifest, projectType }));
  const STAGES = [
    // the stage in progress, the state it follows from, the kind of project, the files its gate asks to be of the stage
    ['01_brainstorming', 0, 'Project Initialization', 'backend-service', [INTERVIEW]],
    ['02_prototype', 1, '01_brainstorming', 'backend-service', [PROTOTYPE]],
    ['03_hardening', 2, '02_prototype', 'backend-service', [SWARM, DECISIONS, RULINGS]],
    ['04_writing_implementation_phases', 3, '03_hardening', 'backend-service', [INTEGRITY]],
    ['05_development_swarm', 4, '04_writing_implementation_phases', 'backend-service', [RECON]],
    ['06_visual_acceptance_testing', 5, '05_development_swarm', 'fullstack-app', [CHECKLIST, VAT]],
    ['07_verification_before_completion', 6, '06_visual_acceptance_testing', 'fullstack-app', [REPORT]],
    ['07_verification_before_completion', 5, '05_development_swarm', 'backend-service', [REPORT]],
  ];
  for (const [next, lastCompletedStep, stepName, projectType, asked] of STAGES) {
    const what = `${next} (${projectType})`;
    kind(projectType);
    p.state({ lastCompletedStep, stepName, timestamp: began });
    // the stage began with every file saying what it says now
    p.write(ROWS, `${JSON.stringify({ ts: began, completed: stepName, lastCompletedStep, working: Object.fromEntries(GATED.map(f => [f, says(p.read(f))])) })}\n`);
    let out = p.sdd('status').out;
    assert.ok(out.includes(`Next stage: ${next} `), `${what}\n${out}`);
    const refused = out.split('\n').map(l => l.trim()).filter(l => l.includes('was not updated during this stage'));
    assert.deepEqual(refused.sort(), asked.map(f => notUpdated(f, began)).sort(), what);
    // each of them with a line more: none is refused for what it says, and none is read by the time of its file
    const before = asked.map(f => p.read(f));
    asked.forEach(f => p.write(f, `${p.read(f)}\n2026-03-02, after SCR-004: nothing to add\n`));
    out = p.sdd('status').out;
    assert.ok(!out.includes('was not updated during this stage') && !out.includes('by the time of the file'), `${what}\n${out}`);
    asked.forEach((f, i) => p.write(f, before[i]));
  }
});
