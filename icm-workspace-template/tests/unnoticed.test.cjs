#!/usr/bin/env node
/**
 * Tests for `oracle.cjs unnoticed`: the list of what no case would notice (oracle-standard.md §What no case would
 * notice). The command alters the responses that `oracle.cjs repeat` kept, one thing at a time, and grades each
 * altered copy with the assertion code of `oracle.cjs run`. It sends nothing.
 *
 * Most tests here need no build: they write the kept responses by hand, next to cases that state more or less
 * about them, in a throwaway copy of the notes-service example (whose contract names the operations). The last
 * test keeps real responses, from the reference build of the example (tests/reference/notes-service.cjs); the
 * whole example is held to an empty list in tests/oracle-reference.test.cjs.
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
const { prepare } = require('./reference/harness.cjs');

const TEMPLATE = path.resolve(__dirname, '..');
const ORACLE = path.join(TEMPLATE, 'specs/.sdd/scripts/oracle.cjs');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');
const L = require(path.join(TEMPLATE, 'specs/.sdd/scripts/sdd-lib.cjs'));
const A = require(path.join(TEMPLATE, 'specs/.sdd/scripts/alterations.cjs'));

const scratch = [];
process.on('exit', () => {
  if (process.env.SDD_TEST_KEEP) return;
  for (const dir of scratch) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a locked file: left to the system */ } }
});

/**
 * A copy of the example with `cases` as its only cases and `kept` as the responses a build gave to them:
 * { <case id>: [{ obs, after, kind }] }, one entry per step; `after` holds what the case has captured by then.
 */
function project(cases, kept, { stale = false } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-unnoticed-'));
  scratch.push(base);
  const root = path.join(base, 'notes');
  fs.cpSync(EXAMPLE, path.join(root, 'specs'), { recursive: true });
  const casesDir = path.join(root, 'specs/fixtures/cases');
  for (const f of fs.readdirSync(casesDir)) fs.rmSync(path.join(casesDir, f));
  fs.writeFileSync(path.join(casesDir, 'unit.json'), JSON.stringify({ suite: 'unit', cases }, null, 2));
  const logs = path.join(root, 'specs/logs/oracle');
  fs.mkdirSync(logs, { recursive: true });
  if (kept) {
    fs.writeFileSync(path.join(logs, 'observed-default.json'), JSON.stringify({
      target: 'default',
      lockHash: null,
      fixturesHash: stale ? 'the cases as they were before' : L.hashTree(casesDir),
      observedAt: '2026-01-01T00:00:00.000Z',
      cases: Object.fromEntries(Object.entries(kept).map(([id, steps]) => [id, { gen: { named: [], seq: [] }, steps: steps.map(s => ({ kind: s.kind || 'http', obs: s.obs, after: s.after || {} })) }])),
    }));
  }
  const r = spawnSync(process.execPath, [ORACLE, 'unnoticed', '--root', root], { encoding: 'utf8' });
  const out = r.stdout + r.stderr;
  const diaryFile = path.join(root, 'specs/logs/activity.jsonl');
  return {
    code: r.status,
    out,
    lines: out.split('\n').filter(l => l.startsWith('≈')),
    report: () => JSON.parse(fs.readFileSync(path.join(logs, 'unnoticed-default.json'), 'utf8')),
    /** What the command left in the oracle's diary: one line per report it wrote. */
    diary: () => (fs.existsSync(diaryFile) ? fs.readFileSync(diaryFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []),
  };
}

const V7 = L.idPattern('uuidv7');
const ID = '0193a1b2-c3d4-7e5f-8a6b-0123456789ab';
const ID2 = '0193a1b2-c3d4-7e5f-8a6b-0123456789cd';
const T0 = '2026-01-01T00:00:00.000Z';
const JSON_TYPE = { 'content-type': 'application/json' };

/** How a line ends: the steps that state the value and let another pass, or the steps that receive it and state nothing. */
const loosely = n => `stated loosely in ${n} step(s)`;
const inNone = n => `stated in none of the ${n} step(s) that receive it`;
const NEW_ID = 'another id passes: the id is new in this response, and no step that receives such a response again names it';
const NO_HEADERS = 'headers: no step states them: a contractual header added, left out or changed passes';

/** A note as the build returns it, and the response to its creation. */
const note = (id, title, more = {}) => ({ id, title, body: '', status: 'draft', version: 1, created_at: T0, updated_at: T0, ...more });
const created = (id, title, more = {}) => ({ status: 201, headers: { ...JSON_TYPE, location: `/notes/${id}`, etag: '"v1"', ...more }, body: note(id, title) });
const got = (id, title, more = {}) => ({ status: 200, headers: { ...JSON_TYPE, etag: `"v${more.version || 1}"` }, body: note(id, title, more) });

/** What a case states about them when it states everything the spec pins. */
const newNote = title => ({ id: { $type: 'uuidv7' }, title, body: '', status: 'draft', version: 1, created_at: { $type: 'datetime' }, updated_at: { $type: 'datetime' } });
const sameNote = (title, id = '{{noteId}}', more = {}) => ({ id, title, body: '', status: 'draft', version: 1, created_at: { $type: 'datetime' }, updated_at: { $type: 'datetime' }, ...more });
const createdFully = title => ({ status: 201, headers: { ...JSON_TYPE, location: { $regex: `^/notes/${V7}$` }, etag: '"v1"' }, body: newNote(title) });
const replayedFully = title => ({ status: 201, headers: { ...JSON_TYPE, location: '/notes/{{noteId}}', etag: '"v1"', 'idempotent-replay': 'true' }, body: sameNote(title) });
const gotFully = (title, body = {}) => ({ status: 200, headers: { ...JSON_TYPE, etag: `"v${body.version || 1}"` }, body: sameNote(title, '{{noteId}}', body) });

const post = (title, expect, capture) => ({ http: { method: 'POST', path: '/notes', headers: { 'Idempotency-Key': '{{$uuid:k1}}' }, body: { title } }, ...(capture ? { capture } : {}), expect });
const get = (expect, id = '{{noteId}}') => ({ http: { method: 'GET', path: `/notes/${id}` }, expect });
const oneCase = (id, steps) => ({ id, title: `Case ${id}`, phase: 1, derivedFrom: ['SPEC §5.1'], steps });
const CAPTURE = { noteId: 'body.id' };
const HELD = { noteId: ID };

/** A create and its replay: together they state everything about the response to a create. */
const createAndReplay = id => oneCase(id, [post('a', createdFully('a'), CAPTURE), post('a', replayedFully('a'))]);
const createAndReplayKept = [{ obs: created(ID, 'a'), after: HELD }, { obs: created(ID, 'a', { 'idempotent-replay': 'true' }), after: HELD }];

test('unnoticed: where the cases state everything the spec pins, every alteration is noticed and the free values are left alone', () => {
  const r = project([createAndReplay('X-001')], { 'X-001': createAndReplayKept });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.lines, []);
  assert.match(r.out, /36 alteration\(s\) of the kept responses of 1 case\(s\): 36 noticed, 0 not; 3 value\(s\) left alone as declared free \(SPEC §9, variablePaths\) → specs\/logs\/oracle\/unnoticed-default\.json/);
  const report = r.report();
  assert.equal(report.mode, 'unnoticed');
  assert.equal(report.complete, true);
  assert.deepEqual(report.unnoticed, []);
  // the id of a new note, and the two timestamps: free by SPEC §9 (variablePaths $..id, $..created_at, $..updated_at)
  assert.deepEqual(report.alterations, { tried: 36, noticed: 36, unnoticed: 0, leftAsDeclaredFree: 3 });
  assert.equal(report.observed.file, 'observed-default.json');
  // the report left one line in the oracle's diary: the cases it graded, and no line of the list
  assert.deepEqual(r.diary().map(l => [l.tool, l.cmd, l.on, l.filtered, l.cases, l.failing]), [['oracle', 'unnoticed', 'default', false, 1, 0]]);
});

test('unnoticed: a step is held to what it states, whatever another step states', () => {
  const loose = { ...createdFully('a'), body: { ...newNote('a'), title: { $type: 'string' } } };
  const title = `≈ op:createNote:201  body.title: another value passes — ${loosely(1)}: X-001 step 1 (expects {"$type":"string"})`;
  const alone = project([oneCase('X-001', [post('a', loose)])], { 'X-001': [{ obs: created(ID, 'a') }] });
  assert.equal(alone.code, 0, alone.out);
  assert.deepEqual(alone.lines, [
    // The id of a create is new in its response: the create can state its form, and only a step that holds the id can name it.
    `≈ op:createNote:201  headers.location: ${NEW_ID} — ${inNone(1)}: X-001 step 1 (expects {"$regex":"^/notes/${V7}$"})`,
    title,
  ]);
  assert.match(alone.out, /33 alteration\(s\) of the kept responses of 1 case\(s\): 31 noticed, 2 not;/);
  assert.match(alone.out, /Each line is a place where a second build could answer differently and pass every case\. Stated loosely: state the value in each step the line names\. Stated in no step: state it in one step that receives such a response\./);
  const [location, loosely1] = alone.report().unnoticed;
  assert.deepEqual(loosely1, { group: 'op:createNote:201', where: 'body', kind: 'value', path: 'body.title', says: 'another value passes', stated: true, steps: [{ case: 'X-001', step: 1, path: 'body.title', why: 'expects {"$type":"string"}' }] });
  assert.deepEqual([location.path, location.stated], ['headers.location', false]);

  // Another case states the same kind of response in full. Its replay says which note the Location names; the
  // title that X-001 states by its type stays on the list: in that step another title passes.
  const beside = project([oneCase('X-001', [post('a', loose)]), createAndReplay('X-002')], { 'X-001': [{ obs: created(ID2, 'a') }], 'X-002': createAndReplayKept });
  assert.deepEqual(beside.lines, [title]);
  assert.match(beside.out, /of the kept responses of 2 case\(s\): 35 noticed, 1 not;/);

  // An id the case wrote itself is not new: a pattern in its place is a value stated loosely.
  const missing = '0190a000-0000-7000-8000-00000000ffff';
  const notFound = instance => get({ status: 404, body: { title: 'Not Found', instance } }, missing);
  const kept = [{ obs: { status: 404, headers: {}, body: { title: 'Not Found', instance: `/notes/${missing}` } } }];
  const written = project([oneCase('X-001', [notFound({ $regex: `^/notes/${V7}$` })]), oneCase('X-002', [notFound(`/notes/${missing}`)])], { 'X-001': kept, 'X-002': kept });
  assert.deepEqual(written.lines.filter(l => l.includes('body')), [`≈ op:getNote:404  body.instance: another value passes — ${loosely(1)}: X-001 step 1 (expects {"$regex":"^/notes/${V7}$"})`]);
});

test('unnoticed: what a step leaves unstated is listed once, unless another step of the same kind of response states it', () => {
  // status only: nothing about the headers, nothing about the body
  const bare = oneCase('X-001', [post('a', { status: 201 })]);
  const alone = project([bare], { 'X-001': [{ obs: created(ID, 'a') }] });
  assert.deepEqual(alone.lines, [
    `≈ op:createNote:201  ${NO_HEADERS} [9 alterations] — ${inNone(1)}: X-001 step 1 (headers not stated)`,
    `≈ op:createNote:201  body: can be left out: no step checks anything in it [20 alterations] — ${inNone(1)}: X-001 step 1 (body not stated)`,
  ]);
  assert.match(alone.out, /29 not \(2 line\(s\) above\)/);
  assert.deepEqual(alone.diary().map(l => [l.cmd, l.cases, l.failing]), [['unnoticed', 1, 2]], 'the diary counts the lines of the list');
  assert.deepEqual(alone.report().unnoticed.map(e => [e.path, e.stated, e.covers]), [['headers', false, 9], ['body', false, 20]]);
  // an arrange step beside a case that states that kind of response: nothing to list
  const arranged = project([bare, createAndReplay('X-002')], { 'X-001': [{ obs: created(ID2, 'a') }], 'X-002': createAndReplayKept });
  assert.deepEqual(arranged.lines, []);

  // the same step with a capture: `run` fails a case whose capture finds nothing, so the id has to be there
  const capturing = project([oneCase('X-001', [post('a', { status: 201 }, CAPTURE)])], { 'X-001': [{ obs: created(ID, 'a'), after: HELD }] });
  assert.deepEqual(capturing.lines.filter(l => l.includes('  body')), [
    `≈ op:createNote:201  body: no step states it: only what a capture reads has to be there [18 alterations] — ${inNone(1)}: X-001 step 1 (body not stated)`,
  ]);

  // bodyMatch subset: the fields it names are held, the others and any unknown field are not
  const part = oneCase('X-001', [post('a', { ...createdFully('a'), bodyMatch: 'subset', body: { title: 'a', status: 'draft' } })]);
  const subset = project([part], { 'X-001': [{ obs: created(ID, 'a') }] });
  assert.deepEqual(subset.lines.filter(l => l.includes('  body')), [
    `≈ op:createNote:201  body: only part of it is stated (bodyMatch: subset): an unknown field passes, and any change of id, body, version, created_at, updated_at passes [13 alterations] — ${inNone(1)}: X-001 step 1 (bodyMatch: subset)`,
  ]);
  // "use it only when another case pins the full shape of the same response type" (oracle-standard.md §Matching)
  const pinned = project([part, createAndReplay('X-002')], { 'X-001': [{ obs: created(ID2, 'a') }], 'X-002': createAndReplayKept });
  assert.deepEqual(pinned.lines, []);
});

test('unnoticed: the value of an id or a moment is free; which note a response names, and a moment nothing changed, are not', () => {
  const capture = { noteId: 'body.id', created: 'body.created_at' };
  const held = { noteId: ID, created: T0 };
  const read = body => [post('a', createdFully('a'), capture), post('a', { ...replayedFully('a'), body: sameNote('a', '{{noteId}}', { created_at: '{{created}}' }) }), get(gotFully('a', body))];
  const kept = { 'X-001': [{ obs: created(ID, 'a'), after: held }, { obs: created(ID, 'a', { 'idempotent-replay': 'true' }), after: held }, { obs: got(ID, 'a'), after: held }] };
  // the read states the form of the id, as the create must: any note's id passes
  const byForm = project([oneCase('X-001', read({ id: { $type: 'uuidv7' }, created_at: '{{created}}' }))], kept);
  assert.deepEqual(byForm.lines, [`≈ op:getNote:200  body.id: another id passes, where the response returns one that a step captured — ${loosely(1)}: X-001 step 3 (expects {"$type":"uuidv7"})`]);
  // the read states the form of created_at, of the note whose created_at a step captured, with nothing sent since that could change it
  const moment = project([oneCase('X-001', read({}))], kept);
  assert.deepEqual(moment.lines, [`≈ op:getNote:200  body.created_at: another moment passes, where the response returns one that a step captured and nothing has changed since — ${loosely(1)}: X-001 step 3 (expects {"$type":"datetime"})`]);
  // both named: nothing. Left alone: the id and the two moments of the create, where they are new, and the
  // updated_at of the read, which no step captured.
  const byName = project([oneCase('X-001', read({ created_at: '{{created}}' }))], kept);
  assert.deepEqual(byName.lines, []);
  assert.match(byName.out, /0 not; 4 value\(s\) left alone as declared free/);

  // After a request that can change the note, the tool cannot tell a moment the spec holds still from one that only
  // came out the same (ENV-6 truncates timestamps): it leaves both alone.
  const patch = { http: { method: 'PATCH', path: '/notes/{{noteId}}', headers: { 'If-Match': '"v1"' }, body: { title: 'b' } }, expect: gotFully('b', { version: 2, created_at: '{{created}}' }) };
  const after = project([oneCase('X-001', [post('a', createdFully('a'), capture), patch, get(gotFully('b', { version: 2 }))])], {
    'X-001': [{ obs: created(ID, 'a'), after: held }, { obs: got(ID, 'b', { version: 2 }), after: held }, { obs: got(ID, 'b', { version: 2 }), after: held }],
  });
  assert.deepEqual(after.lines.filter(l => l.includes('created_at')), []);
});

test('unnoticed: items that can change places, a matcher that stands for a whole list, a status that is one of several, a header matched by its type', () => {
  const item = { id: { $type: 'uuidv7' }, title: { $type: 'string' }, body: '', status: 'draft', version: 1, created_at: { $type: 'datetime' }, updated_at: { $type: 'datetime' } };
  const list = items => ({ status: 200, headers: JSON_TYPE, body: { data: items, pagination: { next_cursor: null, has_more: false } } });
  const kept = { 'X-001': [{ obs: list([note(ID2, 'b'), note(ID, 'a')]) }] };
  const listed = project([oneCase('X-001', [{ http: { method: 'GET', path: '/notes' }, expect: list([item, item]) }])], kept);
  assert.deepEqual(listed.lines, [
    `≈ op:listNotes:200  body.data: two of its items can change places — ${loosely(1)}: X-001 step 1 (expects ${JSON.stringify([item, item]).slice(0, 87)}...)`,
    `≈ op:listNotes:200  body.data[*].title: another value passes — ${loosely(1)}: X-001 step 1 (expects {"$type":"string"})`,
  ]);

  const anyArray = project([oneCase('X-001', [{ http: { method: 'GET', path: '/notes' }, expect: list({ $type: 'array' }) }])], kept);
  assert.deepEqual(anyArray.lines, [`≈ op:listNotes:200  body.data: only its form is stated: nothing in it is checked [22 alterations] — ${loosely(1)}: X-001 step 1 (expects {"$type":"array"})`]);
  assert.match(anyArray.out, /22 not \(1 line\(s\) above\)/);

  const either = project([oneCase('X-001', [post('a', { ...createdFully('a'), status: { $oneOf: [201, 409] }, headers: { ...JSON_TYPE, location: { $regex: `^/notes/${V7}$` }, etag: { $type: 'string' } } })])], { 'X-001': [{ obs: created(ID, 'a') }] });
  assert.ok(either.lines.includes(`≈ op:createNote:201  status: 409 passes as well — ${loosely(1)}: X-001 step 1 (expects {"$oneOf":[201,409]})`), either.out);
  assert.ok(either.lines.includes(`≈ op:createNote:201  headers.etag: another value passes — ${loosely(1)}: X-001 step 1 (expects {"$type":"string"})`), either.out);
  assert.ok(!either.lines.some(l => /status: 4(00|15|22) passes/.test(l)), either.out);
});

test('unnoticed: a matcher that admits several values is tried with the values it admits', () => {
  // a $oneOf: another value of the same form is none of its alternatives; the other alternative is
  const loose = body => ({ ...createdFully('a'), body: { ...newNote('a'), ...body } });
  const status = `≈ op:createNote:201  body.status: another value passes — ${loosely(1)}: X-001 step 1 (expects {"$oneOf":["draft","published"]})`;
  const oneOf = project([oneCase('X-001', [post('a', loose({ status: { $oneOf: ['draft', 'published'] } }))])], { 'X-001': [{ obs: created(ID, 'a') }] });
  assert.ok(oneOf.lines.includes(status), oneOf.out);

  // one of two notes: the alternatives are templates, read as `oracle run` reads them
  const second = { http: { method: 'POST', path: '/notes', headers: { 'Idempotency-Key': '{{$uuid:k2}}' }, body: { title: 'b' } }, capture: { other: 'body.id' }, expect: createdFully('b') };
  const either = get({ status: 200, headers: { ...JSON_TYPE, etag: '"v1"' }, body: sameNote('a', { $oneOf: ['{{noteId}}', '{{other}}'] }) });
  const both = { noteId: ID, other: ID2 };
  const twoNotes = project([oneCase('X-001', [post('a', createdFully('a'), CAPTURE), second, either])], { 'X-001': [{ obs: created(ID, 'a'), after: HELD }, { obs: created(ID2, 'b'), after: both }, { obs: got(ID, 'a'), after: both }] });
  assert.ok(twoNotes.lines.includes(`≈ op:getNote:200  body.id: another id passes, where the response returns one that a step captured — ${loosely(1)}: X-001 step 3 (expects {"$oneOf":["{{noteId}}","{{other}}"]})`), twoNotes.out);

  // a pattern that fixes the place where a string is changed first
  const pattern = project([oneCase('X-001', [post('v12-final', { ...createdFully('v12-final'), body: { ...newNote('v12-final'), title: { $regex: '^v[0-9]+-final$' } } })])], { 'X-001': [{ obs: created(ID, 'v12-final') }] });
  assert.ok(pattern.lines.includes(`≈ op:createNote:201  body.title: another value passes — ${loosely(1)}: X-001 step 1 (expects {"$regex":"^v[0-9]+-final$"})`), pattern.out);
});

test('unnoticed: concurrent responses, the rows of a query and what a command printed are altered as a response is', () => {
  const both = { status: 201, body: { ...newNote('a'), title: { $type: 'string' } } };
  const request = title => ({ method: 'POST', path: '/notes', body: { title } });
  const printed = { $regex: `^created ${V7}\\n$` };
  const r = project([
    oneCase('X-001', [{ parallel: [request('a'), request('b')], expect: { responses: [both, both] } }]),
    oneCase('X-002', [{ query: { sql: 'select title,  version from notes' }, expect: { rows: [{ title: { $any: true }, version: 1 }] } }]),
    oneCase('X-003', [{ run: { cmd: 'notes', args: ['count', '--json'] }, expect: { exitCode: 0, stdoutJson: { count: { $type: 'integer' }, unit: 'notes' } } }]),
    oneCase('X-004', [{ run: { cmd: 'notes', args: ['create', 'a'] }, expect: { exitCode: 0, stdout: printed } }]),
  ], {
    'X-001': [{ kind: 'parallel', obs: { responses: [created(ID, 'a'), created(ID2, 'b')] } }],
    'X-002': [{ kind: 'query', obs: { rows: [{ title: 'a', version: 1 }] } }],
    'X-003': [{ kind: 'run', obs: { exitCode: 0, stdout: '{"count":2,"unit":"notes"}\n', stderr: '', stdoutJson: { count: 2, unit: 'notes' } } }],
    'X-004': [{ kind: 'run', obs: { exitCode: 0, stdout: `created ${ID}\n`, stderr: '' } }],
  });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.lines, [
    `≈ op:createNote:201  ${NO_HEADERS} [9 alterations] — ${inNone(1)}: X-001 step 1 (headers not stated)`,
    `≈ op:createNote:201  body.title: another value passes — ${loosely(1)}: X-001 step 1 (expects {"$type":"string"})`,
    `≈ query select title, version from notes  rows[*].title: can be null; another value passes [2 alterations] — ${loosely(1)}: X-002 step 1 (expects {"$any":true})`,
    `≈ run notes count --json → exit 0  stdoutJson.count: another value passes — ${loosely(1)}: X-003 step 1 (expects {"$type":"integer"})`,
    // a text that carries a new id: its form is all a step can state, as for the Location of a create
    `≈ run notes create a → exit 0  stdout: ${NEW_ID} — ${inNone(1)}: X-004 step 1 (expects ${JSON.stringify(printed).slice(0, 87)}...)`,
  ]);
  // a step is named once, at the first place where it received the altered value
  assert.deepEqual(r.report().unnoticed[1].steps, [{ case: 'X-001', step: 1, path: 'responses[0].body.title', why: 'expects {"$type":"string"}' }]);
});

test('unnoticed: it says which cases it could not grade against kept responses, and that the list is then incomplete', () => {
  const full = createAndReplay('X-001');
  const none = project([full], null);
  assert.equal(none.code, 2);
  assert.match(none.out, /no kept responses of target "default": specs\/logs\/oracle\/observed-default\.json does not exist\. node specs\/\.sdd\/scripts\/oracle\.cjs repeat keeps what the build answers/);

  // the build answered something this case does not accept: there is nothing to alter in a response that fails
  const failing = project([full, createAndReplay('X-002')], { 'X-001': [{ obs: created(ID, 'other'), after: HELD }, createAndReplayKept[1]], 'X-002': createAndReplayKept });
  assert.equal(failing.code, 0, failing.out);
  assert.match(failing.out, /! X-001: its kept responses do not pass it \(step 1 body\.title: value mismatch\)/);
  assert.match(failing.out, /Incomplete: the cases marked ! were not altered\. Their own steps are not on the list, and what a line says no step states may be stated by one of them\./);
  assert.equal(failing.report().complete, false);
  assert.deepEqual(failing.report().cases, { graded: 1, withoutResponses: [], skipped: [{ case: 'X-001', reason: 'its kept responses do not pass it (step 1 body.title: value mismatch)' }] });

  // a case the kept run did not cover (a filtered repeat), and a kept file from before the cases changed
  const partial = project([full, createAndReplay('X-002')], { 'X-001': createAndReplayKept });
  assert.match(partial.out, /! 1 graded case\(s\) have no kept responses: X-002/);
  assert.equal(partial.report().complete, false);
  const stale = project([full], { 'X-001': createAndReplayKept }, { stale: true });
  assert.equal(stale.code, 1, stale.out);
  assert.match(stale.out, /! X-001: the cases changed since its responses were kept, and that file does not say which requests they answer/);
  assert.match(stale.out, /No case could be graded against the kept responses/);
});

test('unnoticed: another value of the same form is the wrong value that is hardest to notice', () => {
  assert.equal(A.otherString(ID), '0193a1b2-c3d4-7e5f-8a6b-0123456789aa');
  assert.ok(L.TYPE_PATTERNS.uuidv7.test(A.otherString(ID)));
  assert.equal(A.otherString(`/notes/${ID}/publish`), '/notes/0193a1b2-c3d4-7e5f-8a6b-0123456789aa/publish');
  assert.equal(A.otherString(T0), '2026-01-01T00:00:00.001Z');
  assert.ok(L.TYPE_PATTERNS.datetime.test(A.otherString(T0)));
  assert.equal(A.otherString('2026-01-01T00:00:09+02:00'), '2026-01-01T00:00:00+02:00');
  assert.equal(A.otherString('draft'), 'drafa');
  assert.equal(A.otherString('"v1"'), '"v0"');
  assert.equal(A.otherString(''), 'x');
  assert.deepEqual([A.otherValue(1), A.otherValue(true), A.otherValue(null), A.otherValue(2 ** 60)], [2, false, 'x', -(2 ** 60)]);
  // more places to change, for a pattern that fixes the first one; an id or a timestamp has one other value worth trying
  assert.deepEqual(A.otherStrings('v12-final'), ['v12-finaa', 'v10-final', 'v02-final', 'a12-final']);
  assert.deepEqual([A.otherStrings(ID).length, A.otherStrings(T0).length, A.otherStrings('')], [1, 1, ['x']]);
  const others = A.alternatives({ status: { $oneOf: [201, 409] }, body: { state: { $oneOf: ['a', 'b', { $type: 'string' }] }, items: [{ n: { $oneOf: [1, null] } }] } });
  assert.deepEqual([others(201), others('a'), others(null), others('c'), others({})], [[409], ['b'], [1], [], []]);
  // what an expectation holds an altered value against, and whether it states that part of the response at all
  const expect = { status: 200, bodyMatch: 'subset', body: { title: 'a', tags: { $type: 'array' } } };
  assert.deepEqual(A.heldAgainst(expect, { where: 'header', name: 'etag' }), { why: 'headers not stated', at: null, stated: false });
  assert.deepEqual(A.heldAgainst(expect, { where: 'body', kind: 'value', tokens: ['version'] }), { why: 'bodyMatch: subset, and the field is not named', at: null, stated: false });
  assert.deepEqual(A.heldAgainst(expect, { where: 'body', kind: 'value', tokens: ['tags', 0, 'name'] }), { why: 'expects {"$type":"array"}', at: 'body.tags', stated: true });
  assert.deepEqual(A.heldAgainst(expect, { where: 'status', kind: 'value' }), { why: 'expects 200', at: 'status', stated: true });
});

test('unnoticed: with responses that repeat kept, an expectation may change without a new run, a request may not', async () => {
  const h = await prepare({});
  try {
    const repeat = await h.oracle('repeat', '--case', 'NOTE-010');
    assert.equal(repeat.code, 0, repeat.out);
    const marks = out => out.split('\n').filter(l => /^[≈!]/.test(l)).map(l => l.split(' — ')[0]);
    const all = await h.oracle('unnoticed');
    assert.equal(all.code, 0, all.out);
    assert.match(all.out, /! 63 graded case\(s\) have no kept responses: /);
    assert.match(all.out, /Incomplete: the cases marked ! were not altered\..* keep their responses \(oracle\.cjs repeat, unfiltered\), then this again\./);

    // The case alone, as it is: nothing is sent again. Without the case that replays a create, nothing says which
    // note the Location of a create names.
    const cases = path.join(h.root, 'specs/fixtures/cases');
    const create = JSON.parse(fs.readFileSync(path.join(cases, 'create.json'), 'utf8'));
    const only = create.cases.filter(c => c.id === 'NOTE-010');
    for (const f of fs.readdirSync(cases)) fs.rmSync(path.join(cases, f));
    const write = () => fs.writeFileSync(path.join(cases, 'create.json'), JSON.stringify({ ...create, cases: only }, null, 2));
    write();
    const one = await h.oracle('unnoticed');
    assert.equal(one.code, 0, one.out);
    assert.match(one.out, /of the kept responses of 1 case\(s\)/);
    assert.deepEqual(marks(one.out), [`≈ op:createNote:201  headers.location: ${NEW_ID}`]);
    assert.equal(JSON.parse(fs.readFileSync(path.join(h.root, 'specs/logs/oracle/unnoticed-default.json'), 'utf8')).complete, true);

    // An expectation made looser: the kept responses still answer the same requests, and the list says what it lost.
    only[0].steps[1].expect.body.title = { $type: 'string' };
    write();
    const looser = await h.oracle('unnoticed');
    assert.deepEqual(marks(looser.out), [`≈ op:createNote:201  headers.location: ${NEW_ID}`, '≈ op:getNote:200  body.title: another value passes']);

    // Another request: the kept responses answered something else.
    only[0].steps[0].http.body.title = 'Something else';
    write();
    const changed = await h.oracle('unnoticed');
    assert.equal(changed.code, 1, changed.out);
    assert.match(changed.out, /! NOTE-010: its requests changed since its responses were kept/);
    assert.match(changed.out, /No case could be graded against the kept responses/);
  } finally { await h.close(); }
});
