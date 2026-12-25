'use strict';
/**
 * approvals.cjs — the user's two approvals: the acceptance of a prototype
 * (`sdd.cjs transition --completed 02`) and every freeze (`sdd.cjs freeze`).
 * Zero dependencies (Node.js >= 18). Used by sdd.cjs; no gate reads anything here.
 *
 *   - What the tool can see of how such a command was run: in a terminal or not, under which agent, and
 *     whether that agent's settings in the project then held the rules that make it ask the user first.
 *     sdd.cjs writes it into the lock and into specs/logs/transitions.jsonl, and shows it
 *     (`sdd.cjs approvals`, `status`, the dashboard).
 *   - Those rules, one folder per agent under specs/.sdd/_config/approval-prompts/, and their
 *     installation into the project's own settings (`sdd.cjs approvals --install <agent>`): entries are
 *     added to what is there, and nothing the project wrote is changed or removed.
 *
 * A rule of an agent reads the text of a command. So each of the two commands is written one way
 * (FORMS), and sdd.cjs refuses another order of its arguments (inForm).
 */
const fs = require('fs');
const path = require('path');
const L = require('./sdd-lib.cjs');

const SHIPPED_DIR = 'approval-prompts';

// ========== The one way an approval is written ==========

const FORMS = {
  freeze: 'node specs/.sdd/scripts/sdd.cjs freeze --reason "<why>" --approved-by "<user>"',
  acceptance: 'node specs/.sdd/scripts/sdd.cjs transition --completed 02 --approved-by "<user>"',
};

/** True when the arguments come in the order of FORMS: the command first and, for the acceptance, `--completed 02` right after it. */
function inForm(kind, argv) {
  const a = argv.slice(2);
  return kind === 'freeze' ? a[0] === 'freeze' : a[0] === 'transition' && a[1] === '--completed' && a[2] === '02';
}

/** What sdd.cjs prints when it refuses another order. */
function formRefusal(kind) {
  const what = kind === 'freeze' ? 'A freeze' : 'The acceptance of a prototype';
  const order = kind === 'freeze' ? '`freeze` comes right after the script' : '`transition --completed 02` comes right after the script';
  return `${what} records the user's approval, and an approval is written one way, so that a rule of the agent can ask the user about it:\n  ${FORMS[kind]}\n${order}; every other flag (${kind === 'freeze' ? '--root' : '--note, --root'}, …) comes after.`;
}

// ========== Agents ==========

/**
 * The agents the tool knows, by the variable each one's documentation names for telling that its shell
 * tool runs a process (`env`). `file`: the project's settings file the shipped rules go into
 * (project-relative); `alsoRead`: other project files of that agent where the same rules count as in place.
 * An agent without `file` is recognised, so that the record can name it, and has no shipped rules:
 * _config/approval-prompts/README.md says what its own settings offer.
 */
const AGENTS = [
  { id: 'claude-code', name: 'Claude Code', env: ['CLAUDECODE'], file: '.claude/settings.json', alsoRead: ['.claude/settings.local.json'] },
  { id: 'gemini-cli', name: 'Gemini CLI', env: ['GEMINI_CLI'] },
  { id: 'cursor', name: 'Cursor', env: ['CURSOR_AGENT'] },
];

const agentById = id => AGENTS.find(a => a.id === id) || null;

/** The rules as shipped for an agent (they travel with the tools), or null when none is shipped for it. */
function shippedFile(agent) {
  if (!agent.file) return null;
  const f = path.resolve(__dirname, '..', '_config', SHIPPED_DIR, agent.id, path.basename(agent.file));
  return fs.existsSync(f) ? f : null;
}

// ========== Settings: what is in place, and adding what is not ==========

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The entries of `want` that `have` lacks, each as `path: entry`. A list is a set of entries. */
function lacks(want, have, at = '') {
  if (Array.isArray(want)) {
    const h = Array.isArray(have) ? have : [];
    return want.filter(x => !h.some(y => sameJson(x, y))).map(x => `${at}: ${typeof x === 'string' ? x : JSON.stringify(x)}`);
  }
  if (isObj(want)) return Object.keys(want).flatMap(k => lacks(want[k], isObj(have) ? have[k] : undefined, at ? `${at}.${k}` : k));
  return sameJson(want, have) ? [] : [`${at}: ${JSON.stringify(want)}`];
}

/** `have` with the entries of `want` it lacks: list entries appended, keys added. Nothing of `have` is changed or removed. */
function withAdded(want, have) {
  if (have === undefined) return JSON.parse(JSON.stringify(want));
  if (Array.isArray(want)) return Array.isArray(have) ? [...have, ...want.filter(x => !have.some(y => sameJson(x, y)))] : have;
  if (isObj(want)) {
    if (!isObj(have)) return have;
    const out = { ...have };
    for (const k of Object.keys(want)) out[k] = withAdded(want[k], have[k]);
    return out;
  }
  return have;
}

/**
 * Whether the project's settings for an agent hold every shipped rule.
 * → { inPlace: true | false | null (nothing is shipped for this agent), missing: [...], unreadable: 'file: why' | null }
 */
function state(root, agent) {
  const shipped = shippedFile(agent);
  if (!shipped) return { inPlace: null, missing: [], unreadable: null };
  let want;
  try { want = L.readJson(shipped); } catch (e) { return { inPlace: null, missing: [], unreadable: `the shipped rules: ${String(e.message).split(': ').pop()}` }; }
  let missing = lacks(want, undefined);
  let unreadable = null;
  for (const f of [agent.file, ...(agent.alsoRead || [])]) {
    const fp = path.join(root, f);
    if (!fs.existsSync(fp)) continue;
    let have;
    try { have = L.readJson(fp); } catch (e) { unreadable = unreadable || `${f}: ${String(e.message).split(': ').pop()}`; continue; }
    const m = lacks(want, have);
    missing = missing.filter(x => m.includes(x)); // a rule in any of the agent's project files is in place
  }
  return { inPlace: missing.length === 0, missing, unreadable };
}

/**
 * Add the shipped rules to the project's settings file of an agent.
 * → { done: 'created' | 'added' | 'in place' | null (nothing written), file, added: [...], why, byHand: [...] }
 */
function install(root, agent) {
  const shipped = shippedFile(agent);
  if (!shipped) return { done: null, file: agent.file || null, added: [], why: `no rules are shipped for ${agent.name}`, byHand: [] };
  const want = L.readJson(shipped);
  const file = path.join(root, agent.file);
  if (!fs.existsSync(file)) {
    L.writeJson(file, want);
    return { done: 'created', file: agent.file, added: lacks(want, undefined) };
  }
  const text = fs.readFileSync(file, 'utf8');
  let have;
  try { have = L.readJson(file); } catch (e) {
    return { done: null, file: agent.file, added: [], why: `it is not valid JSON (${String(e.message).split(': ').pop()})`, byHand: lacks(want, undefined) };
  }
  const missing = lacks(want, have);
  if (!missing.length) return { done: 'in place', file: agent.file, added: [] };
  const merged = withAdded(want, have);
  const left = lacks(want, merged);
  if (left.length) return { done: null, file: agent.file, added: [], why: 'it holds a value where the rules need a list or an object', byHand: left };
  // The file keeps its indentation, its line endings and its last line break.
  const indent = (text.match(/^([ \t]+)\S/m) || [null, '  '])[1];
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  fs.writeFileSync(file, JSON.stringify(merged, null, indent).replace(/\n/g, eol) + (/\n\s*$/.test(text) ? eol : ''));
  return { done: 'added', file: agent.file, added: missing };
}

/** Every known agent with the state of its rules in this project. */
function agents(root) {
  return AGENTS.map(a => ({ id: a.id, name: a.name, file: a.file || null, shipped: !!shippedFile(a), ...state(root, a) }));
}

// ========== How a command was run ==========

/**
 * What this process can see of how it was started. Recorded with an approval; never a gate.
 *   terminal: its input is a terminal (a person at a keyboard, or an agent whose shell has one)
 *   agent:    the agent whose variable is set in the environment, or null
 *   askRules: whether that agent's rules were in the project's settings just now (null: no agent, or none shipped for it)
 *   mintty:   only when true: a Git Bash window of its own, whose terminal a Windows program cannot see
 */
function context(root, { env = process.env, stdin = process.stdin } = {}) {
  const agent = AGENTS.find(a => a.env.some(k => env[k])) || null;
  let askRules = null;
  if (agent) { try { askRules = state(root, agent).inPlace; } catch { /* a fact for the record never stops the command it describes */ } }
  const seen = { terminal: !!stdin.isTTY, agent: agent ? agent.id : null, askRules };
  if (!seen.terminal && !agent && /mintty/i.test(env.TERM_PROGRAM || '')) seen.mintty = true;
  return seen;
}

/** `context()` as recorded, in words. */
function how(a) {
  if (!isObj(a)) return 'not recorded';
  const where = a.terminal ? 'in a terminal' : a.mintty ? 'in a Git Bash window (not told apart from a program)' : 'not in a terminal';
  if (!a.agent) return a.terminal || a.mintty ? where : `${where}, no known agent`;
  const agent = agentById(a.agent);
  return `${where}, under ${agent ? agent.name : a.agent}${a.askRules === true ? ', ask rules in place' : a.askRules === false ? ', no ask rules' : ''}`;
}

module.exports = { FORMS, inForm, formRefusal, AGENTS, agentById, shippedFile, lacks, withAdded, state, install, agents, context, how };
