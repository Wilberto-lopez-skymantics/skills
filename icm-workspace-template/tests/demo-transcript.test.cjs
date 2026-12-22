#!/usr/bin/env node
/**
 * The demo of a project without screens, kept as a transcript (`oracle.cjs demo`, oracle-standard.md §Demo transcript).
 *   - `demo --keep <version>` sends the requests of specs/changes/demo/ (cases without expectations) twice and keeps
 *     what the user is shown: the requests, what the prototype answered, and the same as a page to read;
 *   - `demo --replay` sends the requests of a kept version again and lists every answer that is no longer what
 *     that version shows. A value is held to what the version shows. Not held to its value is only what was another
 *     value at the two sendings of `--keep`, and what the project declares variable: an id stays an id, a timestamp
 *     follows the clock, the id a later answer repeats is the one the first answer gave, a text is held line by line;
 *   - the next version says what changed since the one before, and what the user saw is never written over;
 *   - `demo --show` prints a kept version again, and `demo --requests` writes its requests, without any answer,
 *     where Stage 04 starts its request design;
 *   - the gates: Stage 02 records which transcript the user accepted; Stages 03 and 04 take the prototype only as
 *     it was last seen answering as the latest version shows, after the last round and the last ruling.
 * Black-box: the real CLIs, over HTTP against instances of the reference build that run in this process, against a
 * prototype whose answers a test decides, and against a command-line prototype written here. What two answers are
 * called when they differ is also tested as the pure functions it is (demo.cjs).
 * Lives outside specs/ so projects created from the template do not copy it.
 *
 *   node --test tests/*.test.cjs
 *
 * What this cannot test is the person: that the user was shown the page of a version before its row was written,
 * and that they read the lines of a replay. The tests cover that the lines exist, that they are the ones that
 * changed, and that no stage ends while a change is unseen. Nor can it wait: that a timestamp is held to the clock
 * to within a quarter of an hour is tested only by a timestamp of 1970.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { prepare } = require('./reference/harness.cjs');
const L = require('../specs/.sdd/scripts/sdd-lib.cjs');
const DM = require('../specs/.sdd/scripts/demo.cjs');

const ORACLE = path.resolve(__dirname, '../specs/.sdd/scripts/oracle.cjs');
const CONFIG = 'specs/fixtures/oracle.config.json';
const STATE = 'specs/.sdd/_config/sdd-state.json';
const RECORD = 'specs/logs/02-prototype.md';
const TRANSITIONS = 'specs/logs/transitions.jsonl';
const REPORT = 'specs/logs/oracle/demo-default.json';
const SINCE = '2026-01-01T00:00:00Z';
const TIME = '\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const REPLAY = '`node specs/.sdd/scripts/oracle.cjs demo --replay`';
/** The reference build with a clock that tells the millisecond. Without it a build under test gives its timestamps to the minute, as the profile has it (ENV-6). */
const FINE = { granularityMs: 0 };
const NEXT = 'the next demo is a new version, with a row of its own in specs/logs/02-prototype.md';
const VARIABLE = 'A value that is another one by nature and was the same at the two observations of the version (a date, a random pick): declare its path in oracle.config.json#variablePaths, and a replay holds it to what it is and to the places that repeat it.';
const TIMELY = ' (each is close to the time it was given at: if it is read from the clock, declare its path in oracle.config.json#variablePaths)';
const CLOCK = 'it followed the clock — counted from the moment its case was sent: then (?:the same second|\\d+ s earlier), now \\d+ day\\(s\\) earlier';

/** What a user is shown of the notes service: a note made and read, a note deleted, a request that is refused. */
const SHOWN = [
  { id: 'DEMO-001', title: 'Create a note, then read it', steps: [
    { http: { method: 'POST', path: '/notes', headers: { 'Idempotency-Key': '{{$uuid:k1}}' }, body: { title: 'Milk' } }, capture: { noteId: 'body.id' } },
    { note: 'the note as it was stored', http: { method: 'GET', path: '/notes/{{noteId}}' } },
  ] },
  { id: 'DEMO-002', title: 'Delete a note', steps: [
    { http: { method: 'POST', path: '/notes', headers: { 'Idempotency-Key': '{{$uuid:k1}}' }, body: { title: 'Bread', body: 'two loaves' } }, capture: { noteId: 'body.id', etag: 'headers.etag' } },
    { http: { method: 'DELETE', path: '/notes/{{noteId}}', headers: { 'If-Match': '{{etag}}' } } },
    { http: { method: 'GET', path: '/notes', query: { limit: 5 } } },
  ] },
  { id: 'DEMO-003', title: 'A note without a title is refused', steps: [
    { http: { method: 'POST', path: '/notes', headers: { 'Idempotency-Key': '{{$uuid:k1}}' }, body: {} } },
  ] },
];
const ANSWERS = SHOWN.reduce((n, c) => n + c.steps.length, 0);

/**
 * What a kept version does not hold to its value, place by place and in a few words:
 *   "1 body.id id fresh"             an id that was another one at each sending, and the id of no earlier place;
 *   "2 body.id id = 1 body.id"       the id an earlier answer gave;
 *   "1 body.created_at time clock"   a timestamp that followed the clock ("steady": it did not move between the
 *                                    two sendings, and is close to the time its case ran);
 *   "3 stdout text free 4; line 2 #1; line 3 #1 clock"
 *                                    a text: its lines that are held to nothing and, in its other lines, the ids and
 *                                    timestamps that are held to what they are (#1: the first of the line).
 */
const held = (t, id) => t.observed[id].varies.map(v => [
  [
    `${v.step} ${v.path}`,
    v.steady ? 'steady' : '',
    v.form || (Array.isArray(v.lines) ? 'text' : typeof DM.getAt(t.observed[id].steps[v.step - 1].obs, v.at)),
    typeof v.clock === 'number' ? 'clock' : '',
    v.same ? `= ${v.same.step} ${v.same.path}` : '',
    v.fresh ? 'fresh' : '',
    Array.isArray(v.lines) && v.lines.length ? `free ${v.lines.map(n => n + 1).join(',')}` : '',
  ].filter(Boolean).join(' '),
  ...(v.tokens || []).map(([line, k, c, how]) => `line ${line + 1} #${k + 1}${typeof c === 'number' ? ' clock' : ''}${how ? ` ${how}` : ''}`),
].join('; '));

/** What a replay lists: the cases that are not as they were ("≠ id title", "! id title") and under each what differs, without the indent. */
const listed = out => out.split('\n').filter(l => /^[≠!] |^ {4}\S/.test(l)).map(l => l.trim());
/** Lines held to what is expected of each: a text as it is, or a pattern where a value is new at every run. */
function linesAre(actual, expected) {
  const all = `\n${actual.join('\n')}`;
  assert.equal(actual.length, expected.length, `${actual.length} line(s) where ${expected.length} are expected:${all}`);
  expected.forEach((e, i) => (e instanceof RegExp ? assert.match(actual[i], e, `line ${i + 1} is not ${e}:${all}`) : assert.equal(actual[i], e, `line ${i + 1} is not "${e}":${all}`)));
}

/** The project of `prepare()`, its files, and the demo commands on it. */
function project(p) {
  const at = rel => path.join(p.root, rel);
  const write = (rel, content) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), typeof content === 'string' ? content : JSON.stringify(content, null, 2)); };
  const read = rel => fs.readFileSync(at(rel), 'utf8');
  const json = rel => JSON.parse(read(rel));
  const exists = rel => fs.existsSync(at(rel));
  const state = (last, since = new Date().toISOString()) => write(STATE, { projectType: 'backend-service', lastCompletedStep: last, stepName: L.STAGES[`0${last}`].name, timestamp: since });
  const record = rows => write(RECORD, `# Prototype record\n\n**Run:** docker compose up -d\n\n## Versions\n\n| Version | Date | Changed | Gaps closed | Decisions |\n|---|---|---|---|---|\n${rows.map(v => `| ${v} | 2026-12-19 | a demo | — | — |\n`).join('')}`);
  const requests = (cases, file = 'demo.json') => write(`${DM.REQUESTS_DIR}/${file}`, { suite: 'demo', cases });
  /** The lines a stage says about the demo, as `transition` prints its gates. */
  const said = out => out.split('\n').map(l => l.trim()).filter(l => /^[✓✗] .*transcript/.test(l)).join('\n');
  return {
    at, write, read, json, exists, state, record, requests, said,
    config: edit => write(CONFIG, edit(json(CONFIG))),
    keep: (version, ...more) => p.oracle('demo', '--keep', version, ...more),
    /** Kept without the wait between the two sendings: for a prototype whose clock tells the millisecond, or where the test is not about what varies. */
    quick: (version, ...more) => p.oracle('demo', '--keep', version, '--gap', '0', ...more),
    replay: (...more) => p.oracle('demo', '--replay', ...more),
    show: (...more) => p.oracle('demo', '--show', ...more),
    kept: version => json(`${DM.KEPT_DIR}/${version}.json`),
    page: version => read(`${DM.KEPT_DIR}/${version}.md`),
    files: () => (exists(DM.KEPT_DIR) ? fs.readdirSync(at(DM.KEPT_DIR)).sort() : []),
    transitions: () => (exists(TRANSITIONS) ? read(TRANSITIONS).split('\n').filter(Boolean).map(l => JSON.parse(l)) : []),
    /** What ending `stage` says about the demo: its gate line, or '' where the stage has none. */
    gate: async (stage, ...more) => said((await p.sdd('transition', '--completed', stage, ...more)).out),
    /** Log a Red Team round, as Stage 03 does when it runs one. */
    round: n => fs.appendFileSync(at('specs/logs/03-swarm.md'), `\n## 🔄 Iteration ${n} (round ${n} of max 3 — ${n === 1 ? 'full' : 'delta'})\n`),
    /**
     * A first slice at Stage 02: nothing frozen, no case, nothing accepted, and of the oracle configuration only
     * what Stage 02 writes (what reaches the prototype and what resets it). `whole`: the cases and the rest of the
     * configuration stay, for a test that goes on to the freeze preview.
     */
    firstSlice({ whole = false } = {}) {
      fs.rmSync(at('specs/spec.lock.json'), { force: true });
      fs.rmSync(at(TRANSITIONS), { force: true });
      if (!whole) {
        fs.rmSync(at('specs/fixtures/cases'), { recursive: true, force: true });
        write(CONFIG, (({ targets, hooks, defaultSetup, readiness }) => ({ targets, hooks, defaultSetup, readiness }))(json(CONFIG)));
      }
      state(1, SINCE);
      record(['v0']);
      requests(SHOWN);
    },
  };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 15));

test('a demo is kept as the user is shown it: the requests, what the prototype answered, and a page to read', async () => {
  const TOKEN = 'tok-5d0c9a41-never-in-a-file';
  process.env.SDD_DEMO_TOKEN = TOKEN;
  const p = await prepare({ default: FINE });
  try {
    const s = project(p);
    s.firstSlice();
    // A credential is a value of the environment: the request names it, and no file holds it.
    const shown = SHOWN.map(c => (c.id === 'DEMO-001' ? { ...c, steps: [{ ...c.steps[0], http: { ...c.steps[0].http, headers: { ...c.steps[0].http.headers, 'X-Demo-Token': '{{$env:SDD_DEMO_TOKEN}}' } } }, c.steps[1]] } : c));
    s.requests(shown);

    const none = await p.oracle('demo');
    assert.equal(none.code, 0, none.out);
    assert.equal(none.out, 'no version of a demo is kept in specs/logs/demo/. For an API or a CLI: write what the user is to be shown in specs/changes/demo/*.json (cases without "expect"), then `oracle.cjs demo --keep v0`.\n');

    const k = await s.keep('v0');
    assert.equal(k.code, 0, k.out);
    assert.deepEqual(s.files(), ['v0.json', 'v0.md']);
    const t = s.kept('v0');
    const page = s.page('v0');
    assert.ok(k.out.startsWith(page), 'what is printed is the page that is kept');
    assert.match(k.out, new RegExp(`\\n\\ndemo v0 kept: 3 case\\(s\\), ${ANSWERS} request\\(s\\) with their answers → specs/logs/demo/v0\\.json \\(the same to read: specs/logs/demo/v0\\.md\\)\\nShow the user this version as it is printed here and add its row to the Versions table of specs/logs/02-prototype\\.md\\. \`oracle\\.cjs demo --replay\` sends these requests again and lists every answer that changed\\.\\n$`));

    // The file: the requests as they are written, one answer per request, the values that were generated.
    assert.deepEqual({ tool: t.tool, mode: t.mode, version: t.version, target: t.target, baseUrl: t.baseUrl, from: t.from, gapMs: t.gapMs, since: t.since }, { tool: 'sdd-oracle', mode: 'demo', version: 'v0', target: 'default', baseUrl: p.urls.default, from: 'specs/changes/demo', gapMs: 1100, since: null });
    assert.match(t.keptAt, new RegExp(`^${TIME}$`));
    assert.deepEqual(t.cases, shown);
    for (const c of shown) {
      const o = t.observed[c.id];
      assert.deepEqual(o.steps.map(x => x.kind), c.steps.map(() => 'http'), c.id);
      assert.deepEqual(o.gen.named.map(([name]) => name), ['k1'], c.id);
    }
    const [made, got] = t.observed['DEMO-001'].steps.map(x => x.obs);
    const key = new Map(t.observed['DEMO-001'].gen.named).get('k1');
    assert.deepEqual([made.status, got.status, got.body.id, t.observed['DEMO-003'].steps[0].obs.status], [201, 200, made.body.id, 422]);

    // What a replay will not hold to its value: only what was another value when the same requests were sent a
    // second time. An id, a timestamp and the id an answer repeats need no word to a reader.
    assert.deepEqual(held(t, 'DEMO-001'), ['1 headers.location text', '1 body.id id fresh', '1 body.created_at time clock', '1 body.updated_at time clock', '2 body.id id = 1 body.id', '2 body.created_at time clock', '2 body.updated_at time clock']);
    assert.deepEqual(held(t, 'DEMO-002'), ['1 headers.location text', '1 body.id id fresh', '1 body.created_at time clock', '1 body.updated_at time clock']);
    assert.deepEqual(held(t, 'DEMO-003'), [], 'a refusal says the same both times');
    assert.deepEqual(DM.variesOf(t), []);

    // The page: every request as it was sent and every answer as it came, the id a request names filled in.
    assert.match(page, new RegExp(`^# Demo v0\\n\\nKept ${TIME} from \`specs/changes/demo\` on target "default" \\(${esc(p.urls.default)}\\): 3 case\\(s\\), ${ANSWERS} request\\(s\\), each with what the prototype answered\\. This is what the user was shown\\. None of it is an expectation: what a build must answer is derived from SPEC\\.md in Stage 04\\.\\n\\n## DEMO-001 Create a note, then read it\\n`));
    assert.ok(page.includes([
      '## DEMO-001 Create a note, then read it', '', '```text',
      '1 → POST /notes', `    Idempotency-Key: ${key}`, '    X-Demo-Token: {{$env:SDD_DEMO_TOKEN}}', '    {"title":"Milk"}',
      '  ← 201', '    content-type: application/json', `    location: /notes/${made.body.id}`, '    etag: "v1"', '    {', `      "id": "${made.body.id}",`, '      "title": "Milk",',
    ].join('\n')), page);
    assert.ok(page.includes(['', '  # the note as it was stored', `2 → GET /notes/${made.body.id}`, '  ← 200', '    content-type: application/json', '    etag: "v1"', '    {', `      "id": "${made.body.id}",`].join('\n')), 'the id a request names is the one the answer above it gave');
    assert.ok(page.includes(['3 → GET /notes?limit=5', '  ← 200', '    content-type: application/json', '    {"data":[],"pagination":{"next_cursor":null,"has_more":false}}', '```'].join('\n')), page);
    assert.match(page, /\n## DEMO-003 A note without a title is refused\n\n```text\n1 → POST \/notes\n {4}Idempotency-Key: [0-9a-f-]{36}\n {4}\{\}\n {2}← 422\n {4}content-type: application\/problem\+json\n/);
    assert.doesNotMatch(page, /## Since|## What varies/);
    for (const [where, text] of [['the page', page], ['the file', JSON.stringify(t)], ['what was printed', k.out]]) assert.equal(text.includes(TOKEN), false, `${where} holds the credential`);

    // Nothing else was written: no case among the fixtures, no report, and one line in the diary.
    assert.deepEqual(fs.readdirSync(s.at('specs/fixtures')), ['oracle.config.json']);
    assert.equal(s.exists(REPORT), false, 'keeping a version is no replay');
    assert.deepEqual(p.diary().filter(a => a.cmd === 'demo').map(a => [a.on, a.cases, a.failing]), [['default', 3, 0]]);

    // The version again, as it was kept: nothing is sent, and its page is left as it is.
    const again = await s.show();
    assert.equal(again.code, 0, again.out);
    assert.equal(again.out, `${page}\ndemo v0, kept ${t.keptAt}: shown as it was kept, nothing sent.\n`);
    assert.equal(s.page('v0'), page);
    assert.equal(p.diary().filter(a => a.cmd === 'demo').length, 1, 'showing a version sends nothing');

    const list = await p.oracle('demo');
    assert.equal(list.code, 0, list.out);
    assert.match(list.out, new RegExp(`^demo: 1 version\\(s\\) kept in specs/logs/demo/\\n {2}v0 {2}kept ${TIME}: 3 case\\(s\\), ${ANSWERS} answer\\(s\\)\\n {2}no replay on record \\(oracle\\.cjs demo --replay\\)\\n$`));
  } finally {
    delete process.env.SDD_DEMO_TOKEN;
    await p.close();
  }
});

test('a replay lists every answer that is no longer what the version shows, and no other', async () => {
  const p = await prepare({ default: { ...FINE, variant: 'delete-200' } });
  try {
    const s = project(p);
    s.firstSlice();
    assert.equal((await s.keep('v0')).code, 0);
    const v0 = s.kept('v0');
    const head = `demo v0, kept ${v0.keptAt}: its ${ANSWERS} request(s) sent again to "default". "then" is what v0 shows, "now" what the prototype answers.`;

    // The same build: every id and every timestamp is new, and nothing is listed.
    let r = await s.replay();
    assert.equal(r.code, 0, r.out);
    assert.equal(r.out, `${head}\n\n= DEMO-001 Create a note, then read it\n= DEMO-002 Delete a note\n= DEMO-003 A note without a title is refused\n\n${ANSWERS} answer(s): ${ANSWERS} as v0 shows, 0 changed, 0 not given → ${REPORT}\n`);
    let rep = s.json(REPORT);
    assert.deepEqual({ mode: rep.mode, target: rep.target, version: rep.version, versionKeptAt: rep.versionKeptAt, versionHash: rep.versionHash, cases: rep.cases, answers: rep.answers, same: rep.same, changed: rep.changed, unanswered: rep.unanswered, errored: rep.errored, varies: rep.varies, variablePaths: rep.variablePaths, changes: rep.changes, errors: rep.errors },
      { mode: 'demo-replay', target: 'default', version: 'v0', versionKeptAt: v0.keptAt, versionHash: L.hashFile(s.at('specs/logs/demo/v0.json')), cases: 3, answers: ANSWERS, same: ANSWERS, changed: 0, unanswered: 0, errored: 0, varies: 0, variablePaths: [], changes: [], errors: [] });
    assert.ok(rep.finishedAt > v0.keptAt && rep.startedAt <= rep.finishedAt);
    assert.deepEqual(rep.history.map(h => [h.version, h.answers, h.changed, h.errored]), [['v0', ANSWERS, 0, 0]]);

    // A fix: deleting a note now answers 204 without a body. The answer that changed is listed value by value.
    await p.swap('default', FINE);
    r = await s.replay();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /\n= DEMO-001 Create a note, then read it\n≠ DEMO-002 Delete a note\n {4}step 2 status: then 200 → now 204\n {4}step 2 headers\.content-type: then "application\/json" → now absent\n {4}step 2 body: then \{"id":"[^\n]*\.\.\. → now \(no body\)\n= DEMO-003 A note without a title is refused\n\n/);
    assert.ok(r.out.endsWith(`\n${ANSWERS} answer(s): ${ANSWERS - 1} as v0 shows, 1 changed, 0 not given → ${REPORT}\nA change nobody meant is a regression: fix the prototype, then replay. A change that is meant is the user's to see: show them these lines, then keep what the prototype answers now as the next version (oracle.cjs demo --keep <version>), with its row in specs/logs/02-prototype.md. ${VARIABLE}\n`), r.out);
    rep = s.json(REPORT);
    assert.deepEqual([rep.same, rep.changed, rep.unanswered, rep.errored], [ANSWERS - 1, 1, 0, 0]);
    assert.deepEqual(rep.changes.map(d => [d.case, d.step, d.path, d.why]), [['DEMO-002', 2, 'status', 'value'], ['DEMO-002', 2, 'headers.content-type', 'value'], ['DEMO-002', 2, 'body', 'value']]);
    assert.deepEqual([rep.changes[0].then, rep.changes[0].now, rep.changes[1].then, rep.changes[1].now, rep.changes[2].now], [200, 204, 'application/json', undefined, null]);
    assert.equal(rep.changes[2].then.title, 'Bread', 'the report holds the whole value the page shortens');
    assert.deepEqual(rep.history.map(h => h.changed), [0, 1]);

    // One value inside an answer: the text of a refusal, and a field no answer had.
    await p.swap('default', { ...FINE, variant: 'wrong-title' });
    r = await s.replay();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /\n≠ DEMO-003 A note without a title is refused\n {4}step 1 body\.title: then "([^"\n]+)" → now "\1\."\n\n/);
    await p.swap('default', { ...FINE, variant: 'extra-field' });
    r = await s.replay();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /\n≠ DEMO-001 Create a note, then read it\n {4}step 1 body\.deleted_at: then absent → now null\n {4}step 2 body\.deleted_at: then absent → now null\n≠ DEMO-002 Delete a note\n {4}step 1 body\.deleted_at: then absent → now null\n {4}step 2 status: then 200 → now 204\n/);
    assert.match(r.out, new RegExp(`\\n${ANSWERS} answer\\(s\\): ${ANSWERS - 4} as v0 shows, 4 changed, 0 not given → `));

    // What the project declares variable is not held to its value, and the replay says so.
    await p.swap('default', { ...FINE, variant: 'wrong-title' });
    s.config(cfg => ({ ...cfg, variablePaths: ['$.title'] }));
    r = await s.replay();
    assert.equal(r.code, 1, r.out);
    assert.ok(r.out.startsWith(`${head} Not held to its value: what oracle.config.json#variablePaths declares variable ($.title).\n\n= DEMO-001 `), r.out);
    assert.match(r.out, /\n= DEMO-003 A note without a title is refused\n/);
    assert.deepEqual(s.json(REPORT).variablePaths, ['$.title']);
    assert.equal(s.json(REPORT).history.length, 5);
    assert.deepEqual(s.files(), ['v0.json', 'v0.md'], 'a replay keeps nothing');
    assert.deepEqual(s.kept('v0'), v0, 'and leaves the version as it was');
  } finally {
    await p.close();
  }
});

test('the next version says what changed since the one before, and what was shown is not written over', async () => {
  const p = await prepare({ default: { variant: 'delete-200' } });
  try {
    const s = project(p);
    s.firstSlice();
    assert.equal((await s.keep('v0')).code, 0);
    const v0 = s.kept('v0');

    let k = await s.keep('v0');
    assert.equal(k.code, 2, k.out);
    assert.equal(k.out, `demo: v0 is kept already (${v0.keptAt}). What the user saw is not written over: ${NEXT} (a later slice that counts its versions from v0 again names them apart: s2-v0). Only where nobody has seen it yet: --replace\n`);
    // Two names that one file system tells apart and another does not are one version.
    for (const more of [[], ['--replace']]) {
      k = await s.keep('V0', ...more);
      assert.equal(k.code, 2, k.out);
      assert.equal(k.out, 'demo: V0 and v0, which is kept, differ only in the case of their letters: where a file system does not tell the two apart they are one file. Name the version otherwise\n');
    }
    // A file with the name of a version that is none is not the tool's to write over, by a flag or otherwise.
    s.write('specs/logs/demo/v1.json', { about: 'the demo' });
    for (const more of [[], ['--replace']]) {
      k = await s.keep('v1', ...more);
      assert.equal(k.code, 2, k.out);
      assert.equal(k.out, 'demo: specs/logs/demo/v1.json exists and is not a transcript this tool wrote, so it is not written over. If it was a version, restore it from version control; if not, move it out of specs/logs/demo/\n');
    }
    fs.rmSync(s.at('specs/logs/demo/v1.json'));
    assert.deepEqual(s.kept('v0'), v0);
    assert.deepEqual(s.files(), ['v0.json', 'v0.md']);

    // v1, after a fix: the same requests with the same generated values, compared answer by answer.
    await p.swap('default', {});
    await tick();
    k = await s.quick('v1');
    assert.equal(k.code, 0, k.out);
    const v1 = s.kept('v1');
    assert.match(k.out, /\n## Since v0\n\n```text\n≠ DEMO-002 step 2 status: then 200 → now 204\n≠ DEMO-002 step 2 headers\.content-type: then "application\/json" → now absent\n≠ DEMO-002 step 2 body: then \{"id":"[^\n]*\.\.\. → now \(no body\)\n```\n\n## DEMO-001 /);
    assert.match(k.out, new RegExp(`\\nsince v0: 1 of ${ANSWERS} answer\\(s\\) changed \\(§ Since v0, above\\)\\.\\n`));
    assert.deepEqual({ version: v1.since.version, compared: v1.since.compared, added: v1.since.added, dropped: v1.since.dropped, resent: v1.since.resent, changes: v1.since.changes.map(d => [d.case, d.step, d.path]) },
      { version: 'v0', compared: ANSWERS, added: [], dropped: [], resent: [], changes: [['DEMO-002', 2, 'status'], ['DEMO-002', 2, 'headers.content-type'], ['DEMO-002', 2, 'body']] });
    for (const c of SHOWN) assert.deepEqual(v1.observed[c.id].gen, v0.observed[c.id].gen, `${c.id}: the values v0 generated are sent again`);
    assert.ok(s.page('v1').includes('2 → DELETE /notes/'), 'the page of v1 is the whole demo again');
    assert.deepEqual([v0.gapMs, v1.gapMs], [1100, 0]);

    // v2: a case is new, one is no longer shown, one sends other requests. Only the same requests are compared.
    const more = [
      { ...SHOWN[0], steps: [SHOWN[0].steps[0], { http: { method: 'GET', path: '/notes/{{noteId}}', headers: { Accept: 'application/json' } } }] },
      SHOWN[1],
      { id: 'DEMO-004', title: 'List the notes', steps: [{ http: { method: 'GET', path: '/notes' } }] },
    ];
    s.requests(more);
    await tick();
    k = await s.quick('v2');
    assert.equal(k.code, 0, k.out);
    assert.match(k.out, /\n## Since v1\n\n```text\n\+ DEMO-004 List the notes: not shown at v1\n− DEMO-003 A note without a title is refused: shown at v1, not shown now\n~ DEMO-001 Create a note, then read it: its requests are not the ones v1 sent, so its answers are not compared\n```\n/);
    assert.match(k.out, /\nsince v1: the 3 answer\(s\) compared are the same; 1 case\(s\) new, 1 case\(s\) no longer shown, 1 case\(s\) sent otherwise, not compared \(§ Since v1, above\)\.\n/);
    const v2 = s.kept('v2');
    assert.deepEqual([v2.since.compared, v2.since.changes, v2.since.added, v2.since.dropped, v2.since.resent], [3, [], [{ id: 'DEMO-004', title: 'List the notes' }], [{ id: 'DEMO-003', title: 'A note without a title is refused' }], [{ id: 'DEMO-001', title: 'Create a note, then read it' }]]);
    assert.notDeepEqual(v2.observed['DEMO-001'].gen, v1.observed['DEMO-001'].gen, 'other requests: values of their own');
    assert.deepEqual(v2.observed['DEMO-002'].gen, v0.observed['DEMO-002'].gen);
    assert.deepEqual(s.kept('v0'), v0, 'v0 is as it was');
    assert.deepEqual(s.kept('v1'), v1, 'v1 is as it was');

    // Only the latest version can be kept again, and only on purpose.
    k = await s.keep('v1', '--replace');
    assert.equal(k.code, 2, k.out);
    assert.equal(k.out, `demo: v1 is not the latest version kept (v2 is). Only the latest one can be kept again, and only where nobody has seen it yet: ${NEXT}\n`);
    await tick();
    k = await s.quick('v2', '--replace');
    assert.equal(k.code, 0, k.out);
    assert.ok(s.kept('v2').keptAt > v2.keptAt);
    assert.equal(s.kept('v2').since.version, 'v1', 'kept again, it is still compared with the version before it');
    assert.deepEqual(s.files(), ['v0.json', 'v0.md', 'v1.json', 'v1.md', 'v2.json', 'v2.md']);

    const list = await p.oracle('demo');
    assert.match(list.out, new RegExp(`^demo: 3 version\\(s\\) kept in specs/logs/demo/\\n {2}v0 {2}kept ${TIME}: 3 case\\(s\\), ${ANSWERS} answer\\(s\\)\\n {2}v1 {2}kept ${TIME}: 3 case\\(s\\), ${ANSWERS} answer\\(s\\); 1 changed since v0\\n {2}v2 {2}kept ${TIME}: 3 case\\(s\\), 6 answer\\(s\\); 0 changed since v1\\n {2}no replay on record \\(oracle\\.cjs demo --replay\\)\\n$`));

    // A replay is of the latest version. A look back at an earlier one has a report of its own, which no gate reads.
    let r = await s.replay();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /\n6 answer\(s\): 6 as v2 shows, 0 changed, 0 not given → specs\/logs\/oracle\/demo-default\.json\n$/);
    const latest = s.read(REPORT);
    r = await s.replay('v0');
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`\\n${ANSWERS} answer\\(s\\): ${ANSWERS - 1} as v0 shows, 1 changed, 0 not given → specs/logs/oracle/demo-default-at-v0\\.json\\nv0 is not the latest version kept \\(v2 is\\): this is a look back, and no gate reads it\\.\\n`));
    assert.equal(s.json('specs/logs/oracle/demo-default-at-v0.json').version, 'v0');
    assert.equal(s.read(REPORT), latest, 'the report of the latest version is left alone');
    assert.match((await p.oracle('demo')).out, new RegExp(`\\n {2}latest replay: v2 at ${TIME}: 0 of 6 answer\\(s\\) changed, 0 case\\(s\\) ended in an error\\n$`));

    // Where Stage 04 starts its request design: the requests of a version, and nothing a prototype answered.
    const out = s.at('specs/changes/oracle/requests/demo.json');
    let q = await p.oracle('demo', '--requests', out);
    assert.equal(q.code, 0, q.out);
    assert.equal(q.out, '3 request-only case(s) of demo v2 → specs/changes/oracle/requests/demo.json: no answer in them, and titles that say only what is sent\n');
    const design = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.deepEqual(Object.keys(design), ['suite', 'description', 'cases']);
    assert.match(design.description, new RegExp(`^The requests of demo v2 \\(kept ${TIME}\\), without what the prototype answered: where the request design of Stage 04 starts`));
    assert.deepEqual(design.cases, more.map(L.stripCase));
    assert.deepEqual(design.cases.map(c => c.title), ['Predict: POST /notes → GET /notes/{{noteId}}', 'Predict: POST /notes → DELETE /notes/{{noteId}} → GET /notes', 'Predict: GET /notes']);
    assert.equal(/"expect"|"draft"|two loaves"\s*,\s*"status"/.test(fs.readFileSync(out, 'utf8')), false, 'no answer in the file');
    q = await p.oracle('demo', '--requests', out);
    assert.equal(q.code, 2, q.out);
    assert.equal(q.out, 'demo: specs/changes/oracle/requests/demo.json exists. The request design goes on in that file; to start it again from the demo, remove the file first\n');
    const earlier = s.at('specs/changes/oracle/requests/demo-v0.json');
    q = await p.oracle('demo', '--requests', earlier, '--of', 'v0');
    assert.equal(q.code, 0, q.out);
    assert.deepEqual(JSON.parse(fs.readFileSync(earlier, 'utf8')).cases, SHOWN.map(L.stripCase));

    // Nothing of a prototype reaches the fixtures, however the path to them is written: not the requests of a demo,
    // and not a recording. Where a file system reads Fixtures as fixtures, that name is the same folder.
    const into = ['specs/fixtures/cases/demo.json', 'specs/changes/../fixtures/cases/demo.json', ...(['win32', 'darwin'].includes(process.platform) ? ['specs/Fixtures/cases/demo.json', 'SPECS/FIXTURES/cases/demo.json'] : [])];
    for (const rel of into) {
      q = await p.oracle('demo', '--requests', path.join(p.root, ...rel.split('/')));
      assert.equal(q.code, 2, `${rel}: ${q.out}`);
      assert.match(q.out, /^demo --requests never writes into specs\/fixtures\/: /, rel);
      q = await p.oracle('record', '--target', 'default', '--cases-dir', s.at('specs/changes/oracle/requests'), '--out', path.join(p.root, ...rel.split('/')));
      assert.equal(q.code, 2, `${rel}: ${q.out}`);
      assert.match(q.out, /^record never writes into specs\/fixtures\/ \(frozen\)/, rel);
    }
    assert.equal(s.exists('specs/fixtures/cases'), false);
  } finally {
    await p.close();
  }
});

test('a demo states no expectation, and the tool says what one needs', async () => {
  const p = await prepare({});
  try {
    const s = project(p);
    s.firstSlice();
    const refused = async (args, re) => {
      const r = await p.oracle('demo', ...args);
      assert.equal(r.code, 2, `${args.join(' ')}: ${r.out}`);
      assert.match(r.out, re, args.join(' '));
      assert.deepEqual(s.files(), [], `${args.join(' ')} kept something`);
    };

    // An expectation is oracle authoring, and Stage 02 does none.
    s.requests(SHOWN.map(c => (c.id === 'DEMO-003' ? { ...c, steps: [{ ...c.steps[0], expect: { status: 422 } }] } : c)));
    await refused(['--keep', 'v0'], /^demo: DEMO-003 states an expectation \("expect"\)\. A demo shows what the prototype does and expects nothing: take it out\. What a build must answer is written in Stage 04, from SPEC\.md, and held against a second reading\n$/);
    s.requests(SHOWN);
    s.requests([{ ...SHOWN[2], title: 'The same id in another file' }], 'more.json');
    await refused(['--keep', 'v0'], /^demo: more than one case in specs\/changes\/demo\/ has the id DEMO-003\n$/);
    fs.rmSync(s.at('specs/changes/demo/more.json'));
    s.requests([{ id: 'DEMO-001', title: 'No step', steps: [] }]);
    await refused(['--keep', 'v0'], /^demo: invalid requests \(the case format: oracle-standard\.md §Case anatomy\):\n {2}\S/);
    fs.rmSync(s.at(DM.REQUESTS_DIR), { recursive: true });
    await refused(['--keep', 'v0'], /^demo: no requests in specs\/changes\/demo\/\. Write there what the user is to be shown, as cases without "expect" \(oracle-standard\.md §Demo transcript\), e\.g\. specs\/changes\/demo\/demo\.json: \{ "suite": "demo", "cases": \[\{ "id": "DEMO-001", /);
    s.requests(SHOWN);

    // The name of a version is the name of its row and of its two files.
    for (const bad of ['v 0', '../v0', '-v0', 'v0.json/x', 'x'.repeat(33)]) await refused(['--keep', bad], /^demo --keep needs the name of the version the user is about to see, as its row of specs\/logs\/02-prototype\.md names it: --keep v0 \(letters, digits, "\.", "_" and "-"\)\n$/);
    await refused(['--keep'], /^demo --keep needs the name of the version /);
    await refused(['--keep', 'v0', '--replay'], /^demo: one of --keep, --replay, --requests and --show at a time \(given: --keep, --replay\)\n$/);
    await refused(['--show', '--requests', 'x.json'], /^demo: one of --keep, --replay, --requests and --show at a time \(given: --requests, --show\)\n$/);
    for (const of of ['--replay', '--show']) await refused([of], /^demo: no version is kept in specs\/logs\/demo\/ \(oracle\.cjs demo --keep <version> keeps one\)\n$/);
    await refused(['--requests', s.at('specs/changes/oracle/requests/demo.json')], /^demo: no version is kept in specs\/logs\/demo\/ /);
    await refused(['--requests'], /^demo --requests needs the file to write, e\.g\. --requests specs\/changes\/oracle\/requests\/demo\.json\n$/);

    // A version is what the prototype answered: it is kept on target "default" and nowhere else.
    await refused(['--keep', 'v0', '--target', 'staging'], /^demo --keep keeps what the prototype answered, and the prototype is target "default" \(given: --target staging\)\. A replay can be sent elsewhere for a look: demo --replay --target <name>\n$/);
    // The time between the two sendings is a number of milliseconds, and no more than ten minutes.
    for (const gap of [[], ['soon'], ['-1'], ['1.5'], ['600001']]) await refused(['--keep', 'v0', '--gap', ...gap], /^demo --keep --gap needs the least time between the two observations of a case, in milliseconds from 0 to 600000 \(default 1100: after it, a value read from the clock at the grain of a second is another one, and is found to vary\)\n$/);

    // What reaches the prototype is the oracle configuration, and Stage 02 writes the part a demo needs.
    const config = s.read(CONFIG);
    fs.rmSync(s.at(CONFIG));
    await refused(['--keep', 'v0'], /^demo: missing specs\/fixtures\/oracle\.config\.json\. A demo that can be sent again needs what reaches the prototype and what brings it back to its starting state, and nothing else yet: "targets": \{ "default": \{ "baseUrl": "…" \} \} \(a cli: "env" that locates the executable\), a "reset" hook named in "defaultSetup", and "readiness"\. Stage 03 adds what its mechanical pass needs, and Stage 04 completes the file\n$/);
    s.write(CONFIG, config);

    assert.equal((await s.quick('v0')).code, 0);
    assert.equal(s.kept('v0').gapMs, 0);
    for (const of of ['--replay', '--show']) {
      const r = await p.oracle('demo', of, 'v7');
      assert.equal(r.code, 2, r.out);
      assert.equal(r.out, 'demo: no version "v7" is kept (kept: v0)\n');
    }
    assert.equal(s.exists(REPORT), false);
  } finally {
    await p.close();
  }
});

test('a demo that cannot be sent twice with the same result is not kept', async () => {
  const p = await prepare({ default: { resetKeepsKeys: true }, sound: {} });
  try {
    const s = project(p);
    s.firstSlice();
    const closing = (n, of, more = '') => new RegExp(`\\n\\ndemo v0 is not kept: ${n} of ${of} case\\(s\\) cannot be sent twice with the same result, so a later replay could not tell a change of the prototype from this\\. An error: the prototype is not running, or a request is not what it takes\\. Two results: the \`reset\` hook leaves state behind${more}, or the prototype decides something at random\\. Fix it, then keep the version again\\.\\n$`);

    // A reset hook that forgets one table: sent again, the key of a create is answered from what the first run left,
    // and the note it names is gone. Another outcome is listed with its body whole, not member by member.
    let k = await s.quick('v0');
    assert.equal(k.code, 1, k.out);
    assert.match(k.out, /^✗ DEMO-001 Create a note, then read it\n {4}step 1 headers\.idempotent-replay: sent once absent → sent again "true"\n {4}step 2 status: sent once 200 → sent again 404\n {4}step 2 headers\.content-type: sent once "application\/json" → sent again "application\/problem\+json"\n {4}step 2 headers\.etag: sent once "\\"v1\\"" → sent again absent\n {4}step 2 body: sent once \{"id":"[^\n]+ → sent again \{"type":"[^\n]+\n✗ DEMO-002 Delete a note\n {4}step 1 headers\.idempotent-replay: sent once absent → sent again "true"\n {4}step 2 status: sent once 204 → sent again 404\n {4}step 2 headers\.content-type: sent once absent → sent again "application\/problem\+json"\n {4}step 2 body: sent once \(no body\) → sent again \{"type":"[^\n]+\n\n/);
    assert.match(k.out, closing(2, 3), 'the request that is refused is answered the same both times');
    assert.deepEqual(s.files(), [], 'nothing is kept of a demo a replay could not be trusted on');
    assert.doesNotMatch(k.out, /# Demo v0/, 'and nothing is printed as the version');

    // No reset at all, on a sound build: the create of the second run is answered from what the first one left.
    s.config(cfg => ({ ...cfg, targets: { default: cfg.targets.sound }, defaultSetup: [] }));
    s.requests([{ id: 'DEMO-001', title: 'Add a note and list the notes', steps: [{ http: { method: 'POST', path: '/notes', headers: { 'Idempotency-Key': '{{$uuid}}' }, body: { title: 'Milk' } } }, { http: { method: 'GET', path: '/notes' } }] }]);
    k = await s.quick('v0');
    assert.equal(k.code, 1, k.out);
    assert.match(k.out, /^✗ DEMO-001 Add a note and list the notes\n {4}step 1 headers\.idempotent-replay: sent once absent → sent again "true"\n\n/);
    assert.match(k.out, closing(1, 1, ' \\(oracle\\.config\\.json names none in "defaultSetup": every case starts from what the one before left\\)'));
    assert.deepEqual(s.files(), []);

    // A request the prototype cannot be sent: the case ends in an error, and the version is not kept either.
    s.config(cfg => ({ ...cfg, defaultSetup: ['reset'] }));
    s.requests([SHOWN[2], { id: 'DEMO-009', title: 'Read a note nobody made', steps: [{ http: { method: 'GET', path: '/notes' }, capture: { first: 'body.data[0].id' } }, { http: { method: 'GET', path: '/notes/{{first}}' } }] }]);
    k = await s.quick('v0');
    assert.equal(k.code, 1, k.out);
    assert.match(k.out, /^! DEMO-009 Read a note nobody made\n {4}error: [^\n]*first[^\n]*\n/);
    assert.match(k.out, closing(1, 2));
    assert.deepEqual(s.files(), []);
  } finally {
    await p.close();
  }
});

test('a clock that steps slowly: a timestamp that did not move between the two sendings is still read as the clock', async () => {
  const p = await prepare({ default: FINE });
  try {
    const s = project(p);
    s.firstSlice();
    // The profile gives a build under test its timestamps to the minute (ENV-6). Here: a step of about a minute
    // that does not end while the version is kept, so that every timestamp is the same at both sendings.
    const minute = (() => { for (let g = 60000; ; g -= 1000) if (g - (Date.now() % g) > 20000) return g; })();
    await p.swap('default', { granularityMs: minute });
    assert.equal((await s.keep('v0')).code, 0);
    const v0 = s.kept('v0');
    assert.deepEqual(held(v0, 'DEMO-001'), ['1 headers.location text', '1 body.id id fresh', '1 body.created_at steady time clock', '1 body.updated_at steady time clock', '2 body.id id = 1 body.id', '2 body.created_at steady time clock', '2 body.updated_at steady time clock']);
    assert.deepEqual(DM.variesOf(v0), [], 'it needs no word to a reader either');
    assert.doesNotMatch(s.page('v0'), /## What varies/);

    // The same clock again, then one that tells the millisecond: each timestamp is still close to the time it is given at.
    let r = await s.replay();
    assert.equal(r.code, 0, r.out);
    await p.swap('default', FINE);
    r = await s.replay();
    assert.equal(r.code, 0, r.out);

    // The other way round, as a project goes: kept to the millisecond at Stage 02, replayed once Stage 03 has
    // started the prototype with the environment of a build under test.
    assert.equal((await s.quick('v1')).code, 0);
    assert.deepEqual(held(s.kept('v1'), 'DEMO-001'), ['1 headers.location text', '1 body.id id fresh', '1 body.created_at time clock', '1 body.updated_at time clock', '2 body.id id = 1 body.id', '2 body.created_at time clock', '2 body.updated_at time clock']);
    await p.swap('default', {});
    r = await s.replay();
    assert.equal(r.code, 0, r.out);

    // A step too long to be taken for the clock (the last one is minutes back): such a timestamp is a value like
    // any other when the version is kept, and a later replay says what it most likely is.
    const long = (() => { for (let g = 600000; ; g += 7000) { const into = Date.now() % g; if (into > 150000 && g - into > 60000) return g; } })();
    await p.swap('default', { granularityMs: long });
    assert.equal((await s.quick('v2')).code, 0);
    assert.deepEqual(held(s.kept('v2'), 'DEMO-001'), ['1 headers.location text', '1 body.id id fresh', '2 body.id id = 1 body.id']);
    await p.swap('default', FINE);
    r = await s.replay();
    assert.equal(r.code, 1, r.out);
    const moved = (step, name) => new RegExp(`^step ${step} body\\.${name}: then "${TIME}" → now "${TIME}"${esc(TIMELY)}$`);
    linesAre(listed(r.out), [
      '≠ DEMO-001 Create a note, then read it', moved(1, 'created_at'), moved(1, 'updated_at'), moved(2, 'created_at'), moved(2, 'updated_at'),
      '≠ DEMO-002 Delete a note', moved(1, 'created_at'), moved(1, 'updated_at'),
    ]);
    assert.ok(r.out.endsWith(` ${VARIABLE}\n`), r.out);
    // Declared, it is held to what it is: a timestamp.
    s.config(cfg => ({ ...cfg, variablePaths: ['$..created_at', '$..updated_at'] }));
    r = await s.replay();
    assert.equal(r.code, 0, r.out);
  } finally {
    await p.close();
  }
});

// ---------- a prototype whose answers a test decides ----------

/** The reset hook of that prototype: one request that empties it. */
const RESET = String.raw`'use strict';
const http = require('http');
const r = http.request(process.argv[2], { method: 'POST', agent: false }, res => { res.resume(); res.on('end', () => process.exit(res.statusCode < 300 ? 0 : 1)); });
r.on('error', e => { console.error(e.message); process.exit(1); });
r.end();
`;

/**
 * A prototype over HTTP that runs in this process, and a project that holds only what a demo needs.
 * `answer(req, state, mode)` → { status, headers, body | text | bytes } (nothing: 404), where `req` is { method,
 * path, query, headers, body }, `state` is what the `reset` hook empties, and `mode` is the test's to change between
 * two runs: `during(flags, work)` runs `work` with them set. `env`: what the environment of the commands adds.
 */
async function scripted(t, cases, answer, { env = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-demo-http-'));
  const at = rel => path.join(root, rel);
  const write = (rel, content) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), typeof content === 'string' ? content : JSON.stringify(content, null, 2)); };
  const read = rel => fs.readFileSync(at(rel), 'utf8');
  const json = rel => JSON.parse(read(rel));
  let state = {};
  const mode = {};
  const handle = (req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://prototype');
      if (url.pathname === '/__reset') { state = {}; res.writeHead(204); res.end(); return; }
      if (url.pathname === '/__health') { res.writeHead(200); res.end('ok'); return; }
      const raw = Buffer.concat(chunks).toString('utf8');
      let body;
      try { body = raw ? JSON.parse(raw) : undefined; } catch { body = raw; }
      const out = answer({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body }, state, mode) || { status: 404, body: { error: 'no such route' } };
      const headers = { ...(out.headers || {}) };
      let payload = '';
      if (out.bytes !== undefined) payload = out.bytes;
      else if (out.text !== undefined) payload = out.text;
      else if (out.body !== undefined) { payload = JSON.stringify(out.body); if (!headers['content-type']) headers['content-type'] = 'application/json'; }
      res.writeHead(out.status || 200, headers);
      res.end(payload);
    });
  };
  let srv = null;
  let url = null;
  let extra = {};
  const configure = () => write(CONFIG, {
    targets: { default: { baseUrl: url, env: { RESET_JS: at('reset.cjs'), RESET_URL: `${url}/__reset` } } },
    hooks: { reset: { cmd: 'node', args: ['${RESET_JS}', '${RESET_URL}'] } },
    defaultSetup: ['reset'],
    readiness: { http: { path: '/__health' } },
    ...extra,
  });
  const listen = async () => {
    srv = http.createServer(handle);
    await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${srv.address().port}`;
    configure();
  };
  const stop = () => new Promise(resolve => {
    if (!srv) { resolve(); return; }
    const closing = srv;
    srv = null;
    closing.close(() => resolve());
    if (closing.closeAllConnections) closing.closeAllConnections();
  });
  write('reset.cjs', RESET);
  write(`${DM.REQUESTS_DIR}/demo.json`, { suite: 'demo', cases });
  await listen();
  t.after(async () => { await stop(); if (!process.env.SDD_TEST_KEEP) fs.rmSync(root, { recursive: true, force: true }); });
  // Never spawnSync: the prototype answers from this process.
  const demo = (...args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ORACLE, 'demo', ...args, '--root', root], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) { stream.setEncoding('utf8'); stream.on('data', c => { out += c; }); }
    child.on('error', reject);
    child.on('close', code => resolve({ code, out }));
  });
  return {
    root, at, write, read, json, mode, demo, stop,
    url: () => url,
    keep: (version, ...more) => demo('--keep', version, ...more),
    quick: (version, ...more) => demo('--keep', version, '--gap', '0', ...more),
    replay: (...more) => demo('--replay', ...more),
    kept: version => json(`${DM.KEPT_DIR}/${version}.json`),
    page: version => read(`${DM.KEPT_DIR}/${version}.md`),
    /** A replay with the prototype doing what `flags` say; afterwards it is as it was. */
    async during(flags, work) {
      Object.assign(mode, flags);
      try { return await (work ? work() : demo('--replay')); } finally { for (const k of Object.keys(flags)) delete mode[k]; }
    },
    /** More of the oracle configuration (a member set to undefined is taken out). */
    config(more) { extra = { ...extra, ...more }; configure(); },
    /** The same prototype on another port. */
    async move() { await stop(); await listen(); },
  };
}

test('a value is held to what the version shows, unless the same requests gave another one when it was kept', async t => {
  const CATEGORY = 'c0ffee00-0000-4000-8000-00000000000a';
  const CALENDAR = '5eed0000-0000-4000-8000-000000000001';
  const view = (b, mode) => ({
    ...b,
    ...(mode.shift ? { startsAt: '2027-03-01T10:00:00Z' } : {}),
    ...(mode.category ? { categoryId: 'c0ffee00-0000-4000-8000-00000000000b' } : {}),
    ...(mode.ref ? { clientRef: crypto.randomUUID() } : {}),
    ...(mode.calendar ? { calendar: '5eed0000-0000-4000-8000-000000000002' } : {}),
    ...(mode.policy ? { policySince: '2020-01-01T00:00:00.000+00:00' } : {}),
    ...(mode.epoch ? { createdAt: '1970-01-01T00:00:00.000Z' } : {}),
    ...(mode.zone ? { createdAt: b.createdAt.replace('Z', '+00:00') } : {}),
  });
  const s = await scripted(t, [{ id: 'DEMO-001', title: 'Book a room, then read the booking', steps: [
    { http: { method: 'POST', path: '/bookings', body: { room: 'A', startsAt: '2027-03-01T09:00:00Z', categoryId: CATEGORY, clientRef: '{{$uuid:ref}}' } }, capture: { id: 'body.id' } },
    { http: { method: 'GET', path: '/bookings/{{id}}' } },
  ] }], (req, state, mode) => {
    state.bookings = state.bookings || new Map();
    if (req.method === 'POST' && req.path === '/bookings') {
      const b = { id: mode.plain ? 'b-17' : crypto.randomUUID(), ...req.body, calendar: CALENDAR, createdAt: new Date().toISOString(), policySince: '2020-01-01T00:00:00.000Z' };
      state.bookings.set(b.id, b);
      return { status: 201, headers: { location: `/bookings/${b.id}` }, body: view(b, mode) };
    }
    const b = req.method === 'GET' && state.bookings.get(req.path.split('/')[2]);
    return b ? { status: 200, body: view(b, mode) } : null;
  });
  const k = await s.quick('v0');
  assert.equal(k.code, 0, k.out);
  const v0 = s.kept('v0');
  const made = v0.observed['DEMO-001'].steps[0].obs.body;
  assert.deepEqual(Object.keys(made), ['id', 'room', 'startsAt', 'categoryId', 'clientRef', 'calendar', 'createdAt', 'policySince']);
  // Of eight values, three are another one whenever the requests are sent: the id, where it is named again, and the
  // time of creation. The key the request generated is sent again as it was, so what answers it is the same.
  assert.deepEqual(held(v0, 'DEMO-001'), ['1 headers.location text', '1 body.id id fresh', '1 body.createdAt time clock', '2 body.id id = 1 body.id', '2 body.createdAt time clock']);
  assert.doesNotMatch(k.out, /⚠|## What varies/);
  let r = await s.replay();
  assert.equal(r.code, 0, r.out);

  const HEAD = '≠ DEMO-001 Book a room, then read the booking';
  const both = line => [HEAD, ...[1, 2].map(step => (line instanceof RegExp ? new RegExp(`^step ${step} ${line.source}$`) : `step ${step} ${line}`))];
  const changed = async (flags, lines) => {
    const now = await s.during(flags);
    assert.equal(now.code, 1, `${Object.keys(flags)}: ${now.out}`);
    linesAre(listed(now.out), lines);
  };
  // What the request sent, given back: a time, an id of the project's own, a key that was generated. Each looks
  // like a value that is new at every run, and none was.
  await changed({ shift: true }, both('body.startsAt: then "2027-03-01T09:00:00Z" → now "2027-03-01T10:00:00Z"'));
  await changed({ category: true }, both(`body.categoryId: then "${CATEGORY}" → now "c0ffee00-0000-4000-8000-00000000000b"`));
  await changed({ ref: true }, both(new RegExp(`body\\.clientRef: then "${made.clientRef}" → now "${UUID}"`)));
  // What the prototype holds from the start: an id and a timestamp of its seed data.
  await changed({ calendar: true }, both(`body.calendar: then "${CALENDAR}" → now "5eed0000-0000-4000-8000-000000000002"`));
  await changed({ policy: true }, both('body.policySince: then "2020-01-01T00:00:00.000Z" → now "2020-01-01T00:00:00.000+00:00"'));
  // What is new at every run is held to what it is: a time of creation follows the clock and is written as it was,
  // and an id stays an id.
  await changed({ epoch: true }, both(new RegExp(`body\\.createdAt: then "${TIME}" → now "1970-01-01T00:00:00\\.000Z" \\(${CLOCK}\\)`)));
  await changed({ zone: true }, both(new RegExp(`body\\.createdAt: then "${TIME}" → now "[^"]+\\+00:00" \\(no longer a timestamp written as it was\\)`)));
  await changed({ plain: true }, both('body.id: then "<id>" → now "b-17" (no longer an id)'));
  assert.match(made.id, new RegExp(`^${UUID}$`));
  r = await s.replay();
  assert.equal(r.code, 0, r.out);
});

test('the id a later answer repeats is the id the first one gave, whatever an id looks like', async t => {
  const make = { uuid: () => crypto.randomUUID(), prefixed: () => `note_${crypto.randomBytes(5).toString('hex')}`, number: () => 1000000 + crypto.randomInt(800000000) };
  const kinds = Object.keys(make);
  const cases = kinds.map((kind, i) => ({ id: `DEMO-00${i + 1}`, title: `Two notes with ids of the kind "${kind}"`, steps: [
    { http: { method: 'POST', path: `/${kind}/notes`, body: { title: 'Milk' } }, capture: { a: 'body.id' } },
    { http: { method: 'POST', path: `/${kind}/notes`, body: { title: 'Milk' } }, capture: { b: 'body.id' } },
    { http: { method: 'GET', path: `/${kind}/notes/{{a}}` } },
    { http: { method: 'GET', path: `/${kind}/notes` } },
  ] }));
  const s = await scripted(t, cases, (req, state, mode) => {
    const [, kind, , id] = req.path.split('/');
    if (!make[kind]) return null;
    const notes = state[kind] = state[kind] || [];
    if (req.method === 'POST') {
      const note = { id: make[kind](), title: req.body.title };
      notes.push(note);
      // `twice`: the second note is made, and the answer names the first.
      return { status: 201, body: mode.twice && notes.length === 2 ? { ...note, id: notes[0].id } : note };
    }
    if (id === undefined) return { status: 200, body: { data: mode.reversed ? [...notes].reverse() : notes } };
    const found = notes.findIndex(n => String(n.id) === id);
    return found < 0 ? null : { status: 200, body: notes[mode.other ? 1 - found : found] };
  });
  const k = await s.quick('v0');
  assert.equal(k.code, 0, k.out);
  const v0 = s.kept('v0');
  // The two notes are alike in everything but their id. A UUID is known to be an id by its form. Any other id is a
  // value that varies, and a reader is told of it; where a later answer repeats it, that is held all the same.
  assert.deepEqual(held(v0, 'DEMO-001'), ['1 body.id id fresh', '2 body.id id fresh', '3 body.id id = 1 body.id', '4 body.data[0].id id = 1 body.id', '4 body.data[1].id id = 2 body.id']);
  assert.deepEqual(held(v0, 'DEMO-002'), ['1 body.id text free 1', '2 body.id text free 1', '3 body.id text = 1 body.id', '4 body.data[0].id text = 1 body.id', '4 body.data[1].id text = 2 body.id']);
  assert.deepEqual(held(v0, 'DEMO-003'), ['1 body.id number', '2 body.id number', '3 body.id number = 1 body.id', '4 body.data[0].id number = 1 body.id', '4 body.data[1].id number = 2 body.id']);
  assert.match(s.page('v0'), /\n## What varies\n\nThe same requests, sent twice when this version was kept, gave another value here\. A replay holds such a value to what it is \(a number stays a number\), and such a line of a text to nothing\.\n\n```text\n≈ DEMO-002 step 1 body\.id: "note_[0-9a-f]{10}" at one observation, "note_[0-9a-f]{10}" at the next\n≈ DEMO-002 step 2 body\.id: "note_[0-9a-f]{10}" at one observation, "note_[0-9a-f]{10}" at the next\n≈ DEMO-003 step 1 body\.id: \d+ at one observation, \d+ at the next\n≈ DEMO-003 step 2 body\.id: \d+ at one observation, \d+ at the next\n```\n/);
  assert.match(k.out, /\n⚠ 4 value\(s\) were not the same at two observations of this version \(§ What varies, above\): a replay holds each to what it is \(a number stays a number\), and a text to the lines that did not differ\. A value that varies by nature is for SPEC §9 to declare \(Stage 03\) and for oracle\.config\.json#variablePaths; anything else that varies is nondeterminism to fix\n/);

  let r = await s.replay();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\n12 answer\(s\): 12 as v0 shows, 0 changed, 0 not given; 4 value\(s\) held loosely \(each was not the same at two observations when v0 was kept\) → specs\/logs\/oracle\/demo-default\.json\n$/);

  const head = n => `≠ ${cases[n].id} ${cases[n].title}`;
  // Where the two are whole numbers, the line says both readings: one thing named twice, or two counts that only ran side by side.
  const COUNTS = ' (both are whole numbers: a change where they name one thing, and none where they count two kinds of things that only ran side by side when the version was kept)';
  const tied = (place, to, kind) => new RegExp(`^step ${esc(place)}: then the same value as step ${esc(to)} → now another \\((?:"[^"]+"|\\d+)\\)${kind === 'number' ? esc(COUNTS) : ''}$`);
  // Reading the first note answers with the second: another note of the same title, and a value that is an id as before.
  r = await s.during({ other: true });
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), kinds.flatMap((kind, n) => [head(n), tied('3 body.id', '1 body.id', kind)]));
  assert.match(r.out, /\. A line "then the same value as <place> → now another" on two whole numbers is a change where the two name one thing \(a note, and the note a read of it answers with\)\. Where they count two kinds of things \(the ids of notes and of comments, one more of each at every run\), they only ran side by side when the version was kept, something has since moved one of them alone, and nothing has changed: say so to the user and keep the next version, which no longer holds the two together \(a text that carries the number is listed with it\)\. A `reset` that puts such counts back keeps them from varying at all\.\n$/);
  // The list in the other order.
  r = await s.during({ reversed: true });
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), kinds.flatMap((kind, n) => [head(n), tied('4 body.data[0].id', '1 body.id', kind), tied('4 body.data[1].id', '2 body.id', kind)]));
  // The answer to the second create names the first note. That two ids are now one is seen where they are UUIDs; for
  // any other id it shows where the list no longer repeats what that answer gave.
  r = await s.during({ twice: true });
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), [
    head(0), 'step 2 body.id: then an id of its own → now the same value as step 1 body.id', tied('4 body.data[1].id', '2 body.id', kinds[0]),
    head(1), tied('4 body.data[1].id', '2 body.id', kinds[1]),
    head(2), tied('4 body.data[1].id', '2 body.id', kinds[2]),
  ]);

  // Declared variable (Stage 04 writes that for the oracle), an id is still the id an earlier answer gave.
  s.config({ variablePaths: ['$..id'] });
  r = await s.during({ other: true });
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), kinds.flatMap((kind, n) => [head(n), tied('3 body.id', '1 body.id', kind)]));
});

test('an integer the prototype writes with a fraction is kept as the text it sent, and the version holds nothing else about it', async t => {
  const TITLE = 'A count';
  const s = await scripted(t, [{ id: 'DEMO-001', title: TITLE, steps: [{ http: { method: 'GET', path: '/count' } }] }], (req, state, mode) => ({ headers: { 'content-type': 'application/json' }, text: mode.plain ? '{"count":2}' : '{"count":2.0}' }));
  const k = await s.quick('v0');
  assert.equal(k.code, 0, k.out);
  // `oracle.cjs run` keeps how an integer was written beside the value it read (SER-15). A demo keeps what was sent.
  const [step] = s.kept('v0').observed['DEMO-001'].steps;
  assert.equal(step.obs.body, '{"count":2.0}');
  assert.ok(!('written' in step.obs) && !s.read(`${DM.KEPT_DIR}/v0.json`).includes('"written"'));
  assert.ok(s.page('v0').includes(['1 → GET /count', '  ← 200', '    content-type: application/json', '    {"count":2.0}'].join('\n')), s.page('v0'));
  let r = await s.replay();
  assert.equal(r.code, 0, r.out);
  // A prototype that now writes the integer as one sends another body: the replay shows both as they were sent.
  r = await s.during({ plain: true });
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), [`≠ DEMO-001 ${TITLE}`, 'step 1 body: then "{\\"count\\":2.0}" → now {"count":2}']);
});

test('an answer is kept as the prototype sent it: a text, JSON that does not read back, bytes, a body shaped like a matcher', async t => {
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0xff, 0xfe];
  const JSON_TYPE = { 'content-type': 'application/json' };
  const bodies = {
    text: m => ({ headers: { 'content-type': 'text/plain' }, text: m.text ? 'pong.' : 'pong' }),
    string: m => ({ headers: JSON_TYPE, text: m.string ? '"pong."' : '"pong"' }),
    null: m => ({ headers: JSON_TYPE, text: m.null ? '{}' : 'null' }),
    numbers: m => ({ headers: JSON_TYPE, text: m.numbers ? '{"price":10.5,"big":12345678901234567890}' : '{"price":10.50,"big":12345678901234567890}' }),
    bytes: m => ({ headers: { 'content-type': 'image/png' }, bytes: Buffer.from(m.bytes ? [...PNG, 1, 2, 3] : PNG) }),
    shape: m => ({ body: { $type: 'uuid', $eq: m.shape ? 'y' : 'x', 'a.b': { c: 1 }, '{{id}}': '{{$uuid}}' } }),
    none: m => (m.none ? { status: 200, body: {} } : { status: 204 }),
  };
  const TITLE = 'What the prototype sends';
  const s = await scripted(t, [{ id: 'DEMO-001', title: TITLE, steps: Object.keys(bodies).map(name => ({ http: { method: 'GET', path: `/b/${name}` } })) }], (req, state, mode) => {
    const body = bodies[req.path.split('/')[2]];
    return body ? body(mode) : null;
  });
  const k = await s.quick('v0');
  assert.equal(k.code, 0, k.out);
  const kept = s.kept('v0').observed['DEMO-001'].steps.map(x => x.obs.body);
  assert.deepEqual(kept.slice(0, 4), ['pong', '"pong"', 'null', '{"price":10.50,"big":12345678901234567890}'], 'read as JSON, "pong" is the text pong, null is no body, and 10.50 is 10.5');
  assert.match(kept[4], /^\(not text: 14 byte\(s\), sha256 [0-9a-f]{64}\)$/);
  assert.deepEqual(kept[5], { $type: 'uuid', $eq: 'x', 'a.b': { c: 1 }, '{{id}}': '{{$uuid}}' });
  assert.deepEqual(held(s.kept('v0'), 'DEMO-001'), []);
  const page = s.page('v0');
  for (const shown of [
    ['1 → GET /b/text', '  ← 200', '    content-type: text/plain', '    pong'],
    ['2 → GET /b/string', '  ← 200', '    content-type: application/json', '    "pong"'],
    ['3 → GET /b/null', '  ← 200', '    content-type: application/json', '    null'],
    ['4 → GET /b/numbers', '  ← 200', '    content-type: application/json', '    {"price":10.50,"big":12345678901234567890}'],
    ['5 → GET /b/bytes', '  ← 200', '    content-type: image/png', `    ${kept[4]}`],
    ['6 → GET /b/shape', '  ← 200', '    content-type: application/json', '    {"$type":"uuid","$eq":"x","a.b":{"c":1},"{{id}}":"{{$uuid}}"}'],
    ['7 → GET /b/none', '  ← 204', '    (no body)'],
  ]) assert.ok(page.includes(shown.join('\n')), `${shown[0]}\n${page}`);

  let r = await s.replay();
  assert.equal(r.code, 0, r.out);
  r = await s.during({ text: true, string: true, null: true, numbers: true });
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), [
    `≠ DEMO-001 ${TITLE}`,
    'step 1 body: then "pong" → now "pong."',
    'step 2 body: then "\\"pong\\"" → now "\\"pong.\\""',
    'step 3 body: then "null" → now {}',
    'step 4 body: then "{\\"price\\":10.50,\\"big\\":12345678901234567890}" → now "{\\"price\\":10.5,\\"big\\":12345678901234567890}"',
  ]);
  // Nothing an answer holds is read as a pattern or as a template: a member named $eq is a member.
  r = await s.during({ bytes: true, shape: true, none: true });
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), [
    `≠ DEMO-001 ${TITLE}`,
    /^step 5 body: then "\(not text: 14 byte\(s\), sha256 [0-9a-f]{64}\)" → now "\(not text: 17 byte\(s\), sha256 [0-9a-f]{64}\)"$/,
    'step 6 body.$eq: then "x" → now "y"',
    'step 7 status: then 204 → now 200',
    'step 7 headers.content-type: then absent → now "application/json"',
    'step 7 body: then (no body) → now {}',
  ]);
});

test('inside a text an id and a timestamp are held to what they are, the address to being the address, and every other piece to its value', async t => {
  const SEED = '5eed0000-0000-4000-8000-000000000001';
  let served = 0;
  const token = () => `tok.${Buffer.from(JSON.stringify({ sub: 'ana', iat: Math.floor(Date.now() / 1000) })).toString('base64url')}.c2ln`;
  const cases = [
    { id: 'DEMO-001', title: 'Make a note and read its summary', steps: [
      { http: { method: 'POST', path: '/notes', body: { title: 'Milk' } }, capture: { id: 'body.id' } },
      { http: { method: 'GET', path: '/notes/{{id}}/summary' } },
    ] },
    { id: 'DEMO-002', title: 'Log in', steps: [{ http: { method: 'POST', path: '/login', body: { user: 'ana' } } }] },
  ];
  const s = await scripted(t, cases, (req, state, mode) => {
    const base = `http://${req.headers.host}`;
    state.notes = state.notes || new Map();
    if (req.method === 'POST' && req.path === '/notes') {
      const note = { id: crypto.randomUUID(), title: req.body.title, at: Date.now() };
      state.notes.set(note.id, note);
      return { status: 201, headers: { location: `${base}/notes/${mode.location ? crypto.randomUUID() : note.id}` }, body: { id: note.id, self: `${base}/notes/${note.id}`, docs: `${base}/docs`, made_at_s: mode.epoch ? 0 : Math.floor(note.at / 1000) } };
    }
    // A token that carries the second it was issued in: the same whenever two requests fall into one second.
    if (req.method === 'POST' && req.path === '/login') return { status: 200, body: { token: token(), expires_at: Math.floor(Date.now() / 1000) + 3600 } };
    const note = req.method === 'GET' && state.notes.get(req.path.split('/')[2]);
    if (!note) return null;
    return { status: 200, headers: { 'content-type': 'text/plain' }, text: [
      `note ${note.id} "${note.title}"`,
      `made ${mode.epoch ? '1970-01-01T00:00:00.000Z' : new Date(note.at).toISOString()} by ${mode.seed ? '5eed0000-0000-4000-8000-000000000002' : SEED}`,
      `policy since 2020-01-01T00:00:00${mode.zone ? '+' : '-'}05:00`,
      `request ${++served} of this prototype`,
    ].join('\n') };
  });
  // Kept as a project keeps it: with the wait between the two sendings, after which a second has passed.
  const k = await s.keep('v0');
  assert.equal(k.code, 0, k.out);
  const v0 = s.kept('v0');
  assert.equal(v0.gapMs, 1100);
  // The Location names the address the requests went to and the id the body gives, and the link of the body is the
  // Location. In the summary, the id is that id, the time of creation follows the clock, and the id and the date of
  // the seed data are as they are.
  assert.deepEqual(held(v0, 'DEMO-001'), ['1 headers.location text', '1 body.id id fresh', '1 body.self text = 1 headers.location', '1 body.made_at_s number clock', '2 body text free 4; line 2 #1 clock']);
  assert.deepEqual(held(v0, 'DEMO-002'), ['1 body.token text free 1', '1 body.expires_at number clock']);
  assert.match(s.page('v0'), /\n## What varies\n\n[^\n]+\n\n```text\n≈ DEMO-001 step 2 body line 4: "request 1 of this prototype" at one observation, "request 2 of this prototype" at the next\n≈ DEMO-002 step 1 body\.token: "tok\.[^"]+" at one observation, "tok\.[^"]+" at the next\n```\n/);
  assert.match(k.out, /\n⚠ 2 value\(s\) were not the same at two observations of this version /);

  let r = await s.replay();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\n3 answer\(s\): 3 as v0 shows, 0 changed, 0 not given; 2 value\(s\) held loosely \(each was not the same at two observations when v0 was kept\) → /);

  const HEAD = `≠ ${cases[0].id} ${cases[0].title}`;
  const changed = async (flags, lines) => {
    const now = await s.during(flags);
    assert.equal(now.code, 1, `${Object.keys(flags)}: ${now.out}`);
    linesAre(listed(now.out), [HEAD, ...lines]);
  };
  // A Location that names a note nobody made: it no longer names the id the body gives, and the link of the body,
  // which does, is no longer the Location.
  await changed({ location: true }, [
    new RegExp(`^step 1 headers\\.location: then "<base>/notes/<step 1 body\\.id>" → now "<base>/notes/${UUID}"$`),
    new RegExp(`^step 1 body\\.self: then the same value as step 1 headers\\.location → now another \\("http://127\\.0\\.0\\.1:\\d+/notes/${UUID}"\\)$`),
  ]);
  // In a text that is new at every run, what was the same both times is held to its value: the zone of a date, an id of the seed data.
  await changed({ zone: true }, ['step 2 body line 3: then "policy since 2020-01-01T00:00:00-05:00" → now "policy since 2020-01-01T00:00:00+05:00"']);
  await changed({ seed: true }, [`step 2 body line 2: then "made <time> by ${SEED}" → now "made <time> by 5eed0000-0000-4000-8000-000000000002"`]);
  // A time of creation that no longer follows the clock, as a number and inside a text.
  await changed({ epoch: true }, [
    new RegExp(`^step 1 body\\.made_at_s: then \\d+ → now 0 \\(${CLOCK}\\)$`),
    new RegExp(`^step 2 body line 2: then "made ${TIME} by ${SEED}" → now "made 1970-01-01T00:00:00\\.000Z by ${SEED}"$`),
  ]);

  // The same prototype on another port: every link has another address, and nothing is listed.
  const before = s.url();
  await s.move();
  assert.notEqual(s.url(), before);
  r = await s.replay();
  assert.equal(r.code, 0, r.out);
  const k1 = await s.keep('v1');
  assert.equal(k1.code, 0, k1.out);
  assert.match(k1.out, /\nsince v0: the 3 answer\(s\) compared are the same \(§ Since v0, above\)\.\n/);
  assert.equal(s.kept('v1').baseUrl, s.url());
});

test('an id that counts up is held where a header or a text carries it, and a number that only looks like it stays what it was', async t => {
  const TITLE = 'Make a note, print its label';
  // The ids count up and no reset brings them back: 7 and 8 when the version is kept, another one at every replay.
  const s = await scripted(t, [{ id: 'DEMO-001', title: TITLE, steps: [
    { http: { method: 'POST', path: '/notes', body: { title: 'Milk' } }, capture: { id: 'body.id' } },
    { http: { method: 'GET', path: '/notes/{{id}}/label' } },
  ] }], (req, state, mode) => {
    if (req.method === 'POST' && req.path === '/notes') {
      state.id = mode.next++;
      const named = mode.elsewhere ? 'elsewhere' : mode.stale ? 7 : state.id;
      return { status: 201, headers: { location: `/v1/notes/${named}` }, body: { id: state.id, title: req.body.title, self: `/v1/notes/${state.id}`, short: String(state.id) } };
    }
    if (state.id === undefined) return null;
    const of = mode.other ? state.id + 50 : state.id;
    return { status: 200, headers: { 'content-type': 'text/plain' }, text: [`Note ${of} of page ${mode.page || 1}`, `${mode.count || 1} note(s), 1.5 kB`, `#${state.id}`].join('\n') };
  });
  const from = n => { s.mode.next = n; };
  const HEAD = `≠ DEMO-001 ${TITLE}`;
  const carriedBy = (v, path) => v.observed['DEMO-001'].varies.find(x => x.path === path).numbers;

  from(7);
  let k = await s.quick('v0');
  assert.equal(k.code, 0, k.out);
  const v0 = s.kept('v0');
  // The Location, the link and the label carry the id: none of their lines is one that is new at every run.
  assert.deepEqual(held(v0, 'DEMO-001'), ['1 headers.location text', '1 body.id number', '1 body.self text = 1 headers.location', '1 body.short text', '2 body text']);
  assert.deepEqual(carriedBy(v0, 'headers.location'), [[0, 10, 1, '1 body.id']]);
  assert.deepEqual(carriedBy(v0, 'body.short'), [[0, 0, 1, '1 body.id']]);
  assert.deepEqual(carriedBy(v0, 'body'), [[0, 5, 1, '1 body.id'], [2, 1, 1, '1 body.id']]);
  // Only the number itself is said to vary: a count is what it is.
  assert.match(k.out, /\n⚠ 1 value\(s\) were not the same at two observations/);
  assert.match(s.page('v0'), /\n≈ DEMO-001 step 1 body\.id: 7 at one observation, 8 at the next\n/);

  // The ids go on counting, or begin again at 1 after a restart: then the id is a number the texts hold anyway
  // (/v1/, page 1, 1 note(s), 1.5 kB), and nothing is listed.
  for (const next of [9, 1, 2, 15]) {
    from(next);
    const r = await s.replay();
    assert.equal(r.code, 0, `ids from ${next}: ${r.out}`);
  }

  const changed = async (next, flags, lines) => {
    from(next);
    const r = await s.during(flags);
    assert.equal(r.code, 1, `${Object.keys(flags)}: ${r.out}`);
    linesAre(listed(r.out), [HEAD, ...lines]);
  };
  // A Location that names nothing, and one that names the note of the version (7) where the note is now another.
  await changed(9, { elsewhere: true }, ['step 1 headers.location: then "/v1/notes/<step 1 body.id>" → now "/v1/notes/elsewhere"', 'step 1 body.self: then the same value as step 1 headers.location → now another ("/v1/notes/9")']);
  await changed(9, { stale: true }, ['step 1 headers.location: then "/v1/notes/<step 1 body.id>" → now "/v1/notes/7"', 'step 1 body.self: then the same value as step 1 headers.location → now another ("/v1/notes/9")']);
  // A label that names another note, another page, another count: also where the id of the run is the number it changed to.
  await changed(9, { other: true }, ['step 2 body line 1: then "Note <step 1 body.id> of page 1" → now "Note 59 of page 1"']);
  await changed(2, { page: 2 }, ['step 2 body line 1: then "Note <step 1 body.id> of page 1" → now "Note 2 of page 2"']);
  await changed(2, { count: 2 }, ['step 2 body line 2: then "1 note(s), 1.5 kB" → now "2 note(s), 1.5 kB"']);

  // Kept while the id is 1: which 1 of "/v1/notes/1" and of "Note 1 of page 1" is the id is told by the second
  // sending, where the id is 2. The count of the second line is no id, and stays 1.
  from(1);
  k = await s.quick('v1');
  assert.equal(k.code, 0, k.out);
  assert.match(k.out, /\nsince v0: the 2 answer\(s\) compared are the same \(§ Since v0, above\)\.\n/);
  const v1 = s.kept('v1');
  assert.deepEqual(carriedBy(v1, 'headers.location'), [[0, 10, 1, '1 body.id']]);
  assert.deepEqual(carriedBy(v1, 'body'), [[0, 5, 1, '1 body.id'], [2, 1, 1, '1 body.id']]);
  for (const next of [5, 1]) {
    from(next);
    const r = await s.replay();
    assert.equal(r.code, 0, `ids from ${next}: ${r.out}`);
  }
  await changed(5, { page: 2 }, ['step 2 body line 1: then "Note <step 1 body.id> of page 1" → now "Note 5 of page 2"']);
  await changed(5, { count: 5 }, ['step 2 body line 2: then "1 note(s), 1.5 kB" → now "5 note(s), 1.5 kB"']);
  await changed(5, { elsewhere: true }, ['step 1 headers.location: then "/v1/notes/<step 1 body.id>" → now "/v1/notes/elsewhere"', 'step 1 body.self: then the same value as step 1 headers.location → now another ("/v1/notes/5")']);
});

test('a number in a text is the one a place gave only where the two sendings show it, and an address is no piece of a longer one', async t => {
  const TITLE = 'Two notes and a label';
  // Each run of the requests takes what the test says of it: the ids of its two notes, and a count of the runs.
  const s = await scripted(t, [{ id: 'DEMO-001', title: TITLE, steps: [
    { http: { method: 'POST', path: '/notes', body: { title: 'Milk' } }, capture: { first: 'body.id' } },
    { http: { method: 'POST', path: '/notes', body: { title: 'Eggs' } }, capture: { second: 'body.id' } },
    { http: { method: 'GET', path: '/notes/{{second}}/label' } },
  ] }], (req, state, mode) => {
    if (req.method === 'POST' && req.path === '/notes') {
      if (!state.run) state.run = { ...mode.runs.shift(), made: 0 };
      const { a, b, seen } = state.run;
      const first = ++state.run.made === 1;
      const id = first ? a : b;
      return { status: 201, headers: { location: `/notes/${mode.astray && !first ? a : id}` }, body: first ? { id, seen } : { id } };
    }
    if (!state.run || req.method !== 'GET') return null;
    const { a, b } = state.run;
    const [x, y] = mode.swapped ? [a, b] : [b, a];
    return { status: 200, headers: { 'content-type': 'text/plain' }, text: [`Note ${x} follows ${y}`, `see /notes/${a} and /notes/${b}`, `${mode.count || 2} note(s)`].join('\n') };
  });
  const runs = (...list) => { s.mode.runs = list.map(([a, b, seen]) => ({ a, b, seen })); };
  const HEAD = `≠ DEMO-001 ${TITLE}`;
  const carriedBy = (v, step, path) => v.observed['DEMO-001'].varies.find(x => x.step === step && x.path === path).numbers;

  // Kept with the notes 1 and 2, then 3 and 4. The count of the first answer is 2 at the first sending, as the id
  // of the second note is: which of the two the 2 of "/notes/2" and of "Note 2" is, the second sending tells.
  runs([1, 2, 2], [3, 4, 7]);
  const k = await s.quick('v0');
  assert.equal(k.code, 0, k.out);
  const v0 = s.kept('v0');
  assert.deepEqual(held(v0, 'DEMO-001'), ['1 headers.location text', '1 body.id number', '1 body.seen number', '2 headers.location text', '2 body.id number', '3 body text']);
  assert.deepEqual(carriedBy(v0, 1, 'headers.location'), [[0, 7, 1, '1 body.id']]);
  assert.deepEqual(carriedBy(v0, 2, 'headers.location'), [[0, 7, 1, '2 body.id']]);
  // The first line of the label carries both ids. The second is held by the two addresses, and the third by its count.
  assert.deepEqual(carriedBy(v0, 3, 'body'), [[0, 5, 1, '2 body.id'], [0, 15, 1, '1 body.id']]);
  assert.match(k.out, /\n⚠ 3 value\(s\) were not the same at two observations/);

  const same = async (a, b, seen) => {
    runs([a, b, seen]);
    const r = await s.replay();
    assert.equal(r.code, 0, `notes ${a} and ${b}: ${r.out}`);
  };
  await same(5, 6, 12);
  // "/notes/1" was the address of the first note when the version was kept: "/notes/10" is the address of note 10,
  // and not that address and a 0.
  await same(9, 10, 17);
  // And where note 1 is made first, "/notes/13" is not its address and a 3.
  await same(1, 13, 22);
  await same(1, 2, 2);

  const changed = async (run, flags, lines) => {
    runs(run);
    const r = await s.during(flags);
    assert.equal(r.code, 1, `${Object.keys(flags)}: ${r.out}`);
    linesAre(listed(r.out), [HEAD, ...lines]);
  };
  await changed([9, 10, 17], { swapped: true }, ['step 3 body line 1: then "Note <step 2 body.id> follows <step 1 body.id>" → now "Note 9 follows 10"']);
  await changed([1, 13, 22], { swapped: true }, ['step 3 body line 1: then "Note <step 2 body.id> follows <step 1 body.id>" → now "Note 1 follows 13"']);
  // The second note answers with the address of the first: its own address is then no value any place gave.
  await changed([9, 10, 17], { astray: true }, [
    'step 2 headers.location: then "/notes/<step 2 body.id>" → now "<step 1 headers.location>"',
    'step 3 body line 2: then "see <step 1 headers.location> and <step 2 headers.location>" → now "see <step 1 headers.location> and /notes/10"',
  ]);
  // A count is held to what it was, also where the id of a note of this run is the number it changed to.
  await changed([2, 3, 9], { count: 3 }, ['step 3 body line 3: then "2 note(s)" → now "3 note(s)"']);
});

test('two counts that ran side by side when a version was kept are one value to it, and the next version tells them apart', async t => {
  const TITLES = { n: 'A note and its first comment', t: 'The same where an id is a text of digits' };
  const steps = kind => [
    { http: { method: 'POST', path: `/${kind}/notes`, body: { title: 'Milk' } }, capture: { note: 'body.id' } },
    { http: { method: 'POST', path: `/${kind}/notes/{{note}}/comments`, body: { text: 'Buy two' } } },
  ];
  // Each run of a case takes the two ids the test gives it: the storage is new, and its reset does not put the counts back.
  const s = await scripted(t, [{ id: 'DEMO-001', title: TITLES.n, steps: steps('n') }, { id: 'DEMO-002', title: TITLES.t, steps: steps('t') }], (req, state, mode) => {
    const [, kind, , id, comments] = req.path.split('/');
    if (req.method !== 'POST' || !mode.runs[kind]) return null;
    const as = v => (kind === 't' ? String(v) : v);
    if (id === undefined) {
      state.run = mode.runs[kind].shift();
      return { status: 201, body: { id: as(state.run.note), title: req.body.title } };
    }
    if (!state.run || comments !== 'comments') return null;
    // `astray`: the comment names another note. `lost`: its address is the address of another comment.
    const { note, comment } = state.run;
    return { status: 201, headers: { location: `/comments/${mode.lost ? comment + 1 : comment}` }, body: { id: as(comment), note: as(mode.astray ? note + 1 : note), text: req.body.text } };
  });
  const runs = (...list) => { s.mode.runs = Object.fromEntries(['n', 't'].map(kind => [kind, list.map(([note, comment]) => ({ note, comment }))])); };
  const head = kind => `≠ DEMO-00${kind === 'n' ? 1 : 2} ${TITLES[kind]}`;
  const COUNTS = ' (both are whole numbers: a change where they name one thing, and none where they count two kinds of things that only ran side by side when the version was kept)';
  const ADVICE = /\. A line "then the same value as <place> → now another" on two whole numbers is a change where the two name one thing /;

  // Note 1 with comment 1, then note 2 with comment 2: the id of the comment is the id of the note, both times.
  runs([1, 1], [2, 2]);
  let k = await s.quick('v0');
  assert.equal(k.code, 0, k.out);
  assert.deepEqual(held(s.kept('v0'), 'DEMO-001'), ['1 body.id number', '2 headers.location text', '2 body.id number = 1 body.id', '2 body.note number = 1 body.id']);
  // An id that is a text of fewer than four characters is not known inside another text: the address is held to
  // nothing, and the two places that repeat the id are held by that alone.
  assert.deepEqual(held(s.kept('v0'), 'DEMO-002'), ['1 body.id text free 1', '2 headers.location text free 1', '2 body.id text = 1 body.id free 1', '2 body.note text = 1 body.id free 1']);
  runs([3, 3]);
  let r = await s.replay();
  assert.equal(r.code, 0, r.out);

  // Two more notes were made elsewhere, and no comment. Nothing about the prototype changed, and the replay cannot
  // know: it lists the comment as no longer having the id of its note, and its line says both readings of that.
  runs([6, 4]);
  r = await s.replay();
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), [
    head('n'),
    'step 2 headers.location: then "/comments/<step 1 body.id>" → now "/comments/4"',
    `step 2 body.id: then the same value as step 1 body.id → now another (4)${COUNTS}`,
    head('t'),
    `step 2 body.id: then the same value as step 1 body.id → now another ("4")${COUNTS}`,
  ]);
  assert.match(r.out, ADVICE);

  // The next version sees two values: the comment has an id of its own, and still names its note.
  runs([7, 5], [8, 6]);
  k = await s.quick('v1');
  assert.equal(k.code, 0, k.out);
  const v1 = s.kept('v1');
  assert.deepEqual(held(v1, 'DEMO-001'), ['1 body.id number', '2 headers.location text', '2 body.id number', '2 body.note number = 1 body.id']);
  assert.deepEqual(v1.observed['DEMO-001'].varies.find(x => x.path === 'headers.location').numbers, [[0, 10, 1, '2 body.id']]);
  assert.deepEqual(held(v1, 'DEMO-002'), ['1 body.id text free 1', '2 headers.location text free 1', '2 body.id text free 1', '2 body.note text = 1 body.id free 1']);
  runs([12, 7]);
  r = await s.replay();
  assert.equal(r.code, 0, r.out);
  // A comment that names another note is still a change. So is an address that is not the comment's, where the version
  // holds the address: with the id as a number.
  runs([13, 8]);
  r = await s.during({ astray: true });
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), [
    head('n'), `step 2 body.note: then the same value as step 1 body.id → now another (14)${COUNTS}`,
    head('t'), `step 2 body.note: then the same value as step 1 body.id → now another ("14")${COUNTS}`,
  ]);
  runs([14, 9]);
  r = await s.during({ lost: true });
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), [head('n'), 'step 2 headers.location: then "/comments/<step 2 body.id>" → now "/comments/10"']);
  assert.doesNotMatch(r.out, /on two whole numbers/);
});

test('a text with a timestamp in it is tied to no other place: two such texts are the same only while they fall into one tick', async t => {
  const TITLE = 'A report as a text and as a message';
  const report = (at, total) => ['Report', `generated ${new Date(at).toISOString()}`, `total: ${total}`].join('\n');
  // The two requests of a run fall into one tick of the clock, unless the test has the second one come a tick later.
  const s = await scripted(t, [{ id: 'DEMO-001', title: TITLE, steps: [
    { http: { method: 'GET', path: '/report' } },
    { http: { method: 'GET', path: '/report.json' } },
  ] }], (req, state, mode) => {
    if (req.method !== 'GET') return null;
    if (req.path === '/report') {
      state.at = Date.now();
      return { status: 200, headers: { 'content-type': 'text/plain' }, text: report(state.at, 2) };
    }
    if (req.path !== '/report.json' || state.at === undefined) return null;
    return { status: 200, body: { message: report(state.at + (mode.later ? 1 : 0), mode.total || 2) } };
  });
  const k = await s.quick('v0');
  assert.equal(k.code, 0, k.out);
  // At both sendings the message was the text of the first answer, to the letter: that is the clock's doing, and the
  // version does not hold the one to the other. Each is held line by line, its timestamp to the clock.
  assert.deepEqual(held(s.kept('v0'), 'DEMO-001'), ['1 body text; line 2 #1 clock', '2 body.message text; line 2 #1 clock']);
  let r = await s.replay();
  assert.equal(r.code, 0, r.out);
  r = await s.during({ later: true });
  assert.equal(r.code, 0, r.out);
  r = await s.during({ total: 3 });
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), [`≠ DEMO-001 ${TITLE}`, 'step 2 body.message line 3: then "total: 2" → now "total: 3"']);
  assert.doesNotMatch(r.out, /on two whole numbers/);
});

test('a timestamp of a slow clock is taken as it was kept or as the clock gives it, and one that is neither is listed', async t => {
  // A clock that steps about every minute, and does not step while the version is kept.
  const step = (() => { for (let g = 60000; ; g -= 1000) if (g - (Date.now() % g) > 20000) return g; })();
  const TITLE = 'Make a note and print it';
  const s = await scripted(t, [{ id: 'DEMO-001', title: TITLE, steps: [
    { http: { method: 'POST', path: '/notes', body: { title: 'Milk' } }, capture: { id: 'body.id' } },
    { http: { method: 'GET', path: '/notes/{{id}}/print' } },
  ] }], (req, state, mode) => {
    const now = () => (mode.epoch ? 0 : mode.fine ? Date.now() : Math.floor(Date.now() / step) * step);
    state.notes = state.notes || new Map();
    if (req.method === 'POST') {
      const note = { id: crypto.randomUUID(), at: now() };
      state.notes.set(note.id, note);
      return { status: 201, headers: { 'retry-after': new Date(note.at).toUTCString() }, body: { id: note.id, created_at: new Date(note.at).toISOString(), created_s: Math.floor(note.at / 1000), opened: mode.opened ? '2021-05-05T05:05:06.000Z' : '2021-05-05T05:05:05.000Z' } };
    }
    const note = state.notes.get(req.path.split('/')[2]);
    return note ? { status: 200, headers: { 'content-type': 'text/plain' }, text: `note ${note.id}\ncreated ${new Date(note.at).toISOString()}\nopened 2021-05-05T05:05:05.000Z\n` } : null;
  });
  const k = await s.quick('v0');
  assert.equal(k.code, 0, k.out);
  // A timestamp, a date as a header writes it, a number of seconds, and a timestamp in a line of a text: each was
  // the same at both sendings and close to the time its case ran. A date of 2021 is a value like any other.
  assert.deepEqual(held(s.kept('v0'), 'DEMO-001'), ['1 body.id id fresh', '1 headers.retry-after steady string clock', '1 body.created_at steady time clock', '1 body.created_s steady number clock', '2 body text; line 2 #1 clock steady']);
  assert.doesNotMatch(k.out, /⚠|## What varies/);

  let r = await s.replay();
  assert.equal(r.code, 0, r.out);
  r = await s.during({ fine: true });
  assert.equal(r.code, 0, r.out);
  r = await s.during({ epoch: true });
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), [
    `≠ DEMO-001 ${TITLE}`,
    new RegExp(`^step 1 headers\\.retry-after: then "[^"]+ GMT" → now "Thu, 01 Jan 1970 00:00:00 GMT" \\(${CLOCK}\\)$`),
    new RegExp(`^step 1 body\\.created_at: then "${TIME}" → now "1970-01-01T00:00:00\\.000Z" \\(${CLOCK}\\)$`),
    new RegExp(`^step 1 body\\.created_s: then \\d+ → now 0 \\(${CLOCK}\\)$`),
    new RegExp(`^step 2 body line 2: then "created ${TIME}" → now "created 1970-01-01T00:00:00\\.000Z"$`),
  ]);
  r = await s.during({ opened: true });
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), [`≠ DEMO-001 ${TITLE}`, 'step 1 body.opened: then "2021-05-05T05:05:05.000Z" → now "2021-05-05T05:05:06.000Z"']);
});

test('requests sent together are answered as a set: the same answers in another order are the same', async t => {
  const TITLE = 'Two notes at the same time, then the list';
  const s = await scripted(t, [{ id: 'DEMO-001', title: TITLE, steps: [
    { parallel: [{ method: 'POST', path: '/notes', body: { title: 'Milk' } }, { method: 'POST', path: '/notes', body: { title: 'Bread' } }] },
    { http: { method: 'GET', path: '/notes' } },
  ] }], (req, state, mode) => {
    const notes = state.notes = state.notes || [];
    if (req.method === 'GET') return { status: 200, body: { data: [...notes].sort((a, b) => a.title.localeCompare(b.title)) } };
    // `crossed`: each of the two is answered with what the other asked for, as when they arrive the other way round.
    const asked = req.body.title;
    const title = mode.crossed ? (asked === 'Milk' ? 'Bread' : 'Milk') : mode.upper && asked === 'Milk' ? 'MILK' : asked;
    const note = { id: `note_${crypto.randomBytes(5).toString('hex')}`, title };
    notes.push(note);
    return { status: 201, body: note };
  });
  const k = await s.quick('v0');
  assert.equal(k.code, 0, k.out);
  assert.deepEqual(held(s.kept('v0'), 'DEMO-001'), ['1 responses[0].body.id text free 1', '1 responses[1].body.id text free 1', '2 body.data[0].id text = 1 responses[1].body.id', '2 body.data[1].id text = 1 responses[0].body.id']);
  assert.ok(s.page('v0').includes(['1 → 2 requests at the same time', '    1) POST /notes', '       {"title":"Milk"}', '    2) POST /notes', '       {"title":"Bread"}', '  ← their answers, in the order of the requests', '    1) 201', '       content-type: application/json'].join('\n')), s.page('v0'));
  let r = await s.replay();
  assert.equal(r.code, 0, r.out);
  r = await s.during({ crossed: true });
  assert.equal(r.code, 0, r.out);
  // An answer that is in neither: told apart in the order of the requests.
  r = await s.during({ upper: true });
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), [`≠ DEMO-001 ${TITLE}`, 'step 1 responses[0].body.title: then "Milk" → now "MILK"', 'step 2 body.data[1].title: then "Milk" → now "MILK"']);
});

test('a look into what is stored is kept and replayed like an answer, and the requests are read from the folder named', async t => {
  const TITLE = 'What is stored';
  // The adapter of a `query` step (oracle.config.json#adapters.sql): it prints the rows as one JSON array.
  const ROWS = '\'use strict\';\nconst http = require(\'http\');\nhttp.get(process.argv[2] + \'/__rows\', res => { let t = \'\'; res.setEncoding(\'utf8\'); res.on(\'data\', c => { t += c; }); res.on(\'end\', () => process.stdout.write(t)); });\n';
  // The folder of the demo holds a file no demo takes: where another folder is named, it is not read.
  const s = await scripted(t, [{ id: 'DEMO-009', title: 'Not the walk', steps: [{ http: { method: 'GET', path: '/notes' }, expect: { status: 200 } }] }], (req, state, mode) => {
    if (req.method === 'POST' && req.path === '/notes') { state.note = { id: crypto.randomUUID(), title: req.body.title }; return { status: 201, body: state.note }; }
    if (req.path !== '/__rows') return null;
    const row = state.note;
    return { status: 200, body: mode.title ? [{ ...row, title: 'MILK' }] : mode.other ? [{ ...row, id: crypto.randomUUID() }] : mode.two ? [row, row] : [row] };
  });
  const walk = s.at('walk');
  let k = await s.quick('v0');
  assert.equal(k.code, 2, k.out);
  assert.match(k.out, /^demo: DEMO-009 states an expectation /);
  k = await s.quick('v0', '--cases-dir', walk);
  assert.equal(k.code, 2, k.out);
  assert.match(k.out, /^demo: no requests in walk\/\. Write there what the user is to be shown, as cases without "expect" /);
  s.write('walk/demo.json', { suite: 'demo', cases: [{ id: 'DEMO-001', title: TITLE, steps: [
    { http: { method: 'POST', path: '/notes', body: { title: 'Milk' } }, capture: { id: 'body.id' } },
    { query: { sql: 'select id, title from notes where id = \'{{id}}\'' } },
  ] }] });

  // A look into the storage needs the adapter that reaches it: without one the case ends in an error, and nothing is kept.
  k = await s.quick('v0', '--cases-dir', walk);
  assert.equal(k.code, 1, k.out);
  assert.match(k.out, /^! DEMO-001 What is stored\n {4}error: query step without adapters\.sql\n\ndemo v0 is not kept: 1 of 1 case\(s\) cannot be sent twice with the same result, /);
  assert.equal(fs.existsSync(s.at('specs/logs/demo/v0.json')), false);

  s.write('rows.cjs', ROWS);
  s.config({ adapters: { sql: { cmd: process.execPath, args: [s.at('rows.cjs'), s.url(), '{{sql}}'] } } });
  k = await s.quick('v0', '--cases-dir', walk);
  assert.equal(k.code, 0, k.out);
  const v0 = s.kept('v0');
  assert.equal(v0.from, 'walk');
  assert.deepEqual(Object.keys(v0.observed), ['DEMO-001']);
  assert.match(s.page('v0'), new RegExp(`\\nKept ${TIME} from \`walk\` on target "default" \\(http://127\\.0\\.0\\.1:\\d+\\): 1 case\\(s\\), 2 request\\(s\\), `));
  assert.match(s.page('v0'), new RegExp(`\\n2 → query: select id, title from notes where id = '${UUID}'\\n {2}← 1 row\\(s\\)\\n`));
  // The row repeats the id the create gave: held to that, like the id a later answer repeats.
  assert.deepEqual(held(v0, 'DEMO-001'), ['1 body.id id fresh', '2 rows[0].id id = 1 body.id']);
  let r = await s.replay();
  assert.equal(r.code, 0, r.out);

  const changed = async (flags, line) => {
    r = await s.during(flags);
    assert.equal(r.code, 1, `${Object.keys(flags)}: ${r.out}`);
    linesAre(listed(r.out), [`≠ DEMO-001 ${TITLE}`, line]);
  };
  await changed({ title: true }, 'step 2 rows[0].title: then "Milk" → now "MILK"');
  await changed({ other: true }, new RegExp(`^step 2 rows\\[0\\]\\.id: then the same value as step 1 body\\.id → now another \\("${UUID}"\\)$`));
  await changed({ two: true }, 'step 2 rows: then 1 item(s) → now 2 item(s)');
  r = await s.replay();
  assert.equal(r.code, 0, r.out);
});

test('a credential the requests read from the environment is in no file and in no line, wherever a request or an answer carries it', async t => {
  const SECRET = 'hk_live_5d0c9a41e7';
  const NAMED = '{{$env:SDD_DEMO_HOOK}}';
  const s = await scripted(t, [{ id: 'DEMO-001', title: 'Call the hook', steps: [
    { http: { method: 'POST', path: `/hooks/${NAMED}/fire`, query: { key: NAMED }, headers: { Authorization: `Bearer ${NAMED}` }, body: { n: 1 } }, capture: { session: 'body.session' } },
    { http: { method: 'GET', path: '/session', headers: { 'X-Session': '{{session}}' } } },
  ] }], req => (req.path === '/session'
    ? { status: 200, body: { session: req.headers['x-session'] } }
    : { status: 200, body: { fired: true, path: req.path, key: req.query.key, session: `s:${req.headers.authorization}` } }), { env: { SDD_DEMO_HOOK: SECRET } });
  const k = await s.quick('v0');
  assert.equal(k.code, 0, k.out);
  const page = s.page('v0');
  for (const [where, text] of [['what was printed', k.out], ['the file', s.read('specs/logs/demo/v0.json')], ['the page', page]]) assert.equal(text.includes(SECRET), false, `${where} holds the credential`);
  // It reached the prototype, which gave it back three times: each is written as the name the environment has for it.
  const [fired, session] = s.kept('v0').observed['DEMO-001'].steps;
  assert.deepEqual(fired.obs.body, { fired: true, path: `/hooks/${NAMED}/fire`, key: NAMED, session: `s:Bearer ${NAMED}` });
  assert.deepEqual(fired.after, { session: `s:Bearer ${NAMED}` });
  assert.deepEqual(session.obs.body, { session: `s:Bearer ${NAMED}` }, 'the request after it was sent the session the answer gave');
  assert.ok(page.includes(`    X-Session: s:Bearer ${NAMED}\n`), page);

  let r = await s.replay();
  assert.equal(r.code, 0, r.out);
  assert.equal(r.out.includes(SECRET), false);
  // Nothing listens, and no hook runs before the request: the error names the request, and the credential in its path by its name.
  await s.stop();
  s.config({ readiness: undefined, defaultSetup: [] });
  r = await s.replay();
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /\n! DEMO-001 Call the hook\n {4}error: POST \/hooks\/\{\{\$env:SDD_DEMO_HOOK\}\}\/fire: ECONNREFUSED\n\n2 answer\(s\): 0 as v0 shows, 0 changed, 2 not given \(1 case\(s\) ended in an error\) → /);
  assert.deepEqual(s.json(REPORT).errors, [{ case: 'DEMO-001', error: `POST /hooks/${NAMED}/fire: ECONNREFUSED` }]);
  for (const [where, text] of [['what was printed', r.out], ['the report', s.read(REPORT)]]) assert.equal(text.includes(SECRET), false, `${where} holds the credential`);
});

// ---------- a command-line prototype ----------

/** A notes tool that prints for a person: a new id, a timestamp and a timing in its output. `NOTES_MODE` changes what it does. */
const CLI = String.raw`'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const file = path.join(process.env.NOTES_HOME, 'state.json');
const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { notes: [] };
const [cmd, ...rest] = process.argv.slice(2);
const json = rest.includes('--json');
const args = rest.filter(a => a !== '--json');
const mode = (process.env.NOTES_MODE || '').split(',');
const on = m => mode.includes(m);
const ms = () => (on('steady') ? 3 : Date.now() % 100000000);
const took = () => 'took ' + ms() + ' ms';
if (cmd === 'reset') { fs.rmSync(file, { force: true }); process.exit(0); }
if (cmd === 'add') {
  const n = { id: crypto.randomUUID(), title: on('upper') ? args[0].toUpperCase() : args[0], created_at: new Date().toISOString() };
  state.notes.push(n);
  fs.writeFileSync(file, JSON.stringify(state));
  if (json) console.log(JSON.stringify(on('field') ? { ...n, pinned: false } : n));
  else console.log(['Created note ' + n.id, '  title:   ' + n.title, '  created: ' + n.created_at, took()].join('\n'));
  process.exit(0);
}
if (cmd === 'list') {
  console.log([state.notes.length + ' note(s)' + (on('phrase') ? ' in the store' : ''), ...state.notes.map(n => '- ' + n.title + ' (' + n.id + ', ' + n.created_at + ')'), ...(on('line') ? ['(end of list)'] : []), took()].join('\n'));
  process.exit(0);
}
if (cmd === 'stats') {
  console.log(JSON.stringify({ count: state.notes.length, at_ms: on('text') ? String(ms()) : ms(), token: process.env.NOTES_TOKEN ? 'given' : 'none' }, null, on('pretty') ? 2 : 0));
  process.exit(0);
}
if (cmd === 'settings') {
  const v = { limit: 5, mode: 'plain', ratio: 1.5 };
  console.log(on('float') ? '{"limit":5.0,"mode":"plain","ratio":1.5}' : JSON.stringify(v, null, on('pretty') ? 2 : 0));
  process.exit(0);
}
if (cmd === 'rows') {
  const n = Number(args[0]);
  console.log(Array.from({ length: n }, (x, i) => 'row ' + i + ' ' + crypto.randomUUID() + ' ' + new Date().toISOString() + ' ' + (on('row') && i === n - 2 ? 'late' : 'ok')).join('\n'));
  process.exit(0);
}
if (cmd === 'show') {
  const n = state.notes.find(x => x.id === args[0]);
  if (!n) { console.error('error: no note ' + args[0] + ' (pid ' + process.pid + ', ' + ms() + ')'); process.exit(on('exit') ? 4 : 3); }
  console.log(n.title + ' {{draft}} since ' + n.created_at);
  process.exit(0);
}
console.error('usage: notes add|list|stats|settings|rows|show');
process.exit(2);
`;

const CLI_SHOWN = [{ id: 'DEMO-001', title: 'Add two notes and look at them', steps: [
  { run: { cmd: 'node', args: ['${NOTES_CLI}', 'add', 'Milk'] } },
  { run: { cmd: 'node', args: ['${NOTES_CLI}', 'add', 'Bread', '--json'] }, capture: { id: 'stdoutJson.id' } },
  { run: { cmd: 'node', args: ['${NOTES_CLI}', 'list'] } },
  { run: { cmd: 'node', args: ['${NOTES_CLI}', 'show', '{{id}}'] } },
  { note: 'a note that does not exist', run: { cmd: 'node', args: ['${NOTES_CLI}', 'show', 'nope'] } },
  { run: { cmd: 'node', args: ['${NOTES_CLI}', 'stats'], env: { NOTES_TOKEN: '{{$env:SDD_DEMO_CLI_TOKEN}}' } } },
] }];

/**
 * A project whose prototype is that tool: the files a demo needs and nothing else. `mode(...)` changes what the tool
 * does from the next run on, and writes what `env` holds into the environment of the target.
 */
function cliProject(t, cases = CLI_SHOWN) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-demo-cli-'));
  t.after(() => { if (!process.env.SDD_TEST_KEEP) fs.rmSync(root, { recursive: true, force: true }); });
  const at = rel => path.join(root, rel);
  const write = (rel, content) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), typeof content === 'string' ? content : JSON.stringify(content, null, 2)); };
  write('notes.cjs', CLI);
  const env = {};
  const mode = (...modes) => write(CONFIG, {
    targets: { default: { env: { NOTES_CLI: at('notes.cjs'), NOTES_HOME: root, NOTES_MODE: modes.join(','), ...env } } },
    hooks: { reset: { cmd: 'node', args: ['${NOTES_CLI}', 'reset'] } },
    defaultSetup: ['reset'],
  });
  mode();
  write(`${DM.REQUESTS_DIR}/cli.json`, { suite: 'demo', cases });
  const demo = (...args) => {
    const r = spawnSync(process.execPath, [ORACLE, 'demo', ...args, '--root', root], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, SDD_DEMO_CLI_TOKEN: 'tok-77aa-cli-never-in-a-file' } });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  return { root, at, write, env, mode, demo, json: rel => JSON.parse(fs.readFileSync(at(rel), 'utf8')), read: rel => fs.readFileSync(at(rel), 'utf8') };
}

test('what a command prints is compared line by line: an id, a timestamp and a value that varies are told from a change', t => {
  const s = cliProject(t);
  const k = s.demo('--keep', 'v0');
  assert.equal(k.code, 0, k.out);
  const v0 = s.json('specs/logs/demo/v0.json');
  const page = s.read('specs/logs/demo/v0.md');
  const steps = v0.observed['DEMO-001'].steps.map(x => x.obs);
  assert.deepEqual(steps.map(o => o.exitCode), [0, 0, 0, 0, 3, 0]);

  // What was not the same at two observations of the version. In a line that is otherwise the same: its id, held to
  // being an id, and its timestamp, held to the clock. Where a line names the id the JSON output gave, that id.
  // A line that differs in anything else (a timing) is held to nothing, and so is the number, beyond being one.
  assert.deepEqual(held(v0, 'DEMO-001'), [
    '1 stdout text free 4; line 1 #1; line 3 #1 clock',
    '2 stdoutJson.id id fresh',
    '2 stdoutJson.created_at time clock',
    '3 stdout text free 4; line 2 #1; line 2 #2 clock; line 3 #1 clock',
    '4 stdout text; line 1 #1 clock',
    '6 stdoutJson.at_ms number',
  ]);
  assert.match(page, /\n## What varies\n\nThe same requests, sent twice when this version was kept, gave another value here\. A replay holds such a value to what it is \(a number stays a number\), and such a line of a text to nothing\.\n\n```text\n≈ DEMO-001 step 1 stdout line 4: "took \d+ ms" at one observation, "took \d+ ms" at the next\n≈ DEMO-001 step 3 stdout line 4: "took \d+ ms" at one observation, "took \d+ ms" at the next\n≈ DEMO-001 step 6 stdoutJson\.at_ms: \d+ at one observation, \d+ at the next\n```\n/);
  assert.match(k.out, /\n⚠ 3 value\(s\) were not the same at two observations of this version \(§ What varies, above\): a replay holds each to what it is \(a number stays a number\), and a text to the lines that did not differ\. A value that varies by nature is for SPEC §9 to declare \(Stage 03\) and for oracle\.config\.json#variablePaths; anything else that varies is nondeterminism to fix\n/);

  // The page: the command as it is written (a path of this machine and a credential stay names), the output as it was printed.
  const id = steps[1].stdoutJson.id;
  assert.ok(page.includes(['```text', '1 → $ node ${NOTES_CLI} add Milk', '  ← exit 0', `    Created note ${steps[0].stdout.split('\n')[0].slice(13)}`, '      title:   Milk'].join('\n')), page);
  assert.ok(page.includes(['', '4 → $ node ${NOTES_CLI} show ' + id, '  ← exit 0', `    Bread {{draft}} since ${steps[1].stdoutJson.created_at}`, '', '  # a note that does not exist', '5 → $ node ${NOTES_CLI} show nope', '  ← exit 3', '    (no output)', '    stderr: error: no note nope (pid '].join('\n')), page);
  assert.ok(page.includes(['6 → $ node ${NOTES_CLI} stats', '    env NOTES_TOKEN={{$env:SDD_DEMO_CLI_TOKEN}}', '  ← exit 0', '    {"count":2,"at_ms":'].join('\n')), page);
  assert.match(page, /"token":"given"\}\n```\n$/, 'the credential reached the command');
  for (const text of [page, JSON.stringify(v0), k.out]) {
    assert.equal(text.includes('tok-77aa'), false, 'a credential in a kept file');
    assert.equal(text.includes(s.at('notes.cjs')), false, 'a path of this machine in what the user is shown');
  }

  // The same tool again: new ids, new timestamps, other timings, another pid on stderr. Nothing is listed.
  let r = s.demo('--replay');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\n\n= DEMO-001 Add two notes and look at them\n\n6 answer\(s\): 6 as v0 shows, 0 changed, 0 not given; 3 value\(s\) held loosely \(each was not the same at two observations when v0 was kept\) → specs\/logs\/oracle\/demo-default\.json\n$/);

  // A change inside a line that also holds an id and a timestamp: the line is shown with those written as words.
  s.mode('upper');
  r = s.demo('--replay');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /\n≠ DEMO-001 Add two notes and look at them\n {4}step 1 stdout line 2: then " {2}title: {3}Milk" → now " {2}title: {3}MILK"\n {4}step 2 stdoutJson\.title: then "Bread" → now "BREAD"\n {4}step 3 stdout line 2: then "- Milk \(<id>, <time>\)" → now "- MILK \(<id>, <time>\)" \(and 1 more line\(s\)\)\n {4}step 4 stdout: then "Bread \{\{draft\}\} since <time>" → now "BREAD \{\{draft\}\} since <time>"\n\n6 answer\(s\): 2 as v0 shows, 4 changed, 0 not given; /);

  // A phrase added to one line, a line added, a field added, an exit code, a number that became a text.
  s.mode('phrase');
  r = s.demo('--replay');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /\n≠ DEMO-001 [^\n]+\n {4}step 3 stdout line 1: then "2 note\(s\)" → now "2 note\(s\) in the store"\n\n6 answer\(s\): 5 as v0 shows, 1 changed, /);
  s.mode('line');
  r = s.demo('--replay');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /\n {4}step 3 stdout line 4: then "took \d+ ms" → now "\(end of list\)" \(4 line\(s\) then, 5 now\)\n\n6 answer\(s\): 5 as v0 shows, 1 changed, /);
  s.mode('field', 'exit', 'text');
  r = s.demo('--replay');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /\n {4}step 2 stdoutJson\.pinned: then absent → now false\n {4}step 5 exitCode: then 3 → now 4\n {4}step 6 stdoutJson\.at_ms: then \d+ → now "\d+" \(no longer a number\)\n\n6 answer\(s\): 3 as v0 shows, 3 changed, /);

  // A timing that is steady now is no change: the line was free, and stays free.
  s.mode('steady');
  r = s.demo('--replay');
  assert.equal(r.code, 0, r.out);

  // v1 of a tool whose timings no longer vary: a reader is told of nothing, and every line is held but for its id and its timestamp.
  const k1 = s.demo('--keep', 'v1');
  assert.equal(k1.code, 0, k1.out);
  const v1 = s.json('specs/logs/demo/v1.json');
  assert.deepEqual(held(v1, 'DEMO-001'), [
    '1 stdout text; line 1 #1; line 3 #1 clock',
    '2 stdoutJson.id id fresh',
    '2 stdoutJson.created_at time clock',
    '3 stdout text; line 2 #1; line 2 #2 clock; line 3 #1 clock',
    '4 stdout text; line 1 #1 clock',
  ]);
  assert.deepEqual(DM.variesOf(v1), []);
  assert.doesNotMatch(s.read('specs/logs/demo/v1.md'), /## What varies/);
  assert.match(k1.out, /\nsince v0: the 6 answer\(s\) compared are the same \(§ Since v0, above\)\.\n/);
  s.mode('steady', 'phrase');
  r = s.demo('--replay');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /\n {4}step 3 stdout line 1: then "2 note\(s\)" → now "2 note\(s\) in the store"\n\n6 answer\(s\): 5 as v1 shows, 1 changed, 0 not given → /);
  // The timing line is held now: a tool that prints another one has changed.
  s.mode();
  r = s.demo('--replay');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /\n {4}step 1 stdout line 4: then "took 3 ms" → now "took \d+ ms"\n {4}step 3 stdout line 4: then "took 3 ms" → now "took \d+ ms"\n {4}step 6 stdoutJson\.at_ms: then 3 → now \d+\n\n6 answer\(s\): 3 as v1 shows, 3 changed, /);
});

test('what a command prints as JSON is compared value by value and as it is written, and a long output line by line', t => {
  const ROWS = 1500;
  const s = cliProject(t, [{ id: 'DEMO-001', title: 'Settings, counts and rows', steps: [
    { run: { cmd: 'node', args: ['${NOTES_CLI}', 'settings'] } },
    { run: { cmd: 'node', args: ['${NOTES_CLI}', 'stats'] } },
    { run: { cmd: 'node', args: ['${NOTES_CLI}', 'rows', String(ROWS)] } },
  ] }]);
  const k = s.demo('--keep', 'v0', '--gap', '0');
  assert.equal(k.code, 0, k.out.slice(-2000));
  const v0 = s.json('specs/logs/demo/v0.json');
  assert.deepEqual(v0.observed['DEMO-001'].varies.map(v => `${v.step} ${v.path}`), ['2 stdoutJson.at_ms', '3 stdout']);
  const rows = v0.observed['DEMO-001'].varies[1];
  assert.deepEqual([rows.lines, rows.tokens.length], [[], 2 * ROWS], 'every row has an id and a timestamp of its own, and no row is held to nothing');
  let r = s.demo('--replay');
  assert.equal(r.code, 0, r.out);

  // The same value written otherwise is a change of what the user was shown; where a value of the output varies,
  // the tool cannot tell and does not say so.
  s.mode('pretty');
  r = s.demo('--replay');
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), ['≠ DEMO-001 Settings, counts and rows', 'step 1 stdout line 1: then "{\\"limit\\":5,\\"mode\\":\\"plain\\",\\"ratio\\":1.5}" → now "{" (1 line(s) then, 5 now) (the same JSON value, written otherwise)']);
  // A number written otherwise does not read back as it is written: the output is compared as the text it is.
  s.mode('float');
  r = s.demo('--replay');
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), ['≠ DEMO-001 Settings, counts and rows', 'step 1 stdout: then "{\\"limit\\":5,\\"mode\\":\\"plain\\",\\"ratio\\":1.5}" → now "{\\"limit\\":5.0,\\"mode\\":\\"plain\\",\\"ratio\\":1.5}"']);
  // One row of many: found at its line, with what is new at every run written as a word.
  s.mode('row');
  r = s.demo('--replay');
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), ['≠ DEMO-001 Settings, counts and rows', `step 3 stdout line ${ROWS - 1}: then "row ${ROWS - 2} <id> <time> ok" → now "row ${ROWS - 2} <id> <time> late"`]);
  // A version kept while the program writes an integer with a fraction holds the text it printed, and nothing beside
  // it: neither the value a reader makes of it, nor the record `oracle.cjs run` keeps of how a number was written (SER-15).
  s.mode('float');
  const kept = s.demo('--keep', 'v1', '--gap', '0');
  assert.equal(kept.code, 0, kept.out.slice(-2000));
  const settings = s.json('specs/logs/demo/v1.json').observed['DEMO-001'].steps[0].obs;
  assert.deepEqual([settings.stdout.trim(), 'stdoutJson' in settings, 'written' in settings], ['{"limit":5.0,"mode":"plain","ratio":1.5}', false, false]);
});

test('a program of the prototype that is gone is a change, and a command that cannot be started ends the case in an error', t => {
  const TITLE = 'Add a note and count the notes';
  const COUNT = 'console.log(\'1 note(s)\');\n';
  const s = cliProject(t, [{ id: 'DEMO-001', title: TITLE, steps: [
    { run: { cmd: '${NOTES_RUNTIME}', args: ['${NOTES_CLI}', 'add', 'Milk', '--json'] } },
    { run: { cmd: 'node', args: ['${NOTES_COUNT}'] } },
  ] }]);
  Object.assign(s.env, { NOTES_RUNTIME: process.execPath, NOTES_COUNT: s.at('count.cjs') });
  s.mode();
  s.write('count.cjs', COUNT);
  const k0 = s.demo('--keep', 'v0', '--gap', '0');
  assert.equal(k0.code, 0, k0.out);
  assert.ok(k0.out.includes(['1 → $ ${NOTES_RUNTIME} ${NOTES_CLI} add Milk --json', '  ← exit 0'].join('\n')), k0.out);

  // One of its two programs is gone: the command ends otherwise and prints nothing. What it writes to stderr is
  // shown on the page of a version and never compared.
  fs.rmSync(s.at('count.cjs'));
  let r = s.demo('--replay');
  assert.equal(r.code, 1, r.out);
  linesAre(listed(r.out), [`≠ DEMO-001 ${TITLE}`, 'step 2 exitCode: then 0 → now 1', 'step 2 stdout: then "1 note(s)" → now ""']);
  assert.match(r.out, /\n2 answer\(s\): 1 as v0 shows, 1 changed, 0 not given → specs\/logs\/oracle\/demo-default\.json\n/);
  let rep = s.json(REPORT);
  assert.deepEqual([rep.same, rep.changed, rep.unanswered, rep.errored], [1, 1, 0, 0]);

  // The command of a step cannot be started at all: the case ends there, and none of its answers is given.
  s.write('count.cjs', COUNT);
  s.env.NOTES_RUNTIME = s.at('no-such-runtime');
  s.mode();
  r = s.demo('--replay');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /\n! DEMO-001 Add a note and count the notes\n {4}error: [^\n]*no-such-runtime: spawnSync [^\n]*no-such-runtime ENOENT\n\n2 answer\(s\): 0 as v0 shows, 0 changed, 2 not given \(1 case\(s\) ended in an error\) → /);
  rep = s.json(REPORT);
  assert.deepEqual([rep.same, rep.changed, rep.unanswered, rep.errored, rep.errors.map(e => e.case)], [0, 0, 2, 1, ['DEMO-001']]);

  // And a demo that ends in an error is not kept.
  const k = s.demo('--keep', 'v1', '--gap', '0');
  assert.equal(k.code, 1, k.out);
  assert.match(k.out, /^! DEMO-001 Add a note and count the notes\n {4}error: [^\n]*no-such-runtime ENOENT\n\ndemo v1 is not kept: 1 of 1 case\(s\) cannot be sent twice with the same result, /);
  assert.equal(fs.existsSync(s.at('specs/logs/demo/v1.json')), false);
});

// ---------- the gates ----------

test('Stage 02 records which transcript the user accepted, and keeping none is said, never refused', async () => {
  const p = await prepare({ default: { variant: 'delete-200' } });
  try {
    const s = project(p);
    s.firstSlice();
    const ana = () => s.gate('02', '--approved-by', 'Ana');

    // Nothing kept: the stage says what that leaves out, and goes on.
    const status = await p.sdd('status');
    assert.match(status.out, /\n\s*✓ no demo transcript kept: what the user was shown is on record as its version row only, and Stage 03 cannot list what a fix changes in it \(`oracle\.cjs demo --keep <version>` keeps what an API or a CLI answered at a demo\)\n/);
    assert.match((await p.sdd('readiness')).out, /\n {2}demo: {4}no transcript kept \(`oracle\.cjs demo --keep <version>`: what an API or a CLI answered at a demo, replayed after each hardening round\)\n/);

    assert.equal((await s.quick('v0')).code, 0);
    const v0 = s.kept('v0');

    // A version a stage takes is what the prototype answered, with the page its transcript gives: that page is
    // what a person reads of it.
    const file = 'specs/logs/demo/v0.json';
    const was = s.read(file);
    s.write(file, { ...v0, target: 'staging' });
    assert.equal(await ana(), '✗ demo transcript v0 was kept on target "staging", not on the prototype (target "default"): a version is what the prototype answered — `oracle.cjs demo --keep <version>` keeps the next one');
    s.write(file, was);
    const page = s.page('v0');
    const again = (how) => `${page}\ndemo v0, kept ${v0.keptAt}: shown as it was kept, nothing sent. specs/logs/demo/v0.md ${how}: written again from specs/logs/demo/v0.json.\n`;
    fs.rmSync(s.at('specs/logs/demo/v0.md'));
    assert.equal(await ana(), '✗ specs/logs/demo/v0.md is not the page of demo transcript v0 (it is missing): `oracle.cjs demo --show v0` writes it again from the transcript');
    assert.equal((await s.show('v0')).out, again('was missing'));
    assert.equal(s.page('v0'), page);
    s.write('specs/logs/demo/v0.md', page.replace('"Milk"', '"Soy milk"'));
    assert.equal(await ana(), '✗ specs/logs/demo/v0.md is not the page of demo transcript v0 (it was changed): `oracle.cjs demo --show v0` writes it again from the transcript');
    assert.equal((await s.show()).out, again('was not what the transcript gives'));
    assert.equal(s.page('v0'), page);

    // The prototype was sent the requests again since, and no longer answers as the version shows: what the user
    // accepts is what they were shown.
    await p.swap('default', {});
    assert.equal((await s.replay()).code, 1);
    assert.equal(await ana(), `✗ 1 of ${ANSWERS} answer(s) are not what demo transcript v0 shows (DEMO-002): what the user accepts is what they were shown — fix the prototype and replay, or show them these lines and keep what it answers now as the next version (\`oracle.cjs demo --keep <version>\`)`);

    // The version the user accepts is the one they were shown: its row is the last one, and its transcript the latest.
    s.record(['v0', 'v1']);
    let t = await p.sdd('transition', '--completed', '02', '--approved-by', 'Ana');
    assert.equal(t.code, 1, t.out);
    assert.equal(s.said(t.out), '✗ specs/logs/02-prototype.md ends on version v1, and no demo transcript of that name is kept (the latest is v0): what the user accepts is the version they were shown — `oracle.cjs demo --keep v1`');
    assert.deepEqual(s.transitions(), []);
    await tick();
    assert.equal((await s.quick('v1')).code, 0);
    s.record(['v0']);
    assert.equal(await ana(), '✗ the latest demo transcript kept is v1, and the Versions table of specs/logs/02-prototype.md ends on v0: a version is one row and one transcript, so v1 needs its row');
    assert.deepEqual(s.transitions(), []);

    // Accepted: the transition names the transcript, and holds the file by its content.
    s.record(['v0', '**v1** (delete answers 204)']);
    t = await p.sdd('transition', '--completed', '02', '--approved-by', 'Ana');
    assert.equal(t.code, 0, t.out);
    assert.equal(s.said(t.out), `✓ demo transcript v1 is the version shown last: 3 case(s), ${ANSWERS} answer(s) in specs/logs/demo/v1.json; the acceptance of the prototype is recorded with it`);
    assert.match(t.out, /\n {2}demo: v1 is on record as the version accepted \(specs\/logs\/demo\/v1\.md\); `oracle\.cjs demo --replay` after each hardening round lists every answer that changed since\n/);
    const [accepted] = s.transitions();
    assert.equal(accepted.approvedBy, 'Ana');
    assert.deepEqual(accepted.demo, { version: 'v1', keptAt: s.kept('v1').keptAt, hash: L.hashFile(s.at('specs/logs/demo/v1.json')), answers: ANSWERS });

    // What was accepted is not written over, by a flag or otherwise.
    const before = s.read('specs/logs/demo/v1.json');
    const k = await s.keep('v1', '--replace');
    assert.equal(k.code, 2, k.out);
    assert.equal(k.out, `demo: v1 was on file when Ana accepted the prototype (${accepted.ts}). What was accepted is not written over: ${NEXT}\n`);
    assert.equal(s.read('specs/logs/demo/v1.json'), before);
    assert.match((await p.oracle('demo')).out, new RegExp(`\\n {2}v1 {2}kept ${TIME}: 3 case\\(s\\), ${ANSWERS} answer\\(s\\); 1 changed since v0 {2}← on file when Ana accepted the prototype \\(${esc(accepted.ts)}\\)\\n`));

    // A file among the transcripts that is none: listed by the tool, refused by the stage.
    s.write('specs/logs/demo/notes.json', { about: 'the demo' });
    assert.match((await p.oracle('demo')).out, /\n⚠ specs\/logs\/demo\/notes\.json: not the transcript of a demo \(the tool writes these files; a version is kept with oracle\.cjs demo --keep\)\n$/);
    assert.equal(await s.gate('03'), '✗ specs/logs/demo/notes.json is not a demo transcript the tool wrote: specs/logs/demo/ holds what `oracle.cjs demo --keep` writes and nothing else — a version that was edited is restored from version control, any other file is moved out of the folder');
  } finally {
    await p.close();
  }
});

test('Stage 03 ends only with the prototype seen answering as the latest version shows, after the last round and the last ruling', async () => {
  const p = await prepare({ default: { variant: 'delete-200' } });
  try {
    const s = project(p);
    s.firstSlice();
    assert.equal((await s.quick('v0')).code, 0);
    assert.equal((await p.sdd('transition', '--completed', '02', '--approved-by', 'Ana')).code, 0);
    const [accepted] = s.transitions();
    const v0 = s.kept('v0');
    const passes = (version, how, tail = '') => new RegExp(`^✓ the prototype answers as demo transcript ${version} shows${how} \\(${TIME}\\)${esc(tail)}$`);
    await tick();

    // What was accepted was seen before the stage began: the stage asks for a replay, and after every round again.
    assert.equal(await s.gate('03'), `✗ demo transcript v0 was last kept before this stage began (${v0.keptAt}): ${REPLAY} sends its requests again and lists every answer that changed`);
    s.round(1);
    assert.equal((await s.replay()).code, 0);
    assert.match(await s.gate('03'), passes('v0', `, the version Ana accepted: ${ANSWERS} answer\\(s\\), replayed after round 1`));
    s.round(2);
    assert.equal(await s.gate('03'), `✗ demo transcript v0 was last replayed before round 2 was logged: ${REPLAY} after every round (a fix can change what the user was shown)`);

    // Round 2 fixed something the user had been shown: the stage stops until they have seen it.
    await p.swap('default', {});
    assert.equal((await s.replay()).code, 1);
    assert.equal(await s.gate('03'), `✗ 1 of ${ANSWERS} answer(s) are not what demo transcript v0 shows (DEMO-002): a change nobody meant is a regression — fix the prototype and replay; a change that is meant is the user's to see — show them the lines, then \`oracle.cjs demo --keep <version>\` and its row in specs/logs/02-prototype.md`);
    await tick();
    assert.equal((await s.quick('v1')).code, 0);
    assert.equal(await s.gate('03'), '✗ demo transcript v1 is kept and the Versions table of specs/logs/02-prototype.md has no row for it: a version is a demo the user saw — add its row (what changed: specs/logs/demo/v1.md § Since v0)');
    s.record(['v0', 'v1']);
    const since = '; what changed: v1 (1 answer(s) changed since v0) — each to read in specs/logs/demo/<version>.md';
    assert.match(await s.gate('03'), passes('v1', `, kept since Ana accepted v0: ${ANSWERS} answer\\(s\\), kept after round 2`, since), 'keeping a version observes the prototype: no replay is owed right after it');

    // Every version of the iteration is one a person can read as it was kept, the accepted one too.
    const page = s.page('v0');
    fs.rmSync(s.at('specs/logs/demo/v0.md'));
    assert.equal(await s.gate('03'), '✗ specs/logs/demo/v0.md is not the page of demo transcript v0 (it is missing): `oracle.cjs demo --show v0` writes it again from the transcript');
    assert.equal((await s.show('v0')).code, 0);
    assert.equal(s.page('v0'), page);

    // A ruling written after that: the last word on the prototype is a replay.
    fs.appendFileSync(s.at('specs/logs/03-rulings.md'), '\n<!-- a finding ruled -->\n');
    assert.equal(await s.gate('03'), `✗ specs/logs/03-rulings.md changed since demo transcript v1 was last kept (a finding was ruled, or fixed): replay it again, last of all (${REPLAY})`);
    assert.equal((await s.replay()).code, 0);
    assert.match(await s.gate('03'), passes('v1', `, kept since Ana accepted v0: ${ANSWERS} answer\\(s\\), replayed after round 2`, since));

    // A look back at v0 differs, as it must, and changes nothing about the stage.
    assert.equal((await s.replay('v0')).code, 1);
    assert.match(await s.gate('03'), passes('v1', `, kept since Ana accepted v0: ${ANSWERS} answer\\(s\\), replayed after round 2`, since));

    // A round taken out of the log: the replay saw more rounds than there are.
    const swarm = s.read('specs/logs/03-swarm.md');
    s.write('specs/logs/03-swarm.md', swarm.replace(/\n## 🔄 Iteration 2 [^\n]*\n$/, '\n'));
    assert.equal(await s.gate('03'), `✗ demo transcript v1 was last replayed when more rounds were logged than there are now: ${REPLAY} after every round (a fix can change what the user was shown)`);
    s.write('specs/logs/03-swarm.md', swarm);

    // What the user accepted stays on file as it was: edited or removed, it is refused; lost for good, a decision says so.
    const file = 'specs/logs/demo/v0.json';
    const was = s.read(file);
    s.write(file, was.replace('"Milk"', '"Soy milk"'));
    const lost = how => `✗ ${file} is not the demo transcript Ana accepted on ${accepted.ts} (${how}): restore it from version control. If it is lost: a row in specs/DECISION_LOG.md that names ${file} and ${accepted.ts} records that what was accepted then is no longer on file`;
    assert.equal(await s.gate('03'), lost('it changed since'));
    fs.rmSync(s.at(file));
    assert.equal(await s.gate('03'), lost('it is missing'));
    const log = s.read('specs/DECISION_LOG.md');
    fs.appendFileSync(s.at('specs/DECISION_LOG.md'), `\n| DEC099 | ${file}, accepted ${accepted.ts}, is lost | — | — | — | — |\n`);
    assert.match(await s.gate('03'), passes('v1', `, kept since Ana accepted v0: ${ANSWERS} answer\\(s\\), replayed after round 2`, `${since}; v0, accepted, is no longer on file as it was (recorded in DECISION_LOG)`));
    s.write('specs/DECISION_LOG.md', log);
    s.write(file, was);
    assert.match(await s.gate('03'), passes('v1', `, kept since Ana accepted v0: ${ANSWERS} answer\\(s\\), replayed after round 2`, since));

    // What a stage ended with is not written over either, though nobody accepted it by name.
    const rows = s.read(TRANSITIONS);
    const ended = new Date().toISOString();
    fs.appendFileSync(s.at(TRANSITIONS), `${JSON.stringify({ ts: ended, completed: L.STAGES['03'].name, lastCompletedStep: 3 })}\n`);
    const k = await s.quick('v1', '--replace');
    assert.equal(k.code, 2, k.out);
    assert.equal(k.out, `demo: v1 was on file when a stage ended (${L.STAGES['03'].name}, ${ended}). What a stage ended with is not written over: ${NEXT}\n`);
    s.write(TRANSITIONS, rows);

    // A replay that could not be sent: the stage says so in its own words.
    s.config(cfg => ({ ...cfg, hooks: { reset: { cmd: process.execPath, args: ['-e', 'process.exit(7)'] } } }));
    const r = await s.replay();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /\n! DEMO-001 Create a note, then read it\n {4}error: /);
    assert.match(r.out, new RegExp(`\\n${ANSWERS} answer\\(s\\): 0 as v1 shows, 0 changed, ${ANSWERS} not given \\(3 case\\(s\\) ended in an error\\) → `));
    assert.equal(await s.gate('03'), '✗ 3 case(s) of the replay of demo transcript v1 ended in an error (DEMO-001, DEMO-002, DEMO-003): a change nobody meant is a regression — fix the prototype and replay; a change that is meant is the user\'s to see — show them the lines, then `oracle.cjs demo --keep <version>` and its row in specs/logs/02-prototype.md. Why a case ended in an error is its "!" line in what the replay printed');
  } finally {
    await p.close();
  }
});

test('a prototype accepted with no transcript on file: the stage has no line until a version is kept, and then says so', async () => {
  const p = await prepare({ default: {} });
  try {
    const s = project(p);
    s.firstSlice();
    // Accepted with nothing kept (a project that kept none, or an acceptance from before the tool kept any).
    const t = await p.sdd('transition', '--completed', '02', '--approved-by', 'Ana');
    assert.equal(t.code, 0, t.out);
    const [accepted] = s.transitions();
    assert.equal(accepted.approvedBy, 'Ana');
    assert.equal('demo' in accepted, false, 'the acceptance names no transcript');
    assert.equal(await s.gate('03'), '', 'nothing kept and nothing accepted by name: Stage 03 has nothing to hold');
    assert.deepEqual(s.files(), []);

    // A version kept from then on is held like any other, and the line says what the acceptance did not record.
    await tick();
    s.round(1);
    assert.equal((await s.quick('v0')).code, 0);
    assert.match(await s.gate('03'), new RegExp(`^✓ the prototype answers as demo transcript v0 shows: ${ANSWERS} answer\\(s\\), kept after round 1 \\(${TIME}\\); no transcript was on file when the prototype was accepted$`));
    s.round(2);
    assert.equal(await s.gate('03'), `✗ demo transcript v0 was last kept before round 2 was logged: ${REPLAY} after every round (a fix can change what the user was shown)`);
    assert.equal((await s.replay()).code, 0);
    assert.match(await s.gate('03'), new RegExp(`^✓ the prototype answers as demo transcript v0 shows: ${ANSWERS} answer\\(s\\), replayed after round 2 \\(${TIME}\\); no transcript was on file when the prototype was accepted$`));
  } finally {
    await p.close();
  }
});

test('Stage 04 takes a last look before the freeze, and the freeze preview shows it', async () => {
  const p = await prepare({ default: { variant: 'delete-200' } });
  try {
    const s = project(p);
    s.firstSlice({ whole: true });
    assert.equal((await s.quick('v0')).code, 0);
    assert.equal((await p.sdd('transition', '--completed', '02', '--approved-by', 'Ana')).code, 0);
    await tick();
    s.state(3);
    await tick();
    const v0 = s.kept('v0');
    const declared = s.json(CONFIG).variablePaths;
    assert.ok(declared.length > 0, 'the configuration is whole: it declares what varies');
    assert.equal(await s.gate('04'), `✗ demo transcript v0 was last kept before this stage began (${v0.keptAt}): ${REPLAY} sends its requests again and lists every answer that changed`);
    assert.equal((await s.replay()).code, 0);
    // Stage 04 has no rounds: the replay is after the stage began. A pass says what it did not hold to its value.
    assert.match(await s.gate('04'), new RegExp(`^✓ the prototype answers as demo transcript v0 shows, the version Ana accepted: ${ANSWERS} answer\\(s\\), replayed \\(${TIME}\\); not held to its value, what oracle\\.config\\.json#variablePaths declares variable \\(${esc(declared.join(', '))}\\)$`));
    assert.match((await p.sdd('readiness')).out, new RegExp(`\\n {2}demo: {4}1 version\\(s\\) kept, the latest v0 \\(${ANSWERS} answer\\(s\\)\\); accepted: v0 by Ana; last replay ${TIME}: 0 answer\\(s\\) changed, 0 case\\(s\\) in error\\n`));

    // The page the user approves the freeze on lists what Stage 04 asks for, this line among them.
    const gates = html => html.slice(html.indexOf('Before the freeze')).replace(/<[^>]+>/g, ' ').replace(/&#39;/g, '\'').replace(/\s+/g, ' ');
    let pv = await p.sdd('preview');
    assert.equal(pv.code, 0, pv.out);
    assert.ok(gates(s.read('specs/logs/freeze-preview.html')).includes('✓ the prototype answers as demo transcript v0 shows, the version Ana accepted'), gates(s.read('specs/logs/freeze-preview.html')));

    // A fix after the demo that nobody showed the user: the page says so before the freeze, in its first words.
    await p.swap('default', {});
    assert.equal((await s.replay()).code, 1);
    pv = await p.sdd('preview');
    assert.equal(pv.code, 0, pv.out);
    assert.ok(gates(s.read('specs/logs/freeze-preview.html')).includes(`✗ 1 of ${ANSWERS} answer(s) are not what demo transcript v0 shows (DEMO-002)`), gates(s.read('specs/logs/freeze-preview.html')));
    assert.match(await s.gate('04'), new RegExp(`^✗ 1 of ${ANSWERS} answer\\(s\\) are not what demo transcript v0 shows \\(DEMO-002\\): `));
    assert.match((await p.sdd('readiness')).out, new RegExp(`\\n {2}demo: {4}[^\\n]*last replay ${TIME}: 1 answer\\(s\\) changed, 0 case\\(s\\) in error\\n`));

    // The time each command took is on record with the others.
    assert.equal(p.diary().filter(a => a.cmd === 'demo').length, 3);
    assert.match((await p.sdd('metrics')).out, /demo \d/);
  } finally {
    await p.close();
  }
});

test('a later iteration names its versions apart, and its stages read only its own', async () => {
  const p = await prepare({});
  try {
    const s = project(p);
    s.firstSlice();
    assert.equal((await s.quick('v0')).code, 0);
    assert.equal((await p.sdd('transition', '--completed', '02', '--approved-by', 'Ana')).code, 0);
    const first = s.kept('v0');

    // The slice is certified and the next one begins: Stage 01 again, then its prototype.
    const row = async (stage, last) => { await tick(); fs.appendFileSync(s.at(TRANSITIONS), `${JSON.stringify({ ts: new Date().toISOString(), completed: L.STAGES[stage].name, lastCompletedStep: last })}\n`); };
    for (const [stage, last] of [['03', 3], ['04', 4], ['05', 6], ['07', 7]]) await row(stage, last);
    await row('01', 1);
    s.state(1);
    await tick();

    // A name is taken for good: the new slice counts its versions apart, in the tool and in its record.
    let k = await s.quick('v0');
    assert.equal(k.code, 2, k.out);
    assert.match(k.out, /^demo: v0 is kept already \(/);
    k = await s.quick('s2-v0');
    assert.equal(k.code, 0, k.out);
    assert.equal(s.kept('s2-v0').since.version, 'v0', 'what it says changed is since the version before it, whichever slice that was');
    s.record(['v0']);
    assert.equal(await s.gate('02', '--approved-by', 'Ana'), `✗ specs/logs/02-prototype.md ends on version v0, the name of a transcript kept in an earlier iteration (${first.keptAt}), and the latest one kept is s2-v0: the last row names the version the user was shown last by the name of its transcript`);
    s.record(['s2-v0']);
    const t = await p.sdd('transition', '--completed', '02', '--approved-by', 'Ana');
    assert.equal(t.code, 0, t.out);
    assert.equal(s.said(t.out), `✓ demo transcript s2-v0 is the version shown last: 3 case(s), ${ANSWERS} answer(s) in specs/logs/demo/s2-v0.json; the acceptance of the prototype is recorded with it`);
    assert.match((await p.sdd('readiness')).out, new RegExp(`\\n {2}demo: {4}1 version\\(s\\) kept, the latest s2-v0 \\(${ANSWERS} answer\\(s\\)\\); accepted: s2-v0 by Ana; not replayed since it was kept `));
  } finally {
    await p.close();
  }
});

test('a project with screens only has no demo line; one with an interface of another kind has it', async () => {
  const p = await prepare({});
  try {
    const s = project(p);
    s.firstSlice({ whole: true });
    const manifest = s.json('specs/contracts/manifest.json');
    const as = (projectType, interfaces) => {
      s.write('specs/contracts/manifest.json', { ...manifest, projectType, interfaces });
      s.write(STATE, { projectType, lastCompletedStep: 1, stepName: L.STAGES['01'].name, timestamp: SINCE });
    };
    as('client-side-app', ['browser']);
    assert.doesNotMatch((await p.sdd('status')).out, /demo transcript/);
    assert.doesNotMatch((await p.sdd('readiness')).out, /\n {2}demo:/);
    // A file somebody put in that folder is nobody's transcript, and no stage of such a project stops for it …
    s.write('specs/logs/demo/notes.json', { about: 'the screens' });
    assert.doesNotMatch((await p.sdd('status')).out, /demo transcript/);
    // … unless it has the name of a version the prototype record lists: that is a transcript that no longer reads as one.
    s.write('specs/logs/demo/v0.json', '{ "mode": "demo", "version": ');
    assert.match((await p.sdd('status')).out, /\n\s*✗ specs\/logs\/demo\/v0\.json is not a demo transcript the tool wrote: /);
    fs.rmSync(s.at('specs/logs/demo'), { recursive: true });
    for (const [projectType, interfaces] of [['cli-tool', ['cli']], ['fullstack-app', ['http', 'browser']]]) {
      as(projectType, interfaces);
      assert.match((await p.sdd('status')).out, /✓ no demo transcript kept: /, projectType);
      assert.match((await p.sdd('readiness')).out, /\n {2}demo: {4}no transcript kept /, projectType);
    }
  } finally {
    await p.close();
  }
});

// ---------- demo.cjs: how two answers are told apart, and how an exchange is written ----------

test('two answers are told apart in the words a reader needs', () => {
  const [a, b] = ['01a290ae-7079-7000-9436-4428ae2aadcc', '01a290ae-729a-7000-bd54-71b0d631d482'];
  const [t1, t2] = ['2026-12-19T23:41:00.000Z', '2026-12-20T08:02:10.123Z'];
  const line = (d, words) => DM.changeLine({ step: 2, why: typeof d.then === 'string' && typeof d.now === 'string' ? 'text' : 'value', ...d }, words);

  // Another value, and a value that is there on one side only.
  assert.equal(line({ path: 'status', then: 200, now: 204 }), 'step 2 status: then 200 → now 204');
  assert.equal(line({ path: 'status', then: 200, now: 404 }, ['sent once', 'sent again']), 'step 2 status: sent once 200 → sent again 404');
  assert.equal(line({ path: 'body', then: { id: 1 }, now: null }), 'step 2 body: then {"id":1} → now (no body)');
  assert.equal(line({ path: 'body.deleted_at', then: undefined, now: null }), 'step 2 body.deleted_at: then absent → now null');
  assert.equal(line({ path: 'headers.etag', then: '"v1"', now: undefined }), 'step 2 headers.etag: then "\\"v1\\"" → now absent');
  assert.equal(line({ path: 'body.id', then: a, now: b }), `step 2 body.id: then "${a}" → now "${b}"`, 'a value that is held is shown as it is, an id too');
  assert.equal(line({ path: '', then: 1, now: 2 }), 'step 2 then 1 → now 2');
  assert.equal(line({ path: 'body.data', why: 'items', then: [1, 2], now: [1] }), 'step 2 body.data: then 2 item(s) → now 1 item(s)');
  assert.equal(line({ path: 'responses', why: 'set', then: [{ status: 201 }], now: [{ status: 201 }, { status: 500 }] }), 'step 2 responses: then [{"status":201}] → now [{"status":201},{"status":500}] (the answers to the requests sent together are not the same set)');

  // A value that is new at every run and is no longer what it was: its kind, its form, its distance from the clock.
  assert.equal(line({ path: 'stdoutJson.at_ms', why: 'kind', then: 5, now: '5' }), 'step 2 stdoutJson.at_ms: then 5 → now "5" (no longer a number)');
  assert.equal(line({ path: 'body.tags', why: 'kind', then: ['x'], now: 'x' }), 'step 2 body.tags: then ["x"] → now "x" (no longer a list)');
  assert.equal(line({ path: 'body.id', why: 'form', form: 'id', then: a, now: 'n-17' }), 'step 2 body.id: then "<id>" → now "n-17" (no longer an id)', 'which id it was says nothing: it was another one at every run');
  assert.equal(line({ path: 'body.at', why: 'form', form: 'time', then: t1, now: '2026-12-20T08:02:10+00:00' }), `step 2 body.at: then "${t1}" → now "2026-12-20T08:02:10+00:00" (no longer a timestamp written as it was)`);
  const clock = 'it followed the clock — counted from the moment its case was sent: ';
  assert.equal(line({ path: 'body.at', why: 'clock', then: t1, now: '1970-01-01T00:00:00.000Z', was: -40, is: -1797000000000 }), `step 2 body.at: then "${t1}" → now "1970-01-01T00:00:00.000Z" (${clock}then the same second, now 20799 day(s) earlier)`);
  assert.equal(line({ path: 'body.expires', why: 'clock', then: 1797003600, now: 1797090000, was: 3600000, is: 86400000 }), `step 2 body.expires: then 1797003600 → now 1797090000 (${clock}then 60 min later, now 24 h later)`);
  assert.equal(line({ path: 'body.at', why: 'clock', then: t1, now: 'soon', was: -45000, is: null }), `step 2 body.at: then "<time>" → now "soon" (${clock}then 45 s earlier, now no time that can be read)`);
  // The id another answer gave, and an id of its own.
  assert.equal(line({ path: 'body.owner', why: 'tie', then: 'u-1', now: 'u-2', same: { step: 1, path: 'body.id' } }), 'step 2 body.owner: then the same value as step 1 body.id → now another ("u-2")');
  assert.equal(line({ path: 'body.id', why: 'tie', then: 3, now: 7, same: { step: 1, path: 'body.id' }, counts: true }), 'step 2 body.id: then the same value as step 1 body.id → now another (7) (both are whole numbers: a change where they name one thing, and none where they count two kinds of things that only ran side by side when the version was kept)');
  assert.equal(line({ path: 'body.id', why: 'fresh', then: a, now: b, same: { step: 1, path: 'body.id' } }), 'step 2 body.id: then an id of its own → now the same value as step 1 body.id');
  // A value that was the same when the version was kept and is close to the time it was given at.
  assert.equal(line({ path: 'body.day', then: '2026-12-19', now: '2026-12-20', timely: true }), `step 2 body.day: then "2026-12-19" → now "2026-12-20"${TIMELY}`);
  assert.equal(line({ path: 'body.at_s', then: 1797000000, now: 1797000060, timely: true }), `step 2 body.at_s: then 1797000000 → now 1797000060${TIMELY}`);

  // A text that is held as it is: the first line that differs, and how many lines there are where that differs.
  assert.equal(line({ path: 'stdout', then: 'a\nb', now: 'a\nb\nc' }), 'step 2 stdout line 3: then no such line → now "c" (2 line(s) then, 3 now)');
  assert.equal(line({ path: 'stdout', then: 'a\nb\nc', now: 'a\nB\nC' }), 'step 2 stdout line 2: then "b" → now "B" (and 1 more line(s))');
  // Lines are counted as a reader counts them: the line break a text ends with starts no line of its own.
  assert.equal(line({ path: 'stdout', then: 'a\nb\n', now: 'a\nB\n' }), 'step 2 stdout line 2: then "b" → now "B"');
  assert.equal(line({ path: 'stdout', then: 'done\n', now: 'DONE\n' }), 'step 2 stdout: then "done" → now "DONE"');
  assert.equal(line({ path: 'stdout', then: 'done\n', now: 'done' }), 'step 2 stdout: then it ends with a line break → now it does not end with a line break');
  assert.equal(line({ path: 'stdout', then: 'a\r\nb\r\n', now: 'a\r\nB\r\n' }), 'step 2 stdout line 2: then "b" → now "B"', 'a line break written as two characters is no part of the line');
  assert.equal(line({ path: 'stdout', why: 'written', then: '{"a":1}\n', now: '{\n  "a": 1\n}\n' }), 'step 2 stdout line 1: then "{\\"a\\":1}" → now "{" (1 line(s) then, 3 now) (the same JSON value, written otherwise)');
  // A text that is new at every run: the comparison says which of its lines differ and how it read the first of
  // them. What another place gave is named by that place, an id and a timestamp of the line by what they are.
  const list = (title, id, at, ms) => `2 note(s)\n- ${title} (${id}, ${at})\n- Bread (${b}, ${at})\ntook ${ms} ms`;
  assert.equal(line({ path: 'stdout', then: list('Milk', a, t1, 3), now: list('MILK', b, t2, 9), free: [3], lines: [1], shown: { line: 1, then: '- Milk (<id>, <time>)', now: '- MILK (<id>, <time>)' } }), 'step 2 stdout line 2: then "- Milk (<id>, <time>)" → now "- MILK (<id>, <time>)"');
  assert.equal(line({ path: 'stdout', then: list('Milk', a, t1, 3), now: list('MILK', b, t2, 9), free: [3], lines: [1, 2], shown: { line: 1, then: '- Milk (<id>, <time>)', now: '- MILK (<id>, <time>)' } }), 'step 2 stdout line 2: then "- Milk (<id>, <time>)" → now "- MILK (<id>, <time>)" (and 1 more line(s))');
  assert.equal(line({ path: 'headers.location', then: `/notes/${a}`, now: `/notes/${b}`, free: [], lines: [0], shown: { line: 0, then: '/notes/<step 1 body.id>', now: `/notes/${b}` } }), `step 2 headers.location: then "/notes/<step 1 body.id>" → now "/notes/${b}"`);
  assert.equal(line({ path: 'stdout', then: 'a\nb', now: 'a\nb\nc', free: [] }), 'step 2 stdout line 3: then no such line → now "c" (2 line(s) then, 3 now)', 'another number of lines: no line of it is free');

  // How far a moment is from the moment its case was sent.
  const far = ms => line({ path: 'x', why: 'clock', then: 1, now: 2, was: 0, is: ms }).replace(/^.*, now /, '').slice(0, -1);
  assert.deepEqual([999, -1000, -119000, 120000, -7199000, 7200000, -172800000].map(far), ['the same second', '1 s earlier', '119 s earlier', '2 min later', '120 min earlier', '2 h later', '2 day(s) earlier']);

  // A request as the user is shown it: what an earlier answer gave and what was generated are filled in, what the
  // environment gives is not.
  const request = { path: '/notes/{{noteId}}', headers: { Authorization: 'Bearer {{$env:TOKEN}}', Key: '{{$uuid:k1}}', Other: '{{$uuid}}', Later: '{{notYet}}' }, body: { n: '{{count}}', text: 'x{{count}}y', again: '{{$uuid}}' } };
  assert.deepEqual(DM.shown(request, { noteId: a, count: 3 }, new Map([['k1', b]]), { list: ['g1', 'g2'], idx: 0 }),
    { path: `/notes/${a}`, headers: { Authorization: 'Bearer {{$env:TOKEN}}', Key: b, Other: 'g1', Later: '{{notYet}}' }, body: { n: 3, text: 'x3y', again: 'g2' } });
  assert.equal(DM.shown('{{$uuid}}', {}, new Map()), '{{$uuid}}', 'without the values that were sent, it stays as it is written');

  // What needs no word to a reader, and two texts that differ only in an id or a timestamp.
  assert.deepEqual([{ form: 'id' }, { same: { step: 1 } }, { clock: -3 }, { lines: [] }, { lines: [2] }, {}].map(DM.explained), [true, true, true, true, false, false]);
  assert.equal(DM.sameBut(`note ${a} at ${t1}`), DM.sameBut(`note ${b} at ${t2}`));
  assert.notEqual(DM.sameBut(`note ${a}`), DM.sameBut(`Note ${a}`));

  // The name of a version is a file name and a word of a table cell.
  for (const ok of ['v0', 'v12', 's2-v0', '2026.12.19', 'A_b-c.d']) assert.equal(DM.VERSION.test(ok), true, ok);
  for (const bad of ['', 'v 0', '-v0', '.v0', '../v0', 'v0/x', 'v0|x', 'x'.repeat(33)]) assert.equal(DM.VERSION.test(bad), false, bad);
});

test('a transcript reads back only as the file the tool wrote, and its page fences whatever the prototype printed', () => {
  const step = { kind: 'run', obs: { exitCode: 0, stdout: 'Usage:\n```\nnotes add <title>\n````\n', stderr: '' }, after: {} };
  const t = {
    mode: 'demo', version: 'v0', keptAt: '2026-12-19T23:41:22.013Z', target: 'default', from: 'specs/changes/demo',
    cases: [{ id: 'DEMO-001', title: 'Help', steps: [{ run: { cmd: 'notes', args: ['--help', 'two words'], stdin: 'y\n' } }] }],
    observed: { 'DEMO-001': { requests: 'x', gen: { named: [], seq: [] }, steps: [step], varies: [] } },
    since: null,
  };
  assert.equal(DM.problem(t), null);
  assert.equal(DM.answersOf(t), 1);
  assert.equal(DM.page(t), [
    '# Demo v0', '',
    'Kept 2026-12-19T23:41:22.013Z from `specs/changes/demo` on target "default": 1 case(s), 1 request(s), each with what the prototype answered. This is what the user was shown. None of it is an expectation: what a build must answer is derived from SPEC.md in Stage 04.', '',
    '## DEMO-001 Help', '',
    '`````text', '1 → $ notes --help "two words"', '    stdin: y', '  ← exit 0', '    Usage:', '    ```', '    notes add <title>', '    ````', '`````',
  ].join('\n'), 'no line break at the end: whoever writes the file adds the one a file ends with');

  // What a file lacks to be a transcript.
  const without = (...keys) => Object.fromEntries(Object.entries(t).filter(([k]) => !keys.includes(k)));
  const varying = varies => ({ ...t, observed: { 'DEMO-001': { ...t.observed['DEMO-001'], varies } } });
  assert.equal(DM.problem([]), 'not an object');
  assert.equal(DM.problem(without('mode')), 'no "mode": "demo"');
  assert.equal(DM.problem({ ...t, mode: 'demo-replay' }), 'no "mode": "demo"');
  assert.equal(DM.problem({ ...t, version: '../v0' }), 'no "version"');
  assert.equal(DM.problem({ ...t, keptAt: 'yesterday' }), 'no "keptAt"');
  assert.equal(DM.problem({ ...t, cases: [] }), 'no "cases" with what was "observed"');
  assert.equal(DM.problem({ ...t, observed: {} }), 'DEMO-001: not one answer per request');
  assert.equal(DM.problem({ ...t, observed: { 'DEMO-001': { ...t.observed['DEMO-001'], steps: [] } } }), 'DEMO-001: not one answer per request');
  assert.equal(DM.problem({ ...t, observed: { 'DEMO-001': { ...t.observed['DEMO-001'], steps: [{ kind: 'run', obs: {} }] } } }), 'DEMO-001: an answer without "kind", "obs" or "after"');
  assert.equal(DM.problem({ ...t, observed: { 'DEMO-001': { ...t.observed['DEMO-001'], gen: {} } } }), 'DEMO-001: no generated values ("gen")');
  const place = { step: 1, path: 'stdout', at: ['stdout'] };
  for (const ok of [[place], [{ ...place, lines: [0, 3], tokens: [[1, 0], [1, 1, -40], [2, 0, -40, 'steady']] }], [{ step: 1, path: 'stdoutJson.id', at: ['stdoutJson', 'id'], form: 'id', same: place }]]) assert.equal(DM.problem(varying(ok)), null, JSON.stringify(ok));
  for (const bad of [null, [{ step: 0, path: 'stdout', at: ['stdout'] }], [{ step: 2, path: 'stdout', at: ['stdout'] }], [{ step: 1, at: ['stdout'] }], [{ step: 1, path: 'stdout' }], [{ ...place, at: [{}] }], [{ ...place, same: { step: 1 } }], [{ ...place, lines: 'all' }], [{ ...place, lines: [-1] }], [{ ...place, tokens: [3] }], [{ ...place, tokens: [['first', 0]] }]]) {
    assert.equal(DM.problem(varying(bad)), 'DEMO-001: "varies" is not a list of { step, path, at }', JSON.stringify(bad));
  }

  // The versions of a folder: oldest first by when each was kept, and a file that is none listed apart.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-demo-read-'));
  try {
    const put = (name, content) => { fs.mkdirSync(path.join(root, DM.KEPT_DIR), { recursive: true }); fs.writeFileSync(path.join(root, DM.KEPT_DIR, name), typeof content === 'string' ? content : JSON.stringify(content)); };
    assert.deepEqual(DM.versions({ root }), { versions: [], unreadable: [] });
    put('v10.json', { ...t, version: 'v10', keptAt: '2026-12-19T10:00:00.000Z' });
    put('v9.json', { ...t, version: 'v9', keptAt: '2026-12-19T09:00:00.000Z', since: { version: 'v8', compared: 4, changes: [{ case: 'DEMO-001', step: 1, path: 'status' }, { case: 'DEMO-001', step: 1, path: 'body' }, { case: 'DEMO-002', step: 3, path: 'status' }], added: [{ id: 'DEMO-003', title: 'x' }] } });
    put('renamed.json', { ...t, version: 'v3' });
    put('notes.json', '{ not json');
    put('v9.md', '# Demo v9');
    const all = DM.versions({ root });
    assert.deepEqual(all.versions.map(v => [v.version, v.rel, v.target, v.cases, v.answers, v.varies, v.since]), [
      ['v9', 'specs/logs/demo/v9.json', 'default', 1, 1, 0, { version: 'v8', compared: 4, changed: 2, added: 1, dropped: 0, resent: 0 }],
      ['v10', 'specs/logs/demo/v10.json', 'default', 1, 1, 0, null],
    ]);
    assert.deepEqual(all.unreadable, ['specs/logs/demo/notes.json', 'specs/logs/demo/renamed.json']);

    // The page of a version is the one its transcript gives, whatever line ends a checkout wrote it with.
    const page = DM.page({ ...t, version: 'v10', keptAt: '2026-12-19T10:00:00.000Z' });
    assert.equal(DM.pageState({ root }, 'v10'), 'missing');
    put('v10.md', `${page}\n`);
    assert.equal(DM.pageState({ root }, 'v10'), 'ok');
    put('v10.md', `${page}\n`.replace(/\n/g, '\r\n'));
    assert.equal(DM.pageState({ root }, 'v10'), 'ok');
    put('v10.md', page);
    assert.equal(DM.pageState({ root }, 'v10'), 'edited', 'a file ends with a line break');
    assert.equal(DM.pageState({ root }, 'v9'), 'edited');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
