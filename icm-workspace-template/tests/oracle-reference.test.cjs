#!/usr/bin/env node
/**
 * The grader, graded. The notes-service example's oracle runs against a reference build of that example and
 * against copies of it that each get one thing wrong (tests/reference/notes-service.cjs):
 *   - the reference build passes every case;
 *   - two instances that differ only in what the spec leaves free cannot be told apart, over every case and probe;
 *   - every broken variant fails the case that pins the rule it breaks, at the step and field named below;
 *   - `oracle diff` names the difference between the reference and a broken variant, and none where there is none;
 *   - `oracle repeat` finds nothing when it observes the reference build twice, and names what it is there to
 *     find: a value that varies without being declared, a reset that leaves state behind, and a build that no
 *     longer answers as it did when it was certified.
 * Black-box: the real oracle CLI, over HTTP, against instances that run in this process.
 *
 *   node --test tests/*.test.cjs
 *   node tests/reference/harness.cjs matrix     which case notices which defect, after adding a case or a variant
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { VARIANTS } = require('./reference/notes-service.cjs');
const { prepare } = require('./reference/harness.cjs');
const L = require('../specs/.sdd/scripts/sdd-lib.cjs');

/**
 * Per broken variant: the cases that pin the rule it breaks, and where each one fails ("<step> <path>").
 * A variant that fails many cases lists the ones written for that rule.
 *
 * A case is named by its id where it is written by hand (NOTE-010), and by the start of its title where the
 * generator derives it: a generated id is a position in the generator's output. A step is a number; in a case that
 * groups the probes of one operation it is the start of the step's note, in double quotes, since the probe list grows
 * (the note may hold double quotes of its own: the last one closes it).
 * A case that pins the rule next to the one a variant breaks says 'pass': the variant runs it and must not fail it.
 */
const NOTICED = {
  // representation
  'no-nfc': { 'NOTE-025': '1 status', 'createNote: "title" is normalized': '3 body.title', 'createNote: "body" is normalized': '3 body.body' },
  'utf16-length': { 'NOTE-019': '1 status', 'createNote: "title" is normalized': '5 status', 'createNote: "body" is normalized': '5 status' },
  'max-length-exclusive': { 'NOTE-019': '1 status', 'NOTE-025': '1 status', 'createNote: "title" is normalized': '4 status', 'createNote: "body" is normalized': '4 status' },
  'trim-title': { 'NOTE-012': '1 body.title', 'createNote: "title" is normalized': '1 body.title' },
  'blank-title-rejected': { 'NOTE-012': '2 status', 'createNote: "title" is normalized': '2 status' },
  'body-null': { 'NOTE-011': '1 body.body', 'createNote: an omitted "body" takes its declared default': '1 body.body' },
  'extra-field': { 'NOTE-010': '1 body.deleted_at', 'createNote: a created resource is returned in full': '1 body.deleted_at' },
  // validation and evaluation order
  'first-violation-only': { 'createNote: a request the contract does not allow': '"two violations at once" body.errors' },
  'violations-unsorted': { 'createNote: a request the contract does not allow': '"two violations at once" body.errors[0].pointer' },
  'unknown-query-ignored': { 'getHealth: a request the contract does not allow': '"unknown query parameter (SER-8)" status', 'listNotes: a request the contract does not allow': '"unknown query parameter (SER-8)" status', 'createNote: a request the contract does not allow': '"unknown query parameter (SER-8)" status', 'getNote: a request the contract does not allow': '"unknown query parameter (SER-8)" status', 'updateNote: a request the contract does not allow': '"unknown query parameter (SER-8)" status', 'deleteNote: a request the contract does not allow': '"unknown query parameter (SER-8)" status', 'publishNote: a request the contract does not allow': '"unknown query parameter (SER-8)" status' },
  'unknown-property-ignored': { 'createNote: a request the contract does not allow': '"unknown extra property" status', 'updateNote: a request the contract does not allow': '"unknown extra property" status' },
  'non-object-body-crash': { 'createNote: a request the contract does not allow': '"a body that is an array" status', 'updateNote: a request the contract does not allow': '"a body that is an array" status' },
  'enum-case-insensitive': { 'listNotes: "status" keeps the items': '7 status' },
  'parse-before-media-type': { 'createNote: the content type is checked first': '"non-JSON content type" status', 'updateNote: the content type is checked first': '"non-JSON content type" status' },
  'lookup-before-validation': { 'getNote: a request the contract does not allow': '"unknown query parameter on an id that names nothing" status', 'updateNote: a request the contract does not allow': '"unknown query parameter on an id that names nothing" status', 'deleteNote: a request the contract does not allow': '"unknown query parameter on an id that names nothing" status', 'publishNote: a request the contract does not allow': '"unknown query parameter on an id that names nothing" status' },
  'precondition-before-lookup': { 'updateNote: the resource is looked up before its preconditions': '"missing If-Match on a nonexistent resource" status', 'deleteNote: the resource is looked up before its preconditions': '"missing If-Match on a nonexistent resource" status' },
  'state-before-precondition': { 'publishNote: note.publish on a published': '4 status', 'NOTE-067': '3 status' },
  'empty-header-present': { 'createNote: a request the contract does not allow': '"empty Idempotency-Key" body.errors[0].issue', 'publishNote: a request the contract does not allow': '"empty Idempotency-Key" body.errors[0].issue', 'updateNote: the resource is looked up before its preconditions': '"empty If-Match" status', 'deleteNote: the resource is looked up before its preconditions': '"empty If-Match" status' },
  'trailing-slash': { '/healthz: a trailing slash is 404': '1 status', '/notes: a trailing slash is 404': '1 status' },
  'method-404': { '/healthz: a trailing slash is 404': '2 status', '/notes: a trailing slash is 404': '2 status', '/notes/{id}: a trailing slash is 404': '2 status', '/notes/{id}/publish: a trailing slash is 404': '1 status' },
  'allow-unsorted': { '/notes/{id}: a trailing slash is 404': '2 headers.allow' },
  'problem-as-json': { 'A path the contract does not declare': '1 headers.content-type' },
  'wrong-title': { 'A path the contract does not declare': '1 body.title' },
  'instance-with-query': { 'listNotes: a request the contract does not allow': '"limit=0" body.instance' },
  // idempotency
  'key-optional-on-publish': { 'publishNote: a request the contract does not allow': '"missing Idempotency-Key" status' },
  'uppercase-key-accepted': { 'createNote: a request the contract does not allow': '"an Idempotency-Key in upper case" status', 'publishNote: a request the contract does not allow': '"an Idempotency-Key in upper case" status' },
  'replay-runs-again': { 'NOTE-020': '2 headers.location', 'createNote: a request repeated with its key': '2 headers.location', 'publishNote: a request repeated with its key': '3 status', 'publishNote: a stored error is replayed': '4 status' },
  'replay-unmarked': { 'NOTE-020': '2 headers.idempotent-replay', 'createNote: a request repeated with its key': '2 headers.idempotent-replay', 'publishNote: a request repeated with its key': '3 headers.idempotent-replay', 'publishNote: a stored error is replayed': '4 headers.idempotent-replay' },
  'errors-not-stored': { 'publishNote: a stored error is replayed': '4 status' },
  'mismatch-ignored': { 'createNote: a key reused with another body': '2 status', 'createNote: an omitted "body" takes its declared default': '2 status', 'createNote: "title" sent decomposed is stored composed': '3 status', 'publishNote: a key already used by createNote': '2 status', 'createNote: two different bodies with one key': '1 responses' },
  'key-per-path': { 'publishNote: a key already used by createNote': '2 status' },
  // two readings of one sentence, each noticed by a case of its own: neither case fails on the other reading
  'fingerprint-after-defaults': { 'createNote: an omitted "body" takes its declared default': '2 status', 'createNote: two different bodies with one key': '1 responses', 'createNote: "title" sent decomposed is stored composed': 'pass' },
  'fingerprint-after-normalization': { 'createNote: "title" sent decomposed is stored composed': '3 status', 'createNote: an omitted "body" takes its declared default': 'pass', 'createNote: two different bodies with one key': 'pass' },
  'in-flight-waits': { 'createNote: the same request twice at the same time': '1 responses' },
  'in-flight-before-mismatch': { 'createNote: two different bodies with one key': '1 responses' },
  'no-retry-after': { 'createNote: the same request twice at the same time': '1 responses' },
  // optimistic concurrency and headers
  'last-write-wins': { 'updateNote: any If-Match other than the current strong tag': '2 status', 'deleteNote: any If-Match other than the current strong tag': '2 status', 'updateNote: the same update twice at the same time': '2 responses' },
  'weak-etag-accepted': { 'updateNote: any If-Match other than the current strong tag': '3 status', 'deleteNote: any If-Match other than the current strong tag': '3 status' },
  'wildcard-etag-accepted': { 'updateNote: any If-Match other than the current strong tag': '4 status', 'deleteNote: any If-Match other than the current strong tag': '4 status' },
  'unquoted-etag-accepted': { 'updateNote: any If-Match other than the current strong tag': '5 status', 'deleteNote: any If-Match other than the current strong tag': '5 status' },
  'etag-list-accepted': { 'updateNote: any If-Match other than the current strong tag': '6 status', 'deleteNote: any If-Match other than the current strong tag': '6 status' },
  'publish-ignores-if-match': { 'publishNote: an If-Match sent with an action': '2 status', 'NOTE-065': '2 status' },
  'no-etag': { 'NOTE-010': '1 headers.etag', 'createNote: a created resource is returned in full': '1 headers.etag' },
  'etag-on-list': { 'listNotes: an empty collection': '1 headers.etag' },
  'no-location': { 'NOTE-010': '1 headers.location', 'createNote: a created resource is returned in full': '1 headers.location' },
  'absolute-location': { 'NOTE-010': '1 headers.location', 'createNote: a created resource is returned in full': '1 headers.location' },
  // a contractual header where no rule puts one: the step states its headers, and this one is not among them
  'location-on-update': { 'NOTE-050': '2 headers.location', 'updateNote: a patch changes the members it names': '2 headers.location', 'publishNote: note.publish moves a draft': '2 headers.location' },
  'allow-on-404': { 'getNote: an id that names no resource is 404': '1 headers.allow', 'publishNote: an id that names no resource is 404': '1 headers.allow' },
  // lifecycle
  'publish-twice': { 'publishNote: note.publish on a published': '3 status' },
  'publish-no-bump': { 'publishNote: note.publish moves a draft': '2 headers.etag' },
  'stray-body-rejected': { 'publishNote: a body sent to an operation that declares none': '2 status' },
  'edit-published': { 'NOTE-053': '3 status' },
  'empty-patch-no-bump': { 'NOTE-059': '2 headers.etag', 'updateNote: an empty patch': '2 headers.etag' },
  'patch-replaces': { 'NOTE-050': '2 body.body', 'updateNote: a patch changes the members it names': '2 body.body' },
  'delete-200': { 'NOTE-070': '2 status', 'deleteNote: delete answers 204': '2 status' },
  'delete-keeps': { 'NOTE-070': '3 status', 'deleteNote: delete answers 204': '3 status' },
  'delete-published-refused': { 'NOTE-069': '3 status' },
  // pagination
  'no-tiebreak': { 'NOTE-030': '4 body.data[0].id', 'listNotes: pages are newest first': '4 body.data[0].id' },
  'no-lookahead': { 'listNotes: pages are newest first': '6 body.pagination.next_cursor' },
  'cursor-inclusive': { 'NOTE-030': '5 body.data', 'listNotes: pages are newest first': '5 body.data[0].id' },
  'cursor-bound-to-filter': { 'listNotes: a cursor holds only a position': '5 status' },
  'cursor-not-checked': { 'listNotes: a request the contract does not allow': '"invalid cursor" status' },
  'clamp-limit': { 'listNotes: a request the contract does not allow': '"limit=0" status' },
  'default-limit-10': { 'NOTE-037': '22 body.data', 'listNotes: without limit a page holds': '22 body.data' },
  'filter-ignored': { 'listNotes: a cursor holds only a position': '6 body.data', 'listNotes: "status" keeps the items': '4 body.data' },
  // the form of a number in the query (SER-14): the forms that are no number, and the leading zero that changes nothing
  'limit-by-value': { 'listNotes: a number in the query is plain digits': '"query "limit" written "20.0"" status', 'listNotes: a limit written with a leading zero': 'pass' },
  'limit-any-digits': { 'listNotes: a number in the query is plain digits': '"query "limit" written "+20"" status', 'listNotes: a limit written with a leading zero': 'pass' },
  'empty-limit-absent': { 'listNotes: a number in the query is plain digits': '"query "limit" written "", empty" status', 'listNotes: a limit written with a leading zero': 'pass' },
  'long-limit-not-a-number': { 'listNotes: a number in the query is plain digits': '"query "limit" written with 21 digits" body.errors[0].issue', 'listNotes: a limit written with a leading zero': 'pass' },
  'limit-octal': { 'listNotes: a limit written with a leading zero': '5 status', 'listNotes: a number in the query is plain digits': 'pass' },
  'limit-no-leading-zero': { 'listNotes: a limit written with a leading zero': '4 status', 'listNotes: a number in the query is plain digits': 'pass' },
  // the form of a number in a response (SER-15): every step that states a version holds it; a problem states none
  'version-as-float': {
    'NOTE-010': '1 body.version',
    'createNote: a created resource is returned in full': '1 body.version',
    'publishNote: note.publish moves a draft resource to published': '2 body.version',
    'listNotes: pages are newest first': '4 body.data[0].version',
    'listNotes: a number in the query is plain digits': 'pass',
  },
};

/** Reference against variant, one case: a divergence `oracle diff` must report, one per kind of difference. */
const DIFFERS = [
  ['publish-twice', 'publishNote: note.publish on a published', { step: 3, where: 'status', path: 'status', reason: 'status differs' }],
  ['allow-unsorted', '/notes/{id}: a trailing slash is 404', { step: 2, where: 'header', path: 'allow', reason: 'header differs' }],
  ['problem-as-json', 'A path the contract does not declare', { step: 1, where: 'header', path: 'content-type', reason: 'header differs' }],
  ['etag-on-list', 'listNotes: an empty collection', { step: 1, where: 'header', path: 'etag', reason: 'header only in B' }],
  // the case declares the value of Location variable, not its presence
  ['no-location', 'NOTE-010', { step: 1, where: 'header', path: 'location', reason: 'header only in A' }],
  ['extra-field', 'NOTE-010', { step: 1, where: 'body', path: '$.deleted_at', reason: 'property only in B' }],
  ['body-null', 'NOTE-011', { step: 1, where: 'body', path: '$.body', reason: 'type differs (string vs null)' }],
  ['patch-replaces', 'NOTE-050', { step: 2, where: 'body', path: '$.body', reason: 'value differs' }],
  ['filter-ignored', 'listNotes: "status" keeps the items', { step: 4, where: 'body', path: '$.data', reason: 'length differs (1 vs 2)' }],
  ['no-lookahead', 'listNotes: pages are newest first', { step: 6, where: 'body', path: '$.pagination.next_cursor', reason: 'type differs on a declared-variable field (null vs string)' }],
  // every id differs between two builds; what an id refers to does not (SER-3)
  ['no-tiebreak', 'NOTE-030', { step: 4, where: 'body', path: '$.data[0].id', reason: 'declared-variable field refers to different entities' }],
  // concurrent responses are compared as a set
  ['in-flight-waits', 'createNote: the same request twice at the same time', { step: 1, where: 'responses[1].status', path: 'status', reason: 'status differs' }],
  ['no-retry-after', 'createNote: the same request twice at the same time', { step: 1, where: 'responses[1].header', path: 'retry-after', reason: 'header only in A' }],
  // one value written two ways: a reader of values sees no difference, the comparison does (SER-15)
  ['version-as-float', 'NOTE-010', { step: 1, where: 'body', path: '$.version', reason: 'the number is written differently (SER-15)' }],
  // a probe states no expectation: only the comparison of two builds makes use of it
  ['no-nfc', 'createNote: "title" in NFD form is normalized to NFC', { step: 1, where: 'body', path: '$.title', reason: 'value differs' }],
];

/** The one case a name stands for: an id, or the start of a title (of a generated case, or of a probe). */
function named(cases, name) {
  const found = /^[A-Z][A-Z0-9]*-\d+$/.test(name) ? cases.filter(c => c.id === name) : cases.filter(c => c.title.startsWith(name));
  assert.equal(found.length, 1, `${found.length} case(s) named "${name}"`);
  return found[0];
}
/** NOTICED for one variant, as `oracle run` reports it: { id: "<step number> <path>" }. */
function places(cases, table) {
  const out = {};
  for (const [name, at] of Object.entries(table)) {
    const c = named(cases, name);
    const noted = /^"(.+)" (\S+)$/.exec(at);
    const steps = noted ? c.steps.map((s, i) => [i + 1, s.note || '']).filter(([, note]) => note.startsWith(noted[1])) : [];
    if (noted) assert.equal(steps.length, 1, `${steps.length} step(s) of "${name}" noted "${noted[1]}"`);
    out[c.id] = noted ? `${steps[0][0]} ${noted[2]}` : at;
  }
  return out;
}

/** Truncates every timestamp of an instance to one instant, so that notes always tie on created_at (ENV-6). */
const ONE_INSTANT = 1e12;
/** Instances whose defect shows only when notes tie on created_at. */
const TIES = { 'no-tiebreak': { granularityMs: ONE_INSTANT } };
/** The comparison of two instances over every case and probe is split into this many concurrent runs. */
const SLICES = 4;

/** At most `size` jobs at a time. A job never rejects: a failure to run the oracle is a result with code -1. */
function limiter(size) {
  let active = 0;
  const queue = [];
  const pump = () => {
    while (active < size && queue.length) {
      active++;
      queue.shift()().finally(() => { active--; pump(); });
    }
  };
  return job => new Promise(resolve => {
    queue.push(() => job().then(resolve, e => resolve({ code: -1, out: String((e && e.stack) || e) })));
    pump();
  });
}

function send(base, method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const sent = { ...(data === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }), ...headers };
    const req = http.request(base + path, { method, agent: false, headers: sent }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text, json: text ? JSON.parse(text) : undefined }));
    });
    req.on('error', reject);
    req.end(data);
  });
}

/** For the baseline: a create and a publish, each as a graded case and as a probe. */
const KEPT = ['NOTE-010', 'publishNote: note.publish moves a draft', 'createNote: valid baseline request', 'publishNote: baseline request without body'];
const place = d => ({ case: d.case, step: d.step, where: d.where, path: d.path, reason: d.reason });
const has = (list, d) => list.map(place).some(x => JSON.stringify(x) === JSON.stringify(d));
/** Start now, look at the result later: the rejection of a promise nobody awaits yet must not end the process. */
const eager = work => { const done = work(); done.catch(() => {}); return done; };

/** A value that varies and is not declared variable: the example's oracle configuration without `$..id`. */
async function undeclaredId() {
  const p = await prepare({});
  try {
    const file = path.join(p.root, 'specs/fixtures/oracle.config.json');
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ ...config, variablePaths: config.variablePaths.filter(x => x !== '$..id') }, null, 2));
    const probe = named(p.cases, 'createNote: valid baseline request').id;
    const twice = await p.oracle('repeat', '--case', `${probe},NOTE-010`);
    const report = p.report('repeat-default');
    return { twice, report, probe, same: await p.oracle('repeat', '--twin', 'default', '--case', probe) };
  } finally {
    await p.close();
  }
}

/** A reset that leaves the idempotency keys behind: seen from one instance, and from two. */
async function leakyReset() {
  const p = await prepare({ default: { resetKeepsKeys: true }, twin: { resetKeepsKeys: true } });
  try {
    const one = await p.oracle('repeat', '--case', 'NOTE-020');
    const oneReport = p.report('repeat-default');
    const two = await p.oracle('repeat', '--twin', 'twin', '--case', 'NOTE-020');
    return { one, oneReport, two, twoReport: p.report('repeat-default'), diary: p.diary() };
  } finally {
    await p.close();
  }
}

/** The baseline of a lock: kept from the reference build, then met by the same build, a changed build, and a changed frozen set. */
async function againstBaseline() {
  const p = await prepare({});
  try {
    assert.equal((await p.sdd('preview')).code, 0);
    const frozen = await p.sdd('freeze', '--reason', 'test', '--approved-by', 'tester');
    const [, publish, , probe] = KEPT.map(name => named(p.cases, name).id);
    const kept = KEPT.map(name => named(p.cases, name).id).join(',');
    const first = await p.oracle('repeat', '--case', kept);
    L.keepBaseline(L.projectPaths(p.root), p.report('repeat-default'), new Date().toISOString());
    const same = await p.oracle('repeat', '--case', kept);
    const sameReport = p.report('repeat-default');
    await p.swap('default', { variant: 'publish-no-bump' });
    const changed = await p.oracle('repeat', '--case', kept);
    const changedReport = p.report('repeat-default');
    fs.appendFileSync(path.join(p.root, 'specs/SPEC.md'), '\n<!-- a Spec Change Request -->\n');
    const edited = await p.oracle('repeat', '--case', 'NOTE-010');
    assert.equal((await p.sdd('preview')).code, 0);
    const refrozen = await p.sdd('freeze', '--reason', 'test', '--approved-by', 'tester');
    const relocked = await p.oracle('repeat', '--case', 'NOTE-010');
    return { frozen, first, same, sameReport, changed, changedReport, edited, refrozen, relocked, publish, probe };
  } finally {
    await p.close();
  }
}

test('the notes-service oracle, against a reference build and its broken variants', async t => {
  const variants = Object.keys(VARIANTS);
  const instances = { reference: {}, 'raw-plain': {}, 'raw-other': { dialect: 'alt' }, coarse: { granularityMs: ONE_INSTANT }, fine: { granularityMs: 0 } };
  for (let i = 1; i <= SLICES; i++) Object.assign(instances, { [`plain-${i}`]: {}, [`other-${i}`]: { dialect: 'alt' }, [`twice-${i}`]: {} });
  for (const name of variants) instances[name] = { variant: name, ...TIES[name] };
  for (const [name] of DIFFERS) Object.assign(instances, { [`base-${name}`]: { ...TIES[name] }, [`pair-${name}`]: { variant: name, ...TIES[name] } });
  const project = await prepare(instances);

  try {
    // Everything starts now and runs side by side, each oracle on instances of its own; the subtests below only wait.
    const long = limiter(1 + SLICES);
    const short = limiter(3);
    const ids = project.cases.map(c => c.id);
    const graded = project.cases.filter(c => !c.probe).length;
    const whole = long(() => project.oracle('run', '--target', 'reference'));
    const slices = Array.from({ length: SLICES }, (_, i) => {
      const slice = ids.filter((_, n) => n % SLICES === i);
      return long(() => project.oracle('diff', '--a', `plain-${i + 1}`, '--b', `other-${i + 1}`, '--case', slice.join(',')));
    });
    const again = limiter(SLICES);
    const twice = Array.from({ length: SLICES }, (_, i) => {
      const slice = ids.filter((_, n) => n % SLICES === i);
      return again(() => project.oracle('repeat', '--target', `twice-${i + 1}`, '--case', slice.join(',')));
    });
    const masks = eager(undeclaredId);
    const leak = eager(leakyReset);
    const kept = eager(againstBaseline);
    const boundary = short(() => project.oracle('diff', '--a', 'coarse', '--b', 'fine', '--case', 'NOTE-050'));
    const noticed = Object.fromEntries(variants.map(name => [name, places(project.cases, NOTICED[name] || {})]));
    const differs = DIFFERS.map(([name, which, expected]) => [name, named(project.cases, which).id, expected]);
    const runs = Object.fromEntries(variants.map(name => [name, short(() => project.oracle('run', '--target', name, '--case', Object.keys(noticed[name]).join(',')))]));
    const diffs = differs.map(([name, id]) => short(() => project.oracle('diff', '--a', `base-${name}`, '--b', `pair-${name}`, '--case', id)));

    await t.test('the reference build passes every case', async () => {
      const { code, out } = await whole;
      assert.equal(code, 0, out);
      const report = project.report('run-reference');
      assert.equal(report.total, graded);
      assert.deepEqual([report.passed, report.failed, report.errored], [graded, 0, 0]);
    });

    await t.test('a second instance differs from the first in everything the spec leaves free', async () => {
      const [plain, other] = await Promise.all(['raw-plain', 'raw-other'].map(async name => {
        const base = project.urls[name];
        const key = () => ({ 'Idempotency-Key': crypto.randomUUID() });
        const created = await send(base, 'POST', '/notes', { headers: key(), body: { title: 'One' } });
        await send(base, 'POST', '/notes', { headers: key(), body: { title: 'Two' } });
        return { created, refused: await send(base, 'GET', '/notes?limit=0'), page: await send(base, 'GET', '/notes?limit=1') };
      }));
      assert.deepEqual([plain.created.status, other.created.status, plain.refused.status, other.refused.status], [201, 201, 422, 422]);
      assert.deepEqual(Object.keys(other.created.json), Object.keys(plain.created.json).reverse(), 'key order of a JSON object');
      assert.notEqual(other.created.headers['content-type'], plain.created.headers['content-type'], 'charset parameter');
      assert.notEqual(other.refused.json.detail, plain.refused.json.detail, 'wording of detail');
      assert.deepEqual([typeof plain.created.headers['x-request-id'], typeof other.created.headers['x-request-id']], ['undefined', 'string'], 'a header outside the contract');
      assert.deepEqual([plain.page.json.pagination.next_cursor.includes('.'), other.page.json.pagination.next_cursor.includes('.')], [false, true], 'form of a cursor');
    });

    await t.test('two such instances cannot be told apart: no divergence over every case and probe', async () => {
      let compared = 0;
      for (let i = 0; i < SLICES; i++) {
        const { code, out } = await slices[i];
        assert.equal(code, 0, out);
        const report = project.report(`diff-plain-${i + 1}-other-${i + 1}`);
        assert.deepEqual([report.divergentCases, report.errored], [0, 0], out);
        compared += report.totalCases;
      }
      assert.equal(compared, ids.length);
      assert.ok(ids.length > graded, 'the probes are compared too');
    });

    await t.test('oracle diff: a step that crosses a timestamp boundary in one build only is not a divergence', async () => {
      // In `coarse` the note is created and edited within one instant, so updated_at equals the captured
      // created_at; in `fine` it never does. A captured timestamp names a moment, not an entity.
      const { code, out } = await boundary;
      assert.equal(code, 0, out);
      assert.match(out, /1 case\(s\): 0 divergent, 0 errored/);
    });

    await t.test('oracle repeat: the reference build, observed twice, shows no divergence over every case and probe', async () => {
      let observed = 0;
      for (let i = 0; i < SLICES; i++) {
        const { code, out } = await twice[i];
        assert.equal(code, 0, out);
        const report = project.report(`repeat-twice-${i + 1}`);
        assert.deepEqual([report.mode, report.twin, report.divergentCases, report.errored, report.baseline], ['repeat', null, 0, 0, null], out);
        observed += report.observed.cases;
      }
      assert.equal(observed, ids.length);
    });

    await t.test('oracle unnoticed: no alteration of a response the reference build gave passes every case', async () => {
      // The slices kept their responses under one target each. One file with all of them is what an unfiltered
      // `repeat` on one target keeps: the list is about every case at once, and nothing is sent to make it.
      const logs = path.join(project.root, 'specs/logs/oracle');
      const parts = [];
      for (let i = 0; i < SLICES; i++) {
        await twice[i];
        parts.push(JSON.parse(fs.readFileSync(path.join(logs, `observed-twice-${i + 1}.json`), 'utf8')));
      }
      fs.writeFileSync(path.join(logs, 'observed-reference.json'), JSON.stringify({ ...parts[0], target: 'reference', cases: Object.assign({}, ...parts.map(part => part.cases)) }));
      const { code, out } = await project.oracle('unnoticed', '--target', 'reference');
      assert.equal(code, 0, out);
      assert.deepEqual(out.split('\n').filter(l => /^[≈!]/.test(l)), [], out);
      assert.match(out, new RegExp(`alteration\\(s\\) of the kept responses of ${graded} case\\(s\\): \\d+ noticed, 0 not; \\d+ value\\(s\\) left alone as declared free`));
      const report = project.report('unnoticed-reference');
      assert.equal(report.complete, true);
      assert.ok(report.alterations.tried > 1000, `only ${report.alterations.tried} alterations`);
      assert.deepEqual(project.diary().filter(l => l.cmd === 'unnoticed').map(l => [l.on, l.filtered, l.cases, l.failing]), [['reference', false, graded, 0]]);
    });

    await t.test('oracle repeat: an id that the configuration does not declare variable is reported for the probe that returns one', async () => {
      const { twice: run, report, probe, same } = await masks;
      assert.equal(run.code, 1, run.out);
      // NOTE-010 returns ids too: it names them itself (a matcher, a captured value), so it is not reported.
      assert.deepEqual(report.divergences.map(place), [{ case: probe, step: 1, where: 'body', path: '$.id', reason: 'value differs' }], run.out);
      assert.deepEqual([report.totalCases, report.divergentCases, report.filtered], [2, 1, true]);
      assert.equal(same.code, 2, same.out);
      assert.match(same.out, /--twin "default" resolves to the same instance as "default"/);
    });

    await t.test('oracle repeat: a reset that leaves keys behind shows on one instance, and not between two', async () => {
      const { one, oneReport, two, twoReport, diary } = await leak;
      assert.equal(one.code, 1, one.out);
      assert.ok(has(oneReport.divergences, { case: 'NOTE-020', step: 1, where: 'header', path: 'idempotent-replay', reason: 'header only in B' }), one.out);
      assert.equal(two.code, 0, two.out);
      assert.deepEqual([twoReport.twin, twoReport.divergentCases, twoReport.errored], ['twin', 0, 0], two.out);
      // the diary says what each of the two looked at, and which of them was not green
      assert.deepEqual(diary.map(l => [l.cmd, l.on, l.filtered, l.cases, l.failing]), [['repeat', 'default', true, 1, 1], ['repeat', 'default, twin', true, 1, 0]]);
    });

    await t.test('oracle repeat: a build that changed on the same lock is reported against the baseline; one that did not is not', async () => {
      const r = await kept;
      assert.equal(r.frozen.code, 0, r.frozen.out);
      assert.equal(r.first.code, 0, r.first.out);
      assert.match(r.first.out, /no baseline to compare with: specs\/logs\/oracle\/baseline\.json does not exist/);
      assert.equal(r.same.code, 0, r.same.out);
      assert.deepEqual([r.sameReport.baseline.comparedCases, r.sameReport.baseline.divergentCases], [4, 0], r.same.out);
      assert.equal(r.changed.code, 1, r.changed.out);
      assert.equal(r.changedReport.divergentCases, 0, 'the changed build still agrees with itself');
      // the probe states no expectation and the case does: against the baseline both show the publish that no longer bumps the version
      for (const id of [r.probe, r.publish]) assert.ok(has(r.changedReport.baseline.divergences, { case: id, step: 2, where: 'header', path: 'etag', reason: 'header differs' }), `${id}\n${JSON.stringify(r.changedReport.baseline.divergences, null, 1)}`);
      assert.deepEqual([...new Set(r.changedReport.baseline.divergences.map(d => d.case))].sort(), [r.probe, r.publish].sort());
      assert.match(r.changed.out, /since certification \(baseline kept [^)]+\): 4 compared, 2 divergent/);
    });

    await t.test('oracle repeat: a baseline is not compared across a change of the frozen set', async () => {
      const r = await kept;
      assert.equal(r.edited.code, 0, r.edited.out);
      assert.match(r.edited.out, /baseline not compared: the frozen set is not on an intact lock/);
      assert.equal(r.refrozen.code, 0, r.refrozen.out);
      assert.equal(r.relocked.code, 0, r.relocked.out);
      assert.match(r.relocked.out, /baseline not compared: it belongs to lock [0-9a-f]{12}, and the frozen set changed since/);
    });

    await t.test('every broken variant names the cases that notice it', () => {
      assert.deepEqual(Object.keys(NOTICED).sort(), [...variants].sort());
      for (const [name, cases] of Object.entries(NOTICED)) assert.ok(Object.values(cases).some(at => at !== 'pass'), name);
    });

    for (const name of variants) {
      await t.test(`${name} fails: ${VARIANTS[name]}`, async () => {
        const { code, out } = await runs[name];
        assert.equal(code, 1, out);
        const failed = Object.fromEntries(project.report(`run-${name}`).results.map(r => [r.id, r.status === 'fail' ? `${r.failures[0].step} ${r.failures[0].path}` : r.status]));
        assert.deepEqual(failed, noticed[name], out);
      });
    }

    for (const [i, [name, id, expected]] of differs.entries()) {
      await t.test(`oracle diff, reference against ${name}: ${id} ${expected.where} ${expected.path}, ${expected.reason}`, async () => {
        const { code, out } = await diffs[i];
        assert.equal(code, 1, out);
        const found = project.report(`diff-base-${name}-pair-${name}`).divergences.map(d => ({ case: d.case, step: d.step, where: d.where, path: d.path, reason: d.reason }));
        assert.ok(found.some(d => JSON.stringify(d) === JSON.stringify({ case: id, ...expected })), `${out}\n${JSON.stringify(found, null, 1)}`);
      });
    }

    await t.test('every report the oracle wrote left one whole line in its diary, whatever ran beside it', async () => {
      // Up to a dozen oracles appended to one file at the same time: project.diary() parses every line, so a torn one fails here.
      await Promise.all([whole, boundary, ...slices, ...twice, ...Object.values(runs), ...diffs]);
      const lines = project.diary().filter(l => l.cmd !== 'unnoticed');
      const slice = i => ids.filter((_, n) => n % SLICES === i).length;
      const sorted = list => list.map(x => JSON.stringify(x)).sort();
      assert.deepEqual(sorted(lines.map(l => [l.cmd, l.on, l.filtered, l.cases, l.failing])), sorted([
        ['run', 'reference', false, graded, 0],
        // each variant ran on the cases that notice it, and every one of them failed, but the ones it is to pass
        ...variants.map(name => ['run', name, true, Object.keys(noticed[name]).length, Object.values(noticed[name]).filter(at => at !== 'pass').length]),
        ...Array.from({ length: SLICES }, (_, i) => ['diff', `plain-${i + 1}, other-${i + 1}`, true, slice(i), 0]),
        ['diff', 'coarse, fine', true, 1, 0],
        ...differs.map(([name]) => ['diff', `base-${name}, pair-${name}`, true, 1, 1]),
        ...Array.from({ length: SLICES }, (_, i) => ['repeat', `twice-${i + 1}`, true, slice(i), 0]),
      ]));
      for (const l of lines) assert.ok(l.tool === 'oracle' && Number.isInteger(l.ms) && l.ms > 0 && Number.isFinite(Date.parse(l.ts)), JSON.stringify(l));
    });
  } finally {
    await project.close();
  }
});
