#!/usr/bin/env node
/**
 * Time per stage: `sdd.cjs metrics` and the dashboard say what each stage took (the wall-clock time from the previous
 * transition to its own) and what the oracle ran in that time. The oracle keeps a diary of the reports it writes
 * (specs/logs/activity.jsonl), and a transition keeps the sums of its stage.
 * Black-box: the real CLIs with --root against throwaway projects made from the example, with transitions and diary
 * lines written by hand where a time has to be known. Lives outside specs/ so projects created from the template do
 * not copy it.
 *
 *   node --test tests/*.test.cjs
 *
 * What these cannot test: that an elapsed time was work. It is wall-clock, and a night between two sessions is in it;
 * the tools say so wherever they print it.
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
const ORACLE = path.join(TEMPLATE, 'specs/.sdd/scripts/oracle.cjs');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');
const STATE = 'specs/.sdd/_config/sdd-state.json';
const TRANSITIONS = 'specs/logs/transitions.jsonl';
const DIARY = 'specs/logs/activity.jsonl';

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

/** The example with the template's pipeline, at the state given: its files, and the two real CLIs on it. */
function fresh(state = { lastCompletedStep: 3, stepName: '03_hardening' }) {
  const root = tmp('sdd-time-');
  const at = rel => path.join(root, rel);
  const write = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
  const cli = script => (...args) => {
    const r = spawnSync(process.execPath, [script, ...args, '--root', root], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  fs.cpSync(EXAMPLE, at('specs'), { recursive: true });
  fs.cpSync(path.join(TEMPLATE, 'specs/.sdd'), at('specs/.sdd'), { recursive: true, filter: f => !/sdd-state\.json$/.test(f) });
  const w = {
    root, at, write,
    read: rel => fs.readFileSync(at(rel), 'utf8'),
    json: rel => JSON.parse(fs.readFileSync(at(rel), 'utf8')),
    lines: rel => (fs.existsSync(at(rel)) ? fs.readFileSync(at(rel), 'utf8').split('\n').filter(Boolean) : []),
    state: s => write(STATE, JSON.stringify({ projectType: 'backend-service', ...s })),
    /** The transitions so far, written as the tool writes them. */
    transitions: rows => write(TRANSITIONS, rows.map(r => JSON.stringify(r)).join('\n') + '\n'),
    /** Lines of the diary, written as the oracle writes them (a string goes in as it is). */
    diary: rows => write(DIARY, rows.map(r => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n'),
    sdd: cli(SDD),
    oracle: cli(ORACLE),
  };
  w.state(state);
  return w;
}

/** A transition record at a moment, as `sdd.cjs transition` writes it. */
const rec = (ts, completed, last, extra = {}) => ({ ts, completed, resume: null, lastCompletedStep: last, lockHash: null, note: `Completed ${completed}`, metrics: {}, ...extra });
/** A report the oracle wrote, as its diary line. */
const ran = (ts, cmd, ms, failing = 0, extra = {}) => ({ ts, tool: 'oracle', cmd, ms, on: 'default', filtered: false, cases: 61, failing, ...extra });
/** Moments counted from a fixed one, and moments counted back from now. */
const T0 = Date.parse('2026-03-02T09:00:00.000Z');
const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;
const iso = ms => new Date(ms).toISOString();
const ago = ms => iso(Date.now() - ms);
/** The rows of the table `metrics` prints, each as its cells up to `diffs` (the columns before the first one that can be empty). */
const table = out => {
  const lines = out.split('\n');
  const from = lines.findIndex(l => /^-+ {2}-+/.test(l)) + 1;
  return lines.slice(from, lines.indexOf('', from)).map(l => l.split(/ {2,}/).slice(1, 6));
};

// ---------- the duration column ----------

test('metrics: a stage took the time from the previous transition to its own, said in two units; where no start is recorded it says none', () => {
  const w = fresh({ lastCompletedStep: 2, stepName: '02_prototype' });
  let t = T0;
  const next = (gap, completed, last, extra) => rec(iso(t += gap), completed, last, extra);
  w.transitions([
    next(0, '01_brainstorming', 1),
    next(42 * SEC, '02_prototype', 2, { approvedBy: 'Wil' }),
    next(12 * MIN + 5 * SEC, '03_hardening', 3),
    next(HOUR, '04_writing_implementation_phases', 4),
    next(26 * HOUR, '05_development_swarm', 6),
    next(2 * DAY, '07_verification_before_completion', 7),
    // The next slice: when its interview began is written nowhere, so its first stage has no time.
    next(9 * DAY, '01_brainstorming', 1),
    next(HOUR + 12 * MIN, '02_prototype', 2, { approvedBy: 'Wil' }),
  ]);
  const second = iso(T0 + 42 * SEC + 12 * MIN + 5 * SEC + HOUR + 26 * HOUR + 2 * DAY + 9 * DAY).slice(0, 10);
  const m = w.sdd('metrics');
  assert.equal(m.code, 0, m.out);
  assert.match(m.out, /^date\s+stage completed\s+elapsed\s+oracle\s+runs\s+diffs\s+accepted\s+quest\s+vers\s+rounds\s/);
  assert.deepEqual(table(m.out).map(r => r.slice(0, 2)), [
    ['01_brainstorming', '·'],
    ['02_prototype', '42s'],
    ['03_hardening', '12m 5s'],
    ['04_writing_implementatio', '1h'],
    ['05_development_swarm', '1d 2h'],
    ['07_verification_before_c', '2d'],
    ['01_brainstorming', '·'],
    ['02_prototype', '1h 12m'],
  ]);
  // Recorded before the tools kept the diary: nothing is said of the oracle, which is not the same as nothing ran.
  assert.deepEqual(table(m.out)[1].slice(2), ['·', '·', '·']);
  assert.match(m.out, /\nelapsed = wall-clock time from the previous transition to this one, waiting included \(· = no start is recorded: the first stage of an iteration\) · oracle = how long the oracle's commands ran in that time · runs = `oracle\.cjs run` · diffs = `oracle\.cjs diff-expect`: each one a report the oracle wrote \(specs\/logs\/activity\.jsonl; · = a transition recorded before the tools kept it\)\n/);
  assert.match(m.out, new RegExp(`\\nThis iteration \\(2 transition\\(s\\) since ${second}\\): 1h 12m over the 1 stage\\(s\\) with a recorded start; what the oracle ran in it was not recorded\\.\\n`));

  // A Stage 00 on a certified build has no start either; the stage it resumes has one.
  w.state({ lastCompletedStep: 4, stepName: '04_writing_implementation_phases' });
  w.transitions([
    rec(iso(T0), '07_verification_before_completion', 7),
    rec(iso(T0 + 3 * HOUR), '00_backprop', 3, { resume: '04_writing_implementation_phases' }),
    rec(iso(T0 + 3 * HOUR + 50 * MIN), '04_writing_implementation_phases', 4),
  ]);
  assert.deepEqual(table(w.sdd('metrics').out).map(r => r.slice(0, 2)), [['07_verification_before_c', '·'], ['00_backprop', '·'], ['04_writing_implementatio', '50m']]);

  // Sums the tool did not write are read for what they hold, and never stop the table or the page.
  w.state({ lastCompletedStep: 2, stepName: '02_prototype' });
  w.transitions([
    rec(iso(T0), '01_brainstorming', 1, { metrics: { oracle: { run: null, diff: 5, 'diff-expect': { n: 2 }, 'Not A Command': { n: 9, ms: 9000 } } } }),
    rec(iso(T0 + MIN), '02_prototype', 2, { approvedBy: 'Wil', metrics: { oracle: 'none' } }),
    rec('a day with no date', '02_prototype', 2, { approvedBy: 'Wil', metrics: null }),
  ]);
  assert.deepEqual(table(w.sdd('metrics').out), [['01_brainstorming', '·', '0s', '0', '2'], ['02_prototype', '1m', '·', '·', '·'], ['02_prototype', '·', '·', '·', '·']]);
  const page = w.sdd('dashboard');
  assert.equal(page.code, 0, page.out);
});

// ---------- the diary ----------

test('the oracle keeps a diary: one line per report it writes, none for a command it refuses, and a diary it cannot write fails nothing', () => {
  const w = fresh();
  const cases = w.at('specs/fixtures/cases');
  const first = w.oracle('diff-expect', '--a', cases, '--b', cases, '--label', 'one');
  assert.equal(first.code, 0, first.out);
  let lines = w.lines(DIARY).map(l => JSON.parse(l));
  assert.equal(lines.length, 1);
  const report = w.json('specs/logs/oracle/expectdiff-one.json');
  const { ts, ms, ...said } = lines[0];
  assert.deepEqual(said, { tool: 'oracle', cmd: 'diff-expect', on: 'one', filtered: false, cases: report.totalCases, failing: 0 });
  assert.ok(Number.isInteger(ms) && ms >= 0, `ms: ${ms}`);
  assert.ok(ts >= report.finishedAt && ts <= new Date().toISOString(), `ts: ${ts}`);

  // Refused: nothing was compared, so there is nothing to say.
  assert.equal(w.oracle('diff-expect', '--a', cases).code, 2);
  assert.equal(w.lines(DIARY).length, 1);

  // A second prediction that expects something else: its line says how many cases are not green.
  const other = w.at('specs/changes/b');
  fs.cpSync(cases, other, { recursive: true });
  const create = JSON.parse(fs.readFileSync(path.join(other, 'create.json'), 'utf8'));
  create.cases.find(c => c.id === 'NOTE-011').steps[0].expect.body.body = ' ';
  fs.writeFileSync(path.join(other, 'create.json'), JSON.stringify(create, null, 2) + '\n');
  w.oracle('diff-expect', '--a', cases, '--b', other, '--label', 'two');
  lines = w.lines(DIARY).map(l => JSON.parse(l));
  assert.deepEqual(lines.map(l => [l.cmd, l.on, l.failing]), [['diff-expect', 'one', 0], ['diff-expect', 'two', 1]]);
  assert.equal(w.json('specs/logs/oracle/expectdiff-two.json').divergentCases, 1);

  // A diary that cannot be written: the command does what it did, and its report is there.
  fs.rmSync(w.at(DIARY));
  fs.mkdirSync(w.at(DIARY));
  const blind = w.oracle('diff-expect', '--a', cases, '--b', cases, '--label', 'three');
  assert.equal(blind.code, 0, blind.out);
  assert.equal(w.json('specs/logs/oracle/expectdiff-three.json').totalCases, report.totalCases);
  const m = w.sdd('metrics');
  assert.equal(m.code, 0, m.out);
});

test('a transition keeps what the oracle wrote since the one before it: per command, how many reports, how many not green, how long', () => {
  const w = fresh({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  const certified = ago(10 * DAY);
  w.transitions([rec(certified, '07_verification_before_completion', 7)]);
  w.diary([
    ran(ago(11 * DAY), 'run', 5 * SEC), // before the last transition: another stage's
    ran(ago(9 * DAY), 'run', 9 * SEC, 3),
    ran(ago(8 * DAY), 'run', 28 * SEC, 0, { filtered: true }),
    ran(ago(7 * DAY), 'diff-expect', SEC, 0, { on: 'final' }),
    { ...ran(ago(6 * DAY), 'run', HOUR), tool: 'another-tool' }, // not the oracle's
    { ...ran(ago(6 * DAY), 'run', HOUR), cmd: '__proto__' }, // not a command
    'not a line of JSON',
    JSON.stringify({ cmd: 'run' }), // no time: cannot be placed in a stage
  ]);
  const t = w.sdd('transition', '--completed', '01');
  assert.equal(t.code, 0, t.out);
  const rows = () => w.lines(TRANSITIONS).map(l => JSON.parse(l));
  assert.deepEqual(rows().pop().metrics.oracle, { run: { n: 2, red: 1, ms: 37 * SEC }, 'diff-expect': { n: 1, red: 0, ms: SEC } });

  const m = w.sdd('metrics');
  assert.deepEqual(table(m.out).pop(), ['01_brainstorming', '·', '38s', '2', '1']);
  assert.match(m.out, /\nThis iteration \(1 transition\(s\) since \d{4}-\d\d-\d\d\): no stage with a recorded start yet; the oracle ran 38s\.\n {2}01_brainstorming: run 2 \(1 not green, 37s\) · diff-expect 1 \(1s\)\n/);

  // The next transition counts from this one: nothing is counted twice, and a stage where nothing ran says so.
  w.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  assert.equal(w.sdd('transition', '--completed', '01').code, 0);
  assert.deepEqual(rows().pop().metrics.oracle, {});
  fs.appendFileSync(w.at(DIARY), JSON.stringify(ran(iso(Date.now() + SEC), 'repeat', 40 * SEC)) + '\n');
  w.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  assert.equal(w.sdd('transition', '--completed', '01').code, 0);
  assert.deepEqual(rows().pop().metrics.oracle, { repeat: { n: 1, red: 0, ms: 40 * SEC } });
  assert.deepEqual(table(w.sdd('metrics').out).slice(-2).map(r => r.slice(2)), [['0s', '0', '0'], ['40s', '0', '0']]);
});

// ---------- the stage in progress ----------

test('metrics: the stage in progress is said with the time since the last transition and what the oracle wrote since', () => {
  const w = fresh();
  // The first of the three was recorded by a pipeline that kept no diary: its oracle is not known, and not counted as none.
  w.transitions([
    rec(ago(30 * HOUR), '01_brainstorming', 1),
    rec(ago(28 * HOUR + 12 * MIN), '02_prototype', 2, { approvedBy: 'Wil', metrics: { oracle: {} } }),
    rec(ago(2 * HOUR), '03_hardening', 3, { metrics: { oracle: { mechanical: { n: 2, red: 1, ms: 71 * SEC }, 'diff-expect': { n: 1, red: 1, ms: 400 } } } }),
  ]);
  let out = w.sdd('metrics').out;
  assert.deepEqual(table(out), [['01_brainstorming', '·', '·', '·', '·'], ['02_prototype', '1h 48m', '0s', '0', '0'], ['03_hardening', '1d 2h', '1m 11s', '0', '1']]);
  assert.match(out, /\nThis iteration \(3 transition\(s\) since \d{4}-\d\d-\d\d\): 1d 4h over the 2 stage\(s\) with a recorded start; the oracle ran 1m 11s in the 2 of them that recorded it\.\n {2}03_hardening: mechanical 2 \(1 not green, 1m 11s\) · diff-expect 1 \(1 not green, 0s\)\nIn progress: 04_writing_implementation_phases, 2h since the last transition; the oracle so far: no report written\.\n$/);

  w.diary([ran(ago(3 * HOUR), 'run', 9 * SEC), ran(ago(90 * MIN), 'record', 31 * SEC, 0, { cases: 15 }), ran(ago(HOUR), 'run', 28 * SEC, 3)]);
  out = w.sdd('metrics').out;
  assert.match(out, /\nIn progress: 04_writing_implementation_phases, 2h since the last transition; the oracle so far: record 1 \(31s\) · run 1 \(1 not green, 28s\)\.\n$/);

  // A finished pipeline has no stage in progress.
  w.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  assert.doesNotMatch(w.sdd('metrics').out, /In progress/);
});

// ---------- the dashboard ----------

test('dashboard: each stage of the iteration with what it took, the one in progress with its time so far, and a column in the history', () => {
  const w = fresh();
  w.transitions([
    rec(ago(40 * DAY), '07_verification_before_completion', 7),
    rec(ago(30 * HOUR), '01_brainstorming', 1, { metrics: { oracle: {} } }),
    rec(ago(28 * HOUR + 12 * MIN), '02_prototype', 2, { approvedBy: 'Wil' }),
    rec(ago(2 * HOUR), '03_hardening', 3, { metrics: { swarmRounds: 2, oracle: { mechanical: { n: 2, red: 1, ms: 71 * SEC }, 'diff-expect': { n: 1, red: 1, ms: 400 } } } }),
  ]);
  w.diary([ran(ago(HOUR), 'run', 28 * SEC, 3)]);
  const d = JSON.parse(w.sdd('dashboard', '--json').out);
  const near = (ms, want) => ms >= want && ms < want + MIN;
  assert.equal(d.time.stage, '04');
  assert.ok(near(d.time.elapsedMs, 2 * HOUR), `in progress for ${d.time.elapsedMs}`);
  assert.deepEqual(d.time.oracle, { run: { n: 1, red: 1, ms: 28 * SEC } });
  assert.deepEqual(d.transitions.map(t => [t.completed.slice(0, 2), t.iteration, t.elapsedMs]), [['07', 1, null], ['01', 2, null], ['02', 2, HOUR + 48 * MIN], ['03', 2, 26 * HOUR + 12 * MIN]]);
  const stage = id => d.stages.find(s => s.id === id);
  assert.deepEqual([stage('01').tookMs, stage('02').tookMs, stage('03').tookMs, stage('04').tookMs], [null, HOUR + 48 * MIN, 26 * HOUR + 12 * MIN, null]);
  assert.ok(near(stage('04').soFarMs, 2 * HOUR));
  assert.equal(stage('05').soFarMs, null);

  const out = w.at('specs/logs/dashboard.html');
  assert.equal(w.sdd('dashboard').code, 0);
  const html = fs.readFileSync(out, 'utf8');
  assert.match(html, /class="stage done"><div class="num">01<\/div><div class="lbl">[^<]*<\/div><div class="st">done<\/div><\/div>/, 'no start recorded: no time');
  assert.match(html, /class="stage done"><div class="num">02<\/div><div class="lbl">[^<]*<\/div><div class="st">done<\/div><div class="tm">1h 48m<\/div><\/div>/);
  assert.match(html, /class="stage next"><div class="num">04<\/div><div class="lbl">[^<]*<\/div><div class="st">next<\/div><div class="tm">2h so far<\/div><\/div>/);
  assert.match(html, /<div class="meta">Stage 04 in progress: 2h since the last transition · the oracle so far: run 1 \(1 not green, 28s\)<\/div>/);
  assert.match(html, /<th>When<\/th><th>Completed<\/th><th>Took<\/th><th>Oracle<\/th><th>Accepted by<\/th>/);
  // Newest first: Stage 03 with its fold, Stage 02 recorded before the diary, Stage 01 where nothing ran, and the certification.
  assert.match(html, /<code>03_hardening<\/code><\/td><td><span class="num">1d 2h<\/span><\/td><td><details><summary>1m 11s<\/summary><div class="dbody"><div class="small"><div><span style="white-space:nowrap">mechanical 2<\/span> <span class="muted">\(1 not green, 1m 11s\)<\/span><\/div><div><span style="white-space:nowrap">diff-expect 1<\/span> <span class="muted">\(1 not green, 0s\)<\/span><\/div><\/div><\/div><\/details><\/td>/);
  assert.match(html, /<code>02_prototype<\/code><\/td><td><span class="num">1h 48m<\/span><\/td><td><span class="muted">·<\/span><\/td><td>Wil<\/td>/);
  assert.match(html, /<code>01_brainstorming<\/code><\/td><td><span class="muted">·<\/span><\/td><td><span class="muted">none<\/span><\/td>/);
  assert.match(html, /Took = wall-clock time from the previous transition to this one, waiting included; none where no start is recorded/);

  // A stage completed twice in one iteration, after a Stage 00, took both times.
  w.transitions([
    rec(iso(T0), '01_brainstorming', 1),
    rec(iso(T0 + HOUR), '02_prototype', 2, { approvedBy: 'Wil' }),
    rec(iso(T0 + 2 * HOUR), '03_hardening', 3),
    rec(iso(T0 + 2 * HOUR + 30 * MIN), '04_writing_implementation_phases', 4),
    rec(iso(T0 + 2 * HOUR + 50 * MIN), '00_backprop', 2, { resume: '03_hardening' }),
    rec(iso(T0 + 3 * HOUR + 30 * MIN), '03_hardening', 3),
  ]);
  const again = JSON.parse(w.sdd('dashboard', '--json').out);
  assert.equal(again.stages.find(s => s.id === '03').tookMs, HOUR + 40 * MIN);
  assert.equal(again.stages.find(s => s.id === '04').tookMs, null, 'not done in this pass: its earlier time is in the history');

  // No transition yet: nothing is said of time, and nothing fails.
  fs.rmSync(w.at(TRANSITIONS));
  w.state({ lastCompletedStep: 0, stepName: '' });
  const empty = JSON.parse(w.sdd('dashboard', '--json').out);
  assert.deepEqual([empty.time.stage, empty.time.elapsedMs, empty.time.oracle], ['01', null, { run: { n: 1, red: 1, ms: 28 * SEC } }]);
  assert.deepEqual(empty.transitions, []);
  // A project that has not begun says so, and nothing of a stage in progress: there is no start and no report.
  fs.rmSync(w.at(DIARY));
  assert.equal(w.sdd('metrics').out, 'No transitions yet (specs/logs/transitions.jsonl).\n');
});

// ---------- a proof build ----------

test('a proof build: its one stage is timed from the export of its workspace, while it runs and when it is done', () => {
  // As `export` leaves the workspace: marked, Stage 04 complete, the moment of the export in the state file.
  const exported = last => ({ proofBuild: true, lastCompletedStep: last, stepName: last === 4 ? '04_writing_implementation_phases' : '05_development_swarm' });
  const w = fresh({ ...exported(4), timestamp: ago(3 * HOUR) });
  w.diary([ran(ago(4 * HOUR), 'run', 5 * SEC), ran(ago(2 * HOUR), 'run', 9 * SEC, 4), ran(ago(HOUR), 'run', 11 * SEC)]);

  // No transition yet, and a start all the same: the stage in progress says how long, and what the oracle ran since the export.
  const running = w.sdd('metrics');
  assert.equal(running.code, 0, running.out);
  assert.equal(running.out, 'No transitions yet (specs/logs/transitions.jsonl).\nIn progress: 05_development_swarm, 3h since this workspace was exported; the oracle so far: run 2 (1 not green, 20s).\n');
  const d = JSON.parse(w.sdd('dashboard', '--json').out);
  const near = (ms, want) => ms >= want && ms < want + MIN;
  assert.deepEqual([d.time.stage, d.time.since, d.time.oracle], ['05', 'export', { run: { n: 2, red: 1, ms: 20 * SEC } }]);
  assert.ok(near(d.time.elapsedMs, 3 * HOUR) && near(d.stages.find(s => s.id === '05').soFarMs, 3 * HOUR), JSON.stringify(d.time));
  assert.equal(w.sdd('dashboard').code, 0);
  const html = w.read('specs/logs/dashboard.html');
  assert.match(html, /<div class="meta">Stage 05 in progress: 3h since this workspace was exported · the oracle so far: run 2 \(1 not green, 20s\)<\/div>/);
  assert.match(html, /class="stage next"><div class="num">05<\/div><div class="lbl">[^<]*<\/div><div class="st">next<\/div><div class="tm">3h so far<\/div><\/div>/);

  // Done: the transition names the export it was built from, and the stage took the time between the two.
  // After a resync the stage runs again, from the resync: the days in between are no part of it.
  w.state({ ...exported(6), timestamp: ago(HOUR) });
  w.transitions([
    rec(ago(9 * DAY), '05_development_swarm', 6, { since: ago(9 * DAY + 5 * HOUR), metrics: { oracle: { run: { n: 7, red: 5, ms: 90 * SEC } } } }),
    rec(ago(HOUR), '05_development_swarm', 6, { since: ago(4 * HOUR), metrics: { oracle: { run: { n: 2, red: 1, ms: 20 * SEC } } } }),
  ]);
  const done = w.sdd('metrics').out;
  assert.deepEqual(table(done), [['05_development_swarm', '5h', '1m 30s', '7', '0'], ['05_development_swarm', '3h', '20s', '2', '0']]);
  assert.match(done, /\nelapsed = wall-clock time from the export that opened the stage in this workspace to its transition, waiting included \(/);
  assert.match(done, /\nThis iteration \(2 transition\(s\) since \d{4}-\d\d-\d\d\): 8h over the 2 stage\(s\) with a recorded start; the oracle ran 1m 50s\.\n/);
  assert.doesNotMatch(done, /In progress/);
  const after = JSON.parse(w.sdd('dashboard', '--json').out);
  assert.equal(after.time, null);
  assert.equal(after.stages.find(s => s.id === '05').tookMs >= 8 * HOUR - SEC, true, 'both passes of the stage');
  assert.equal(w.sdd('dashboard').code, 0);
  assert.match(w.read('specs/logs/dashboard.html'), /Took = wall-clock time from the export that opened the stage in this workspace to its transition, waiting included; none where no start is recorded/);

  // A build that is not finished and was resynced to a new lock began when it was first exported, not at the resync.
  w.state({ ...exported(4), timestamp: ago(HOUR), stageOpenedAt: ago(2 * DAY) });
  assert.match(w.sdd('metrics').out, /\nIn progress: 05_development_swarm, 2d since this workspace was exported; the oracle so far: run 3 \(1 not green, 25s\)\.\n$/);
  // A state file that names no moment gives no time, and stops nothing.
  fs.rmSync(w.at(TRANSITIONS));
  w.state({ ...exported(4), timestamp: 'some day', stageOpenedAt: 7 });
  assert.equal(w.sdd('metrics').out, 'No transitions yet (specs/logs/transitions.jsonl).\nIn progress: 05_development_swarm; the oracle so far: run 3 (1 not green, 25s).\n');
});
