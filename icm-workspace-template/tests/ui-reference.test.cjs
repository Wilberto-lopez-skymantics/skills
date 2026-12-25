#!/usr/bin/env node
/**
 * The UI reference: Stage 03 captures every screen state of the prototype (specs/wireframes/<name>.aria.json: its
 * test ids in document order and its ARIA snapshot), and `oracle.cjs diff-ui --reference` compares what ONE build
 * renders in each of those states with the capture. Black-box: the real scripts with --root against throwaway
 * projects. Lives outside specs/ so projects created from the template do not copy it.
 *
 *   node --test tests/*.test.cjs
 *
 * What this cannot test is a browser. No test here starts one: the observations are written by hand, the page
 * ui-observe.cjs reads is a stand-in object, and ui-capture.cjs runs against a stand-in for the `playwright` module
 * (a page whose content the test dictates). So the tests cover what the scripts do with what a browser gives them:
 * what is written, compared, refused and gated. That a real page renders the same twice, and that every worker of
 * one Playwright run has the runner as its parent process, is not shown here.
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
const OBS = 'specs/logs/ui-obs.jsonl';
const REPORT = 'specs/logs/oracle/uiref-default.json';
const CONFIG = 'specs/fixtures/oracle.config.json';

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

/** A workspace: its files, and the real scripts on it (run from inside it, as a project runs them). */
function workspace(root) {
  const at = rel => path.join(root, rel);
  const write = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
  const run = (script, args, env) => {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args, '--root', root], { encoding: 'utf8', cwd: root, env: { ...process.env, ...(env || {}) } });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  return {
    root,
    at,
    write,
    exists: rel => fs.existsSync(at(rel)),
    read: rel => fs.readFileSync(at(rel), 'utf8'),
    json: rel => JSON.parse(fs.readFileSync(at(rel), 'utf8')),
    lines: rel => fs.readFileSync(at(rel), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)),
    state: s => write(STATE, JSON.stringify(s)),
    sdd: (...args) => run('sdd.cjs', args),
    oracle: (args, env) => run('oracle.cjs', args, env),
    capture: (args, env) => run('ui-capture.cjs', args, env),
    specgen: () => run('ui-specgen.cjs', []),
  };
}
const bare = () => workspace(tmp('sdd-uiref-'));
const pipeline = w => fs.cpSync(path.join(TEMPLATE, 'specs/.sdd'), w.at('specs/.sdd'), { recursive: true, filter: f => !/sdd-state\.json$/.test(f) });

// Three screen states of a notes app, as a capture or an observation holds them.
const ID_A = '0192f3a1-7c4e-7b2a-9d10-3f6b5c2a1e00';
const ID_B = '0192f3a1-aaaa-7b2a-9d10-3f6b5c2a1e99';
const LIST = {
  path: '/notes',
  testids: ['notes-page', 'new-note', 'notes-list', 'note-row', 'note-row'],
  aria: ['- heading "Notes" [level=1]', '- button "New note"', '- list:', '  - listitem:', '    - link "Shopping"', '    - text: Created Oct 21, 2026', '  - listitem:', '    - link "Ideas"', '    - text: Created Oct 21, 2026'].join('\n'),
};
const EMPTY = { path: '/notes', testids: ['notes-page', 'new-note', 'notes-list-empty'], aria: ['- heading "Notes" [level=1]', '- button "New note"', '- paragraph: No notes yet.'].join('\n') };
const detail = (id, at = '2026-10-21T09:30:00.000Z') => ({ path: `/notes/${id}`, testids: ['note-detail', 'note-title'], aria: `- heading "Shopping" [level=1]\n- text: ${id} saved ${at}` });
const today = state => ({ ...state, aria: state.aria.replace(/Oct 21, 2026/g, 'Dec 13, 2026') });
const DATE = 'Created [A-Z][a-z]{2} \\d{1,2}, \\d{4}';

/** A captured state: the wireframe and its reference, as ui-capture.cjs leaves them. */
function captured(w, name, state, extra = {}) {
  w.write(`specs/wireframes/${name}.html`, `<!doctype html><title>${name}</title>\n`);
  w.write(`specs/wireframes/${name}.aria.json`, JSON.stringify({ name, ...state, ...extra }, null, 2) + '\n');
}
const seen = (name, state, extra = {}) => ({ name, ...state, run: 'run-1', target: 'default', ...extra });
/** The observations of one run of the UI suite, as ui-observe.cjs leaves them. */
const observed = (w, records, file = OBS) => w.write(file, records.map(r => JSON.stringify(r)).join('\n') + '\n');
const compare = (w, ...more) => w.oracle(['diff-ui', '--a', OBS, ...more, '--reference']);

test('diff-ui --reference: a build that renders every captured state as captured has zero divergences; ids, timestamps and declared text are placeholders', () => {
  const w = bare();
  captured(w, 'notes-list', LIST);
  captured(w, 'notes-empty', EMPTY);
  captured(w, 'note-detail', detail(ID_A));
  // another id, another moment, and one observation point of a hand-written test, which no wireframe shows
  observed(w, [seen('notes-list', LIST), seen('notes-empty', EMPTY), seen('note-detail', detail(ID_B, '2026-12-13T18:00:00.000Z')), seen('after-publish', { path: '/notes', testids: ['toast'], aria: '- status: Published' })]);
  const r = compare(w);
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /≠/);
  assert.ok(r.out.includes('3 captured state(s): 0 divergent → specs/logs/oracle/uiref-default.json (1 other observation(s) of the run have no capture: two builds are compared on them, diff-ui --b)'), r.out);
  const rep = w.json(REPORT);
  assert.deepEqual([rep.mode, rep.label, rep.totalCases, rep.divergentCases, rep.errored, rep.filtered, rep.lockHash, rep.lockValid], ['diff-ui-reference', 'default', 3, 0, 0, false, null, false]);
  assert.deepEqual([rep.reference, rep.unreferenced, rep.withoutReference, rep.variableText, rep.divergences], ['specs/wireframes', ['after-publish'], [], [], []]);
  assert.deepEqual(rep.observed, { file: OBS, hash: L.hashFile(w.at(OBS)), records: 4 });
  assert.equal(rep.referenceHash, L.uiReferenceHash(L.loadUiReferences(w.at('specs/wireframes')).refs, []));
  assert.equal(w.exists('specs/logs/oracle/uidiff-a-b.json'), false, 'one build and its reference: not the report of two builds');

  // a date the build writes on the day the test runs: a divergence, until the project declares it variable
  observed(w, [seen('notes-list', today(LIST)), seen('notes-empty', EMPTY), seen('note-detail', detail(ID_B))]);
  const dated = compare(w);
  assert.equal(dated.code, 1, dated.out);
  assert.match(dated.out, /≠ notes-list aria: ARIA snapshot differs — 2 lines of the capture not rendered, 2 lines rendered that the capture does not have/);
  assert.match(dated.out, /capture +6: +- text: Created Oct 21, 2026\n +build +6: +- text: Created Dec 13, 2026/);
  assert.match(dated.out, /3 captured state\(s\): 1 divergent/);
  assert.match(dated.out, /A value varies by nature \(a date of today, a count of minutes\): SPEC §9 and oracle\.config\.json#uiVariableText declare it\./);
  assert.match(dated.out, /Before the freeze the last three are an edit\./);
  assert.equal(w.json(REPORT).divergences[0].notRendered.length, 2);
  w.write(CONFIG, JSON.stringify({ targets: { default: {} }, uiVariableText: [DATE] }));
  const declared = compare(w);
  assert.equal(declared.code, 0, declared.out);
  assert.deepEqual(w.json(REPORT).variableText, [DATE]);
  assert.notEqual(w.json(REPORT).referenceHash, rep.referenceHash, 'what is declared variable is part of what a comparison was made with');

  // the declaration holds between two builds too, and without it they differ as before
  observed(w, [seen('notes-list', LIST)], 'specs/logs/ui-obs-a.jsonl');
  observed(w, [seen('notes-list', today(LIST))], 'specs/logs/ui-obs-b.jsonl');
  const builds = () => w.oracle(['diff-ui', '--a', 'specs/logs/ui-obs-a.jsonl', '--b', 'specs/logs/ui-obs-b.jsonl']);
  const two = builds();
  assert.equal(two.code, 0, two.out);
  assert.match(two.out, /1 UI observation\(s\): 0 divergent → specs\/logs\/oracle\/uidiff-a-b\.json/);
  fs.rmSync(w.at(CONFIG));
  const undeclared = builds();
  assert.equal(undeclared.code, 1, undeclared.out);
  assert.ok(undeclared.out.includes('≠ notes-list aria: ARIA snapshot differs at line 6; A="    - text: Created Oct 21, 2026" B="    - text: Created Dec 13, 2026"'), undeclared.out);
  assert.equal(w.json('specs/logs/oracle/uidiff-a-b.json').mode, 'diff-ui');

  // Each of the five comparisons left a line in the oracle's diary: which one it was, how many states, how many of them differ.
  assert.deepEqual(w.lines('specs/logs/activity.jsonl').map(l => [l.tool, l.cmd, l.on, l.cases, l.failing]), [
    ['oracle', 'diff-ui', 'reference (default)', 3, 0],
    ['oracle', 'diff-ui', 'reference (default)', 3, 1],
    ['oracle', 'diff-ui', 'reference (default)', 3, 0],
    ['oracle', 'diff-ui', 'a, b', 1, 0],
    ['oracle', 'diff-ui', 'a, b', 1, 1],
  ]);
});

test('diff-ui --reference: each difference is named for whoever fixes the build or the capture, a state nobody observed is one, and what cannot be compared is refused', () => {
  const w = bare();
  captured(w, 'notes-list', LIST, { playwright: '1.49.1' });
  captured(w, 'notes-empty', EMPTY);
  captured(w, 'note-detail', detail(ID_A));
  w.write('specs/wireframes/legacy.html', '<!doctype html>\n'); // captured by a pipeline that wrote no reference
  observed(w, [
    seen('notes-list', { path: '/notes', testids: ['notes-page', 'new-note', 'notes-list', 'note-row', 'note-archive'], aria: LIST.aria.replace('"Notes"', '"My notes"').split('\n').slice(0, 6).join('\n') }, { playwright: '1.52.0' }),
    seen('note-detail', { ...detail(ID_B), path: `/note/${ID_B}`, testids: ['note-title', 'note-detail'] }),
  ]);
  const r = compare(w);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes(`≠ note-detail path: the build is at /note/${ID_B}, the capture was taken at /notes/${ID_A}`), r.out);
  assert.ok(r.out.includes('≠ note-detail testids: data-testid sequence differs — the same test ids in another order, from position 1 (capture note-detail, build note-title)'), r.out);
  assert.ok(r.out.includes('≠ notes-empty presence: captured state was not observed: its test did not run, or stopped before `observe`'), r.out);
  assert.ok(r.out.includes('≠ notes-list testids: data-testid sequence differs — not rendered: note-row (1 of 2); not in the capture: note-archive'), r.out);
  assert.ok(r.out.includes('≠ notes-list aria: ARIA snapshot differs — 4 lines of the capture not rendered, 1 line rendered that the capture does not have'), r.out);
  assert.match(r.out, /capture +1: - heading "Notes" \[level=1\]\n +build +1: - heading "My notes" \[level=1\]/);
  assert.match(r.out, /Playwright: captured with 1\.49\.1, observed with 1\.52\.0\. Two versions can write one page as different snapshot lines/);
  assert.match(r.out, /⚠ 1 wireframe\(s\) have no reference and are compared with nothing \(legacy\)/);
  assert.match(r.out, /3 captured state\(s\): 3 divergent → specs\/logs\/oracle\/uiref-default\.json\n/);
  assert.match(r.out, /The build is wrong: fix the code\. The state was not reached as it was captured/);
  const rep = w.json(REPORT);
  assert.deepEqual([rep.divergentCases, rep.withoutReference], [3, ['legacy']]);
  const aria = rep.divergences.find(d => d.case === 'notes-list' && d.where === 'aria');
  assert.deepEqual([aria.notRendered.map(x => x.line), aria.notCaptured.map(x => x.line)], [[1, 7, 8, 9], [1]]);

  // a name observed twice, and the observations of another target
  observed(w, [seen('notes-list', LIST), seen('notes-list', LIST), seen('notes-empty', EMPTY), seen('note-detail', detail(ID_A))]);
  const twice = compare(w);
  assert.equal(twice.code, 1, twice.out);
  assert.match(twice.out, /≠ notes-list name: observed twice in one run; names are unique/);
  observed(w, [seen('notes-list', LIST, { target: 'b' }), seen('notes-empty', EMPTY, { target: 'b' }), seen('note-detail', detail(ID_A), { target: 'b' })]);
  const other = compare(w);
  assert.equal(other.code, 0, other.out);
  assert.match(other.out, /→ specs\/logs\/oracle\/uiref-b\.json/);
  assert.equal(w.json('specs/logs/oracle/uiref-b.json').label, 'b');

  const refused = (args, pattern) => { const x = w.oracle(args); assert.equal(x.code, 2, x.out); assert.match(x.out, pattern); };
  refused(['diff-ui', '--a', OBS], /diff-ui requires --a <observations\.jsonl> and one of: --reference \[DIR\] \(one build against the captured screen states, default specs\/wireframes\) \| --b <observations B\.jsonl> --b-root DIR \(two builds\)/);
  refused(['diff-ui', '--a', OBS, '--b', OBS, '--reference'], /diff-ui requires --a/);
  refused(['diff-ui', '--a', 'specs/logs/none.jsonl', '--reference'], /specs\/logs\/none\.jsonl: no such observation file\. Run the frozen UI suite with SDD_UI_OBS_FILE=specs\/logs\/none\.jsonl/);
  refused(['diff-ui', '--a', OBS, '--reference', 'specs/none'], /specs\/none: no captured state \(<name>\.aria\.json\)/);
  observed(w, [seen('notes-list', LIST), seen('notes-empty', EMPTY, { target: 'b' })]);
  refused(['diff-ui', '--a', OBS, '--reference'], /holds observations of more than one target \(default, b\): one run observes one build/);
  observed(w, [seen('notes-list', LIST), seen('notes-empty', EMPTY, { run: 'run-2' })]);
  refused(['diff-ui', '--a', OBS, '--reference'], /holds observations of more than one run of the suite \(run-1, run-2\): two runs wrote to it at the same time, or one run did under two names \(SDD_UI_RUN\)\. Run the suite again, alone/);
  w.write(OBS, `${JSON.stringify(seen('notes-list', LIST))}\nnot json\n`);
  refused(['diff-ui', '--a', OBS, '--reference'], /ui-obs\.jsonl, line 2: not a record of ui-observe\.cjs/);
  w.write(OBS, `${JSON.stringify({ name: 'notes-list', testids: [] })}\n`);
  refused(['diff-ui', '--a', OBS, '--reference'], /ui-obs\.jsonl, line 1: no "aria"/);
  observed(w, [seen('notes-list', LIST)]);
  w.write(CONFIG, JSON.stringify({ targets: { default: {} }, uiVariableText: ['\\d*', '('] }));
  refused(['diff-ui', '--a', OBS, '--reference'], /uiVariableText "\\\\d\*": matches the empty string, so it would declare every line variable\n +uiVariableText "\(": Invalid regular expression/);
  fs.rmSync(w.at(CONFIG));
  w.write('specs/wireframes/broken.aria.json', JSON.stringify({ name: 'other', testids: [], aria: '' }));
  refused(['diff-ui', '--a', OBS, '--reference'], /specs\/wireframes: 1 captured state\(s\) cannot be read as a reference; capture each again \(ui-capture\.cjs\):\n +broken\.aria\.json: names the state "other" \(a capture is named as its file\)/);
});

/** A page as ui-observe.cjs reads one: a URL, a body and locators, each with an ARIA snapshot and the elements that carry a test id. */
const STAND_IN_PAGE = `'use strict';
// node observe.cjs <ui-observe.cjs> <name>[@<selector>]...   Observes each name on a stand-in page, then prints one snapshot.
const { observe, snapshot } = require(process.argv[2]);
const ids = ['notes-page', 'note-row'];
const locator = sel => ({
  ariaSnapshot: async () => '- heading "' + sel + '"',
  locator: inner => ({ evaluateAll: async fn => fn(ids.map(id => ({ getAttribute: a => (a === inner.slice(1, -1) ? id : null) }))) }),
});
const page = { url: () => 'http://127.0.0.1:3000/notes/x?tab=all', locator };
(async () => {
  for (const arg of process.argv.slice(3)) { const [name, sel] = arg.split('@'); await observe(page, name, sel ? page.locator(sel) : undefined); }
  console.log(JSON.stringify(await snapshot(page, 'direct')));
})();
`;

test('ui-observe: one file holds one run, a worker started later in the run appends, and a capture is taken by the same code', () => {
  const w = bare();
  w.write('observe.cjs', STAND_IN_PAGE);
  const file = w.at(OBS);
  const run = (names, env) => {
    const base = { ...process.env };
    for (const k of ['SDD_UI_OBS_FILE', 'SDD_UI_RUN', 'SDD_UI_TARGET']) delete base[k];
    const r = spawnSync(process.execPath, [w.at('observe.cjs'), path.join(SCRIPTS, 'ui-observe.cjs'), ...names], { encoding: 'utf8', cwd: w.root, env: { ...base, ...env } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return JSON.parse(r.stdout);
  };
  const names = () => w.lines(OBS).map(o => o.name);

  // no file named: nothing is written, and the snapshot is the record a capture keeps
  const direct = run(['a']);
  assert.deepEqual(direct, { name: 'direct', path: '/notes/x', testids: ['notes-page', 'note-row'], aria: '- heading "body"' });
  assert.equal(w.exists(OBS), false);

  run(['a', 'b@main'], { SDD_UI_OBS_FILE: file, SDD_UI_RUN: 'run-1' });
  const [a, b] = w.lines(OBS);
  assert.deepEqual({ name: a.name, path: a.path, testids: a.testids, aria: a.aria }, { ...direct, name: 'a' }, 'an observation is the snapshot, with the run and the target it belongs to');
  assert.deepEqual([a.run, a.target, b.aria], ['run-1', 'default', '- heading "main"']);
  run(['c'], { SDD_UI_OBS_FILE: file, SDD_UI_RUN: 'run-1' });
  assert.deepEqual(names(), ['a', 'b', 'c'], 'another process of the same run (a worker started after a failure) appends');
  run(['a'], { SDD_UI_OBS_FILE: file, SDD_UI_RUN: 'run-2', SDD_UI_TARGET: 'b' });
  assert.deepEqual(w.lines(OBS).map(o => [o.name, o.run, o.target]), [['a', 'run-2', 'b']], 'the first observation of a new run empties the file');

  // unnamed, a run is the process that started the workers: two children of this process are one run, and not the one before
  run(['x'], { SDD_UI_OBS_FILE: file });
  run(['y'], { SDD_UI_OBS_FILE: file });
  assert.deepEqual(w.lines(OBS).map(o => [o.name, o.run]), [['x', `pid-${process.pid}`], ['y', `pid-${process.pid}`]]);

  // what an observer without runs left is never read as this run
  w.write(OBS, `${JSON.stringify({ name: 'stale', path: '/', testids: [], aria: '' })}\n`);
  run(['a'], { SDD_UI_OBS_FILE: file, SDD_UI_RUN: 'run-3' });
  assert.deepEqual(names(), ['a']);
});

/** The configuration of a project whose reset leaves a line in the file MARK names: which target it ran for. */
const marking = (hook = "require('fs').appendFileSync(process.env.MARK, 'reset ' + process.env.WHO + '\\n')") => JSON.stringify({
  targets: { default: { env: { WHO: 'default' } }, b: { env: { WHO: 'b' } } },
  defaultSetup: ['reset'],
  hooks: { reset: { cmd: process.execPath, args: ['-e', hook] } },
});

test('oracle.cjs reset: the state every case starts from, for a target, as the UI capture and the generated tests ask for it', () => {
  const w = bare();
  pipeline(w);
  const MARK = w.at('mark.txt');
  const none = w.oracle(['reset'], { MARK });
  assert.equal(none.code, 2, none.out);
  assert.match(none.out, /reset: missing specs\/fixtures\/oracle\.config\.json/);

  w.write(CONFIG, marking());
  const r = w.oracle(['reset'], { MARK });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /target "default": reset ran \(the state every oracle case starts from\)/);
  assert.equal(w.oracle(['reset', '--target', 'b'], { MARK }).code, 0);
  assert.equal(w.read('mark.txt'), 'reset default\nreset b\n');
  const unknown = w.oracle(['reset', '--target', 'x'], { MARK });
  assert.equal(unknown.code, 2, unknown.out);
  assert.match(unknown.out, /unknown target "x"/);

  // from a test file: ui-observe.cjs runs the same command, for the target SDD_UI_TARGET names
  const helper = env => spawnSync(process.execPath, ['-e', `const { reset } = require(${JSON.stringify(path.join(SCRIPTS, 'ui-observe.cjs'))}); console.log(reset(undefined, ${JSON.stringify(w.root)}));`], { encoding: 'utf8', env: { ...process.env, MARK, ...env } });
  const viaTest = helper({ SDD_UI_TARGET: 'b' });
  assert.equal(viaTest.status, 0, viaTest.stdout + viaTest.stderr);
  assert.match(viaTest.stdout, /target "b": reset ran/);
  assert.equal(w.read('mark.txt'), 'reset default\nreset b\nreset b\n');

  // a hook that fails stops the capture or the test that asked for it
  w.write(CONFIG, marking("console.error('db is down'); process.exit(3)"));
  const down = w.oracle(['reset'], { MARK });
  assert.equal(down.code, 2, down.out);
  assert.match(down.out, /reset: hook "reset" on target "default" exited 3: db is down/);
  const thrown = helper({ SDD_UI_TARGET: 'default' });
  assert.notEqual(thrown.status, 0);
  assert.match(thrown.stderr, /reset of target "default" failed: reset: hook "reset" on target "default" exited 3: db is down/);

  // a build that keeps its state in the browser has nothing to reset
  w.write(CONFIG, JSON.stringify({ targets: { default: {} } }));
  const nothing = w.oracle(['reset']);
  assert.equal(nothing.code, 0, nothing.out);
  assert.match(nothing.out, /names no "defaultSetup" hook: nothing to reset/);
});

/** A stand-in for the `playwright` module: one page whose content the file SDD_FAKE_PAGE dictates, and a log of what was asked of it. */
const STAND_IN_PLAYWRIGHT = `'use strict';
const fs = require('fs');
const content = () => JSON.parse(fs.readFileSync(process.env.SDD_FAKE_PAGE, 'utf8'));
const log = line => fs.appendFileSync(process.env.SDD_FAKE_LOG, line + '\\n');
exports.chromium = {
  launch: async () => ({
    newPage: async opts => {
      log('page ' + opts.viewport.width + 'x' + opts.viewport.height + ' ' + opts.locale + ' ' + opts.timezoneId);
      let url = 'about:blank';
      const locator = sel => ({
        ariaSnapshot: async () => content().aria,
        evaluateAll: async fn => fn(content().testids.map(id => ({ getAttribute: () => id }))),
        locator: inner => locator(sel + ' ' + inner),
      });
      return {
        goto: async (to, o) => { url = to; log('goto ' + to + ' ' + (o && o.waitUntil)); },
        follow: to => { url = to; log('setup'); },
        url: () => url,
        waitForSelector: async sel => { log('wait ' + sel); },
        evaluate: async fn => (fn.name === 'serialize' ? content().html : undefined),
        locator,
      };
    },
    close: async () => { log('close'); },
  }),
};
`;

test('ui-capture: a captured state is one a test reaches again — the reset first, the entry path, the setup module; its reference is taken as a build is observed', () => {
  const w = bare();
  pipeline(w);
  w.write('node_modules/playwright/package.json', JSON.stringify({ name: 'playwright', version: '1.49.1', main: 'index.js' }));
  w.write('node_modules/playwright/index.js', STAND_IN_PLAYWRIGHT);
  const LOG = w.at('asked.txt');
  const env = { SDD_FAKE_PAGE: w.at('page.json'), SDD_FAKE_LOG: LOG, MARK: LOG, SDD_UI_RUN: 'run-1' };
  w.write('page.json', JSON.stringify({ html: '<!doctype html>\n<h1>Notes</h1>\n', aria: LIST.aria, testids: LIST.testids }));
  w.write(CONFIG, marking());
  // the setup module leaves the page on the note it opened: an id of that day
  w.write('specs/wireframes/notes-list.setup.cjs', `module.exports = async page => { page.follow('http://127.0.0.1:3000/notes/${ID_A}'); };\n`);
  const URL_GIVEN = 'http://127.0.0.1:3000/notes?tab=all';

  const r = w.capture(['--url', URL_GIVEN, '--name', 'notes-list', '--wait', '[data-testid=notes-list]', '--setup', 'specs/wireframes/notes-list.setup.cjs', '--reset'], env);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /target "default": reset ran/);
  assert.match(r.out, /Captured specs\/wireframes\/notes-list\.html \(\d+ KB, 5 data-testids\)/);
  assert.match(r.out, /Reference \(test ids, ARIA snapshot\) → specs\/wireframes\/notes-list\.aria\.json/);
  assert.doesNotMatch(r.out, /⚠|captured without --reset/);
  assert.deepEqual(w.read('asked.txt').trim().split('\n'), ['reset default', 'page 1280x800 en-US UTC', `goto ${URL_GIVEN} networkidle`, 'setup', 'wait [data-testid=notes-list]', 'close'], 'the reset comes before anything is rendered');
  assert.equal(w.read('specs/wireframes/notes-list.html'), '<!doctype html>\n<h1>Notes</h1>\n');
  assert.deepEqual(w.json('specs/wireframes/notes-list.aria.json'), { name: 'notes-list', path: `/notes/${ID_A}`, testids: LIST.testids, aria: LIST.aria, playwright: '1.49.1' });
  const rec = w.json('specs/wireframes/notes-list.capture.json');
  assert.deepEqual(
    [rec.name, rec.entry, rec.path, rec.setup, rec.wait, rec.reset, rec.testids, rec.covers, rec.playwright, rec.viewport],
    ['notes-list', '/notes?tab=all', `/notes/${ID_A}`, 'specs/wireframes/notes-list.setup.cjs', '[data-testid=notes-list]', true, LIST.testids, [], '1.49.1', { width: 1280, height: 800 }],
  );

  // a second capture of the state keeps the coverage someone wrote into its record
  w.write('specs/wireframes/notes-list.capture.json', JSON.stringify({ ...rec, covers: ['inv:V3'] }));
  assert.equal(w.capture(['--url', URL_GIVEN, '--name', 'notes-list', '--setup', 'specs/wireframes/notes-list.setup.cjs', '--reset', 'b', '--aria'], env).code, 0);
  assert.deepEqual(w.json('specs/wireframes/notes-list.capture.json').covers, ['inv:V3']);
  assert.match(w.read('asked.txt'), /reset b\n/, '--reset takes the name of the target');

  // without the reset, and with a setup module the frozen set does not hold: captured, and said
  w.write('page.json', JSON.stringify({ html: '<!doctype html>\n', aria: EMPTY.aria, testids: EMPTY.testids }));
  w.write('capture-setup.cjs', 'module.exports = async () => {};\n');
  const loose = w.capture(['--url', 'http://127.0.0.1:3000/notes', '--name', 'notes-empty', '--setup', './capture-setup.cjs', '--viewport', '390x844'], env);
  assert.equal(loose.code, 0, loose.out);
  assert.match(loose.out, /⚠ capture-setup\.cjs is outside the frozen set: the generated test of this state runs it, and a workspace built from the frozen set alone \(build B\) does not have it\. Keep it in specs\/wireframes\/ \(notes-empty\.setup\.cjs\) and capture again/);
  assert.match(loose.out, /· captured without --reset: the state shows what the storage held just now/);
  assert.deepEqual([w.json('specs/wireframes/notes-empty.capture.json').reset, w.json('specs/wireframes/notes-empty.capture.json').entry], [false, '/notes']);
  const missing = w.capture(['--url', 'http://127.0.0.1:3000/notes', '--name', 'notes-other', '--setup', 'nowhere.cjs'], env);
  assert.equal(missing.code, 2, missing.out);
  assert.match(missing.out, /--setup nowhere\.cjs: no such file/);

  // the generated test reaches each state as its capture did
  const g = w.specgen();
  assert.equal(g.code, 0, g.out);
  assert.match(g.out, /generated-wireframes\.spec\.ts: 2 screen state\(s\), 7 test-id assertions; 1 start from the reset of oracle\.config\.json/);
  assert.match(g.out, /⚠ 1 state\(s\) run a setup module outside the frozen set \(capture-setup\.cjs\)/);
  const spec = w.read('specs/fixtures/ui/generated-wireframes.spec.ts');
  assert.match(spec, /const \{ observe, reset \} = require\("\.\.\/\.\.\/\.sdd\/scripts\/ui-observe\.cjs"\);/);
  const [empty, list] = spec.split(/^test\(/m).slice(1);
  assert.match(list, /^"wireframe: notes-list"[^\n]*\n(?:[^\n]*\n)*? {2}reset\(\);\n {2}await page\.goto\("\/notes\?tab=all", \{ waitUntil: 'networkidle' \}\);\n {2}\{ const m = require\(require\('path'\)\.resolve\(__dirname, ROOT, "specs\/wireframes\/notes-list\.setup\.cjs"\)\); await \(m\.default \|\| m\)\(page\); \}/);
  assert.match(list, /\/\/ covers: inv:V3/);
  assert.match(list, /await observe\(page, "notes-list"\);/);
  assert.doesNotMatch(empty, /reset\(\)/, 'a state captured without the reset is not given one');
  assert.match(empty, /await page\.setViewportSize\(\{ width: 390, height: 844 \}\);\n {2}await page\.goto\("\/notes", \{ waitUntil: 'networkidle' \}\);/);

  // the same page, observed as a test observes it, is the capture: one piece of code takes both
  w.write('look.cjs', `const { chromium } = require('playwright');
const { observe } = require(${JSON.stringify(path.join(SCRIPTS, 'ui-observe.cjs'))});
(async () => {
  const page = await (await chromium.launch()).newPage({ viewport: { width: 390, height: 844 } });
  await page.goto('http://127.0.0.1:3000/notes');
  await observe(page, 'notes-empty');
})();
`);
  const look = run => { const x = spawnSync(process.execPath, [w.at('look.cjs')], { encoding: 'utf8', cwd: w.root, env: { ...process.env, ...env, SDD_UI_OBS_FILE: w.at(OBS), SDD_UI_RUN: run } }); assert.equal(x.status, 0, x.stdout + x.stderr); };
  look('run-1');
  fs.rmSync(w.at('specs/wireframes/notes-list.aria.json'));
  fs.rmSync(w.at('specs/wireframes/notes-list.html'));
  const same = compare(w);
  assert.equal(same.code, 0, same.out);
  assert.match(same.out, /1 captured state\(s\): 0 divergent/);
  assert.deepEqual(w.lines(OBS).map(o => [o.name, o.playwright]), [['notes-empty', '1.49.1']]);
  w.write('page.json', JSON.stringify({ html: '', aria: EMPTY.aria.replace('No notes yet.', 'Nothing here.'), testids: EMPTY.testids }));
  look('run-2');
  assert.equal(w.lines(OBS).length, 1, 'the next run of the suite replaces the observations');
  const changed = compare(w);
  assert.equal(changed.code, 1, changed.out);
  assert.match(changed.out, /1 captured state\(s\): 1 divergent/);
  assert.doesNotMatch(changed.out, /observed twice/);
  assert.match(changed.out, /capture +3: - paragraph: No notes yet\.\n +build +3: - paragraph: Nothing here\./);
  assert.doesNotMatch(changed.out, /Playwright:/, 'one version on both sides');
});

/** A fullstack project made from the example: one frozen UI spec, two captured screen states, and the L2 target the user asked for. */
function uiProject({ references = true } = {}) {
  const w = workspace(tmp('sdd-ui-'));
  fs.cpSync(EXAMPLE, w.at('specs'), { recursive: true });
  pipeline(w);
  const m = w.json('specs/contracts/manifest.json');
  w.write('specs/contracts/manifest.json', JSON.stringify({ ...m, projectType: 'fullstack-app', interfaces: ['http', 'browser'], notApplicable: { storage: 'no object storage in this slice' }, equivalenceTarget: 2 }));
  w.write('specs/DESIGN.md', '# Design\n\n## Approved Wireframes\n- [notes-list](wireframes/notes-list.html)\n- [notes-empty](wireframes/notes-empty.html)\n');
  w.write('specs/fixtures/ui/playwright.config.ts', 'export default { retries: 0 };\n');
  w.write('specs/fixtures/ui/notes.spec.ts', '// covers: screen:notes\n');
  captured(w, 'notes-list', LIST);
  captured(w, 'notes-empty', EMPTY);
  if (!references) for (const n of ['notes-list', 'notes-empty']) fs.rmSync(w.at(`specs/wireframes/${n}.aria.json`));
  return w;
}
const at = (w, last, stepName, timestamp) => w.state({ projectType: 'fullstack-app', lastCompletedStep: last, stepName, ...(timestamp ? { timestamp } : {}) });
const hour = 3600 * 1000;
const rendered = w => observed(w, [seen('notes-list', LIST), seen('notes-empty', EMPTY)]);
// A freeze is of a page: `sdd.cjs preview` writes it first (freeze-preview.test.cjs).
const freeze = w => { const pv = w.sdd('preview'); assert.equal(pv.code, 0, pv.out); const r = w.sdd('freeze', '--reason', 'test', '--approved-by', 'tester'); assert.equal(r.code, 0, r.out); };
/** The line of the gate that reads the comparison, in what `status` lists for the next stage. */
const gate = w => (w.sdd('status').out.match(/^ {2}[✓✗] UI reference: .*$/m) || [''])[0];

test('before the freeze: Stage 03 asks for a reference per wireframe, Stage 04 for the prototype rendered as captured, and `check` says what a capture cannot hold', () => {
  const w = uiProject();
  at(w, 2, '02_prototype');
  assert.match(w.sdd('status').out, /✓ every wireframe has its captured state \(2 × specs\/wireframes\/<name>\.aria\.json: the test ids and the ARIA snapshot a build is compared with\)/);
  w.write('specs/wireframes/legacy.html', '<!doctype html>\n');
  assert.match(w.sdd('status').out, /✗ 1 wireframe\(s\) without a captured state to compare a build with \(legacy: <name>\.aria\.json\) — capture each again with the current ui-capture\.cjs/);

  at(w, 3, '03_hardening');
  assert.match(gate(w), /✗ UI reference: 1 wireframe\(s\) have no captured state to compare a build with \(legacy: no <name>\.aria\.json\) — capture each again/);
  fs.rmSync(w.at('specs/wireframes/legacy.html'));
  assert.ok(gate(w).includes('✗ UI reference: no comparison of the prototype with the 2 captured state(s) (SDD_UI_OBS_FILE=specs/logs/ui-obs.jsonl on the run of the UI suite, then node specs/.sdd/scripts/oracle.cjs diff-ui --a specs/logs/ui-obs.jsonl --reference)'), gate(w));
  rendered(w);
  assert.equal(compare(w).code, 0);
  assert.equal(gate(w), '  ✓ UI reference: 2 captured state(s) rendered as captured, zero divergences');

  // a state captured again, a declaration added: the comparison made before no longer counts
  captured(w, 'notes-empty', { ...EMPTY, aria: EMPTY.aria.replace('No notes yet.', 'Nothing here yet.') });
  assert.match(gate(w), /✗ UI reference: the latest comparison was not made with the captures and the uiVariableText of now; run the UI suite and compare again/);
  assert.equal(compare(w).code, 1);
  assert.ok(gate(w).includes('✗ UI reference: 1 of 2 captured state(s) are not rendered as captured (notes-empty) — the code is fixed, or the capture is: captured again, its data made reachable (--reset, a setup module), a value that varies declared (oracle.config.json#uiVariableText)'), gate(w));
  captured(w, 'notes-empty', EMPTY);
  assert.equal(compare(w).code, 0);
  w.write(CONFIG, JSON.stringify({ ...w.json(CONFIG), uiVariableText: [DATE] }));
  assert.match(gate(w), /✗ UI reference: the latest comparison was not made with the captures and the uiVariableText of now/);
  assert.equal(compare(w).code, 0);
  assert.match(gate(w), /✓ UI reference: 2 captured state\(s\)/);

  // the suite ran again and rendered something else, or the comparison is older than the stage
  observed(w, [seen('notes-list', today(LIST)), seen('notes-empty', EMPTY)]);
  assert.match(gate(w), /✗ UI reference: the observations that were compared \(specs\/logs\/ui-obs\.jsonl\) are missing, or a later run of the suite wrote them again; compare again/);
  assert.equal(compare(w).code, 0, 'the date is declared variable');
  at(w, 3, '03_hardening', new Date(Date.now() + hour).toISOString());
  assert.match(gate(w), /✗ UI reference: the latest comparison \(\S+\) predates this stage \(\S+\); run the UI suite and compare again/);
  at(w, 3, '03_hardening');

  // check: the reference is counted, and a capture that a test cannot reach again is named
  const ok = w.sdd('check');
  assert.equal(ok.code, 0, ok.out);
  assert.ok(ok.out.includes('ui reference: 2 captured state(s) in specs/wireframes/, compared with a build by `oracle.cjs diff-ui --reference`; 1 pattern(s) of rendered text declared variable (uiVariableText ↔ SPEC §9)'), ok.out);
  w.write('specs/wireframes/notes-list.capture.json', JSON.stringify({ name: 'notes-list', path: '/notes', setup: 'capture-setup.cjs', testids: LIST.testids, covers: [] }));
  const gone = w.sdd('check');
  assert.equal(gone.code, 1, gone.out);
  assert.match(gone.out, /specs\/wireframes\/notes-list\.capture\.json: its setup module capture-setup\.cjs does not exist, so the generated test of this state cannot run/);
  w.write('capture-setup.cjs', 'module.exports = async () => {};\n');
  const outside = w.sdd('check');
  assert.equal(outside.code, 0, outside.out);
  assert.match(outside.out, /specs\/wireframes\/notes-list\.capture\.json: its setup module capture-setup\.cjs is outside the frozen set — a workspace built from the frozen set alone \(build B\) does not have it/);
  w.write('specs/wireframes/notes-list.setup.cjs', 'module.exports = async () => {};\n');
  w.write('specs/wireframes/notes-list.capture.json', JSON.stringify({ name: 'notes-list', path: '/notes', setup: 'specs/wireframes/notes-list.setup.cjs', testids: LIST.testids, covers: [] }));
  assert.doesNotMatch(w.sdd('check').out, /setup module/);
  w.write(CONFIG, JSON.stringify({ ...w.json(CONFIG), uiVariableText: ['('] }));
  assert.match(w.sdd('check').out, /oracle\.config\.json uiVariableText "\(": Invalid regular expression/);
  w.write(CONFIG, JSON.stringify({ ...w.json(CONFIG), uiVariableText: [DATE] }));
  w.write('specs/wireframes/notes-empty.aria.json', '{ not json');
  const broken = w.sdd('check');
  assert.equal(broken.code, 1, broken.out);
  assert.match(broken.out, /specs\/wireframes\/notes-empty\.aria\.json: invalid JSON — capture the state again \(ui-capture\.cjs\)/);
  assert.match(gate(w), /✗ UI reference: 1 captured state\(s\) in specs\/wireframes\/ cannot be read \(notes-empty\.aria\.json: invalid JSON\) — capture each again/);

  // nothing captured: a UI project owes its captures; a project type without wireframes was never asked for one
  const none = uiProject();
  fs.rmSync(none.at('specs/wireframes'), { recursive: true });
  at(none, 3, '03_hardening');
  assert.match(gate(none), /✗ UI reference: no captured state in specs\/wireframes\/ \(ui-capture\.cjs writes <name>\.aria\.json next to each wireframe\)/);
  none.write('specs/contracts/manifest.json', JSON.stringify({ ...none.json('specs/contracts/manifest.json'), projectType: 'backend-service' }));
  assert.equal(gate(none), '  ✓ UI reference: no screen state was captured (this project type has no wireframes), so the prototype is compared with none');
});

test('after the freeze: Stages 05 and 07 ask for this build rendered as captured, on the lock and on the observations of the latest run; the L2 gate reads another report', () => {
  const w = uiProject();
  at(w, 3, '03_hardening');
  rendered(w);
  assert.equal(compare(w).code, 0);
  freeze(w);
  const lock = w.json('specs/spec.lock.json');
  assert.ok(Object.keys(lock.files).includes('specs/wireframes/notes-list.aria.json'), 'the captured states are frozen with the wireframes');

  at(w, 4, '04_writing_implementation_phases');
  assert.match(w.sdd('status').out, /Next stage: 05_development_swarm/);
  assert.match(gate(w), /✗ UI reference: the latest comparison was not made against the current, intact lock; run the UI suite and compare again/);
  const done = compare(w);
  assert.equal(done.code, 0, done.out);
  assert.deepEqual([w.json(REPORT).lockHash, w.json(REPORT).lockValid], [lock.hash, true]);
  assert.equal(gate(w), '  ✓ UI reference: 2 captured state(s) rendered as captured, zero divergences');

  // a build that renders a state otherwise is stopped here, before the visual walk; after the freeze the capture changes only through Stage 00
  observed(w, [seen('notes-list', { ...LIST, aria: LIST.aria.replace('"New note"', '"Add note"') }), seen('notes-empty', EMPTY)]);
  const off = compare(w);
  assert.equal(off.code, 1, off.out);
  assert.match(off.out, /The frozen set is locked: the last three are a Spec Change Request \(Stage 00\), not an edit\./);
  assert.ok(gate(w).includes('✗ UI reference: 1 of 2 captured state(s) are not rendered as captured (notes-list) — the code is fixed, or the capture is: Stage 00'), gate(w));
  rendered(w);
  assert.equal(compare(w).code, 0);

  // a comparison that read another folder is not about the frozen captures
  w.write('elsewhere/notes-empty.aria.json', w.read('specs/wireframes/notes-empty.aria.json'));
  assert.equal(w.oracle(['diff-ui', '--a', OBS, '--reference', 'elsewhere']).code, 0);
  assert.match(gate(w), /✗ UI reference: the latest comparison did not read the captured states of specs\/wireframes\/ \(--reference named another folder\); compare again, without a folder/);
  assert.equal(compare(w).code, 0);
  assert.match(gate(w), /✓ UI reference: 2 captured state\(s\)/);

  // the observations of another target are not this build
  fs.rmSync(w.at(REPORT));
  observed(w, [seen('notes-list', LIST, { target: 'b' }), seen('notes-empty', EMPTY, { target: 'b' })]);
  assert.equal(compare(w).code, 0);
  assert.match(gate(w), /✗ UI reference: no comparison of this build with the 2 captured state\(s\)/);
  rendered(w);
  assert.equal(compare(w).code, 0);

  // Stage 07: fresh evidence, and with the L2 target a comparison of two builds besides, which this report is not
  at(w, 6, '06_visual_acceptance_testing', new Date(Date.now() + hour).toISOString());
  assert.match(w.sdd('status').out, /Next stage: 07_verification_before_completion/);
  assert.match(gate(w), /✗ UI reference: the latest comparison \(\S+\) predates this stage/);
  at(w, 6, '06_visual_acceptance_testing', new Date(Date.now() - hour).toISOString());
  const certifying = w.sdd('status').out;
  assert.match(certifying, /✓ UI reference: 2 captured state\(s\) rendered as captured, zero divergences/);
  assert.match(certifying, /✗ no oracle diff-ui report between two independent builds \(Stage 07 §L2\)/);
  // and a comparison of two builds does not stand in for the reference
  fs.rmSync(w.at(REPORT));
  w.write('specs/logs/oracle/uidiff-a-b.json', JSON.stringify({ tool: 'sdd-oracle', mode: 'diff-ui', a: 'a', b: 'b', lockHash: lock.hash, lockValid: true, bRoot: w.at('../eqb'), bLockHash: lock.hash, bLockValid: true, filtered: false, finishedAt: new Date().toISOString(), totalCases: 2, divergentCases: 0, errored: 0, divergences: [] }));
  const two = w.sdd('status').out;
  assert.match(two, /✓ oracle diff-ui a vs b: 2 observation\(s\), zero divergences/);
  assert.match(two, /✗ UI reference: no comparison of this build with the 2 captured state\(s\)/);
});

test('a frozen set an older pipeline captured is told so and not blocked, and a proof build is held to the captures in its own workspace', () => {
  // wireframes without a reference: nothing to compare one build with, said on every stage that would
  const old = uiProject({ references: false });
  at(old, 3, '03_hardening');
  const warned = old.sdd('check');
  assert.equal(warned.code, 0, warned.out);
  assert.match(warned.out, /2 wireframe\(s\) have no captured state to compare a build with \(notes-empty, notes-list: no <name>\.aria\.json\)\. An older ui-capture\.cjs captured them; capture them again in the next iteration that changes the frozen set/);
  freeze(old);
  at(old, 4, '04_writing_implementation_phases');
  assert.equal(gate(old), '  ✓ UI reference: the frozen wireframes hold no captured state (<name>.aria.json), so this build is compared with none; the next iteration that changes the frozen set captures them (ui-capture.cjs)');

  // some states captured, one not: the build is compared where it can be
  const part = uiProject();
  part.write('specs/wireframes/legacy.html', '<!doctype html>\n');
  at(part, 3, '03_hardening');
  freeze(part);
  at(part, 4, '04_writing_implementation_phases');
  rendered(part);
  assert.equal(compare(part).code, 0);
  assert.equal(gate(part), '  ✓ UI reference: 2 captured state(s) rendered as captured, zero divergences; 1 wireframe(s) without one are compared with nothing');

  // build B gets the captures with the frozen set, and its only stage asks for them
  const a = uiProject();
  at(a, 3, '03_hardening');
  freeze(a);
  const dir = path.join(tmp('sdd-proof-'), 'eqb');
  const e = a.sdd('export', dir);
  assert.equal(e.code, 0, e.out);
  const b = workspace(dir);
  assert.deepEqual(b.json('specs/wireframes/notes-list.aria.json'), a.json('specs/wireframes/notes-list.aria.json'));
  assert.match(b.sdd('status').out, /build:  proof build/);
  assert.match(gate(b), /✗ UI reference: no comparison of this build with the 2 captured state\(s\)/);
  rendered(b);
  assert.equal(compare(b).code, 0);
  assert.equal(gate(b), '  ✓ UI reference: 2 captured state(s) rendered as captured, zero divergences');
  assert.equal(a.exists(REPORT), false, 'each workspace holds the comparison of its own build');
});
