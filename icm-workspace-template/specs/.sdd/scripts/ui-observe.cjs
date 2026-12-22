'use strict';
/**
 * ui-observe.cjs — record what a UI build renders, for `oracle.cjs diff-ui`. Zero dependencies.
 *
 * Used from frozen UI specs (specs/fixtures/ui/*.spec.ts):
 *
 *   const { observe, reset } = require('../../.sdd/scripts/ui-observe.cjs');
 *   test.beforeEach(() => reset());                   // a build that keeps state on a server: see reset below
 *   test('title screen', async ({ page }) => {
 *     // covers: inv:V1
 *     await page.goto('/');
 *     await observe(page, 'title-screen');            // whole page
 *     await observe(page, 'level-grid', page.getByTestId('level-grid'));
 *   });
 *
 * observe  — appends one JSON line { name, path, testids, aria, run, target } to the file named by SDD_UI_OBS_FILE
 *            (no-op when unset). `aria` is Playwright's ARIA snapshot (roles, accessible names, text): the
 *            semantic, user-observable structure, independent of CSS and DOM details. Names are unique in a run.
 *            The file holds ONE run: the first observation of a new run empties it, so what an earlier run left
 *            is never compared as this one. A run is one start of the test runner (its process id, which every
 *            worker of the run has as its parent; SDD_UI_RUN names it instead when set).
 * snapshot — the same record, returned and not written. ui-capture.cjs writes `<name>.aria.json` with it, so a
 *            captured state and an observation of that state are taken by one piece of code.
 * reset    — bring the build under test to the state every oracle case starts from: the `defaultSetup` hooks of
 *            oracle.config.json (`oracle.cjs reset`), for the target SDD_UI_TARGET names (default `default`).
 *            ui-capture.cjs --reset does it before a capture, and the generated test of that state before it
 *            navigates: the capture and the test then start from the same data.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const runId = () => process.env.SDD_UI_RUN || `pid-${process.ppid}`;
const targetName = () => process.env.SDD_UI_TARGET || 'default';

/** The Playwright version in use, or null. The text of an ARIA snapshot follows it: two versions can write one page differently. */
function playwrightVersion(paths) {
  for (const mod of ['@playwright/test', 'playwright', 'playwright-core']) {
    try { return String(require(require.resolve(`${mod}/package.json`, { paths: paths || [process.cwd(), __dirname] })).version); } catch { /* next */ }
  }
  return null;
}

/** One rendered state: where it is, the test ids in document order, the ARIA snapshot. */
async function snapshot(page, name, locator) {
  const root = locator || page.locator('body');
  const aria = await root.ariaSnapshot();
  const testids = await root.locator('[data-testid]').evaluateAll(els => els.map(e => e.getAttribute('data-testid')));
  return { name, path: new URL(page.url()).pathname, testids, aria };
}

/** The run that wrote the last line of an observation file; undefined for a file without lines or written before runs were named. */
function lastRun(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
  if (!lines.length) return undefined;
  try { return JSON.parse(lines[lines.length - 1]).run; } catch { return undefined; }
}

let wrote = false; // this process has written to the file: its run owns it
let version; // looked up once per process

async function observe(page, name, locator) {
  const file = process.env.SDD_UI_OBS_FILE;
  if (!file) return;
  if (version === undefined) version = playwrightVersion();
  const record = { ...(await snapshot(page, name, locator)), run: runId(), target: targetName(), ...(version ? { playwright: version } : {}) };
  const full = path.resolve(file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  // One file, one run. A worker started later in the same run finds its own run in the last line and appends.
  if (!wrote && fs.existsSync(full) && lastRun(full) !== record.run) fs.writeFileSync(full, '');
  wrote = true;
  fs.appendFileSync(full, JSON.stringify(record) + '\n');
}

/** Run the `defaultSetup` hooks of oracle.config.json for a target (default: SDD_UI_TARGET, else `default`). Throws when a hook fails. */
function reset(target, root) {
  const name = target || targetName();
  const r = spawnSync(process.execPath, [path.join(__dirname, 'oracle.cjs'), 'reset', '--target', name, ...(root ? ['--root', root] : [])], { encoding: 'utf8' });
  if (r.error || r.status !== 0) throw new Error(`reset of target "${name}" failed: ${r.error ? r.error.message : (r.stderr || r.stdout || '').trim() || `exit ${r.status}`}`);
  return (r.stdout || '').trim();
}

module.exports = { observe, snapshot, reset, playwrightVersion };
