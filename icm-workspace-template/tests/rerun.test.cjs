#!/usr/bin/env node
/**
 * A rerun of what failed, and what a run took (oracle-standard.md §What a run takes).
 *
 * `oracle.cjs run --failed` grades the cases that did not pass in the last run on its target and no other: the look
 * a builder takes after a fix, where the whole run takes minutes. It is a filtered run, so never evidence, and a
 * last run that left nothing to rerun is said so without a report being written.
 *
 * `run`, `mechanical`, `diff` and `repeat` end with one line on where the time of the cases went: the setup hooks,
 * a process each, and the steps, which hold what the target took to answer.
 *
 * Black-box: the real oracle CLI against the reference build of the notes-service example
 * (tests/reference/notes-service.cjs), which runs in this process.
 *
 *   node --test tests/*.test.cjs
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { prepare } = require('./reference/harness.cjs');
const L = require('../specs/.sdd/scripts/sdd-lib.cjs');

/** The cases a command graded, in the order it printed them: ['✓ NOTE-010', '✗ NOTE-012']. */
const graded = out => out.split('\n').filter(l => /^[✓✗!] /.test(l)).map(l => l.split(' ').slice(0, 2).join(' '));
const reportFile = (p, target = 'default') => path.join(p.root, 'specs/logs/oracle', `run-${target}.json`);
const AT = '2026-01-01T00:00:00.000Z';
/** Put a run of our own writing where the oracle keeps its last one. */
function lastRun(p, report, target = 'default') {
  fs.mkdirSync(path.dirname(reportFile(p, target)), { recursive: true });
  fs.writeFileSync(reportFile(p, target), typeof report === 'string' ? report : JSON.stringify(report));
}
function config(p, change) {
  const file = path.join(p.root, 'specs/fixtures/oracle.config.json');
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  change(cfg);
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
}

const TIME = /^time: (\S+) for (.+?): (\S+) in (\d+) setup hook\(s\), a process each, and (\S+) in (\d+) step\(s\)(.*)$/m;
const DELAY = '; started as buildEnv says, the build waits 150 ms on every write that passes validation (SDD_MUTATION_DELAY_MS, ENV-5)';
/** The time line of an output, as { total, what, setup, setups, step, steps, tail }: times in seconds. */
function timeLine(out) {
  const m = out.match(TIME);
  assert.ok(m, `no time line in:\n${out}`);
  const secs = s => { assert.match(s, /^\d+\.\d\d?s$/, s); return Number(s.slice(0, -1)); };
  return { total: secs(m[1]), what: m[2], setup: secs(m[3]), setups: Number(m[4]), step: secs(m[5]), steps: Number(m[6]), tail: m[7] };
}

test('run --failed grades the cases that did not pass in the last run on the target, and no other', async t => {
  const p = await prepare({ default: { variant: 'max-length-exclusive' }, other: {} });
  t.after(() => p.close());

  const first = await p.oracle('run', '--suite', 'create');
  assert.equal(first.code, 1, first.out);
  assert.deepEqual(graded(first.out), ['✓ NOTE-010', '✓ NOTE-011', '✓ NOTE-012', '✗ NOTE-019', '✓ NOTE-020', '✗ NOTE-025']);

  const again = await p.oracle('run', '--failed');
  assert.equal(again.code, 1, again.out);
  assert.deepEqual(graded(again.out), ['✗ NOTE-019', '✗ NOTE-025']);
  assert.match(again.out, /^--failed: the 2 case\(s\) that did not pass in the last run on "default" \(\d{4}-\d\d-\d\dT[\d:.]+Z, 6 case\(s\)\)$/m);
  assert.match(again.out, /^0\/2 passed, 2 failed, 0 errored on "default" \(filtered run: not stage evidence\) → specs\/logs\/oracle\/run-default\.json$/m);
  let rep = p.report('run-default');
  assert.deepEqual([rep.total, rep.failed, rep.filtered, rep.filters], [2, 2, true, { failed: true }]);
  assert.deepEqual(rep.results.map(r => r.id), ['NOTE-019', 'NOTE-025']);

  // The rerun is the last run now: what still fails is what the next one takes.
  const still = await p.oracle('run', '--failed', '--bail');
  assert.equal(still.code, 1, still.out);
  assert.deepEqual(graded(still.out), ['✗ NOTE-019']);
  assert.match(still.out, /^--failed: the 2 case\(s\) that did not pass in the last run on "default" \(\S+, 2 case\(s\)\)$/m);

  // Another target has a last run of its own.
  const elsewhere = await p.oracle('run', '--failed', '--target', 'other');
  assert.equal(elsewhere.code, 2, elsewhere.out);
  assert.match(elsewhere.out, /^--failed reruns the cases that did not pass in the last run on "other", and specs\/logs\/oracle\/run-other\.json holds no run: run without --failed first$/m);
  assert.deepEqual(graded(elsewhere.out), []);

  // The fix is in: the case the last run stopped at passes, and the next rerun has nothing left.
  await p.swap('default', {});
  const fixed = await p.oracle('run', '--failed');
  assert.equal(fixed.code, 0, fixed.out);
  assert.deepEqual(graded(fixed.out), ['✓ NOTE-019']);
  rep = p.report('run-default');
  assert.deepEqual([rep.total, rep.passed, rep.filtered], [1, 1, true]);

  const kept = fs.readFileSync(reportFile(p), 'utf8');
  const lines = p.diary().length;
  const none = await p.oracle('run', '--failed');
  assert.equal(none.code, 0, none.out);
  assert.match(none.out, /^nothing to rerun: every case of the last run on "default" \(\S+, 1 case\(s\)\) passed$/m);
  assert.deepEqual(graded(none.out), []);
  assert.doesNotMatch(none.out, /^time: /m);
  assert.equal(fs.readFileSync(reportFile(p), 'utf8'), kept, 'no report is written where nothing ran');
  assert.equal(p.diary().length, lines, 'and no line in the diary');

  // The run after it is a run like any other.
  const whole = await p.oracle('run', '--suite', 'create');
  assert.equal(whole.code, 0, whole.out);
  assert.equal(graded(whole.out).length, 6);
  assert.deepEqual(p.report('run-default').filters, { suite: 'create' });
});

test('run --failed: a case that ended in an error did not pass, and one that is no longer a case is named and left out', async t => {
  const p = await prepare({});
  t.after(() => p.close());

  // A reset that fails: every case ends in an error before its first step.
  let hook;
  config(p, cfg => { hook = cfg.hooks.reset; cfg.hooks.reset = { cmd: process.execPath, args: ['-e', 'process.exit(3)'] }; });
  const down = await p.oracle('run', '--case', 'NOTE-011,NOTE-010');
  assert.equal(down.code, 1, down.out);
  assert.deepEqual(graded(down.out), ['! NOTE-010', '! NOTE-011']);
  config(p, cfg => { cfg.hooks.reset = hook; });
  const up = await p.oracle('run', '--failed');
  assert.equal(up.code, 0, up.out);
  assert.deepEqual(graded(up.out), ['✓ NOTE-010', '✓ NOTE-011']);

  // A last run written by hand: what did not pass is taken by id, in the order the oracle runs its cases.
  const probe = p.cases.find(c => c.probe).id;
  lastRun(p, { results: [
    { id: 'NOTE-999', status: 'fail' }, { id: 'NOTE-012', status: 'pass' }, { id: 'NOTE-011', status: 'error' }, null, 'NOTE-019',
    { id: 'NOTE-010' }, { id: probe, status: 'fail' }, { id: 'NOTE-011', status: 'fail' },
  ] });
  const mixed = await p.oracle('run', '--failed');
  assert.equal(mixed.code, 0, mixed.out);
  assert.deepEqual(graded(mixed.out), ['✓ NOTE-010', '✓ NOTE-011']);
  assert.ok(mixed.out.includes(`--failed: the 2 case(s) that did not pass in the last run on "default" (no date, 8 case(s)); no longer among the cases: NOTE-999, ${probe}\n`), mixed.out);

  const gone = ['NOTE-991', 'NOTE-992', 'NOTE-993', 'NOTE-994', 'NOTE-995', 'NOTE-996', 'NOTE-997'];
  lastRun(p, { finishedAt: AT, results: gone.map(id => ({ id, status: 'fail' })) });
  const kept = fs.readFileSync(reportFile(p), 'utf8');
  const none = await p.oracle('run', '--failed');
  assert.equal(none.code, 2, none.out);
  assert.ok(none.out.includes(`--failed: none of the 7 case(s) that did not pass in the last run on "default" (${AT}, 7 case(s)) is among the cases now (NOTE-991, NOTE-992, NOTE-993, NOTE-994, NOTE-995 + 2 more): run without --failed\n`), none.out);
  assert.equal(fs.readFileSync(reportFile(p), 'utf8'), kept);

  lastRun(p, { finishedAt: AT, results: [{ id: 'NOTE-010', status: 'pass' }, { id: 'NOTE-999', status: 'pass' }] });
  const green = await p.oracle('run', '--failed');
  assert.equal(green.code, 0, green.out);
  assert.equal(green.out, `nothing to rerun: every case of the last run on "default" (${AT}, 2 case(s)) passed\n`);
});

test('run --failed is refused with another filter, with a value, and where no run was kept', async t => {
  const p = await prepare({});
  t.after(() => p.close());
  const refused = async (args, message) => {
    const r = await p.oracle('run', ...args);
    assert.equal(r.code, 2, `${args.join(' ')}\n${r.out}`);
    assert.equal(r.out, `${message}\n`);
  };
  const none = '--failed reruns the cases that did not pass in the last run on "default", and specs/logs/oracle/run-default.json holds no run: run without --failed first';
  await refused(['--failed'], none);
  for (const kept of ['{', '[]', '{}', '{"results":{"NOTE-010":"fail"}}', 'null']) {
    lastRun(p, kept);
    await refused(['--failed'], none);
  }
  lastRun(p, { finishedAt: AT, results: [{ id: 'NOTE-010', status: 'fail' }] });
  await refused(['--failed', '--phase', '1'], '--failed takes its cases from the last run on the target: leave out --phase');
  await refused(['--failed', '--case', 'NOTE-010'], '--failed takes its cases from the last run on the target: leave out --case');
  await refused(['--suite', 'create', '--failed', '--case', 'NOTE-010'], '--failed takes its cases from the last run on the target: leave out --case and --suite');
  await refused(['--failed', 'NOTE-010'], '--failed takes no value ("NOTE-010"): it reruns what did not pass in the last run on the target. To name cases: --case ID,ID');
  await refused(['--failed=yes'], '--failed takes no value ("yes"): it reruns what did not pass in the last run on the target. To name cases: --case ID,ID');
  assert.equal(JSON.parse(fs.readFileSync(reportFile(p), 'utf8')).finishedAt, AT, 'a refusal writes nothing');
});

test('every command that runs the cases says where their time went: the setup hooks and the steps', async t => {
  const p = await prepare({ default: { variant: 'trim-title' }, other: { dialect: 'alt' } });
  t.after(() => p.close());
  const steps = id => p.cases.find(c => c.id === id).steps.length;

  // Two cases, one accepted write each: two resets, and steps that hold at least the two waits of 150 ms.
  const run = await p.oracle('run', '--case', 'NOTE-010,NOTE-011');
  assert.equal(run.code, 0, run.out);
  let time = timeLine(run.out);
  assert.deepEqual([time.what, time.setups, time.steps, time.tail], ['2 case(s)', 2, steps('NOTE-010') + steps('NOTE-011'), DELAY]);
  assert.ok(time.setup > 0, `a reset is a process, and a process takes time: ${run.out}`);
  assert.ok(time.step >= 0.25, `two writes wait 150 ms each: ${run.out}`);
  assert.ok(time.total + 0.02 >= time.setup + time.step, `the parts are within the whole: ${run.out}`);
  assert.ok(time.total < time.setup + time.step + 2, `and are most of it: ${run.out}`);
  assert.match(run.out, /\n\n2\/2 passed, 0 failed, 0 errored on "default" \(filtered run: not stage evidence\) → specs\/logs\/oracle\/run-default\.json\ntime: [^\n]+\n$/);

  // --bail: the cases that ran, not the ones selected.
  const bail = await p.oracle('run', '--suite', 'create', '--bail');
  assert.equal(bail.code, 1, bail.out);
  assert.deepEqual(graded(bail.out), ['✓ NOTE-010', '✓ NOTE-011', '✗ NOTE-012']);
  time = timeLine(bail.out);
  assert.deepEqual([time.what, time.setups], ['3 case(s)', 3]);

  // Two targets, and one target twice: every case is reset and sent twice.
  const diff = await p.oracle('diff', '--a', 'default', '--b', 'other', '--case', 'NOTE-010');
  assert.equal(diff.code, 0, diff.out);
  time = timeLine(diff.out);
  assert.deepEqual([time.what, time.setups, time.steps, time.tail], ['1 case(s), each on "default" and on "other"', 2, 2 * steps('NOTE-010'), DELAY]);
  assert.match(diff.out, /\n1 case\(s\): 0 divergent, 0 errored → specs\/logs\/oracle\/diff-default-other\.json\ntime: /);
  const twice = await p.oracle('repeat', '--case', 'NOTE-010');
  assert.equal(twice.code, 0, twice.out);
  time = timeLine(twice.out);
  assert.deepEqual([time.what, time.setups, time.steps, time.tail], ['1 case(s), each observed twice', 2, 2 * steps('NOTE-010'), DELAY]);
  assert.match(twice.out, /\n1 case\(s\) observed twice on "default": 0 divergent, 0 errored \(filtered: not stage evidence\) → specs\/logs\/oracle\/repeat-default\.json\ntime: /);

  // The mechanical pass of Stage 03 grades as `run` does.
  const pass = await p.oracle('mechanical', '--case', 'PROF-001');
  assert.equal(pass.code, 0, pass.out);
  time = timeLine(pass.out);
  assert.deepEqual([time.what, time.setups, time.steps, time.tail], ['1 case(s)', 1, 1, DELAY]);
  assert.match(pass.out, /\nmechanical pass on "default", before round 1: 1\/1 profile case\(s\) pass \(filtered: not the pass the Stage 03 gate reads\) → specs\/logs\/oracle\/mechanical-default\.json\ntime: /);

  // A step that ends in an error is a step that took its time; a reset that fails is a process that ran.
  fs.writeFileSync(path.join(p.root, 'specs/fixtures/cases/unsent.json'), JSON.stringify({ suite: 'unsent', cases: [{
    id: 'UNSENT-001', title: 'A request that names a credential nobody set', phase: 1,
    steps: [{ http: { method: 'GET', path: '/notes', headers: { Authorization: 'Bearer {{$env:SDD_TEST_NEVER_SET}}' } }, expect: { status: 200 } }, { http: { method: 'GET', path: '/notes' }, expect: { status: 200 } }],
  }] }));
  const unsent = await p.oracle('run', '--case', 'UNSENT-001');
  assert.equal(unsent.code, 1, unsent.out);
  assert.deepEqual(graded(unsent.out), ['! UNSENT-001']);
  time = timeLine(unsent.out);
  assert.deepEqual([time.what, time.setups, time.steps], ['1 case(s)', 1, 1]);
  let hook;
  config(p, cfg => { hook = cfg.hooks.reset; cfg.hooks.reset = { cmd: process.execPath, args: ['-e', 'process.exit(3)'] }; });
  const down = await p.oracle('run', '--case', 'NOTE-010');
  assert.deepEqual(graded(down.out), ['! NOTE-010']);
  time = timeLine(down.out);
  assert.deepEqual([time.setups, time.steps, time.step], [1, 0, 0]);
  assert.ok(time.setup > 0, down.out);

  // The delay is named where the build is told to wait, and only there.
  for (const value of [undefined, '0', 'soon']) {
    config(p, cfg => { cfg.hooks.reset = hook; if (value === undefined) delete cfg.buildEnv.SDD_MUTATION_DELAY_MS; else cfg.buildEnv.SDD_MUTATION_DELAY_MS = value; });
    const plain = await p.oracle('run', '--case', 'NOTE-010');
    assert.equal(plain.code, 0, plain.out);
    assert.equal(timeLine(plain.out).tail, '', `SDD_MUTATION_DELAY_MS ${value}`);
  }
  config(p, cfg => { cfg.buildEnv.SDD_MUTATION_DELAY_MS = '25'; });
  assert.equal(timeLine((await p.oracle('run', '--case', 'NOTE-010')).out).tail, DELAY.replace('150', '25'));
});

test('the time of the cases begins with the first case: the wait for a target that is not ready is not in it', async t => {
  const p = await prepare({ default: { variant: 'trailing-slash' } });
  t.after(() => p.close());
  // Ready, for this test, is a build that answers 404 to a trailing slash: the variant accepts one, the reference build does not.
  config(p, cfg => { cfg.readiness = { http: { path: '/healthz/', expectStatus: 404 }, timeoutMs: 20000 }; });
  const started = Date.now();
  const running = p.oracle('run', '--case', 'NOTE-010');
  await new Promise(done => setTimeout(done, 1500));
  await p.swap('default', {});
  const run = await running;
  const command = (Date.now() - started) / 1000;
  assert.equal(run.code, 0, run.out);
  const time = timeLine(run.out);
  assert.ok(command >= 1.5, `the command waited for its target: ${command}s`);
  assert.ok(time.total < time.setup + time.step + 0.5, `the ${command}s of the command are not the time of its one case:\n${run.out}`);
});

test('the time of a run is said in hundredths below ten seconds, in tenths below a minute, and as sdd.cjs metrics says a time from there', () => {
  const said = [[0, '0.00s'], [4, '0.00s'], [5, '0.01s'], [213, '0.21s'], [1500, '1.50s'], [9994, '9.99s'], [9995, '10.0s'], [29149, '29.1s'], [59499, '59.5s'],
    [59500, '1m'], [60000, '1m'], [462000, '7m 42s'], [3600000, '1h'], [4320000, '1h 12m'], [183600000, '2d 3h']];
  for (const [ms, text] of said) assert.equal(L.runTime(ms), text, String(ms));
  for (const ms of said.map(([value]) => value).filter(value => value >= 59500)) assert.equal(L.runTime(ms), L.span(ms));
  for (const none of [-1, NaN, Infinity, '5', null, undefined]) assert.equal(L.runTime(none), '·', String(none));
});
