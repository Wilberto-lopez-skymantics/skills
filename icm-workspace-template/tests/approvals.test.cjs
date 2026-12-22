#!/usr/bin/env node
/**
 * The user's two approvals (the acceptance of a prototype, every freeze): the one way each command is
 * written, what the tool records of how it was run, where that is shown, and the rules that make an
 * agent ask the user first. Black-box where a command is involved: the real CLI with --root against a
 * throwaway project. Lives outside specs/ so projects created from the template do not copy it.
 *
 *   node --test tests/*.test.cjs
 *
 * What this cannot test is the agent: that Claude Code asks when a shipped rule matches is its documented
 * behaviour (specs/.sdd/_config/approval-prompts/README.md). The last test reads the rules the way that
 * documentation reads them, against the texts of the two commands.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TEMPLATE = path.resolve(__dirname, '..');
const SDD = path.join(TEMPLATE, 'specs/.sdd/scripts/sdd.cjs');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');
const SHIPPED = path.join(TEMPLATE, 'specs/.sdd/_config/approval-prompts');
const AP = require(path.join(TEMPLATE, 'specs/.sdd/scripts/approvals.cjs'));

const scratch = [];
process.on('exit', () => {
  if (process.env.SDD_TEST_KEEP) return;
  for (const dir of scratch) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a locked file: left to the system */ } }
});

/** This process's environment without any agent's variable (the suite itself may run under one), plus `extra`. */
const AGENT_VARS = AP.AGENTS.flatMap(a => a.env);
function environment(extra = {}) {
  const e = {};
  for (const [k, v] of Object.entries(process.env)) if (!AGENT_VARS.includes(k.toUpperCase()) && k.toUpperCase() !== 'TERM_PROGRAM') e[k] = v;
  return { ...e, ...extra };
}
const CLAUDE = { CLAUDECODE: '1' };

/** A throwaway project whose specs/ is the notes-service frozen set (sdd.cjs check passes). */
function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-approvals-'));
  scratch.push(root);
  fs.cpSync(EXAMPLE, path.join(root, 'specs'), { recursive: true });
  fs.mkdirSync(path.join(root, 'specs/.sdd/_config'), { recursive: true });
  fs.mkdirSync(path.join(root, 'specs/logs'), { recursive: true });
  const at = rel => path.join(root, rel);
  const run = (argv, extra) => {
    const r = spawnSync(process.execPath, [SDD, ...argv], { encoding: 'utf8', env: environment(extra) });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  return {
    root,
    at,
    write: (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); },
    read: rel => fs.readFileSync(at(rel), 'utf8'),
    json: rel => JSON.parse(fs.readFileSync(at(rel), 'utf8')),
    has: rel => fs.existsSync(at(rel)),
    state: s => fs.writeFileSync(at('specs/.sdd/_config/sdd-state.json'), JSON.stringify({ projectType: 'backend-service', ...s })),
    /** `sdd.cjs <args> --root <project>`, under no agent. */
    /** A freeze is of a page: `sdd.cjs preview` writes it first (freeze-preview.test.cjs). */
    preview: () => { const r = run(['preview', '--root', root]); assert.equal(r.code, 0, r.out); },
    sdd: (...args) => run([...args, '--root', root]),
    /** The same with `extra` in the environment (an agent's variable). */
    under: (extra, ...args) => run([...args, '--root', root], extra),
    /** The arguments exactly as given. */
    raw: (...argv) => run(argv),
  };
}

const PROTOTYPE_RECORD = '# Prototype record\n**Run:** docker compose up -d\n\n| Version | Date | Changed | Gaps closed | Decisions |\n|---|---|---|---|---|\n| v0 | 2026-01-01 | first demo | — | — |\n';
/** A project at the end of Stage 02: the prototype shown, nothing but the user's acceptance missing. */
function atAcceptance() {
  const p = project();
  p.state({ lastCompletedStep: 1, stepName: '01_brainstorming' });
  fs.rmSync(p.at('specs/contracts'), { recursive: true });
  p.write('specs/logs/02-prototype.md', PROTOTYPE_RECORD);
  return p;
}
const lastTransition = p => JSON.parse(p.read('specs/logs/transitions.jsonl').trim().split('\n').pop());
const shippedRules = () => JSON.parse(fs.readFileSync(path.join(SHIPPED, 'claude-code/settings.json'), 'utf8'));

// ---------- what is recorded ----------

test('freeze: the lock says how the command was run, and a re-freeze keeps what the earlier one said', () => {
  const p = project();
  p.preview();
  let f = p.sdd('freeze', '--reason', 'Initial freeze', '--approved-by', 'Wil');
  assert.equal(f.code, 0, f.out);
  assert.match(f.out, /approved by Wil; the command ran not in a terminal, no known agent \(`sdd\.cjs approvals`\)/);
  assert.deepEqual(p.json('specs/spec.lock.json').approval, { terminal: false, agent: null, askRules: null });
  assert.equal(p.sdd('verify').code, 0);

  const q = project();
  q.preview();
  f = q.under(CLAUDE, 'freeze', '--reason', 'Initial freeze', '--approved-by', 'Wil');
  assert.equal(f.code, 0, f.out);
  assert.match(f.out, /the command ran not in a terminal, under Claude Code, no ask rules/);
  const first = q.json('specs/spec.lock.json').approval;
  assert.deepEqual(first, { terminal: false, agent: 'claude-code', askRules: false });
  // The rules are installed, the spec changes, the user approves again.
  assert.equal(q.sdd('approvals', '--install', 'claude-code').code, 0);
  q.write('specs/SPEC.md', q.read('specs/SPEC.md') + '\n<!-- edited -->\n');
  q.preview();
  f = q.under(CLAUDE, 'freeze', '--reason', 'Class 1: notes can be pinned', '--approved-by', 'Ada');
  assert.equal(f.code, 0, f.out);
  assert.match(f.out, /approved by Ada; the command ran not in a terminal, under Claude Code, ask rules in place/);
  const lock = q.json('specs/spec.lock.json');
  assert.equal(lock.lockVersion, 2);
  assert.deepEqual(lock.approval, { terminal: false, agent: 'claude-code', askRules: true });
  assert.deepEqual([lock.history[0].approvedBy, lock.history[0].approval], ['Wil', first]);
  assert.equal(q.sdd('verify').code, 0);
});

test('the record is a fact for the reader: outside the hash, read by no gate, and a lock without it is as good', () => {
  const p = project();
  p.preview();
  assert.equal(p.under(CLAUDE, 'freeze', '--reason', 'Initial freeze', '--approved-by', 'Wil').code, 0);
  const lock = p.json('specs/spec.lock.json');
  const { approval, ...before } = lock; // a lock as an earlier pipeline wrote it
  assert.ok(approval);
  p.write('specs/spec.lock.json', JSON.stringify(before, null, 2) + '\n');
  assert.equal(p.sdd('verify').code, 0, 'the hash covers the frozen files and the pipeline, nothing else');
  p.state({ lastCompletedStep: 3, stepName: '03_hardening' });
  assert.doesNotMatch(p.sdd('transition', '--completed', '04').out, /approval|terminal|ask rules/i, 'no gate reads it');
  assert.match(p.sdd('approvals').out, /freeze, lock v1: Initial freeze {2}Wil {2}not recorded/);
});

test('02: the acceptance says how the command was run; no other transition carries such a record', () => {
  const p = atAcceptance();
  const t = p.under(CLAUDE, 'transition', '--completed', '02', '--approved-by', 'Wil', '--note', 'slice 1');
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /✓ prototype accepted by Wil/);
  assert.match(t.out, /accepted by Wil; the command ran not in a terminal, under Claude Code, no ask rules \(`sdd\.cjs approvals`\)/);
  const rec = lastTransition(p);
  assert.deepEqual([rec.approvedBy, rec.approval], ['Wil', { terminal: false, agent: 'claude-code', askRules: false }]);

  const q = project();
  q.state({ lastCompletedStep: 7, stepName: '07_verification_before_completion' });
  const other = q.under(CLAUDE, 'transition', '--completed', '01');
  assert.equal(other.code, 0, other.out);
  assert.doesNotMatch(other.out, /the command ran/);
  assert.equal('approval' in lastTransition(q), false);
});

// ---------- the one way an approval is written ----------

test('an approval is written one way: another order of its arguments is refused and nothing is recorded', () => {
  const p = atAcceptance();
  for (const argv of [
    ['transition', '--approved-by', 'Wil', '--completed', '02'],
    ['transition', '--note', 'slice 1', '--completed', '02', '--approved-by', 'Wil'],
    ['transition', '--completed', '2', '--approved-by', 'Wil'],
    ['transition', '--completed', '02_prototype', '--approved-by', 'Wil'],
    ['transition', '--completed=02', '--approved-by', 'Wil'],
  ]) {
    const t = p.sdd(...argv);
    assert.equal(t.code, 2, `${argv.join(' ')}\n${t.out}`);
    assert.match(t.out, /The acceptance of a prototype records the user's approval, and an approval is written one way[^\n]*\n {2}node specs\/\.sdd\/scripts\/sdd\.cjs transition --completed 02 --approved-by "<user>"\n`transition --completed 02` comes right after the script; every other flag \(--note, --root, …\) comes after\./);
  }
  const flagsFirst = p.raw('--root', p.root, 'transition', '--completed', '02', '--approved-by', 'Wil');
  assert.equal(flagsFirst.code, 2, flagsFirst.out);
  assert.equal(p.has('specs/logs/transitions.jsonl'), false, 'nothing was recorded');
  // Without --approved-by nothing is approved: any order only shows the gates.
  const look = p.sdd('transition', '--note', 'a look', '--completed', '2');
  assert.equal(look.code, 1);
  assert.match(look.out, /✗ missing --approved-by "<user>"/);
  // The order of the contract, with other flags after it, is the one that goes through.
  assert.equal(p.sdd('transition', '--completed', '02', '--approved-by', 'Wil', '--note', 'slice 1').code, 0);

  const q = project();
  const f = q.raw('--root', q.root, 'freeze', '--reason', 'Initial freeze', '--approved-by', 'Wil');
  assert.equal(f.code, 2, f.out);
  assert.match(f.out, /A freeze records the user's approval, and an approval is written one way[^\n]*\n {2}node specs\/\.sdd\/scripts\/sdd\.cjs freeze --reason "<why>" --approved-by "<user>"\n`freeze` comes right after the script; every other flag \(--root, …\) comes after\./);
  assert.equal(q.has('specs/spec.lock.json'), false, 'nothing was frozen');
  q.preview();
  assert.equal(q.raw('freeze', '--root', q.root, '--approved-by', 'Wil', '--reason', 'Initial freeze').code, 0, 'the flags of a freeze come in any order after it');
  // Other commands are not approvals: their flags go where they went before.
  assert.equal(q.raw('--root', q.root, 'verify').code, 0);
});

test('inForm reads the arguments as the process got them', () => {
  const argv = (...a) => ['node', 'specs/.sdd/scripts/sdd.cjs', ...a];
  assert.equal(AP.inForm('freeze', argv('freeze', '--reason', 'x', '--approved-by', 'y')), true);
  assert.equal(AP.inForm('freeze', argv('--reason', 'x', 'freeze', '--approved-by', 'y')), false);
  assert.equal(AP.inForm('acceptance', argv('transition', '--completed', '02', '--approved-by', 'y')), true);
  assert.equal(AP.inForm('acceptance', argv('transition', '--completed', '02')), true);
  assert.equal(AP.inForm('acceptance', argv('transition', '--completed', '03', '--approved-by', 'y')), false);
  assert.equal(AP.inForm('acceptance', argv('transition', '--resume', '04', '--completed', '02')), false);
});

// ---------- where it is shown ----------

test('approvals: every approval on record, oldest first, with how its command was run; --json for other tools', () => {
  const p = project();
  // An acceptance recorded by an earlier pipeline: who, and nothing about how.
  p.write('specs/logs/transitions.jsonl', JSON.stringify({ ts: '2026-01-02T10:00:00.000Z', completed: '02_prototype', lastCompletedStep: 2, approvedBy: 'Wil', note: 'Completed 02_prototype; prototype accepted by Wil' }) + '\n'
    + JSON.stringify({ ts: '2026-01-03T10:00:00.000Z', completed: '03_hardening', lastCompletedStep: 3, note: 'Completed 03_hardening' }) + '\n');
  p.preview();
  assert.equal(p.under(CLAUDE, 'freeze', '--reason', 'Initial freeze', '--approved-by', 'Wil').code, 0);
  assert.equal(p.sdd('approvals', '--install', 'claude-code').code, 0);
  p.write('specs/SPEC.md', p.read('specs/SPEC.md') + '\n<!-- edited -->\n');
  p.preview();
  assert.equal(p.under(CLAUDE, 'freeze', '--reason', 'SCR-001: empty title', '--approved-by', 'Ada').code, 0);

  const t = p.sdd('approvals');
  assert.equal(t.code, 0, t.out);
  const lines = t.out.split('\n');
  assert.match(lines[0], /^Approvals on record \(each accepted prototype, each freeze\) and how the command was run$/);
  assert.match(lines[1], /^ {2}2026-01-02 10:00 {2}prototype accepted +Wil {2}not recorded$/);
  assert.match(lines[2], /^ {2}\d{4}-\d\d-\d\d \d\d:\d\d {2}freeze, lock v1: Initial freeze +Wil {2}not in a terminal, under Claude Code, no ask rules; shown before it: specs\/logs\/freeze-v1\.html$/);
  assert.match(lines[3], /^ {2}\d{4}-\d\d-\d\d \d\d:\d\d {2}freeze, lock v2: SCR-001: empty title {2}Ada {2}not in a terminal, under Claude Code, ask rules in place; shown before it: specs\/logs\/freeze-v2\.html$/);
  assert.match(t.out, /\n {2}Claude Code: rules in place\n {2}Gemini CLI, Cursor: named in the record when one runs the command; no rules are shipped for them \(/);
  assert.match(t.out, /\nThis command ran not in a terminal, no known agent\.\n/);
  assert.match(t.out, /no gate reads it/);

  const j = JSON.parse(p.under(CLAUDE, 'approvals', '--json').out);
  assert.deepEqual(j.approvals.map(r => [r.what, r.by, r.how]), [
    ['prototype accepted', 'Wil', 'not recorded'],
    ['freeze, lock v1: Initial freeze', 'Wil', 'not in a terminal, under Claude Code, no ask rules'],
    ['freeze, lock v2: SCR-001: empty title', 'Ada', 'not in a terminal, under Claude Code, ask rules in place'],
  ]);
  assert.deepEqual(j.approvals[2].approval, { terminal: false, agent: 'claude-code', askRules: true });
  assert.deepEqual(j.agents, [
    { id: 'claude-code', name: 'Claude Code', file: '.claude/settings.json', shipped: true, inPlace: true, missing: [], unreadable: null },
    { id: 'gemini-cli', name: 'Gemini CLI', file: null, shipped: false, inPlace: null, missing: [], unreadable: null },
    { id: 'cursor', name: 'Cursor', file: null, shipped: false, inPlace: null, missing: [], unreadable: null },
  ]);
  assert.deepEqual(j.here, { terminal: false, agent: 'claude-code', askRules: true, how: 'not in a terminal, under Claude Code, ask rules in place' });

  const none = project().sdd('approvals');
  assert.equal(none.code, 0);
  assert.match(none.out, /\n {2}none yet\n/);
  assert.match(none.out, /\n {2}Claude Code: not set → node specs\/\.sdd\/scripts\/sdd\.cjs approvals --install claude-code \(adds them to \.claude\/settings\.json\)\n/);
});

test('status: one line when the agent that runs the shell can be set to ask and an approval is still ahead, none when a person runs it', () => {
  const p = project();
  assert.doesNotMatch(p.sdd('status').out, /asks:/);
  assert.match(p.under(CLAUDE, 'status').out, /\n {2}asks: {3}Claude Code is not set to ask the user before it runs `freeze` or `transition --completed 02` — the user's call: `sdd\.cjs approvals --install claude-code`\n/);
  assert.equal(p.sdd('approvals', '--install', 'claude-code').code, 0);
  assert.match(p.under(CLAUDE, 'status').out, /\n {2}asks: {3}Claude Code asks the user before it runs `freeze` or `transition --completed 02` \(`sdd\.cjs approvals`\)\n/);
  assert.doesNotMatch(p.sdd('status').out, /asks:/, 'a shell no known agent runs: nothing to say');
  assert.doesNotMatch(p.under({ GEMINI_CLI: '1' }, 'status').out, /asks:/, 'an agent without shipped rules: nothing to install, nothing to say');
  // Past the freeze, with the lock intact, no approval is ahead (a build-B workspace never has one): nothing to say.
  const b = project();
  b.preview();
  assert.equal(b.sdd('freeze', '--reason', 'Initial freeze', '--approved-by', 'Wil').code, 0);
  b.state({ lastCompletedStep: 4, stepName: '04_writing_implementation_phases' });
  assert.doesNotMatch(b.under(CLAUDE, 'status').out, /asks:/);
  b.write('specs/SPEC.md', b.read('specs/SPEC.md') + '\n<!-- edited -->\n');
  assert.match(b.under(CLAUDE, 'status').out, /asks: {3}Claude Code is not set to ask/, 'the lock differs: a re-freeze is ahead');
  b.state({ lastCompletedStep: 7, stepName: '00_backprop' });
  assert.match(b.under(CLAUDE, 'status').out, /asks: {3}Claude Code is not set to ask/, 'a change request is open');
  // …and its approvals are on record under its name.
  p.preview();
  assert.equal(p.under({ GEMINI_CLI: '1' }, 'freeze', '--reason', 'Initial freeze', '--approved-by', 'Wil').code, 0);
  assert.deepEqual(p.json('specs/spec.lock.json').approval, { terminal: false, agent: 'gemini-cli', askRules: null });
  assert.match(p.sdd('approvals').out, /freeze, lock v1: Initial freeze {2}Wil {2}not in a terminal, under Gemini CLI; shown before it: specs\/logs\/freeze-v1\.html\n/);
});

test('dashboard: a card with every approval and how it was given', () => {
  const p = project();
  let j = JSON.parse(p.sdd('dashboard', '--json').out);
  assert.deepEqual(j.approvals.rows, []);
  assert.equal(j.approvals.agents[0].inPlace, false);
  assert.equal(p.sdd('dashboard').code, 0);
  assert.match(p.read('specs/logs/dashboard.html'), /<h2>Approvals<\/h2><p class="muted">none<\/p><p class="note">Claude Code: not set to ask you first \(<code>sdd\.cjs approvals --install claude-code<\/code>\)\. What the tool saw when each command ran\./);

  p.preview();
  assert.equal(p.under(CLAUDE, 'freeze', '--reason', 'Initial freeze', '--approved-by', 'Wil & Ada').code, 0);
  assert.equal(p.sdd('approvals', '--install', 'claude-code').code, 0);
  j = JSON.parse(p.sdd('dashboard', '--json').out);
  assert.deepEqual(j.approvals.rows.map(r => [r.what, r.by, r.how]), [['freeze, lock v1: Initial freeze', 'Wil & Ada', 'not in a terminal, under Claude Code, no ask rules']]);
  assert.equal(j.approvals.agents[0].inPlace, true);
  assert.equal(p.sdd('dashboard').code, 0);
  const html = p.read('specs/logs/dashboard.html');
  assert.match(html, /<h2>Approvals<\/h2><table>/);
  assert.match(html, /<td>freeze, lock v1: Initial freeze<\/td><td>Wil &amp; Ada<\/td><td>not in a terminal, under Claude Code, no ask rules<div class="small muted">shown before it: <code>specs\/logs\/freeze-v1\.html<\/code><\/div><\/td>/);
  assert.match(html, /Claude Code: set to ask you before it runs one of these two commands\. What the tool saw/);
  assert.match(html, /Never a gate\./);
  assert.doesNotMatch(html, /<script/);
});

// ---------- the facts themselves ----------

test('what the tool can see of how a command was run, and how it says it', () => {
  const p = project();
  const tty = { isTTY: true };
  const pipe = {};
  assert.deepEqual(AP.context(p.root, { env: {}, stdin: tty }), { terminal: true, agent: null, askRules: null });
  assert.deepEqual(AP.context(p.root, { env: {}, stdin: pipe }), { terminal: false, agent: null, askRules: null });
  assert.deepEqual(AP.context(p.root, { env: { CLAUDECODE: '1' }, stdin: pipe }), { terminal: false, agent: 'claude-code', askRules: false });
  assert.deepEqual(AP.context(p.root, { env: { CLAUDECODE: '1' }, stdin: tty }), { terminal: true, agent: 'claude-code', askRules: false }, 'a terminal an editor opened with the agent\'s extension, or a shell the agent gave one');
  assert.deepEqual(AP.context(p.root, { env: { CLAUDECODE: '' }, stdin: pipe }).agent, null, 'an empty variable is not set');
  // A Git Bash window of its own hides its terminal from a Windows program: said, not guessed.
  assert.deepEqual(AP.context(p.root, { env: { TERM_PROGRAM: 'mintty' }, stdin: pipe }), { terminal: false, agent: null, askRules: null, mintty: true });
  assert.equal('mintty' in AP.context(p.root, { env: { TERM_PROGRAM: 'mintty' }, stdin: tty }), false);
  assert.equal('mintty' in AP.context(p.root, { env: { TERM_PROGRAM: 'mintty', CLAUDECODE: '1' }, stdin: pipe }), false);
  AP.install(p.root, AP.agentById('claude-code'));
  assert.equal(AP.context(p.root, { env: { CLAUDECODE: '1' }, stdin: pipe }).askRules, true);
  // An agent the tool can name and ships no rules for: named, and nothing said about rules.
  assert.deepEqual(AP.context(p.root, { env: { GEMINI_CLI: '1' }, stdin: tty }), { terminal: true, agent: 'gemini-cli', askRules: null });
  assert.deepEqual(AP.context(p.root, { env: { CURSOR_AGENT: '1' }, stdin: pipe }), { terminal: false, agent: 'cursor', askRules: null });
  assert.equal(AP.context(p.root, { env: { CURSOR_AGENT: '1', CLAUDECODE: '1' }, stdin: pipe }).agent, 'claude-code', 'one agent started by another: the first of the table');

  assert.equal(AP.how(undefined), 'not recorded');
  assert.equal(AP.how(null), 'not recorded');
  assert.equal(AP.how({ terminal: true, agent: null, askRules: null }), 'in a terminal');
  assert.equal(AP.how({ terminal: false, agent: null, askRules: null }), 'not in a terminal, no known agent');
  assert.equal(AP.how({ terminal: false, agent: null, askRules: null, mintty: true }), 'in a Git Bash window (not told apart from a program)');
  assert.equal(AP.how({ terminal: false, agent: 'claude-code', askRules: true }), 'not in a terminal, under Claude Code, ask rules in place');
  assert.equal(AP.how({ terminal: false, agent: 'claude-code', askRules: false }), 'not in a terminal, under Claude Code, no ask rules');
  assert.equal(AP.how({ terminal: true, agent: 'claude-code', askRules: true }), 'in a terminal, under Claude Code, ask rules in place');
  assert.equal(AP.how({ terminal: true, agent: 'gemini-cli', askRules: null }), 'in a terminal, under Gemini CLI');
  assert.equal(AP.how({ terminal: false, agent: 'cursor', askRules: null }), 'not in a terminal, under Cursor');
  assert.equal(AP.how({ terminal: false, agent: 'an-agent-of-tomorrow', askRules: null }), 'not in a terminal, under an-agent-of-tomorrow', 'a record a later pipeline wrote is still read');
});

// ---------- the rules that make an agent ask ----------

test('approvals --install: adds the rules to the project\'s settings and changes nothing else in them', () => {
  const rules = shippedRules().permissions.ask;
  // No settings yet: the file is created.
  const p = project();
  let t = p.sdd('approvals', '--install', 'claude-code');
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /✓ Created \.claude\/settings\.json with 4 rule\(s\)\n {4}permissions\.ask: Bash\(\*sdd\.cjs\*freeze \*\)\n/);
  assert.deepEqual(p.json('.claude/settings.json'), { permissions: { ask: rules } });
  // Again: nothing is written.
  const created = p.read('.claude/settings.json');
  t = p.sdd('approvals', '--install', 'claude-code');
  assert.equal(t.code, 0);
  assert.match(t.out, /✓ \.claude\/settings\.json already holds the rules; nothing was written\./);
  assert.equal(p.read('.claude/settings.json'), created);

  // Settings of the project's own: its entries, their order, its indentation and its line endings stay.
  const q = project();
  const mine = { env: { FOO: '1' }, permissions: { allow: ['Bash(npm test)'], ask: ['Bash(git push *)', rules[0]], deny: ['Read(./.env)'] }, hooks: { Stop: [] } };
  q.write('.claude/settings.json', JSON.stringify(mine, null, 4).replace(/\n/g, '\r\n') + '\r\n');
  t = q.sdd('approvals', '--install', 'claude-code');
  assert.equal(t.code, 0, t.out);
  assert.match(t.out, /✓ Added to \.claude\/settings\.json \(everything else in it is as it was\): 3 rule\(s\)\n/);
  const text = q.read('.claude/settings.json');
  const after = JSON.parse(text);
  assert.deepEqual(after.permissions.ask, ['Bash(git push *)', rules[0], ...rules.slice(1)]);
  assert.deepEqual({ ...after, permissions: { ...after.permissions, ask: mine.permissions.ask } }, mine, 'nothing else moved');
  assert.deepEqual(Object.keys(after), Object.keys(mine));
  assert.doesNotMatch(text, /[^\r]\n/, 'CRLF kept');
  assert.match(text, /\r\n {4}"env": \{\r\n {8}"FOO"/, 'indentation kept');
  assert.ok(text.endsWith('}\r\n'));
  t = q.sdd('approvals', '--install', 'claude-code');
  assert.match(t.out, /already holds the rules/);
  assert.equal(q.read('.claude/settings.json'), text);

  // The same rules in the agent's local settings file count as in place.
  const r = project();
  r.write('.claude/settings.local.json', JSON.stringify({ permissions: { ask: rules.slice(0, 2) } }));
  r.write('.claude/settings.json', JSON.stringify({ permissions: { ask: rules.slice(2) } }));
  assert.match(r.sdd('approvals').out, /Claude Code: rules in place/);
  r.write('.claude/settings.json', JSON.stringify({ permissions: { ask: rules.slice(3) } }));
  const j = JSON.parse(r.sdd('approvals', '--json').out);
  assert.deepEqual([j.agents[0].inPlace, j.agents[0].missing], [false, [`permissions.ask: ${rules[2]}`]]);
});

test('approvals --install: a settings file it cannot add to is left as it is, with the lines to add by hand', () => {
  const p = project();
  const broken = '{\n  // my settings\n  "permissions": { "allow": ["Bash(npm test)"] }\n}\n';
  p.write('.claude/settings.json', broken);
  let t = p.sdd('approvals', '--install', 'claude-code');
  assert.equal(t.code, 1, t.out);
  assert.match(t.out, /✗ \.claude\/settings\.json was not written: it is not valid JSON \([^\n]+\)\.\n {2}Add by hand:\n {4}permissions\.ask: Bash\(\*sdd\.cjs\*freeze \*\)\n/);
  assert.equal(p.read('.claude/settings.json'), broken);
  const listed = p.sdd('approvals');
  assert.equal(listed.code, 0, 'the report still reports');
  assert.match(listed.out, /Claude Code: not set → [^\n]+ — could not read \.claude\/settings\.json: /);

  const odd = JSON.stringify({ permissions: { ask: 'Bash(git push *)' } });
  p.write('.claude/settings.json', odd);
  t = p.sdd('approvals', '--install', 'claude-code');
  assert.equal(t.code, 1, t.out);
  assert.match(t.out, /was not written: it holds a value where the rules need a list or an object\./);
  assert.equal(p.read('.claude/settings.json'), odd);

  for (const args of [['approvals', '--install'], ['approvals', '--install', 'an-agent-of-tomorrow']]) {
    t = p.sdd(...args);
    assert.equal(t.code, 2, t.out);
    assert.match(t.out, /approvals --install <agent>: .*\(shipped: claude-code/);
  }
  // A record never stops the command it describes: an approval goes through with unreadable settings in the way.
  p.write('.claude/settings.json', broken);
  p.preview();
  const f = p.under(CLAUDE, 'freeze', '--reason', 'Initial freeze', '--approved-by', 'Wil');
  assert.equal(f.code, 0, f.out);
  assert.deepEqual(p.json('specs/spec.lock.json').approval, { terminal: false, agent: 'claude-code', askRules: false });
});

test('adding rules never removes or rewrites what a settings file holds', () => {
  const want = { permissions: { ask: ['a', 'b'] }, x: { y: 1 } };
  assert.deepEqual(AP.lacks(want, undefined), ['permissions.ask: a', 'permissions.ask: b', 'x.y: 1']);
  assert.deepEqual(AP.lacks(want, { permissions: { ask: ['b', 'c'] }, x: { y: 2 } }), ['permissions.ask: a', 'x.y: 1']);
  assert.deepEqual(AP.withAdded(want, { permissions: { ask: ['b', 'c'], allow: ['z'] }, x: { y: 2 }, other: [1] }), { permissions: { ask: ['b', 'c', 'a'], allow: ['z'] }, x: { y: 2 }, other: [1] }, 'a value the project set is the project\'s');
  assert.deepEqual(AP.withAdded(want, { permissions: 'none' }), { permissions: 'none', x: { y: 1 } });
  assert.deepEqual(AP.withAdded(want, {}), want);
  assert.deepEqual(AP.lacks(want, AP.withAdded(want, { permissions: { ask: [] } })), []);
});

test('the shipped Claude Code rules, read as its documentation reads a rule, match the two commands as they are written and nothing else the pipeline runs', () => {
  const settings = shippedRules();
  assert.deepEqual(Object.keys(settings), ['permissions']);
  assert.deepEqual(Object.keys(settings.permissions), ['ask'], 'ask rules only: the file allows nothing and denies nothing');
  const rules = settings.permissions.ask.map(r => { const m = r.match(/^(Bash|PowerShell)\((.+)\)$/); assert.ok(m, r); return { tool: m[1], pattern: m[2] }; });
  assert.deepEqual(rules.filter(r => r.tool === 'Bash').map(r => r.pattern), rules.filter(r => r.tool === 'PowerShell').map(r => r.pattern), 'the same patterns for both shells');
  // "A `*` matches any text, including spaces"; whether it can match nothing is not documented, so the
  // patterns must hold with a `*` that takes at least one character.
  const rx = pattern => new RegExp('^' + pattern.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\S]+') + '$');
  const asks = text => rules.some(r => r.tool === 'Bash' && rx(r.pattern).test(text));
  const freeze = AP.FORMS.freeze.replace('<why>', 'Initial freeze').replace('<user>', 'Wil');
  const accept = AP.FORMS.acceptance.replace('<user>', 'Wil');
  for (const text of [
    freeze,
    accept,
    `${accept} --note "slice 1"`,
    `${freeze} --root .`,
    freeze.replace('specs/.sdd/scripts/sdd.cjs', '"specs/.sdd/scripts/sdd.cjs"'),
    accept.replace('specs/.sdd/scripts/sdd.cjs', '"D:/my project/specs/.sdd/scripts/sdd.cjs"'),
    freeze.replace('specs/.sdd/scripts/sdd.cjs', 'specs\\.sdd\\scripts\\sdd.cjs'),
    freeze.replace(/^node /, 'node.exe '),
  ]) assert.equal(asks(text), true, text);
  for (const text of [
    'node specs/.sdd/scripts/sdd.cjs status',
    'node specs/.sdd/scripts/sdd.cjs check',
    'node specs/.sdd/scripts/sdd.cjs verify',
    'node specs/.sdd/scripts/sdd.cjs approvals',
    'node specs/.sdd/scripts/sdd.cjs approvals --install claude-code',
    'node specs/.sdd/scripts/sdd.cjs transition --completed 01',
    'node specs/.sdd/scripts/sdd.cjs transition --completed 03 --note "SCR-002"',
    'node specs/.sdd/scripts/sdd.cjs transition --completed 04',
    'node specs/.sdd/scripts/sdd.cjs transition --completed 00 --resume 02',
    'node specs/.sdd/scripts/oracle.cjs run',
    'node specs/.sdd/scripts/sdd.cjs dashboard',
  ]) assert.equal(asks(text), false, text);
  // Every form the tool accepts for an approval is one the rules match: inForm is what ties the two together.
  const argvOf = text => text.split(' ').map(s => s.replace(/"/g, ''));
  assert.equal(AP.inForm('freeze', argvOf('node specs/.sdd/scripts/sdd.cjs freeze --reason x --approved-by y')), true);
  assert.equal(asks('node specs/.sdd/scripts/sdd.cjs freeze --reason x --approved-by y'), true);
  assert.equal(AP.inForm('acceptance', argvOf('node specs/.sdd/scripts/sdd.cjs transition --completed 02 --approved-by y')), true);
  assert.equal(asks('node specs/.sdd/scripts/sdd.cjs transition --completed 02 --approved-by y'), true);
});
