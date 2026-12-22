#!/usr/bin/env node
'use strict';
/**
 * agenda.cjs — the questions only people outside the agent can answer, as a form they can answer in one sitting.
 *
 * `sdd.cjs agenda` writes the form from the open policy gaps of specs/GAPS.md and the [PENDING-<ROLE>] rows of
 * specs/DECISION_LOG.md. A person writes their answers into a copy of it, and `sdd.cjs agenda --answers` reads that
 * copy back. This module holds what is the same whichever project it is: the text of the form, how an answered copy
 * is read, and when an answer is complete. What an answer becomes (a decision row, a spec edit) is the agent's work;
 * whether it was recorded is read from the registers by sdd.cjs.
 *
 * An answer is one box out of two or three, with an x in it, and the words after `other:` where the answer is
 * another rule. The reader never interprets prose: an answer it cannot take as written is not complete, and goes
 * back to its author. Nor does it drop any: what a person typed is read where it stands, or is said to belong to no
 * question. Where the two pull apart (a line that may be a box somebody mistyped, or may be words of the rule), the
 * answer goes back: a question asked twice costs a message, a decision nobody made costs a build.
 *
 * What the tool wrote is told from what a person typed by the text itself, not by its shape: a question carries a
 * ref that is read off the lines above its boxes, and the head of the form is followed line by line. Shape is the
 * last resort, where nothing better is left (a copy that lost its refs or its parts).
 *
 * Zero dependencies (Node.js >= 18). No file is read or written here: text in, data out.
 */
const crypto = require('crypto');

/** Who the open policy questions are for. No `[PENDING-<ROLE>]` tag can name it: a role is capitals without a blank. */
const OWNER = 'product owner';
const AGREE = 'agree';
const OTHER = 'other';
const LATER = 'later';

/**
 * What the form says beside a box. A copy written by an earlier pipeline may say it in other words: when a wording
 * changes, the old one stays in its list, or every such copy reads as "something was added to the box". The same
 * goes for the boxes a question has: a copy written without one of them reads as "a line of the form was removed".
 */
const GLOSS = {
  gap: { [AGREE]: ['it stays as shown'], [LATER]: ['leave it out of this slice'] },
  decision: { [AGREE]: ['the assumption stands'] },
};
/** The last heading of the form: what a person types after their last answer belongs to no question. */
const END = 'End of the questions';
/** What the form says in a part that asks nothing. */
const NONE = 'none';
const NONE_PENDING = 'none: no decision carries a `[PENDING-<ROLE>]` tag that a later row has not superseded';
/** The labels of what a question shows, and which of them a question of each kind has, in the order the form writes them. */
const SHOWS = { question: 'Question', meanwhile: 'Until decided, the prototype does', assumption: 'Working assumption', choice: 'Choice so far', options: 'Options considered', why: 'Why so far' };
const LABELS = { gap: [SHOWS.question, SHOWS.meanwhile], decision: [SHOWS.assumption, SHOWS.choice, SHOWS.options, SHOWS.why] };

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const oneLine = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
/** `s` without the characters of `drop` at its end, and at both ends (loops: a pattern that ends in `+$` is tried again from every character of a long run). */
const rtrim = (s, drop) => { let e = s.length; while (e > 0 && drop.includes(s[e - 1])) e--; return e === s.length ? s : s.slice(0, e); };
const trimOf = (s, drop) => { let a = 0; while (a < s.length && drop.includes(s[a])) a++; return rtrim(a ? s.slice(a) : s, drop); };

/**
 * Text as it is compared: what an editor, a mail program or a markdown preview changes on the way (line breaks,
 * emphasis marks, typographic quotes and dashes, two hyphens drawn as one dash, letter case) is not a difference.
 */
const squash = s => String(s == null ? '' : s).normalize('NFKC').toLowerCase()
  .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
  .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
  .replace(/[\u2010-\u2015\u2212]/g, '-')
  .replace(/[*_`\\]/g, '')
  .replace(/\s+/g, '')
  .replace(/-{2,}/g, '-');

/** Words alone, for telling a phrase that answers nothing from a rule. */
const bare = s => String(s == null ? '' : s).toLowerCase().replace(/['\u2019]/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

/**
 * Whether `text` holds `words` as whole words in that order; accents, letter case and punctuation aside. A `.` or
 * `,` between two digits belongs to the number: "1,500 notes" does not hold "500 notes".
 */
const plain = s => String(s == null ? '' : s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/['\u2019]/g, '')
  .replace(/[^\p{L}\p{N}\s]/gu, (c, i, all) => ((c === '.' || c === ',') && /\d/.test(all[i - 1] || '') && /\d/.test(all[i + 1] || '') ? c : ' '))
  .replace(/\s+/g, ' ').trim();
const holdsWords = (text, words) => { const w = plain(words); return !!w && ` ${plain(text)} `.includes(` ${w} `); };

/**
 * Whether a cell is these words and nothing else: as `squash` compares, quotes around the whole and a full stop at
 * its end aside. "30 days for free plans, 90 for paid" is not "30 days", and neither is "not 30 days".
 */
const isJust = (cell, words) => { const core = s => rtrim(trimOf(squash(s), '"\''), '.'); const w = core(words); return !!w && core(cell) === w; };

/**
 * Whether `text` names who answered: every word of the name as they wrote it, as whole words, in any order. What
 * stands in brackets after the name (a role, an address) and a date are not asked for. "Legal - Dana Ruiz" is not
 * named by a row that says "until legal confirms", nor "Soto, Maria" by one that names Ana Soto. `nameSought`: the
 * name as a row is searched for it, which is how a message says it.
 */
const nameSought = by => rtrim(oneLine(String(by == null ? '' : by).replace(/[(<[].*$/, '')), ' ,;:-');
const namedIn = (text, by) => {
  const words = plain(nameSought(by)).split(' ').filter(w => /\p{L}/u.test(w));
  return words.length > 0 && words.every(w => holdsWords(text, w));
};

/**
 * Ties a block of the form to the wording it was written with: the id, who it is for, and the lines above its boxes
 * as they are compared. It is read off the text of the block itself, so a copy can be held to it whatever the
 * registers hold by then: the same lines give the same ref, and a line somebody typed among them gives another.
 */
const refFor = (kind, id, role, text) => sha(JSON.stringify([kind, id, role, squash(text)])).slice(0, 8);
function refOf(kind, id, role, shown) {
  return refFor(kind, id, role, questionLines({ shown }).join('\n'));
}

/** Whether what is shown is something to agree with: words, and not a placeholder for them ("TBD", "n/a", a dash). */
const isRule = v => { const w = bare(v); return !!w && !NOT_A_RULE.has(w) && !/\b(?:TBD|TODO|FIXME)\b/.test(String(v)); };

/** An open policy row of specs/GAPS.md (keys as sdd.cjs reads them: id, gap, 'draft assumption') as a question. */
function gapItem(gap) {
  const shown = [[SHOWS.question, oneLine(gap.gap)], [SHOWS.meanwhile, oneLine(gap['draft assumption'])]];
  // Nothing provisional is shown, or a placeholder for it: there is nothing to agree with, and the form offers no such box.
  return { id: gap.id, kind: 'gap', role: OWNER, shown, agreeable: isRule(shown[1][1]), keys: [AGREE, OTHER, LATER], ref: refOf('gap', gap.id, OWNER, shown) };
}

/**
 * A [PENDING-<ROLE>] row of specs/DECISION_LOG.md (its cells: decision, options, choice, rationale) as a question
 * for that role. The tags are the pipeline's own marks: the person reads the assumption without them.
 */
function decisionItem(entry, role) {
  const shown = [[SHOWS.assumption, oneLine(String(entry.decision || '').replace(/\[PENDING-[A-Z][A-Z0-9-]*\]/g, ' '))], [SHOWS.choice, oneLine(entry.choice)], [SHOWS.options, oneLine(entry.options)], [SHOWS.why, oneLine(entry.rationale)]];
  return { id: entry.id, kind: 'decision', role, shown, agreeable: isRule(shown[1][1] || shown[0][1]), keys: [AGREE, OTHER], ref: refOf('decision', entry.id, role, shown) };
}

/** What `agree` keeps: the provisional answer of a gap, the choice (or, where the row has none, the text) of a working assumption. */
const stands = item => (item.kind === 'gap' ? item.shown[1][1] : item.shown[1][1] || item.shown[0][1]);

const offered = item => item.keys.filter(k => k !== AGREE || item.agreeable);

// ========== The form ==========

/** The part of a block above its boxes: what the person is shown, one value to a paragraph. */
function questionLines(item) {
  const out = [];
  for (const [label, value] of item.shown) if (value) out.push(`**${label}:** ${value}`, '');
  return out;
}

function blockLines(item) {
  return [
    `### ${item.id} (ref ${item.ref})`, '',
    ...questionLines(item),
    ...offered(item).map(k => (k === OTHER ? '- [ ] other:' : `- [ ] ${k} (${GLOSS[item.kind][k][0]})`)),
    '', 'Why:', '',
  ];
}

const sectionTitle = (role, n) => (role === OWNER ? `## Open policy questions for the product owner (${n})` : `## Working assumptions pending ${role} (${n})`);
/** Whose part of the file a heading opens: a role's, the product owner's, or nobody's. */
const roleOfPart = title => (String(title || '').match(/\bpending\s+([A-Z][A-Z0-9-]*)/) || [])[1] || (/^\W*open policy questions\b/i.test(String(title || '')) ? OWNER : null);

/**
 * The last line of a form: two short hashes of the text as the tool wrote it, the whole of it and the part above
 * the first question. A copy that still carries them and still matches was written in by nobody. Line endings, a
 * byte-order mark and blanks at the end of a line are what an editor changes by saving: they are no difference.
 */
const SEAL = /\n<!-- as written: ([0-9a-f]{12}) ([0-9a-f]{12}) -->$/;
const settled = text => rtrim(String(text == null ? '' : text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n').map(l => rtrim(l, ' \t')).join('\n'), '\n');
/** The text above the first part of the form: up to the first heading the form itself writes for one. */
const above = body => {
  const lines = body.split('\n');
  const at = lines.findIndex(l => (structure(l) || {}).part);
  return at < 0 ? body : `${lines.slice(0, at).join('\n')}\n`;
};
const stamp = s => sha(s).slice(0, 12);

/**
 * A copy of the form against the text the tool wrote: { sealed, whole, top }. `sealed`: it carries the last line of
 * a form. `whole`: nothing in it was changed. `top`: nothing above its first part was (what is typed there is in no
 * question, and no answer can claim it).
 */
function asWritten(text) {
  const t = settled(text);
  const m = t.match(SEAL);
  if (!m) return { sealed: false, whole: false, top: false };
  const body = t.slice(0, m.index);
  return { sealed: true, whole: stamp(body) === m[1], top: stamp(above(body)) === m[2] };
}

const TITLE = '# Agenda — questions for people outside the pipeline';
const WRITTEN_BY = 'Written by `sdd.cjs agenda` on';

/** What the tool writes above the first part. `count`: the questions asked; `later`: a policy question is among them (only those have that box). */
function headLines({ date, count, sources, command, file, later }) {
  const out = [TITLE, '', `${WRITTEN_BY} ${date} from ${sources}: ${count} question(s). Each one shows what the product does while it is open.`, ''];
  if (count) {
    out.push(
      'By default each question is asked on its own, with the product on screen. To answer here instead, in one sitting:', '',
      '1. Write your name after `Answered by:` in your part of this file.',
      '2. Under a question, put an `x` in one box: `[x]`.',
      '   - `agree`: what is shown stays, and becomes the rule.',
      '   - `other`: write the rule after `other:`, complete and exact, with the number where a number is meant. It is built as written.',
      ...(later ? ['   - `later`: it is left out of this slice.'] : []),
      '3. Leave the boxes of a question empty to decide it with the product in front of you: it stays open and is asked again.',
      '4. `Why:` is optional, and is kept with the decision.',
      '5. Change nothing else. Save the file as plain text and give it back.', '',
      'An answer is taken as written and never completed for you: one that leaves something open (two boxes, a rule with no `x` in its box, a condition added to `agree`, "about 10") comes back to you.', '',
      `For whoever runs the project: \`${command}\` checks an answered copy and says what each answer becomes (without a file: ${file}).`, '',
    );
  }
  return out;
}

/**
 * The agenda as text. `items`: the questions, gaps first. `date`: the day it is written. `sources`: where the
 * questions come from, in words. `command`: how an answered copy is checked. `file`: the copy that command reads
 * when it is given none.
 */
function render({ date, items, sources, command, file }) {
  const gaps = items.filter(i => i.kind === 'gap');
  const roles = [...new Set(items.filter(i => i.kind === 'decision').map(i => i.role))].sort();
  const out = headLines({ date, count: items.length, sources, command, file, later: gaps.length > 0 });
  const section = (role, list) => {
    out.push(sectionTitle(role, list.length), '');
    if (!list.length) { out.push(NONE, ''); return; }
    out.push('Answered by:', '');
    for (const item of list) out.push(...blockLines(item));
  };
  section(OWNER, gaps);
  for (const role of roles) section(role, items.filter(i => i.kind === 'decision' && i.role === role));
  if (!roles.length) out.push('## Working assumptions pending a role (0)', '', NONE_PENDING, '');
  if (items.length) out.push(`## ${END}`, '', 'Nothing below this line is read.', '');
  const body = settled(out.join('\n'));
  return `${body}\n<!-- as written: ${stamp(body)} ${stamp(above(body))} -->\n`;
}

/**
 * A line as it is followed against the text the tool wrote: `squash`, without the marks a program changes at the
 * start of a line (the `#` of a heading, the sign of a list item), and with every number as one sign that no text
 * holds: another date or count is no difference, and a line of digits somebody typed is no line of the form.
 */
const DIGITS = '\u0001';
const LIST_SIGN = /^\s*(?:[+\u2022\u00B7\u2023\u25E6\u25AA\u25CF\u25CB]|o(?=\s))\s+/;
const DASH_SIGN = /^\s*[-\u2013\u2014]\s+/;
const unheaded = s => String(s).replace(/^\s{0,3}#{1,6}[ \t]+/, '');
const followed = s => squash(unheaded(s).replace(LIST_SIGN, '')).replace(/\d+/g, DIGITS);
/** The same without a dash the line starts with: the sign of a list item, unless the line goes on a text that holds a dash there. */
const undashed = s => followed(unheaded(s).replace(DASH_SIGN, ''));

/**
 * The lines of `lines` ([{ line, text }]) that are not the text of `written` (the lines the tool writes there, in
 * order). The text is followed where it goes on, so a line a mail program wrapped is still the form's. A line that
 * does not go on there may start a line of the form afresh (the one that was begun, a later one where lines are
 * gone, an earlier one where the text was pasted twice); it is the form's once that line is whole. What was begun
 * and never ended was typed, or was cut: either way a person reads it.
 */
function notWritten(lines, written) {
  const flats = written.map(undashed).filter(Boolean);
  const starts = [];
  let whole = '';
  for (const f of flats) { starts.push(whole.length); whole += f; }
  const ends = new Set(starts.map((s, k) => s + flats[k].length));
  const typed = [];
  let at = 0;
  let cur = 0; // the line of `written` the text stands in, or the next one where it stands between two
  let begun = [];
  for (const t of lines) {
    const forms = [followed(t.text), undashed(t.text)].filter((f, k, all) => f && all.indexOf(f) === k);
    if (!forms.length) continue;
    let from = -1;
    let line = cur;
    let s = '';
    for (const f of forms) if (from < 0 && whole.startsWith(f, at)) { from = at; s = f; }
    if (from < 0) {
      for (const f of forms) for (let n = 0; n < starts.length && from < 0; n++) { const k = (cur + n) % starts.length; if (whole.startsWith(f, starts[k])) { from = starts[k]; line = k; s = f; } }
      if (from < 0) { typed.push(t); continue; }
      typed.push(...begun);
      begun = [];
    }
    at = from + s.length;
    cur = 0;
    while (cur < starts.length && starts[cur] + flats[cur].length <= at) cur++;
    // Whole lines are the form's. What stands in a line that is not whole yet waits for the rest of it.
    if (ends.has(at)) begun = []; else if (cur !== line) begun = [t]; else begun.push(t);
  }
  typed.push(...begun);
  return typed.sort((a, b) => a.line - b.line);
}

/**
 * The lines above the first part of a copy that the tool did not write. `top`: as `parse` gives it; `sources`,
 * `command`, `file`: as the form was rendered with. A copy another version of the tool wrote may show lines of its
 * own head here: a likelihood, for a person to read.
 */
function typedOnTop(top, { sources, command, file }) {
  return notWritten(top, headLines({ date: '0000-00-00', count: 1, sources, command, file, later: true }));
}

// ========== An answered copy ==========

const HEADING = /^\s{0,3}(#{1,6})[ \t]+(.*)$/;
/** The text of a heading, without the closing `#` marks some editors add. */
function headingTitle(rest) {
  const t = rest.trim();
  const e = rtrim(t, '#').length;
  return e < t.length && e > 0 && /\s/.test(t[e - 1]) ? t.slice(0, e).trim() : t;
}
/** A heading of the form as a program hands it back that puts it in emphasis, with or without its `#` marks. */
const unmarked = raw => raw.trim().replace(/^(?:\*\*|__|\*|_)/, '').replace(/(?:\*\*|__|\*|_)$/, '').trim();
/** An id as the registers shape one, and the ref the form writes beside the id of a question. */
const ID = /^(?:G[0-9A-Za-z]*-[0-9A-Za-z]+|DEC\d+)$/;
const REF_TAIL = /\(\s*ref(?:\s*:)?\s*([0-9a-fA-F]{8})\s*\)$/;
const REF_MID = /\(\s*ref(?:\s*:)?\s*([0-9a-fA-F]{8})\s*\)(.*)$/;
/** The heading of a part as the form writes it: its words, then the count of its questions; [1] the count, [2] what follows. */
const PART_HEAD = /^(?:open policy questions for the product owner|working assumptions pending\s+(?:a role|[^\s(]+))\s*(?:\(\s*(\d+)\s*\))?\s*(.*)$/i;
const END_FLAT = squash(END);
const RULE = /^\s*(?:[-*_]\s*){3,}$/;
/** The last line of a form, wherever a copy left it: the tool's own, and nobody's remark. */
const SEAL_LINE = /^\s*<!-- as written: [0-9a-f]{12} [0-9a-f]{12} -->\s*$/;

const isDecisionId = id => /^DEC\d+$/.test(id);

/**
 * What a line is in the structure of the form: { block: [, id, ref, words added to the heading] }, { part: title,
 * more: words added to it }, { top: true }, { end: true }, or null: text. Only the headings the form itself writes
 * count. A line somebody typed that happens to start with `#` ("# of days: 14") is text, and is read where it stands.
 */
function structure(raw) {
  const h = raw.match(HEADING);
  const title = unmarked(h ? headingTitle(h[2]) : raw);
  const tail = title.match(REF_TAIL) || (h ? title.match(REF_MID) : null);
  let id = rtrim(tail ? title.slice(0, tail.index) : title, ' \t');
  let more = tail && tail[2] ? tail[2].trim() : '';
  // Under its `#` marks, words somebody added before or after the ref leave the heading what it was: the question
  // is still that one, and the words are theirs.
  if (h && tail) {
    const cut = id.search(/\s/);
    if (cut > 0) { more = oneLine(`${id.slice(cut)} ${more}`); id = id.slice(0, cut); }
  }
  // A question: under its `#` marks, an id with its ref beside it (whatever the id looks like: the form wrote it),
  // or an id of the registers' shape alone. Without the marks a line opens a question only with both, and with
  // nothing else on it: an id alone may be a line of an answer.
  if (id && (tail ? h || !/\s/.test(id) : h && ID.test(id))) return { block: [title, id, tail ? tail[1] : undefined, more] };
  if (title.length < 80 && squash(title) === END_FLAT) return { end: true };
  const part = title.match(PART_HEAD);
  if (part && (h || (part[1] !== undefined && !part[2]))) return { part: title, more: part[2].trim() };
  if (h && h[1].length === 1 && /^agenda\b/i.test(title)) return { top: true };
  return null;
}

/**
 * A line without the marks a mail program quoted it with, at most `depth` of them: { text, marks, touching }.
 * `spaced`: a mark counts only where a blank, another mark or the end of the line follows it, so a `>` that touches
 * what comes after it (">= 30 days") stays. Otherwise every mark counts, and `touching` says that one of those
 * taken off stood against the text: it may have been the first sign of the line.
 */
function unquote(l, depth, spaced) {
  let i = 0;
  while (i < 3 && (l[i] === ' ' || l[i] === '\t')) i++;
  let n = 0;
  let end = 0;
  let touching = false;
  while (n < depth && l[i] === '>') {
    const next = l[i + 1];
    const free = next === undefined || next === ' ' || next === '\t' || next === '>';
    if (spaced && !free) break;
    n++;
    i++;
    if (l[i] === ' ' || l[i] === '\t') i++;
    if (!free) touching = true;
    end = i;
  }
  return n ? { text: l.slice(end), marks: n, touching } : { text: l, marks: 0, touching: false };
}

/** The sign of a list item, as one program or another draws it. */
const BULLET = /^\s*(?:[-*+\u2022\u00B7\u2013\u2014\u2023\u25E6\u25AA\u25CF\u25CB]|o(?=\s))\s*/;
/**
 * A box: brackets with or without a mark between them, or the sign a program draws for one (an empty square, a
 * ticked one, a check mark). A word that is struck through is not the word: such a line is no box of the form.
 */
const BOX = /^\s*(?:(?:[-*+\u2022\u00B7\u2013\u2014\u2023\u25E6\u25AA\u25CF\u25CB]|o(?=\s))\s*)?(?:\[([^\]]*)\]|([\u2610\u25A1\u25FB\u2B1C\u2611\u2612\u2705\u2713\u2714\u25A0\u2717\u2718])\uFE0F?)\s*[_*`]{0,3}(agree|other|later)(?![\p{L}\p{N}])[_*`]{0,3}(.*)$/iu;
const EMPTY_BOX = '\u2610\u25A1\u25FB\u2B1C';
/**
 * A box as a program that drops the brackets hands it back: the line of the form and nothing else. It is read as an
 * empty box, so that a copy nobody wrote in holds no answer; there is no place in it for an x.
 */
const BOXES_BARE = new Map([[squash(`${OTHER}:`), [OTHER, ':']]]);
for (const kind of Object.values(GLOSS)) for (const [key, glosses] of Object.entries(kind)) for (const g of glosses) BOXES_BARE.set(squash(`${key} (${g})`), [key, ` (${g})`]);
/**
 * What counts as an x in a box: the letter (the Cyrillic and the Greek one that look the same, the full-width one,
 * the multiplication sign), a check mark, a ballot cross, a bullet. Anything else between the brackets (`no`, `?`,
 * `-`, a red cross) says something the form has no box for.
 */
const TICK = /^(?:x|\u0445|\u03C7|\u00D7|\u2715|\u2716|\u2713|\u2714|\u2705|\u2611|\u2612|\u221A|\u2717|\u2718|\*|\+|v|y|yes|ok|\u2022|\u25CF|\u25A0)$/i;
const ticks = mark => TICK.test(mark.normalize('NFKC'));
const FIELD = /^\s*(?:[-*+]\s*)?(why|answered by)\s*:(.*)$/i;

/** A box of the form in a line: { key, mark, rest }, or null. Brackets a program escaped (`\[x\]`) are brackets. */
function boxOf(raw) {
  const b = raw.replace(/\\([[\]])/g, '$1').match(BOX);
  if (b) return { key: b[3].toLowerCase(), mark: b[1] !== undefined ? b[1].trim() : EMPTY_BOX.includes(b[2]) ? '' : 'x', rest: b[4] };
  const bared = raw.length < 120 ? BOXES_BARE.get(squash(raw.replace(BULLET, ''))) : null;
  return bared ? { key: bared[0], mark: '', rest: bared[1] } : null;
}

/** The name itself: what stands before a role, an organisation or an address written after it. */
function nameCore(by) {
  const t = oneLine(by);
  const core = oneLine(t.split(/\s*[(,;<\/|]|\s+[-\u2013\u2014]\s+/)[0]);
  return core.length >= 2 ? core : t;
}
/** The words of a text that hold a letter: a date or a number is none. */
const lettered = s => (String(s).match(/\p{L}[\p{L}\p{N}]*/gu) || []).length;
const NAME_WORD = /^(?:[\p{Lu}\p{Lt}\p{Lo}][\p{L}\p{M}'\u2019.-]*|de|del|della|der|den|van|von|da|das|do|dos|la|le|el|al|bin|ibn|di|du|y|e)$/u;
const namelike = t => t.split(' ').every(w => NAME_WORD.test(w));
const DATE = /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/;
/**
 * Whether a line under an empty `Answered by:` reads as a name: a few capitalised words (a role may follow, after a
 * comma or in brackets, and a date) and no sentence. A remark typed there is not taken for who answered. A full
 * stop ends a sentence, or an initial ("Maria S.").
 */
function readsAsName(t) {
  const words = t.split(' ');
  if (words.length > 1 && DATE.test(words[words.length - 1])) words.pop();
  const last = words[words.length - 1] || '';
  if (words.length > 8 || /[!?]$/.test(last) || (last.endsWith('.') && rtrim(last, '.').length > 2)) return false;
  return namelike(nameCore(rtrim(words.join(' '), ',;')));
}
/** What stands after a name label, without the emphasis a program or a person put around it. */
const nameValue = s => trimOf(oneLine(s), '*_`').trim();

/**
 * An answered copy, read: { blocks, loose, top }.
 *   blocks  in file order: { id, ref, line, section: { title } | null, question: [the lines above the boxes],
 *           boxes: [{ key, mark, rest: [its own line, then the lines typed under it], under, gap, doubt }], why,
 *           names: [the names written inside the block], by, partBy, answerer, aboveBy, shared }.
 *           `under`: how many lines were typed under the box; `gap`: where in `rest` the first one after an empty
 *           line stands, or -1; `doubt`: a line under it whose first sign may have been taken for a quoting mark.
 *           `answerer`: the name written in the block, else the name of its part of the file, else (a copy without
 *           its parts) the name before the first question. In such a copy a name under the boxes of a question may
 *           be the name above the next one: `shared` says so of the question it stands in, `aboveBy` of the next.
 *   loose   [{ line, text }]: what stands in a part of the file and in no question
 *   top     [{ line, text }]: what stands above the first part: the head of the form, and whatever was typed there
 *           (`typedOnTop` tells them apart)
 * Nothing is judged here, and nothing after the last heading of the form is read: the form says so.
 */
function parse(text) {
  let lines = String(text == null ? '' : text).replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  // A reply by mail quotes the form: where a line of its structure stands behind `>` marks, every line is read
  // without as many of them as the form has. A `>` beyond those is the line's own ("> 5 MB", where a question was
  // wrapped). Where a blank follows the marks before each heading of the form, a `>` that touches what comes after
  // it (">= 30 days") was typed by the person, and stays; where it does not, there is no telling, and the line says so.
  let depth = 0;
  let spaced = true;
  for (const l of lines) {
    const all = unquote(l, Infinity, false);
    if (!all.marks || !structure(all.text)) continue;
    depth = depth ? Math.min(depth, all.marks) : all.marks;
    if (unquote(l, Infinity, true).marks !== all.marks) spaced = false;
  }
  let touching = [];
  if (depth) {
    const cuts = lines.map(l => unquote(l, depth, spaced));
    if (!spaced) touching = cuts.map(c => c.touching);
    lines = cuts.map(c => c.text);
  }
  const blocks = [];
  const loose = [];
  const top = [];
  const parts = [];
  const file = { by: '', line: 0, text: '' };
  let section = null;
  let block = null;
  let target = null; // where a line that is nothing else belongs: the box or the field written last
  let nameFor = null; // an `Answered by:` line left empty: the name may be on the line under it
  let ended = false;
  const outside = (i, raw) => (section ? loose : top).push({ line: i + 1, text: oneLine(raw) });
  const name = (owner, i, value, shown) => { owner.by = value; if (owner === file) { file.line = i + 1; file.text = shown; } };
  // A line under a box: its text, and what is kept of how it stood there.
  const under = (to, raw, i) => {
    if (!raw.trim()) { to.blank = true; return; }
    // A line of stars or dashes under `other:` may be words of the rule ("**** **** ****"); elsewhere an editor drew it.
    if (RULE.test(raw) && to.key !== OTHER) return;
    if (to.blank && to.gap < 0) to.gap = to.rest.length;
    to.under++;
    if (touching[i] && !to.doubt) to.doubt = oneLine(raw);
    to.rest.push(raw);
  };
  // A `Why:` that turned out to be no label of the form (a box follows it, or another `Why:`): its lines stand
  // where they were typed, under the box above them. The label alone, written twice, is the label.
  const giveBack = () => {
    const held = block.held;
    block.held = null;
    if (!held) return;
    target = held.into;
    if (held.lines.length === 1 && !held.value.trim()) return;
    for (const h of held.lines) under(target, h.raw, h.i);
  };
  lines.forEach((raw, i) => {
    if (ended || SEAL_LINE.test(raw)) return;
    let s = structure(raw);
    if (s && s.top) {
      // The title of the form stands above its first part. Anywhere else such a line was typed, and is read as text.
      if (!section && !blocks.length) { top.push({ line: i + 1, text: oneLine(raw) }); return; }
      s = null;
    }
    if (s) {
      target = null;
      nameFor = null;
      block = null;
      if (s.end) { ended = true; return; }
      if (s.block) {
        block = { id: s.block[1], ref: (s.block[2] || '').toLowerCase(), line: i + 1, section, file, question: [], boxes: [], names: [], late: '', held: null, inAnswer: false };
        blocks.push(block);
        if (section) section.blocks++;
        if (s.block[3]) block.question.push(s.block[3]);
        return;
      }
      section = { title: s.part, by: '', blocks: 0, lines: [] };
      parts.push(section);
      // Words somebody added to the heading of a part: the part is still that one, and the words are theirs.
      if (s.more) loose.push({ line: i + 1, text: oneLine(raw) });
      return;
    }
    const f = raw.match(FIELD);
    const named = f && f[1].toLowerCase() !== 'why';
    if (!block) {
      // Between a heading and the first question under it: the name of whoever answers that part of the file.
      const owner = section || file;
      if (named) {
        const value = nameValue(f[2]);
        nameFor = value ? null : owner;
        if (!value) return;
        // What stands after the label is the name. A sentence there is none, and a name with a sentence after it
        // ("Maria Soto - I agree with all of them") is a name and a line nobody may lose.
        const core = nameCore(value);
        if (lettered(core) > 5 && !namelike(core)) { outside(i, raw); return; }
        const more = lettered(value) - lettered(core) >= 5;
        const who = more ? core : value;
        if (owner.by && squash(owner.by) !== squash(who)) { outside(i, raw); return; } // a second name: said, not chosen between
        name(owner, i, who, oneLine(raw));
        if (more) outside(i, raw);
        return;
      }
      if (!raw.trim() || RULE.test(raw)) return;
      if (nameFor) {
        const to = nameFor;
        nameFor = null;
        const t = nameValue(raw);
        // Under an empty label, a line that reads as a name is the name, unless the part has another one already.
        // Anything else there is a remark.
        if (readsAsName(t) && !(to.by && squash(to.by) !== squash(t))) { name(to, i, t, oneLine(raw)); return; }
      }
      // In no question: the form has no place for it, and no answer can claim it. In a part it waits for the end
      // of the part: one that asks nothing holds a line of the form that says so.
      if (section) section.lines.push({ line: i + 1, text: oneLine(raw) }); else outside(i, raw);
      return;
    }
    // A name written inside one question, wherever it stands in it.
    if (named) {
      const value = nameValue(f[2]);
      if (value) { block.names.push(value); if (block.inAnswer) block.late = value; }
      return;
    }
    const box = boxOf(raw);
    if (box) {
      giveBack();
      block.inAnswer = true;
      target = { key: box.key, mark: box.mark, rest: [box.rest], under: 0, gap: -1, doubt: '', blank: false };
      block.boxes.push(target);
      return;
    }
    // `Why:` is the form's label under the boxes, and the last such line of the question. Above the boxes it is a
    // line of the question ("...recoverable? Why: support gets three tickets a week", where a program wrapped it).
    if (f && block.inAnswer) {
      giveBack();
      block.held = { into: target, value: f[2], lines: [{ raw, i }], rest: [f[2]] };
      target = { why: true };
      return;
    }
    if (!block.inAnswer) { block.question.push(raw); return; }
    if (target.why) {
      block.held.lines.push({ raw, i });
      if (raw.trim() && !RULE.test(raw)) block.held.rest.push(raw);
      return;
    }
    under(target, raw, i);
  });
  // What was typed in a part and in no question. A part that asks nothing holds the line of the form that says so,
  // whole or wrapped; a part that asks something holds no such line, and "none" typed there is somebody's.
  for (const part of parts) {
    if (part.blocks) { for (const t of part.lines) loose.push(t); continue; }
    const typed = [NONE, NONE_PENDING].map(w => notWritten(part.lines, [w])).sort((a, b) => a.length - b.length)[0];
    for (const t of typed) loose.push(t);
  }
  loose.sort((a, b) => a.line - b.line);
  // A name before the first part is the name of a copy without its parts. Where every question stands in a part,
  // each part has its own `Answered by:`, and a name typed above them all is a line in no question.
  if (file.by && blocks.length && blocks.every(x => x.section) && !top.some(t => t.line === file.line)) top.push({ line: file.line, text: file.text });
  top.sort((a, b) => a.line - b.line);
  // A copy without its parts that names more than one person: a name under the boxes of one question may be the
  // name above the next. With one person named in the whole copy there is no doubt whose answers they are.
  const people = new Set(file.by ? [squash(file.by)] : []);
  for (const x of blocks) if (!x.section) for (const n of x.names) people.add(squash(n));
  const several = people.size > 1;
  let carried = '';
  blocks.forEach((x, k) => {
    let why = x.held ? x.held.rest : [];
    if (!x.boxes.length) {
      // No box to stand under: the last `Why:` of the block is read as the form's.
      let at = -1;
      x.question.forEach((l, n) => { const w = l.match(FIELD); if (w && w[1].toLowerCase() === 'why') at = n; });
      if (at >= 0) { why = [x.question[at].match(FIELD)[2]].concat(x.question.slice(at + 1)); x.question = x.question.slice(0, at); }
    }
    x.why = oneLine(why.join(' '));
    const seen = new Set();
    x.names = x.names.filter(n => { const key = squash(n); if (seen.has(key)) return false; seen.add(key); return true; });
    x.by = x.names[0] || '';
    x.partBy = (x.section ? x.section.by : x.file.by) || '';
    x.answerer = x.by || x.partBy;
    const next = blocks[k + 1];
    if (x.section) carried = '';
    x.aboveBy = several && !x.section ? carried : '';
    x.shared = several && !x.section && !!x.late && !!next && !next.section;
    if (!x.section && x.late) carried = x.late;
    x.section = x.section ? { title: x.section.title } : null;
    delete x.file;
    delete x.inAnswer;
    delete x.held;
    delete x.late;
    for (const b of x.boxes) delete b.blank;
  });
  return { blocks, loose, top };
}

/** What stands beside `agree` or `later` beyond what the form put there. */
function beyondGloss(rest, kind, key) {
  let t = oneLine(rest);
  const glosses = ((GLOSS[kind] || {})[key] || []).map(squash);
  const m = t.match(/^\(([^)]*)\)\s*(.*)$/);
  if (m && glosses.includes(squash(m[1]))) t = m[2];
  else if (glosses.includes(squash(t))) t = '';
  // A full stop after the box is nothing. Anything else was put there by somebody: a word, a question mark, a tick.
  return trimOf(t, ' .,;:!');
}

/** The lines of a text as its paragraphs: runs of lines with no empty one between them. */
function paragraphs(lines) {
  const out = [];
  let cur = null;
  for (const l of lines) {
    if (!l.trim()) { cur = null; continue; }
    if (!cur) { cur = []; out.push(cur); }
    cur.push(l);
  }
  return out;
}

/**
 * The paragraphs above the boxes that do not start as the form starts one there: read by shape, where the block
 * cannot be held to its ref. The form writes the labels of its kind of question, each once, in one order, in its
 * own letter case: a second "Question:", a "Why so far:" in a policy question or a "QUESTION:" was typed.
 */
function typedAboveBoxes(question, kind) {
  const labels = (LABELS[kind] || []).map(l => `${l.replace(/\s+/g, '')}:`);
  const out = [];
  let next = 0;
  for (const para of paragraphs(question)) {
    const p = para.join(' ').replace(/[*_`\\]/g, '').replace(/\s+/g, '');
    const at = labels.findIndex((l, k) => k >= next && p.startsWith(l));
    if (at < 0) out.push(oneLine(para[0])); else next = at + 1;
  }
  return out;
}

/**
 * The lines above the boxes that the form did not write, told by the block's own ref (`isForms`: whether a text is
 * the one that ref was read off): the one run of lines without which the rest is that text, as one line. Null where
 * there is no such run (words were added to a line of the form, a line of it is gone, or more than one place was
 * written in), and where the text is too long to try every run of it.
 */
function typedByRef(question, isForms) {
  const lines = question.filter(l => l.trim());
  if (lines.length < 2 || lines.length > 40 || lines.reduce((n, l) => n + l.length, 0) > 20000) return null;
  for (let len = 1; len < lines.length; len++) {
    for (let a = 0; a + len <= lines.length; a++) {
      if (isForms(lines.slice(0, a).concat(lines.slice(a + len)).join('\n'))) return [oneLine(lines.slice(a, a + len).join(' '))];
    }
  }
  return null;
}

/**
 * What stands above the boxes that the question as it is now does not hold: of each paragraph that is not the
 * form's, the line where it stops being so (a line glued under a paragraph of the form is shown, not the paragraph).
 * An empty string where every paragraph is the form's and the whole is not (one is gone, or stands twice).
 */
function strangeAbove(question, item) {
  const known = questionLines(item).filter(Boolean).map(squash);
  const out = [];
  for (const para of paragraphs(question)) {
    const p = squash(para.join('\n'));
    if (!p || known.includes(p)) continue;
    const base = known.filter(k => p.startsWith(k)).sort((a, b) => b.length - a.length)[0] || '';
    let n = 0;
    let shown = para[0];
    if (base) for (const l of para) { if (n >= base.length) { shown = l; break; } n += squash(l).length; }
    out.push(oneLine(shown));
  }
  return out.length ? out : [''];
}

/**
 * A line of the form that ended up in the text after `other:`: a box somebody mistyped ("- [ ] x later", "- [x
 * later", a tick where the brackets were), two boxes on one line, or a line that starts as the form's `Why:` does.
 * Read as words of the rule it would be recorded.
 */
const BOXISH = /^\s*(?::\s*)?(?:[-*+\u2022\u00B7]\s*)?(?:\\?\[[^\]]{0,3}\\?\]?|[\u2610\u25A1\u25FB\u2B1C\u2611\u2612\u2705\u2713\u2714\u25A0\u2717\u2718]\uFE0F?)\s*(?:x\s+)?[_*`~]{0,3}(?:agree|other|later)(?![\p{L}\p{N}])/iu;
const KEYISH = /^\s*(?:[-*+\u2022\u00B7]\s*(?:x\s+)?|x\s+)[_*`~]{0,3}(?:agree|other|later)[_*`~]{0,3}\s*(?:$|[(:])/iu;
const WHYISH = /^\s*(?:[-*+\u2022\u00B7]\s*)?[_*`~]{0,3}why[_*`~]{0,3}\s*:/i;
function formLineIn(box, kind) {
  const glosses = Object.values(GLOSS[kind] || {}).flat().map(squash);
  const hit = box.rest.find((l, i) => BOXISH.test(l) || (i > 0 && (KEYISH.test(l) || WHYISH.test(l))) || glosses.some(g => squash(l).includes(`(${g})`)));
  return hit === undefined ? '' : oneLine(hit);
}

/**
 * The words after `other:` that answer nothing, as `bare` leaves them. Short English lists, and a floor: what they
 * miss is read by whoever records the answer, who is held to the same rule (what is no rule goes back to its author).
 */
const NOT_A_RULE = new Set(['tbd', 'todo', 'na', 'n a', 'not applicable', 'none yet', 'not sure', 'unsure', 'dont know', 'do not know', 'i dont know', 'dont know yet', 'idk', 'no idea', 'undecided', 'not decided', 'not decided yet', 'either', 'either one', 'either way', 'either is fine', 'both are fine', 'whatever', 'whatever works', 'whatever you think', 'whatever you prefer', 'no preference', 'no opinion', 'dont care', 'i dont care', 'doesnt matter', 'does not matter', 'up to you', 'you decide', 'you choose', 'you pick', 'you tell me', 'your call', 'your choice', 'as you wish', 'as you see fit', 'maybe', 'depends', 'it depends', 'ask me', 'lets discuss', 'to discuss', 'to be discussed', 'to be decided', 'to be defined']);
/**
 * An answer that is nothing but a pointer to where the rule would be ("see above", "same as G-005", "per my email").
 * A unit is no pointer ("per note"): the nouns need their article, except after "see".
 */
const POINTS_ELSEWHERE = /^(?:above|below|ditto|idem|same|(?:see|as|same as|like|per|as per|refer to|cf) (?:above|below|before|earlier|discussed|agreed|usual|attached|(?:question|answer|item|point|number|no) ?\d+|g\d* ?\d+|dec ?\d+)|(?:see|refer to|cf) (?:(?:my|our|the|your) )?(?:e ?mail|mail|message|notes?|call|meeting|thread|chat)|(?:as|per|as per|like) (?:my|our|the|your) (?:e ?mail|mail|message|notes?|call|meeting|thread|chat))$/;
const SAYS_AGREE = new Set(['agree', 'agreed', 'i agree', 'ok', 'okay', 'fine', 'as shown', 'as is', 'keep', 'keep it', 'keep as is', 'good', 'correct', 'right']);
const SAYS_LATER = new Set(['later', 'not now', 'next slice', 'defer', 'deferred', 'postpone', 'postponed']);
/** One word that is a rule under one question and none under another: its author says which, before it is recorded. */
const ONE_WORD = new Set(['yes', 'no', 'y', 'n', 'true', 'false', 'any', 'all', 'both', 'none', 'neither', 'pending', 'open', 'unknown']);
/** Words of someone who has not decided yet. A likelihood: they can stand in a rule ("a viewer might not see it"). */
const UNSURE = /\b(?:probably|maybe|perhaps|possibly|presumably|i think|i guess|i suppose|i believe|not sure|unsure|for now|tentatively|might|if possible|ideally)\b/i;
/** How a reason starts when it is a condition on the box that was ticked. A likelihood. */
const CONDITION = /^(?:but|except|unless|however|provided|as long as|only (?:if|for|when|while|where|until))\b/i;
/**
 * What stands after `Answered by:` and names nobody, as `bare` leaves it (a pointer does not either: "see above",
 * "same as above"). A short English list, and a floor: whoever records the answer reads the name.
 */
const NOT_A_NAME = new Set(['', 'name', 'your name', 'yourname', 'your name here', 'name here', 'full name', 'me', 'myself', 'i', 'us', 'we', 'tbd', 'tba', 'todo', 'na', 'n a', 'none', 'nobody', 'no one', 'noone', 'unknown', 'anonymous', 'anon', 'someone', 'somebody', 'everyone', 'all', 'all of us', 'the team', 'team', 'the undersigned', 'undersigned', 'x', 'xx', 'xxx', 'yes', 'no', 'ok', 'okay', 'agree', 'agreed', 'other', 'later']);

const quoted = (s, n = 120) => `"${s.length > n ? `${s.slice(0, n - 1)}…` : s}"`;

/**
 * One block of an answered copy against the question as it stands now (`item`; null when it is no longer on the
 * agenda, and then only what the block itself shows is judged).
 *
 * Returns { answered, complete, changed, choice, text, why, by, problems, notes }:
 *   answered  something was written, ticked or changed in the block
 *   changed   the block answers a wording that is not the current one (nothing else is judged then)
 *   complete  answered, to the current wording, and it can be recorded as written
 *   problems  why it cannot (certain: read off the form); notes: what a person should look at (a likelihood)
 * `hedges`: [[RegExp, what it is called]]: the wording a spec is not allowed, tried on the words after `other:`.
 */
function judge(block, item, opts) {
  const hedges = (opts && opts.hedges) || [];
  const kind = item ? item.kind : isDecisionId(block.id) ? 'decision' : 'gap';
  const said = b => oneLine(b.rest.join(' '));
  const ticked = block.boxes.filter(b => ticks(b.mark));
  const odd = block.boxes.filter(b => b.mark !== '' && !ticks(b.mark));
  const others = block.boxes.filter(b => b.key === OTHER);
  // The colon between `other` and the rule is the form's, and so is a dash set apart by a blank; a sign is the rule's ("-5").
  const text = oneLine(others.map(b => said(b).replace(/^(?::|[-\u2013\u2014](?=\s))?\s*/, '')).join(' '));
  const added = block.boxes.filter(b => b.key !== OTHER).map(b => ({ key: b.key, extra: beyondGloss(said(b), kind, b.key) })).filter(x => x.extra);
  const out = { answered: false, complete: false, changed: false, choice: null, text, why: block.why, by: block.answerer, problems: [], notes: [] };
  // A name typed inside a question is something written in it, whatever else is.
  const marks = ticked.length > 0 || odd.length > 0 || !!text || added.length > 0 || !!block.why || block.names.length > 0;

  // What stands above the boxes, and whether the tool wrote all of it. The block says so itself: its ref is read
  // off those lines, for the role its part of the file names. Where it cannot be held to its ref (none beside its
  // id, or a working assumption in a copy without its parts), the lines are read by their shape.
  const written = block.question.join('\n');
  const roles = kind === 'gap' ? [OWNER] : [...new Set([block.section ? roleOfPart(block.section.title) : null, item ? item.role : null].filter(Boolean))];
  const held = !!block.ref && roles.length > 0;
  const isForms = t => roles.some(r => refFor(kind, block.id, r, t) === block.ref);
  const intact = held && isForms(written);
  // Which lines are not the form's: the ones the ref itself rules out, else what their shape says, else (in a
  // block held to its ref) that there is one, and no telling which.
  const byShape = () => { const shaped = (held && typedByRef(block.question, isForms)) || typedAboveBoxes(block.question, kind); return shaped.length ? shaped : held ? [''] : []; };
  // `unknown`: the lines above the boxes that are not the form's; an empty string where there is one and no telling which.
  let unknown;
  if (item) {
    const same = squash(written) === squash(questionLines(item).join('\n'));
    // Which wording the block was written with. The ref says whether the registers changed since.
    if (block.ref ? block.ref !== item.ref : !same && block.boxes.length > 0) {
      unknown = intact ? [] : byShape();
      if (!marks && !unknown.length) return out;
      out.answered = true;
      out.changed = true;
      out.problems.push(block.ref
        ? 'the question, or what the product does meanwhile, changed after this file was written: the answer is to the earlier wording'
        : 'no ref beside its id, and the text above its boxes is not the question as it stands: there is no telling what was answered');
      if (unknown.length) out.problems.push(unknown[0] ? `a line above its boxes is not the form's (${quoted(unknown[0], 80)})` : 'the text above its boxes is not as the form wrote it');
      return out;
    }
    unknown = same ? [] : strangeAbove(block.question, item);
  } else unknown = intact ? [] : byShape();
  const typedAbove = unknown.length > 0;
  const aboveSays = typedAbove && unknown[0] ? quoted(unknown[0], 80) : '';

  if (!block.boxes.length) {
    // Nothing can be read as an answer, and nothing says the person meant none.
    if (!item && !typedAbove && !block.why && !block.names.length) return out;
    out.answered = true;
    out.problems.push(`its boxes are gone${aboveSays ? `, and where they were stands ${aboveSays}` : ''}: an answer is an x in one of them, as the form was written`);
    return out;
  }
  const keys = block.boxes.map(b => b.key);
  const twice = keys.find((k, i) => keys.indexOf(k) !== i);
  const cut = item ? offered(item).filter(k => !keys.includes(k)) : [];
  const under = block.boxes.reduce((n, b) => n + b.under, 0);
  if (!marks && !typedAbove && !twice && !cut.length) return out;
  out.answered = true;

  if (typedAbove) out.problems.push(`${aboveSays ? `the text above its boxes was changed (${aboveSays})` : 'the text above its boxes is not as the form wrote it'}: an answer is an x in a box, and another rule goes after \`other:\``);
  if (twice) out.problems.push(`the form was changed: two \`${twice}\` lines`);
  for (const b of odd) out.problems.push(`the mark in the \`${b.key}\` box (${quoted(b.mark, 40)}) is not an x: an x in the one box that is meant`);
  for (const x of added) {
    out.problems.push(WHYISH.test(x.extra)
      ? `a reason stands under the \`${x.key}\` box (${quoted(x.extra, 80)}): the reason goes after the \`Why:\` under the boxes`
      : /[\p{L}\p{N}]/u.test(x.extra) && !ticks(x.extra)
        ? `something was added to \`${x.key}\` (${quoted(x.extra, 80)}): a condition, or another rule, goes after \`other:\``
        : `something stands beside the \`${x.key}\` box (${quoted(x.extra, 40)}): an x goes between the brackets, and anything else after \`other:\``);
  }
  const mistyped = others.map(b => formLineIn(b, kind)).find(Boolean) || '';
  if (mistyped && WHYISH.test(mistyped)) out.problems.push(`a line that starts as the form's \`Why:\` stands in the text after \`other:\` (${quoted(mistyped, 80)}): the reason goes after the \`Why:\` under the boxes, and a rule that has such a line is written in other words`);
  else if (mistyped) out.problems.push(`a line of the form stands in the text after \`other:\` (${quoted(mistyped, 80)}): each box on its own line, and an x between the brackets of the one that is meant`);
  else if (cut.length && under) out.problems.push(`${cut.map(k => `\`${k}\``).join(' and ')} ${cut.length === 1 ? 'is no longer a box' : 'are no longer boxes'} of this question, and ${under} line(s) stand under the boxes that the form did not write: there is no telling what replaced what`);
  // A copy quoted with `>` marks that touch the text: a line of the rule that began with one has lost it, or not.
  const doubt = others.map(b => b.doubt).find(Boolean) || '';
  if (doubt) out.problems.push(`this copy is quoted with \`>\` marks that touch the text, and a line of the rule stands on a line of its own (${quoted(doubt, 80)}): a \`>\` it began with cannot be told from the quoting — the whole rule on the line of \`other:\`, or in a copy that is not quoted`);

  if (ticked.length > 1) out.problems.push(`${ticked.length} boxes are ticked (${ticked.map(b => b.key).join(', ')}): one answer`);
  else if (ticked.length === 1 && ticked[0].key !== OTHER && text) out.problems.push(`\`${ticked[0].key}\` is ticked and a rule is written after \`other:\`: one answer`);
  else if (ticked.length === 1 && ticked[0].key === OTHER && !text) out.problems.push('`other` is ticked and nothing is written after it');
  else if (ticked.length === 1) out.choice = ticked[0].key;
  else if (odd.length) { /* said above: what the mark means is its author's to say */ }
  // No x, no decision: the form says an empty box leaves the question open, and words after `other:` may be a thought.
  else if (text && !mistyped) out.problems.push(`no box is ticked, and something is written after \`other:\` (${quoted(text, 80)}): an x in that box if it is the answer`);
  else out.problems.push(`no box is ticked${mistyped ? '' : cut.length ? `, and ${cut.length === 1 ? `the \`${cut[0]}\` line was` : 'lines of the form were'} removed: an x in the box that is meant` : block.why ? `, and something is written after \`Why:\` (${quoted(block.why, 80)})` : ''}`);

  if (out.choice === AGREE && item && !item.agreeable) out.problems.push('nothing is shown to agree with: the rule goes after `other:`');
  // A reason that starts as a condition does may be one ("but only for paid plans"): its author says which.
  if ((out.choice === AGREE || out.choice === LATER) && CONDITION.test(block.why)) out.notes.push(`the reason reads as a condition (${quoted(block.why, 80)}): a condition is another rule, and goes after \`other:\``);
  if (out.choice === LATER && kind === 'decision') out.problems.push('`later` does not answer a working assumption: it is agreed with or replaced, and with no box ticked it stays pending');

  if (out.choice === OTHER && !mistyped) {
    const words = bare(text);
    // A question mark inside a quoted text is the product's ("Delete this note?"), not the author's.
    const own = text.replace(/"[^"]*"|\u201C[^\u201C\u201D]*\u201D/g, ' ');
    if (!/[\p{L}\p{N}]/u.test(text)) out.problems.push(`${quoted(text)} is not a rule`);
    else if (/^(?:x|\u0445)$/i.test(text.normalize('NFKC'))) out.problems.push(`${quoted(text)} after \`other:\` is a mark and no rule: the x goes between the brackets, the rule after \`other:\` in words`);
    else if (/\?[\s)\].]*$/.test(own)) out.problems.push(`${quoted(text)} is a question, not a rule`);
    else if (NOT_A_RULE.has(words)) out.problems.push(`${quoted(text)} is not a rule that can be built`);
    else if (POINTS_ELSEWHERE.test(words)) out.problems.push(`${quoted(text)} points elsewhere: the rule itself goes after \`other:\`, in words`);
    else if (SAYS_AGREE.has(words)) out.problems.push(item && !item.agreeable ? `${quoted(text)} is not a rule, and nothing is shown here to agree with` : `${quoted(text)} after \`other:\` says what the \`agree\` box says: an x in that box`);
    else if (SAYS_LATER.has(words)) out.problems.push(kind === 'gap' ? `${quoted(text)} after \`other:\` says what the \`later\` box says: an x in that box` : `${quoted(text)} is not a rule`);
    else {
      if (ONE_WORD.has(words)) out.notes.push(`a one-word answer (${quoted(text)}): it is a rule only where the question can be answered so`);
      if (own.includes('?')) out.notes.push('a question stands in it: something may still be open');
      const unsure = own.match(UNSURE);
      if (unsure) out.notes.push(`${quoted(unsure[0])} reads as not decided yet`);
      const late = others.map(b => (b.gap >= 0 ? oneLine(b.rest[b.gap]) : '')).find(Boolean);
      if (late) out.notes.push(`the text under \`other:\` goes on after an empty line (${quoted(late, 80)}): all of it is recorded as the rule`);
      for (const [re, why] of hedges) {
        const m = text.match(re);
        if (!m) continue;
        // The whole of the word or number the wording ends in: "about 14", not "about 1".
        const found = m[0] + ((text.slice(m.index + m[0].length).match(/^[\p{L}\p{N}.,]*[\p{L}\p{N}]/u) || [''])[0]);
        if (why === 'placeholder') out.problems.push(`it leaves a part open (${quoted(found)})`);
        else out.notes.push(`${quoted(found)} reads as ${/^[aeiou]/i.test(why) ? 'an' : 'a'} ${why}: the spec takes an exact value, a bounded range or a formula`);
      }
    }
  }
  // One answer, one name, where the form asks for it: a name typed inside a question of a part of the file may be
  // the name for the part below it, written above that part's heading. In a copy without its parts a name under
  // the boxes of a question may be the name above the next one: neither answer can claim it.
  const between = (who, where) => `a name (${quoted(who, 40)}) stands between ${where}, and this copy has no parts: whose answer it names cannot be read — one name, after the \`Answered by:\` of the part`;
  if (block.names.length > 1) out.problems.push(`two names in this question (${block.names.map(n => quoted(n, 40)).join(' and ')}): one answer, one name`);
  else if (block.shared) out.problems.push(between(block.names[0], 'this question and the next'));
  else if (block.names.length === 1 && block.partBy && squash(block.names[0]) !== squash(block.partBy)) out.problems.push(`two names for this answer: ${quoted(block.names[0], 40)} in the question, ${quoted(block.partBy, 40)} ${block.section ? 'for its part of the file' : 'at the top of the file'} — one name, after the \`Answered by:\` of the part`);
  else if (block.names.length === 1 && !block.partBy && block.section) out.problems.push(`a name stands inside this question (${quoted(block.names[0], 40)}) and none where the form asks for it: the name of whoever answers goes after the \`Answered by:\` of their part of the file`);
  else if (!block.names.length && block.aboveBy && squash(block.aboveBy) !== squash(block.partBy)) out.problems.push(between(block.aboveBy, 'the question before this one and this one'));
  const who = bare(out.by);
  if (NOT_A_NAME.has(who) || POINTS_ELSEWHERE.test(who) || /^<.*>$/.test(out.by) || !/\p{L}/u.test(out.by)) out.problems.push('no name after `Answered by:` (a decision is recorded with who made it)');
  out.complete = !out.problems.length;
  return out;
}

module.exports = { OWNER, AGREE, OTHER, LATER, GLOSS, END, gapItem, decisionItem, stands, offered, render, asWritten, typedOnTop, questionLines, blockLines, sectionTitle, roleOfPart, parse, judge, squash, bare, holdsWords, isJust, namedIn, nameSought, nameCore, oneLine, isDecisionId, refOf };
