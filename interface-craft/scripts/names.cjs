#!/usr/bin/env node
'use strict';
/*
 * names.cjs: lists what a product's screens call things, from the text of each screen.
 *
 * Usage:
 *   node scripts/names.cjs <folder> [--words N] [--min-screens N]
 *
 * <folder> holds the visible text of each screen, one .txt file a screen, one piece of text a
 * line (the cells of a table row, with tabs between them, are a piece each), at any depth of
 * folders. The pages/ folders of a ux-quality-score capture are that, and a run's evidence/
 * folder can be given whole. Nothing is written and nothing is run.
 *
 * A name here is a short line: at most N words (--words, default 4), with at least three
 * letters, no digit and no sentence punctuation. Longer lines are running text and are left
 * out, and so are times, counts, dates and codes. What is listed is where a Names table starts,
 * not the table: which names mean the same thing is for a person to say.
 *
 * It prints one JSON object:
 *   names               each short line with how many screens it is on and the first few of
 *                       them, the most widespread first (--min-screens N leaves out the rest)
 *   written_two_ways    the same words in different capitals ("Close order", "Close Order")
 *   one_inside_another  a name that holds another whole ("Pick list" holds "Pick")
 * A screen counts once however many sizes it was saved at: 01-list.desktop.txt and
 * 01-list.phone.txt are the screen 01-list.
 *
 * Needs: Node >= 18. No npm dependencies. Exit codes: 0 ok, 1 usage or nothing to read.
 */

const fs = require('fs');
const path = require('path');

function fail(msg) {
  process.stderr.write(`names: ${msg}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const out = { folder: null, words: 4, minScreens: 1 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--words' || a === '--min-screens') {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1) fail(`${a} needs a whole number of 1 or more`);
      if (a === '--words') out.words = n; else out.minScreens = n;
    } else if (a.startsWith('--')) fail(`unknown option ${a}`);
    else if (out.folder) fail('give one folder');
    else out.folder = a;
  }
  if (!out.folder) fail('usage: node names.cjs <folder of .txt files, one a screen> [--words N] [--min-screens N]');
  return out;
}

function textFiles(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const child = rel ? `${rel}/${e.name}` : e.name;
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) out.push(...textFiles(dir, child));
    else if (e.isFile() && e.name.endsWith('.txt')) out.push(child);
  }
  return out;
}

// admin/pages/01-list.desktop.txt and admin/pages/01-list.phone.txt are both the screen admin/01-list.
function screenOf(file) {
  const parts = file.replace(/\.txt$/, '').split('/').filter((p) => p !== 'pages');
  const last = parts.pop();
  const dot = last.lastIndexOf('.');
  return [...parts, dot > 0 ? last.slice(0, dot) : last].join('/');
}

// Plain code-unit order, so the result never depends on the machine's locale.
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function isName(line, maxWords) {
  if (line.length < 3 || line.length > 60) return false;
  if (/\d/.test(line)) return false; // a time, a count, a date, a code
  if (/[.:;!?,…|]/.test(line)) return false; // a sentence, a label with its value, a list
  if ((line.match(/\p{L}/gu) || []).length < 3) return false; // initials, a symbol
  return line.split(' ').length <= maxWords;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = path.resolve(args.folder);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) fail(`not a folder: ${args.folder}`);
  const files = textFiles(root).sort(byText);
  if (!files.length) fail(`no .txt file under ${args.folder}: save the visible text of each screen there, one file a screen`);

  // key (the words, in small letters) -> { spellings: Map(as written -> screens), screens: Set }
  const found = new Map();
  const screens = new Set();
  for (const file of files) {
    const screen = screenOf(file);
    screens.add(screen);
    // The cells of a table row come as one line with tabs between them: each cell is a piece of its own.
    for (const raw of fs.readFileSync(path.join(root, file), 'utf8').split(/\r?\n|\t/)) {
      const line = raw.replace(/\s+/g, ' ').trim();
      if (!isName(line, args.words)) continue;
      const key = line.toLowerCase();
      if (!found.has(key)) found.set(key, { spellings: new Map(), screens: new Set() });
      const entry = found.get(key);
      entry.screens.add(screen);
      if (!entry.spellings.has(line)) entry.spellings.set(line, new Set());
      entry.spellings.get(line).add(screen);
    }
  }

  const first = (set) => [...set].sort(byText).slice(0, 3);
  // The spelling on the most screens stands for the name.
  const written = (entry) => [...entry.spellings].sort((a, b) => b[1].size - a[1].size || byText(a[0], b[0]));
  const kept = [...found].filter(([, e]) => e.screens.size >= args.minScreens)
    .sort((a, b) => b[1].screens.size - a[1].screens.size || byText(a[0], b[0]));

  const names = kept.map(([, e]) => ({ name: written(e)[0][0], screens: e.screens.size, on: first(e.screens) }));
  const twoWays = kept.filter(([, e]) => e.spellings.size > 1)
    .map(([, e]) => ({ written: written(e).map(([text, on]) => ({ as: text, screens: on.size, on: first(on) })) }));

  const inside = [];
  const padded = kept.map(([key, e]) => ({ key, name: written(e)[0][0], text: ` ${key} `, screens: e.screens.size }));
  for (const outer of padded) {
    const holds = padded.filter((inner) => inner.key !== outer.key && outer.text.includes(inner.text)).map((inner) => inner.name);
    if (holds.length) inside.push({ name: outer.name, screens: outer.screens, holds: holds.sort(byText) });
  }

  process.stdout.write(JSON.stringify({
    how_to_read: 'Short lines of the screens\' text, as a place to start a Names table from. "names" lists each with the number of screens it is on. "written_two_ways" is the same words in different capitals: one of them is a slip, or a rule for capitals is missing. "one_inside_another" is where two names may be one thing, or one may be a kind of the other. Names that mean the same thing in different words are not found here: read the list for them.',
    read: { folder: args.folder, files: files.length, screens: screens.size, longest_name_in_words: args.words, on_at_least_screens: args.minScreens },
    names,
    written_two_ways: twoWays,
    one_inside_another: inside,
  }, null, 2) + '\n');
}

main();
