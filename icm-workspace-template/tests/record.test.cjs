#!/usr/bin/env node
/**
 * What `oracle.cjs record` writes, held to what a spec-only author is told to write (oracle-standard.md §Matching,
 * §Templates, §Prototype recording). A recording and a prediction of one response should differ where the spec is
 * open, not in notation: the interpretation diff of Stage 04 compares the two.
 * Black-box: the real CLI records requests of the notes-service example from the reference build of that example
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

const STANDARD = path.resolve(__dirname, '../specs/.sdd/_config/references/oracle-standard.md');
const HAND_WRITTEN = ['create.json', 'list.json', 'publish.json', 'update.json'];
const V7 = L.idPattern('uuidv7');
const DATETIME = { $type: 'datetime' };

/** The cases of a file as requests: every step without its expectation and its note. */
const requests = data => ({ suite: data.suite, cases: data.cases.map(c => ({ ...c, steps: c.steps.map(({ expect, note, ...rest }) => rest) })) });

/** Record the case files of `sets` ({ name: content }) from the reference build. */
async function record(h, sets) {
  const dir = path.join(h.root, 'specs/changes/oracle/requests');
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, data] of Object.entries(sets)) fs.writeFileSync(path.join(dir, name), JSON.stringify(data));
  const file = path.join(h.root, 'specs/changes/oracle/recorded.json');
  const r = await h.oracle('record', '--target', 'default', '--cases-dir', dir, '--out', file);
  assert.equal(r.code, 0, r.out);
  const byId = new Map(JSON.parse(fs.readFileSync(file, 'utf8')).cases.map(c => [c.id, c]));
  return { file, expect: (id, step) => byId.get(id).steps[step - 1].expect };
}

test('record: the example\'s hand-written cases, recorded from the reference build, state each value as it was written by hand', async () => {
  const h = await prepare({});
  try {
    const cases = path.join(h.root, 'specs/fixtures/cases');
    const rec = await record(h, Object.fromEntries(HAND_WRITTEN.map(f => [f, requests(JSON.parse(fs.readFileSync(path.join(cases, f), 'utf8')))])));

    // a new id inside a string: a pattern, the id as the pattern of its type, the slashes as they are
    assert.deepEqual(rec.expect('NOTE-010', 1).headers.location, { $regex: `^/notes/${V7}$` });
    // a captured id inside a string: the template string, not a pattern
    assert.equal(rec.expect('NOTE-020', 2).headers.location, '/notes/{{noteId}}');
    assert.equal(rec.expect('NOTE-053', 3).body.instance, '/notes/{{noteId}}');
    // values the project declares free (variablePaths) that are neither an id nor a timestamp
    assert.deepEqual(rec.expect('NOTE-053', 3).body.detail, { $type: 'string' });
    assert.deepEqual(rec.expect('NOTE-030', 4).body.pagination, { next_cursor: { $type: 'string' }, has_more: true });
    assert.deepEqual(rec.expect('NOTE-030', 5).body.pagination, { next_cursor: null, has_more: false }, 'a free path frees the value, not its being null');
    // an id is the captured one wherever it is equal; a new one is its type
    assert.deepEqual(rec.expect('NOTE-010', 1).body.id, { $type: 'uuidv7' });
    assert.deepEqual(rec.expect('NOTE-030', 4).body.data.map(n => n.id), ['{{c}}', '{{b}}']);
    // a timestamp equal to the captured created_at: the same thing while nothing was changed (a read, a replay) …
    assert.deepEqual([rec.expect('NOTE-010', 2).body.created_at, rec.expect('NOTE-010', 2).body.updated_at], ['{{created}}', '{{created}}']);
    assert.equal(rec.expect('NOTE-020', 2).headers['idempotent-replay'], 'true');
    assert.equal(rec.expect('NOTE-020', 2).body.updated_at, '{{created}}');
    assert.equal(rec.expect('NOTE-020', 3).body.data[0].updated_at, '{{created}}');
    // … and after a change only as the field it was captured from: updated_at equals it by the clock (ENV-6), not by a rule
    assert.deepEqual([rec.expect('NOTE-053', 2).body.created_at, rec.expect('NOTE-053', 2).body.updated_at], ['{{created}}', DATETIME]);
    assert.deepEqual([rec.expect('NOTE-053', 4).body.created_at, rec.expect('NOTE-053', 4).body.updated_at], ['{{created}}', DATETIME]);

    // Against the cases as they were written by hand: the only gaps are steps that state less by hand (an arrange
    // step that checks its status) than a recording, which always states the full response.
    const diff = await h.oracle('diff-expect', '--a', cases, '--b', rec.file, '--label', 'recorded');
    assert.match(diff.out, /15 case\(s\) compared/, diff.out);
    const gaps = diff.out.split('\n').filter(l => l.startsWith('≠'));
    assert.deepEqual(gaps.filter(l => !/: only B expects /.test(l)), []);
    assert.ok(gaps.length > 0, 'NOTE-037 creates 21 notes and checks only their status');

    // and what was recorded is a set of cases the build it came from passes
    for (const f of HAND_WRITTEN) fs.rmSync(path.join(cases, f));
    fs.copyFileSync(rec.file, path.join(cases, 'recorded.json'));
    const run = await h.oracle('run', '--suite', 'recorded');
    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /15\/15 passed/);

    // The oracle's diary has one line for each of the three: what it worked on, whether that was a selection, and whether all of it was green.
    assert.deepEqual(h.diary().map(l => [l.cmd, l.on, l.filtered, l.cases, l.failing > 0]), [
      ['record', 'default', false, 15, false],
      ['diff-expect', 'recorded', false, 15, true],
      ['run', 'default', true, 15, false],
    ]);
  } finally { await h.close(); }
});

test('record: a timestamp is a captured one only in the same object; a captured value the spec pins is written out; a path names the captured id it carries', async () => {
  const h = await prepare({});
  try {
    const create = (title, key, capture) => ({ http: { method: 'POST', path: '/notes', headers: { 'Idempotency-Key': `{{$uuid:${key}}}` }, body: { title } }, ...(capture ? { capture } : {}) });
    const rec = await record(h, { 'two.json': { suite: 'requests', cases: [{
      id: 'T-001',
      title: 'Predict: POST /notes → POST /notes → GET /notes → GET /notes/{id} → POST /notes',
      derivedFrom: ['SPEC §5.1'],
      steps: [
        create('A', 'k1', { a: 'body.id', created: 'body.created_at', etag: 'headers.etag', title: 'body.title', loc: 'headers.location' }),
        create('B', 'k2'),
        { http: { method: 'GET', path: '/notes' } },
        { http: { method: 'GET', path: '/notes/{{a}}' } },
        create('A', 'k1'),
      ],
    }, {
      id: 'T-002',
      title: 'Predict: POST /notes → POST /notes',
      derivedFrom: ['SPEC §5.1'],
      steps: [
        create('A', 'k1', { loc: 'headers.location' }),
        create('A', 'k1'),
      ],
    }] } });
    const [b, a] = rec.expect('T-001', 3).body.data;
    // B was created in the same step of the granularity as A: its timestamps equal the captured one, and are not it
    assert.deepEqual({ id: b.id, title: b.title, created_at: b.created_at, updated_at: b.updated_at }, { id: { $type: 'uuidv7' }, title: 'B', created_at: DATETIME, updated_at: DATETIME });
    // A: its created_at is the captured field; its updated_at is another field, and a note was created since
    assert.deepEqual({ id: a.id, title: a.title, created_at: a.created_at, updated_at: a.updated_at }, { id: '{{a}}', title: 'A', created_at: '{{created}}', updated_at: DATETIME });
    // the ETag and the title were captured too, and the spec pins both: written out, as a spec-only author writes them
    const read = rec.expect('T-001', 4);
    assert.equal(read.headers.etag, '"v1"');
    assert.equal(read.body.title, 'A');
    assert.equal(read.body.created_at, '{{created}}');
    // a path that carries a captured id names the id, also where the whole path was captured as well …
    const replay = rec.expect('T-001', 5);
    assert.equal(replay.headers['idempotent-replay'], 'true');
    assert.equal(replay.headers.location, '/notes/{{a}}');
    // … and names the captured path only where the id itself was not captured
    assert.deepEqual(rec.expect('T-002', 2).body.id, { $type: 'uuidv7' });
    assert.equal(rec.expect('T-002', 2).headers.location, '{{loc}}');
  } finally { await h.close(); }
});

test('the oracle standard writes an id inside a pattern as the tools do', () => {
  const standard = fs.readFileSync(STANDARD, 'utf8');
  for (const type of L.ID_TYPES) {
    assert.ok(standard.split(/\r?\n/).some(line => line.startsWith(`| \`${type}\``) && line.includes(`| \`${L.idPattern(type)}\` |`)), `§Matching has a row for ${type} with the pattern the tools use`);
  }
  assert.ok(standard.includes(`"location": { "$regex": "^/orders/${V7}$" }`), 'the example case of the standard writes its Location that way');
  assert.ok(!standard.includes('"$regex": "^/orders/[0-9a-f-]{36}$"'), 'and no longer the loose form');
});
