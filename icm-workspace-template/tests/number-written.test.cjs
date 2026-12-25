#!/usr/bin/env node
'use strict';
/**
 * A number in a response: an integer is written in plain digits (profile SER-15), and the oracle sees how each
 * number of a response was written.
 *
 * A JSON reader gives `1`, `1.0` and `1e0` as one value, so a comparison of values cannot tell a build that answers
 * `"version": 1.0` from one that answers `"version": 1`. A client that reads the member into an integer type can.
 * The oracle therefore keeps, beside the value it read, how every integer was written that was not written in plain
 * digits, and holds a number to that wherever a step states it. Three parts:
 *
 *   - the reading (sdd-lib.cjs: plainInteger, integersNotPlain) and the matcher that holds a number to it: no build;
 *   - builds whose answers this file writes character by character: `run`, `diff`, `repeat`, `unnoticed` and
 *     `record`, a step that sends two requests at once, a command that prints JSON, and a project that overrides
 *     the rule;
 *   - the reference build of the example and the variant of it that writes a version as 1.0, told apart by `diff`
 *     and `repeat`. That every case stating a version fails on that variant is in tests/oracle-reference.test.cjs;
 *     that a build which keeps the float it parsed fails the derived case of a body number is in
 *     tests/number-forms.test.cjs; that a demo keeps such a body as the text it was is in tests/demo-transcript.test.cjs.
 *
 *   node --test tests/number-written.test.cjs
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const reference = require('./reference/notes-service.cjs');
const { prepare } = require('./reference/harness.cjs');

const TEMPLATE = path.resolve(__dirname, '..');
const ORACLE = path.join(TEMPLATE, 'specs/.sdd/scripts/oracle.cjs');
const L = require(path.join(TEMPLATE, 'specs/.sdd/scripts/sdd-lib.cjs'));

const scratch = [];
process.on('exit', () => {
  if (process.env.SDD_TEST_KEEP) return;
  for (const dir of scratch) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a locked file: left to the system */ } }
});

/** The failure a step reports for an integer that is not written in plain digits. */
const form = (at, text, value) => ({ path: at, reason: `an integer written ${text}, not in plain digits (SER-15)`, expected: value, written: text });
const ruleOf = id => fs.readFileSync(path.join(TEMPLATE, 'specs/.sdd/_config/references/systems-standards.md'), 'utf8').split(/\r?\n/).find(line => line.startsWith(`| ${id} |`));

/** A sequence of numbers that is the same at every run (mulberry32). */
function sequence(seed) {
  let a = seed;
  const next = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return n => Math.floor(next() * n);
}

// ========== the reading ==========

test('the profile says how a number is written in a response (SER-15)', () => {
  const rule = ruleOf('SER-15');
  assert.ok(rule, 'the profile has the rule');
  assert.ok(rule.includes('A number whose value is an integer is written as an integer: an optional `-` and digits, with no fraction and no exponent (`1`, never `1.0` or `1e0`; zero is `0`).'), rule);
  assert.ok(rule.includes('It holds in every JSON document a build sends: a response body, and what a command prints (CLI-2).'), rule);
  assert.ok(rule.includes('A number with a fraction has no required form'), rule);
  // The rule of a request stays the one before it: a body number by its value, a query number by its form.
  assert.ok(ruleOf('SER-14').startsWith('| SER-14 | A number in a request. In a JSON body it counts by its value, however it is written'));
});

/** What plainInteger answers for a JSON number: the integer it is, in plain digits, or null. */
const READ = {
  // already in plain digits
  0: '0', 1: '1', '-1': '-1', 10: '10', 1000000000000000: '1000000000000000', 9007199254740991: '9007199254740991', '-9007199254740991': '-9007199254740991',
  // an integer written another way
  '1.0': '1', '1.000': '1', '1e0': '1', '1E0': '1', '1e+0': '1', '1e-0': '1', '10e-1': '1', '100e-2': '1', '0.1e1': '1', '0.5e1': '5', '1.50e1': '15',
  '1e2': '100', '-12.000': '-12', '-7e+0': '-7', '1e15': '1000000000000000', '9007199254740991.0': '9007199254740991', '900719925474099.1e1': '9007199254740991',
  // zero has one form
  '-0': '0', '0.0': '0', '-0.0': '0', '0e5': '0', '0E-5': '0',
  // a number with a fraction, however small
  '1.5': null, '0.1': null, '1e-1': null, '100e-3': null, '-2.50': null, '1.0000000000000000001': null, '1e-400': null, '1e-999999999': null,
  // outside the range a double holds exactly (SER-13): no form is asked of it
  9007199254740992: null, 9007199254740993: null, '-9007199254740992': null, '1e16': null, '1e400': null, '1e999999999': null, 123456789012345678901234567890: null,
  // not a JSON number
  '': null, abc: null, '+1': null, '1.': null, '.5': null, '0x10': null, ' 1': null, NaN: null, Infinity: null,
};

test('plainInteger: the integer a JSON number is, in plain digits, read digit by digit', () => {
  for (const [token, plain] of Object.entries(READ)) assert.equal(L.plainInteger(token), plain, JSON.stringify(token));
  // Against another computation of the same thing: the value as a fraction of two whole numbers.
  const exact = token => {
    const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token);
    const shift = Number(m[4] || 0) - (m[3] || '').length;
    const digits = BigInt(m[2] + (m[3] || ''));
    const [num, den] = shift >= 0 ? [digits * 10n ** BigInt(shift), 1n] : [digits, 10n ** BigInt(-shift)];
    if (num % den !== 0n || num / den > 9007199254740991n) return null;
    return num === 0n ? '0' : m[1] + String(num / den);
  };
  const pick = sequence(27);
  const digits = n => Array.from({ length: n }, () => String(pick(10))).join('');
  const kinds = { plain: 0, otherwise: 0, none: 0 };
  for (let k = 0; k < 20000; k++) {
    const whole = pick(5) === 0 ? '0' : String(1 + pick(9)) + digits(pick(3) ? pick(4) : pick(19));
    const fraction = pick(2) ? `.${pick(2) ? '0'.repeat(1 + pick(4)) : digits(1 + pick(5))}` : '';
    const exponent = pick(2) ? `${pick(2) ? 'e' : 'E'}${['', '+', '-'][pick(3)]}${pick(pick(8) ? 6 : 30)}` : '';
    const token = `${pick(3) === 0 ? '-' : ''}${whole}${fraction}${exponent}`;
    JSON.parse(token);
    const want = exact(token);
    assert.equal(L.plainInteger(token), want, token);
    kinds[want === null ? 'none' : want === token ? 'plain' : 'otherwise']++;
  }
  // The sample holds each kind many times over: integers as they should be written, integers written another way, and the rest.
  assert.ok(Object.values(kinds).every(n => n > 1500), JSON.stringify(kinds));
});

/** JSON texts, and where each holds an integer that is not in plain digits. */
const TEXTS = [
  ['{"a":1,"b":1.0,"c":[1e0,{"d":-0,"e":"1.0","f":2.5}],"g":{"h":10e-1}}', { '.b': '1.0', '.c[0]': '1e0', '.c[1].d': '-0', '.g.h': '10e-1' }],
  ['1.0', { '': '1.0' }],
  ['1', null],
  [' [ 1 , 2.0 , "x\\"1.0" , {} , [] , [[3E0]] ] \n', { '[1]': '2.0', '[5][0][0]': '3E0' }],
  ['{"t":true,"f":false,"n":null,"s":"","z":0.0}', { '.z': '0.0' }],
  ['{"s":"1.0","t":"{\\"n\\":1.0}","u":"\\\\","v":[1.5,2.5e-1,12345678901234567890.0]}', null],
  ['{}', null], ['[]', null], ['"1.0"', null], ['null', null], ['true', null],
  // a name written with an escape is the name it reads as
  ['{"\\u0061":1.0,"b\\"c":2.0,"":3.0}', { '.a': '1.0', '.b"c': '2.0', '.': '3.0' }],
  // a name given twice: the member is the last one, as JSON.parse reads it
  ['{"a":1.0,"a":1}', null],
  ['{"a":1,"a":1.0}', { '.a': '1.0' }],
  ['{"a":{"b":1.0},"a":2}', null],
  ['{"a":{"b":1.0},"a":{"c":2.0}}', { '.a.c': '2.0' }],
  ['{"a":1,"a":{"b":2.0}}', { '.a.b': '2.0' }],
  // a path that two values share says nothing of either
  ['{"k.x":1.0,"k":{"x":1}}', null],
  ['{"k.x":1,"k":{"x":1.0}}', null],
  ['{"a[0]":2.0,"a":[2]}', null],
  ['{"a.b":{"c":3e0},"a":{"b.c":4.0}}', null],
  // ... and a dotted name whose path is its own is a place like another
  ['{"k.x":1.0,"k":{"y":1}}', { '.k.x': '1.0' }],
  ['{"a[0]":2.0,"a":[]}', { '.a[0]': '2.0' }],
  ['{"x":1.0,"y.z":2}', { '.x': '1.0' }],
];

test('integersNotPlain: where a JSON text holds an integer that is not in plain digits, by the path a failure names', () => {
  for (const [text, places] of TEXTS) {
    JSON.parse(text);
    assert.deepEqual(L.integersNotPlain(text), places, text);
  }
  // Random documents, each written by a writer that knows where it put what.
  const pick = sequence(15);
  const blank = () => [' ', '', '', '\n', '\t', '\r\n'][pick(6)];
  let places = 0;
  for (let k = 0; k < 3000; k++) {
    const expected = {};
    const write = (depth, at) => {
      const kind = pick(depth > 3 ? 5 : 7);
      if (kind === 0) {
        const v = pick(1000) - 300;
        const text = [String(v), `${v}.0`, `${v}e0`, `${v}.00E+0`, `${v}0e-1`][pick(5)];
        if (text !== String(v)) expected[at] = text;
        return text;
      }
      if (kind === 1) return ['"1.0"', '"a\\"b 2.0"', '"\\\\"', '"{[1e0]}"', '""'][pick(5)];
      if (kind === 2) return ['true', 'false', 'null'][pick(3)];
      if (kind === 3) return `${pick(50)}.${1 + pick(9)}`;
      if (kind === 4) return pick(2) ? '{}' : '[]';
      if (kind === 5) return `[${blank()}${Array.from({ length: 1 + pick(3) }, (_, i) => write(depth + 1, `${at}[${i}]`)).join(`${blank()},${blank()}`)}${blank()}]`;
      return `{${blank()}${['a', 'b', 'c_d', 'e'].slice(0, 1 + pick(4)).map(name => `"${name}"${blank()}:${blank()}${write(depth + 1, `${at}.${name}`)}`).join(`${blank()},${blank()}`)}${blank()}}`;
    };
    const text = blank() + write(0, '') + blank();
    JSON.parse(text);
    assert.deepEqual(L.integersNotPlain(text) || {}, expected, text);
    places += Object.keys(expected).length;
  }
  assert.ok(places > 500, `${places} place(s) in the sample`);
});

test('a step that states a number holds it to how an integer is written, and a step that does not state it holds nothing', () => {
  const held = (expected, actual, written, mode = 'exact') => L.matchJson(expected, actual, { mode, written }, 'body');
  // a literal: the member, an element, the whole body, and zero
  assert.deepEqual(held({ n: 1 }, { n: 1 }, { 'body.n': '1.0' }), [form('body.n', '1.0', 1)]);
  assert.deepEqual(held([1, 2], [1, 2], { 'body[1]': '2.0' }), [form('body[1]', '2.0', 2)]);
  assert.deepEqual(held(1, 1, { body: '1e0' }), [form('body', '1e0', 1)]);
  assert.deepEqual(held({ n: 0 }, { n: -0 }, { 'body.n': '-0' }), [form('body.n', '-0', 0)]);
  // another value is said as that, and once
  assert.deepEqual(held({ n: 2 }, { n: 1 }, { 'body.n': '1.0' }), [{ path: 'body.n', reason: 'value mismatch', expected: 2, actual: 1 }]);
  assert.deepEqual(held({ n: { $eq: 2 } }, { n: 1 }, { 'body.n': '1.0' }), [{ path: 'body.n', reason: 'value mismatch', expected: 2, actual: 1 }]);
  assert.deepEqual(held({ n: { $type: 'integer', $regex: '^1$' } }, { n: 1 }, { 'body.n': '1.0' }), [{ path: 'body.n', reason: 'expected to match /^1$/', actual: 1 }]);
  // a type that names a number
  assert.deepEqual(held({ n: { $type: 'integer' } }, { n: 1 }, { 'body.n': '1.0' }), [form('body.n', '1.0', 1)]);
  assert.deepEqual(held({ n: { $type: 'number' } }, { n: 1 }, { 'body.n': '1.0' }), [form('body.n', '1.0', 1)]);
  assert.deepEqual(held({ n: { $type: 'string' } }, { n: 1 }, { 'body.n': '1.0' }), [{ path: 'body.n', reason: 'expected $type string', actual: 1 }]);
  // $eq, with all it encloses; a place beside it whose path only begins the same is not in it
  assert.deepEqual(held({ n: { $eq: 1 } }, { n: 1 }, { 'body.n': '1.0' }), [form('body.n', '1.0', 1)]);
  assert.deepEqual(
    held({ box: { $eq: { a: [1, { b: 2 }] } }, boxes: { $any: true } }, { box: { a: [1, { b: 2 }] }, boxes: 4 }, { 'body.box.a[0]': '1.0', 'body.box.a[1].b': '2e0', 'body.boxes': '4.0' }),
    [form('body.box.a[0]', '1.0', 1), form('body.box.a[1].b', '2e0', 2)],
  );
  assert.deepEqual(held({ n: { $eq: 1, $type: 'integer' } }, { n: 1 }, { 'body.n': '1.0' }), [form('body.n', '1.0', 1)], 'said once');
  // $oneOf holds what the alternative that the value meets holds
  assert.deepEqual(held({ n: { $oneOf: [1, 2] } }, { n: 1 }, { 'body.n': '1.0' }), [form('body.n', '1.0', 1)]);
  assert.deepEqual(held({ n: { $oneOf: [{ $type: 'string' }, { $type: 'integer' }] } }, { n: 1 }, { 'body.n': '1.0' }), [form('body.n', '1.0', 1)]);
  assert.deepEqual(held({ n: { $oneOf: [1, { $any: true }] } }, { n: 1 }, { 'body.n': '1.0' }), []);
  assert.deepEqual(held({ n: { $oneOf: [3, 4] } }, { n: 1 }, { 'body.n': '1.0' }), [{ path: 'body.n', reason: 'matches none of $oneOf', expected: [3, 4], actual: 1 }]);
  // nothing states it: $any, a member that `subset` leaves out, a container stated by its type alone
  assert.deepEqual(held({ n: { $any: true } }, { n: 1 }, { 'body.n': '1.0' }), []);
  assert.deepEqual(held({ m: 'x' }, { m: 'x', n: 1 }, { 'body.n': '1.0' }, 'subset'), []);
  assert.deepEqual(held({ box: { $type: 'object' }, list: { $type: 'array' } }, { box: { n: 1 }, list: [1] }, { 'body.box.n': '1.0', 'body.list[0]': '1.0' }), []);
  // ... and stated under `subset` it is held
  assert.deepEqual(held({ n: 1 }, { m: 'x', n: 1 }, { 'body.n': '1.0' }, 'subset'), [form('body.n', '1.0', 1)]);
  // Without the record of how a response was written a comparison is by value, as it was.
  for (const written of [null, undefined, {}]) assert.deepEqual(held({ n: 1, t: { $type: 'integer' }, u: { $eq: [3] }, v: { $oneOf: [4] } }, { n: 1, t: 2, u: [3], v: 4 }, written), []);
  assert.deepEqual(L.matchJson({ n: 1 }, { n: 1 }, { mode: 'exact' }), []);
});

// ========== builds whose answers are written here ==========

/** One build: it answers a path with the text given for it, character by character. */
function serve(answers) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        const at = req.url.split('?')[0];
        if (at === '/healthz') { res.writeHead(200); res.end('ok'); return; }
        const text = answers[at];
        res.writeHead(text === undefined ? 404 : 200, { 'content-type': 'application/json' });
        res.end(text === undefined ? '{"error":"no such path"}' : text);
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

/**
 * A throwaway project with `cases` as its only cases. Each name of `builds` is a target: { <path>: <the text it
 * answers with>, $env: <what a command of that target reads> }.
 */
async function project(t, cases, builds, config = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-written-'));
  scratch.push(root);
  const servers = [];
  const targets = {};
  for (const [name, { $env = {}, ...answers }] of Object.entries(builds)) {
    const srv = await serve(answers);
    servers.push(srv);
    targets[name] = { baseUrl: `http://127.0.0.1:${srv.address().port}`, env: $env };
  }
  t.after(() => Promise.all(servers.map(srv => new Promise(done => { srv.close(done); if (srv.closeAllConnections) srv.closeAllConnections(); }))));
  const at = rel => path.join(root, rel);
  const write = (rel, content) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), typeof content === 'string' ? content : JSON.stringify(content, null, 2)); };
  write('specs/fixtures/oracle.config.json', { targets, readiness: { http: { path: '/healthz' } }, ...config });
  write('specs/fixtures/cases/unit.json', { suite: 'unit', cases });
  // The builds answer from this process: spawn, never spawnSync.
  const oracle = (...args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ORACLE, ...args, '--root', root], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) { stream.setEncoding('utf8'); stream.on('data', c => { out += c; }); }
    child.on('error', reject);
    child.on('close', code => resolve({ code, out }));
  });
  return {
    root, at, write, oracle,
    text: rel => fs.readFileSync(at(rel), 'utf8'),
    json: rel => JSON.parse(fs.readFileSync(at(rel), 'utf8')),
    report: name => JSON.parse(fs.readFileSync(at(`specs/logs/oracle/${name}.json`), 'utf8')),
    /** The project overrides SER-15 (SPEC §11, manifest.profileOverrides), or no longer does. */
    override: on => write('specs/contracts/manifest.json', {
      projectType: 'backend-service',
      interfaces: ['http'],
      artifacts: {},
      profileOverrides: on ? [{ rule: 'SER-15', override: 'A number is written as the service this one replaces writes it.', decision: 'DEC003' }] : [],
    }),
  };
}

const get = (at, expect) => ({ http: { method: 'GET', path: at }, ...(expect ? { expect } : {}) });
const oneCase = (id, title, steps) => ({ id, title, phase: 1, derivedFrom: ['SPEC §5.1'], steps });
/** A number past 2^53: no double holds it, and no form is asked of it (SER-13 is what it breaks). */
const BIG = '12345678901234567890';
const STATED = { count: 2, items: [1, 2], nested: { zero: 0, ratio: 1.5 }, label: '2.0', big: Number(BIG) };

/** Every integer in plain digits. */
const PLAIN = {
  '/stated': `{"count":2,"items":[1,2],"nested":{"zero":0,"ratio":1.5},"label":"2.0","big":${BIG}}`,
  '/typed': '{"count":2,"total":3}',
  '/free': '{"count":2,"more":{"n":4},"list":[5]}',
  '/choice': '{"n":1}',
  '/whole': '{"box":{"a":[1,{"b":2}]}}',
  '/ok': '{"ok":true}',
  '/seq': '{"seq":7,"turn":1}',
  '/load': '{"load":2.5}',
  $env: { COUNT_JSON: '{"count":2}' },
};
/** The same values, as a build writes them that keeps its integers as floats. The fraction, the text and the long number are as they were. */
const FLOAT = {
  '/stated': `{"count":2.0,"items":[1,2e0],"nested":{"zero":-0,"ratio":1.5},"label":"2.0","big":${BIG}}`,
  '/typed': '{"count":2.0,"total":3.0}',
  '/free': '{"count":2.0,"more":{"n":4.0},"list":[5.0]}',
  '/choice': '{"n":1.0}',
  '/whole': '{"box":{"a":[1.0,{"b":2}]}}',
  '/ok': '{"ok":true}',
  '/seq': '{"seq":9.0,"turn":1.0}',
  '/load': '{"load":3.0}',
  $env: { COUNT_JSON: '{"count":2.0}' },
};
/** A second build of that kind: another value where the spec leaves one free, and one integer written a third way. */
const FLOAT_TOO = { ...FLOAT, '/stated': FLOAT['/stated'].replace('"count":2.0', '"count":2e0'), '/seq': '{"seq":11.0,"turn":1.0}' };

const CASES = [
  oneCase('NUM-001', 'Every member stated by its value', [get('/stated', { status: 200, body: STATED })]),
  oneCase('NUM-002', 'A number stated by its type', [get('/typed', { status: 200, body: { count: { $type: 'integer' }, total: { $type: 'number' } } })]),
  oneCase('NUM-003', 'Numbers that no step states', [
    get('/free', { status: 200, bodyMatch: 'subset', body: { more: { $type: 'object' }, list: { $any: true } } }),
    get('/free', { status: 200 }),
  ]),
  oneCase('NUM-004', 'One of two values', [get('/choice', { status: 200, body: { n: { $oneOf: [1, 2] } } })]),
  oneCase('NUM-005', 'A member stated whole', [get('/whole', { status: 200, body: { box: { $eq: { a: [1, { b: 2 }] } } } })]),
  // The expectations are in the other order than the requests: a response is given to the expectation it meets.
  oneCase('NUM-006', 'Two requests at once', [{ parallel: [{ method: 'GET', path: '/ok' }, { method: 'GET', path: '/stated' }], expect: { responses: [{ status: 200, body: STATED }, { status: 200, body: { ok: true } }] } }]),
  oneCase('NUM-007', 'A command that prints JSON', [{ run: { cmd: 'node', args: ['-e', 'process.stdout.write(process.env.COUNT_JSON)'] }, expect: { exitCode: 0, stdoutJson: { count: 2 } } }]),
  oneCase('NUM-008', 'A number the spec declares free', [get('/seq', { status: 200, body: { seq: { $type: 'integer' }, turn: 1 } })]),
  // A member declared `number` whose value differs from build to build: 2.5 in one, a whole 3 in the other.
  oneCase('NUM-009', 'A free number that is whole in one build only', [get('/load', { status: 200, body: { load: { $type: 'number' } } })]),
];
const CONFIG = { variablePaths: ['$.seq', '$.load'] };

/** { <case>: ["<step> <path> <the number as written>"] } for the cases of a run that did not pass. */
const failing = report => Object.fromEntries(report.results.filter(r => r.status !== 'pass').map(r => [r.id, r.failures.map(f => `${f.step} ${f.path} ${f.written}`)]));
/** What `run` holds the build of floats to: every integer a step states, and none that no step states (NUM-003). */
const HELD = {
  'NUM-001': ['1 body.count 2.0', '1 body.items[1] 2e0', '1 body.nested.zero -0'],
  'NUM-002': ['1 body.count 2.0', '1 body.total 3.0'],
  'NUM-004': ['1 body.n 1.0'],
  'NUM-005': ['1 body.box.a[0] 1.0'],
  // the response is named by the place of its request in the step
  'NUM-006': ['1 responses[1].body.count 2.0', '1 responses[1].body.items[1] 2e0', '1 responses[1].body.nested.zero -0'],
  'NUM-007': ['1 stdoutJson.count 2.0'],
  'NUM-008': ['1 body.seq 9.0', '1 body.turn 1.0'],
  // The rule goes by the value, not by the declared type: a whole value of a `number` is written without a fraction.
  'NUM-009': ['1 body.load 3.0'],
};
/** { <case>: ["<step> <where> <path>: <reason>; A=… B=…"] } for the divergences of a comparison. */
const divergences = report => {
  const out = {};
  for (const d of report.divergences) (out[d.case] = out[d.case] || []).push(`${d.step} ${d.where} ${d.path}: ${d.reason}; A=${JSON.stringify(d.a)} B=${JSON.stringify(d.b)}`);
  return out;
};
const DIFFERENTLY = 'the number is written differently (SER-15)';
const ONE_ONLY = 'declared-variable number is written in plain digits by one of the two only (SER-15)';

test('run: a build that writes an integer with a fraction or an exponent fails every step that states the number', async t => {
  const p = await project(t, CASES, { default: PLAIN, float: FLOAT }, CONFIG);

  const plain = await p.oracle('run');
  assert.equal(plain.code, 0, plain.out);
  assert.deepEqual([p.report('run-default').passed, failing(p.report('run-default'))], [CASES.length, {}]);

  const float = await p.oracle('run', '--target', 'float');
  assert.equal(float.code, 1, float.out);
  assert.deepEqual(failing(p.report('run-float')), HELD, float.out);
  // The line says the place, what was written and the rule; "expected" is the number in plain digits.
  for (const line of [
    'step 1 body.count: an integer written 2.0, not in plain digits (SER-15); expected 2',
    'step 1 body.items[1]: an integer written 2e0, not in plain digits (SER-15); expected 2',
    'step 1 body.nested.zero: an integer written -0, not in plain digits (SER-15); expected 0',
    'step 1 responses[1].body.count: an integer written 2.0, not in plain digits (SER-15); expected 2',
    'step 1 stdoutJson.count: an integer written 2.0, not in plain digits (SER-15); expected 2',
  ]) assert.ok(float.out.split('\n').some(l => l.trim() === line), `${line}\n${float.out}`);
  assert.doesNotMatch(float.out, /no order-insensitive assignment|matches none of \$oneOf|value mismatch/, 'nothing but the way a number is written is wrong');
  const report = p.report('run-float');
  assert.deepEqual(report.results.find(r => r.id === 'NUM-001').failures[0], { step: 1, stepId: null, ...form('body.count', '2.0', 2) });
  assert.deepEqual([report.passed, report.failed, report.errored], [1, 8, 0]);

  // A project that overrides the rule writes its numbers its own way: they are compared by their value alone.
  p.override(true);
  const own = await p.oracle('run', '--target', 'float');
  assert.equal(own.code, 0, own.out);
  assert.deepEqual([p.report('run-float').passed, failing(p.report('run-float'))], [CASES.length, {}]);
  // ... and an override of another rule changes nothing here.
  p.write('specs/contracts/manifest.json', { profileOverrides: [{ rule: 'SER-14', override: 'x', decision: 'DEC003' }] });
  assert.equal((await p.oracle('run', '--target', 'float')).code, 1);
  // A manifest that cannot be read leaves the rule in force.
  p.write('specs/contracts/manifest.json', '{ not json');
  assert.equal((await p.oracle('run', '--target', 'float')).code, 1);
  assert.deepEqual(failing(p.report('run-float')), HELD);
});

test('diff and repeat: two builds that write one number two ways are told apart, wherever the number stands', async t => {
  const p = await project(t, CASES, { default: PLAIN, float: FLOAT, too: FLOAT_TOO }, CONFIG);
  const between = [
    `1 body $.count: ${DIFFERENTLY}; A="2" B="2.0"`,
    `1 body $.items[1]: ${DIFFERENTLY}; A="2" B="2e0"`,
    `1 body $.nested.zero: ${DIFFERENTLY}; A="0" B="-0"`,
  ];
  const TOLD = {
    'NUM-001': between,
    // A number a step states by its type may be another one in each build: what is compared is that both write an integer as one.
    'NUM-002': [`1 body $.count: ${ONE_ONLY}; A="2" B="2.0"`, `1 body $.total: ${ONE_ONLY}; A="3" B="3.0"`],
    // What no step states is compared all the same, as its value is; `more` and `list` of step 1 are stated as free.
    'NUM-003': [`1 body $.count: ${DIFFERENTLY}; A="2" B="2.0"`, `2 body $.count: ${DIFFERENTLY}; A="2" B="2.0"`, `2 body $.more.n: ${DIFFERENTLY}; A="4" B="4.0"`, `2 body $.list[0]: ${DIFFERENTLY}; A="5" B="5.0"`],
    // ... and so may one that a step states as one of several values.
    'NUM-004': [`1 body $.n: ${ONE_ONLY}; A="1" B="1.0"`],
    'NUM-005': [`1 body $.box.a[0]: ${DIFFERENTLY}; A="1" B="1.0"`],
    // The responses of a step that sends several requests are paired by what they hold, not by the order of the requests.
    'NUM-006': between.map(line => line.replace('1 body ', '1 responses[0].body ')),
    'NUM-007': [`1 stdoutJson $.count: ${DIFFERENTLY}; A="2" B="2.0"`],
    // `seq` is declared free (variablePaths): 7 and 9 may differ, and one of the two is not written as an integer.
    'NUM-008': [`1 body $.seq: ${ONE_ONLY}; A="7" B="9.0"`, `1 body $.turn: ${DIFFERENTLY}; A="1" B="1.0"`],
    // NUM-009 is not here: 2.5 has no form to compare with that of 3.0. That 3.0 is no way to write 3 is for `run` to say.
  };

  const diff = await p.oracle('diff', '--a', 'default', '--b', 'float');
  assert.equal(diff.code, 1, diff.out);
  assert.deepEqual(divergences(p.report('diff-default-float')), TOLD, diff.out);
  assert.ok(diff.out.split('\n').some(l => l.trim() === `step 1 body $.count: ${DIFFERENTLY}; A="2" B="2.0"`), diff.out);

  // The number that is 2.5 in one build and 3.0 in the other is no divergence, whichever of the two is A.
  for (const [a, b] of [['default', 'float'], ['float', 'default']]) {
    const free = await p.oracle('diff', '--a', a, '--b', b, '--case', 'NUM-009');
    assert.equal(free.code, 0, free.out);
  }
  assert.equal((await p.oracle('diff', '--a', 'default', '--b', 'float')).code, 1);

  // Two builds that both write floats: only where they write one number two ways. Neither passes `run`.
  const floats = await p.oracle('diff', '--a', 'float', '--b', 'too');
  assert.equal(floats.code, 1, floats.out);
  assert.deepEqual(divergences(p.report('diff-float-too')), {
    'NUM-001': [`1 body $.count: ${DIFFERENTLY}; A="2.0" B="2e0"`],
    'NUM-006': [`1 responses[0].body $.count: ${DIFFERENTLY}; A="2.0" B="2e0"`],
  }, floats.out);

  // One build observed twice writes a number the same way twice: that it is the wrong way is for `run` to say.
  const twice = await p.oracle('repeat', '--target', 'float');
  assert.equal(twice.code, 0, twice.out);
  assert.equal(p.report('repeat-float').divergentCases, 0);
  // What it kept says how each integer was written, by its place below the body; a response of plain digits holds no such member.
  const kept = p.json('specs/logs/oracle/observed-float.json').cases;
  assert.deepEqual(kept['NUM-001'].steps[0].obs.written, { '.count': '2.0', '.items[1]': '2e0', '.nested.zero': '-0' });
  assert.deepEqual(kept['NUM-003'].steps.map(s => s.obs.written), [{ '.count': '2.0', '.more.n': '4.0', '.list[0]': '5.0' }, { '.count': '2.0', '.more.n': '4.0', '.list[0]': '5.0' }]);
  assert.deepEqual(kept['NUM-006'].steps[0].obs.responses.map(r => r.written), [undefined, { '.count': '2.0', '.items[1]': '2e0', '.nested.zero': '-0' }]);
  assert.deepEqual(kept['NUM-007'].steps[0].obs.written, { '.count': '2.0' });
  const again = await p.oracle('repeat');
  assert.equal(again.code, 0, again.out);
  assert.ok(!p.text('specs/logs/oracle/observed-default.json').includes('"written"'));

  // A second instance that writes them another way is another build.
  const twin = await p.oracle('repeat', '--twin', 'float');
  assert.equal(twin.code, 1, twin.out);
  assert.deepEqual(divergences(p.report('repeat-default')), TOLD, twin.out);

  // Under the project's override a number is compared by its value alone, and nothing is kept of its form.
  p.override(true);
  for (const args of [['diff', '--a', 'default', '--b', 'float'], ['diff', '--a', 'float', '--b', 'too'], ['repeat', '--twin', 'float'], ['repeat', '--target', 'float']]) {
    const r = await p.oracle(...args);
    assert.equal(r.code, 0, `${args.join(' ')}\n${r.out}`);
  }
  assert.ok(!p.text('specs/logs/oracle/observed-float.json').includes('"written"'));
});

test('unnoticed: kept responses that write an integer another way do not pass the case that states it', async t => {
  const p = await project(t, CASES, { default: PLAIN, float: FLOAT }, CONFIG);
  assert.equal((await p.oracle('repeat', '--target', 'float')).code, 0);
  const listed = out => out.split('\n').filter(l => l.startsWith('! ')).sort();
  const r = await p.oracle('unnoticed', '--target', 'float');
  assert.deepEqual(listed(r.out), Object.entries(HELD).map(([id, [first]]) => {
    const [step, at, text] = first.split(' ');
    return `! ${id}: its kept responses do not pass it (step ${step} ${at}: an integer written ${text}, not in plain digits (SER-15))`;
  }), r.out);
  assert.deepEqual(p.report('unnoticed-float').cases.graded, 1, 'NUM-003 states none of its numbers');
  // The same kept responses under the override: every case is graded, by value.
  p.override(true);
  const own = await p.oracle('unnoticed', '--target', 'float');
  assert.deepEqual([listed(own.out), p.report('unnoticed-float').cases.graded], [[], CASES.length], own.out);
  // No alteration is about the form of a number: where a step holds the form it holds the value, which is altered.
  p.override(false);
  assert.equal((await p.oracle('repeat')).code, 0);
  const plain = await p.oracle('unnoticed');
  assert.deepEqual(listed(plain.out), [], plain.out);
  assert.equal(p.report('unnoticed-default').cases.graded, CASES.length);
});

test('record: the recorder says that the target writes an integer another way, since an expectation cannot', async t => {
  const p = await project(t, CASES, { default: PLAIN, float: FLOAT }, CONFIG);
  p.write('requests/unit.json', { suite: 'unit', cases: CASES.map(c => ({ ...c, steps: c.steps.map(({ expect, ...step }) => step) })) });
  const out = p.at('recorded/unit.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const warned = text => text.split('\n').filter(l => l.startsWith('⚠') && l.includes('SER-15'));

  const r = await p.oracle('record', '--target', 'float', '--out', out, '--cases-dir', p.at('requests'));
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(warned(r.out), ['⚠ "float" wrote an integer another way than in plain digits in 20 place(s); the first: NUM-001 step 1 body.count, written 2.0. The profile asks for plain digits (SER-15: 1, never 1.0), and a recorded expectation holds a build to that: it fails on this target wherever it states such a number. A project that keeps the form overrides SER-15 (contracts/manifest.json#profileOverrides, SPEC §11): numbers are then compared by their value alone.'], r.out);
  // What was recorded states the number by its value: it passes on a build of plain digits, and not on the one it was recorded from.
  const recorded = p.json('recorded/unit.json').cases;
  assert.deepEqual([recorded.length, recorded[0].steps[0].expect.body.count, recorded[6].steps[0].expect.stdoutJson], [CASES.length, 2, { count: 2 }]);
  p.write('specs/fixtures/cases/unit.json', { suite: 'unit', cases: recorded });
  // (NUM-009 aside: its free value is whole on the target it was recorded from and 2.5 on the other, another type.)
  assert.deepEqual(recorded[8].steps[0].expect.body, { load: { $type: 'integer' } });
  const sameValues = recorded.slice(0, 8).map(c => c.id).join(',');
  const elsewhere = await p.oracle('run', '--case', sameValues);
  assert.equal(elsewhere.code, 0, elsewhere.out);
  const back = await p.oracle('run', '--target', 'float');
  assert.equal(back.code, 1, back.out);
  assert.ok(back.out.includes('step 1 body.count: an integer written 2.0, not in plain digits (SER-15); expected 2'), back.out);

  // A target of plain digits is recorded without a word, and so is one whose project overrides the rule.
  const plain = await p.oracle('record', '--target', 'default', '--out', out, '--cases-dir', p.at('requests'));
  assert.deepEqual([plain.code, warned(plain.out)], [0, []], plain.out);
  p.override(true);
  const own = await p.oracle('record', '--target', 'float', '--out', out, '--cases-dir', p.at('requests'));
  assert.deepEqual([own.code, warned(own.out)], [0, []], own.out);
  assert.equal((await p.oracle('run', '--target', 'float')).code, 0);
});

// ========== the reference build ==========

/** One request: { status, text }. */
function send(base, method, at, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(new URL(at, base), { method, agent: false, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

test('the reference build writes a version as 1, and the build that writes 1.0 is another build to run, diff and repeat', async t => {
  assert.match(reference.VARIANTS['version-as-float'], /SER-15/);
  assert.match(reference.RANKED_VARIANTS['float-kept'], /SER-15/);
  const p = await prepare({ float: { variant: 'version-as-float' } });
  t.after(() => p.close());

  // On the wire the two differ in two characters, and a reader of values reads one note.
  const key = () => ({ 'Idempotency-Key': crypto.randomUUID() });
  const [plain, float] = await Promise.all([p.urls.default, p.urls.float].map(base => send(base, 'POST', '/notes', { headers: key(), body: { title: 'One' } })));
  assert.deepEqual([plain.status, float.status], [201, 201]);
  assert.match(plain.text, /"version":1[,}]/);
  assert.match(float.text, /"version":1\.0[,}]/);
  const free = ({ id, created_at, updated_at, ...rest }) => rest;
  assert.deepEqual(free(JSON.parse(float.text)), free(JSON.parse(plain.text)));
  assert.deepEqual([L.integersNotPlain(plain.text), L.integersNotPlain(float.text)], [null, { '.version': '1.0' }]);

  const stated = p.cases.find(c => c.id === 'NOTE-010');
  assert.deepEqual(stated.steps.map(s => s.expect.body.version), [1, 1], 'the case states the version in both of its steps');
  const run = await p.oracle('run', '--target', 'float', '--case', 'NOTE-010');
  assert.equal(run.code, 1, run.out);
  assert.ok(run.out.split('\n').some(l => l.trim() === 'step 1 (create) body.version: an integer written 1.0, not in plain digits (SER-15); expected 1'), run.out);

  const diff = await p.oracle('diff', '--a', 'default', '--b', 'float', '--case', 'NOTE-010');
  assert.equal(diff.code, 1, diff.out);
  assert.deepEqual(divergences(p.report('diff-default-float')), { 'NOTE-010': [1, 2].map(step => `${step} body $.version: ${DIFFERENTLY}; A="1" B="1.0"`) }, diff.out);

  const twin = await p.oracle('repeat', '--twin', 'float', '--case', 'NOTE-010');
  assert.equal(twin.code, 1, twin.out);
  assert.deepEqual(divergences(p.report('repeat-default')), { 'NOTE-010': [1, 2].map(step => `${step} body $.version: ${DIFFERENTLY}; A="1" B="1.0"`) }, twin.out);
});
