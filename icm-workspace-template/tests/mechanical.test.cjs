#!/usr/bin/env node
/**
 * The mechanical pass of Stage 03 (`oracle.cjs mechanical`): what the contracts and the Equivalence Profile decide
 * without SPEC.md is checked against the prototype by the tool, before a Red Team persona looks for it.
 *   - the pass derives the profile cases from the contracts as they are and runs them where no case exists yet:
 *     it needs no phase and writes nothing among the fixtures, and what it runs is what Stage 04 will freeze;
 *   - a prototype that gets validation order, error precedence or the idempotency fingerprint wrong fails it;
 *   - the Stage 03 gate takes the latest pass only while nothing has happened since: the contracts, the oracle
 *     configuration, the rounds logged and the rulings ledger are the ones the pass saw. The earlier passes of the
 *     stage are reported and not required.
 * Black-box: the real CLIs, over HTTP, against instances of the reference build that run in this process.
 *
 *   node --test tests/*.test.cjs
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { prepare, pool } = require('./reference/harness.cjs');
const L = require('../specs/.sdd/scripts/sdd-lib.cjs');
const profileCases = require('../specs/.sdd/scripts/profile-cases.cjs');

/** The profile cases the example froze: `sdd.cjs check` holds that file to what the generator derives. */
const FROZEN = JSON.parse(fs.readFileSync(path.join(__dirname, '../specs/.sdd/_config/examples/notes-service/specs/fixtures/cases/generated-profile.json'), 'utf8')).cases;
const SINCE = '2026-01-01T00:00:00Z';

/** The project of `prepare()` as Stage 03 finds it: the prototype accepted, the stage open since `SINCE`. */
function hardening(p) {
  const at = rel => path.join(p.root, rel);
  fs.mkdirSync(at('specs/.sdd/_config'), { recursive: true });
  const open = (since, last = 2) => fs.writeFileSync(at('specs/.sdd/_config/sdd-state.json'), JSON.stringify({ projectType: 'backend-service', lastCompletedStep: last, stepName: L.STAGES[`0${last}`].name, timestamp: since }));
  open(SINCE);
  const file = at('specs/fixtures/oracle.config.json');
  return {
    at,
    open,
    config: edit => fs.writeFileSync(file, JSON.stringify(edit(JSON.parse(fs.readFileSync(file, 'utf8'))), null, 2)),
    /** What `transition --completed 03` says about the pass: its gate line, or '' where the stage has none. */
    gate: async () => (await p.sdd('transition', '--completed', '03')).out.split('\n').filter(l => /mechanical/.test(l)).map(l => l.trim()).join('\n'),
    /** Log a Red Team round, as the stage does when it runs one. */
    round: n => fs.appendFileSync(at('specs/logs/03-swarm.md'), `\n## 🔄 Iteration ${n} (round ${n} of max 3 — ${n === 1 ? 'full' : 'delta'})\n`),
    pass: (...args) => p.oracle('mechanical', ...args),
    report: (name = 'default') => p.report(`mechanical-${name}`),
  };
}

/** Three cases instead of forty-six, so that a test of the gate makes a dozen passes in seconds. */
const few = cfg => ({
  ...cfg,
  profileCases: { ...cfg.profileCases, exclude: ['createNote:*', 'updateNote:*', 'deleteNote:*', 'publishNote:*', 'listNotes:*', 'getHealth:*', '/healthz*', '/notes*'].map(title => ({ title, reason: 'left out of this test, to keep its passes short' })) },
});
const failing = report => report.results.filter(r => r.status !== 'pass').map(r => r.title.split(/ is | takes |: one /)[0]);

test('the pass grades the prototype on what the contracts and the profile decide, before any case exists', async () => {
  const p = await prepare({ order: { variant: 'lookup-before-validation' }, fingerprint: { variant: 'fingerprint-after-defaults' }, precedence: { variant: 'in-flight-before-mismatch' } });
  try {
    const s = hardening(p);
    // Stage 03 on a first slice: no case, no phase, nothing about the profile cases in oracle.config.json.
    fs.rmSync(s.at('specs/fixtures/cases'), { recursive: true });
    s.config(({ profileCases: _none, ...cfg }) => cfg);
    const [ok, order, fingerprint, precedence] = await pool(['default', 'order', 'fingerprint', 'precedence'], 4, name => s.pass('--target', name));

    // The build that follows the profile passes every case, and the pass writes its report and nothing else.
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, new RegExp(`\\nmechanical pass on "default", before round 1: ${FROZEN.length}/${FROZEN.length} profile case\\(s\\) pass → specs/logs/oracle/mechanical-default\\.json\\n`));
    assert.doesNotMatch(ok.out, /spec\.lock\.json|stage evidence/, 'a pass is no stage evidence and says nothing of a lock');
    assert.deepEqual(fs.readdirSync(s.at('specs/fixtures')), ['oracle.config.json'], 'no case was written');
    const rep = s.report();
    assert.deepEqual({ mode: rep.mode, target: rep.target, total: rep.total, derived: rep.derived, passed: rep.passed, failed: rep.failed, errored: rep.errored, filtered: rep.filtered, rounds: rep.rounds, round: rep.round, generatorVersion: rep.generatorVersion },
      { mode: 'mechanical', target: 'default', total: FROZEN.length, derived: FROZEN.length, passed: FROZEN.length, failed: 0, errored: 0, filtered: false, rounds: 0, round: 0, generatorVersion: profileCases.GENERATOR_VERSION });
    assert.equal(rep.configHash, L.hashTree(s.at('specs/fixtures/oracle.config.json')));
    assert.equal(rep.rulingsHash, L.hashFile(s.at('specs/logs/03-rulings.md')));
    assert.deepEqual(rep.history.map(h => [h.round, h.passed, h.filtered]), [[0, FROZEN.length, false]]);
    // What it ran is what Stage 04 freezes: the same cases under the same ids. Only the phase is missing, and a
    // phase is no part of what a case sends or expects.
    assert.deepEqual(rep.results.map(r => [r.id, r.title]), FROZEN.map(c => [c.id, c.title]));
    assert.equal(rep.results.every(r => r.phase === undefined), true);
    assert.equal(FROZEN.every(c => Number.isInteger(c.phase)), true);
    assert.equal(rep.casesHash, profileCases.derivedHash(FROZEN));
    assert.match(await s.gate(), new RegExp(`^✓ mechanical pass: all ${FROZEN.length} profile case\\(s\\) pass against the prototype, before round 1 \\(1 pass\\(es\\) this stage\\)$`));

    // What the prototype checklist leaves to Stage 03, each got wrong by one build: the pass names the cases.
    for (const [name, run, cases] of [
      ['order', order, ['getNote: a request the contract does not allow', 'updateNote: a request the contract does not allow', 'deleteNote: a request the contract does not allow', 'publishNote: a request the contract does not allow']],
      ['fingerprint', fingerprint, ['createNote: an omitted "body"', 'createNote: two different bodies with one key at the same time']],
      ['precedence', precedence, ['createNote: two different bodies with one key at the same time']],
    ]) {
      assert.equal(run.code, 1, run.out);
      assert.deepEqual(failing(s.report(name)), cases, name);
      assert.match(run.out, new RegExp(`\\nmechanical pass on "${name}", before round 1: ${FROZEN.length - cases.length}/${FROZEN.length} profile case\\(s\\) pass, ${cases.length} failed, 0 errored → specs/logs/oracle/mechanical-${name}\\.json\\n`));
      assert.match(run.out, /\neach case that does not pass is one of: a prototype bug \(fix it now\) · an answer SPEC decides otherwise \(oracle\.config\.json#profileCases\.exclude with the reason; a whole rule: SPEC §11 \+ manifest\.profileOverrides\) · a spec gap \(specs\/GAPS\.md\) · a generator bug \(exclude it, with the reason\)\. Then run the pass again\.\n/);
    }
    assert.match(await s.gate(), /^✓ mechanical pass: all /, 'the gate reads the pass on "default", whatever ran on another target');

    // The contracts change: the cases they yield now are not the ones the pass ran.
    const openapi = s.at('specs/contracts/openapi.yaml');
    fs.writeFileSync(openapi, fs.readFileSync(openapi, 'utf8').replace(/maxLength: 100\b/g, 'maxLength: 99'));
    assert.match(await s.gate(), /^✗ mechanical pass: the latest one did not run the cases these contracts and oracle\.config\.json yield now; run it again$/);
  } finally {
    await p.close();
  }
});

test('the Stage 03 gate takes the latest pass only while nothing has happened since', async () => {
  const p = await prepare({});
  try {
    const s = hardening(p);
    s.config(few);
    const green = /^✓ mechanical pass: all 3 profile case\(s\) pass against the prototype, /;

    assert.match(await s.gate(), /^✗ no mechanical pass: `node specs\/\.sdd\/scripts\/oracle\.cjs mechanical` runs the 3 profile case\(s\) these contracts yield against the prototype — before round 1, and again after each round$/);
    assert.match((await p.sdd('status')).out, /\n {2}✗ no mechanical pass: /, 'status prints the exit gates of the stage ahead');
    const first = await s.pass();
    assert.equal(first.code, 0, first.out);
    assert.match(first.out, /\n46 line\(s\) are not generated \(oracle\.cjs gen-profile-cases --dry-run lists each with its reason\): what they name stays with the Red Team, and with the domain cases of Stage 04\n/);
    assert.match(await s.gate(), /^✓ mechanical pass: all 3 profile case\(s\) pass against the prototype, before round 1 \(1 pass\(es\) this stage\)$/);

    // A round is logged: what ran before it says nothing about its fixes.
    s.round(1);
    assert.match(await s.gate(), /^✗ mechanical pass: the latest one was made before round 1 was logged; run it again \(a fix can change something else\)$/);
    assert.match((await s.pass()).out, /\nmechanical pass on "default", after round 1: 3\/3 profile case\(s\) pass → /);
    assert.match(await s.gate(), /^✓ mechanical pass: all 3 profile case\(s\) pass against the prototype, after round 1 \(2 pass\(es\) this stage: one before every round\)$/);

    // Two rounds with no pass between them: said in the line, refused by nothing (no gate can give the round back).
    s.round(2);
    s.round(3);
    assert.match(await s.gate(), /^✗ mechanical pass: the latest one was made before round 3 was logged; /);
    await s.pass();
    assert.match(await s.gate(), /^✓ mechanical pass: all 3 profile case\(s\) pass against the prototype, after round 3 \(3 pass\(es\) this stage — round 3 began without one: its personas worked on what the pass finds\)$/);

    // A ruling written after the pass: a finding was ruled, or fixed.
    fs.appendFileSync(s.at('specs/logs/03-rulings.md'), '\n');
    assert.match(await s.gate(), /^✗ mechanical pass: specs\/logs\/03-rulings\.md changed since the latest one \(a finding was ruled, or fixed\); run it again, last of all$/);
    await s.pass();
    assert.match(await s.gate(), green);

    // The oracle configuration changed: another reset hook, another build environment, another exclusion.
    s.config(cfg => ({ ...cfg, timeoutMs: 9000 }));
    assert.match(await s.gate(), /^✗ mechanical pass: the latest one did not run the cases these contracts and oracle\.config\.json yield now; run it again$/);
    // The readiness report lists what a stage still misses: this line while Stage 03 is open, and none once it is
    // complete. Stage 04 completes oracle.config.json, and gates its own run of the same cases.
    assert.match((await p.sdd('readiness')).out, /\n {8}✗ mechanical pass: the latest one did not run the cases /);
    s.open(SINCE, 3);
    assert.doesNotMatch((await p.sdd('readiness')).out, /mechanical/);
    s.open(SINCE);
    await s.pass();
    assert.match(await s.gate(), green);

    // A look at some of the cases is not the pass.
    const one = await s.pass('--case', 'PROF-001');
    assert.equal(one.code, 0);
    assert.match(one.out, /\nmechanical pass on "default", after round 3: 1\/1 profile case\(s\) pass \(filtered: not the pass the Stage 03 gate reads\) → /);
    assert.match(await s.gate(), /^✗ mechanical pass: the latest one was filtered \(--case or --bail\); run it whole$/);
    await s.pass();
    assert.match(await s.gate(), green);

    // A pass made before the stage began belongs to another stage.
    s.open('2999-01-01T00:00:00Z');
    assert.match(await s.gate(), /^✗ mechanical pass: the latest one \(\S+\) predates this stage \(2999-01-01T00:00:00Z\); run it again$/);
    s.open(SINCE);
    assert.match(await s.gate(), green);

    // The prototype no longer follows the profile (a fix of the round broke something else): the pass fails, and so does the gate.
    await p.swap('default', { variant: 'lookup-before-validation' });
    const broken = await s.pass();
    assert.equal(broken.code, 1, broken.out);
    assert.match(await s.gate(), /^✗ mechanical pass: 1 of 3 profile case\(s\) do not pass against the prototype \(PROF-012\) — each is a prototype bug \(fix it now\), an answer SPEC decides otherwise \(oracle\.config\.json#profileCases\.exclude with the reason; a whole rule: SPEC §11 \+ manifest\.profileOverrides\), a spec gap \(specs\/GAPS\.md\) or a generator bug \(exclude it, with the reason\)$/);
    // One way out of a failing case is the project's decision that SPEC says otherwise: the case is turned off with its reason.
    s.config(cfg => ({ ...cfg, profileCases: { ...cfg.profileCases, exclude: [...cfg.profileCases.exclude, { title: 'getNote: a request the contract does not allow*', reason: 'SPEC §5.3 looks the note up before it validates the query (DEC009)' }] } }));
    assert.equal((await s.pass()).code, 0);
    assert.match(await s.gate(), /^✓ mechanical pass: all 2 profile case\(s\) pass against the prototype, after round 3 /);

    // The report remembers the passes of the stage, the last fifty of them.
    const rep = s.report();
    assert.deepEqual(rep.history.map(h => [h.round, h.total, h.failed, h.filtered]), [[0, 3, 0, false], [1, 3, 0, false], [3, 3, 0, false], [3, 3, 0, false], [3, 3, 0, false], [3, 1, 0, true], [3, 3, 0, false], [3, 3, 1, false], [3, 2, 0, false]]);
    fs.writeFileSync(s.at('specs/logs/oracle/mechanical-default.json'), JSON.stringify({ ...rep, history: Array.from({ length: 60 }, () => rep.history[0]) }));
    await s.pass();
    assert.equal(s.report().history.length, 50);
    assert.deepEqual(s.report().history.slice(-2).map(h => h.round), [0, 3]);
  } finally {
    await p.close();
  }
});

test('the transition that follows records what the pass found first', async () => {
  const p = await prepare({});
  try {
    const s = hardening(p);
    s.config(few);
    const rows = () => fs.readFileSync(s.at('specs/logs/transitions.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    /** The next transition a project can make from here without more files: a new slice begins. */
    const next = async () => {
      s.open(SINCE, 7);
      const t = await p.sdd('transition', '--completed', '01');
      assert.equal(t.code, 0, t.out);
      return rows().pop().metrics;
    };
    // No pass so far: a transition records nothing about one, and no report of the oracle.
    let m = await next();
    assert.equal('mechanicalPasses' in m || 'mechanicalFound' in m, false);
    assert.deepEqual(m.oracle, {});

    // A prototype that looks a note up before it validates: the first pass finds it, the second is green.
    await p.swap('default', { variant: 'lookup-before-validation' });
    assert.equal((await s.pass()).code, 1);
    await s.pass('--case', 'PROF-012'); // a look at the one case, while fixing: not a pass
    await p.swap('default', {});
    assert.equal((await s.pass()).code, 0);
    m = await next();
    assert.deepEqual([m.mechanicalPasses, m.mechanicalFound], [2, 1]);
    // What the oracle ran in the stage, from its diary: three reports (the look at one case wrote one too), two of them not green.
    assert.deepEqual([Object.keys(m.oracle), m.oracle.mechanical.n, m.oracle.mechanical.red, m.oracle.mechanical.ms > 0], [['mechanical'], 3, 2, true]);
    assert.deepEqual(p.diary().map(l => [l.cmd, l.on, l.filtered, l.cases, l.failing]), [['mechanical', 'default', false, 3, 1], ['mechanical', 'default', true, 1, 1], ['mechanical', 'default', false, 3, 0]]);
    assert.match((await p.sdd('metrics')).out, /\bprobes {2}mech\n/);
    assert.match((await p.sdd('metrics')).out, / {2}1\s*\n\nquest = .* · mech = profile cases that did not pass in the first mechanical pass of the iteration \(Stage 03\)\n/);

    // That transition opened another iteration: the passes made before it belong to the one before.
    m = await next();
    assert.equal('mechanicalPasses' in m || 'mechanicalFound' in m, false);
    assert.deepEqual(m.oracle, {}, 'and so do the reports of the oracle: each is counted in one stage');
    assert.equal((await s.pass()).code, 0);
    m = await next();
    assert.deepEqual([m.mechanicalPasses, m.mechanicalFound], [1, 0]);
    assert.deepEqual([m.oracle.mechanical.n, m.oracle.mechanical.red], [1, 0]);
    // The table names the oracle's time per stage, and the lines under it say which commands that was.
    const table = (await p.sdd('metrics')).out;
    assert.match(table, /^date\s+stage completed\s+elapsed\s+oracle\s+runs\s+diffs\s+accepted\s/);
    assert.match(table, /\n {2}01_brainstorming: mechanical 3 \(2 not green, [^)]+\)\n {2}01_brainstorming: mechanical 1 \([^),]+\)\n/);
  } finally {
    await p.close();
  }
});

test('the pass says what it needs, and a project without an OpenAPI contract has none', async () => {
  const p = await prepare({});
  try {
    const s = hardening(p);
    const config = fs.readFileSync(s.at('specs/fixtures/oracle.config.json'), 'utf8');

    let r = await s.pass('--case', 'NOTE-001');
    assert.equal(r.code, 2);
    assert.match(r.out, /^no cases selected\n$/, 'a pass runs profile cases only');

    // Every case turned off: nothing to run, and the gate says so instead of asking for a report.
    s.config(cfg => ({ ...cfg, profileCases: { exclude: ['*:*', 'A path*'].map(title => ({ title, reason: 'every answer of this API is decided in SPEC §11' })) } }));
    r = await s.pass();
    assert.equal(r.code, 0);
    assert.match(r.out, /^the contracts yield no profile case; 49 line\(s\) are not generated \(oracle\.cjs gen-profile-cases --dry-run lists each with its reason\)\. The mechanical pass has nothing to run\n$/);
    assert.equal(fs.existsSync(s.at('specs/logs/oracle/mechanical-default.json')), false);
    assert.match(await s.gate(), /^✓ mechanical pass: the contracts yield no profile case \(49 line\(s\) not generated: oracle\.cjs gen-profile-cases --dry-run\); nothing to run$/);

    fs.writeFileSync(s.at('specs/fixtures/oracle.config.json'), '{}');
    r = await s.pass();
    assert.equal(r.code, 2);
    assert.match(r.out, /^mechanical: invalid oracle configuration:\n {2}specs[\\/]fixtures[\\/]oracle\.config\.json: /);

    fs.rmSync(s.at('specs/fixtures/oracle.config.json'));
    r = await s.pass();
    assert.equal(r.code, 2);
    assert.match(r.out, /^mechanical: missing specs\/fixtures\/oracle\.config\.json\. The pass needs what reaches and resets the prototype: "targets": \{ "default": \{ "baseUrl": "…" \} \}, a "reset" hook named in "defaultSetup", "readiness", "buildEnv" .* and, for a secured API, "principals": \{ "first": \{ "<header>": "… \{\{\$env:NAME\}\}" \} \}\. Stage 04 completes the file\n$/);
    // The gate says what is missing before the configuration exists. The contracts yield fewer cases then: two
    // requests at the same time have one outcome only once the build environment fixes the delay (ENV-5).
    const bare = profileCases.build(L.projectPaths(p.root));
    assert.deepEqual(bare.notGenerated.map(n => /SDD_MUTATION_DELAY_MS is not set/.test(n.why)), [true, true, true]);
    assert.equal(bare.file.cases.length < FROZEN.length, true);
    assert.match(await s.gate(), new RegExp(`^✗ no mechanical pass: .* runs the ${bare.file.cases.length} profile case\\(s\\) these contracts yield `));
    // With a configuration that does not set the delay, the pass names the setting the races wait for.
    fs.writeFileSync(s.at('specs/fixtures/oracle.config.json'), config);
    s.config(({ buildEnv: _unset, ...cfg }) => few(cfg));
    r = await s.pass();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /\n⚠ two requests at the same time \(a key in flight, two writers with one If-Match\) get their cases once oracle\.config\.json#buildEnv\.SDD_MUTATION_DELAY_MS is set and the prototype is started with it \(ENV-5\)\n/);
    fs.writeFileSync(s.at('specs/fixtures/oracle.config.json'), config);

    // No OpenAPI contract (a cli, a library): the built-in profile cases do not exist, so neither does the pass.
    const manifest = JSON.parse(fs.readFileSync(s.at('specs/contracts/manifest.json'), 'utf8'));
    const { openapi: _dropped, ...artifacts } = manifest.artifacts;
    fs.writeFileSync(s.at('specs/contracts/manifest.json'), JSON.stringify({ ...manifest, artifacts }));
    r = await s.pass();
    assert.equal(r.code, 2);
    assert.match(r.out, /^mechanical: the pass runs the profile cases that derive from an OpenAPI contract, and specs\/contracts\/manifest\.json names none\. For a cli or a library the profile-family cases are the project's own script \(Stage 04 Part A step 4\): Stage 03 has no pass to run\n$/);
    assert.equal(await s.gate(), '', 'no gate line where there is no pass to run');
  } finally {
    await p.close();
  }
});
