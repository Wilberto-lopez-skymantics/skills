#!/usr/bin/env node
/**
 * Policy questions answered in one sitting: `sdd.cjs agenda` writes the open questions as a form (one box per
 * answer, the rule in words where it is another one), a person writes into a copy of it, and
 * `sdd.cjs agenda --answers` reads that copy back: which answers are complete and what each becomes, which go back
 * to their author, which are recorded. The tool reads; a decision row and a spec edit stay the agent's.
 * Black-box: the real CLI with --root against throwaway projects made from the example, with questions added to its
 * registers and answers written into the file as a person would. The reader of the form (agenda.cjs) is also called
 * directly, one way of leaving an answer open at a time. Lives outside specs/ so projects created from the template
 * do not copy it.
 *
 *   node --test tests/*.test.cjs
 *
 * What these cannot test: that an answer was given enough thought, that the person named in the file wrote it, or
 * that the row recording it says what they meant. The tool reads a form; it does not read minds.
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
const AG = require(path.join(TEMPLATE, 'specs/.sdd/scripts/agenda.cjs'));
const AGENDA = 'specs/logs/agenda.md';
const GAPS = 'specs/GAPS.md';
const LOG = 'specs/DECISION_LOG.md';
/** What the form says of where its questions come from and how a copy is checked, as the command renders it. */
const SAYS = { sources: 'specs/GAPS.md (open policy rows) and specs/DECISION_LOG.md (`[PENDING-<ROLE>]` tags)', command: 'node specs/.sdd/scripts/sdd.cjs agenda --answers [<file>]', file: AGENDA };

/** A throwaway directory, removed when this process ends (set SDD_TEST_KEEP=1 to look at what a test left). */
const scratch = [];
process.on('exit', () => {
  if (process.env.SDD_TEST_KEEP) return;
  for (const dir of scratch) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a locked file: left to the system */ } }
});

/** The example as a project, and the real CLI on it. */
function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-agenda-'));
  scratch.push(root);
  const at = rel => path.join(root, rel);
  fs.cpSync(EXAMPLE, at('specs'), { recursive: true });
  fs.mkdirSync(at('specs/.sdd/_config'), { recursive: true });
  fs.mkdirSync(at('specs/logs'), { recursive: true });
  return {
    root, at,
    read: rel => fs.readFileSync(at(rel), 'utf8'),
    write: (rel, text) => fs.writeFileSync(at(rel), text),
    append: (rel, ...lines) => fs.appendFileSync(at(rel), lines.join('\n') + '\n'),
    has: rel => fs.existsSync(at(rel)),
    state: s => fs.writeFileSync(at('specs/.sdd/_config/sdd-state.json'), JSON.stringify({ projectType: 'backend-service', ...s })),
    sdd: (...args) => {
      const r = spawnSync(process.execPath, [SDD, ...args, '--root', root], { encoding: 'utf8' });
      return { code: r.status, out: r.stdout + r.stderr };
    },
  };
}

/**
 * Five open policy questions for the product owner (one with nothing provisional to agree with) and two working
 * assumptions: one LEGAL is asked about, one both SME and LEGAL are asked about.
 */
function asking(p = project()) {
  p.append(GAPS,
    '| G-005 | 02 | policy | Who may delete a shared note? | Owner only (DEC007, provisional) | open |',
    '| G-006 | 03 | policy | How long does a deleted note stay recoverable? | 30 days | open |',
    '| G-007 | 03 | policy | May a published note be unpublished? | No | open |',
    '| G-008 | 03 | policy | What does the list show when there is no note? | | open |',
    '| G-009 | 03 | policy | Is an empty title allowed? | No: 422 | open |');
  p.append(LOG,
    '| DEC007 | Deleting a shared note | owner, editors, anyone | owner only | provisional until the demo | SPEC §5.2 |',
    '| DEC008 | Recovery window of a deleted note [PENDING-LEGAL] | 7, 30, 90 days | 30 days | until legal confirms the retention rule | SPEC §6 |',
    '| DEC009 | Maximum length of a note body [PENDING-SME] [PENDING-LEGAL] | 10 000, 100 000 | 100 000 characters | editors asked for long notes \\| legal has not seen it | SPEC §13 |');
  const w = p.sdd('agenda', '--write');
  assert.equal(w.code, 0, w.out);
  return p;
}

/**
 * The form with answers written into it, as a person would with an editor. `plan`: `by` (the name per part of the
 * file: OWNER or a role), and per question (`G-005`, or `DEC009@LEGAL` for a role's part) either
 * [box, words after other:, why] or a function of the block's text.
 */
function fill(text, plan) {
  return text.split(/\n(?=## )/).map(part => {
    const title = (part.match(/^## (.*)/) || [])[1];
    const role = !title ? null : /product owner/.test(title) ? 'OWNER' : (title.match(/pending ([A-Z][A-Z0-9-]*)/) || [])[1];
    if (!role) return part;
    if (plan.by && plan.by[role]) part = part.replace(/\nAnswered by:/, `\nAnswered by: ${plan.by[role]}`);
    return part.split(/\n(?=### )/).map(block => {
      const id = (block.match(/^### (\S+)/) || [])[1];
      const what = id && (plan[`${id}@${role}`] || (role === 'OWNER' ? plan[id] : null));
      if (!what) return block;
      if (typeof what === 'function') return what(block);
      const [box, words, why] = what;
      assert.ok(block.includes(`- [ ] ${box}`), `no box "${box}" in ${id}`);
      let out = block.replace(`- [ ] ${box}`, `- [x] ${box}`);
      if (words) out = out.replace('- [x] other:', `- [x] other: ${words}`);
      if (why) out = out.replace(/\nWhy:/, `\nWhy: ${why}`);
      return out;
    }).join('\n');
  }).join('\n');
}
const answer = (p, plan, file = AGENDA) => p.write(file, fill(p.read(AGENDA), plan));
const MARIA = 'Maria Soto';
const DANA = 'Dana Ruiz (counsel)';

/** The lines of the Stage 04 exit gate, as `status` prints them for a project that finished Stage 03. */
const gatesOf = p => { const out = p.sdd('status').out; return out.slice(out.indexOf('Exit gates for 04')).split('\n').filter(l => /^ {2}[✓✗] /.test(l)); };

/** What a gap's row looks like once its answer is in the spec. */
const closeGap = (p, id, status, cell) => p.write(GAPS, p.read(GAPS).split('\n').map(l => (l.startsWith(`| ${id} |`) ? l.replace(/\|[^|]*\|\s*open\s*\|\s*$/, `| ${cell} | ${status} |`) : l)).join('\n'));

// ---------- the form ----------

test('the agenda is a form: every question with what the product does meanwhile, and a box per answer', () => {
  const p = asking();
  const form = p.read(AGENDA);
  assert.equal(p.sdd('agenda').out, form, 'what --write puts in the file is what the command prints');
  assert.match(form, /^# Agenda — questions for people outside the pipeline\n\nWritten by `sdd\.cjs agenda` on \d{4}-\d\d-\d\d from specs\/GAPS\.md \(open policy rows\) and specs\/DECISION_LOG\.md \(`\[PENDING-<ROLE>\]` tags\): 8 question\(s\)\./);
  assert.match(form, /By default each question is asked on its own, with the product on screen\. To answer here instead, in one sitting:/);
  assert.match(form, /An answer is taken as written and never completed for you/);
  assert.match(form, /`node specs\/\.sdd\/scripts\/sdd\.cjs agenda --answers \[<file>\]` checks an answered copy/);

  // A policy gap: the question, what the prototype does until it is decided, and three boxes.
  assert.match(form, /## Open policy questions for the product owner \(5\)\n\nAnswered by:\n\n### G-005 \(ref [0-9a-f]{8}\)\n\n\*\*Question:\*\* Who may delete a shared note\?\n\n\*\*Until decided, the prototype does:\*\* Owner only \(DEC007, provisional\)\n\n- \[ \] agree \(it stays as shown\)\n- \[ \] other:\n- \[ \] later \(leave it out of this slice\)\n\nWhy:\n/);
  // Nothing provisional is shown: there is nothing to agree with.
  assert.match(form, /### G-008 \(ref [0-9a-f]{8}\)\n\n\*\*Question:\*\* What does the list show when there is no note\?\n\n- \[ \] other:\n- \[ \] later \(leave it out of this slice\)\n/);

  // A working assumption: the row as its cells, a bar inside a cell read as text, and two boxes.
  assert.match(form, /## Working assumptions pending LEGAL \(2\)\n\nAnswered by:\n\n### DEC008 \(ref [0-9a-f]{8}\)\n\n\*\*Working assumption:\*\* Recovery window of a deleted note\n\n\*\*Choice so far:\*\* 30 days\n\n\*\*Options considered:\*\* 7, 30, 90 days\n\n\*\*Why so far:\*\* until legal confirms the retention rule\n\n- \[ \] agree \(the assumption stands\)\n- \[ \] other:\n\nWhy:\n/);
  assert.match(form, /\*\*Why so far:\*\* editors asked for long notes \| legal has not seen it\n/);
  // Asked of two roles: once in each part, and each copy is tied to its role.
  const twice = [...form.matchAll(/### DEC009 \(ref ([0-9a-f]{8})\)/g)].map(m => m[1]);
  assert.equal(twice.length, 2);
  assert.notEqual(twice[0], twice[1]);
  assert.match(form, /## Working assumptions pending SME \(1\)\n\nAnswered by:\n\n### DEC009 /);
  // The tags are the pipeline's own marks: the person reads the assumption without them.
  assert.doesNotMatch(form.slice(form.indexOf('## ')), /\[PENDING-/);
  // The last line says what the tool wrote: a copy that still matches it was written in by nobody.
  assert.match(form, new RegExp(`## ${AG.END}\\n\\nNothing below this line is read\\.\\n<!-- as written: [0-9a-f]{12} [0-9a-f]{12} -->\\n$`));
  assert.deepEqual(AG.asWritten(form), { sealed: true, whole: true, top: true });
  assert.deepEqual(AG.asWritten('\uFEFF' + form.replace(/\n/g, '\r\n') + '\r\n'), { sealed: true, whole: true, top: true }, 'saved again by an editor: its line endings are no change');
  assert.deepEqual(AG.asWritten(form.replace('- [ ] agree', '- [x] agree')), { sealed: true, whole: false, top: true });
  assert.deepEqual(AG.asWritten(form.replace('\n\nBy default', '\n\nCall me about G-007.\n\nBy default')), { sealed: true, whole: false, top: false });
  assert.deepEqual(AG.asWritten(form.replace(/<!--.*-->\n$/, '')), { sealed: false, whole: false, top: false });
  assert.doesNotMatch(form, /[ \t]\n/, 'no line ends in a blank');

  // Read back untouched, it holds no answer: every question, each with the ref it was written with.
  const blocks = AG.parse(form).blocks;
  assert.deepEqual(blocks.map(b => b.id), ['G-005', 'G-006', 'G-007', 'G-008', 'G-009', 'DEC008', 'DEC009', 'DEC009']);
  assert.ok(blocks.every(b => /^[0-9a-f]{8}$/.test(b.ref) && !b.answerer && !AG.judge(b, null).answered));
  const none = p.sdd('agenda', '--answers');
  assert.equal(none.code, 0, none.out);
  assert.match(none.out, /8 question\(s\) in the file, 0 answered\n {2}· no answer: G-005, G-006, G-007, G-008, G-009, DEC008 \(LEGAL\), DEC009 \(LEGAL\), DEC009 \(SME\) — still open, to be asked again \(in the conversation: one per message\)\n→ 0 to record, 0 to take back, 0 recorded, 8 without an answer\n$/);

  // Nothing to ask: no instructions, and no part to write a name in.
  const quiet = project();
  const empty = quiet.sdd('agenda').out;
  assert.match(empty, /: 0 question\(s\)\./);
  assert.match(empty, /## Open policy questions for the product owner \(0\)\n\nnone\n\n## Working assumptions pending a role \(0\)\n\nnone: no decision carries a `\[PENDING-<ROLE>\]` tag that a later row has not superseded\n<!-- as written: [0-9a-f]{12} [0-9a-f]{12} -->\n$/);
  const nothing = AG.parse(empty);
  assert.deepEqual([nothing.blocks, nothing.loose, AG.typedOnTop(nothing.top, SAYS)], [[], [], []]);
  assert.doesNotMatch(empty, /Answered by|one sitting/);
});

test('a very long line costs its length: no pattern of the reader is tried again from every blank of a run', () => {
  // With a lazy `.*?` before an optional tail, the first of these lines alone took over a minute.
  const long = ['# x' + ' '.repeat(300000) + 'y', 'x' + ' '.repeat(300000) + 'y', '### ' + '#'.repeat(300000) + 'x', '**' + ' '.repeat(300000) + 'x', '- '.repeat(150000) + 'x', '- [x] other:' + ' '.repeat(300000) + '-5',
    // An opening quote that is never closed, a ref that never comes, signs after a box.
    '- [x] other: ' + '\u201Ca '.repeat(150000), '### G-005 (ref' + ' '.repeat(300000) + 'x', 'G-006 (ref ' + ' '.repeat(300000) + ': x', '- [ ] agree (it stays as shown)' + ' !'.repeat(150000)];
  // The time this process spent, not the time that went by: a busy machine is no cost of the reader.
  const started = process.cpuUsage();
  const spent = () => { const used = process.cpuUsage(started); return Math.round((used.user + used.system) / 1000); };
  for (const line of long) {
    const read = AG.parse(`${AG.sectionTitle(AG.OWNER, 1)}\n\nAnswered by: ${MARIA}\n\n${AG.blockLines(GAP).join('\n')}\n${line}\n`);
    assert.equal(read.blocks.length, 1);
    AG.judge(read.blocks[0], GAP, { hedges: HEDGES });
    assert.equal(AG.asWritten(line).sealed, false);
  }
  // A long run of blanks before a line under `other:`, above the boxes or after a box without its colon, and many
  // names in one question: each took four times as long for twice the length.
  const blanks = ' '.repeat(300000);
  const names = Array.from({ length: 20000 }, (_, i) => `Answered by: Person${i} Name`).join('\n');
  for (const edit of [other(`a\n${blanks}z`), t => t.replace('\n- [ ] agree', `\n${blanks}z\n\n- [ ] agree`), t => t.replace('- [ ] other:', `- [x] other${blanks}z`), t => t.replace('\nWhy:', `\nWhy:\n${names}`)]) read(GAP, edit);
  // A block that is not as its ref says, with many lines above its boxes: the typed line is looked for by leaving
  // out one run of lines after another, and only where there are few enough to try.
  const many = Array.from({ length: 5000 }, (_, i) => `line ${i} of a text nobody wrote for this question`).join('\n');
  for (const item of [GAP, null]) refused(AG.judge(AG.parse(sheet(GAP, t => t.replace('\n- [ ] agree', `\n${many}\n\n- [ ] agree`))).blocks[0], item), /^the text above its boxes /);
  assert.ok(spent() < 10000, `took ${spent()} ms of this process`);
});

// ---------- reading an answered copy ----------

test('an answered copy is read back: each complete answer with what it becomes, and the tool writes nothing', () => {
  const p = asking();
  answer(p, {
    by: { OWNER: MARIA, LEGAL: DANA },
    'G-005': ['agree'],
    'G-006': ['other', '14 days, then it is gone for good', 'support asked for two weeks'],
    'G-009': ['later'],
    'DEC008@LEGAL': ['agree'],
    'DEC009@LEGAL': ['other', '50 000 characters'],
  });
  const before = [AGENDA, GAPS, LOG, 'specs/SPEC.md'].map(f => p.read(f));
  const r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 0, r.out);
  assert.deepEqual([AGENDA, GAPS, LOG, 'specs/SPEC.md'].map(f => p.read(f)), before, 'the command reads: a row and a spec edit are the agent\'s');
  assert.ok(!p.has('specs/logs/agenda-answered-' + new Date().toISOString().slice(0, 10) + '.md'));
  const lines = r.out.split('\n');
  assert.match(lines[0], /^Answers in specs\/logs\/agenda\.md, last saved \d{4}-\d\d-\d\d: 8 question\(s\) in the file, 5 answered$/);
  assert.deepEqual(lines.slice(1, 11), [
    '  ✓ G-005   agree: Owner only (DEC007, provisional), by Maria Soto',
    '      → a decision row with what is shown as its choice, the SPEC sentence that pins it, then specs/GAPS.md G-005 → confirmed, citing the row',
    '  ✓ G-006   other: "14 days, then it is gone for good", by Maria Soto — why: "support asked for two weeks"',
    '      → a decision row with these words as its choice, the SPEC sentence that pins it, then specs/GAPS.md G-006 → resolved, citing the row',
    '  ✓ G-009   later, by Maria Soto',
    '      → a decision row that moves it out of the slice, SPEC §1, then specs/GAPS.md G-009 → deferred, citing the row',
    '  ✓ DEC008 (LEGAL)  agree: 30 days, by Dana Ruiz (counsel)',
    '      → a new row that says `supersedes DEC008`, with the same choice, without [PENDING-LEGAL]',
    '  ✓ DEC009 (LEGAL)  other: "50 000 characters", by Dana Ruiz (counsel)',
    '      → a new row that says `supersedes DEC009`, with these words as its choice, without [PENDING-LEGAL] and still with [PENDING-SME] (not answered yet); then the spec edit it asks for',
  ]);
  assert.equal(lines[11], '  · no answer: G-007, G-008, DEC009 (SME) — still open, to be asked again (in the conversation: one per message)');
  assert.match(r.out, /\nTo record an answer \(next free id: DEC010\): the Choice of its row is what was decided and nothing else \(the words after `other:` as they were written\), its Rationale names who answered, as they wrote their name, and says it was answered in writing, and the spec is edited in the same step\. Their words are the decision: nothing is added to them, softened, or chosen for them\. Then this command again: each of these lines reads `recorded`\.\n→ 5 to record, 0 to take back, 0 recorded, 3 without an answer\n$/);
});

// One question of the form, and what a person can do to it.
const GAP = AG.gapItem({ id: 'G-005', gap: 'Who may delete a shared note?', 'draft assumption': 'Owner only (DEC007, provisional)' });
const BARE = AG.gapItem({ id: 'G-008', gap: 'What does the list show when there is no note?', 'draft assumption': '' });
const ASSUMED = AG.decisionItem({ id: 'DEC008', decision: 'Recovery window of a deleted note [PENDING-LEGAL]', options: '7, 30, 90 days', choice: '30 days', rationale: 'until legal confirms' }, 'LEGAL');
const HEDGES = [[/\b(approximately|around|about|roughly|circa)\s+\d/i, 'approximate number'], [/\b(periodically|occasionally|sometimes|from time to time|regularly)\b/i, 'interval not defined'], [/\b(TBD|TODO|FIXME)\b/, 'placeholder']];
const sheet = (item, edit = x => x, by = MARIA) => `${AG.sectionTitle(item.role, 1)}\n\nAnswered by:${by ? ` ${by}` : ''}\n\n${edit(AG.blockLines(item).join('\n'))}\n## ${AG.END}\n`;
const read = (item, edit, by) => AG.judge(AG.parse(sheet(item, edit, by)).blocks[0], item, { hedges: HEDGES });
const tick = box => t => t.replace(`- [ ] ${box}`, `- [x] ${box}`);
const other = words => t => t.replace('- [ ] other:', `- [x] other: ${words}`);
const both = (...edits) => t => edits.reduce((x, e) => e(x), t);
const whole = (j, choice, text = '') => { assert.deepEqual(j.problems, []); assert.equal(j.complete, true); assert.equal(j.choice, choice); assert.equal(j.text, text); };
const refused = (j, why) => { assert.equal(j.answered, true); assert.equal(j.complete, false, JSON.stringify(j)); assert.ok(j.problems.some(x => why.test(x)), `${JSON.stringify(j.problems)} has no ${why}`); };

test('a complete answer is one box, the rule in words where it is another one, and a name', () => {
  whole(read(GAP, tick('agree')), 'agree');
  whole(read(GAP, tick('later')), 'later');
  whole(read(GAP, other('Owner and editors; viewers never')), 'other', 'Owner and editors; viewers never');
  whole(read(ASSUMED, tick('agree'), DANA), 'agree');
  whole(read(ASSUMED, other('14 days'), DANA), 'other', '14 days');
  whole(read(BARE, other('The words "No notes yet" and a button to create one')), 'other', 'The words "No notes yet" and a button to create one');
  assert.equal(read(GAP, tick('agree')).by, MARIA);

  // However the box was ticked, and however the editor left the file.
  for (const mark of ['[X]', '[ x ]', '[✓]', '[✔]', '[*]', '[yes]']) whole(read(GAP, t => t.replace('- [ ] agree', `- ${mark} agree`)), 'agree');
  // A letter that looks like an x (Cyrillic, full-width), a check mark of another kind.
  for (const mark of ['[\u0445]', '[\uFF58]', '[\u2705]', '[\u221A]']) whole(read(GAP, t => t.replace('- [ ] agree', `- ${mark} agree`)), 'agree');
  whole(read(GAP, t => t.replace('- [ ] agree', '* [x] agree')), 'agree');
  whole(read(GAP, t => t.replace('- [ ] agree', '[x] agree')), 'agree');
  whole(read(GAP, t => t.replace('- [ ] agree (it stays as shown)', '- [x] agree')), 'agree');
  whole(read(GAP, t => t.replace('- [ ] agree (it stays as shown)', '- [x] agree.')), 'agree');
  whole(AG.judge(AG.parse('\uFEFF' + sheet(GAP, tick('agree')).replace(/\n/g, '\r\n')).blocks[0], GAP), 'agree');
  // A rule over several lines, with a reason under it.
  const long = read(GAP, t => t.replace('- [ ] other:', '- [x] other: Owner and editors.\n  Viewers never,\n\n  whatever their plan.').replace('\nWhy:', '\nWhy: curators asked\nfor it'));
  whole(long, 'other', 'Owner and editors. Viewers never, whatever their plan.');
  assert.equal(long.why, 'curators asked for it');
  // The question as a mail program or a preview hands it back: wrapped, its emphasis gone, its quotes curled.
  whole(read(GAP, t => tick('agree')(t.replace('**Question:** Who may delete a shared note?', 'Question: Who may delete\na shared note?').replace('**Until decided, the prototype does:**', 'Until decided, the prototype does:'))), 'agree');
  // A sign is the rule's; a dash set apart after `other` is the form's.
  whole(read(GAP, other('-5 degrees or colder')), 'other', '-5 degrees or colder');
  whole(read(GAP, t => t.replace('- [ ] other:', '- [x] other -5 degrees or colder')), 'other', '-5 degrees or colder');
  whole(read(GAP, t => t.replace('- [ ] other:', '- [x] other - Owner and editors')), 'other', 'Owner and editors');
  // A rule may start with a word a pointer starts with, and may quote a question the product asks.
  for (const rule of ['See only their own notes; the owner sees all', 'Same as the owner: editors may delete', 'Ask "Delete this note for everyone?" first, then delete']) {
    whole(read(GAP, other(rule)), 'other', rule);
    assert.deepEqual(read(GAP, other(rule)).notes, []);
  }
  // A line somebody typed that starts with `#` is text of the rule, not a heading that ends the answer.
  whole(read(GAP, t => t.replace('- [ ] other:', '- [x] other: Owner and editors\n# of deletions per day: 5\n## and never on Sundays')), 'other', 'Owner and editors # of deletions per day: 5 ## and never on Sundays');
  // A copy that went through a program with boxes and headings of its own: ballot boxes, headings without `#` marks.
  const rich = sheet(GAP, t => t.replace('- [ ] agree', '\u2611 agree').replace('- [ ] other:', '\u2610 other:').replace('- [ ] later', '\u2610 later')).replace(/^#+ /gm, '');
  assert.doesNotMatch(rich, /#|\[/);
  whole(AG.judge(AG.parse(rich).blocks[0], GAP), 'agree');
  assert.equal(AG.parse(rich).blocks[0].answerer, MARIA);
  // A reply by mail that quotes the form.
  const reply = sheet(GAP, tick('later')).split('\n').map(l => `> ${l}`).join('\n');
  whole(AG.judge(AG.parse(reply).blocks[0], GAP), 'later');
  assert.equal(AG.parse(reply).blocks[0].answerer, MARIA);
  // An id typed alone on a line of an answer opens no question; with its ref beside it, as the form writes it, it does.
  assert.equal(AG.parse(sheet(GAP, other('as for\nG-006\nbut for editors too'))).blocks.length, 1);

  // The name: of the part of the file, after its label or on the line under it.
  assert.equal(AG.parse(sheet(GAP, tick('agree'), '').replace('Answered by:\n', 'Answered by:\nMaria Soto\n')).blocks[0].answerer, MARIA);
  // A copy without its parts: the name before the first question, or the one written in the question.
  assert.equal(AG.parse(`Answered by: ${MARIA}\n\n${AG.blockLines(GAP).join('\n')}`).blocks[0].answerer, MARIA);
  const alone = AG.judge(AG.parse(`${tick('agree')(AG.blockLines(GAP).join('\n'))}\nAnswered by: Ana Vidal\n`).blocks[0], GAP);
  whole(alone, 'agree');
  assert.equal(alone.by, 'Ana Vidal');
  // What is typed after the last heading of the form belongs to no question.
  assert.equal(read(GAP, t => t).answered, false);
  assert.equal(AG.judge(AG.parse(sheet(GAP) + '\nThanks, Maria\n').blocks[0], GAP).answered, false);
});

test('an answer that cannot be taken as written is not complete: each way a form is left open', () => {
  const open = (j, why) => { assert.equal(j.answered, true); assert.equal(j.complete, false); assert.ok(j.problems.some(x => why.test(x)), `${JSON.stringify(j.problems)} has no ${why}`); };
  open(read(GAP, both(tick('agree'), tick('later'))), /^2 boxes are ticked \(agree, later\): one answer$/);
  open(read(GAP, both(tick('agree'), t => t.replace('- [ ] other:', '- [ ] other: unless the note is archived'))), /^`agree` is ticked and a rule is written after `other:`: one answer$/);
  open(read(GAP, tick('other')), /^`other` is ticked and nothing is written after it$/);
  // "Yes, but": a condition on a box is not that box.
  open(read(GAP, t => t.replace('- [ ] agree (it stays as shown)', '- [x] agree (it stays as shown) but admins may too')), /^something was added to `agree` \("but admins may too"\): a condition, or another rule, goes after `other:`$/);
  open(read(GAP, t => t.replace('- [ ] later (leave it out of this slice)', '- [x] later (until the mobile app ships)')), /^something was added to `later` \("\(until the mobile app ships\)"\)/);
  open(read(GAP, t => t.replace('- [ ] agree (it stays as shown)', '- [x] agree (it stays as shown)\n  only for paid plans')), /^something was added to `agree` \("only for paid plans"\)/);
  // Written where the form has no place for it.
  open(read(GAP, t => t.replace('\n- [ ] agree', '\nOwner and editors.\n\n- [ ] agree')), /^the text above its boxes was changed \("Owner and editors\."\): an answer is an x in a box, and another rule goes after `other:`$/);
  open(read(GAP, t => t.replace('Who may delete a shared note?', 'Who may delete or archive a shared note?')), /^the text above its boxes was changed/);
  open(read(GAP, t => t.replace('\nWhy:', '\nWhy: because')), /^no box is ticked, and something is written after `Why:` \("because"\)$/);
  // A mark that is no x says something the form has no box for.
  open(read(GAP, t => t.replace('- [ ] agree', '- [no] agree')), /^the mark in the `agree` box \("no"\) is not an x: an x in the one box that is meant$/);
  open(read(GAP, t => t.replace('- [ ] later', '- [?] later')), /^the mark in the `later` box \("\?"\) is not an x/);
  // A red cross may mean "not this one": its author says what it means.
  open(read(GAP, t => t.replace('- [ ] agree', '- [\u274C] agree')), /^the mark in the `agree` box \("\u274C"\) is not an x/);
  open(read(GAP, both(tick('agree'), t => t.replace('- [ ] later', '- [-] later'))), /^the mark in the `later` box \("-"\) is not an x/);
  // The form itself changed.
  open(read(GAP, t => t.replace(/\n- \[ \] other:\n- \[ \] later[^\n]*/, '')), /^no box is ticked, and lines of the form were removed: an x in the box that is meant$/);
  open(read(GAP, t => t.replace(/\n- \[ \] later[^\n]*/, '')), /^no box is ticked, and the `later` line was removed/);
  open(read(GAP, t => t.replace(/\n- \[ \][^\n]*/g, '')), /^its boxes are gone: an answer is an x in one of them, as the form was written$/);
  open(read(GAP, t => t.replace('- [ ] agree (it stays as shown)', '- [x] agree (it stays as shown)\n- [ ] agree (it stays as shown)')), /^the form was changed: two `agree` lines$/);
  // A box the question does not have.
  open(read(BARE, t => t.replace('- [ ] other:', '- [x] agree\n- [ ] other:')), /^nothing is shown to agree with: the rule goes after `other:`$/);
  open(read(ASSUMED, t => t.replace('- [ ] other:', '- [ ] other:\n- [x] later'), DANA), /^`later` does not answer a working assumption: it is agreed with or replaced, and with no box ticked it stays pending$/);
  // Words after `other:` that are no rule.
  open(read(GAP, other('Or should editors be able to?')), /^"Or should editors be able to\?" is a question, not a rule$/);
  open(read(GAP, other('14 days (or 30?)')), /^"14 days \(or 30\?\)" is a question, not a rule$/);
  for (const words of ['TBD', 'not sure', "don't know", 'up to you', 'It depends.', 'n/a', 'Either is fine', 'no preference']) open(read(GAP, other(words)), /is not a rule that can be built$/);
  for (const words of ['see above', 'as discussed', 'Same as G-006.', 'per my e-mail', 'ditto']) open(read(GAP, other(words)), /points elsewhere: the rule itself goes after `other:`, in words$/);
  open(read(BARE, other('ok')), /^"ok" is not a rule, and nothing is shown here to agree with$/);
  open(read(GAP, other('...')), /^"\.\.\." is not a rule$/);
  open(read(GAP, other('OK')), /^"OK" after `other:` says what the `agree` box says: an x in that box$/);
  open(read(GAP, other('not now')), /^"not now" after `other:` says what the `later` box says: an x in that box$/);
  open(read(ASSUMED, other('later'), DANA), /^"later" is not a rule$/);
  open(read(GAP, other('Owner and editors; the limit per day is TBD')), /^it leaves a part open \("TBD"\)$/);
  // Nobody to record it with.
  for (const name of ['', 'me', '<name>', 'your name', 'TBD']) open(read(GAP, tick('agree'), name), /^no name after `Answered by:` \(a decision is recorded with who made it\)$/);
  // One answer, one name, where the form asks for it: a name inside a question may be meant for the part below it.
  const signed = t => `${tick('agree')(t)}\nAnswered by: Ana Vidal\n`;
  open(read(GAP, signed), /^two names for this answer: "Ana Vidal" in the question, "Maria Soto" for its part of the file — one name, after the `Answered by:` of the part$/);
  open(read(GAP, signed, ''), /^a name stands inside this question \("Ana Vidal"\) and none where the form asks for it: the name of whoever answers goes after the `Answered by:` of their part of the file$/);
  open(read(GAP, t => `${signed(t)}Answered by: Dana Ruiz\n`), /^two names in this question \("Ana Vidal" and "Dana Ruiz"\): one answer, one name$/);
  whole(read(GAP, t => `${tick('agree')(t)}\nAnswered by: maria soto\n`), 'agree');

  // Nothing ticked, nothing written, nothing changed: no answer, and nothing is said about it.
  for (const item of [GAP, BARE, ASSUMED]) assert.deepEqual(read(item, x => x, ''), { answered: false, complete: false, changed: false, choice: null, text: '', why: '', by: '', problems: [], notes: [] });
});

test('a line that may be a box somebody mistyped is never read as the rule: the answer goes back', () => {
  const LATER = '- [ ] later (leave it out of this slice)';
  const AGREE = '- [ ] agree (it stays as shown)';
  const inOther = /^a line of the form stands in the text after `other:` \(/;
  // The x beside the brackets, a bracket left open, no brackets at all: read as words after `other:`, each would be recorded as the rule.
  for (const typed of ['- [ ] x later (leave it out of this slice)', '- [x later (leave it out of this slice)', '- x later (leave it out of this slice)', '- x later', '- [] x later']) {
    const j = read(GAP, t => t.replace(LATER, typed));
    refused(j, inOther);
    assert.equal(j.choice, null, typed);
    assert.ok(!j.problems.some(x => /something is written after/.test(x)), typed);
  }
  // Two boxes on one line.
  refused(read(GAP, t => t.replace(`- [ ] other:\n${LATER}`, '- [ ] other: - [x] later (leave it out of this slice)')), inOther);
  // A box of the form that is gone, and a line under the boxes that the form did not write.
  refused(read(GAP, t => t.replace(LATER, '- later [x]')), /^`later` is no longer a box of this question, and 1 line\(s\) stand under the boxes that the form did not write: there is no telling what replaced what$/);
  // The sign a program draws for a ticked box, or emphasis around the word: that is the box.
  for (const typed of ['- [x] _later_ (leave it out of this slice)', '- \u2705 later (leave it out of this slice)', '\u2611\uFE0F later (leave it out of this slice)', '\u2713 later']) whole(read(GAP, t => t.replace(LATER, typed)), 'later');
  // Brackets a program escaped are brackets.
  const escaped = t => t.replace(/\[/g, '\\[').replace(/\]/g, '\\]');
  whole(read(GAP, both(tick('agree'), escaped)), 'agree');
  assert.equal(read(GAP, escaped).answered, false);
  // A copy whose boxes lost their brackets holds no answer while nobody wrote in it; it has no place for an x.
  const bared = t => t.replace(/^- \[ \] /gm, '');
  assert.equal(read(GAP, bared).answered, false);
  assert.equal(read(ASSUMED, bared, DANA).answered, false);
  refused(read(GAP, t => bared(t).replace('agree (it stays as shown)', 'x agree (it stays as shown)')), /^the text above its boxes was changed \("x agree \(it stays as shown\)"\)/);

  // Something beside a box that is no word: a question mark, a tick, an arrow, an x outside the brackets.
  refused(read(GAP, t => t.replace(AGREE, '- [x] agree (it stays as shown)?')), /^something stands beside the `agree` box \("\?"\): an x goes between the brackets, and anything else after `other:`$/);
  for (const sign of ['\u2713', '<--', '\uD83D\uDC4E', 'x', '???']) refused(read(GAP, t => t.replace(AGREE, `${AGREE} ${sign}`)), /^something stands beside the `agree` box \(/);
  // Words under the boxes with no x anywhere may be a thought: no decision is read into them.
  refused(read(GAP, t => t.replace('- [ ] other:', '- [ ] other: Owner and editors')), /^no box is ticked, and something is written after `other:` \("Owner and editors"\): an x in that box if it is the answer$/);
  refused(read(ASSUMED, t => t.replace('- [ ] other:\n', '- [ ] other:\n\nI need to see the retention policy before I can say.\n'), DANA), /^no box is ticked, and something is written after `other:` \("I need to see the retention policy before I can say\."\)/);
  // An x after `other:` is a mark put in the wrong place, and no rule.
  refused(read(GAP, t => t.replace('- [ ] other:', '- [ ] other: x')), /^no box is ticked, and something is written after `other:` \("x"\)/);
  refused(read(GAP, other('x')), /^"x" after `other:` is a mark and no rule: the x goes between the brackets, the rule after `other:` in words$/);
  // A placeholder where the prototype's answer would be is nothing to agree with: the form offers no such box.
  const DRAFT = AG.gapItem({ id: 'G-010', gap: 'How many notes may a folder hold?', 'draft assumption': 'TBD' });
  assert.deepEqual(AG.offered(DRAFT), ['other', 'later']);
  refused(read(DRAFT, t => t.replace('- [ ] other:', '- [x] agree (it stays as shown)\n- [ ] other:')), /^nothing is shown to agree with: the rule goes after `other:`$/);

  // What the person typed stays theirs: a `>` that touches its text in a reply by mail, a line of stars in a rule.
  const reply = sheet(ASSUMED, other(''), DANA).split('\n').map(l => `> ${l}`).join('\n').replace('> - [x] other: ', '> - [x] other:\n>= 30 days: gone for good; under that, recoverable');
  whole(AG.judge(AG.parse(reply).blocks[0], ASSUMED), 'other', '>= 30 days: gone for good; under that, recoverable');
  whole(read(ASSUMED, other('A card number is shown as\n  **** **** ****\n  followed by its last four digits'), DANA), 'other', 'A card number is shown as **** **** **** followed by its last four digits');
  whole(read(GAP, other('per note, at most 3 editors')), 'other', 'per note, at most 3 editors');
  whole(read(GAP, other('per note')), 'other', 'per note');
});

test('what is typed outside the boxes is said where it stands: above the form, in a part, above a question that changed', () => {
  const form = AG.render({ date: '2026-12-14', items: [GAP, ASSUMED], ...SAYS });
  // A reply written above the quoted form: its lines are told from the head of the form.
  const replied = AG.parse(`I agree on G-005. For DEC008 make it 14 days.\nMaria\n\n${form.split('\n').map(l => `> ${l}`).join('\n')}`);
  assert.equal(replied.blocks.length, 2);
  assert.ok(replied.blocks.every(b => !AG.judge(b, b.id === 'G-005' ? GAP : ASSUMED).answered));
  assert.deepEqual(AG.typedOnTop(replied.top, SAYS), [{ line: 1, text: 'I agree on G-005. For DEC008 make it 14 days.' }, { line: 2, text: 'Maria' }]);
  // The head of the form alone is nothing typed: as written, wrapped by a mail program, without its marks.
  assert.deepEqual(AG.typedOnTop(AG.parse(form).top, SAYS), []);
  const wrapped = form.split('\n').flatMap(l => (l.length > 72 && !l.startsWith('#') ? l.match(/\S.{0,70}(?=\s|$)/g) : [l])).join('\n');
  assert.ok(wrapped.split('\n').length > form.split('\n').length + 5);
  assert.deepEqual(AG.typedOnTop(AG.parse(wrapped).top, SAYS), []);
  assert.deepEqual(AG.typedOnTop(AG.parse(form.replace(/^#+ /gm, '').replace(/[*`]/g, '')).top, SAYS), []);
  // A heading of one's own above the first part, and a remark under it: the seal says the top changed, and both are shown.
  const own = form.replace('## Open policy questions', '## General remark\n\nAll my answers assume the app ships in Q2.\n\n## Open policy questions');
  assert.deepEqual(AG.asWritten(own), { sealed: true, whole: false, top: false });
  assert.deepEqual(AG.typedOnTop(AG.parse(own).top, SAYS).map(t => t.text), ['## General remark', 'All my answers assume the app ships in Q2.']);
  // A name above the form is the name of nobody's part.
  const signed = AG.parse(form.replace('\n\nWritten by', '\nAnswered by: Maria Soto\n\nWritten by').replace('- [ ] agree (the', '- [x] agree (the'));
  assert.deepEqual(AG.typedOnTop(signed.top, SAYS), [{ line: 2, text: 'Answered by: Maria Soto' }]);
  refused(AG.judge(signed.blocks[1], ASSUMED), /^no name after `Answered by:`/);

  // In a part of the file: a remark that starts like the form's "none", a remark under an empty name label.
  const part = edit => AG.parse(sheet(GAP, tick('agree'), '').replace('Answered by:\n', edit));
  assert.deepEqual(part('Answered by: Maria Soto\n\nNone of these can be decided before the board meets on the 20th.\n').loose.map(l => l.text), ['None of these can be decided before the board meets on the 20th.']);
  for (const remark of ['Please call me first.', 'Please call me first', 'call me first', 'maria soto']) {
    const read = part(`Answered by:\n${remark}\n`);
    assert.deepEqual(read.loose.map(l => l.text), [remark]);
    refused(AG.judge(read.blocks[0], GAP), /^no name after `Answered by:`/);
  }
  for (const name of ['Maria Soto', 'Dana Ruiz (counsel)', 'Ana de la Cruz, product owner']) {
    const read = part(`Answered by:\n\n${name}\n`);
    assert.deepEqual([read.loose, read.blocks[0].answerer], [[], name]);
  }
  // A remark hidden in a comment is typed all the same; the last line of the form is the tool's, wherever a copy left it.
  assert.deepEqual(part('Answered by: Maria Soto\n\n<!-- call me first -->\n').loose.map(l => l.text), ['<!-- call me first -->']);
  const cutOff = AG.parse(form.replace(`## ${AG.END}\n\nNothing below this line is read.\n`, ''));
  assert.deepEqual([cutOff.blocks.length, cutOff.loose, cutOff.blocks.some(b => AG.judge(b, b.id === 'G-005' ? GAP : ASSUMED).answered)], [2, [], false]);
  // The head pasted twice is the form's twice.
  assert.deepEqual(AG.typedOnTop(AG.parse(form.replace('\nAn answer is taken as written', '\nBy default each question is asked on its own, with the product on screen. To answer here instead, in one sitting:\n\nAn answer is taken as written')).top, SAYS), []);
  // An empty label, then the label again with the name: the line after it is no name.
  const relabelled = part('Answered by:\nAnswered by: Maria Soto\nThanks Maria\n');
  assert.deepEqual([relabelled.blocks[0].answerer, relabelled.loose.map(l => l.text)], [MARIA, ['Thanks Maria']]);
  // A second name in a part is said, and not chosen between.
  assert.deepEqual(part('Answered by: Maria Soto\nAnswered by: Dana Ruiz\n').loose.map(l => l.text), ['Answered by: Dana Ruiz']);
  // A name typed above the heading of the next part stands inside the last question of the part before it.
  const two = form.replace('Answered by:\n', 'Answered by: Maria Soto\n').replace('- [ ] agree (it stays', '- [x] agree (it stays').replace('## Working assumptions pending LEGAL', 'Answered by: Dana Ruiz\n\n## Working assumptions pending LEGAL').replace('- [ ] agree (the', '- [x] agree (the');
  const [mine, theirs] = AG.parse(two).blocks;
  refused(AG.judge(mine, GAP), /^two names for this answer: "Dana Ruiz" in the question, "Maria Soto" for its part of the file/);
  refused(AG.judge(theirs, ASSUMED), /^no name after `Answered by:`/);
  // …and is something written in that question, even where nobody answered it.
  refused(AG.judge(AG.parse(two.replace('- [x] agree (it stays', '- [ ] agree (it stays')).blocks[0], GAP), /^no box is ticked$/);

  // Above the boxes of a question whose wording cannot be compared, a line is read by its shape.
  const typed = t => t.replace('\n- [ ] agree', '\nEditors too, please.\n\n- [ ] agree');
  const NOW = AG.gapItem({ id: 'G-005', gap: 'Who may delete a shared note?', 'draft assumption': 'Owner and admins' });
  const block = AG.parse(sheet(GAP, typed)).blocks[0];
  let j = AG.judge(block, NOW);
  assert.deepEqual([j.answered, j.changed, j.complete], [true, true, false]);
  assert.deepEqual(j.problems.slice(1), ['a line above its boxes is not the form\'s ("Editors too, please.")']);
  refused(AG.judge(block, null), /^the text above its boxes was changed \("Editors too, please\."\)/);
  j = AG.judge(AG.parse(sheet(GAP, typed).replace(/ \(ref [0-9a-f]{8}\)/, '')).blocks[0], GAP);
  assert.deepEqual([j.answered, j.changed, j.problems.length], [true, true, 2]);
  // With nothing typed there, a question that changed and holds no mark is no answer.
  assert.equal(AG.judge(AG.parse(sheet(GAP)).blocks[0], NOW).answered, false);
  assert.equal(AG.judge(AG.parse(sheet(GAP)).blocks[0], null).answered, false);

  // Words added to the heading of a question are theirs, and the question is still that one.
  const titled = AG.parse(sheet(GAP, t => t.replace(/^(### G-005 \(ref [0-9a-f]{8}\))/, '$1 urgent, see my note')));
  assert.deepEqual(titled.blocks.map(b => b.id), ['G-005']);
  refused(AG.judge(titled.blocks[0], GAP), /^the text above its boxes was changed \("urgent, see my note"\)/);
  // A name in a block that lost everything else is still something written.
  assert.equal(AG.judge(AG.parse('### G-404 (ref 00000000)\n\nAnswered by: Ana Vidal\n').blocks[0], null).answered, true);
  // An id the registers do not shape so opens a question of its own all the same: the form wrote it, with its ref.
  const ODD = AG.gapItem({ id: 'G5', gap: 'An id without a dash?', 'draft assumption': 'Yes' });
  const three = AG.parse(AG.render({ date: '2026-12-14', items: [GAP, ODD, ASSUMED], ...SAYS }));
  assert.deepEqual(three.blocks.map(b => b.id), ['G-005', 'G5', 'DEC008']);
  assert.ok(three.blocks.every(b => !AG.judge(b, null).answered));
});

test('a question is held to its own ref: what stands above its boxes is the form\'s or was typed, whatever the registers hold by then', () => {
  const NOW = AG.gapItem({ id: 'G-005', gap: 'Who may delete a shared note?', 'draft assumption': 'Owner and admins' });
  const judged = (text, item) => AG.judge(AG.parse(text).blocks[0], item);
  // A paragraph that starts as the form starts one, typed above the boxes: said where the wording is the current
  // one, where the question changed meanwhile, and where it is closed. The form writes each label once, for its
  // kind of question, in its own letter case.
  for (const line of ['Question: does this include archived notes?', 'QUESTION: can this wait until March?', 'Why so far: I do not know, ask Dana', '**Choice so far:** I would rather have 14 days']) {
    const typed = sheet(GAP, t => t.replace('\n- [ ] agree', `\n${line}\n\n- [ ] agree`));
    refused(judged(typed, GAP), /^the text above its boxes was changed \(/);
    const stale = judged(typed, NOW);
    assert.deepEqual([stale.answered, stale.changed, stale.problems[1]], [true, true, `a line above its boxes is not the form's ("${line}")`], line);
    refused(judged(typed, null), /^the text above its boxes was changed \(/);
  }
  // A line glued under a paragraph of the form, with no empty line between: the block's own ref tells it from a
  // line a program wrapped, also where the question changed or is closed. So is a value changed in place.
  const glued = sheet(GAP, t => t.replace('(DEC007, provisional)\n', '(DEC007, provisional)\nEditors too, please.\n'));
  refused(judged(glued, GAP), /^the text above its boxes was changed \("Editors too, please\."\)/);
  assert.equal(judged(glued, NOW).problems[1], 'a line above its boxes is not the form\'s ("Editors too, please.")');
  refused(judged(glued, null), /^the text above its boxes was changed \("Editors too, please\."\): an answer is an x in a box, and another rule goes after `other:`$/);
  // The line that was typed is the one shown, not a line of the form that stands beside it: a paragraph typed
  // before the question that starts as the question does, and a remark of two lines between two paragraphs.
  const before = sheet(GAP, t => t.replace('**Question:**', 'Question: does this include archived notes?\n\n**Question:**'));
  for (const item of [GAP, NOW, null]) assert.match(judged(before, item).problems.join('; '), /\("Question: does this include archived notes\?"\)/);
  const twoLines = sheet(GAP, t => t.replace('\n**Until decided', '\nI was told on Monday that editors\nmay delete too. Who is right?\n\n**Until decided'));
  for (const item of [NOW, null]) assert.match(judged(twoLines, item).problems.join('; '), /\("I was told on Monday that editors may delete too\. Who is right\?"\)/);
  // Words put into a line of the form, and writing in two places: the question goes back, and there is no telling which words.
  refused(judged(sheet(GAP).replace('Owner only (DEC007', 'Owner and editors (DEC007'), null), /^the text above its boxes is not as the form wrote it: an answer/);
  const twoPlaces = sheet(GAP, t => t.replace('**Question:**', 'Dana says no.\n\n**Question:**').replace('(DEC007, provisional)\n', '(DEC007, provisional)\nSo do I.\n'));
  refused(judged(twoPlaces, null), /^the text above its boxes was changed \("Dana says no\."\)/);
  // A paragraph of the question that is gone.
  refused(judged(sheet(GAP).replace(/\*\*Until decided[^\n]*\n\n/, ''), GAP), /^the text above its boxes is not as the form wrote it/);

  // What a program does to the lines on the way is no difference: a question that holds "Why:" or " > ", wrapped at
  // that very place and quoted by a reply; two hyphens drawn as a dash.
  const WHY = AG.gapItem({ id: 'G-012', gap: 'Should a deleted note be recoverable by its owner? Why: support gets three tickets a week about it', 'draft assumption': 'Recoverable for 30 days' });
  const BIG = AG.gapItem({ id: 'G-011', gap: 'What happens to an upload when the file the user picked is > 5 MB in size?', 'draft assumption': 'It is refused with a message' });
  const DASH = AG.gapItem({ id: 'G-013', gap: 'Who may delete a shared note -- the owner, or editors too?', 'draft assumption': 'Owner only' });
  const wrapAt = (text, w) => text.split('\n').flatMap(l => (l.length > w ? l.match(new RegExp(`\\S.{0,${w - 2}}(?=\\s|$)`, 'g')) : [l])).join('\n');
  const quote = text => text.split('\n').map(l => `> ${l}`).join('\n');
  const untouched = (item, mangle, what) => {
    const text = mangle(AG.render({ date: '2026-12-14', items: [item], ...SAYS }));
    for (const now of [item, null]) {
      const read = AG.parse(text);
      assert.deepEqual([read.blocks.length, AG.judge(read.blocks[0], now), read.loose, AG.typedOnTop(read.top, SAYS)].map((x, k) => (k === 1 ? x.answered : x)), [1, false, [], []], what);
    }
  };
  for (const w of [60, 66, 68, 72, 74, 78]) for (const item of [WHY, BIG, DASH]) { untouched(item, t => wrapAt(t, w), `${item.id} wrapped at ${w}`); untouched(item, t => quote(wrapAt(t, w)), `${item.id} wrapped at ${w}, quoted`); }
  assert.ok(wrapAt(AG.render({ date: '2026-12-14', items: [WHY], ...SAYS }), 66).includes('\nWhy: support gets'));
  assert.ok(quote(wrapAt(AG.render({ date: '2026-12-14', items: [BIG], ...SAYS }), 74)).includes('\n> > 5 MB in size?'));
  untouched(DASH, t => t.replace(' -- ', ' \u2014 '), 'two hyphens as a dash');
  // The ref itself does not move with such a change either: emphasis, letter case, a dash.
  assert.equal(AG.gapItem({ id: 'G-013', gap: 'Who may delete a *shared* note \u2014 the owner, or editors too?', 'draft assumption': 'owner only' }).ref, DASH.ref);
  assert.notEqual(AG.gapItem({ id: 'G-013', gap: 'Who may delete a shared note -- the owner, or admins too?', 'draft assumption': 'Owner only' }).ref, DASH.ref);

  // Words added to the heading of a question before its ref are theirs, and the question is still that one.
  const titled = AG.parse(sheet(GAP, t => t.replace(/^(### G-005) \(ref/, '$1 urgent, call me (ref')));
  assert.deepEqual(titled.blocks.map(b => b.id), ['G-005']);
  refused(AG.judge(titled.blocks[0], GAP), /^the text above its boxes was changed \("urgent, call me"\)/);
  // A block somebody made up, with a ref that is not the one its own lines give, is not the form's.
  refused(judged('### G-404 (ref 00000000)\n\n**Question:** Never asked\n\n- [ ] other:\n', null), /^the text above its boxes is not as the form wrote it/);
  // Where a block cannot be held to its ref (a working assumption in a copy without its parts), what stands above
  // its boxes is read by its shape: a paragraph of its own is seen, a line glued under one of the form's is not.
  const lone = AG.blockLines(ASSUMED).join('\n');
  assert.equal(judged(lone, null).answered, false);
  refused(judged(lone.replace('\n- [ ] agree', '\nPlease call me.\n\n- [ ] agree'), null), /^the text above its boxes was changed \("Please call me\."\)/);
  assert.equal(judged(lone.replace('until legal confirms\n', 'until legal confirms\nPlease call me.\n'), null).answered, false);
});

test('the reason stands after the last `Why:` under the boxes: a line that starts so anywhere else is no label of the form', () => {
  const inRule = /^a line that starts as the form's `Why:` stands in the text after `other:` \(/;
  // A rule written as a list with an item "why", and a rule a mail program wrapped before that word: read as the
  // reason, half the rule would be recorded as the whole of it.
  let j = read(GAP, other('To delete a shared note the app records:\n  - who: the owner or an admin\n  - why: a reason of 10 characters or more\n  - when: the time in UTC'));
  refused(j, inRule);
  assert.deepEqual([j.text, j.why], ['To delete a shared note the app records: - who: the owner or an admin - why: a reason of 10 characters or more - when: the time in UTC', '']);
  for (const item of [GAP, ASSUMED]) {
    j = read(item, other('Anyone who can edit the note may delete it, if they say\nwhy: a free text of 200 characters at most'), item === GAP ? MARIA : DANA);
    refused(j, inRule);
    assert.deepEqual([j.text, j.why], ['Anyone who can edit the note may delete it, if they say why: a free text of 200 characters at most', ''], item.id);
  }
  // The reason on the form's own line, also where somebody wrote the label again under it, and on the lines after it.
  for (const typed of ['\nWhy: the owner is liable', '\nWhy:\nWhy: the owner is liable', '\nWhy:\nthe owner is liable', '\nWhy: the owner\nis liable']) {
    j = read(GAP, both(tick('agree'), t => t.replace('\nWhy:', typed)));
    whole(j, 'agree');
    assert.equal(j.why, 'the owner is liable', typed);
  }
  // A reason under the box it explains: the form has one place for it.
  refused(read(GAP, t => t.replace('- [ ] agree (it stays as shown)', '- [x] agree (it stays as shown)\nWhy: the owner is liable')), /^a reason stands under the `agree` box \("Why: the owner is liable"\): the reason goes after the `Why:` under the boxes$/);
  // Two reasons: the first stands under the last box, and is nobody's rule.
  refused(read(ASSUMED, both(tick('agree'), t => t.replace('\nWhy:', '\nWhy: legal said so\nWhy: and so did finance')), DANA), /^`agree` is ticked and a rule is written after `other:`: one answer$/);
});

test('one answer, one name: a name that may be another answer\'s, a pointer or a sentence is no name for it', () => {
  // A copy without its parts, each name above its own question: the second name stands inside the first question,
  // and neither answer can claim it.
  let j;
  const g = tick('agree')(AG.blockLines(GAP).join('\n'));
  const d = tick('agree')(AG.blockLines(ASSUMED).join('\n'));
  const all = text => AG.parse(text).blocks.map(b => AG.judge(b, b.id === 'G-005' ? GAP : ASSUMED));
  let [first, second] = all(`Answered by: Maria Soto\n\n${g}\nAnswered by: Dana Ruiz\n\n${d}`);
  refused(first, /^a name \("Dana Ruiz"\) stands between this question and the next, and this copy has no parts: whose answer it names cannot be read/);
  refused(second, /^a name \("Dana Ruiz"\) stands between the question before this one and this one, and this copy has no parts/);
  [first, second] = all(`${g}\nAnswered by: Dana Ruiz\n\n${d}\nAnswered by: Ines Prat\n`);
  refused(first, /^a name \("Dana Ruiz"\) stands between this question and the next/);
  whole(second, 'agree');
  assert.equal(second.by, 'Ines Prat');
  // One person named in the whole copy: no doubt whose answers they are. A name under the last question is that question's.
  [first, second] = all(`Answered by: Maria Soto\n\n${g}\nAnswered by: Maria Soto\n\n${d}`);
  assert.deepEqual([first.complete, first.by, second.complete, second.by], [true, MARIA, true, MARIA]);
  [first, second] = all(`${g}\n${d}\nAnswered by: Dana Ruiz\n`);
  refused(first, /^no name after `Answered by:`/);
  assert.deepEqual([second.complete, second.by], [true, 'Dana Ruiz']);

  // What stands after the label and names nobody: a pointer, a placeholder, a mark, a date.
  for (const by of ['same as above', 'see above', 'ditto', 'your name here', 'nobody', 'unknown', 'agree', 'x', '-', '2026-12-15', '<your name>']) refused(read(ASSUMED, tick('agree'), by), /^no name after `Answered by:`/);
  for (const by of ['Maria Soto', 'maria soto', 'M. Soto', 'Mar\u00EDa Jos\u00E9 de la Fuente y Aguirre', 'Dana Ruiz (counsel)', '\u5C71\u7530 \u592A\u90CE', '**Maria Soto**']) {
    j = read(ASSUMED, tick('agree'), by);
    whole(j, 'agree');
    assert.equal(j.by, by.replace(/\*/g, ''));
  }

  // A sentence after the label is no name; a name with a sentence after it is a name, and a line nobody may lose.
  const part = edit => AG.parse(sheet(GAP, tick('agree'), '').replace('Answered by:\n', edit));
  let r = part('Answered by: I agree with all of them, please go ahead\n');
  assert.deepEqual([r.blocks[0].answerer, r.loose.map(l => l.text)], ['', ['Answered by: I agree with all of them, please go ahead']]);
  r = part('Answered by: Maria Soto - I agree with all of them, go ahead\n');
  assert.deepEqual([r.blocks[0].answerer, r.loose.map(l => l.text)], [MARIA, ['Answered by: Maria Soto - I agree with all of them, go ahead']]);
  r = part('Answered by: Dana Ruiz, General Counsel, Acme Inc., 2026-12-15\n');
  assert.deepEqual([r.blocks[0].answerer, r.loose], ['Dana Ruiz, General Counsel, Acme Inc., 2026-12-15', []]);
  // A second name under an empty label is said, like one after its label.
  r = part('Answered by: Maria Soto\nAnswered by:\nDana Ruiz\n');
  assert.deepEqual([r.blocks[0].answerer, r.loose.map(l => l.text)], [MARIA, ['Dana Ruiz']]);
  // Under an empty label: an initial, emphasis around the name, a date after it.
  for (const [typed, by] of [['Maria S.', 'Maria S.'], ['**Maria Soto**', 'Maria Soto'], ['Maria Soto 2026-12-15', 'Maria Soto 2026-12-15'], ['Maria Soto, 15.12.2026', 'Maria Soto, 15.12.2026']]) {
    r = part(`Answered by:\n${typed}\n`);
    assert.deepEqual([r.blocks[0].answerer, r.loose], [by, []], typed);
  }

  // The sentence beside a name is shown by the commands, also where no box is ticked in the whole file.
  const p = asking();
  p.write(AGENDA, p.read(AGENDA).replace('Answered by:\n', 'Answered by: Maria Soto - I agree with all of them, go ahead\n'));
  const said = p.sdd('agenda', '--answers');
  assert.equal(said.code, 0, said.out);
  assert.match(said.out, /\n {2}⚠ line \d+ is in no question: "Answered by: Maria Soto - I agree with all of them, go ahead" — its author says which answer it belongs to, before that answer is recorded\n/);
  assert.match(p.sdd('check', '--contracts').out, /\n {2}⚠ specs\/logs\/agenda\.md: 1 line\(s\) typed outside any question — `sdd\.cjs agenda --answers` shows them\n/);
});

test('a reply by mail: as many quoting marks are taken off as the form has, and a `>` that may be the text\'s own is not guessed', () => {
  const bare = t => t.split('\n').map(l => `>${l}`).join('\n');
  const spaced = t => t.split('\n').map(l => `> ${l}`).join('\n');
  const doubt = /^this copy is quoted with `>` marks that touch the text, and a line of the rule stands on a line of its own \(/;
  const one = text => AG.judge(AG.parse(text).blocks[0], ASSUMED);
  // Quoted with `>` and no blank: a line of the rule on a line of its own may have begun with a `>` of its own.
  const empty = bare(sheet(ASSUMED, other(''), DANA));
  for (const typed of ['>= 30 days: gone for good; under that, recoverable', '>5 MB is refused', '>continued on the next line']) refused(one(empty.replace('>- [x] other: ', `>- [x] other:\n${typed}`)), doubt);
  // The rule on the line of `other:` is read as written, and so is a line typed without any mark.
  whole(one(bare(sheet(ASSUMED, other('>= 30 days'), DANA))), 'other', '>= 30 days');
  whole(one(empty.replace('>- [x] other: ', '>- [x] other:\n30 days at least')), 'other', '30 days at least');
  // One heading behind a mark that touches it, in a reply quoted with a blank everywhere else: there is no telling any more.
  const form = AG.render({ date: '2026-12-14', items: [GAP, ASSUMED], ...SAYS });
  const reply = spaced(form).replace(/> Answered by:\n/g, '> Answered by: Dana Ruiz\n').replace('> - [ ] other:\n> \n> Why:\n> \n> ## End', '> - [x] other:\n>= 30 days: gone for good\n> \n> Why:\n> \n> ## End');
  const dec = text => AG.judge(AG.parse(text).blocks.find(b => b.id === 'DEC008'), ASSUMED);
  whole(dec(reply), 'other', '>= 30 days: gone for good');
  refused(dec(reply.replace('> ### G-005', '>### G-005')), doubt);
  // A reply to a reply: two marks before every line of the form, and both are taken off.
  const twice = AG.parse(spaced(spaced(form)));
  assert.deepEqual([twice.blocks.map(b => [b.id, AG.judge(b, b.id === 'G-005' ? GAP : ASSUMED).answered]), twice.loose, AG.typedOnTop(twice.top, SAYS)], [[['G-005', false], ['DEC008', false]], [], []]);
  // A form that asks nothing, quoted: nothing in it was typed.
  const none = AG.parse(spaced(AG.render({ date: '2026-12-14', items: [], ...SAYS })));
  assert.deepEqual([none.blocks, none.loose, AG.typedOnTop(none.top, SAYS)], [[], [], []]);
});

test('the lines of the form are followed, not guessed: what is added to one, typed between two, or drawn another way is told apart', () => {
  const form = AG.render({ date: '2026-12-14', items: [GAP, ASSUMED], ...SAYS });
  const onTop = text => AG.typedOnTop(AG.parse(text).top, SAYS).map(t => t.text);
  const quote = t => t.split('\n').map(l => `> ${l}`).join('\n');
  // Above a quoted form: a line of digits, and a line that repeats words of the head, are somebody's.
  for (const typed of ['Maria', '30 days', '30', '600 123 456', '2026', 'Change nothing else.', 'it is left out of this slice', 'what is shown stays, and becomes the rule']) assert.deepEqual(onTop(`${typed}\n\n${quote(form)}`), [typed]);
  assert.deepEqual(onTop(form.replace('\n1. Write your name', '\n30\n1. Write your name')), ['30']);
  assert.deepEqual(onTop(form.replace('\n5. Change nothing else.', '\n5.\n5. Change nothing else.')), ['5.']);
  // A line of the head that lost its end is shown: somebody cut it.
  assert.deepEqual(onTop(form.replace('Save the file as plain text and give it back.', '')), ['5. Change nothing else.']);
  // Words added to the title of the form, or to the heading of a part: the line is theirs, and the part is still that one.
  const titled = onTop(form.replace(/^(# Agenda[^\n]*)/, '$1 (Maria: I will answer these on Friday)'));
  assert.equal(titled.length, 1);
  assert.match(titled[0], /^# Agenda .* \(Maria: I will answer these on Friday\)$/);
  const headed = AG.parse(form.replace('## Open policy questions for the product owner (1)', '## Open policy questions for the product owner (1) - not before the board meets'));
  assert.deepEqual(headed.loose.map(l => l.text), ['## Open policy questions for the product owner (1) - not before the board meets']);
  assert.deepEqual(headed.blocks.map(b => AG.roleOfPart(b.section.title)), [AG.OWNER, 'LEGAL']);
  // A line that looks like the title of the form, typed in a part, is text where it stands.
  const again = AG.parse(form.replace(`## ${AG.END}`, `# Agenda for our call\n\nPlease ring me before you record any of this.\n\n## ${AG.END}`));
  refused(AG.judge(again.blocks[1], ASSUMED), /^no box is ticked, and something is written after `Why:` \("# Agenda for our call Please ring me before you record any of this\."\)$/);

  // "none" is the form's line in a part that asks nothing, whole or wrapped; in a part that asks something it was typed.
  const part = edit => AG.parse(sheet(GAP, x => x, '').replace('Answered by:\n', edit));
  for (const typed of ['None', 'none', 'NONE', '*none*', 'None of them', 'none.']) assert.deepEqual(part(`Answered by: Maria Soto\n${typed}\n`).loose.map(l => l.text), [typed]);
  const onlyGaps = AG.render({ date: '2026-12-14', items: [GAP, BARE], ...SAYS });
  const wrapAt = (text, w) => text.split('\n').flatMap(l => (l.length > w ? l.match(new RegExp(`\\S.{0,${w - 2}}(?=\\s|$)`, 'g')) : [l])).join('\n');
  for (const w of [60, 66, 72, 78]) assert.deepEqual([AG.parse(wrapAt(onlyGaps, w)).loose, onTop(wrapAt(onlyGaps, w))], [[], []], String(w));
  assert.deepEqual(AG.parse(onlyGaps.replace('none: no decision', 'I have no opinion on these.\nnone: no decision')).loose.map(l => l.text), ['I have no opinion on these.']);

  // The signs a program draws for a list item, an empty box or a heading are no difference: nobody wrote in such a copy.
  const quiet = text => { const r = AG.parse(text); return [r.blocks.length, r.blocks.filter(b => AG.judge(b, b.id === 'G-005' ? GAP : ASSUMED).answered).length, r.loose.length, AG.typedOnTop(r.top, SAYS).length]; };
  for (const sign of ['*', '+', '\u2022', '\u00B7', '\u2013', 'o']) assert.deepEqual(quiet(form.replace(/^(\s*)- /gm, `$1${sign} `)), [2, 0, 0, 0], sign);
  assert.deepEqual(quiet(form.replace(/^- \[ \] /gm, '\u25A1 ')), [2, 0, 0, 0]);
  assert.deepEqual(quiet(form.replace(/^(#+) (.*)$/gm, '$1 **$2**')), [2, 0, 0, 0]);
  // A word that is struck through is not the word: such a line is no box of the form.
  refused(read(GAP, t => t.replace('- [ ] agree (it stays as shown)', '- [x] ~~agree~~ (it stays as shown)')), /^the text above its boxes was changed \("- \[x\] ~~agree~~ \(it stays as shown\)"\)/);
  // What is an x to its author: the multiplication sign, a cross, the Greek letter, a ticked box between the brackets.
  for (const mark of ['\u00D7', '\u2715', '\u03C7', '\u2611', 'X', '\uFF58']) whole(read(GAP, t => t.replace('- [ ] agree', `- [${mark}] agree`)), 'agree');
  for (const mark of ['?', 'no', '-', '\u274C']) refused(read(GAP, t => t.replace('- [ ] agree', `- [${mark}] agree`)), /^the mark in the `agree` box \(/);
});

test('wording a spec may not hold is pointed at, and its author says which: the answer is not refused for it', () => {
  const noted = (j, why) => { assert.equal(j.complete, true, JSON.stringify(j.problems)); assert.ok(j.notes.some(x => why.test(x)), `${JSON.stringify(j.notes)} has no ${why}`); };
  noted(read(GAP, other('Recoverable for about 10 days')), /^"about 10" reads as an approximate number: the spec takes an exact value, a bounded range or a formula$/);
  noted(read(GAP, other('The owner, and sometimes an editor')), /^"sometimes" reads as an interval not defined/);
  noted(read(GAP, other('Yes')), /^a one-word answer \("Yes"\): it is a rule only where the question can be answered so$/);
  noted(read(GAP, other('any')), /^a one-word answer \("any"\): it is a rule only where the question can be answered so$/);
  noted(read(GAP, other('Probably the owner only')), /^"Probably" reads as not decided yet$/);
  noted(read(GAP, other('Owner only? Editors as well, in shared folders')), /^a question stands in it: something may still be open$/);
  noted(read(GAP, t => t.replace('- [ ] other:', '- [x] other: Owner and editors.\n\nCall me if this is a problem.')), /^the text under `other:` goes on after an empty line \("Call me if this is a problem\."\): all of it is recorded as the rule$/);
  noted(read(GAP, t => tick('agree')(t).replace('\nWhy:', '\nWhy: but only for paid plans')), /^the reason reads as a condition \("but only for paid plans"\): a condition is another rule, and goes after `other:`$/);
  assert.deepEqual(read(GAP, t => tick('agree')(t).replace('\nWhy:', '\nWhy: curators asked for it, and only editors complained')).notes, []);
  assert.deepEqual(read(GAP, other('Owner and editors')).notes, []);

  // Through the command: the tool's own list of such wording, and the line that sends it to its author.
  const p = asking();
  answer(p, { by: { OWNER: MARIA }, 'G-006': ['other', 'around 14 days'], 'G-007': ['other', 'no'] });
  const r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /✓ G-006 {3}other: "around 14 days", by Maria Soto\n {6}→ [^\n]*\n {6}⚠ "around 14" reads as an approximate number: the spec takes an exact value, a bounded range or a formula — settled with its author before it is recorded\n/);
  assert.match(r.out, /✓ G-007 {3}other: "no", by Maria Soto\n {6}→ [^\n]*\n {6}⚠ a one-word answer \("no"\)/);
});

test('answers that cannot be used go back to their author, and the command says so with exit 1', () => {
  const p = asking();
  answer(p, {
    by: { OWNER: MARIA },
    'G-005': ['agree'],
    'G-006': b => b.replace('- [ ] agree (it stays as shown)', '- [x] agree (it stays as shown) but 90 for paid plans'),
    'G-007': ['other', 'What does unpublishing do to links?'],
    'DEC008@LEGAL': ['agree'],
  });
  const r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /8 question\(s\) in the file, 4 answered\n {2}✓ G-005 /);
  assert.match(r.out, /\n {2}✗ G-006 {3}not a complete answer, by Maria Soto: something was added to `agree` \("but 90 for paid plans"\): a condition, or another rule, goes after `other:`\n/);
  assert.match(r.out, /\n {2}✗ G-007 {3}not a complete answer, by Maria Soto: "What does unpublishing do to links\?" is a question, not a rule\n/);
  assert.match(r.out, /\n {2}✗ DEC008 \(LEGAL\) {2}not a complete answer: no name after `Answered by:` \(a decision is recorded with who made it\)\n/);
  assert.match(r.out, /\nA line marked ✗ is recorded by nobody and completed by nobody: it goes back to its author as it is \(in the conversation: that one question, in a message of its own\)\.\n→ 1 to record, 3 to take back, 0 recorded, 4 without an answer\n$/);
});

// ---------- a question that changed, a question that is closed ----------

test('an answer to a wording that is not the current one is asked again', () => {
  const p = asking();
  const written = p.read(AGENDA);
  // After the file went out: the prototype now does something else for G-006, and the row of DEC008 was rewritten.
  p.write(GAPS, p.read(GAPS).replace('| 30 days | open |', '| 7 days | open |'));
  p.write(LOG, p.read(LOG).replace('| 7, 30, 90 days | 30 days |', '| 7, 30, 90 days | 90 days |'));
  p.write(AGENDA, fill(written, { by: { OWNER: MARIA, LEGAL: DANA }, 'G-005': ['agree'], 'G-006': ['agree'], 'DEC008@LEGAL': ['agree'] }));
  let r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /✓ G-005 {3}agree: Owner only/);
  assert.match(r.out, /✗ G-006 {3}the question, or what the product does meanwhile, changed after this file was written: the answer is to the earlier wording, by Maria Soto\n/);
  assert.match(r.out, /✗ DEC008 \(LEGAL\) {2}the question, or what the product does meanwhile, changed after this file was written: the answer is to the earlier wording, by Dana Ruiz \(counsel\)\n/);
  assert.match(r.out, /→ 1 to record, 2 to take back, 0 recorded, 5 without an answer\n$/);
  // "agree" would have confirmed 7 days, which its author never saw. Left unanswered, the old wording is nothing to report.
  p.write(AGENDA, fill(written, { by: { OWNER: MARIA }, 'G-005': ['agree'] }));
  r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /→ 1 to record, 0 to take back, 0 recorded, 7 without an answer\n$/);

  // A copy made by hand, without the refs: taken where its text is the question as it stands, refused where it is not.
  const bare = written.replace(/ \(ref [0-9a-f]{8}\)/g, '');
  p.write(AGENDA, fill(bare, { by: { OWNER: MARIA }, 'G-005': ['agree'], 'G-006': ['agree'] }));
  r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /✓ G-005 {3}agree: Owner only/);
  assert.match(r.out, /✗ G-006 {3}no ref beside its id, and the text above its boxes is not the question as it stands: there is no telling what was answered, by Maria Soto\n/);
});

test('recorded: the question is closed the way the answer says, by a row that names who answered', () => {
  const p = asking();
  answer(p, { by: { OWNER: MARIA, LEGAL: DANA }, 'G-005': ['agree'], 'G-006': ['other', '14 days'], 'G-007': ['agree'], 'G-009': ['later'], 'DEC008@LEGAL': ['agree'], 'DEC009@LEGAL': ['other', '50 000 characters'] });
  // The agent's work, done as the report says: a row that names who answered, the gap closed and citing it.
  p.append(LOG,
    '| DEC010 | Deleting a shared note: owner only — supersedes DEC007 | owner, editors, anyone | owner only | Maria Soto, answered in writing 2026-12-14 | SPEC §5.2 |',
    '| DEC011 | Recovery of a deleted note: 14 days (G-006) | 7, 14, 30 days | 14 days | maria soto, in writing | SPEC §6 |',
    '| DEC012 | Empty titles: out of this slice | now, later | later | Maria Soto, answered in writing | SPEC §1 |',
    '| DEC013 | Recovery window: 30 days — supersedes DEC008 | 7, 30, 90 days | 30 days | Dana Ruiz, counsel, answered in writing 2026-12-14 | SPEC §6 |',
    '| DEC014 | Maximum length of a note body: 50 000 characters — supersedes DEC009 [PENDING-SME] | 10 000, 50 000, 100 000 | 50 000 characters | Dana Ruiz (counsel), in writing | SPEC §13 |');
  closeGap(p, 'G-005', 'confirmed', 'Owner only (DEC010) → SPEC §5.2');
  closeGap(p, 'G-006', 'resolved', '14 days → SPEC §6');
  closeGap(p, 'G-009', 'deferred', 'out of slice 1 (DEC012)');
  // G-007 was closed in the conversation meanwhile, by a row that names nobody.
  p.append(LOG, '| DEC015 | Unpublishing a note: not possible (G-007) | yes, no | no | user confirmed at the demo | SPEC §5.2 |');
  closeGap(p, 'G-007', 'confirmed', 'No (DEC015)');
  const r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.out.split('\n').slice(1, 9), [
    '  ✓ G-005   agree, by Maria Soto — recorded: confirmed, DEC010',
    '  ✓ G-006   other: "14 days", by Maria Soto — recorded: resolved, DEC011',
    '  ✓ G-009   later, by Maria Soto — recorded: deferred, DEC012',
    '  ✓ DEC008 (LEGAL)  agree, by Dana Ruiz (counsel) — recorded: superseded by DEC013',
    '  ✓ DEC009 (LEGAL)  other: "50 000 characters", by Dana Ruiz (counsel) — recorded: superseded by DEC014',
    '  ⚠ G-007   agree, by Maria Soto — specs/GAPS.md has it `confirmed` (DEC015), and no decision row that it cites or that names it says Maria Soto: is this answer the one that was recorded?',
    '  · no answer: G-008 — still open, to be asked again (in the conversation: one per message)',
    // SME did not answer here; the row that records LEGAL's answer still waits for SME, and is what SME is asked now.
    '  · no longer asked, and no complete answer to it here: DEC009 (SME; now DEC014)',
  ]);
  assert.match(r.out, /→ 0 to record, 0 to take back, 5 recorded, 1 closed apart from this file, 1 without an answer\n$/);
  assert.doesNotMatch(r.out, /To record an answer|A line marked/);
});

test('recorded means the Choice of the row that names who answered is what they decided: other words, or another status, are said', () => {
  const p = asking();
  p.state({ lastCompletedStep: 3, stepName: '03_hardening' });
  answer(p, { by: { OWNER: MARIA, LEGAL: DANA }, 'G-005': ['agree'], 'G-006': ['other', '14 days, then it is gone for good'], 'DEC008@LEGAL': ['agree'] });
  // Recorded, each a little off: a status that says "another rule" for an `agree`, the owner's rule in other words,
  // and a row that says it records an agreement and keeps another choice.
  p.append(LOG,
    '| DEC010 | Deleting a shared note: owner only (G-005) | owner, editors | owner only | Maria Soto, answered in writing | SPEC §5.2 |',
    '| DEC011 | Recovery of a deleted note: two weeks (G-006) | 7, 14, 30 days | two weeks | Maria Soto, answered in writing | SPEC §6 |',
    '| DEC012 | Recovery window — supersedes DEC008 | 7, 30, 90 days | 90 days | Dana Ruiz, answered in writing | SPEC §6 |');
  closeGap(p, 'G-005', 'resolved', 'Owner only (DEC010)');
  closeGap(p, 'G-006', 'resolved', '14 days (DEC011)');
  let r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 1, r.out);
  let lines = r.out.split('\n');
  assert.ok(lines.includes('  ✗ G-005   agree, by Maria Soto — specs/GAPS.md has it `resolved`, and `agree` closes it as `confirmed`'), r.out);
  assert.ok(lines.includes('  ⚠ G-006   other: "14 days, then it is gone for good", by Maria Soto — DEC011 names Maria Soto, and its Choice is not the answer as written: is this answer the one that was recorded?'), r.out);
  assert.ok(lines.includes('  ⚠ DEC008 (LEGAL)  agree, by Dana Ruiz (counsel) — DEC012 names Dana Ruiz, and its Choice is not the choice it agrees with ("30 days"): is this answer the one that was recorded?'), r.out);
  assert.match(r.out, /→ 0 to record, 1 to take back, 0 recorded, 2 closed apart from this file, 5 without an answer\n$/);
  assert.ok(gatesOf(p).some(l => l.startsWith('  ✗ specs/logs/agenda.md: 1 written answer(s) not recorded as written (G-005)')));

  // Put right: the status the answer calls for, and rows that hold what was written.
  p.write(GAPS, p.read(GAPS).replace('| Owner only (DEC010) | resolved |', '| Owner only (DEC010) | confirmed |'));
  assert.ok(gatesOf(p).includes('  ✓ specs/logs/agenda.md: no written answer is left unrecorded (1 recorded; 2 closed apart from the file: G-006, DEC008)'), gatesOf(p).join('\n'));
  p.append(LOG,
    '| DEC013 | Recovery of a deleted note (G-006), as written | 7, 14, 30 days | 14 days, then it is gone for good | Maria Soto, answered in writing | SPEC §6 |',
    '| DEC014 | Recovery window: 30 days stands — supersedes DEC012 | 7, 30, 90 days | 30 days | Dana Ruiz, answered in writing | SPEC §6 |');
  r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 0, r.out);
  lines = r.out.split('\n');
  assert.ok(lines.includes('  ✓ G-005   agree, by Maria Soto — recorded: confirmed, DEC010'), r.out);
  assert.ok(lines.includes('  ✓ G-006   other: "14 days, then it is gone for good", by Maria Soto — recorded: resolved, DEC013'), r.out);
  assert.ok(lines.includes('  ✓ DEC008 (LEGAL)  agree, by Dana Ruiz (counsel) — recorded: superseded by DEC014'), r.out);
  assert.ok(gatesOf(p).includes('  ✓ specs/logs/agenda.md: no written answer is left unrecorded (3 recorded)'));
});

test('the Choice of the row is the answer and nothing else: "14 days" is not "4 days", nor "30 days for free plans" "30 days"', () => {
  const p = asking();
  answer(p, { by: { OWNER: MARIA }, 'G-006': ['other', '4 days'], 'G-007': ['other', '-5 points for each unpublishing'] });
  p.append(LOG,
    '| DEC010 | Recovery of a deleted note (G-006) | 4, 14, 30 days | 14 days | Maria Soto, answered in writing | SPEC §6 |',
    '| DEC011 | Unpublishing a note (G-007) | none, a penalty | 5 points for each unpublishing | Maria Soto, answered in writing | SPEC §5.2 |');
  closeGap(p, 'G-006', 'resolved', '14 days (DEC010)');
  closeGap(p, 'G-007', 'resolved', 'a penalty (DEC011)');
  let r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 0, r.out);
  let lines = r.out.split('\n');
  assert.ok(lines.includes('  ⚠ G-006   other: "4 days", by Maria Soto — DEC010 names Maria Soto, and its Choice is not the answer as written: is this answer the one that was recorded?'), r.out);
  assert.ok(lines.includes('  ⚠ G-007   other: "-5 points for each unpublishing", by Maria Soto — DEC011 names Maria Soto, and its Choice is not the answer as written: is this answer the one that was recorded?'), r.out);
  p.append(LOG,
    '| DEC012 | Recovery of a deleted note (G-006), as written | 4, 14, 30 days | 4 days | Maria Soto, answered in writing | SPEC §6 |',
    '| DEC013 | Unpublishing a note (G-007), as written | none, a penalty | -5 points for each unpublishing | Maria Soto, answered in writing | SPEC §5.2 |');
  r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 0, r.out);
  lines = r.out.split('\n');
  assert.ok(lines.includes('  ✓ G-006   other: "4 days", by Maria Soto — recorded: resolved, DEC012'), r.out);
  assert.ok(lines.includes('  ✓ G-007   other: "-5 points for each unpublishing", by Maria Soto — recorded: resolved, DEC013'), r.out);

  // The cell that says what was chosen is the answer and nothing else: with a condition, a negation, a sign or a
  // range around it the row decided something else. Quotes around it, a full stop, emphasis and letter case are
  // no difference. The options a row lists hold every answer that was open, and are not looked at.
  assert.deepEqual([['30 days for free plans, 90 for paid', '30 days'], ['not 30 days', '30 days'], ['> 30 days', '30 days'], ['3-4 days', '4 days'], ['3 to 4 days', '4 days'], ['-5 degrees or colder', '5 degrees or colder'], ['1 500 notes', '500 notes'], ['1,500 notes', '500 notes'], ['non-owners', 'owners'], ['never delete', 'delete'], ['', '30 days'], ['30 days', '']].map(([cell, words]) => AG.isJust(cell, words)), Array(12).fill(false));
  assert.deepEqual([['"30 days."', '30 days'], ['**30 Days**', '30 days'], ['Owner \u2014 and admins', 'owner -- and admins'], ['\u201CNo notes yet\u201D', '"No notes yet"']].map(([cell, words]) => AG.isJust(cell, words)), Array(4).fill(true));
  // Where a table has no Choice column the whole row is searched, as whole words and with a number whole.
  assert.deepEqual([['1,500 characters', '500 characters'], ['1.5 days', '5 days'], ['at most 500 characters, counted as typed', '500 characters'], ['14 days.', '14 days']].map(([row, words]) => AG.holdsWords(row, words)), [false, false, true, true]);
  answer(p, { 'G-005': ['other', 'Owner and editors'], 'G-009': ['other', '500 characters'] });
  p.append(LOG,
    '| DEC014 | Deleting a shared note (G-005) | owner only, owner and editors | owner only | Maria Soto, answered in writing | SPEC §5.2 |',
    '| DEC015 | Length of a title (G-009) | 500, 1,500 | 1,500 characters | Maria Soto, answered in writing | SPEC §13 |');
  closeGap(p, 'G-005', 'resolved', 'owner only (DEC014)');
  closeGap(p, 'G-009', 'resolved', '1,500 characters (DEC015)');
  r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 0, r.out);
  lines = r.out.split('\n');
  assert.ok(lines.includes('  ⚠ G-005   other: "Owner and editors", by Maria Soto — DEC014 names Maria Soto, and its Choice is not the answer as written: is this answer the one that was recorded?'), r.out);
  assert.ok(lines.includes('  ⚠ G-009   other: "500 characters", by Maria Soto — DEC015 names Maria Soto, and its Choice is not the answer as written: is this answer the one that was recorded?'), r.out);
  p.append(LOG, '| DEC016 | Deleting a shared note (G-005), as written | owner only, owner and editors | Owner and editors | Maria Soto, answered in writing | SPEC §5.2 |');
  assert.ok(p.sdd('agenda', '--answers').out.split('\n').includes('  ✓ G-005   other: "Owner and editors", by Maria Soto — recorded: resolved, DEC016'), p.sdd('agenda', '--answers').out);

  // The answer with a condition added to it in the row is another decision: two rows that name who answered, and
  // the Choice of neither is what they wrote.
  answer(p, { 'G-008': ['other', '30 days'] });
  p.append(LOG,
    '| DEC017 | The empty list (G-008) | 30, 90 days | 30 days for free plans, 90 for paid | Maria Soto, answered in writing | SPEC §7 |',
    '| DEC018 | The empty list (G-008), again | 30, 90 days | not 30 days | Maria Soto, answered in writing | SPEC §7 |');
  closeGap(p, 'G-008', 'resolved', '30 days (DEC017)');
  r = p.sdd('agenda', '--answers');
  assert.ok(r.out.split('\n').includes('  ⚠ G-008   other: "30 days", by Maria Soto — DEC017, DEC018 name Maria Soto, and the Choice of none is the answer as written: is this answer the one that was recorded?'), r.out);
});

test('closed another way than the answer says, replaced meanwhile, or never asked: each is said, and none passes', () => {
  const p = asking();
  answer(p, { by: { OWNER: MARIA, SME: 'Ines Prat' }, 'G-005': ['later'], 'G-006': ['agree'], 'G-007': ['agree'], 'DEC009@SME': ['agree'] });
  // Three blocks nobody was asked, added to the owner's part: one answered, one left empty, one for a closed technical gap.
  // Each as the tool would have written it (a block is held to its own ref: one somebody made up reads as changed).
  const asked = (id, gap, edit = t => t) => edit(AG.blockLines(AG.gapItem({ id, gap, 'draft assumption': '' })).join('\n'));
  p.write(AGENDA, p.read(AGENDA).replace('## Working assumptions pending LEGAL', `${asked('G-404', 'Never asked', other('something'))}\n${asked('G-405', 'Never asked either')}\n${asked('G-002', 'Which note comes first?', other('created_at first'))}\n## Working assumptions pending LEGAL`));
  // The owner wrote "later" and G-005 was built; wrote "agree" and G-006 was moved out of the slice.
  p.append(LOG, '| DEC010 | Deleting a shared note (G-005) | owner, editors | owner only | Maria Soto | SPEC §5.2 |', '| DEC011 | Recovery of deleted notes: later (G-006) | now, later | later | Maria Soto | SPEC §1 |');
  closeGap(p, 'G-005', 'resolved', 'Owner only (DEC010)');
  closeGap(p, 'G-006', 'deferred', 'out of slice 1 (DEC011)');
  // LEGAL answered DEC009 otherwise in the conversation: the row that replaces it still waits for SME, with another choice.
  p.append(LOG, '| DEC012 | Maximum length of a note body: 50 000 — supersedes DEC009 [PENDING-SME] | 10 000, 50 000 | 50 000 characters | legal, at the review | SPEC §13 |');
  // G-007 is no policy question any more.
  p.write(GAPS, p.read(GAPS).replace('| G-007 | 03 | policy |', '| G-007 | 03 | technical |'));
  const r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 1, r.out);
  const lines = r.out.split('\n');
  assert.ok(lines.includes('  ✗ G-005   later, by Maria Soto — specs/GAPS.md has it `resolved`, and `later` closes it as `deferred`'), r.out);
  assert.ok(lines.includes('  ✗ G-006   agree, by Maria Soto — specs/GAPS.md has it `deferred`, and `agree` closes it as `confirmed`'), r.out);
  assert.ok(lines.includes('  ✗ G-007   agree, by Maria Soto — specs/GAPS.md holds G-007 as a technical gap, not as a policy question'), r.out);
  assert.ok(lines.includes('  ✗ DEC009 (SME)  agree, by Ines Prat — DEC012 replaced it and waits for SME: the answer was to DEC009'), r.out);
  assert.ok(lines.includes('  ✗ G-404   other: "something", by Maria Soto — specs/GAPS.md holds no G-404'), r.out);
  // A closed gap somebody answered here all the same: nothing to take back, and a question to whoever recorded it.
  assert.ok(lines.includes('  ⚠ G-002   other: "created_at first", by Maria Soto — specs/GAPS.md has it `resolved`, and no decision row that it cites or that names it says Maria Soto: is this answer the one that was recorded?'), r.out);
  // What is still asked, and what is not: an id the registers do not hold and nobody answered, a working assumption
  // whose replacement no longer waits for that role.
  assert.ok(lines.includes('  · no answer: G-008, G-009, DEC008 (LEGAL) — still open, to be asked again (in the conversation: one per message)'), r.out);
  assert.ok(lines.includes('  · no longer asked, and no complete answer to it here: G-405, DEC009 (LEGAL)'), r.out);
  assert.match(r.out, /→ 0 to record, 5 to take back, 0 recorded, 1 closed apart from this file, 3 without an answer\n$/);
});

test('a working assumption two roles are asked about: one row for the same answer, none for two that differ', () => {
  // The same answer from both: one row records it, without either tag.
  let p = asking();
  answer(p, { by: { SME: 'Ines Prat', LEGAL: DANA }, 'DEC009@SME': ['other', '50 000 characters'], 'DEC009@LEGAL': ['other', '50 000 characters'] });
  let r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /✓ DEC009 \(LEGAL\) {2}other: "50 000 characters", by Dana Ruiz \(counsel\)\n {6}→ a new row that says `supersedes DEC009`, with these words as its choice, without \[PENDING-LEGAL\] \[PENDING-SME\] \(one row for the 2 answers\); then the spec edit it asks for\n/);
  assert.match(r.out, /✓ DEC009 \(SME\) {2}other: "50 000 characters", by Ines Prat\n {6}→ a new row that says `supersedes DEC009`, with these words as its choice, without \[PENDING-SME\] \[PENDING-LEGAL\] \(one row for the 2 answers\)/);

  // Two answers that differ: no row can say both, and neither is recorded.
  p = asking();
  answer(p, { by: { SME: 'Ines Prat', LEGAL: DANA }, 'DEC009@SME': ['agree'], 'DEC009@LEGAL': ['other', '50 000 characters'] });
  r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /✗ DEC009 \(LEGAL\) {2}not a complete answer, by Dana Ruiz \(counsel\): LEGAL and SME answer it differently: one row cannot record both\n/);
  assert.match(r.out, /✗ DEC009 \(SME\) {2}not a complete answer, by Ines Prat: SME and LEGAL answer it differently: one row cannot record both\n/);
  assert.match(r.out, /→ 0 to record, 2 to take back/);

  // A copy whose parts lost their headings: the ref of a block still says which role it was written for.
  p = asking();
  const sme = p.read(AGENDA).match(/## Working assumptions pending SME[\s\S]*?(### DEC009 \(ref [0-9a-f]{8}\)[\s\S]*?)\n## /)[1];
  p.write('specs/logs/from-ines.md', `Answered by: Ines Prat\n\n${sme.replace('- [ ] agree', '- [x] agree')}`);
  r = p.sdd('agenda', '--answers', 'specs/logs/from-ines.md');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^Answers in specs\/logs\/from-ines\.md, last saved [^\n]*: 1 question\(s\) in the file, 1 answered\n {2}✓ DEC009 \(SME\) {2}agree: 100 000 characters, by Ines Prat\n {6}→ a new row that says `supersedes DEC009`, with the same choice, without \[PENDING-SME\] and still with \[PENDING-LEGAL\] \(not answered yet\)\n/);
  // The same question twice in one file.
  p.write('specs/logs/from-ines.md', `Answered by: Ines Prat\n\n${sme.replace('- [ ] agree', '- [x] agree')}\n${sme.replace('- [ ] other:', '- [x] other: 10 000 characters')}`);
  r = p.sdd('agenda', '--answers', 'specs/logs/from-ines.md');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /✗ DEC009 \(SME\) {2}not a complete answer, by Ines Prat: answered twice in this file \(lines 3 and \d+\)\n[^\n]*answered twice in this file/);

  // Twice, and the second is no whole answer: which one is meant is still its author's to say.
  p.write('specs/logs/from-ines.md', `Answered by: Ines Prat\n\n${sme.replace('- [ ] agree', '- [x] agree')}\n${sme.replace('- [ ] other:', '- [x] other:')}`);
  r = p.sdd('agenda', '--answers', 'specs/logs/from-ines.md');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /✗ DEC009 \(SME\) {2}not a complete answer, by Ines Prat: answered twice in this file \(lines 3 and \d+\)\n {2}✗ DEC009 \(SME\) {2}not a complete answer, by Ines Prat: `other` is ticked and nothing is written after it\n/);
  assert.match(r.out, /→ 0 to record, 2 to take back/);

  // A question moved, with its ref, into the part of the file of somebody it was not asked of: whose answer it is
  // cannot be read off the file.
  const asked = (id, part = '') => p.read(AGENDA).match(new RegExp(`${part}[\\s\\S]*?(### ${id} \\(ref [0-9a-f]{8}\\)[\\s\\S]*?\\nWhy:\\n)`))[1].replace('- [ ] agree', '- [x] agree');
  p.write('specs/logs/moved.md', [
    `## Working assumptions pending SME (1)\n\nAnswered by: Ines Prat\n\n${asked('DEC008', '## Working assumptions pending LEGAL ')}`,
    `## Open policy questions for the product owner (1)\n\nAnswered by: ${MARIA}\n\n${asked('DEC009', '## Working assumptions pending LEGAL ')}`,
    `## Working assumptions pending LEGAL (1)\n\nAnswered by: ${DANA}\n\n${asked('G-005')}`,
  ].join('\n'));
  r = p.sdd('agenda', '--answers', 'specs/logs/moved.md');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /✗ DEC008 \(LEGAL\) {2}not a complete answer, by Ines Prat: it is asked of LEGAL, and it stands in the part of the file for SME: an answer is written in the part it was asked in\n/);
  assert.match(r.out, /✗ DEC009 \(LEGAL\) {2}not a complete answer, by Maria Soto: it is asked of LEGAL, and it stands in the part of the file for the product owner: an answer is written in the part it was asked in\n/);
  assert.match(r.out, /✗ G-005 {3}not a complete answer, by Dana Ruiz \(counsel\): it is asked of the product owner, and it stands in the part of the file for LEGAL: an answer is written in the part it was asked in\n/);
  assert.match(r.out, /→ 0 to record, 3 to take back/);

  // A part of the file that names a role is that role's: nobody answers a question that waits for somebody else.
  const copied = id => p.read(AGENDA).match(new RegExp(`### ${id} \\(ref [0-9a-f]{8}\\)[\\s\\S]*?\\nWhy:\\n`))[0].replace(/ \(ref [0-9a-f]{8}\)/, '').replace('- [ ] agree', '- [x] agree');
  p.write('specs/logs/by-hand.md', `## Working assumptions pending SME (1)\n\nAnswered by: Ines Prat\n\n${copied('DEC008')}\n## Working assumptions pending OPS (1)\n\nAnswered by: Omar Diaz\n\n${copied('DEC009')}`);
  r = p.sdd('agenda', '--answers', 'specs/logs/by-hand.md');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /✗ DEC008 \(SME\) {2}agree, by Ines Prat — DEC008 is not a working assumption that waits for SME\n/);
  assert.match(r.out, /✗ DEC009 \(OPS\) {2}not a complete answer, by Omar Diaz: DEC009 waits for LEGAL and SME, and the part of the file this answer is in names neither\n/);
  assert.match(r.out, /→ 0 to record, 2 to take back/);
});

test('words written under a question that was closed meanwhile are shown, not dropped', () => {
  const p = asking();
  answer(p, { by: { OWNER: MARIA }, 'G-005': ['agree'], 'G-007': b => b.replace('- [ ] other:', '- [ ] other: Only while nobody has linked to it') });
  p.append(LOG, '| DEC010 | Unpublishing a note: not possible (G-007) | yes, no | no | user confirmed at the demo | SPEC §5.2 |');
  closeGap(p, 'G-007', 'confirmed', 'No (DEC010)');
  const r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.split('\n').includes('  ⚠ G-007   no longer asked, and what is written under it is no complete answer, by Maria Soto: no box is ticked, and something is written after `other:` ("Only while nobody has linked to it"): an x in that box if it is the answer — its author is told how the question was closed'), r.out);
  assert.match(r.out, /→ 1 to record, 0 to take back, 0 recorded, 6 without an answer, 1 written under a question that is closed\n$/);
  assert.match(p.sdd('check', '--contracts').out, /⚠ specs\/logs\/agenda\.md: 1 written answer\(s\) not recorded yet \(G-005\), 1 written under a question that is closed \(G-007\) — `sdd\.cjs agenda --answers` says what each becomes\n/);
});

// ---------- the file is its author's ----------

test('--write never writes over what somebody answered: it waits for the answers to be recorded, then keeps the copy', () => {
  const p = asking();
  answer(p, { by: { OWNER: MARIA }, 'G-005': ['agree'], 'G-007': b => b.replace('- [ ] agree', '- [x] agree').replace('- [ ] later', '- [x] later') });
  const answered = p.read(AGENDA);
  let r = p.sdd('agenda', '--write');
  assert.equal(r.code, 1, r.out);
  assert.equal(r.out, '✗ specs/logs/agenda.md holds 1 written answer(s) that are not recorded yet (G-005): `sdd.cjs agenda --answers` says what each becomes. Record them, then write the agenda again; the file is written over by no command while it holds one.\n');
  assert.equal(p.read(AGENDA), answered);

  // Recorded: the copy is kept as it was written, under a name of its own, and the new file asks what is still open.
  p.append(LOG, '| DEC010 | Deleting a shared note: owner only — supersedes DEC007 (G-005) | owner, editors | owner only | Maria Soto, answered in writing | SPEC §5.2 |');
  closeGap(p, 'G-005', 'confirmed', 'Owner only (DEC010)');
  const day = new Date().toISOString().slice(0, 10);
  r = p.sdd('agenda', '--write');
  assert.equal(r.code, 0, r.out);
  assert.equal(r.out, `Kept the answered copy as specs/logs/agenda-answered-${day}.md: 1 answer(s) recorded, 1 that could not be used as written (G-007: asked again in the new file where still open)\nWrote specs/logs/agenda.md: 4 open policy gap(s), 3 pending decision(s) across 2 role(s)\n`);
  assert.equal(p.read(`specs/logs/agenda-answered-${day}.md`), answered);
  assert.doesNotMatch(p.read(AGENDA), /G-005|- \[x\]|Maria/);
  assert.match(p.read(AGENDA), /### G-007 \(ref [0-9a-f]{8}\)/);
  // A file nobody wrote in is derived again in place; a second answered copy on the same day gets a name of its own.
  r = p.sdd('agenda', '--write');
  assert.equal(r.out, 'Wrote specs/logs/agenda.md: 4 open policy gap(s), 3 pending decision(s) across 2 role(s)\n');
  answer(p, { by: { OWNER: MARIA }, 'G-006': b => b.replace('- [ ] agree', '- [x] agree').replace('- [ ] later', '- [x] later') });
  r = p.sdd('agenda', '--write');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, new RegExp(`^Kept the answered copy as specs/logs/agenda-answered-${day}-2\\.md: 0 answer\\(s\\) recorded, 1 that could not be used as written \\(G-006: `));
  assert.ok(p.has(`specs/logs/agenda-answered-${day}.md`) && p.has(`specs/logs/agenda-answered-${day}-2.md`));

  // The file an earlier pipeline derived (two tables, "do not edit", nothing to answer in) is derived again.
  const kept = () => fs.readdirSync(p.at('specs/logs')).filter(f => /^agenda-/.test(f)).sort();
  const before = kept();
  p.write(AGENDA, '# Agenda — questions for people outside the pipeline\n\nDerived by `sdd.cjs agenda` on 2026-12-01 from specs/GAPS.md (open policy rows) and specs/DECISION_LOG.md (`[PENDING-<ROLE>]` tags). Regenerate, do not edit; an answer becomes a DECISION_LOG entry.\n\n## Open policy questions for the product owner (1)\n\n| Gap | Question | Provisional answer (what the prototype does) |\n|---|---|---|\n| G-006 | How long? | 30 days |\n');
  r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 1);
  assert.equal(r.out, '✗ specs/logs/agenda.md holds no question of an agenda: an answered copy is the file `sdd.cjs agenda --write` writes (specs/logs/agenda.md), with the answers written into it\n');
  assert.doesNotMatch(p.sdd('check', '--contracts').out, /agenda/, 'a file that holds no question is no form: nothing in it is an answer');
  r = p.sdd('agenda', '--write');
  assert.equal(r.out, 'Wrote specs/logs/agenda.md: 4 open policy gap(s), 3 pending decision(s) across 2 role(s)\n');
  assert.match(p.read(AGENDA), /### G-006 \(ref /);
  assert.deepEqual(kept(), before);
});

test('what is typed where the form has no place for it is said, not dropped, and never written over', () => {
  const p = asking();
  const form = p.read(AGENDA);
  const day = new Date().toISOString().slice(0, 10);
  // A remark under the name, and one above the first question, beside an answer.
  p.write(AGENDA, fill(form, { by: { OWNER: MARIA }, 'G-005': ['agree'] })
    .replace(`Answered by: ${MARIA}\n`, `Answered by: ${MARIA}\n\nAll of these assume that the mobile app ships in the second quarter.\n`)
    .replace('\n\nBy default', '\n\nCall me about G-007 before you build it.\n\nBy default'));
  let r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\n {2}⚠ line 5 is above the questions and in none: "Call me about G-007 before you build it\." — its author says which answer it belongs to, before that answer is recorded\n {2}⚠ line \d+ is in no question: "All of these assume that the mobile app ships in the second quarter\." — its author says which answer it belongs to, before that answer is recorded\n\n/);
  assert.doesNotMatch(r.out, /not as it was written/);
  assert.match(r.out, /→ 1 to record, 0 to take back, 0 recorded, 7 without an answer, 2 line\(s\) in no question\n$/);

  // A reply by mail, with the answers in prose above the quoted form: no box holds them, and each line is shown.
  p.write('specs/logs/reply.md', `I agree on G-005. For DEC008 make it 14 days.\nMaria\n\n${form.split('\n').map(l => `> ${l}`).join('\n')}`);
  r = p.sdd('agenda', '--answers', 'specs/logs/reply.md');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /8 question\(s\) in the file, 0 answered\n[^\n]*\n {2}⚠ line 1 is above the questions and in none: "I agree on G-005\. For DEC008 make it 14 days\." — [^\n]*\n {2}⚠ line 2 is above the questions and in none: "Maria" — [^\n]*\n→ 0 to record, 0 to take back, 0 recorded, 8 without an answer, 2 line\(s\) in no question\n$/);

  // Nobody answered, somebody wrote: nothing to record, and the file is kept, not written over.
  p.write(AGENDA, form.replace('\nAnswered by:\n', '\nAnswered by:\n\nI cannot answer any of these before the board meets on the 20th of this month.\n'));
  assert.match(p.sdd('check', '--contracts').out, /\n {2}⚠ specs\/logs\/agenda\.md: 1 line\(s\) typed outside any question — `sdd\.cjs agenda --answers` shows them\n/);
  r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /8 question\(s\) in the file, 0 answered\n[^\n]*\n {2}⚠ line \d+ is in no question: "I cannot answer any of these before the board meets on the 20th of this month\."/);
  assert.doesNotMatch(r.out, /above the first question/);
  r = p.sdd('agenda', '--write');
  assert.equal(r.code, 0, r.out);
  assert.equal(r.out, `Kept the earlier copy as specs/logs/agenda-kept-${day}.md: it is not as the tool wrote it, and it holds no answer (1 line(s) in no question)\nWrote specs/logs/agenda.md: 5 open policy gap(s), 3 pending decision(s) across 2 role(s)\n`);
  assert.match(p.read(`specs/logs/agenda-kept-${day}.md`), /before the board meets/);
  // A word changed above the questions, and nothing else: kept all the same.
  p.write(AGENDA, p.read(AGENDA).replace('By default each question', 'By default every question'));
  r = p.sdd('agenda', '--write');
  assert.match(r.out, new RegExp(`^Kept the earlier copy as specs/logs/agenda-kept-${day}-2\\.md: it is not as the tool wrote it, and it holds no answer \\(1 line\\(s\\) in no question\\)\\nWrote `));
  // Saved again by an editor, with other line endings and a byte-order mark: nothing was written in it.
  p.write(AGENDA, '\uFEFF' + p.read(AGENDA).replace(/\n/g, '\r\n'));
  r = p.sdd('agenda', '--write');
  assert.equal(r.out, 'Wrote specs/logs/agenda.md: 5 open policy gap(s), 3 pending decision(s) across 2 role(s)\n');
  assert.ok(!p.has(`specs/logs/agenda-kept-${day}-3.md`));

  // The name on the line under its label is the name; a sentence there is not.
  p.write(AGENDA, fill(p.read(AGENDA), { 'G-005': ['agree'] }).replace('\nAnswered by:\n', '\nAnswered by:\n\nMaria Soto\n'));
  r = p.sdd('agenda', '--answers');
  assert.match(r.out, /✓ G-005 {3}agree: Owner only \(DEC007, provisional\), by Maria Soto\n/);
  assert.doesNotMatch(r.out, /in no question/);

  // Saved as "Unicode" by an editor: UTF-16, either byte order, read as what it is.
  const utf16 = Buffer.from(p.read(AGENDA), 'utf16le');
  fs.writeFileSync(p.at('specs/logs/le.md'), Buffer.concat([Buffer.from([0xFF, 0xFE]), utf16]));
  fs.writeFileSync(p.at('specs/logs/be.md'), Buffer.concat([Buffer.from([0xFE, 0xFF]), Buffer.from(utf16).swap16()]));
  for (const f of ['specs/logs/le.md', 'specs/logs/be.md']) {
    r = p.sdd('agenda', '--answers', f);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /8 question\(s\) in the file, 1 answered\n {2}✓ G-005 {3}agree: Owner only \(DEC007, provisional\), by Maria Soto\n/);
  }
});

test('who answered is looked for in the rows as whole words: a name inside another word is not it, an accent is no difference', () => {
  const p = asking();
  answer(p, { by: { OWNER: 'Al', LEGAL: 'María-José Peña (counsel)' }, 'G-005': ['agree'], 'DEC008@LEGAL': ['agree'] });
  p.append(LOG,
    '| DEC010 | Deleting a shared note: owner only, final (G-005) | owner, editors | owner only | agreed after the retrieval review | SPEC §5.2 |',
    '| DEC011 | Recovery window: 30 days — supersedes DEC008 | 7, 30, 90 days | 30 days | Maria-Jose Pena, answered in writing | SPEC §6 |');
  closeGap(p, 'G-005', 'confirmed', 'Owner only (DEC010)');
  const r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /⚠ G-005 {3}agree, by Al — specs\/GAPS\.md has it `confirmed` \(DEC010\), and no decision row that it cites or that names it says Al: is this answer the one that was recorded\?\n/);
  // Every word of the name as it was written, in any order; what stands in brackets after it, and a date, aside.
  assert.deepEqual([
    ['superseded: until legal confirms', 'Legal - Dana Ruiz'], ['answered in writing by Dana Ruiz', 'Legal - Dana Ruiz'], ['answered in writing by Ana Soto', 'Soto, Maria'], ['by Dana', 'Dana Ruiz'], ['answered by nobody in particular', ''],
  ].map(([row, by]) => AG.namedIn(row, by)), Array(5).fill(false));
  assert.deepEqual([
    ['answered in writing by Dana Ruiz (Legal)', 'Legal - Dana Ruiz'], ['answered in writing by Maria Soto', 'Soto, Maria'], ['answered in writing by Maria Soto', 'Maria Soto (counsel) <m@example.org>'], ['by Mar\u00EDa Soto, 2026-12-15', 'Maria Soto, 2026-12-15'],
  ].map(([row, by]) => AG.namedIn(row, by)), Array(4).fill(true));
  assert.match(r.out, /✓ DEC008 \(LEGAL\) {2}agree, by María-José Peña \(counsel\) — recorded: superseded by DEC011\n/);
  // A name written with a role after it is looked for as it was written, and the line says for which words.
  const q = asking();
  answer(q, { by: { LEGAL: 'Dana Ruiz, General Counsel' }, 'DEC008@LEGAL': ['agree'] });
  q.append(LOG, '| DEC010 | Recovery window: 30 days — supersedes DEC008 | 7, 30, 90 days | 30 days | Dana Ruiz, answered in writing | SPEC §6 |');
  assert.match(q.sdd('agenda', '--answers').out, /⚠ DEC008 \(LEGAL\) {2}agree, by Dana Ruiz, General Counsel — superseded by DEC010, and no row that does says Dana Ruiz, General Counsel: is this answer the one that was recorded\?\n/);
  q.append(LOG, '| DEC011 | Recovery window: 30 days, as answered — supersedes DEC010 | 7, 30, 90 days | 30 days | Dana Ruiz (General Counsel), answered in writing | SPEC §6 |');
  assert.match(q.sdd('agenda', '--answers').out, /✓ DEC008 \(LEGAL\) {2}agree, by Dana Ruiz, General Counsel — recorded: superseded by DEC011\n/);
});

test('a copy kept elsewhere is named after --answers', () => {
  const p = asking();
  const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-agenda-')), 'from Dana.md');
  scratch.push(path.dirname(outside));
  fs.writeFileSync(outside, fill(p.read(AGENDA), { by: { LEGAL: DANA }, 'DEC008@LEGAL': ['agree'] }));
  let r = p.sdd('agenda', '--answers', outside);
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.startsWith(`Answers in ${outside}, last saved `), r.out);
  assert.match(r.out, /✓ DEC008 \(LEGAL\) {2}agree: 30 days, by Dana Ruiz \(counsel\)/);
  // The project's own file holds no answer: nothing waits there, whatever a copy elsewhere says.
  assert.doesNotMatch(p.sdd('check', '--contracts').out, /agenda/);
  r = p.sdd('agenda', '--answers', 'specs/logs');
  assert.equal(r.code, 2);
  assert.match(r.out, /^agenda --answers: not a file: specs\/logs\n$/);
  r = p.sdd('agenda', '--answers', 'specs/logs/nobody.md');
  assert.equal(r.code, 2);
  assert.match(r.out, /^agenda --answers: no such file: specs\/logs\/nobody\.md\n$/);
  fs.rmSync(p.at(AGENDA));
  r = p.sdd('agenda', '--answers');
  assert.equal(r.code, 2);
  assert.match(r.out, /^agenda --answers: no specs\/logs\/agenda\.md \(`sdd\.cjs agenda --write` writes it; an answered copy kept elsewhere is named after --answers\)\n$/);
});

// ---------- nothing written down is forgotten ----------

test('check warns, readiness and the dashboard count, and Stage 04 waits while a written answer is not recorded', () => {
  const p = asking();
  p.state({ lastCompletedStep: 3, stepName: '03_hardening' });
  const gates = () => gatesOf(p);
  const unasked = gates();
  // A form nobody wrote in says nothing anywhere.
  assert.doesNotMatch(p.sdd('check', '--contracts').out, /agenda/);
  assert.doesNotMatch(p.sdd('readiness').out, /answers:/);
  assert.equal(JSON.parse(p.sdd('dashboard', '--json').out).answers, null);
  assert.ok(!unasked.some(l => /agenda/.test(l)));

  // A remark typed outside every question is no answer, and is not passed over in silence.
  const pristine = p.read(AGENDA);
  p.write(AGENDA, pristine.replace('\nAnswered by:\n', '\nAnswered by:\n\nNone of these can be decided before the board meets.\n'));
  assert.ok(gates().includes('  ✓ specs/logs/agenda.md: no written answer is left unrecorded (0 recorded; 1 line(s) typed outside any question)'), gates().join('\n'));
  assert.match(p.sdd('readiness').out, /\n {2}answers: {2}specs\/logs\/agenda\.md holds 1 line\(s\) typed outside any question — `sdd\.cjs agenda --answers`\n/);
  assert.deepEqual(JSON.parse(p.sdd('dashboard', '--json').out).answers, { file: AGENDA, toRecord: 0, toTakeBack: 0, recorded: 0, apart: 0, outside: 1 });
  p.write(AGENDA, pristine);

  answer(p, { by: { OWNER: MARIA, LEGAL: DANA }, 'G-005': ['agree'], 'G-006': ['other', 'TBD'], 'DEC008@LEGAL': ['other', '14 days'] });
  let check = p.sdd('check', '--contracts');
  assert.equal(check.code, 0, check.out);
  assert.match(check.out, /\n {2}⚠ specs\/logs\/agenda\.md: 2 written answer\(s\) not recorded yet \(G-005, DEC008\), 1 to take back to whoever wrote it \(G-006\) — `sdd\.cjs agenda --answers` says what each becomes\n {2}→ PASS \(1 warning\(s\)\)\n/);
  const ready = p.sdd('readiness').out;
  assert.match(ready, /\n {2}answers: {2}specs\/logs\/agenda\.md holds 2 written answer\(s\) to record and 1 to take back to whoever wrote them — `sdd\.cjs agenda --answers`\n/);
  assert.match(ready, /✗ specs\/logs\/agenda\.md: 2 written answer\(s\) not recorded as written \(G-005, DEC008\) — record each, or take it back to its author \(`sdd\.cjs agenda --answers` says which\)/);
  assert.deepEqual(JSON.parse(p.sdd('dashboard', '--json').out).answers, { file: AGENDA, toRecord: 2, toTakeBack: 1, recorded: 0, apart: 0, outside: 0 });
  assert.ok(!p.has('specs/logs/dashboard.html'), 'the JSON form writes no page');
  let now = gates();
  assert.equal(now.length, unasked.length + 1, 'one more line of the Stage 04 gate, and only where an answered agenda is on file');
  assert.ok(now.includes('  ✗ specs/logs/agenda.md: 2 written answer(s) not recorded as written (G-005, DEC008) — record each, or take it back to its author (`sdd.cjs agenda --answers` says which)'), now.join('\n'));
  // The page a freeze is approved from lists that gate with the others.
  assert.equal(p.sdd('preview').code, 0);
  assert.match(p.read('specs/logs/freeze-preview.html'), /2 written answer\(s\) not recorded as written \(G-005, DEC008\)/);

  // A working assumption does not hold a freeze back by itself: its written answer does, until a row records it.
  p.append(LOG,
    '| DEC010 | Deleting a shared note: owner only — supersedes DEC007 (G-005) | owner, editors | owner only | Maria Soto, answered in writing | SPEC §5.2 |',
    '| DEC011 | Recovery window: 14 days — supersedes DEC008 | 7, 14, 30 days | 14 days | Dana Ruiz, answered in writing | SPEC §6 |');
  closeGap(p, 'G-005', 'confirmed', 'Owner only (DEC010)');
  now = gates();
  assert.ok(now.includes('  ✓ specs/logs/agenda.md: no written answer is left unrecorded (2 recorded; 1 could not be used as written: G-006)'), now.join('\n'));
  check = p.sdd('check', '--contracts');
  assert.match(check.out, /⚠ specs\/logs\/agenda\.md: 1 to take back to whoever wrote it \(G-006\) — /);
  assert.deepEqual(JSON.parse(p.sdd('dashboard', '--json').out).answers, { file: AGENDA, toRecord: 0, toTakeBack: 1, recorded: 2, apart: 0, outside: 0 });
  assert.equal(p.sdd('dashboard').code, 0);
  assert.match(p.read('specs/logs/dashboard.html'), /Written answers in <code>specs\/logs\/agenda\.md<\/code>: 0 to record, 1 to take back to whoever wrote them, 2 recorded/);

  // Recorded otherwise than written: the owner said "later", and the gap was closed as built.
  answer(p, { by: { OWNER: MARIA }, 'G-009': ['later'] }, 'specs/logs/second.md');
  p.write(AGENDA, p.read('specs/logs/second.md'));
  closeGap(p, 'G-009', 'confirmed', 'No: 422');
  now = gates();
  assert.ok(now.some(l => l.startsWith('  ✗ specs/logs/agenda.md: 1 written answer(s) not recorded as written (G-009)')), now.join('\n'));

  // Something under that name that cannot be read is not the same as no file: `check` says so and goes on, and
  // Stage 04 does not pass on it.
  fs.rmSync(p.at(AGENDA));
  fs.mkdirSync(p.at(AGENDA));
  check = p.sdd('check', '--contracts');
  assert.equal(check.code, 0, check.out);
  assert.match(check.out, /⚠ specs\/logs\/agenda\.md cannot be read \(EISDIR[^\n]*\): whether it holds a written answer is not known\n/);
  now = gates();
  assert.ok(now.some(l => /^ {2}✗ specs\/logs\/agenda\.md cannot be read \(EISDIR[^\n]*\): whether it holds a written answer is not known — a file that is no agenda does not belong under that name$/.test(l)), now.join('\n'));
  assert.match(p.sdd('readiness').out, /\n {2}answers: {2}specs\/logs\/agenda\.md cannot be read \(EISDIR/);
  const board = JSON.parse(p.sdd('dashboard', '--json').out).answers;
  assert.equal(board.file, AGENDA);
  assert.match(board.error, /^EISDIR/);
  assert.equal(p.sdd('dashboard').code, 0);
  assert.match(p.read('specs/logs/dashboard.html'), /<code>specs\/logs\/agenda\.md<\/code> cannot be read \(EISDIR/);
  for (const flag of ['--answers', '--write']) {
    const r = p.sdd('agenda', flag);
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, flag === '--write' ? /^agenda --write: specs\/logs\/agenda\.md is not a file\n$/ : /^agenda --answers: not a file: specs\/logs\/agenda\.md\n$/);
  }
});
