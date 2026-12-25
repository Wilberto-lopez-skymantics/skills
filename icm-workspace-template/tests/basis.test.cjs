#!/usr/bin/env node
/**
 * Tests for basis.cjs: the text behind a citation, what the requests of a case run against, and why a prediction
 * no longer stands. The module is read directly: it writes nothing and runs no command.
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
const CONFIG = path.join(TEMPLATE, 'specs/.sdd/_config');
const EXAMPLE = path.join(CONFIG, 'examples/notes-service/specs');
const L = require(path.join(SCRIPTS, 'sdd-lib.cjs'));
const B = require(path.join(SCRIPTS, 'basis.cjs'));

const scratch = [];
process.on('exit', () => {
  if (process.env.SDD_TEST_KEEP) return;
  for (const dir of scratch) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a locked file: left to the system */ } }
});

const lf = text => text.replace(/\r\n/g, '\n');
/**
 * A tree laid out like a project: the example's spec set, with `files` over it. A value is the text of the file,
 * or a function of the text it has (line feeds only, wherever the tests run).
 */
function tree(files = {}, { example = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-basis-'));
  scratch.push(root);
  if (example) fs.cpSync(EXAMPLE, path.join(root, 'specs'), { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, typeof text === 'function' ? text(lf(fs.readFileSync(f, 'utf8'))) : text);
  }
  return root;
}
/** Replace one text by another; the text must be there once. */
const swap = (from, to) => text => { assert.equal(text.split(from).length, 2, `"${from}" is there once`); return text.replace(from, to); };
const config = change => ({ 'specs/fixtures/oracle.config.json': t => JSON.stringify(change(JSON.parse(t)), null, 2) });
const target = citation => { const t = L.citationTargets(citation); assert.equal(t.length, 1, citation); return t[0]; };
/** The hash of what `citation` names in a tree; null when it names nothing there. */
const cited = (root, citation, conf = CONFIG) => B.citedHash(B.read(root, conf), target(citation));
const reading = (root, conf = CONFIG) => B.reading(B.read(root, conf));
const HASH = /^[0-9a-f]{64}$/;
const predictionOf = (derivedFrom, setup) => ({ id: 'X-001', derivedFrom, ...(setup ? { setup } : {}), steps: [] });

test('a section is its heading down to the next heading that is not one of its subsections', () => {
  const spec = [
    '# A service',
    '',
    '## 5. Operations',
    'Every operation follows the profile.',
    '',
    '### 5.1 Collection',
    '- `create` makes a draft.   ',
    '```sh',
    '# 6. a comment in a command, not a heading',
    '```',
    '',
    '### 5.2 Single item',
    '- `publish` freezes it.',
    '#### Notes',
    'Publishing twice is an error.',
    '### 5.10 Bulk',
    '- none.',
    '',
    '## 6. Data',
    'PostgreSQL.',
  ];
  assert.deepEqual(B.sectionStretches(spec, '5.1'), ['### 5.1 Collection\n- `create` makes a draft.\n```sh\n# 6. a comment in a command, not a heading\n```']);
  assert.deepEqual(B.sectionStretches(spec, '5.2'), ['### 5.2 Single item\n- `publish` freezes it.\n#### Notes\nPublishing twice is an error.']);
  assert.deepEqual(B.sectionStretches(spec, '5.10'), ['### 5.10 Bulk\n- none.']);
  assert.deepEqual(B.sectionStretches(spec, '5'), [spec.slice(2, 17).map(l => l.trimEnd()).join('\n')], 'a section holds its subsections');
  assert.deepEqual(B.sectionStretches(spec, '6'), ['## 6. Data\nPostgreSQL.'], 'the comment in the code block opens nothing');
  assert.deepEqual(B.sectionStretches(spec, '7'), []);
  assert.deepEqual(B.sectionStretches(spec, '5.'), []);
  // subsections written at the level of their section are still its subsections
  const flat = ['## 5. Operations', 'intro', '## 5.1 First', 'a', '## 5.2 Second', 'b', '## 6. Data', 'c'];
  assert.deepEqual(B.sectionStretches(flat, '5'), ['## 5. Operations\nintro\n## 5.1 First\na\n## 5.2 Second\nb']);
  assert.deepEqual(B.sectionStretches(flat, '5.1'), ['## 5.1 First\na']);
  // a heading of its own level without a number says nothing of whose it is, and is read with the numbered section before it;
  // a heading above its level ends it; the last section runs to the end of the file
  assert.deepEqual(B.sectionStretches(['## 1. Scope', 'a', '## Appendix', 'b', '## 2. Terms', 'c'], '1'), ['## 1. Scope\na\n## Appendix\nb']);
  assert.deepEqual(B.sectionStretches(['## 5. Operations', '### 5.1 First', 'a', '### Notes', 'n', '## Appendix', 'b'], '5.1'), ['### 5.1 First\na\n### Notes\nn']);
  assert.deepEqual(B.sectionStretches(['## 5. Operations', 'a', '# Part two', 'b'], '5'), ['## 5. Operations\na']);
  assert.deepEqual(B.sectionStretches(['## 1) Scope', 'a', '', '### Detail', 'b', ''], '1'), ['## 1) Scope\na\n\n### Detail\nb']);
  // a block fenced with tildes, a longer fence that holds a shorter one, backticks inside a sentence: no line of a block is a heading
  const blocks = ['## 1. Scope', 'a', '~~~', '# 2. a comment', '~~~', 'b', '````md', '```', '## 2. still in the block', '```', '````', '```x``` is a word of code', '## 2. Terms', 'd'];
  assert.deepEqual(B.sectionStretches(blocks, '1'), [blocks.slice(0, 12).join('\n')]);
  assert.deepEqual(B.sectionStretches(blocks, '2'), ['## 2. Terms\nd']);
  // a heading inside a comment is none: what follows the comment still belongs to the section, and a comment inside a block is a line of it
  const commented = ['## 1. Scope', 'a', '<!-- one line -->', '<!--', '## 2. Dropped', '5.1 no clause either', '-->', 'b', '```', '<!--', '```', '## 3. Terms', 'c'];
  assert.deepEqual(B.sectionStretches(commented, '1'), [commented.slice(0, 11).join('\n')]);
  assert.deepEqual([B.sectionStretches(commented, '2'), B.sectionStretches(commented, '5.1')], [[], []]);
  assert.deepEqual(B.sectionStretches(commented, '3'), ['## 3. Terms\nc']);
});

test('a numbered clause is its line down to the next clause that follows it in the numbering', () => {
  const spec = [
    '## 5. Rules',
    '5.1 A title has 1 to 100 code points.',
    'It is trimmed first.',
    '- **5.2** A body may be empty.',
    '  1.5 MB is its limit.',
    '  5.2.1 The limit counts bytes.',
    '```',
    '10.0.0.1 is an address in an example, not a clause',
    '```',
    'The limit is checked after trimming.',
    '| 5.3 | A note has an owner. |',
    '## 6. Data',
    '6.1 Notes are kept.',
  ];
  assert.deepEqual(B.sectionStretches(spec, '5.1'), ['5.1 A title has 1 to 100 code points.\nIt is trimmed first.']);
  assert.deepEqual(B.sectionStretches(spec, '5.2'), [spec.slice(3, 10).join('\n')], 'an earlier number, a sub-clause and a code block are part of the clause');
  assert.deepEqual(B.sectionStretches(spec, '5.2.1'), [spec.slice(5, 10).map(l => l.trimEnd()).join('\n')]);
  assert.deepEqual(B.sectionStretches(spec, '5.3'), ['| 5.3 | A note has an owner. |']);
  assert.deepEqual(B.sectionStretches(spec, '6.1'), ['6.1 Notes are kept.']);
  assert.deepEqual(B.sectionStretches(spec, '10.0.0.1'), [], 'a line of a code block opens nothing');
  assert.equal(B.sectionStretches(spec, '5').length, 1);
  assert.ok(B.sectionStretches(spec, '5')[0].endsWith('| 5.3 | A note has an owner. |'));
  // the numbering is read as numbers: 5.10 follows 5.9, and 5.2 after 5.10 is not the next clause
  const order = ['5.9 nine', '5.10 ten', '5.2 two, out of its place'];
  assert.deepEqual(B.sectionStretches(order, '5.9'), ['5.9 nine']);
  assert.deepEqual(B.sectionStretches(order, '5.10'), ['5.10 ten\n5.2 two, out of its place']);
  // a number named twice is every place that carries it
  assert.deepEqual(B.sectionStretches(['### 2.1 Limits', 'a', '## 3. Other', '2.1 again, as a clause', 'b'], '2.1'), ['### 2.1 Limits\na', '2.1 again, as a clause\nb']);
  // a heading below the level of the clause's section is part of the clause: it ends at the next clause, at a numbered heading that follows it, or with its section
  const example = ['## 6. Errors', '**6.1** A note that is not there: 404.', '#### Example', 'GET of an unknown id answers 404.', '**6.2** A note that was deleted: 410.', '#### Example', 'GET of a deleted id answers 410.', '### 6.3 As a heading', 'x', '**6.4** The last clause.', '### Notes', 'part of the section', '# Part two', 'not part of it'];
  assert.deepEqual(B.sectionStretches(example, '6.1'), [example.slice(1, 4).join('\n')]);
  assert.deepEqual(B.sectionStretches(example, '6.2'), [example.slice(4, 7).join('\n')], 'the heading above it belongs to the clause before: its section is the one that holds its number');
  assert.deepEqual(B.sectionStretches(example, '6.3'), [example.slice(7, 12).join('\n')], 'a heading of its level without a number is read with it');
  assert.deepEqual(B.sectionStretches(example, '6.4'), [example.slice(9, 12).join('\n')]);
  assert.deepEqual(B.sectionStretches(example, '6'), [example.slice(0, 12).join('\n')]);
  // the section a clause stands in is the one that holds its number, not the nearest heading above it
  assert.deepEqual(B.sectionStretches(['## 6. Errors', '**6.1** a', '#### Example', 'x', '**6.2** b', '### Notes', 'n', '## 7. Data'], '6.2'), ['**6.2** b\n### Notes\nn']);
  // before any heading, a clause ends at what follows it in the numbering, and at nothing else
  assert.deepEqual(B.sectionStretches(['1.1 first', '#### Example', 'x', '1.2 second', '## 2. Next', 'y'], '1.2'), ['1.2 second']);
  assert.deepEqual(B.sectionStretches(['1.1 first', '#### Example', 'x', '1.2 second', '## 2. Next', 'y'], '1.1'), ['1.1 first\n#### Example\nx']);
  // subsections at the level of their section, a heading without a number between two of them: it is read with the section, and with the
  // subsection before it. A clause or a subsection written under another section is read with its own
  const apart = ['## 5. Operations', 'intro', '## 5.1 First', 'a', '## Notes', 'n', '## 5.2 Second', 'b', '## 6. Data', '5.3 a clause of section 5, written under another one', '## 5.4 Late', 'x', '## 7. More'];
  assert.deepEqual(B.sectionStretches(apart, '5'), [apart.slice(0, 8).join('\n'), apart[9], '## 5.4 Late\nx']);
  assert.deepEqual(B.sectionStretches(apart, '5.1'), ['## 5.1 First\na\n## Notes\nn']);
  assert.deepEqual(B.sectionStretches(apart, '5.2'), ['## 5.2 Second\nb']);
  assert.deepEqual(B.sectionStretches(apart, '6'), ['## 6. Data\n5.3 a clause of section 5, written under another one'], 'the section it was written under holds it as well');
  // a clause ends with its section as a subsection does: not at a heading of that level without a number
  assert.deepEqual(B.sectionStretches(['## 6. Errors', '**6.1** first', '## Notes', 'n', '## 7. Data', 'd'], '6.1'), ['**6.1** first\n## Notes\nn']);
});

test('an invariant is its bullet, down to the next one', () => {
  const spec = ['## 8. Invariants', '- **V1:** A version starts at 1', '  and grows by one.', '- **V2:** A published note never changes.', '', '## 9. Boundary', '* V10 is not V1'];
  assert.deepEqual(B.invariantStretches(spec, 'V1'), ['- **V1:** A version starts at 1\n  and grows by one.']);
  assert.deepEqual(B.invariantStretches(spec, 'V2'), ['- **V2:** A published note never changes.']);
  assert.deepEqual(B.invariantStretches(spec, 'V10'), ['* V10 is not V1']);
  assert.deepEqual(B.invariantStretches(spec, 'V3'), []);
  // what is nested under a bullet is part of it, also a point that opens with the name of another invariant; a line of a code block opens no bullet and ends none
  const nested = ['- **V1:** a rule', '  ```', '  - V2 in an example', '  ```', '  - V2 as a point of V1', '  - and one more', '- **V2:** the second rule', 'text', '## 9. Boundary'];
  assert.deepEqual(B.invariantStretches(nested, 'V1'), [nested.slice(0, 6).join('\n')]);
  assert.deepEqual(B.invariantStretches(nested, 'V2'), ['  - V2 as a point of V1\n  - and one more', '- **V2:** the second rule\ntext']);
  // nor does a line of a code block that reads as a heading
  const block = ['- **V1:** a rule', '  ```sh', '# set it up', '  ```', '  and what follows the example', '- **V2:** the second rule'];
  assert.deepEqual(B.invariantStretches(block, 'V1'), [block.slice(0, 5).join('\n')]);
});

test('a citation of the spec names its text: in SPEC.md or a module, wherever the section stands, whatever the layout', () => {
  const base = tree();
  const h = cited(base, 'SPEC §5.2');
  assert.match(h, HASH);
  assert.equal(cited(base, 'SPEC.md §5.2 publishNote'), h, 'what follows the number is for the reader');
  assert.equal(cited(base, 'SPEC §5.3'), null);
  assert.equal(cited(base, 'spec/sharing.md §5.2'), null, 'no such module');
  // layout alone: line endings, blanks at the end of a line, blank lines around the section
  const crlf = tree({ 'specs/SPEC.md': t => t.replace(/\n/g, '\r\n') });
  const relaid = tree({ 'specs/SPEC.md': t => swap('### 5.2 Single note\n', '### 5.2 Single note   \n')(swap('\n## 6. Data', '\n\n\n## 6. Data')(t)) });
  assert.deepEqual([cited(crlf, 'SPEC §5.2'), cited(relaid, 'SPEC §5.2')], [h, h]);
  // a word of the section: its hash and the hash of the section that holds it, and no other
  const changed = tree({ 'specs/SPEC.md': swap('Hard delete in any state', 'Soft delete in any state') });
  assert.notEqual(cited(changed, 'SPEC §5.2'), h);
  assert.notEqual(cited(changed, 'SPEC §5'), cited(base, 'SPEC §5'));
  for (const other of ['SPEC §5.1', 'SPEC §5.0', 'SPEC §6', 'SPEC §4', 'SPEC V2']) assert.equal(cited(changed, other), cited(base, other), other);
  // moved into a module as it is, the section is the same text; cited by its module it is that module's
  const spec = lf(fs.readFileSync(path.join(EXAMPLE, 'SPEC.md'), 'utf8'));
  const section = spec.slice(spec.indexOf('### 5.2 Single note'), spec.indexOf('## 6. Data'));
  assert.ok(section.includes('deleteNote'));
  const moved = tree({ 'specs/SPEC.md': spec.replace(section, ''), 'specs/spec/single.md': `# Single note\n\n${section}` });
  assert.deepEqual([cited(moved, 'SPEC §5.2'), cited(moved, 'spec/single.md §5.2'), cited(moved, 'specs/spec/single.md §5.2')], [h, h, h]);
  // the same number in two files: a citation of SPEC reads both, a citation of the module its own
  const twice = tree({ 'specs/spec/other.md': '### 5.2 Another single note\n- text\n' });
  assert.match(cited(twice, 'spec/other.md §5.2'), HASH);
  assert.ok(new Set([h, cited(twice, 'SPEC §5.2'), cited(twice, 'spec/other.md §5.2')]).size === 3);
  // an invariant
  const v = cited(base, 'SPEC V2');
  assert.match(v, HASH);
  assert.equal(cited(base, 'V2'), v);
  assert.equal(cited(base, 'SPEC V9'), null);
  const reworded = tree({ 'specs/SPEC.md': swap('of a published note never change.', 'of a published note never change again.') });
  assert.notEqual(cited(reworded, 'SPEC V2'), v);
  assert.equal(cited(reworded, 'SPEC V1'), cited(base, 'SPEC V1'));
  assert.equal(cited(reworded, 'SPEC V3'), cited(base, 'SPEC V3'));
  assert.notEqual(cited(reworded, 'SPEC §8'), cited(base, 'SPEC §8'));
  // what is not a text of the frozen set has none
  for (const other of ['DEC002', 'recorded:default@2026-12-01', 'the product owner said so']) assert.equal(cited(base, other), null, other);
});

test('a citation of a contract names an entry the tools parse, with what it refers to; any other name is the whole contract', () => {
  const base = tree();
  const op = cited(base, 'openapi createNote 201');
  assert.match(op, HASH);
  assert.deepEqual([cited(base, 'openapi createNote 422'), cited(base, 'openapi createNote')], [op, op], 'the operation is read whole, whatever response is cited');
  assert.equal(cited(base, 'openapi createNote 204'), null, 'a response the operation does not declare names nothing');
  assert.notEqual(cited(base, 'openapi getNote 200'), op);
  // a schema the operation refers to, and only where it is referred to
  const schema = tree({ 'specs/contracts/openapi.yaml': swap("body: { type: string, maxLength: 10000, default: '' }", "body: { type: string, maxLength: 5000, default: '' }") });
  assert.notEqual(cited(schema, 'openapi createNote 201'), op);
  assert.notEqual(cited(schema, 'openapi NoteCreate'), cited(base, 'openapi NoteCreate'));
  for (const other of ['openapi getNote 200', 'openapi listNotes 200', 'openapi updateNote 200', 'openapi NotePatch', 'openapi /notes/{id}']) assert.equal(cited(schema, other), cited(base, other), other);
  assert.notEqual(cited(schema, 'openapi /notes'), cited(base, 'openapi /notes'), 'a path is its operations');
  // the problem body: every operation that answers with it
  const problem = tree({ 'specs/contracts/openapi.yaml': swap('        instance: { type: string }\n', '        instance: { type: string, format: uri-reference }\n') });
  for (const other of ['openapi createNote 201', 'openapi getNote 404', 'openapi getHealth 200', 'openapi Problem']) assert.notEqual(cited(problem, other), cited(base, other), other);
  assert.equal(cited(problem, 'openapi Note'), cited(base, 'openapi Note'));
  // a parameter of the path: the operations of that path
  const param = tree({ 'specs/contracts/openapi.yaml': swap('      schema: { type: string, format: uuid }\n    IdempotencyKey:', '      schema: { type: string }\n    IdempotencyKey:') });
  assert.notEqual(cited(param, 'openapi getNote 200'), cited(base, 'openapi getNote 200'));
  assert.notEqual(cited(param, 'openapi publishNote 200'), cited(base, 'openapi publishNote 200'));
  assert.equal(cited(param, 'openapi createNote 201'), op);
  // what every operation inherits: the security of the document, for an operation that states none of its own
  const secured = tree({ 'specs/contracts/openapi.yaml': t => `${t.trimEnd()}\nsecurity:\n  - bearer: []\n` });
  assert.notEqual(cited(secured, 'openapi createNote 201'), op);
  assert.equal(cited(secured, 'openapi NoteCreate'), cited(base, 'openapi NoteCreate'));
  // … as the document states it, and not only by the schemes it names
  const scoped = tree({ 'specs/contracts/openapi.yaml': t => `${t.trimEnd()}\nsecurity:\n  - bearer: [write]\n` });
  assert.notEqual(cited(scoped, 'openapi createNote 201'), cited(secured, 'openapi createNote 201'));
  // a requirement names its scheme: what that scheme is belongs to every operation that requires it
  const scheme = how => tree({ 'specs/contracts/openapi.yaml': t => swap('components:\n', `components:\n  securitySchemes:\n    bearer: ${how}\n`)(`${t.trimEnd()}\nsecurity:\n  - bearer: []\n`) });
  const bearer = cited(scheme('{ type: http, scheme: bearer }'), 'openapi createNote 201');
  assert.notEqual(bearer, cited(secured, 'openapi createNote 201'));
  assert.notEqual(cited(scheme('{ type: apiKey, in: header, name: X-API-Key }'), 'openapi createNote 201'), bearer);
  assert.equal(cited(scheme('{ scheme: bearer, type: http }'), 'openapi createNote 201'), bearer);
  // where every operation is served
  const served = url => tree({ 'specs/contracts/openapi.yaml': t => `${t.trimEnd()}\nservers:\n  - url: ${url}\n` });
  assert.notEqual(cited(served('/v1'), 'openapi createNote 201'), op);
  assert.notEqual(cited(served('/v2'), 'openapi createNote 201'), cited(served('/v1'), 'openapi createNote 201'));
  assert.equal(cited(served('/v2'), 'openapi NoteCreate'), cited(base, 'openapi NoteCreate'));
  // a path is cited with what its operations inherit from the document: its security, its schemes, its servers
  const path0 = 'openapi /notes';
  assert.notEqual(cited(secured, path0), cited(base, path0));
  assert.notEqual(cited(scoped, path0), cited(secured, path0));
  assert.notEqual(cited(scheme('{ type: apiKey, in: header, name: X-API-Key }'), path0), cited(scheme('{ type: http, scheme: bearer }'), path0));
  assert.notEqual(cited(served('/v1'), path0), cited(base, path0));
  assert.notEqual(cited(served('/v2'), path0), cited(served('/v1'), path0));
  // how the file is laid out is not the entry
  const relaid = tree({ 'specs/contracts/openapi.yaml': t => `# a comment\n${t}`.replace(/\n/g, '\r\n') });
  assert.equal(cited(relaid, 'openapi createNote 201'), op);

  // references: one operation over the schemas it is given
  const api = (schema, schemas = {}, more = {}) => ({ 'specs/contracts/openapi.json': JSON.stringify({ openapi: '3.0.3', info: { title: 'things', version: '1' }, paths: { '/things': { get: { operationId: 'listThings', responses: { 200: { description: 'ok', content: { 'application/json': { schema } } } } } } }, components: { schemas } }), ...more });
  const things = (...given) => cited(tree(api(...given), { example: false }), 'openapi listThings 200');
  const ref = { $ref: '#/components/schemas/Thing' };
  const thing = { Thing: { type: 'object' } };
  assert.match(things(ref, thing), HASH);
  assert.notEqual(things(ref, { Thing: { type: 'object', maxProperties: 1 } }), things(ref, thing));
  assert.equal(things(ref, { ...thing, Other: { type: 'string' } }), things(ref, thing), 'a schema it does not lead to');
  // what stands beside a reference is read with it
  assert.notEqual(things({ ...ref, maxProperties: 3 }, thing), things({ ...ref, maxProperties: 2 }, thing));
  // schemas that refer to each other are each read once: the work grows with the contract, not with the ways through it
  const ring = (n, last) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`T${i}`, { type: 'object', maxProperties: i === n - 1 ? last : 1, properties: Object.fromEntries(Array.from({ length: n }, (_, j) => [`t${j}`, { $ref: `#/components/schemas/T${j}` }])) }]));
  const started = Date.now();
  const whole = things({ $ref: '#/components/schemas/T0' }, ring(40, 1));
  assert.match(whole, HASH);
  assert.notEqual(things({ $ref: '#/components/schemas/T0' }, ring(40, 2)), whole, 'the last of them changed');
  assert.ok(Date.now() - started < 10000, 'forty schemas that each refer to all forty');
  // a reference written as a value (the mapping of a discriminator) is followed like one
  const mapped = { oneOf: [{ type: 'object' }], discriminator: { propertyName: 'kind', mapping: { thing: '#/components/schemas/Thing' } } };
  assert.notEqual(things(mapped, { Thing: { type: 'object', maxProperties: 1 } }), things(mapped, thing));
  // a reference out of the document: the entry is then every contract file, and only then
  const out = { $ref: 'common.yaml#/Thing' };
  const common = text => ({ 'specs/contracts/common.yaml': text });
  assert.notEqual(things(out, {}, common('Thing: { type: object }\n')), things(out, {}, common('Thing: { type: string }\n')));
  assert.equal(things(ref, thing, common('Thing: { type: object }\n')), things(ref, thing, common('Thing: { type: string }\n')));
  assert.notEqual(things({ $ref: '#/components/schemas/Misspelt' }, thing, common('a: 1\n')), things({ $ref: '#/components/schemas/Misspelt' }, thing, common('a: 2\n')));

  // an error code: its entry, and what the file says of every entry
  const e = cited(base, 'errors NOT_FOUND');
  assert.match(e, HASH);
  assert.equal(cited(base, 'errors NO_SUCH_CODE'), null);
  const described = tree({ 'specs/contracts/errors.json': swap('Unknown path, unknown note id, or malformed id.', 'Unknown path or unknown note id.') });
  assert.notEqual(cited(described, 'errors NOT_FOUND'), e);
  assert.equal(cited(described, 'errors MALFORMED_REQUEST'), cited(base, 'errors MALFORMED_REQUEST'));
  const uri = tree({ 'specs/contracts/errors.json': swap('https://errors.notes.example/', 'https://errors.example/') });
  assert.notEqual(cited(uri, 'errors NOT_FOUND'), e);
  // a contract that does not parse is read as text: a name it holds is the whole of it
  const broken = tree({ 'specs/contracts/errors.json': t => t.slice(0, -4) });
  assert.match(cited(broken, 'errors NOT_FOUND'), HASH);
  assert.equal(cited(broken, 'errors NOT_FOUND'), cited(broken, 'errors MALFORMED_REQUEST'));
  assert.equal(cited(broken, 'errors NO_SUCH_CODE'), null);

  // a machine, a state or a transition: the machine it belongs to
  const m = cited(base, 'statecharts note');
  assert.match(m, HASH);
  for (const same of ['statecharts note.publish', 'statecharts draft', 'statecharts note.draft', 'statecharts published']) assert.equal(cited(base, same), m, same);
  assert.equal(cited(base, 'statecharts archived'), null);
  // any other name the file holds as a whole word: the tools cannot tell where it ends, so it is the whole contract
  const word = cited(base, 'statecharts PUBLISH');
  assert.match(word, HASH);
  assert.notEqual(word, m);
  assert.equal(cited(base, 'statecharts PUBLIS'), null);
  const guarded = tree({ 'specs/contracts/statecharts.json': swap('"A note is edited as a draft, then published once."', '"A note is edited, then published once."') });
  assert.notEqual(cited(guarded, 'statecharts note.publish'), m);
  assert.notEqual(cited(guarded, 'statecharts PUBLISH'), word);
  // what a contract file says of all its entries is part of each of them: its other members, but for the pointer to its own format
  const top = (file, more) => tree({ [`specs/contracts/${file}`]: t => JSON.stringify({ ...JSON.parse(t), ...more }) });
  assert.notEqual(cited(top('statecharts.json', { initial: 'draft' }), 'statecharts note'), m);
  assert.equal(cited(top('statecharts.json', { $schema: 'https://example.test/statecharts.schema.json' }), 'statecharts note'), m);
  assert.equal(cited(top('errors.json', { $schema: 'https://example.test/errors.schema.json' }), 'errors NOT_FOUND'), e);

  // a contract the tools read as text (DDL): the whole of it, for a name it holds, in any letter case
  const column = cited(base, 'schema notes.title');
  assert.match(column, HASH);
  assert.equal(cited(base, 'schema NOTES.Title'), column);
  assert.equal(cited(base, 'schema notes.colour'), null);
  assert.notEqual(cited(tree({ 'specs/contracts/schema.sql': t => `${t}\n-- one more line\n` }), 'schema notes.title'), column);
  assert.equal(cited(tree({ 'specs/contracts/schema.sql': t => `${t}\n\n`.replace(/\n/g, '\r\n') }), 'schema notes.title'), column);
  // a command, with the commands below it; a kind of contract the project does not have
  assert.equal(cited(base, 'cli list'), null);
  const commands = extra => ({ 'specs/contracts/cli.json': JSON.stringify({ name: 'notes', commands: [{ name: 'list', exit: [0] }, { name: 'list archived', exit: [0, ...extra] }, { name: 'add', exit: [0] }] }) });
  const list = cited(tree(commands([])), 'cli list');
  assert.match(list, HASH);
  assert.notEqual(cited(tree(commands([2])), 'cli list'), list);
  assert.notEqual(cited(tree({ 'specs/contracts/cli.json': JSON.stringify({ name: 'memo', commands: [{ name: 'list', exit: [0] }, { name: 'list archived', exit: [0] }, { name: 'add', exit: [0] }] }) }), 'cli list'), list, 'the program the commands belong to');
  assert.equal(cited(tree(commands([2])), 'cli add'), cited(tree(commands([])), 'cli add'));
  assert.equal(cited(tree(commands([])), 'cli remove'), null);
});

test('a profile rule is its row, and what the project overrides of it', () => {
  const base = tree();
  const rule = cited(base, 'profile OCC-3');
  assert.match(rule, HASH);
  assert.notEqual(cited(base, 'profile OCC-1'), rule);
  assert.equal(cited(base, 'profile OCC-99'), null);
  assert.equal(cited(base, 'profile HTTP-9 steps 10-12'), cited(base, 'profile HTTP-9'));
  const overridden = tree({ 'specs/contracts/manifest.json': t => JSON.stringify({ ...JSON.parse(t), profileOverrides: [{ rule: 'OCC-3', override: 'publishNote requires If-Match', decision: 'DEC006' }] }) });
  assert.notEqual(cited(overridden, 'profile OCC-3'), rule);
  assert.equal(cited(overridden, 'profile OCC-1'), cited(base, 'profile OCC-1'));
  // the profile as another folder holds it (a predictor workspace has its own copy): the row that was changed
  const conf = path.join(tree({}, { example: false }), 'config');
  fs.mkdirSync(path.join(conf, 'references'), { recursive: true });
  const profile = lf(fs.readFileSync(path.join(CONFIG, 'references/systems-standards.md'), 'utf8'));
  const row = profile.split('\n').find(l => /^\|\s*OCC-3\s*\|/.test(l));
  assert.ok(row);
  fs.writeFileSync(path.join(conf, 'references/systems-standards.md'), profile.replace(row, `${row} and more |`));
  assert.match(cited(base, 'profile OCC-3', conf), HASH);
  assert.notEqual(cited(base, 'profile OCC-3', conf), rule);
  assert.equal(cited(base, 'profile OCC-1', conf), cited(base, 'profile OCC-1'));
});

test('what the requests of a case run against: what every build is started with, the seed data, and the hooks the case runs', () => {
  const base = tree();
  const e = B.environment(B.read(base, CONFIG));
  assert.deepEqual(Object.keys(e), ['buildEnv', 'observedHeaders', 'principals', 'seed', 'adapters', 'errors', 'defaultSetup', 'hooks', 'sql']);
  assert.deepEqual([e.seed, e.adapters, e.defaultSetup, Object.keys(e.hooks), e.sql], [null, null, ['reset'], ['reset'], null]);
  assert.match(e.errors, HASH);
  const then = reading(base);
  const c = predictionOf(['SPEC §5.1']);
  const why = (files, kase = c) => B.stands(kase, then, reading(tree(files)), true);
  const RUNS = 'what its requests run against changed: ';
  assert.equal(why({}), null);
  assert.equal(why(config(x => ({ ...x, buildEnv: { ...x.buildEnv, TZ: 'Europe/Madrid' } }))), `${RUNS}\`buildEnv\``);
  assert.equal(why(config(x => ({ ...x, buildEnv: Object.fromEntries(Object.entries(x.buildEnv).reverse()) }))), null, 'the order of its members is not a change');
  const { buildEnv, principals, ...plain } = JSON.parse(fs.readFileSync(path.join(base, 'specs/fixtures/oracle.config.json'), 'utf8'));
  assert.equal(B.stands(c, reading(tree(config(() => plain))), reading(tree(config(() => ({ ...plain, buildEnv: {}, principals: {} })))), true), null, 'none stated, and an empty one');
  assert.equal(why(config(x => ({ ...x, observedHeaders: ['X-Total-Count'] }))), `${RUNS}\`observedHeaders\``);
  assert.equal(why(config(x => ({ ...x, observedHeaders: [] }))), null, 'none named, and none');
  const named = reading(tree(config(x => ({ ...x, observedHeaders: ['X-Total-Count', 'X-Request-Id'] }))));
  assert.equal(B.stands(c, named, reading(tree(config(x => ({ ...x, observedHeaders: ['x-request-id', 'x-total-count'] })))), true), null, 'a header is its name in any letters, and the list has no order');
  assert.equal(why(config(x => ({ ...x, principals: { first: { headers: { authorization: 'Bearer {{$env:TOKEN}}' } } } }))), `${RUNS}\`principals\``);
  assert.equal(why({ 'specs/fixtures/seed/notes.sql': '-- a note\n' }), `${RUNS}the seed data`);
  assert.equal(why({ 'specs/fixtures/adapters/run.cjs': '// an adapter\n' }), `${RUNS}the adapters`);
  assert.equal(why({ ...config(x => ({ ...x, buildEnv: {} })), 'specs/fixtures/seed/notes.sql': '-- a note\n' }), `${RUNS}\`buildEnv\`, the seed data`);
  // the hooks: those the case runs, which are the project's default ones unless it names its own
  const hooks = config(x => ({ ...x, hooks: { reset: { ...x.hooks.reset, args: ['-c', 'true'] }, two: { cmd: 'true' } } }));
  assert.equal(why(hooks), `${RUNS}the hook \`reset\``);
  assert.equal(why(hooks, predictionOf(['SPEC §5.1'], ['reset'])), `${RUNS}the hook \`reset\``);
  assert.equal(why(hooks, { ...c, setup: [] }), null, 'a case that runs no hook');
  assert.equal(why(hooks, predictionOf(['SPEC §5.1'], ['two'])), `${RUNS}the hook \`two\``);
  // a hook is the command it runs: how long it may take is not part of it
  assert.equal(why(config(x => ({ ...x, hooks: { reset: { ...x.hooks.reset, timeoutMs: 120000 } } }))), null);
  assert.equal(why(config(x => ({ ...x, hooks: { reset: { ...x.hooks.reset, env: { MODE: 'empty' } } } }))), `${RUNS}the hook \`reset\``);
  // the command that answers a `query` step: for a case that has one
  const sql = more => config(x => ({ ...x, adapters: { sql: { cmd: 'psql', args: ['-c', '{{sql}}'], ...more } } }));
  const asks = { ...c, steps: [{ query: { sql: 'select count(*) from notes' } }] };
  assert.equal(why(sql({})), null);
  assert.equal(why(sql({}), asks), `${RUNS}the adapter of its \`query\` steps (\`adapters.sql\`)`);
  assert.equal(B.stands(asks, reading(tree(sql({}))), reading(tree(sql({ timeoutMs: 5 }))), true), null);
  assert.equal(B.stands(asks, reading(tree(sql({}))), reading(tree(sql({ env: { PGDATABASE: 'other' } }))), true), `${RUNS}the adapter of its \`query\` steps (\`adapters.sql\`)`);
  const more = config(x => ({ ...x, defaultSetup: ['reset', 'two'], hooks: { ...x.hooks, two: { cmd: 'true' } } }));
  assert.equal(why(more), `${RUNS}\`defaultSetup\``);
  assert.equal(why(more, predictionOf(['SPEC §5.1'], ['reset'])), null, 'a case that names its hooks does not run the default ones');
  // not part of it: how a build is reached, the paths the spec leaves free, what the generator is told
  assert.equal(why(config(x => ({ ...x, targets: {}, variablePaths: [], profileCases: {}, readiness: {} }))), null);
  // the error table of the profile, as another folder holds it
  const conf = path.join(tree({}, { example: false }), 'config');
  fs.mkdirSync(path.join(conf, 'references'), { recursive: true });
  fs.copyFileSync(path.join(CONFIG, 'references/systems-standards.md'), path.join(conf, 'references/systems-standards.md'));
  fs.writeFileSync(path.join(conf, 'canonical-errors.json'), '{}');
  assert.equal(B.stands(c, then, reading(base, conf), true), `${RUNS}the error table of the profile`);
  // a project without a configuration yet: nothing to run against, and nothing that changed
  const bare = tree({}, { example: false });
  assert.deepEqual(B.environment(B.read(bare, conf)).defaultSetup, []);
  assert.equal(B.stands(predictionOf(['DEC001']), reading(bare, conf), reading(bare, conf), false), null);
});

test('why a prediction no longer stands: what it cites, then what it runs against, then what no tool can follow', () => {
  const base = tree();
  const then = reading(base);
  const now = reading(tree({ 'specs/SPEC.md': t => swap('Hard delete in any state', 'Soft delete in any state')(swap('max 100).', 'max 50).')(swap('of a published note never change.', 'of a published note never change again.')(t))) }));
  const CITES = 'what it cites changed: ';
  assert.equal(B.stands(predictionOf(['SPEC §5.1', 'profile OCC-1', 'openapi createNote 201', 'SPEC V3']), then, now, true), null);
  assert.equal(B.stands(predictionOf(['SPEC §5.2', 'SPEC §5.1']), then, now, true), `${CITES}SPEC §5.2`);
  assert.equal(B.stands(predictionOf(['SPEC §13 limits', 'SPEC §5', 'SPEC §13']), then, now, true), `${CITES}SPEC §13, SPEC §5`, 'a text cited twice is named once');
  assert.equal(B.stands(predictionOf(['SPEC §13', 'SPEC §5', 'SPEC §5.2', 'SPEC §8 V2']), then, now, true), `${CITES}SPEC §13, SPEC §5, SPEC §5.2, … (4)`);
  // `SPEC §8 V3` cites the invariant: the section says where it stands, and another bullet of that section is not what was read
  assert.equal(B.stands(predictionOf(['SPEC §8 V3']), then, now, true), null);
  assert.equal(B.stands(predictionOf(['SPEC §8 V2']), then, now, true), `${CITES}SPEC V2`);
  assert.equal(B.stands(predictionOf(['SPEC §8, and V3 with it']), then, now, true), `${CITES}SPEC §8`, 'a section and an invariant, each cited');
  // a text that is no longer there, or was not there for the author
  const gone = reading(tree({ 'specs/SPEC.md': t => t.replace(/^- \*\*V4:\*\*.*$/m, '') }));
  assert.equal(B.stands(predictionOf(['SPEC V4', 'SPEC V3']), then, gone, true), `${CITES}SPEC V4 (no longer there)`);
  assert.equal(B.stands(predictionOf(['SPEC V4', 'SPEC V3']), gone, then, true), `${CITES}SPEC V4 (not there then)`);
  // what it cites is said before what it runs against
  const both = reading(tree({ 'specs/SPEC.md': swap('max 100).', 'max 50).'), 'specs/fixtures/seed/notes.sql': '-- a note\n' }));
  assert.equal(B.stands(predictionOf(['SPEC §13']), then, both, true), `${CITES}SPEC §13`);
  assert.equal(B.stands(predictionOf(['SPEC §5.1']), then, both, true), 'what its requests run against changed: the seed data');
  // a citation no tool can follow: its prediction stands while no file has changed, and not after
  const blind = predictionOf(['SPEC §5.1', 'the product owner, 3 March', 'SPEC §99']);
  assert.equal(B.stands(blind, then, then, false), null);
  assert.equal(B.stands(blind, then, then, true), 'it cites what no tool can follow ("the product owner, 3 March", … (2)), and files have changed since');
  assert.equal(B.stands(predictionOf(['SPEC §5.1', 'wireframes/list.html']), then, then, true), 'it cites what no tool can follow ("wireframes/list.html"), and files have changed since');
  // a decision row says why and a recording where from: neither is a text to follow
  assert.equal(B.stands(predictionOf(['DEC002', 'recorded:default@2026-12-01', 'SPEC §5.1']), then, now, true), null);
  assert.equal(B.stands(predictionOf(['DEC002', 'recorded:default@2026-12-01']), then, then, true), 'it cites no source a tool can follow, and files have changed since');
  assert.equal(B.stands(predictionOf(['DEC002']), then, then, false), null);
  assert.equal(B.stands({ id: 'X-002', steps: [] }, then, then, true), 'it cites no source a tool can follow, and files have changed since');
});

test('the record a receipt keeps reads as the files did, and says nothing when it is not one', () => {
  const base = tree();
  const cases = L.loadCases(L.projectPaths(base)).cases.filter(c => !c.probe);
  assert.ok(cases.length > 15);
  const record = JSON.parse(JSON.stringify(B.snapshot(B.read(base, CONFIG), cases)));
  assert.deepEqual(Object.keys(record), ['cited', 'environment']);
  assert.deepEqual(Object.keys(record.cited), Object.keys(record.cited).slice().sort());
  assert.ok(Object.keys(record.cited).length > 40 && Object.values(record.cited).every(h => HASH.test(h)));
  assert.ok(!Object.keys(record.cited).some(k => /^(DEC|recorded:)/.test(k)), 'only what is a text of the frozen set');
  // every case of the example cites what a tool can follow, and stands against the files it was read from
  const kept = B.stored(record);
  for (const c of cases) assert.equal(B.stands(c, kept, reading(base), true), null, c.id);
  // against a project that changed it says what a reading of the earlier files would say
  const changed = tree({ 'specs/SPEC.md': swap('max 100).', 'max 50).'), ...config(x => ({ ...x, buildEnv: {} })) });
  for (const c of cases) assert.equal(B.stands(c, kept, reading(changed), true), B.stands(c, reading(base), reading(changed), true), c.id);
  assert.equal(B.stands(cases.find(c => c.id === 'NOTE-012'), kept, reading(changed), true), 'what it cites changed: SPEC §13');
  assert.equal(B.stands(cases.find(c => c.id === 'NOTE-010'), kept, reading(changed), true), 'what its requests run against changed: `buildEnv`');
  // what is not such a record
  const env = record.environment;
  for (const bad of [undefined, null, 'x', [], {}, { cited: {} }, { cited: {}, environment: {} }, { cited: [], environment: env }, { cited: record.cited, environment: { ...env, hooks: null } },
    { cited: record.cited, environment: { ...env, seed: 3 } }, { cited: record.cited, environment: { ...env, defaultSetup: 'reset' } }, { cited: record.cited, environment: { ...env, sql: undefined } }]) assert.equal(B.stored(bad), null, JSON.stringify(bad));
  assert.ok(B.stored({ cited: {}, environment: env }));
});
