#!/usr/bin/env node
/**
 * What `security` in a contract makes the generators derive (specs/.sdd/scripts/probes.cjs, profile-cases.cjs):
 * probes without credentials, with credentials spoiled in one respect, and from a second principal on what the
 * first one made; the cases the profile decides among them; the principals of oracle.config.json.
 *   - On the contract alone: the three families, for the schemes a contract can declare.
 *   - On a secured copy of the notes-service example and a build that answers for it
 *     (tests/reference/secured-notes.cjs): every derived case passes on the build that follows the profile, each
 *     broken variant fails the case that states its rule, and what the profile leaves to SPEC shows when two
 *     builds are compared.
 * Lives outside specs/ so projects created from the template do not copy it.
 *
 *   node --test tests/*.test.cjs
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEMPLATE = path.resolve(__dirname, '..');
const SCRIPTS = path.join(TEMPLATE, 'specs/.sdd/scripts');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');
const L = require(path.join(SCRIPTS, 'sdd-lib.cjs'));
const P = require(path.join(SCRIPTS, 'probes.cjs'));
const G = require(path.join(SCRIPTS, 'profile-cases.cjs'));
const secured = require('./reference/secured-notes.cjs');
const { pool } = require('./reference/harness.cjs');

const FIRST = { Authorization: 'Bearer {{$env:NOTES_FIRST_TOKEN}}' };
const SECOND = { Authorization: 'Bearer {{$env:NOTES_SECOND_TOKEN}}' };
const SECURED = ['createNote', 'deleteNote', 'getNote', 'listNotes', 'publishNote', 'updateNote'];
const ON_A_NOTE = ['deleteNote', 'getNote', 'publishNote', 'updateNote'];
const [NO_CREDENTIALS, MALFORMED, SECOND_PRINCIPAL] = P.FAMILIES;
const NOBODY = /: a request that authenticates nobody is 401, whatever else is wrong with it \(HTTP-9 step 2\)$/;

/** A throwaway directory, removed when this process ends (set SDD_TEST_KEEP=1 to look at what a test left). */
const scratch = [];
process.on('exit', () => {
  if (process.env.SDD_TEST_KEEP) return;
  for (const dir of scratch) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a locked file: left to the system */ } }
});
const folder = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-auth-')); scratch.push(dir); return dir; };

/** The example's contract with a bearer token on every operation but getHealth; `change` alters it further. */
function notes(change = () => {}) {
  const { doc } = L.loadOpenApi(path.join(EXAMPLE, 'contracts/openapi.yaml'));
  secured.secure(doc);
  change(doc);
  const file = path.join(folder(), 'openapi.json');
  fs.writeFileSync(file, JSON.stringify(doc));
  return L.loadOpenApi(file);
}
const header = (http, name) => Object.entries(http.headers || {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
/** The request a probe is about: the one step that is neither what comes before it nor what is read afterwards. */
const own = c => { const steps = c.steps.filter(s => !s.note); assert.equal(steps.length, 1, c.title); return steps[0]; };
const family = (probes, name) => probes.filter(c => c.tags[2] === name);
const operationOf = c => c.tags[1];
const count = probes => P.FAMILIES.map(name => family(probes, name).length);

// ---------- on the contract alone ----------

test('a contract with `security` yields the three probe families', () => {
  const { doc, ops } = notes();
  const probes = P.generateProbes(doc, ops, { first: FIRST, second: SECOND });
  assert.deepEqual(count(probes), [18, 42, 12]);
  for (const name of P.FAMILIES) assert.deepEqual([...new Set(family(probes, name).map(operationOf))].sort(), SECURED, name);
  const securedAt = http => { const o = L.matchOperation(ops, http.method, http.path); return !!o && P.secured(doc, o); };

  // 1. Without credentials: the request has none, whatever else it has. On a note it names nothing, but for one
  //    request that asks a note the first principal made.
  for (const c of family(probes, NO_CREDENTIALS)) {
    assert.equal(header(own(c).http, 'Authorization'), undefined, c.title);
    assert.match(c.title, /: no credentials/);
  }
  for (const id of ON_A_NOTE) {
    const existing = family(probes, NO_CREDENTIALS).filter(c => operationOf(c) === id && /\{\{rid\}\}/.test(own(c).http.path));
    assert.deepEqual(existing.map(c => c.title), [`${id}: no credentials, on a resource that exists: 401, as on an id that names nothing (HTTP-9 steps 2 to 8)`]);
    assert.deepEqual([existing[0].steps[0].id, header(existing[0].steps[0].http, 'Authorization'), existing[0].steps[0].capture], ['setup', FIRST.Authorization, { rid: 'body.id' }]);
  }
  assert.deepEqual(family(probes, NO_CREDENTIALS).filter(c => operationOf(c) === 'createNote').map(c => [header(own(c).http, 'Content-Type'), Object.keys(own(c).http.query || {})]), [[undefined, []], [undefined, ['probe_unknown']], ['text/plain', []]]);

  // 2. The credential of the first principal, spoiled in one respect at a time. It needs no resource.
  for (const id of SECURED) {
    const spoiled = family(probes, MALFORMED).filter(c => operationOf(c) === id);
    assert.deepEqual(spoiled.map(c => header(own(c).http, 'Authorization')), [
      '',
      `Bearer ${P.NO_CREDENTIAL}`,
      'Bearer {{$env:NOTES_FIRST_TOKEN}}x',
      'Bearer',
      '{{$env:NOTES_FIRST_TOKEN}}',
      'Basic {{$env:NOTES_FIRST_TOKEN}}',
      'bearer {{$env:NOTES_FIRST_TOKEN}}',
    ], id);
    for (const c of spoiled) assert.ok(c.steps.length === 1 && !/\{\{rid\}\}/.test(own(c).http.path), c.title);
  }

  // 3. The second principal, on what the first one made: its own request carries its credential, every other
  //    request of the probe is the first principal's.
  for (const c of family(probes, SECOND_PRINCIPAL)) {
    assert.equal(header(own(c).http, 'Authorization'), SECOND.Authorization, c.title);
    assert.ok(c.steps.length >= 2, c.title);
    for (const step of c.steps.filter(s => s !== own(c))) assert.equal(header(step.http, 'Authorization'), FIRST.Authorization, `${c.title}: ${step.note}`);
  }
  assert.deepEqual(family(probes, SECOND_PRINCIPAL).map(c => `${c.title.split(': ').slice(0, 2).join(': ')} [${c.steps.length}]`), [
    'listNotes: as a second principal, after the first one made a resource [2]',
    'createNote: as a second principal, with the Idempotency-Key the first one used [2]',
    'getNote: as a second principal, on a resource the first one made [2]',
    'getNote: as a second principal with an unknown query parameter, on a resource the first one made [2]',
    'updateNote: as a second principal, on a resource the first one made, and what the first one reads afterwards [3]',
    'updateNote: as a second principal without If-Match, on a resource the first one made [2]',
    'updateNote: as a second principal with an unknown query parameter, on a resource the first one made [2]',
    'deleteNote: as a second principal, on a resource the first one made, and what the first one reads afterwards [3]',
    'deleteNote: as a second principal without If-Match, on a resource the first one made [2]',
    'deleteNote: as a second principal with an unknown query parameter, on a resource the first one made [2]',
    'publishNote: as a second principal, on a resource the first one made, and what the first one reads afterwards [3]',
    'publishNote: as a second principal with an unknown query parameter, on a resource the first one made [2]',
  ]);
  // The key of the first principal's request is the one the second principal sends (IDEM-2).
  const key = family(probes, SECOND_PRINCIPAL).find(c => operationOf(c) === 'createNote');
  assert.equal(header(key.steps[0].http, 'Idempotency-Key'), header(key.steps[1].http, 'Idempotency-Key'));
  assert.deepEqual(key.steps[0].http.body, key.steps[1].http.body);

  // Every other probe of a secured operation is sent as the first principal, and nothing else carries a credential.
  for (const c of probes.filter(x => !x.tags[2])) {
    for (const step of c.steps) assert.equal(header(step.http, 'Authorization'), securedAt(step.http) ? FIRST.Authorization : undefined, `${c.title}: ${step.http.method} ${step.http.path}`);
  }
  assert.ok(probes.some(c => operationOf(c) === 'getHealth') && !probes.some(c => operationOf(c) === 'getHealth' && c.tags[2]));
  // A credential is never in a generated file: a request holds the name of a variable, or a text nobody has.
  const sent = new Set(probes.flatMap(c => c.steps.map(s => header(s.http, 'Authorization'))).filter(v => v !== undefined && !/\{\{\$env:NOTES_(FIRST|SECOND)_TOKEN\}\}/.test(v)));
  assert.deepEqual([...sent].sort(), ['', 'Bearer', `Bearer ${P.NO_CREDENTIAL}`]);
  // The case schema takes every one of them, and the ids are the positions in the whole list.
  const schema = L.loadSchema(L.projectPaths(TEMPLATE), 'oracle-cases.schema.json');
  assert.deepEqual(L.validateSchema(schema, { suite: 'generated', cases: probes }), []);
  assert.deepEqual(probes.map(c => c.id), probes.map((_, i) => `GEN-${String(i + 1).padStart(3, '0')}`));
});

test('each principal that is declared adds what it can ask: nobody, the first one, the second one', () => {
  const { doc, ops } = notes();
  // Nobody: the requests that need no credential. Making a note needs one, so no probe asks an existing note.
  const none = P.generateProbes(doc, ops);
  assert.deepEqual(count(none), [14, 0, 0]);
  assert.ok(!none.some(c => c.steps.some(s => header(s.http, 'Authorization') !== undefined || /\{\{rid\}\}/.test(s.http.path))));
  assert.deepEqual(P.generateProbes(doc, ops, P.principalsOf({})), none);
  // A second principal is one only beside a first.
  assert.deepEqual(P.principalsOf({ principals: { second: SECOND } }), { first: null, second: null });
  assert.deepEqual(P.generateProbes(doc, ops, P.principalsOf({ principals: { second: SECOND } })), none);
  assert.deepEqual(count(P.generateProbes(doc, ops, { first: FIRST })), [18, 42, 0]);
  assert.deepEqual(P.principalsOf({ principals: { first: FIRST, second: SECOND } }), { first: FIRST, second: SECOND });

  // What that leaves unasked is said, one line each.
  assert.deepEqual(P.credentialNotes(doc, ops, {}), ['6 operation(s) need credentials (listNotes, createNote, getNote, updateNote, …) and oracle.config.json#principals.first is not set: their probes are sent without any, so each one asks only whether authentication comes first (HTTP-9 step 2)']);
  assert.deepEqual(P.credentialNotes(doc, ops, { first: FIRST }), ['oracle.config.json#principals.second is not set: no probe is sent as a second principal, so nothing here compares what one principal may see or do with what another made (a system with one principal has no such question)']);
  assert.deepEqual(P.credentialNotes(doc, ops, { first: FIRST, second: SECOND }), []);

  // The example itself has no `security`: its probes are what they were, with or without principals.
  const plain = L.loadOpenApi(path.join(EXAMPLE, 'contracts/openapi.yaml'));
  const before = P.generateProbes(plain.doc, plain.ops);
  assert.ok(before.length > 0 && before.every(c => c.tags.length === 2));
  assert.deepEqual(P.generateProbes(plain.doc, plain.ops, { first: FIRST, second: SECOND }), before);
  assert.deepEqual(P.credentialNotes(plain.doc, plain.ops, {}), []);
  assert.deepEqual(P.credentialNotes(plain.doc, plain.ops, { first: FIRST }), ['oracle.config.json#principals is set and no operation of the contract has `security`: no request carries a credential']);
});

test('where the contract puts a credential decides which header a probe spoils', () => {
  const spoiled = (made, principal, id = 'listNotes') => family(P.generateProbes(made.doc, made.ops, { first: principal }), MALFORMED).filter(c => operationOf(c) === id).map(c => own(c).http.headers);
  const KEY = { 'X-API-Key': '{{$env:NOTES_KEY}}' };
  const keyed = doc => { doc.components.securitySchemes.key = { type: 'apiKey', in: 'header', name: 'X-API-Key' }; };

  // An API key in a header of its own: no scheme to get wrong.
  const key = notes(doc => { keyed(doc); doc.security = [{ key: [] }]; });
  assert.deepEqual(spoiled(key, KEY), [{ 'X-API-Key': '' }, { 'X-API-Key': P.NO_CREDENTIAL }, { 'X-API-Key': '{{$env:NOTES_KEY}}x' }]);
  // A principal whose header no scheme of the operation names: nothing to spoil, and that is said.
  assert.deepEqual(spoiled(key, FIRST), []);
  assert.deepEqual(P.credentialNotes(key.doc, key.ops, { first: FIRST, second: SECOND }), ['no probe with malformed credentials for listNotes, createNote, getNote, updateNote, …: the security schemes there name the header(s) x-api-key, and principals.first sets none of them']);

  // Basic: the other scheme is Bearer, and the scheme in another letter case stays a question.
  const basic = notes(doc => { doc.components.securitySchemes = { basic: { type: 'http', scheme: 'basic' } }; doc.security = [{ basic: [] }]; });
  assert.deepEqual(spoiled(basic, { Authorization: 'Basic {{$env:NOTES_BASIC}}' }).map(h => h.Authorization), ['', `Basic ${P.NO_CREDENTIAL}`, 'Basic {{$env:NOTES_BASIC}}x', 'Basic', '{{$env:NOTES_BASIC}}', 'Bearer {{$env:NOTES_BASIC}}', 'basic {{$env:NOTES_BASIC}}']);
  // A scheme word the contract does not declare for the header is part of the credential, not a scheme.
  assert.deepEqual(spoiled(basic, { Authorization: 'Token {{$env:NOTES_BASIC}}' }).map(h => h.Authorization), ['', `Token ${P.NO_CREDENTIAL}`, 'Token {{$env:NOTES_BASIC}}x']);
  // OAuth 2 and OpenID Connect send a bearer token; a cookie is the Cookie header.
  const oauth = notes(doc => { doc.components.securitySchemes = { login: { type: 'oauth2', flows: {} } }; doc.security = [{ login: ['notes:read'] }]; });
  assert.equal(spoiled(oauth, FIRST).length, 7);
  const cookie = notes(doc => { doc.components.securitySchemes = { session: { type: 'apiKey', in: 'cookie', name: 'sid' } }; doc.security = [{ session: [] }]; });
  assert.deepEqual(spoiled(cookie, { Cookie: 'sid={{$env:NOTES_SESSION}}' }).map(h => h.Cookie), ['', `sid=${P.NO_CREDENTIAL}`, 'sid={{$env:NOTES_SESSION}}x']);

  // A credential that travels in no header: a principal is a set of headers, so nothing spoils it.
  const query = notes(doc => { doc.components.securitySchemes = { key: { type: 'apiKey', in: 'query', name: 'api_key' } }; doc.security = [{ key: [] }]; });
  assert.deepEqual(P.credentialHeaders(query.doc, query.ops.find(o => o.operationId === 'listNotes')).elsewhere, ['key']);
  assert.deepEqual(spoiled(query, FIRST), []);
  assert.match(P.credentialNotes(query.doc, query.ops, { first: FIRST, second: SECOND })[0], /^no probe with malformed credentials for listNotes, .*: the security schemes there put no credential in a header \(an apiKey in the query, mutual TLS\), and a principal is a set of headers$/);

  // Two credentials at once: each is spoiled in turn. One or the other, and a principal that sends both: a
  // request with one of them spoiled is still somebody's, so no probe says it is nobody's.
  const both = { ...FIRST, ...KEY };
  const and = notes(doc => { keyed(doc); doc.security = [{ bearer: [], key: [] }]; });
  assert.equal(spoiled(and, both).length, 10);
  assert.ok(spoiled(and, both).every(h => (h.Authorization === FIRST.Authorization) !== (h['X-API-Key'] === KEY['X-API-Key'])), 'one header is spoiled, the other is as the principal sends it');
  const or = notes(doc => { keyed(doc); doc.security = [{ bearer: [] }, { key: [] }]; });
  assert.deepEqual(spoiled(or, both), []);
  assert.deepEqual(P.credentialNotes(or.doc, or.ops, { first: both, second: SECOND }), ['no probe spoils Authorization, X-API-Key for listNotes, createNote, getNote, updateNote, …: the contract takes one credential or another there and principals.first sends both, so a request with one of them spoiled is still somebody\'s']);
  assert.equal(spoiled(or, FIRST).length, 7, 'a principal that sends one of the two has that one spoiled');
  // The request without any credential is nobody's in every one of these contracts.
  for (const made of [key, basic, oauth, cookie, query, and, or]) assert.equal(family(P.generateProbes(made.doc, made.ops, { first: both }), NO_CREDENTIALS).filter(c => operationOf(c) === 'listNotes').length, 2);

  // A credential header the contract declares as a parameter as well is never a sampled value: without a
  // principal the request has none, with one it has the principal's.
  const declared = notes(doc => { doc.paths['/notes'].get.parameters.push({ name: 'Authorization', in: 'header', required: true, schema: { type: 'string' } }); });
  const listed = principals => P.generateProbes(declared.doc, declared.ops, principals).filter(c => operationOf(c) === 'listNotes' && !c.tags[2]).map(c => header(own(c).http, 'Authorization'));
  assert.deepEqual([...new Set(listed({}))], [undefined]);
  assert.deepEqual([...new Set(listed({ first: FIRST }))], [FIRST.Authorization]);

  // An operation anybody may call (an empty requirement among the alternatives) is not a secured one.
  const optional = notes(doc => { doc.security = [{ bearer: [] }, {}]; });
  const open = P.generateProbes(optional.doc, optional.ops, { first: FIRST, second: SECOND });
  assert.ok(!open.some(c => c.tags[2] || c.steps.some(s => header(s.http, 'Authorization') !== undefined)));
  // `security` on one operation overrides the document's.
  const one = notes(doc => { delete doc.security; doc.paths['/notes'].get.security = [{ bearer: [] }]; });
  assert.deepEqual([...new Set(P.generateProbes(one.doc, one.ops, { first: FIRST, second: SECOND }).filter(c => c.tags[2]).map(operationOf))], ['listNotes']);
});

// ---------- the principals of oracle.config.json ----------

test('the principals of oracle.config.json: a credential comes from the environment, and two principals are two', () => {
  const errorsOf = config => {
    const root = folder();
    fs.mkdirSync(path.join(root, 'specs/fixtures'), { recursive: true });
    fs.writeFileSync(path.join(root, 'specs/fixtures/oracle.config.json'), JSON.stringify({ targets: { default: { baseUrl: 'http://127.0.0.1:1' } }, ...config }));
    return L.loadOracleConfig(L.projectPaths(root)).errors;
  };
  assert.deepEqual(errorsOf({ principals: { first: FIRST } }), []);
  assert.deepEqual(errorsOf({ principals: { first: FIRST, second: SECOND } }), []);
  assert.deepEqual(errorsOf({ principals: { first: { 'X-API-Key': '{{$env:KEY}}', 'X-Tenant': 'tenant-{{ $env:TENANT }}' } } }), []);

  // A credential written out is refused, and the message does not repeat it.
  const literal = errorsOf({ principals: { first: { Authorization: 'Bearer abc-123-secret' }, second: SECOND } });
  assert.equal(literal.length, 1, literal.join('\n'));
  assert.match(literal[0], /^specs\/fixtures\/oracle\.config\.json: \$\.principals\.first\.Authorization: holds no \{\{\$env:NAME\}\}\. A credential is a value of the environment of whoever runs the oracle and is never written into the frozen set: write e\.g\. "Bearer \{\{\$env:ORACLE_FIRST_TOKEN\}\}" and set that variable where the oracle runs$/);
  assert.ok(!literal[0].includes('abc-123-secret'));
  // ${NAME} is how a configuration value reads the environment when the file is loaded; a request reads it when it is sent.
  assert.match(errorsOf({ principals: { first: { Authorization: 'Bearer ${ORACLE_TOKEN}' } } }).join('\n'), /\$\.principals\.first\.Authorization: holds no \{\{\$env:NAME\}\}/);

  // Two principals that send the same headers are one.
  const same = errorsOf({ principals: { first: FIRST, second: { authorization: ` ${FIRST.Authorization} ` } } });
  assert.deepEqual(same, ['specs/fixtures/oracle.config.json: $.principals.second: sends the same headers as principals.first. A second principal is another one: give it a credential of its own, or leave it out where the system has one principal']);

  // The shape: a first principal, at least one header each, header names that are header names, nobody else.
  for (const [principals, where] of [
    [{ second: SECOND }, /\$\.principals/],
    [{ first: {} }, /\$\.principals\.first/],
    [{ first: FIRST, third: SECOND }, /\$\.principals/],
    [{ first: { 'Not A Header': '{{$env:X}}' } }, /\$\.principals\.first/],
    [{ first: { Authorization: '' } }, /\$\.principals\.first\.Authorization/],
    [{ first: 'Bearer {{$env:X}}' }, /\$\.principals\.first/],
  ]) {
    const errors = errorsOf({ principals });
    assert.ok(errors.length >= 1 && errors.some(e => where.test(e)), `${JSON.stringify(principals)} → ${JSON.stringify(errors)}`);
  }
  // The generators read the file themselves, and refuse the same: what they derive is frozen.
  assert.throws(() => P.principalsOf({ principals: { first: { Authorization: 'Bearer abc-123-secret' } } }), e => /^oracle\.config\.json: \$\.principals\.first\.Authorization: holds no \{\{\$env:NAME\}\}/.test(e.message) && !e.message.includes('abc-123-secret'));
  assert.throws(() => P.principalsOf({ principals: { first: FIRST, second: FIRST } }), /\$\.principals\.second: sends the same headers as principals\.first/);
  assert.throws(() => P.principalsOf({ principals: { first: 'Bearer {{$env:X}}' } }), /oracle\.config\.json#principals\.first: a principal is a set of request headers/);
  assert.throws(() => P.principalsOf({ principals: { first: { Authorization: 7 } } }), /oracle\.config\.json#principals\.first: a principal is a set of request headers/);
  // The one principal an earlier draft of the generator read from `profileCases` is not an option of it.
  assert.ok(errorsOf({ profileCases: { authHeaders: FIRST } }).some(e => /\$\.profileCases/.test(e) && /authHeaders/.test(e)));
});

test('{{$env:NAME}} is read from the environment of the target a request goes to', () => {
  const NAME = 'SDD_TEST_AUTH_PROBES_TOKEN';
  const template = { headers: { Authorization: `Bearer {{$env:${NAME}}}` } };
  const gen = L.newGenerator();
  assert.equal(process.env[NAME], undefined);
  assert.throws(() => L.renderTemplate(template, {}, gen), new RegExp(`environment variable ${NAME} is not set`));
  process.env[NAME] = 'of-the-command';
  try {
    // Without a target, the environment of the command.
    assert.deepEqual(L.renderTemplate(template, {}, gen), { headers: { Authorization: 'Bearer of-the-command' } });
    // The oracle hands a generator the environment of the target: `targets.<name>.env` over that of the command.
    gen.env = { ...process.env, [NAME]: 'of-the-target' };
    assert.deepEqual(L.renderTemplate(template, {}, gen), { headers: { Authorization: 'Bearer of-the-target' } });
    // A name the target's copy does not hold is looked up in the environment of the command itself: on Windows
    // only that one finds a name whatever its letter case.
    gen.env = {};
    assert.deepEqual(L.renderTemplate(template, {}, gen), { headers: { Authorization: 'Bearer of-the-command' } });
  } finally { delete process.env[NAME]; }
  assert.throws(() => L.renderTemplate(template, {}, gen), new RegExp(`environment variable ${NAME} is not set`));
});

// ---------- a secured copy of the example, and a build that answers for it ----------

test('gen-probes says what the credentials of the contract add, and what the configuration keeps it from asking', async () => {
  const SPEC_DECIDES = 'what the second principal may see or do with what the first one made is for SPEC to say (404, 403 or the resource): these probes compare two observations of it, and only a domain case that cites SPEC.md holds a build to the answer\n';
  const prepared = [];
  try {
    const none = await secured.prepare({}, { principals: 'none' });
    prepared.push(none);
    assert.match(none.made.probes.out, /^95 probe\(s\) for 7 operation\(s\) → specs\/fixtures\/cases\/generated-probes\.json \(23 more are graded by generated-profile\.json and left out\)\ncredentials, on 6 operation\(s\) with `security`: 14 without credentials \(0 in the file\)\n⚠ 6 operation\(s\) need credentials \(listNotes, createNote, getNote, updateNote, …\) and oracle\.config\.json#principals\.first is not set: their probes are sent without any, so each one asks only whether authentication comes first \(HTTP-9 step 2\)\n$/);
    assert.ok(none.made.profile.out.includes('  - createNote: every case but the one without credentials: the operation needs authentication and oracle.config.json#principals.first is not set\n'), none.made.profile.out);
    assert.ok(!none.made.probes.out.includes(SPEC_DECIDES));
    // Every one of them is a step of a derived case: 401, whatever else is wrong.
    const nobody = none.cases('generated-profile.json').filter(c => NOBODY.test(c.title));
    assert.deepEqual(nobody.map(c => c.title.split(':')[0]).sort(), SECURED);
    assert.equal(nobody.reduce((n, c) => n + c.steps.length, 0), 14);

    const first = await secured.prepare({}, { principals: 'first' });
    prepared.push(first);
    assert.match(first.made.probes.out, /^35 probe\(s\) for 7 operation\(s\) → specs\/fixtures\/cases\/generated-probes\.json \(135 more are graded by generated-profile\.json and left out\)\ncredentials, on 6 operation\(s\) with `security`: 18 without credentials \(0 in the file\) · 42 with credentials spoiled in one respect \(6 in the file\)\n⚠ oracle\.config\.json#principals\.second is not set: no probe is sent as a second principal, so nothing here compares what one principal may see or do with what another made \(a system with one principal has no such question\)\n$/);
    assert.ok(!first.made.profile.out.includes('principals.first is not set'));

    const both = await secured.prepare({}, { principals: 'both' });
    prepared.push(both);
    assert.equal(both.made.probes.out, `43 probe(s) for 7 operation(s) → specs/fixtures/cases/generated-probes.json (139 more are graded by generated-profile.json and left out)\ncredentials, on 6 operation(s) with \`security\`: 18 without credentials (0 in the file) · 42 with credentials spoiled in one respect (6 in the file) · 12 as the second principal, on what the first one made (8 in the file)\n${SPEC_DECIDES}`);
    // What the file keeps is what the profile does not decide: the scheme in another letter case, and what the
    // second principal finds. The order of the checks is the profile's, so that request is a step of a case.
    const kept = both.cases('generated-probes.json').filter(c => c.tags[2]);
    assert.deepEqual(kept.filter(c => c.tags[2] === MALFORMED).map(c => c.title.replace(/^\w+: /, '')), Array(6).fill('Authorization with the scheme written "bearer": a scheme name is case-insensitive (RFC 9110 section 11.1)'));
    assert.equal(kept.filter(c => c.tags[2] === SECOND_PRINCIPAL).length, 8);
    assert.ok(!kept.some(c => /unknown query parameter/.test(c.title)));
    const ordered = both.cases('generated-profile.json').filter(c => c.steps.some(s => /^as a second principal with an unknown query parameter/.test(s.note || '')));
    assert.deepEqual(ordered.map(c => c.title.split(':')[0]).sort(), ON_A_NOTE);
    for (const c of ordered) {
      const step = c.steps.find(s => /^as a second principal/.test(s.note));
      assert.deepEqual([step.expect.status, step.expect.body.code, header(step.http, 'Authorization'), /\{\{rid\}\}/.test(step.http.path)], [422, 'VALIDATION_ERROR', SECOND.Authorization, true]);
      assert.ok(c.derivedFrom.includes('profile HTTP-9 steps 6-9'), c.derivedFrom.join(', '));
      assert.deepEqual([c.steps[0].expect.status, header(c.steps[0].http, 'Authorization')], [201, FIRST.Authorization], 'the first principal makes the note');
    }
    // The principals are part of what the generated files are derived from: a change of them leaves both behind.
    const paths = L.projectPaths(both.root);
    assert.equal(G.fileState(paths).kind, 'current');
    const config = both.json('specs/fixtures/oracle.config.json');
    delete config.principals.second;
    both.write('specs/fixtures/oracle.config.json', config);
    assert.equal(G.fileState(paths).kind, 'differs');
    const stale = await both.oracle('gen-probes');
    assert.match(stale.out, /^170 probe\(s\) for 7 operation\(s\) → specs\/fixtures\/cases\/generated-probes\.json\ncredentials, on 6 operation\(s\) with `security`: 18 without credentials · 42 with credentials spoiled in one respect\n/);
    assert.match(stale.out, /⚠ specs\/fixtures\/cases\/generated-profile\.json is not what gen-profile-cases derives now: every probe is kept\. Run gen-profile-cases first, then gen-probes again/);
    // A credential written into the configuration: neither generator writes a file from it.
    config.principals.first = { Authorization: 'Bearer written-out-credential' };
    both.write('specs/fixtures/oracle.config.json', config);
    for (const command of ['gen-profile-cases', 'gen-probes']) {
      const refused = await both.oracle(command);
      assert.notEqual(refused.code, 0, refused.out);
      assert.match(refused.out, /\$\.principals\.first\.Authorization: holds no \{\{\$env:NAME\}\}\. A credential is a value of the environment/);
      assert.ok(!refused.out.includes('written-out-credential'), refused.out);
    }
    for (const file of ['generated-profile.json', 'generated-probes.json']) assert.ok(!JSON.stringify(both.cases(file)).includes('written-out-credential'), file);
    assert.equal(G.fileState(paths).kind, 'underivable');
  } finally { for (const p of prepared) await p.close(); }
});

/** A broken variant a derived case notices: the operations whose case fails, the case, and the step it fails at. */
const GRADED = {
  'token-without-scheme': { ops: SECURED, group: NOBODY, step: /^Authorization with the credential and no scheme: 401 \(HTTP-9 step 2\)$/ },
  'token-prefix': { ops: SECURED, group: NOBODY, step: /^Authorization with one character after the credential: 401 \(HTTP-9 step 2\)$/ },
  'any-scheme': { ops: SECURED, group: NOBODY, step: /^Authorization with the credential under the scheme Basic: 401 \(HTTP-9 step 2\)$/ },
  'unknown-token-is-guest': { ops: SECURED, group: NOBODY, step: /^Authorization with a credential no principal has: 401 \(HTTP-9 step 2\)$/ },
  'empty-authorization-400': { ops: SECURED, group: NOBODY, step: /^an empty Authorization is no credentials \(HTTP-11, HTTP-9 step 2\)$/ },
  'validation-before-authentication': { ops: SECURED, group: NOBODY, step: /^no credentials and an unknown query parameter: authentication comes before validation \(HTTP-9 steps 2 to 6\)$/ },
  'media-type-before-authentication': { ops: ['createNote', 'updateNote'], group: NOBODY, step: /^no credentials and a content type the operation does not take: authentication comes before the content type \(HTTP-9 steps 2 to 4\)$/ },
  'lookup-before-authentication': { ops: ON_A_NOTE, group: NOBODY, step: /^no credentials, on an id that names nothing: authentication comes before the lookup \(HTTP-9 steps 2 to 8\)$/ },
  'ownership-before-validation': { ops: ON_A_NOTE, group: /: a request the contract does not allow is 422 with every violation, in order \(HTTP-9 step 6, ERR-3\)$/, step: /^as a second principal with an unknown query parameter, on a resource the first one made: validation comes before the lookup and the authorization \(HTTP-9 steps 6 to 9\)$/, expected: 422 },
};
/** A broken variant only a probe shows, when two builds are compared: the family, and which of its probes. */
const PROBED = {
  'scheme-case-sensitive': { family: MALFORMED, probes: () => true },
  'notes-shared': { family: SECOND_PRINCIPAL, probes: c => operationOf(c) !== 'createNote' },
  'keys-shared': { family: SECOND_PRINCIPAL, probes: c => operationOf(c) === 'createNote' },
};
const ROUTE = 'authentication-before-route';

test('the variants of the secured build are the ones these tests account for', () => {
  assert.deepEqual(Object.keys(secured.VARIANTS).sort(), [...Object.keys(GRADED), ...Object.keys(PROBED), ROUTE].sort());
});

test('the secured build passes every derived case, and each broken variant fails the case that states its rule', async () => {
  const names = [...Object.keys(GRADED), ROUTE];
  const p = await secured.prepare({ twin: {}, ...Object.fromEntries(names.map(name => [name, { variant: name }])) });
  try {
    const profile = p.cases('generated-profile.json');
    const byId = new Map(profile.map(c => [c.id, c]));
    assert.equal(profile.length, 51);
    // Two instances of the build that follows the profile, each with credentials of its own.
    for (const target of ['default', 'twin']) {
      const { code, out } = await p.oracle('run', '--target', target);
      assert.equal(code, 0, out);
      assert.ok(out.includes(`51/51 passed, 0 failed, 0 errored on "${target}"`), out);
    }
    await pool(names, 6, async name => {
      const { code, out } = await p.oracle('run', '--target', name);
      assert.equal(code, 1, `${name}:\n${out}`);
      const results = p.report(`run-${name}`).results;
      assert.equal(results.filter(r => r.status === 'error').length, 0, `${name}:\n${out}`);
      const failing = results.filter(r => r.status === 'fail').map(r => ({ c: byId.get(r.id), f: r.failures[0] }));
      if (name === ROUTE) {
        // The route comes first: a path or a method the contract does not have is 404 or 405 to anybody.
        assert.equal(failing.length, 5, out);
        for (const { c, f } of failing) {
          assert.match(c.title, /^A path the contract does not declare is 404 \(HTTP-5\)$|: a trailing slash is 404 and an undeclared method is 405 with Allow \(HTTP-4, HTTP-5\)$/);
          assert.deepEqual([f.path, [404, 405].includes(f.expected), f.actual], ['status', true, 401], c.title);
        }
        return;
      }
      const { ops, group, step, expected = 401 } = GRADED[name];
      assert.deepEqual(failing.map(({ c }) => c.title.split(':')[0]).sort(), ops, `${name}:\n${out}`);
      for (const { c, f } of failing) {
        assert.match(c.title, group, name);
        assert.match(c.steps[f.step - 1].note, step, `${name}: ${c.title}`);
        assert.deepEqual([f.path, f.expected], ['status', expected], `${name}: ${c.title}`);
      }
    });
  } finally { await p.close(); }
});

test('what the profile leaves to SPEC shows when two builds are compared, and no derived case decides it', async () => {
  const names = Object.keys(PROBED);
  // Each variant is compared with an instance of its own of the build that follows the profile.
  const p = await secured.prepare({ twin: {}, ...Object.fromEntries(names.flatMap(name => [[name, { variant: name }], [`beside-${name}`, {}]])) });
  try {
    const probes = p.cases('generated-probes.json');
    assert.equal(probes.length, 43);
    await pool(['twin', ...names], 4, async name => {
      const beside = name === 'twin' ? 'default' : `beside-${name}`;
      const run = await p.oracle('run', '--target', name);
      assert.equal(run.code, 0, `${name}: no derived case states what SPEC has to say\n${run.out}`);
      const diff = await p.oracle('diff', '--a', beside, '--b', name, '--suite', 'generated');
      const report = p.report(`diff-${beside}-${name}`);
      assert.deepEqual([report.totalCases, report.errored], [43, 0], diff.out);
      const differing = [...new Set(report.divergences.map(d => d.case))].sort();
      if (name === 'twin') {
        // Two builds that follow the profile and one SPEC, each known to the oracle by other credentials: no difference.
        assert.deepEqual([diff.code, differing], [0, []], diff.out);
        return;
      }
      const { family: tag, probes: which } = PROBED[name];
      assert.equal(diff.code, 1, `${name}:\n${diff.out}`);
      assert.deepEqual(differing, probes.filter(c => c.tags[2] === tag && which(c)).map(c => c.id).sort(), `${name}:\n${diff.out}`);
    });
    // No report, no kept observation and no case holds a credential: only the environment of the oracle did.
    const files = fs.readdirSync(p.root, { recursive: true }).map(rel => path.join(p.root, String(rel))).filter(file => fs.statSync(file).isFile());
    assert.ok(files.some(file => /diff-default-twin\.json$/.test(file)) && files.some(file => /run-twin\.json$/.test(file)));
    assert.equal(p.tokens.length, 2 * (2 + 2 * names.length));
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      for (const token of p.tokens) assert.ok(!text.includes(token), `${path.relative(p.root, file)} holds a credential`);
    }
  } finally { await p.close(); }
});

test('a variable a principal names that a target does not have is said before the cases that need it', async () => {
  // `bare`: a target whose environment names no credential.
  const p = await secured.prepare({ bare: { env: {} } });
  try {
    const profile = p.cases('generated-profile.json');
    const route = profile.find(c => c.title === 'A path the contract does not declare is 404 (HTTP-5)');
    const list = profile.find(c => /^listNotes: a request that authenticates nobody/.test(c.title));
    const missing = await p.oracle('run', '--target', 'bare', '--case', `${route.id},${list.id}`);
    assert.equal(missing.code, 1, missing.out);
    assert.ok(missing.out.includes('⚠ not set in the environment of target "bare": NOTES_FIRST_TOKEN (sent by 1 case(s)). Each of those cases ends in an error. A variable that oracle.config.json#principals names holds the credential of that principal: set it where the oracle runs, or for this target alone in targets.bare.env\n'), missing.out);
    assert.match(missing.out, new RegExp(`✓ ${route.id} `));
    assert.match(missing.out, new RegExp(`! ${list.id} [^\\n]*\\n    error: environment variable NOTES_FIRST_TOKEN is not set\\n`));
    assert.ok(missing.out.includes('1/2 passed, 0 failed, 1 errored on "bare"'), missing.out);
    // The other target has it: nothing is said there.
    const whole = await p.oracle('run', '--case', `${route.id},${list.id}`);
    assert.equal(whole.code, 0, whole.out);
    assert.ok(!whole.out.includes('not set in the environment'), whole.out);
    // Two targets compared: the one without it is named.
    const diff = await p.oracle('diff', '--a', 'default', '--b', 'bare', '--case', list.id);
    assert.equal(diff.code, 1, diff.out);
    assert.ok(diff.out.includes('⚠ not set in the environment of target "bare": NOTES_FIRST_TOKEN (sent by 1 case(s))') && !diff.out.includes('of target "default"'), diff.out);
  } finally { await p.close(); }
});
