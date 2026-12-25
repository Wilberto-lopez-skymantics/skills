'use strict';
// Tests of names.cjs on a few screens written to a temporary folder:
//   node --test scripts/names.test.cjs
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'names.cjs');
const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

// Three screens, two of them saved at two sizes, laid out as a capture lays them out.
function screens() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'names-'));
  const write = (rel, lines) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), lines.join('\n') + '\n');
  };
  write('desk/pages/01-orders.desktop.txt', ['Orders', 'Close order', 'Pick list', '12 open', 'DW', 'Bay 4', 'Every order that is still open, newest first.', 'Order\tStatus\tBay']);
  write('desk/pages/01-orders.tablet.txt', ['Orders', 'Close order', 'Pick list', '12 open']);
  write('desk/pages/02-order.desktop.txt', ['Order', 'Close Order', 'Pick', 'Status: short', '1100 EST']);
  write('handheld/pages/01-list.phone.txt', ['Orders', '  Pick   list  ', 'Close order', 'Print labels']);
  write('handheld/pages/01-list.phone.png', ['not text']);
  return dir;
}

test('a name is counted once a screen, whatever sizes the screen was saved at', () => {
  const dir = screens();
  const r = run([dir]);
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepStrictEqual(out.read, { folder: dir, files: 4, screens: 3, longest_name_in_words: 4, on_at_least_screens: 1 });
  const by = Object.fromEntries(out.names.map((n) => [n.name, n]));
  // Orders is on the desk's list (two files, one screen) and on the handheld's list.
  assert.deepStrictEqual(by.Orders, { name: 'Orders', screens: 2, on: ['desk/01-orders', 'handheld/01-list'] });
  assert.strictEqual(by['Pick list'].screens, 2, 'spaces inside a line do not make a second name');
  // The most widespread come first, and the same count is in the order of the letters.
  assert.deepStrictEqual(out.names.slice(0, 4).map((n) => `${n.name} ${n.screens}`), ['Close order 3', 'Order 2', 'Orders 2', 'Pick list 2']);
  fs.rmSync(dir, { recursive: true });
});

test('running text, values and initials are left out, and the cells of a table row are a name each', () => {
  const dir = screens();
  const names = JSON.parse(run([dir]).stdout).names.map((n) => n.name);
  for (const left of ['12 open', 'DW', 'Bay 4', '1100 EST', 'Status: short', 'Every order that is still open, newest first.', 'not text', 'Order Status Bay']) assert.ok(!names.includes(left), `"${left}" is not a name`);
  assert.deepStrictEqual([...names].sort(), ['Bay', 'Close order', 'Order', 'Orders', 'Pick', 'Pick list', 'Print labels', 'Status']);
  fs.rmSync(dir, { recursive: true });
});

test('the same words in different capitals, and a name that holds another, are listed', () => {
  const dir = screens();
  const out = JSON.parse(run([dir]).stdout);
  assert.deepStrictEqual(out.written_two_ways, [{ written: [
    { as: 'Close order', screens: 2, on: ['desk/01-orders', 'handheld/01-list'] },
    { as: 'Close Order', screens: 1, on: ['desk/02-order'] },
  ] }]);
  assert.deepStrictEqual(out.one_inside_another, [
    { name: 'Close order', screens: 3, holds: ['Order'] },
    { name: 'Pick list', screens: 2, holds: ['Pick'] },
  ]);
  fs.rmSync(dir, { recursive: true });
});

test('the options narrow the list, and a folder with nothing to read is refused', () => {
  const dir = screens();
  assert.deepStrictEqual(JSON.parse(run([dir, '--min-screens', '2']).stdout).names.map((n) => n.name), ['Close order', 'Order', 'Orders', 'Pick list']);
  assert.ok(!JSON.parse(run([dir, '--words', '1']).stdout).names.some((n) => n.name.includes(' ')));
  fs.rmSync(dir, { recursive: true });
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'names-empty-'));
  const r = run([empty]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /no \.txt file/);
  assert.strictEqual(run([]).status, 1);
  assert.strictEqual(run([empty, '--words', '0']).status, 1);
  fs.rmSync(empty, { recursive: true });
});
