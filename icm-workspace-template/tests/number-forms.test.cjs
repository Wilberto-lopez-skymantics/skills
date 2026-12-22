#!/usr/bin/env node
'use strict';
/**
 * A number in a request body, on a build: however it is written, it counts by its value (profile SER-14, IDEM-3).
 *
 * The notes-service example sends no number in a body, so nothing in it shows how a build reads one that is
 * written `1.0`. tests/reference/ranked-notes.cjs gives a throwaway copy of the example such a member, an integer
 * `rank` from 1 to 5, and the reference build answers for it. Here the cases the generators derive for that copy
 * run against the build, and against the build with one misreading of a number at a time: each misreading must
 * fail the case that states the rule it breaks, at the step that states it, and no other case. The last of them
 * reads the number as the rule says and then answers with the float it made of it: the same case states the
 * answer, and an integer in a response is written in plain digits (SER-15, tests/number-written.test.cjs).
 *
 * The form of a number in a query string needs no copy: the example's `limit` is one (tests/oracle-reference.test.cjs).
 *
 *   node --test tests/number-forms.test.cjs
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const ranked = require('./reference/ranked-notes.cjs');
const reference = require('./reference/notes-service.cjs');

const WRITTEN = 'createNote: "rank" written 1.0 or 1e0 is the integer 1, and under one key the same request (SER-14)';
/**
 * Per misreading: the cases that state the rule it breaks, and where each one fails ("<step> <path>"; in a case
 * that groups the refusals of one operation the step is the start of its note, in double quotes).
 */
const NOTICED = {
  'integer-as-written': { [WRITTEN]: '1 status' },
  'fingerprint-as-written': { [WRITTEN]: '2 status' },
  'long-integer-not-a-number': { [WRITTEN]: '4 body.errors[0].issue' },
  // What it takes for the integer it must then write as one (SER-15): the same case states the answer.
  'float-kept': { [WRITTEN]: '1 body.rank' },
  // That 1.5 is no integer was asked before the profile said how a number is read: the same rule, an older request.
  'fraction-dropped': {
    'createNote: a request the contract does not allow is 422': '""rank" non-integer number" status',
    'updateNote: a request the contract does not allow is 422': '""rank" non-integer number" status',
  },
};

/** { <case id>: "<step number> <path>" } for one row of NOTICED. */
function places(cases, table) {
  const out = {};
  for (const [name, at] of Object.entries(table)) {
    const found = cases.filter(c => c.title.startsWith(name));
    assert.equal(found.length, 1, `${found.length} case(s) named "${name}"`);
    const noted = /^"(.+)" (\S+)$/.exec(at);
    const steps = noted ? found[0].steps.map((s, i) => [i + 1, s.note || '']).filter(([, note]) => note.startsWith(noted[1])) : [];
    if (noted) assert.equal(steps.length, 1, `${steps.length} step(s) of "${name}" noted "${noted[1]}"`);
    out[found[0].id] = noted ? `${steps[0][0]} ${noted[2]}` : at;
  }
  return out;
}

/** One request with the body as the text given: { status, headers, json }. */
function send(base, method, path, { headers = {}, text } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(new URL(path, base), { method, agent: false, headers: { ...(text === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers } }, res => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, json: raw ? JSON.parse(raw) : null }));
    });
    req.on('error', reject);
    req.end(text);
  });
}

test('a number in a request body: the reference build reads it by its value, and each other reading fails a derived case', async t => {
  const variants = Object.keys(ranked.VARIANTS);
  const p = await ranked.prepare(Object.fromEntries(variants.map(name => [name, { variant: name }])));
  t.after(() => p.close());
  const cases = p.cases('generated-profile.json');
  // Every target at once: the instances are apart, and no request of this copy waits (it has no ENV-5 delay).
  const runs = Object.fromEntries(await Promise.all(['default', ...variants].map(async name => [name, await p.oracle('run', '--target', name)])));

  await t.test('the copy declares the member, and the generators derive its case', () => {
    const { Note, NoteCreate, NotePatch } = p.json('specs/contracts/openapi.json').components.schemas;
    assert.deepEqual(ranked.RANK, { type: 'integer', minimum: 1, maximum: 5 }, 'the range the build holds a rank to');
    assert.deepEqual([Note.properties.rank, NoteCreate.properties.rank, NotePatch.properties.rank], [ranked.RANK, ranked.RANK, ranked.RANK]);
    assert.deepEqual([Note.required.includes('rank'), NoteCreate.required.includes('rank'), (NotePatch.required || []).includes('rank')], [true, true, false]);
    assert.match(p.made.profile.out, /^\d+ profile case\(s\), \d+ step\(s\) → specs\/fixtures\/cases\/generated-profile\.json/);
    const written = cases.filter(c => c.title === WRITTEN);
    assert.equal(written.length, 1, cases.map(c => c.title).join('\n'));
    assert.deepEqual(written[0].steps.map(s => [s.http.method, s.http.rawBody !== undefined ? s.http.rawBody : s.http.body && s.http.body.rank, s.expect.status]), [
      ['POST', '{"title":"Alpha title","body":"Alpha body","rank":1.0}', 201],
      ['POST', 1, 201],
      ['POST', '{"title":"Alpha title","body":"Alpha body","rank":1e0}', 201],
      ['POST', 1e20, 422],
      ['GET', undefined, 200],
    ]);
    // The example's own cases make notes without a rank: none of them is in the copy.
    assert.deepEqual(fs.readdirSync(path.join(p.root, 'specs/fixtures/cases')).sort(), ['generated-probes.json', 'generated-profile.json']);
  });

  await t.test('the build with the member answers as the contract of the copy says', async () => {
    const base = p.urls.default;
    const key = () => ({ 'Idempotency-Key': crypto.randomUUID() });
    const made = await send(base, 'POST', '/notes', { headers: key(), text: '{"title":"One","rank":3.0}' });
    assert.deepEqual([made.status, made.json.rank, Object.keys(made.json).includes('rank')], [201, 3, true]);
    const missing = await send(base, 'POST', '/notes', { headers: key(), text: '{"title":"Two"}' });
    assert.deepEqual([missing.status, missing.json.errors], [422, [{ in: 'body', pointer: '/rank', issue: 'required' }]]);
    const refused = await Promise.all(['"3"', '3.5', '0', '6', 'null', 'true'].map(async text => (await send(base, 'POST', '/notes', { headers: key(), text: `{"title":"Three","rank":${text}}` })).json.errors));
    assert.deepEqual(refused.map(errors => errors.map(e => `${e.pointer} ${e.issue}`).join()), ['/rank type', '/rank type', '/rank minimum', '/rank maximum', '/rank type', '/rank type']);
    const patched = await send(base, 'PATCH', `/notes/${made.json.id}`, { headers: { 'If-Match': made.headers.etag }, text: '{"rank":5e0}' });
    assert.deepEqual([patched.status, patched.json.rank, patched.json.title], [200, 5, 'One']);
    // The build of the example itself has no such member: there it is a property the contract does not know.
    const plain = await reference.start({ plain: {} });
    try {
      const unknown = await send(plain.urls.plain, 'POST', '/notes', { headers: key(), text: '{"title":"One","rank":3}' });
      assert.deepEqual([unknown.status, unknown.json.errors], [422, [{ in: 'body', pointer: '/rank', issue: 'additionalProperties' }]]);
    } finally { await plain.close(); }
  });

  await t.test('the reference build passes every derived case', () => {
    const { code, out } = runs.default;
    assert.equal(code, 0, out);
    const report = p.report('run-default');
    assert.deepEqual([report.total, report.passed, report.failed, report.errored], [cases.length, cases.length, 0, 0]);
  });

  await t.test('every misreading names the case that notices it', () => {
    assert.deepEqual(Object.keys(NOTICED).sort(), [...variants].sort());
    assert.deepEqual(Object.keys(reference.RANKED_VARIANTS), variants);
    // None of them is a variant of the example's build: its cases send no number in a body, so none could notice one.
    assert.deepEqual(variants.filter(name => name in reference.VARIANTS), []);
    assert.throws(() => reference.createService({ variant: 'integer-as-written' }), /unknown variant "integer-as-written"/);
  });

  for (const name of variants) {
    await t.test(`${name} fails: ${ranked.VARIANTS[name]}`, () => {
      const { code, out } = runs[name];
      assert.equal(code, 1, out);
      const report = p.report(`run-${name}`);
      const failing = Object.fromEntries(report.results.filter(r => r.status !== 'pass').map(r => [r.id, `${r.failures[0].step} ${r.failures[0].path}`]));
      assert.deepEqual(failing, places(cases, NOTICED[name]), out);
      assert.deepEqual([report.total, report.errored], [cases.length, 0]);
    });
  }
});
