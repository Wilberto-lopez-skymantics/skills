#!/usr/bin/env node
/**
 * `oracle.cjs gen-profile-cases`: graded cases derived from the contracts and the Equivalence Profile
 * (specs/.sdd/scripts/profile-cases.cjs).
 *   - On the notes-service example: the file the example holds is what the generator derives, and what the
 *     phases, an exclusion, a profile override, `sdd.cjs check` and `oracle.cjs gen-probes` make of it.
 *   - On a small secured API written here: credentials, a response member the contract does not let the
 *     generator derive, a header the project makes contractual, and what it reports instead of guessing.
 *     (What `security` adds to the probes, and a build that answers them: tests/auth-probes.test.cjs.)
 * Whether the generated expectations are right is graded elsewhere: tests/oracle-reference.test.cjs runs them
 * against a reference build of the example and against every broken variant of it.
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
const { spawnSync } = require('child_process');

const TEMPLATE = path.resolve(__dirname, '..');
const SCRIPTS = path.join(TEMPLATE, 'specs/.sdd/scripts');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');
const L = require(path.join(SCRIPTS, 'sdd-lib.cjs'));
const G = require(path.join(SCRIPTS, 'profile-cases.cjs'));
const P = require(path.join(SCRIPTS, 'probes.cjs'));

const PROFILE = 'specs/fixtures/cases/generated-profile.json';
const PROBES = 'specs/fixtures/cases/generated-probes.json';
const CONFIG = 'specs/fixtures/oracle.config.json';
const MANIFEST = 'specs/contracts/manifest.json';

/** A throwaway directory, removed when this process ends (set SDD_TEST_KEEP=1 to look at what a test left). */
const scratch = [];
process.on('exit', () => {
  if (process.env.SDD_TEST_KEEP) return;
  for (const dir of scratch) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a locked file: left to the system */ } }
});

function project(fill) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-profile-'));
  scratch.push(root);
  const at = rel => path.join(root, rel);
  for (const dir of ['specs/fixtures/cases', 'specs/contracts', 'specs/.sdd/_config', 'specs/logs']) fs.mkdirSync(at(dir), { recursive: true });
  const cli = script => (...args) => {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args, '--root', root], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const p = {
    root,
    at,
    json: rel => JSON.parse(fs.readFileSync(at(rel), 'utf8')),
    write: (rel, value) => fs.writeFileSync(at(rel), JSON.stringify(value, null, 2)),
    /** Read a JSON file, let `f` change it, write it back. */
    change: (rel, f) => { const value = p.json(rel); f(value); p.write(rel, value); },
    oracle: cli('oracle.cjs'),
    sdd: cli('sdd.cjs'),
    build: () => G.build(L.projectPaths(root)),
  };
  fill(p);
  return p;
}
/** The notes-service frozen set: `sdd.cjs check` passes on it. */
const example = () => project(p => fs.cpSync(EXAMPLE, p.at('specs'), { recursive: true }));

const requestsOf = c => c.steps.flatMap(s => (s.http ? [s.http] : s.parallel));
const answersOf = c => c.steps.flatMap(s => (s.http ? [s.expect] : s.expect.responses));
const titled = (cases, title) => {
  const found = cases.filter(c => (title instanceof RegExp ? title.test(c.title) : c.title === title));
  assert.equal(found.length, 1, `${found.length} case(s) titled ${title}:\n${cases.map(c => `  ${c.title}`).join('\n')}`);
  return found[0];
};
const header = (http, name) => Object.entries(http.headers || {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
const inOrder = (a, b) => (a.in !== b.in ? a.in < b.in : a.pointer !== b.pointer ? a.pointer < b.pointer : a.issue <= b.issue);

// ---------- the notes-service example ----------

test('the example holds exactly what the generator derives, and writes no profile-only case by hand', () => {
  const p = example();
  const made = p.build();
  const file = p.json(PROFILE);
  const how = 'the example is behind the generator: run `node specs/.sdd/scripts/oracle.cjs gen-profile-cases --root specs/.sdd/_config/examples/notes-service`, then gen-probes';
  assert.deepEqual(file.cases.map(c => c.title), made.file.cases.map(c => c.title), how);
  assert.deepEqual(file.cases, made.file.cases, how);
  assert.deepEqual(file.generator, { command: 'oracle.cjs gen-profile-cases', version: G.GENERATOR_VERSION, notGenerated: [] });
  assert.deepEqual([made.unphased, made.unusedExcludes], [[], []]);
  // Ids are positions in the generator's output; every case is one the pipeline treats as generated, in a phase.
  assert.deepEqual(made.cases.map(c => c.id), made.cases.map((_, i) => `PROF-${String(i + 1).padStart(3, '0')}`));
  for (const c of made.cases) {
    assert.ok(L.isGeneratedProfileCase(c), `${c.id} cites something that is neither a profile rule nor a contract entry: ${c.derivedFrom.join(', ')}`);
    assert.ok(Number.isInteger(c.phase) && c.phase >= 1, `${c.id} has no phase`);
    assert.deepEqual(c.tags, ['generated', 'profile']);
  }
  // What is left to write by hand needs SPEC.md or a decision: a case that cites only the profile and the contracts is the generator's.
  const hand = L.loadCases(L.projectPaths(p.root)).cases.filter(c => !c.probe && c.suite !== G.SUITE);
  assert.ok(hand.length > 0);
  for (const c of hand) assert.ok(!c.derivedFrom.every(d => /^(profile|openapi|errors|statecharts)\b/.test(d)), `${c.id} cites only the profile and the contracts: the generator derives such a case`);
});

test('a generated 422 lists every violation, each once, in the order of ERR-3', () => {
  const lists = example().build().cases.flatMap(c => answersOf(c)).filter(e => e.status === 422 && e.body && e.body.code === 'VALIDATION_ERROR').map(e => e.body.errors);
  assert.ok(lists.length > 20);
  for (const errors of lists) {
    assert.ok(errors.length >= 1);
    for (let i = 1; i < errors.length; i++) assert.ok(inOrder(errors[i - 1], errors[i]), JSON.stringify(errors));
    assert.equal(new Set(errors.map(e => `${e.in} ${e.pointer}`)).size, errors.length, `one violation per member: ${JSON.stringify(errors)}`);
  }
  // The order is by place, then pointer: a body violation before a header's, and "/body" before "/title".
  const mixed = lists.filter(errors => new Set(errors.map(e => e.in)).size > 1);
  assert.ok(mixed.length >= 1, 'no generated request violates the contract in two places at once');
  assert.ok(lists.some(errors => errors.filter(e => e.in === 'body').length > 1), 'no generated request has two body violations');
});

test('gen-profile-cases: a dry run writes nothing; the file names its generator; a file the command did not write is never overwritten', () => {
  const p = example();
  const kept = p.json(PROFILE);
  fs.rmSync(p.at(PROFILE));
  const dry = p.oracle('gen-profile-cases', '--dry-run');
  assert.equal(dry.code, 0, dry.out);
  assert.match(dry.out, new RegExp(`^${kept.cases.length} profile case\\(s\\), \\d+ step\\(s\\) \\(dry run: nothing written\\)$`, 'm'));
  assert.match(dry.out, /^ {2}PROF-001 {2}phase 1 {2}\[1\] {2}A path the contract does not declare is 404 \(HTTP-5\)$/m);
  assert.match(dry.out, /^phases \([^)]*\): getHealth 1 · createNote 2 · getNote 2 · listNotes 3 · deleteNote 4 · updateNote 4 · publishNote 5$/m);
  assert.ok(!fs.existsSync(p.at(PROFILE)));

  const made = p.oracle('gen-profile-cases');
  assert.equal(made.code, 0, made.out);
  assert.match(made.out, /profile case\(s\), \d+ step\(s\) → specs\/fixtures\/cases\/generated-profile\.json\n/);
  assert.match(made.out, /^next: oracle\.cjs run --suite generated-profile against the prototype/m);
  assert.doesNotMatch(made.out, /re-freeze/, 'no lock, nothing frozen yet');
  assert.deepEqual(p.json(PROFILE), kept);
  assert.equal(p.json(PROFILE).suite, 'generated-profile');

  const elsewhere = p.at('specs/changes/profile.json');
  fs.mkdirSync(path.dirname(elsewhere), { recursive: true });
  assert.equal(p.oracle('gen-profile-cases', '--out', elsewhere).code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(elsewhere, 'utf8')).cases, kept.cases);
  // Among the fixtures the file has one name: under another, nothing would compare it with the contracts.
  const beside = p.oracle('gen-profile-cases', '--out', p.at('specs/fixtures/cases/generated-profile-copy.json'));
  assert.equal(beside.code, 2, beside.out);
  assert.match(beside.out, /--out specs\/fixtures\/cases\/generated-profile-copy\.json: among the fixtures this command writes specs\/fixtures\/cases\/generated-profile\.json only/);
  assert.ok(!fs.existsSync(p.at('specs/fixtures/cases/generated-profile-copy.json')));

  // A file of that name written by a project script (before this command existed) has no generator block.
  p.change(PROFILE, file => { delete file.generator; file.cases = file.cases.slice(0, 2); });
  const refused = p.oracle('gen-profile-cases');
  assert.equal(refused.code, 2, refused.out);
  assert.match(refused.out, /specs\/fixtures\/cases\/generated-profile\.json exists and was not written by this command \(it has no "generator" block\)/);
  assert.equal(p.json(PROFILE).cases.length, 2, 'left as it was');
});

test('phases: a generated case joins the phase in which every operation it calls is built', () => {
  const p = example();
  const cases = p.build().cases;
  assert.equal(titled(cases, 'A path the contract does not declare is 404 (HTTP-5)').phase, 1, 'the first phase of all');
  assert.equal(titled(cases, /^\/notes\/\{id\}: a trailing slash is 404/).phase, 4, 'Allow lists GET (phase 2), PATCH and DELETE (phase 4)');
  assert.equal(titled(cases, /^createNote: a created resource is returned in full/).phase, 2);
  assert.equal(titled(cases, /^createNote: a request repeated with its key/).phase, 3, 'it ends with a look at the list, built in phase 3');
  assert.equal(titled(cases, /^publishNote: a key already used by createNote/).phase, 5);

  // The first phase of an operation is the earliest hand-written case that calls it; no such case calls getHealth.
  p.change(CONFIG, c => { delete c.profileCases; });
  const none = p.oracle('gen-profile-cases');
  assert.equal(none.code, 2, none.out);
  assert.match(none.out, /^no phase is known for getHealth: .* State the phase in specs\/fixtures\/oracle\.config\.json: "profileCases": \{ "phases": \{ "getHealth": <N> \} \}$/m);
  // A dry run still lists every case: before a domain case exists, it says which requests need none.
  const early = p.oracle('gen-profile-cases', '--dry-run');
  assert.equal(early.code, 0, early.out);
  assert.match(early.out, /^ {2}PROF-006 {2}phase \? {2}\[1\] {2}getHealth: the health endpoint answers ok \(HTTP-6\)$/m);
  assert.match(early.out, /^ {2}PROF-021 {2}phase 2 {2}\[2\] {2}createNote: a created resource is returned in full/m);
  assert.match(early.out, /^no phase yet for getHealth: the file is written once each has one/m);
  for (const f of fs.readdirSync(p.at('specs/fixtures/cases'))) if (f !== 'generated-profile.json') fs.rmSync(p.at(`specs/fixtures/cases/${f}`));
  const first = p.oracle('gen-profile-cases', '--dry-run');
  assert.equal(first.code, 0, first.out);
  assert.match(first.out, new RegExp(`^${cases.length} profile case\\(s\\), \\d+ step\\(s\\) \\(dry run: nothing written\\)$`, 'm'));
  assert.match(first.out, /^phases \([^)]*\): none known yet$/m);
  assert.match(first.out, /^no phase yet for createNote, deleteNote, getHealth, getNote, listNotes, publishNote, updateNote: /m);
  assert.doesNotMatch(first.out, /phase \d/);

  // A stated phase wins over the hand-written cases.
  const again = example();
  again.change(CONFIG, c => { c.profileCases = { phases: { getHealth: 1, listNotes: 2 } }; });
  const stated = again.build();
  assert.equal(stated.phases.listNotes, 2);
  assert.equal(titled(stated.cases, /^createNote: a request repeated with its key/).phase, 2);
  // ... and the file on disk is then no longer what the generator derives.
  const stale = again.sdd('check');
  assert.notEqual(stale.code, 0, stale.out);
  assert.match(stale.out, /✗ specs\/fixtures\/cases\/generated-profile\.json is not what `oracle\.cjs gen-profile-cases` derives from the contracts, oracle\.config\.json and the phases of the hand-written cases now \(\d+ case\(s\) differ: PROF-\d+/);
});

test('check: the generated file is compared with what the generator derives; another version and a project script\'s file are left alone', () => {
  const p = example();
  const ok = p.sdd('check');
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /· generated profile cases: \d+, as `oracle\.cjs gen-profile-cases` derives them \(0 not generated: each with its reason in specs\/fixtures\/cases\/generated-profile\.json\)\n/);
  assert.match(ok.out, /PASS \(0 warning\(s\)\)/);
  // The freeze presents the cases as written by hand, generated, and probes: the line gives the three.
  const held = L.loadCases(L.projectPaths(p.root)).cases;
  assert.match(ok.out, new RegExp(`· cases: ${held.length} \\(${held.filter(L.isGeneratedProfileCase).length} generated, ${held.filter(c => c.probe).length} probe\\); invariants in SPEC\\.md: 4\\n`));

  // An expectation edited by hand is an expectation nobody derived.
  const pristine = p.json(PROFILE);
  const health = pristine.cases.findIndex(c => /the health endpoint answers ok/.test(c.title));
  p.change(PROFILE, file => { file.cases[health].steps[0].expect.body = { status: 'up' }; });
  const edited = p.sdd('check');
  assert.notEqual(edited.code, 0, edited.out);
  assert.match(edited.out, new RegExp(`✗ specs/fixtures/cases/generated-profile\\.json is not what [^\\n]* now \\(1 case\\(s\\) differ: ${pristine.cases[health].id}\\): it was edited by hand, or an input changed\\. Regenerate it, then the probes`));
  assert.doesNotMatch(edited.out, /generated-probes\.json is not what/, 'one thing to fix at a time');

  // A file of another generator version stays valid as frozen: nothing compares it, and nothing judges the probes beside it.
  p.write(PROFILE, { ...pristine, generator: { ...pristine.generator, version: G.GENERATOR_VERSION + 1 }, cases: pristine.cases.slice(1) });
  const other = p.sdd('check');
  assert.match(other.out, new RegExp(`⚠ specs/fixtures/cases/generated-profile\\.json was written by generator version ${G.GENERATOR_VERSION + 1}; this pipeline's is ${G.GENERATOR_VERSION}\\. It stays valid as frozen`));
  assert.doesNotMatch(other.out, /is not what/);

  // A project script's file under the same name: said once, not compared. Its probes are the tool's own: all of them.
  const { generator, ...foreign } = pristine;
  assert.ok(generator);
  p.write(PROFILE, foreign);
  const script = p.sdd('check');
  assert.equal(script.code, 0, script.out);
  assert.match(script.out, /⚠ specs\/fixtures\/cases\/generated-profile\.json has no "generator" block: it was not written by `oracle\.cjs gen-profile-cases`/);
  assert.match(script.out, /⚠ specs\/fixtures\/cases\/generated-probes\.json is not what `oracle\.cjs gen-probes` derives now: \d+ probe\(s\) are missing \(GEN-001, /);
});

test('exclude: a case the project turns off is dropped with its reason, the others keep their ids, and the probes it graded come back', () => {
  const p = example();
  const before = p.build();
  const title = 'deleteNote: a request the contract does not allow is 422 with every violation, in order (HTTP-9 step 6, ERR-3)';
  const reason = 'DEC009: deleteNote accepts a "force" query parameter that the contract cannot express yet.';
  const gone = titled(before.cases, title);
  p.change(CONFIG, c => { c.profileCases.exclude = [{ title: 'deleteNote: a request the contract does not allow*', reason }, { title: 'archiveNote: *', reason: 'There is no such operation in this contract.' }]; });

  const out = p.oracle('gen-profile-cases');
  assert.equal(out.code, 0, out.out);
  assert.match(out.out, new RegExp(`^${before.cases.length - 1} profile case\\(s\\)`));
  assert.match(out.out, /^not generated \(1\); /m);
  assert.ok(out.out.includes(`  - ${title}: excluded in oracle.config.json#profileCases: ${reason}\n`), out.out);
  assert.match(out.out, /^⚠ oracle\.config\.json#profileCases\.exclude: "archiveNote: \*" matches no generated case$/m);
  const file = p.json(PROFILE);
  assert.deepEqual(file.cases.map(c => c.id), before.cases.filter(c => c !== gone).map(c => c.id), 'ids are given before a case is dropped');
  assert.deepEqual(file.generator.notGenerated, [{ what: title, why: `excluded in oracle.config.json#profileCases: ${reason}` }]);

  // The requests of the dropped case are graded by nothing now: until gen-probes runs again they are in no file.
  const probes = p.json(PROBES).cases.length;
  const lacking = p.sdd('check');
  assert.match(lacking.out, /· generated profile cases: \d+, as `oracle\.cjs gen-profile-cases` derives them \(1 not generated: /);
  assert.match(lacking.out, /⚠ specs\/fixtures\/cases\/generated-probes\.json is not what `oracle\.cjs gen-probes` derives now: \d+ probe\(s\) are missing \(GEN-\d+[^)]*\) — a request that is in no case and no probe is compared by nothing\. Run gen-probes again/);
  const again = p.oracle('gen-probes');
  assert.equal(again.code, 0, again.out);
  const back = p.json(PROBES).cases;
  assert.ok(back.length > probes);
  assert.ok(back.filter(c => /^deleteNote: /.test(c.title)).length >= gone.steps.length - 2, 'the probes of the excluded case');
  assert.doesNotMatch(p.sdd('check').out, /generated-probes\.json is not what/);

  // A reason is a sentence, not a mark.
  p.change(CONFIG, c => { c.profileCases.exclude = [{ title, reason: 'flaky' }]; });
  assert.match(p.sdd('check').out, /✗ [^\n]*profileCases\.exclude\[0\]\.reason/);
});

test('a rule the project overrides drops every case that states it, and only those', () => {
  const p = example();
  const before = p.build().cases;
  p.change(MANIFEST, m => { m.profileOverrides = [{ rule: 'PAGE-2', override: 'pages carry a total count', decision: 'DEC003' }]; });
  const made = p.build();
  const dropped = made.notGenerated.filter(n => n.why === 'the project overrides PAGE-2 (manifest.profileOverrides, DEC003): what the override means for this case is a domain case').map(n => n.what);
  assert.deepEqual(dropped.sort(), before.filter(c => /^listNotes: /.test(c.title) && !/a request the contract does not allow|a number in the query is plain digits/.test(c.title)).map(c => c.title).sort(), 'the cases that state a page');
  assert.equal(made.notGenerated.length, dropped.length);
  assert.equal(made.cases.length, before.length - dropped.length);
  for (const c of made.cases) {
    assert.ok(!c.derivedFrom.some(d => /^profile PAGE-2\b/.test(d)), c.title);
    assert.ok(!requestsOf(c).some(h => h.method === 'GET' && h.path === '/notes' && !h.query), `${c.title} still looks at a page of the collection`);
  }
  // A case of another family loses its look at the collection and nothing else.
  const replay = [before, made.cases].map(list => titled(list, /^createNote: a request repeated with its key/));
  assert.equal(replay[1].steps.length, replay[0].steps.length - 1);
  assert.deepEqual(replay[1].steps, replay[0].steps.slice(0, -1));
});

test('gen-probes: a probe that a current generated case grades is left out; beside any other file every probe is kept', () => {
  const p = example();
  const made = p.build();
  fs.rmSync(p.at(PROFILE));
  const whole = p.oracle('gen-probes');
  assert.equal(whole.code, 0, whole.out);
  const all = p.json(PROBES).cases;
  assert.match(whole.out, new RegExp(`^${all.length} probe\\(s\\) for 7 operation\\(s\\) → specs/fixtures/cases/generated-probes\\.json\\n$`));
  assert.deepEqual(all.map(c => c.id), all.map((_, i) => `GEN-${String(i + 1).padStart(3, '0')}`));
  assert.ok(made.graded.size > 50 && [...made.graded].every(t => all.some(c => c.title === t)), 'a graded title that is no probe');

  assert.equal(p.oracle('gen-profile-cases').code, 0);
  const less = p.oracle('gen-probes');
  const left = p.json(PROBES).cases;
  assert.match(less.out, new RegExp(`^${left.length} probe\\(s\\) for 7 operation\\(s\\) → specs/fixtures/cases/generated-probes\\.json \\(${made.graded.size} more are graded by generated-profile\\.json and left out\\)\\n$`));
  assert.equal(left.length, all.length - made.graded.size);
  assert.deepEqual(left, all.filter(c => !made.graded.has(c.title)), 'a probe keeps its id and its steps');
  assert.deepEqual(left, JSON.parse(fs.readFileSync(path.join(EXAMPLE, 'fixtures/cases/generated-probes.json'), 'utf8')).cases, 'the example holds these probes');
  // What is left has no answer in the profile: a success, whose body the contract and SPEC.md decide.
  assert.ok(left.every(c => /baseline request|maxLength|round-trips|NFC|NFD|leading zero/.test(c.title)), left.map(c => c.title).join('\n'));

  // A stale profile file grades nothing.
  p.change(PROFILE, file => { file.cases.pop(); });
  const stale = p.oracle('gen-probes');
  assert.match(stale.out, new RegExp(`^${all.length} probe\\(s\\) for 7 operation\\(s\\)`));
  assert.match(stale.out, /⚠ specs\/fixtures\/cases\/generated-profile\.json is not what gen-profile-cases derives now: every probe is kept\. Run gen-profile-cases first, then gen-probes again/);
  assert.deepEqual(p.json(PROBES).cases, all);
});

// ---------- a small secured API ----------

const ref = name => ({ $ref: `#/components/schemas/${name}` });
const json = schema => ({ 'application/json': { schema } });
const problem = { $ref: '#/components/responses/Problem' };
const IF_MATCH = { name: 'If-Match', in: 'header', required: false, schema: { type: 'string' } };
const KEY = { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', format: 'uuid' } };
const TASKS = {
  openapi: '3.1.0',
  info: { title: 'Tasks', version: '1.0.0' },
  security: [{ bearer: [] }],
  paths: {
    '/healthz': {
      get: { operationId: 'getHealth', security: [], responses: { 200: { description: 'up', content: json({ type: 'object', required: ['status'], additionalProperties: false, properties: { status: { type: 'string', const: 'ok' } } }) }, 422: problem } },
    },
    '/tasks': {
      get: {
        operationId: 'listTasks',
        parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } }, { name: 'cursor', in: 'query', schema: { type: 'string' } }],
        responses: { 200: { description: 'a page', content: json(ref('TaskList')) }, 401: problem, 422: problem },
      },
      post: {
        operationId: 'createTask',
        parameters: [KEY],
        requestBody: { required: true, content: json(ref('TaskCreate')) },
        responses: { 201: { description: 'created', headers: { Location: { schema: { type: 'string' } }, ETag: { schema: { type: 'string' } } }, content: json(ref('Task')) }, 400: problem, 401: problem, 409: problem, 415: problem, 422: problem },
      },
    },
    '/tasks/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
      get: { operationId: 'getTask', responses: { 200: { description: 'the task', headers: { ETag: { schema: { type: 'string' } } }, content: json(ref('Task')) }, 401: problem, 404: problem, 422: problem } },
      put: {
        operationId: 'replaceTask',
        parameters: [IF_MATCH],
        requestBody: { required: true, content: json(ref('TaskCreate')) },
        responses: { 200: { description: 'replaced', headers: { ETag: { schema: { type: 'string' } } }, content: json(ref('Task')) }, 400: problem, 401: problem, 404: problem, 412: problem, 415: problem, 422: problem, 428: problem },
      },
      delete: { operationId: 'deleteTask', parameters: [IF_MATCH], responses: { 204: { description: 'deleted' }, 401: problem, 404: problem, 412: problem, 422: problem, 428: problem } },
    },
  },
  components: {
    securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
    responses: { Problem: { description: 'problem details', content: { 'application/problem+json': { schema: { type: 'object' } } } } },
    schemas: {
      TaskCreate: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string', minLength: 1, maxLength: 50 }, done: { type: 'boolean', default: false } } },
      Task: {
        type: 'object',
        required: ['id', 'name', 'done', 'owner', 'version', 'created_at', 'updated_at'],
        additionalProperties: false,
        properties: { id: { type: 'string', format: 'uuid' }, name: { type: 'string', minLength: 1, maxLength: 50 }, done: { type: 'boolean' }, owner: { type: 'string' }, version: { type: 'integer', minimum: 1 }, created_at: { type: 'string', format: 'date-time' }, updated_at: { type: 'string', format: 'date-time' } },
      },
      TaskList: {
        type: 'object',
        required: ['data', 'pagination'],
        additionalProperties: false,
        properties: { data: { type: 'array', items: ref('Task') }, pagination: { type: 'object', required: ['next_cursor', 'has_more'], additionalProperties: false, properties: { next_cursor: { type: ['string', 'null'] }, has_more: { type: 'boolean' } } } },
      },
    },
  },
};
const CODES = [
  ['MALFORMED_REQUEST', 400], ['UNAUTHENTICATED', 401], ['NOT_FOUND', 404], ['METHOD_NOT_ALLOWED', 405], ['IDEMPOTENCY_IN_FLIGHT', 409, true], ['PRECONDITION_FAILED', 412],
  ['UNSUPPORTED_MEDIA_TYPE', 415], ['VALIDATION_ERROR', 422], ['IDEMPOTENCY_KEY_MISMATCH', 422], ['PRECONDITION_REQUIRED', 428],
].map(([code, status, retryable = false]) => ({ code, title: code.toLowerCase().replace(/_/g, ' '), status, retryable, description: code }));
const SECURED = ['listTasks', 'createTask', 'getTask', 'replaceTask', 'deleteTask'];
const TOKEN = { Authorization: 'Bearer {{$env:TASKS_TOKEN}}' };

/** The generator's result for the tasks API. `contract` changes the OpenAPI document, `errors` the catalogue, `overrides` the profile rules the project reads another way. */
function tasksProject({ config = {}, contract = () => {}, errors = CODES, overrides = [] } = {}) {
  return project(q => {
    const doc = structuredClone(TASKS);
    contract(doc);
    q.write(MANIFEST, { projectType: 'backend-service', interfaces: ['http'], artifacts: { openapi: 'openapi.json', errors: 'errors.json' }, profileOverrides: overrides });
    q.write('specs/contracts/openapi.json', doc);
    q.write('specs/contracts/errors.json', { typeBaseUri: 'https://errors.tasks.example/', errors });
    const { profileCases = {}, ...rest } = config;
    q.write(CONFIG, { targets: { default: { baseUrl: 'http://127.0.0.1:1' } }, buildEnv: { SDD_MUTATION_DELAY_MS: '150' }, ...rest, profileCases: { phases: Object.fromEntries(['getHealth', ...SECURED].map(id => [id, 1])), ...profileCases } });
  });
}
const tasks = options => tasksProject(options).build();
const CREDENTIALS = /: a request that authenticates nobody is 401, whatever else is wrong with it \(HTTP-9 step 2\)$/;
const FIRST = { principals: { first: TOKEN } };

test('a secured operation without a principal: the 401 case is generated, since it needs no credentials, and nothing else', () => {
  const made = tasks();
  assert.deepEqual(made.unphased, []);
  const anonymous = made.cases.filter(c => CREDENTIALS.test(c.title));
  assert.deepEqual(anonymous.map(c => c.title.split(':')[0]).sort(), [...SECURED].sort());
  for (const c of anonymous) {
    assert.ok(c.steps.length >= 2, c.title);
    for (const step of c.steps) {
      assert.equal(header(step.http, 'Authorization'), undefined);
      assert.deepEqual([step.expect.status, step.expect.body.code, step.expect.body.instance], [401, 'UNAUTHENTICATED', step.http.path]);
      assert.ok(!/\{\{rid\}\}/.test(step.http.path), 'no resource is needed: no credentials to make one');
    }
    assert.ok(c.derivedFrom.includes('profile HTTP-9 step 2') && c.derivedFrom.includes('errors UNAUTHENTICATED') && c.derivedFrom.includes(`openapi ${c.title.split(':')[0]} 401`), c.derivedFrom.join(', '));
  }
  // Authentication comes before the content type, the body and the lookup: one request fails each of them as well.
  const create = titled(anonymous, /^createTask: /);
  assert.deepEqual(create.steps.map(s => [header(s.http, 'Content-Type'), Object.keys(s.http.query || {}).length]), [[undefined, 0], [undefined, 1], ['text/plain', 0]]);
  assert.match(titled(anonymous, /^getTask: /).steps[0].note, /on an id that names nothing: authentication comes before the lookup/);

  // Every other request to a secured operation would need credentials: none is generated, and the output says so.
  for (const c of made.cases.filter(x => !CREDENTIALS.test(x.title))) {
    for (const http of requestsOf(c)) {
      const answer = c.steps.find(s => s.http === http).expect.status;
      assert.ok(http.path.startsWith('/healthz') || [404, 405].includes(answer), `${c.title}: ${http.method} ${http.path} → ${answer}`);
    }
  }
  for (const id of SECURED) assert.ok(made.notGenerated.some(n => n.what === `${id}: every case but the one without credentials` && /needs authentication and oracle\.config\.json#principals\.first is not set/.test(n.why)), id);
  assert.ok(made.notGenerated.some(n => n.what === 'createTask: create and read back' && n.why === 'createTask needs authentication and oracle.config.json#principals.first is not set'));
});

test('a secured operation with a first principal: every request carries its headers, but the ones that state what happens without', () => {
  const made = tasks({ config: FIRST });
  const families = made.cases.map(c => c.title);
  for (const expected of [/^createTask: a created resource is returned in full with Location and ETag/, /^createTask: "name" is normalized to NFC/, /^createTask: a request repeated with its key/, /^replaceTask: any If-Match other than the current strong tag is 412/, /^deleteTask: delete answers 204/, /^listTasks: pages are newest first/, /^listTasks: without limit a page holds 20 items/]) {
    assert.ok(families.some(t => expected.test(t)), `${expected} in\n${families.join('\n')}`);
  }
  for (const c of made.cases) {
    for (const http of requestsOf(c)) {
      const open = http.path.startsWith('/healthz') || !/^\/tasks(\/[^/]+)?$/.test(http.path) || (http.path === '/tasks' && !['GET', 'POST'].includes(http.method)) || (http.path !== '/tasks' && !['GET', 'PUT', 'DELETE'].includes(http.method));
      const sent = header(http, 'Authorization');
      if (!CREDENTIALS.test(c.title)) { assert.equal(sent, open ? undefined : TOKEN.Authorization, `${c.title}: ${http.method} ${http.path}`); continue; }
      // In the case about credentials only the request that makes the resource is the principal's.
      const answer = c.steps.find(s => s.http === http).expect.status;
      assert.ok(answer === 201 ? sent === TOKEN.Authorization : answer === 401 && sent !== TOKEN.Authorization, `${c.title}: ${http.method} ${http.path} with ${JSON.stringify(sent)} → ${answer}`);
    }
  }
  // With a principal the same case also sends its credential spoiled in one respect, and asks an existing resource without any.
  const read = titled(made.cases, /^getTask: a request that authenticates nobody/);
  assert.deepEqual(read.steps.map(s => [s.expect.status, header(s.http, 'Authorization'), /\{\{rid\}\}/.test(s.http.path)]), [
    [201, TOKEN.Authorization, false],
    [401, undefined, false],
    [401, undefined, false],
    [401, undefined, true],
    [401, '', false],
    [401, 'Bearer probe-not-a-credential', false],
    [401, 'Bearer {{$env:TASKS_TOKEN}}x', false],
    [401, 'Bearer', false],
    [401, '{{$env:TASKS_TOKEN}}', false],
    [401, 'Basic {{$env:TASKS_TOKEN}}', false],
  ]);
  assert.ok(read.derivedFrom.includes('profile HTTP-11'), read.derivedFrom.join(', '));
  assert.ok(!made.notGenerated.some(n => /needs authentication/.test(n.why)), JSON.stringify(made.notGenerated, null, 1));
  // What this version of the generator leaves to a domain case is listed, never silent.
  assert.ok(made.notGenerated.some(n => n.what === 'replaceTask: a successful full replacement (HTTP-2)'));
});

test('a response member the contracts do not let the generator derive is left out, and the step compares as a subset', () => {
  const made = tasks({ config: FIRST });
  const created = titled(made.cases, /^createTask: a created resource is returned in full/);
  const [post, read] = created.steps;
  // "owner" is in the response and not in the request: who owns a task is in SPEC.md, not in the contract.
  assert.deepEqual(Object.keys(post.expect.body), ['id', 'name', 'done', 'version', 'created_at', 'updated_at']);
  assert.equal(post.expect.bodyMatch, 'subset');
  assert.equal(typeof post.http.body.done, 'boolean', 'the request spells every member out, so that no default decides the answer');
  assert.deepEqual([post.expect.body.name, post.expect.body.done, post.expect.body.version], ['Alpha name', post.http.body.done, 1]);
  assert.deepEqual(post.capture, { r1: 'body.id', r1_created_at: 'body.created_at', r1_updated_at: 'body.updated_at' });
  assert.deepEqual(read.expect.body, { id: '{{r1}}', name: 'Alpha name', done: post.http.body.done, version: 1, created_at: '{{r1_created_at}}', updated_at: '{{r1_updated_at}}' });
  // The notes example has no such member: there every generated body is compared whole.
  assert.ok(example().build().cases.every(c => answersOf(c).every(e => e.bodyMatch === undefined)));
  // A declared default is known: a body that omits "done" makes a task that is not done.
  const defaulted = titled(made.cases, /^createTask: an omitted "done" takes its declared default/);
  assert.equal(defaulted.steps[0].http.body.done, undefined);
  assert.equal(defaulted.steps[0].expect.body.done, false);
});

test('a header the project makes contractual: where a response declares it the step states no headers, and the output says so', () => {
  const quota = doc => { doc.paths['/tasks'].post.responses[201].headers['X-Quota'] = { schema: { type: 'integer' } }; };
  // Naming a header HTTP-10 already makes contractual changes nothing.
  const made = tasks({ config: { observedHeaders: ['X-Quota', 'ETag'], ...FIRST }, contract: quota });
  const created = titled(made.cases, /^createTask: a created resource is returned in full/);
  assert.equal(created.steps[0].expect.headers, undefined, 'the value of X-Quota is not in the profile');
  assert.deepEqual(created.steps[1].expect.headers, { 'content-type': 'application/json', etag: '"v1"' }, 'getTask declares no such header');
  assert.ok(!created.derivedFrom.includes('profile HTTP-10') || created.steps[1].expect.headers);
  const note = made.notGenerated.filter(n => /^the headers of the generated steps that answer /.test(n.what));
  assert.equal(note.length, 1);
  assert.equal(note[0].what, 'the headers of the generated steps that answer createTask 201 (x-quota)');
  assert.match(note[0].why, /oracle\.config\.json#observedHeaders makes contractual, and the profile does not say its value/);
  const plain = tasks({ config: FIRST, contract: quota });
  assert.deepEqual(titled(plain.cases, /^createTask: a created resource is returned in full/).steps[0].expect.headers, { 'content-type': 'application/json', etag: '"v1"', location: { $regex: '^\\/tasks/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' } });
});

test('what the contracts leave out is reported, not guessed: a code, a status, the delay that makes concurrency deterministic', () => {
  // No UNAUTHENTICATED in the catalogue: the 401 body cannot be stated.
  const uncatalogued = tasks({ errors: CODES.filter(e => e.code !== 'UNAUTHENTICATED') });
  assert.ok(!uncatalogued.cases.some(c => CREDENTIALS.test(c.title)));
  assert.ok(uncatalogued.notGenerated.some(n => /^getTask: \d+ request\(s\) the profile answers$/.test(n.what) && n.why === 'errors.json has no UNAUTHENTICATED'), JSON.stringify(uncatalogued.notGenerated, null, 1));

  // An operation that does not declare the status the profile answers with (HTTP-8).
  const undeclared = tasks({ config: FIRST, contract: doc => { delete doc.paths['/tasks/{id}'].delete.responses[428]; } });
  assert.ok(undeclared.notGenerated.some(n => /^deleteTask: \d+ request\(s\) the profile answers$/.test(n.what) && /with a status deleteTask does not declare \(profile HTTP-8/.test(n.why)));
  assert.ok(!undeclared.cases.some(c => /^deleteTask: /.test(c.title) && answersOf(c).some(e => e.status === 428)));

  // Without the ENV-5 delay two concurrent requests have no fixed outcome.
  const hasty = tasks({ config: { buildEnv: {}, ...FIRST } });
  assert.ok(!hasty.cases.some(c => c.steps.some(s => s.parallel)));
  assert.ok(hasty.notGenerated.some(n => n.what === 'createTask: two requests with one key at the same time (IDEM-4, IDEM-5)' && /SDD_MUTATION_DELAY_MS is not set/.test(n.why)));
  const delayed = tasks({ config: FIRST });
  assert.ok(delayed.cases.some(c => /^createTask: the same request twice at the same time/.test(c.title) && c.steps[0].parallel.length === 2));

  // A member that may hold no value: when it holds none is left to a domain case, and said so.
  const due = doc => {
    doc.components.schemas.TaskCreate.properties.due_on = { type: ['string', 'null'], maxLength: 10 };
    doc.components.schemas.Task.properties.due_on = { type: ['string', 'null'], maxLength: 10 };
    doc.components.schemas.Task.required.push('due_on');
  };
  const nullable = tasks({ config: FIRST, contract: due });
  assert.ok(nullable.notGenerated.some(n => n.what === 'createTask: "due_on" returned as null while it has no value, and cleared by null in a patch (SER-7, HTTP-2)'), JSON.stringify(nullable.notGenerated, null, 1));
  assert.ok(!nullable.cases.some(c => answersOf(c).some(e => e.body && e.body.due_on === null)), 'no generated step expects a null there');
  assert.ok(!delayed.notGenerated.some(n => /returned as null/.test(n.what)), 'the tasks API as it is has no such member');

  // Seed data: what a collection holds after the reset hook is not in the contracts.
  const seeded = tasks({ config: { ...FIRST, profileCases: { nonEmptyCollections: ['/tasks'] } } });
  assert.ok(seeded.notGenerated.some(n => n.what === 'listTasks: every case that states a whole page'));
  assert.ok(!seeded.cases.some(c => requestsOf(c).some(h => h.method === 'GET' && h.path === '/tasks' && !h.query) && !/a request the contract does not allow|authenticates nobody/.test(c.title)));
});

// ---------- IDEM-3: the fingerprint is of the body as sent ----------

/** One string in its two forms: "e" followed by a combining acute accent, and the one character both normalize to. */
const DECOMPOSED = `Cafe${String.fromCharCode(0x301)} probe`;
const COMPOSED = `Caf${String.fromCharCode(0xE9)} probe`;
const SAME_RESOURCE = /^(\w+): "(\w+)" sent decomposed is stored composed, and the composed value under the same key is another request \(IDEM-3\)$/;
const AT_ONCE = /: two different bodies with one key at the same time: one creates, the other is 422 mismatch, never 409 in flight \(IDEM-4\)$/;

test('a string sent decomposed and then composed under one key: the same resource, and another request (IDEM-3)', () => {
  assert.deepEqual([DECOMPOSED === COMPOSED, DECOMPOSED.normalize('NFC') === COMPOSED, [...DECOMPOSED].length, [...COMPOSED].length], [false, true, 11, 10]);
  // The rule the cases cite says which body: the generator and the profile read one sentence.
  const rule = fs.readFileSync(path.join(SCRIPTS, '../_config/references/systems-standards.md'), 'utf8').split(/\r?\n/).find(line => line.startsWith('| IDEM-3 |'));
  assert.match(rule, /The body is the one the client sent, as parsed \(HTTP-9 step 5\): taken before SER-9 normalizes a string \(.+\) and before a declared default fills in an omitted member\./);
  assert.match(rule, /a string sent decomposed \(NFD\) then composed \(NFC\), or a member omitted then spelled out with its default, is a different fingerprint → IDEM-4/);
  const made = example().build();
  const c = titled(made.cases, SAME_RESOURCE);
  assert.deepEqual(SAME_RESOURCE.exec(c.title).slice(1), ['createNote', 'title'], 'the first string member that takes the sample');
  // It stands after the case about a default, the other pair of bodies that make one resource, and is built with it.
  const before = made.cases[made.cases.indexOf(c) - 1];
  assert.match(before.title, /^createNote: an omitted "body" takes its declared default, and the default spelled out under the same key is another request \(IDEM-3\)$/);
  assert.equal(c.phase, before.phase);
  for (const rule of ['profile IDEM-3', 'profile IDEM-4', 'profile IDEM-6', 'profile SER-9', 'errors IDEMPOTENCY_KEY_MISMATCH', 'openapi createNote 201', 'openapi createNote 422', 'openapi getNote 200']) assert.ok(c.derivedFrom.includes(rule), `${rule} in ${c.derivedFrom.join(', ')}`);

  const [first, again, other, read] = c.steps;
  assert.equal(c.steps.length, 4);
  // (1) sent decomposed, stored and returned composed
  assert.deepEqual([first.http.method, first.http.path, first.http.body], ['POST', '/notes', { title: DECOMPOSED, body: 'Alpha body' }]);
  assert.match(header(first.http, 'Idempotency-Key'), /^\{\{\$uuid:k1\}\}$/);
  assert.deepEqual([first.expect.status, first.expect.body.title, first.expect.headers['idempotent-replay']], [201, COMPOSED, undefined]);
  assert.equal(first.capture.r1, 'body.id');
  // (2) the same bytes again: the stored response, marked, with the composed value
  assert.deepEqual(again.http, first.http);
  assert.deepEqual([again.expect.status, again.expect.headers['idempotent-replay'], again.expect.headers.location, again.expect.body.id, again.expect.body.title], [201, 'true', '/notes/{{r1}}', '{{r1}}', COMPOSED]);
  // (3) the value the server stored, under the same key: another body
  assert.deepEqual(other.http, { ...first.http, body: { title: COMPOSED, body: 'Alpha body' } });
  assert.notDeepEqual(other.http.body, first.http.body);
  assert.deepEqual([other.expect.status, other.expect.body.code, other.expect.body.instance, other.expect.body.errors], [422, 'IDEMPOTENCY_KEY_MISMATCH', '/notes', []]);
  assert.match(other.note, /the fingerprint is of the body as sent, before it is normalized \(IDEM-3\)/);
  // (4) and the note is as the first request left it
  assert.deepEqual([read.http.method, read.http.path, read.expect.status, read.expect.body.title, read.expect.body.version], ['GET', '/notes/{{r1}}', 200, COMPOSED, 1]);
  // Where a default makes the pair, the case of two bodies at the same time keeps it: nothing in it is decomposed.
  const atOnce = titled(made.cases, AT_ONCE);
  assert.deepEqual(atOnce.steps[0].parallel.map(h => h.body), [{ title: 'Alpha title' }, { title: 'Alpha title', body: '' }]);
  assert.ok(!atOnce.derivedFrom.includes('profile SER-9'));

  // A project that reads the fingerprint another way says so as an override of IDEM-3: every case that states it goes, by name.
  const p = example();
  const stated = made.cases.filter(x => x.derivedFrom.includes('profile IDEM-3')).map(x => x.title);
  assert.deepEqual(stated.map(t => t.replace(/ \(.*$/, '')), [
    'createNote: a request repeated with its key gets the stored response, and runs once',
    'createNote: a key reused with another body is 422, and nothing changes',
    'createNote: an omitted "body" takes its declared default, and the default spelled out under the same key is another request',
    'createNote: "title" sent decomposed is stored composed, and the composed value under the same key is another request',
    'publishNote: a key already used by createNote is 422, and the operation does not run',
    'createNote: two different bodies with one key at the same time: one creates, the other is 422 mismatch, never 409 in flight',
  ]);
  p.change(MANIFEST, m => { m.profileOverrides = [{ rule: 'IDEM-3', override: 'the fingerprint is taken from the body as stored', decision: 'DEC003' }]; });
  const overridden = p.build();
  assert.deepEqual(overridden.notGenerated.map(n => [n.what, n.why]), stated.map(t => [t, 'the project overrides IDEM-3 (manifest.profileOverrides, DEC003): what the override means for this case is a domain case']));
  assert.equal(overridden.cases.length, made.cases.length - stated.length);
  assert.ok(overridden.cases.some(x => /^createNote: the same request twice at the same time/.test(x.title)), 'what a key in flight answers is IDEM-5');
});

test('the pair of forms is generated where a string member takes the sample, and makes the two bodies at once where no default does', () => {
  const name = (doc, change) => { for (const schema of ['TaskCreate', 'Task']) change(doc.components.schemas[schema].properties.name); };
  const decomposedOf = made => made.cases.filter(c => SAME_RESOURCE.test(c.title));
  const unsaid = made => made.notGenerated.filter(n => /decomposed/.test(`${n.what} ${n.why}`));

  // The tasks API: the member is "name", every request is the first principal's, and "owner" is not the contract's to state.
  const made = tasks({ config: FIRST });
  const [c] = decomposedOf(made);
  assert.deepEqual(SAME_RESOURCE.exec(c.title).slice(1), ['createTask', 'name']);
  assert.deepEqual(c.steps.map(s => [s.http.method, s.http.path, s.http.body && s.http.body.name, header(s.http, 'Authorization'), s.expect.status, s.expect.bodyMatch]), [
    ['POST', '/tasks', DECOMPOSED, TOKEN.Authorization, 201, 'subset'],
    ['POST', '/tasks', DECOMPOSED, TOKEN.Authorization, 201, 'subset'],
    ['POST', '/tasks', COMPOSED, TOKEN.Authorization, 422, undefined],
    ['GET', '/tasks/{{r1}}', undefined, TOKEN.Authorization, 200, 'subset'],
  ]);
  assert.equal(new Set(c.steps.slice(0, 3).map(s => header(s.http, 'Idempotency-Key'))).size, 1, 'one key');
  assert.equal(typeof c.steps[0].http.body.done, 'boolean', 'every member is spelled out: the two bodies differ in the form of one string and nothing else');
  assert.deepEqual(unsaid(made), []);
  // "done" has a default, so that pair makes the two bodies at once, as before.
  assert.deepEqual(titled(made.cases, AT_ONCE).steps[0].parallel.map(h => Object.keys(h.body)), [['name'], ['name', 'done']]);

  // The limit counts the composed value (SER-9): ten code points are enough for the sample, nine are not.
  const ten = tasks({ config: FIRST, contract: doc => name(doc, s => { s.maxLength = 10; }) });
  assert.equal(decomposedOf(ten).length, 1);
  const exactly = tasks({ config: FIRST, contract: doc => name(doc, s => { s.minLength = 10; s.maxLength = 10; }) });
  assert.equal(decomposedOf(exactly).length, 1, 'a member of exactly ten code points takes the sample');
  const nine = tasks({ config: FIRST, contract: doc => name(doc, s => { s.maxLength = 9; }) });
  assert.deepEqual(decomposedOf(nine), []);
  assert.deepEqual(unsaid(nine), [{ what: 'createTask: one key with a string sent decomposed, then composed (IDEM-3)', why: 'no string member of the request schema takes the decomposed sample (10 code points once composed)' }]);
  const long = tasks({ config: FIRST, contract: doc => name(doc, s => { s.minLength = 11; }) });
  assert.deepEqual([decomposedOf(long).length, unsaid(long).length], [0, 1]);
  // A request without a string to normalize has no such pair: nothing is generated and nothing is missing.
  const coded = tasks({ config: FIRST, contract: doc => name(doc, s => { delete s.minLength; delete s.maxLength; s.enum = ['low', 'high']; }) });
  assert.deepEqual([decomposedOf(coded).length, unsaid(coded)], [0, []]);
  assert.ok(coded.cases.some(x => /^createTask: a request repeated with its key/.test(x.title)), 'the other cases of the key are generated');

  // No declared default: the two forms of the string are the two bodies that make one resource.
  const plain = tasks({ config: FIRST, contract: doc => { delete doc.components.schemas.TaskCreate.properties.done.default; } });
  assert.ok(!plain.cases.some(x => /takes its declared default/.test(x.title)));
  const atOnce = titled(plain.cases, AT_ONCE);
  const [step] = atOnce.steps;
  assert.deepEqual(step.parallel.map(h => [h.body.name, h.body.done, header(h, 'Idempotency-Key')]), [[DECOMPOSED, step.parallel[0].body.done, '{{$uuid:k1}}'], [COMPOSED, step.parallel[0].body.done, '{{$uuid:k1}}']]);
  assert.deepEqual(step.expect.responses.map(e => [e.status, e.body.name, e.body.code]), [[201, COMPOSED, undefined], [422, undefined, 'IDEMPOTENCY_KEY_MISMATCH']]);
  assert.equal(step.note, 'the two bodies differ and describe the same resource ("name" sent decomposed (NFD), and sent composed (NFC)), so the pair of responses is the same whichever arrives first');
  assert.ok(atOnce.derivedFrom.includes('profile SER-9') && atOnce.derivedFrom.includes('profile IDEM-3'));
  assert.ok(!titled(made.cases, AT_ONCE).derivedFrom.includes('profile SER-9'), 'the pair made by a default leans on no normalization');
  // Neither a default nor a string that takes the sample: the case is left to the project, with the reason.
  const neither = tasks({ config: FIRST, contract: doc => { delete doc.components.schemas.TaskCreate.properties.done.default; name(doc, s => { s.maxLength = 9; }); } });
  assert.ok(!neither.cases.some(x => AT_ONCE.test(x.title)));
  assert.deepEqual(neither.notGenerated.filter(n => /two different bodies/.test(n.what)), [{
    what: 'createTask: two different bodies with one key at the same time (IDEM-4 before IDEM-5)',
    why: 'the two bodies must describe the same resource for the outcome not to depend on which arrives first: that needs an optional member with a declared default, or a string member that takes the decomposed sample, and the request schema has neither',
  }]);
  assert.ok(neither.cases.some(x => /^createTask: the same request twice at the same time/.test(x.title)), 'one body twice needs no pair');
});

// ---------- the form of a number (SER-14) ----------

const NUMBERS = /^(\w+): a number in the query is plain digits, and no other way of writing one is a number \(SER-14\)$/;
const LEADING_ZERO = /^(\w+): a limit written with a leading zero is the same number \(SER-14\)$/;
const WRITTEN = /^(\w+): "(\w+)" written (\S+) or (\S+) is the (integer|number) ([^,\s]+)(, and under one key the same request)? \(SER-14\)$/;
const REFUSALS = /^(\w+): a request the contract does not allow is 422 with every violation, in order \(HTTP-9 step 6, ERR-3\)$/;
const OTHER_SCRIPT = String.fromCharCode(0x661); // ARABIC-INDIC DIGIT ONE
const TWENTY_ONE_DIGITS = `1${'0'.repeat(20)}`;
const ruleOf = id => fs.readFileSync(path.join(SCRIPTS, '../_config/references/systems-standards.md'), 'utf8').split(/\r?\n/).find(line => line.startsWith(`| ${id} |`));
const overriding = rule => `the project overrides ${rule} (manifest.profileOverrides, DEC003): what the override means for this case is a domain case`;

test('a number in a query string is read by its form: plain digits, and nothing else that a number parser takes (SER-14)', () => {
  // The rule the cases cite: the profile, the probe list and the generator read one sentence.
  const rule = ruleOf('SER-14');
  assert.ok(rule.includes('In a query string it is text and is read by its form: an `integer` is an optional `-` and ASCII digits (`-?[0-9]+`; leading zeros change nothing), a `number` the same with an optional fraction (`-?[0-9]+(\\.[0-9]+)?`).'), rule);
  assert.ok(rule.includes('Any other text is `type`: a fraction on an integer (`5.0`), an exponent (`5e0`), a `+`, a space, `0x5`, `5_0`, a digit outside ASCII, an empty value (a parameter sent empty is sent: HTTP-11 is about headers).'), rule);
  assert.ok(rule.includes('Digits beyond the declared range are `minimum` / `maximum`, however many there are.'), rule);

  const made = example().build();
  const c = titled(made.cases, NUMBERS);
  assert.equal(NUMBERS.exec(c.title)[1], 'listNotes');
  const refused = ['20.0', '20e0', '+20', ' 20', '0x20', '20_0', OTHER_SCRIPT, ''];
  assert.deepEqual(c.steps.map(s => [s.http.method, s.http.path, s.http.query, s.expect.status, s.expect.body.code, s.expect.body.errors]), [
    ...refused.map(text => ['GET', '/notes', { limit: text }, 422, 'VALIDATION_ERROR', [{ in: 'query', pointer: 'limit', issue: 'type' }]]),
    ['GET', '/notes', { limit: TWENTY_ONE_DIGITS }, 422, 'VALIDATION_ERROR', [{ in: 'query', pointer: 'limit', issue: 'maximum' }]],
  ]);
  // None of the refused texts is plain digits, and each is a number to some parser: these six to the one of JavaScript.
  assert.ok(refused.every(text => !/^-?[0-9]+$/.test(text)));
  assert.deepEqual(refused.filter(text => Number.isInteger(Number(text))), ['20.0', '20e0', '+20', ' 20', '0x20', '']);
  // The table the requests come from: what each form writes for a value, and the one form that a `number` may have.
  assert.deepEqual(P.NUMBER_FORMS.map(([, write, only]) => [write('7'), only]), [['7.0', 'integer'], ['7e0', undefined], ['+7', undefined], [' 7', undefined], ['0x7', undefined], ['7_0', undefined], [OTHER_SCRIPT, undefined], ['', undefined]]);
  const grammar = { integer: /^-?[0-9]+$/, number: /^-?[0-9]+(\.[0-9]+)?$/ };
  for (const [how, write, only] of P.NUMBER_FORMS) for (const kind of only ? [only] : ['integer', 'number']) assert.ok(!grammar[kind].test(write('7')), `${how}, sent as ${kind === 'integer' ? 'an' : 'a'} ${kind}`);
  assert.ok(grammar.number.test('7.0') && grammar.integer.test('07') && grammar.integer.test('-7') && !grammar.number.test('7.') && !grammar.number.test('.7'));
  assert.ok(/^[0-9]+$/.test(TWENTY_ONE_DIGITS) && !Number.isSafeInteger(Number(TWENTY_ONE_DIGITS)));
  for (const cited of ['profile SER-14', 'profile PAGE-1', 'profile HTTP-9 step 6', 'profile ERR-3', 'errors VALIDATION_ERROR', 'openapi listNotes 422']) assert.ok(c.derivedFrom.includes(cited), `${cited} in ${c.derivedFrom.join(', ')}`);

  // It is a case of its own, next to the one that holds the other refusals of the operation and built with it.
  const others = made.cases.find(x => REFUSALS.test(x.title) && REFUSALS.exec(x.title)[1] === 'listNotes');
  assert.deepEqual([made.cases.indexOf(c), c.phase], [made.cases.indexOf(others) + 1, others.phase]);
  assert.ok(!others.derivedFrom.includes('profile SER-14'));
  assert.deepEqual(others.steps.map(s => (s.http.query || {}).limit).filter(v => v !== undefined), [0, 101, 'abc']);
  // What it states is graded, so those probes leave the probe file. A leading zero is a success: it stays a probe.
  for (const s of c.steps) assert.ok(made.graded.has(`listNotes: ${s.note}`), s.note);
  assert.ok(!made.graded.has('listNotes: query "limit" written "020", with a leading zero: the same number (SER-14)'));

  // Leading zeros change nothing, and that is stated on a collection that holds three items: 02 is two of them, 08 is all.
  const zero = titled(made.cases, LEADING_ZERO);
  assert.deepEqual(zero.steps.map(s => [s.http.method, (s.http.query || {}).limit, s.expect.status, s.expect.body && s.expect.body.data.map(d => d.id), s.expect.body && s.expect.body.pagination.has_more]), [
    ['POST', undefined, 201, undefined, undefined],
    ['POST', undefined, 201, undefined, undefined],
    ['POST', undefined, 201, undefined, undefined],
    ['GET', '02', 200, ['{{r3}}', '{{r2}}'], true],
    ['GET', '08', 200, ['{{r3}}', '{{r2}}', '{{r1}}'], false],
  ]);
  for (const cited of ['profile SER-14', 'profile PAGE-1', 'openapi listNotes limit', 'openapi listNotes 200']) assert.ok(zero.derivedFrom.includes(cited), `${cited} in ${zero.derivedFrom.join(', ')}`);
  // A limit that cannot be 8 is not asked for 08; and the text written is the sample of the parameter.
  const small = tasks({ config: FIRST, contract: doc => { Object.assign(doc.paths['/tasks'].get.parameters[0].schema, { maximum: 7, default: 5 }); } });
  assert.deepEqual(titled(small.cases, LEADING_ZERO).steps.slice(3).map(s => s.http.query.limit), ['02']);
  assert.deepEqual(titled(small.cases, NUMBERS).steps.map(s => s.http.query.limit), ['5.0', '5e0', '+5', ' 5', '0x5', '5_0', OTHER_SCRIPT, '', TWENTY_ONE_DIGITS]);

  // An operation on one resource: the resource is made first. Without a maximum there is no request of 21 digits.
  const depth = tasks({ config: FIRST, contract: doc => { doc.paths['/tasks/{id}'].get.parameters = [{ name: 'depth', in: 'query', schema: { type: 'integer', minimum: 0 } }]; } });
  const one = depth.cases.find(x => NUMBERS.test(x.title) && NUMBERS.exec(x.title)[1] === 'getTask');
  assert.deepEqual(one.steps.map(s => [s.http.method, s.http.path, (s.http.query || {}).depth, header(s.http, 'Authorization'), s.expect.status]), [
    ['POST', '/tasks', undefined, TOKEN.Authorization, 201],
    ...['0.0', '0e0', '+0', ' 0', '0x0', '0_0', OTHER_SCRIPT, ''].map(text => ['GET', '/tasks/{{rid}}', text, TOKEN.Authorization, 422]),
  ]);
  // What the profile does not refuse stays a probe, under a title that claims no refusal: the leading zero of each
  // parameter, and nothing of 21 digits where no maximum is declared to exceed.
  const left = tasksProject({ config: FIRST, contract: doc => { doc.paths['/tasks/{id}'].get.parameters = [{ name: 'depth', in: 'query', schema: { type: 'integer', minimum: 0 } }]; } });
  for (const command of ['gen-profile-cases', 'gen-probes']) { const r = left.oracle(command); assert.equal(r.code, 0, r.out); }
  assert.deepEqual(left.json(PROBES).cases.map(x => x.title).filter(title => /SER-14/.test(title)), [
    'listTasks: query "limit" written "020", with a leading zero: the same number (SER-14)',
    'getTask: query "depth" written "00", with a leading zero: the same number (SER-14)',
  ]);
  // A sample that plain digits do not write is not written in other forms either.
  const odd = tasks({ config: FIRST, contract: doc => { doc.paths['/tasks/{id}'].get.parameters = [{ name: 'depth', in: 'query', schema: { type: 'integer', example: 1e21 } }]; } });
  assert.ok(!odd.cases.some(x => NUMBERS.test(x.title) && NUMBERS.exec(x.title)[1] === 'getTask'));
  // A `number` may have a fraction, so "0.0" is not among its refusals. A boolean and an enumeration are no number to write.
  const mixed = tasks({
    config: FIRST,
    contract: doc => { doc.paths['/tasks'].get.parameters.push({ name: 'ratio', in: 'query', schema: { type: 'number', minimum: 0, maximum: 1 } }, { name: 'flag', in: 'query', schema: { type: 'boolean' } }, { name: 'level', in: 'query', schema: { type: 'integer', enum: [1, 2] } }); },
  });
  const listed = titled(mixed.cases, NUMBERS);
  assert.deepEqual(listed.steps.map(s => Object.keys(s.http.query).join()), [...Array(9).fill('limit'), ...Array(8).fill('ratio')]);
  assert.deepEqual(listed.steps.slice(9).map(s => [s.http.query.ratio, s.expect.body.errors]), [
    ...['0e0', '+0', ' 0', '0x0', '0_0', OTHER_SCRIPT, ''].map(text => [text, [{ in: 'query', pointer: 'ratio', issue: 'type' }]]),
    [TWENTY_ONE_DIGITS, [{ in: 'query', pointer: 'ratio', issue: 'maximum' }]],
  ]);
  assert.ok(listed.steps.slice(9, 16).every(s => /: not a number \(SER-14\)$/.test(s.note)) && listed.steps.slice(0, 8).every(s => /: not an integer \(SER-14\)$/.test(s.note)));

  // A project that reads a number another way says so as an override of SER-14: the cases that state it go, by name, and no other.
  const p = example();
  const stated = made.cases.filter(x => x.derivedFrom.includes('profile SER-14')).map(x => x.title);
  assert.deepEqual(stated, [c.title, zero.title]);
  p.change(MANIFEST, m => { m.profileOverrides = [{ rule: 'SER-14', override: 'a limit is read with the number parser of the platform', decision: 'DEC003' }]; });
  const overridden = p.build();
  assert.deepEqual(overridden.notGenerated.map(n => [n.what, n.why]), stated.map(t => [t, overriding('SER-14')]));
  assert.equal(overridden.cases.length, made.cases.length - 2);
  assert.deepEqual(overridden.cases.find(x => x.title === others.title).steps, others.steps, 'what else the operation refuses is stated as before');
  for (const s of c.steps) assert.ok(!overridden.graded.has(`listNotes: ${s.note}`), 'a probe nothing grades any more is a probe again');
});

test('a number in a body counts by its value: written 1.0 or 1e0 it is the same member, and under one key the same request (SER-14, IDEM-3)', () => {
  assert.ok(ruleOf('SER-14').includes('In a JSON body it counts by its value, however it is written: `1`, `1.0` and `1e0` are one number, the integer 1 where the contract declares `integer` (a value with a fraction, `1.5`, is `type`).'), ruleOf('SER-14'));
  assert.ok(ruleOf('IDEM-3').includes('A number in it counts by its value, however it was written (SER-14): `1` then `1.0` is the same fingerprint.'), ruleOf('IDEM-3'));
  /** The tasks API with one more member in what a create takes and a task holds. */
  const member = (doc, name, schema, required = true) => {
    for (const s of ['TaskCreate', 'Task']) doc.components.schemas[s].properties[name] = { ...schema };
    if (required) doc.components.schemas.TaskCreate.required.push(name);
    doc.components.schemas.Task.required.push(name);
  };
  const priority = doc => member(doc, 'priority', { type: 'integer', minimum: 1, maximum: 5 });
  const writtenOf = made => made.cases.filter(x => WRITTEN.test(x.title));
  const unsaid = made => made.notGenerated.filter(n => /the form of/.test(n.what));

  // The example and the tasks API send no number in a body: there is nothing to write another way, and nothing is missing.
  for (const none of [example().build(), tasks({ config: FIRST })]) assert.deepEqual([writtenOf(none), unsaid(none)], [[], []]);

  const made = tasks({ config: FIRST, contract: priority });
  const [c] = writtenOf(made);
  assert.deepEqual(WRITTEN.exec(c.title).slice(1), ['createTask', 'priority', '1.0', '1e0', 'integer', '1', ', and under one key the same request']);
  const body = { name: 'Alpha name', done: false, priority: 1 };
  const [first, plain, exponent, long, read] = c.steps;
  assert.equal(c.steps.length, 5);
  // (1) written with a fraction that adds nothing: the text goes out as it stands, and the task holds the integer
  assert.deepEqual([first.http.method, first.http.path, first.http.rawBody, first.http.body], ['POST', '/tasks', '{"name":"Alpha name","done":false,"priority":1.0}', undefined]);
  assert.deepEqual(JSON.parse(first.http.rawBody), body);
  assert.deepEqual([header(first.http, 'Content-Type'), header(first.http, 'Authorization')], ['application/json', TOKEN.Authorization]);
  assert.deepEqual([first.expect.status, first.expect.body.priority, first.expect.headers['idempotent-replay'], first.capture.r1], [201, 1, undefined, 'body.id']);
  // (2) the number in plain digits under the same key: the stored response
  assert.deepEqual([plain.http.body, plain.http.rawBody], [body, undefined]);
  assert.deepEqual([plain.expect.status, plain.expect.headers['idempotent-replay'], plain.expect.headers.location, plain.expect.body.id, plain.expect.body.priority], [201, 'true', '/tasks/{{r1}}', '{{r1}}', 1]);
  // (3) and with an exponent of zero
  assert.equal(exponent.http.rawBody, '{"name":"Alpha name","done":false,"priority":1e0}');
  assert.deepEqual(JSON.parse(exponent.http.rawBody), body);
  assert.deepEqual(exponent.expect, plain.expect);
  assert.equal(new Set([first, plain, exponent].map(s => header(s.http, 'Idempotency-Key'))).size, 1, 'one key');
  // (4) more digits than an integer type holds, under a key of its own: a number above the maximum
  assert.deepEqual([long.http.body, JSON.stringify(long.http.body.priority)], [{ ...body, priority: 1e20 }, TWENTY_ONE_DIGITS]);
  assert.notEqual(header(long.http, 'Idempotency-Key'), header(first.http, 'Idempotency-Key'));
  assert.deepEqual([long.expect.status, long.expect.body.code, long.expect.body.errors], [422, 'VALIDATION_ERROR', [{ in: 'body', pointer: '/priority', issue: 'maximum' }]]);
  // (5) and the task is as the first request made it
  assert.deepEqual([read.http.method, read.http.path, read.expect.status, read.expect.body.priority, read.expect.body.version], ['GET', '/tasks/{{r1}}', 200, 1, 1]);
  for (const cited of ['profile SER-14', 'profile IDEM-3', 'profile IDEM-6', 'profile ERR-3', 'openapi TaskCreate', 'openapi createTask 201', 'openapi createTask 422', 'openapi getTask 200']) assert.ok(c.derivedFrom.includes(cited), `${cited} in ${c.derivedFrom.join(', ')}`);
  // The answers show the member, and its value is an integer: the same steps hold them to how one is written (SER-15).
  assert.ok(c.derivedFrom.includes('profile SER-15'), c.derivedFrom.join(', '));
  assert.equal(first.note, '"priority" is written 1.0: a number counts by its value, and this one is the integer 1, which the answer writes 1 (SER-15)');
  assert.equal(c.phase, 1);
  assert.match(made.cases[made.cases.indexOf(c) + 1].title, /^createTask: a request repeated with its key gets the stored response/, 'it stands before the cases of the key');

  // Without a maximum there is no request above one; an optional member is written out all the same.
  const [free] = writtenOf(tasks({ config: FIRST, contract: doc => member(doc, 'priority', { type: 'integer' }, false) }));
  assert.deepEqual(free.steps.map(s => [s.http.method, s.expect.status]), [['POST', 201], ['POST', 201], ['POST', 201], ['GET', 200]]);
  assert.ok(!free.derivedFrom.includes('profile ERR-3'));

  // A number with a fraction is written with a digit that adds nothing; where a request has both, the integer is the one written.
  const [w] = writtenOf(tasks({ config: FIRST, contract: doc => member(doc, 'weight', { type: 'number', minimum: 0.5 }) }));
  assert.deepEqual(WRITTEN.exec(w.title).slice(1, 7), ['createTask', 'weight', '0.50', '0.5e0', 'number', '0.5']);
  assert.deepEqual(w.steps.map(s => s.http.rawBody).filter(Boolean), ['{"name":"Alpha name","done":false,"weight":0.50}', '{"name":"Alpha name","done":false,"weight":0.5e0}']);
  assert.deepEqual([w.steps[0].expect.body.weight, w.steps[1].http.body.weight], [0.5, 0.5]);
  // No form is asked of a number with a fraction: the case cites the rule of a request alone.
  assert.ok(w.derivedFrom.includes('profile SER-14') && !w.derivedFrom.includes('profile SER-15'), w.derivedFrom.join(', '));
  assert.equal(w.steps[0].note, '"weight" is written 0.50: a number counts by its value, and this one is the number 0.5');
  // ... and one is asked of a `number` whose sample is whole: SER-15 goes by the value, not by the declared type.
  const [whole] = writtenOf(tasks({ config: FIRST, contract: doc => member(doc, 'weight', { type: 'number', minimum: 2, example: 2 }) }));
  assert.deepEqual(WRITTEN.exec(whole.title).slice(1, 7), ['createTask', 'weight', '2.0', '2e0', 'number', '2']);
  assert.ok(whole.derivedFrom.includes('profile SER-15'), whole.derivedFrom.join(', '));
  assert.equal(whole.steps[0].note, '"weight" is written 2.0: a number counts by its value, and this one is the number 2, which the answer writes 2 (SER-15)');
  const both = tasks({ config: FIRST, contract: doc => { member(doc, 'weight', { type: 'number', minimum: 0.5 }); priority(doc); } });
  assert.deepEqual(writtenOf(both).map(x => WRITTEN.exec(x.title)[2]), ['priority']);

  // A create that needs no key makes one task for each way of writing the number, and reads both back.
  const [e] = writtenOf(tasks({ config: FIRST, contract: doc => { priority(doc); doc.paths['/tasks'].post.parameters = []; doc.paths['/tasks'].post['x-idempotency'] = 'exempt'; } }));
  assert.equal(WRITTEN.exec(e.title)[7], undefined);
  assert.deepEqual(e.steps.map(s => [s.http.method, s.http.path, s.http.rawBody, header(s.http, 'Idempotency-Key'), s.expect.status, s.expect.body.priority]), [
    ['POST', '/tasks', '{"name":"Alpha name","done":false,"priority":1.0}', undefined, 201, 1],
    ['POST', '/tasks', '{"name":"Bravo name","done":false,"priority":1e0}', undefined, 201, 1],
    ['POST', '/tasks', undefined, undefined, 422, undefined],
    ['GET', '/tasks/{{r1}}', undefined, undefined, 200, 1],
    ['GET', '/tasks/{{r2}}', undefined, undefined, 200, 1],
  ]);
  assert.ok(e.derivedFrom.includes('profile SER-14') && !e.derivedFrom.includes('profile IDEM-3') && !e.derivedFrom.includes('profile IDEM-6'));

  // A number that is one of a few values is not a quantity to write another way: nothing is generated, nothing is missing.
  const coded = tasks({ config: FIRST, contract: doc => member(doc, 'priority', { type: 'integer', enum: [1, 2] }) });
  assert.deepEqual([writtenOf(coded), unsaid(coded)], [[], []]);
  // A sample that plain digits do not write is said, not guessed.
  const huge = tasks({ config: FIRST, contract: doc => member(doc, 'priority', { type: 'integer', example: 1e21 }) });
  assert.deepEqual([writtenOf(huge), unsaid(huge)], [[], [{ what: 'createTask: the form of "priority"', why: 'the sample value of "priority" (1e+21) is not written in plain digits' }]]);

  // The case states SER-14 and, where there is a key, IDEM-3: a project that overrides either one writes it as a domain case.
  for (const rule of ['SER-14', 'IDEM-3']) {
    const overridden = tasks({ config: FIRST, contract: priority, overrides: [{ rule, override: 'another reading', decision: 'DEC003' }] });
    assert.deepEqual(writtenOf(overridden), [], rule);
    assert.ok(overridden.notGenerated.some(n => n.what === c.title && n.why === overriding(rule)), rule);
  }
  // An override of SER-15 is of how an answer writes a number, and takes no case away: the oracle then compares
  // numbers by their value, and the case stands as it is, without that citation and without the words on the answer.
  const own = tasks({ config: FIRST, contract: priority, overrides: [{ rule: 'SER-15', override: 'a number is written as the old service wrote it', decision: 'DEC003' }] });
  const [kept] = writtenOf(own);
  assert.deepEqual([kept.title, kept.steps.map(s => s.expect), kept.derivedFrom.includes('profile SER-14'), kept.derivedFrom.includes('profile SER-15')], [c.title, c.steps.map(s => s.expect), true, false]);
  assert.equal(kept.steps[0].note, '"priority" is written 1.0: a number counts by its value, and this one is the integer 1');
  assert.deepEqual(own.notGenerated.filter(n => n.why.includes('SER-15')), []);
});

test('every case generated for the tasks API is one the case schema accepts and the pipeline treats as generated', () => {
  const made = tasks({ config: { ...FIRST, profileCases: { idPrefix: 'TASKP' } } });
  const paths = L.projectPaths(TEMPLATE);
  const schema = L.loadSchema(paths, 'oracle-cases.schema.json');
  assert.deepEqual(L.validateSchema(schema, made.file), []);
  assert.ok(made.cases.length > 20);
  for (const c of made.cases) {
    assert.match(c.id, /^TASKP-\d{3}$/);
    assert.ok(L.isGeneratedProfileCase(c), `${c.id}: ${c.derivedFrom.join(', ')}`);
    assert.equal(c.phase, 1);
  }
});
