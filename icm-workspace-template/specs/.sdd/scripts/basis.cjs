'use strict';
/**
 * basis.cjs — what a prediction stands on.
 *
 * A spec-only prediction is a reading of the text its `derivedFrom` names — sections, invariants, contract
 * entries, profile rules (oracle-standard.md §Citations) — for requests that run against what the project
 * configures: the hooks of the case, the seed data, the environment every build is started with. While none of
 * that has changed the reading stands, and `sdd.cjs export --predictor` keeps it (in a workspace) or carries it
 * over (from an earlier import) instead of asking for it again.
 *
 * This module reads both from a tree laid out like a project — the project itself, or a predictor workspace,
 * which holds the same files under the same names — and compares two readings:
 *   read(root, config)        the tree as a source of cited text and of the environment
 *   snapshot(source, cases)   what a receipt keeps: one hash per cited target, and the environment
 *   stored(snapshot)          a kept snapshot as a reading (null when it is not one)
 *   stands(c, then, now, moved)   why the prediction of a case no longer stands, or null
 *
 * What it follows is the text a prediction names, not everything its answer depends on: a rule added in a section
 * the prediction does not cite is seen by the comparison with the other side (diff-expect), not here. What it
 * cannot follow at all — a citation in a form no tool resolves, or one that names nothing — keeps its prediction
 * only while no file has changed.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const L = require('./sdd-lib.cjs');

const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const canon = v => (Array.isArray(v) ? v.map(canon) : L.isPlainObject(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v);
/** One hash for a value, whatever the order of its members. */
const hashOf = v => sha(JSON.stringify(canon(v === undefined ? null : v)));
const BOM = String.fromCharCode(0xFEFF);
const toLines = text => (text.startsWith(BOM) ? text.slice(1) : text).split(/\r?\n/);
/** Lines as text to hash: no trailing blanks, no blank line at either end, so that layout alone changes nothing. */
function tidy(lines) {
  const out = lines.map(l => l.trimEnd());
  while (out.length && !out[0]) out.shift();
  while (out.length && !out[out.length - 1]) out.pop();
  return out.join('\n');
}

/** Contracts whose entries the tools parse; the others (DDL, JSON Schema, signatures) are read as text. */
const PARSED = ['openapi', 'errors', 'statecharts', 'cli'];
/** `name` stands in `text` as a whole word, not inside a longer identifier (as `sdd.cjs check` reads it). */
const namesWord = (text, name, flags = '') => new RegExp(`(?<![A-Za-z0-9_])${L.escapeRegex(name)}(?![A-Za-z0-9_])`, flags).test(text);

// ========== The source: a project, or a predictor workspace ==========

/**
 * A tree as a source. `root` holds `specs/`; `config` is the directory of the pipeline's references (in a
 * project they travel with the tools, in a workspace they lie under specs/.sdd/_config).
 */
function read(root, config) {
  const text = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
  const json = f => { try { return L.readJson(f); } catch { return null; } };
  const tree = dir => (L.listFiles(dir).length ? L.hashTree(dir) : null);
  const manifest = json(path.join(root, 'specs/contracts/manifest.json'));
  const cfg = json(path.join(root, 'specs/fixtures/oracle.config.json'));
  const errorTable = path.join(config, 'canonical-errors.json');
  return {
    spec: L.specFiles(root).map(f => ({ name: f.replace(/^specs\//, ''), lines: toLines(text(path.join(root, f)) || '') })),
    contracts: L.listFiles(path.join(root, 'specs/contracts')).map(f => ({ name: path.basename(f).toLowerCase(), file: f })),
    profile: toLines(text(path.join(config, 'references', 'systems-standards.md')) || ''),
    overrides: manifest && Array.isArray(manifest.profileOverrides) ? manifest.profileOverrides.filter(L.isPlainObject) : [],
    config: L.isPlainObject(cfg) ? cfg : {},
    seed: tree(path.join(root, 'specs/fixtures/seed')),
    adapters: tree(path.join(root, 'specs/fixtures/adapters')),
    errors: fs.existsSync(errorTable) ? L.hashFile(errorTable) : null,
    text,
    parsed: new Map(),
    memo: new Map(),
  };
}

// ========== Spec text: sections, clauses, invariants ==========

/**
 * Per line: whether it lies inside a fenced code block or a comment, where a `#` is no heading and a number no
 * clause. A block opens with three or more backticks or tildes and ends with as many of the same, or more, alone
 * on their line: a shorter fence inside it is a line of the block. A comment that begins a line (`<!--`) runs to
 * the line that ends it.
 */
function fences(lines) {
  let open = null;
  let comment = false;
  return lines.map(l => {
    if (comment) { comment = !l.includes('-->'); return true; }
    if (!open && /^\s*<!--/.test(l)) { comment = !l.includes('-->', l.indexOf('<!--') + 4); return comment; }
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(l);
    if (open) {
      if (m && m[1][0] === open.mark && m[1].length >= open.length && !m[2].trim()) open = null;
      return true;
    }
    // backticks that open a line and are closed on it are a word of code in a sentence, not a fence
    if (!m || (m[1][0] === '`' && m[2].includes('`'))) return false;
    open = { mark: m[1][0], length: m[1].length };
    return true;
  });
}

const HEADING = /^(#{1,6})\s+\S/;
const NUMBERED_HEADING = /^#{1,6}\s+(\d+(?:\.\d+)*)[.)]?\s/;
const CLAUSE = /^\s*(?:[-*|]\s*)?(?:\*\*|__)?(\d+(?:\.\d+)+)(?![\d.]*\d)/;
const INVARIANT = /^\s*[-*]\s+(?:\*\*)?(V\d+)\b/;

const headingNumber = line => { const m = NUMBERED_HEADING.exec(`${line}\n`); return m ? m[1] : null; };
const clauseNumber = line => { const m = line.startsWith('#') ? null : CLAUSE.exec(line); return m ? m[1] : null; };
const within = (n, parent) => n === parent || n.startsWith(`${parent}.`);
/** Dotted numbers in reading order: 5.2 before 5.10 before 6. */
function after(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return false;
    if (y[i] === undefined) return true;
    if (x[i] !== y[i]) return x[i] > y[i];
  }
  return false;
}

/**
 * Every stretch of a spec file that section `n` names, as text. A numbered heading: down to the next numbered
 * heading of its level or above that is not one of its subsections (numbered below it at whatever level), or to
 * a heading above its level. A numbered clause that opens a line, a list item or a table row: down to the next
 * clause or numbered heading that follows it in the numbering, or to the end of the section it stands in; a
 * heading below the level of that section is part of the clause. A subsection or a sub-clause that stands
 * outside those stretches (written under another section) is read with them. A stretch is taken too long rather
 * than too short. Text that only may belong to the section is read with it: a heading of its own level that has
 * no number (`## Notes` between `## 5.1` and `## 5.2`, where subsections are written at the level of their
 * section) says nothing of whose it is. A line of a code block or of a comment neither opens a stretch nor ends
 * one (a `# 2.` there is a comment, an address there is no clause).
 */
function sectionStretches(lines, n) {
  const fenced = fences(lines);
  const heading = i => (fenced[i] ? null : HEADING.exec(lines[i]));
  const numbered = i => (fenced[i] ? null : headingNumber(lines[i]));
  const clause = i => (fenced[i] ? null : clauseNumber(lines[i]));
  /** The line after the last one of the stretch that line `i` opens as section `m`. */
  const endOf = (i, m) => {
    if (numbered(i) === m) {
      const level = heading(i)[1].length;
      for (let j = i + 1; j < lines.length; j++) {
        const h = heading(j);
        if (!h || h[1].length > level) continue;
        const k = numbered(j);
        if (h[1].length === level && k === null) continue;
        if (k !== null && k !== m && within(k, m)) continue;
        return j;
      }
      return lines.length;
    }
    // A clause stands in the section of the numbered heading above it that holds its number: a nearer heading
    // belongs to a clause before it. Without such a heading, in the widest section a heading above it opens.
    let level = 0;
    for (let j = i - 1; j >= 0; j--) {
      const h = heading(j);
      if (!h) continue;
      level = level ? Math.min(level, h[1].length) : h[1].length;
      const k = numbered(j);
      if (k !== null && within(m, k)) break;
    }
    for (let j = i + 1; j < lines.length; j++) {
      const h = heading(j);
      // its section ends as a numbered heading does
      if (h && (h[1].length < level || (h[1].length === level && numbered(j) !== null))) return j;
      const k = h ? numbered(j) : clause(j);
      if (k !== null && !within(k, m) && after(k, m)) return j;
    }
    return lines.length;
  };
  const out = [];
  let read = 0; // the line after the last stretch: they are found in reading order
  for (let i = 0; i < lines.length; i++) {
    if (i < read) continue;
    const m = numbered(i) !== null ? numbered(i) : clause(i);
    if (m === null || !within(m, n)) continue;
    read = endOf(i, m);
    out.push(tidy(lines.slice(i, read)));
  }
  return out;
}

/**
 * The bullet of invariant `id` with what is nested under it, down to the next heading or the next invariant that
 * is not nested under it. A line of a code block or of a comment neither opens a bullet nor ends one.
 */
function invariantStretches(lines, id) {
  const fenced = fences(lines);
  const invariant = i => (fenced[i] ? null : INVARIANT.exec(lines[i]));
  const depth = i => /^\s*/.exec(lines[i])[0].replace(/\t/g, '    ').length;
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = invariant(i);
    if (!m || m[1] !== id) continue;
    let end = lines.length;
    for (let j = i + 1; j < lines.length; j++) {
      if (fenced[j]) continue;
      if (HEADING.test(lines[j]) || (invariant(j) && depth(j) <= depth(i))) { end = j; break; }
    }
    out.push(tidy(lines.slice(i, end)));
  }
  return out;
}

/** A section moved into a module unchanged is the same text: the file it stands in is not part of the hash. */
const stretchesHash = list => (list.length ? sha(list.join('\n\n')) : null);

// ========== Contracts ==========

/** The contract files of one kind (openapi.yaml, errors.json, schema.sql | schema.prisma, …): their text, and their parsed form where the tools parse them. */
function contractsOf(src, kind) {
  if (!src.parsed.has(kind)) {
    const files = src.contracts.filter(c => c.name.startsWith(`${kind}.`));
    const texts = files.map(c => src.text(c.file) || '');
    let docs = null;
    if (PARSED.includes(kind)) {
      try { docs = files.map(c => (kind === 'openapi' ? L.loadOpenApi(c.file) : L.readJson(c.file))); } catch { docs = null; } // a contract that does not parse is read as text
    }
    src.parsed.set(kind, { files: files.length, text: texts.map(t => tidy(toLines(t))).join('\n'), docs });
  }
  return src.parsed.get(kind);
}

const own = (o, k) => L.isPlainObject(o) && Object.prototype.hasOwnProperty.call(o, k);
/** What a contract file says of all its entries: its other members, but for the pointer to the format it is written in. */
const rest = (data, member) => Object.fromEntries(Object.entries(data).filter(([k]) => k !== member && k !== '$schema'));

/** What a local reference (`#/components/schemas/Note`) names in a document; undefined when it names nothing there. */
function named(doc, ref) {
  if (!ref.startsWith('#/')) return undefined;
  let cur = doc;
  for (const part of ref.slice(2).split('/')) {
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(cur) ? !(/^\d+$/.test(key) && Number(key) < cur.length) : !own(cur, key)) return undefined;
    cur = cur[key];
  }
  return cur;
}

/**
 * A value with every local reference it leads to, by itself or through what it refers to, each beside what it
 * names: a changed schema changes each entry that uses it, and so does what stands next to a `$ref`. Each is read
 * once, however many places refer to it and whichever of them refer to each other: the work grows with the
 * contract, not with the ways through it. A reference written as a plain value (the mapping of a discriminator)
 * is followed like a `$ref`. `open`: a `$ref` names nothing in the document (another file, a misspelt pointer),
 * so what the entry says is not all in this document.
 */
function withReferred(doc, value) {
  const refs = new Map();
  let open = false;
  const todo = [value];
  while (todo.length) {
    const v = todo.pop();
    if (typeof v === 'string') {
      if (!v.startsWith('#/') || refs.has(v)) continue;
      const target = named(doc, v);
      if (target === undefined) continue;
      refs.set(v, target);
      todo.push(target);
    } else if (Array.isArray(v)) for (const x of v) todo.push(x);
    else if (L.isPlainObject(v)) {
      if (typeof v.$ref === 'string' && named(doc, v.$ref) === undefined) open = true;
      for (const x of Object.values(v)) todo.push(x);
    }
  }
  return { value, refs: [...refs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)), ...(open ? { open: true } : {}) };
}

/** Every contract file as one text: what an entry stands on when it refers out of its own document. */
function everyContract(src) {
  if (src.everyContract === undefined) src.everyContract = sha(src.contracts.map(c => `${c.name}\n${sha(tidy(toLines(src.text(c.file) || '')))}`).sort().join('\n'));
  return src.everyContract;
}

/**
 * The entry a contract citation names, as the tools parse it: an operation (with the schemas it uses, whatever
 * response is cited), a component or a path of openapi; an error code; the machine a state or a transition
 * belongs to; a command. undefined: the citation names no parsed entry. null: it names one that is not there (an
 * operation without the cited response).
 */
function contractEntry(t, docs) {
  const { contract, name, status } = t;
  const found = [];
  for (const d of docs) {
    if (contract === 'openapi') {
      const doc = d.doc;
      const schemes = L.isPlainObject(doc.components) && L.isPlainObject(doc.components.securitySchemes) ? doc.components.securitySchemes : {};
      const op = d.ops.find(o => o.operationId === name);
      if (op) {
        const declared = !status || op.statuses.some(st => st.toLowerCase() === status.toLowerCase() || (/^\d{3}$/.test(status) && st !== 'default' && L.statusCovers(st, Number(status))));
        if (!declared) return null;
        // What it inherits: the security of the document where it states none. A requirement names its scheme
        // instead of referring to it, so the schemes it names are read with it.
        const required = op.op.security === undefined ? doc.security : op.op.security;
        const names = [...new Set((Array.isArray(required) ? required : []).flatMap(r => (L.isPlainObject(r) ? Object.keys(r) : [])))].sort();
        // Where it is served: the servers of the document and of its path (its own are part of the operation).
        let item = null;
        try { item = L.deref(doc, doc.paths[op.path]); } catch { item = null; }
        const servers = [doc.servers, L.isPlainObject(item) ? item.servers : undefined];
        found.push({
          method: op.method,
          path: op.path,
          ...withReferred(doc, {
            pathParams: op.pathParams,
            operation: op.op,
            ...(op.op.security === undefined ? { security: doc.security === undefined ? null : doc.security } : {}),
            ...(names.length ? { schemes: Object.fromEntries(names.map(n => [n, own(schemes, n) ? schemes[n] : null])) } : {}),
            ...(servers.some(s => s !== undefined) ? { servers: servers.map(s => (s === undefined ? null : s)) } : {}),
          }),
        });
        continue;
      }
      for (const [group, members] of Object.entries(L.isPlainObject(doc.components) ? doc.components : {})) if (own(members, name)) found.push({ component: group, ...withReferred(doc, members[name]) });
      // A path is cited with what each of its operations inherits from the document.
      if (own(doc.paths, name)) found.push({ path: name, ...withReferred(doc, { item: doc.paths[name], security: doc.security === undefined ? null : doc.security, servers: doc.servers === undefined ? null : doc.servers, schemes }) });
    } else if (!L.isPlainObject(d)) continue;
    else if (contract === 'errors') {
      const e = (Array.isArray(d.errors) ? d.errors : []).filter(x => L.isPlainObject(x) && x.code === name);
      if (e.length) found.push({ file: rest(d, 'errors'), errors: e });
    } else if (contract === 'statecharts') {
      const ms = (Array.isArray(d.machines) ? d.machines : []).filter(m => L.isPlainObject(m) && (m.id === name
        || (Array.isArray(m.states) ? m.states : []).some(s => L.isPlainObject(s) && (s.id === name || `${m.id}.${s.id}` === name))
        || (Array.isArray(m.transitions) ? m.transitions : []).some(x => L.isPlainObject(x) && x.id === name)));
      if (ms.length) found.push({ file: rest(d, 'machines'), machines: ms });
    } else if (contract === 'cli') {
      const cs = (Array.isArray(d.commands) ? d.commands : []).filter(c => L.isPlainObject(c) && (c.name === name || String(c.name).startsWith(`${name} `)));
      if (cs.length) found.push({ file: rest(d, 'commands'), commands: cs });
    }
  }
  return found.length ? found : undefined;
}

function contractHash(src, t) {
  const c = contractsOf(src, t.contract);
  if (!c.files) return null;
  if (c.docs) {
    const entry = contractEntry(t, c.docs);
    if (entry === null) return null;
    if (entry !== undefined) return hashOf(entry.some(e => e.open) ? { entry, contracts: everyContract(src) } : entry);
  }
  // Any other name the file holds as a whole word (a property, a flag; in a contract read as text, each
  // dot-separated part in any letter case): the tool cannot tell where it ends, so the whole contract is its text.
  const named = PARSED.includes(t.contract) ? namesWord(c.text, t.name) : t.name.split('.').filter(Boolean).every(part => namesWord(c.text, part, 'i'));
  return named ? sha(c.text) : null;
}

// ========== One hash per cited target ==========

/**
 * The text a citation target (L.citationTargets) names in a source, as a hash; null when it names nothing there.
 * Only the kinds that are a source in the frozen set have a text: a decision row says why and a recording says
 * where from.
 */
function citedHash(src, t) {
  if (!L.SOURCE_KINDS.includes(t.kind)) return null;
  if (src.memo.has(t.key)) return src.memo.get(t.key);
  let h = null;
  if (t.kind === 'section') {
    const files = t.file ? src.spec.filter(f => f.name === t.file) : src.spec;
    h = stretchesHash(files.flatMap(f => sectionStretches(f.lines, t.n)));
  } else if (t.kind === 'invariant') {
    h = stretchesHash(src.spec.flatMap(f => invariantStretches(f.lines, t.id)));
  } else if (t.kind === 'profile') {
    const rows = src.profile.filter(l => { const m = /^\|\s*([A-Z]+-\d+)\s*\|/.exec(l); return m && m[1] === t.id; });
    // A rule the project overrides says something else: the override is part of what the rule says here.
    if (rows.length) h = hashOf({ rows: rows.map(l => l.trimEnd()), overrides: src.overrides.filter(o => o.rule === t.id).map(o => (o.override === undefined ? null : o.override)) });
  } else h = contractHash(src, t);
  src.memo.set(t.key, h);
  return h;
}

// ========== What the requests run against ==========

const ENVIRONMENT = [
  ['buildEnv', '`buildEnv`'],
  ['observedHeaders', '`observedHeaders`'],
  ['principals', '`principals`'],
  ['seed', 'the seed data'],
  ['adapters', 'the adapters'],
  ['errors', 'the error table of the profile'],
];

/**
 * What an author reads besides the cited text, and no citation can name: the environment every build is started
 * with, the headers the project adds to the contract, who sends a request, the seed data, the adapters, the
 * profile's error table, the hooks a case runs and, for a case with a `query` step, the command that answers it.
 * A command is what it runs, not how long it may take. `variablePaths` is not part of it: it mirrors SPEC §9, and
 * a value it frees or pins is written that way by the recording, so a prediction that says otherwise is a gap.
 */
function environment(src) {
  const cfg = src.config;
  const hooks = L.isPlainObject(cfg.hooks) ? cfg.hooks : {};
  /** What a configured command does: the program, its arguments, its environment. How long it may take is not part of it. */
  const command = def => (L.isPlainObject(def) ? { cmd: def.cmd === undefined ? null : def.cmd, args: Array.isArray(def.args) ? def.args : [], env: L.isPlainObject(def.env) ? def.env : {} } : null);
  return {
    buildEnv: hashOf(L.isPlainObject(cfg.buildEnv) ? cfg.buildEnv : {}),
    observedHeaders: hashOf((Array.isArray(cfg.observedHeaders) ? cfg.observedHeaders : []).map(h => String(h).toLowerCase()).sort()),
    principals: hashOf(L.isPlainObject(cfg.principals) ? cfg.principals : {}),
    seed: src.seed,
    adapters: src.adapters,
    errors: src.errors,
    defaultSetup: (Array.isArray(cfg.defaultSetup) ? cfg.defaultSetup : []).map(String),
    hooks: Object.fromEntries(Object.keys(hooks).sort().map(k => [k, hashOf(command(hooks[k]))])),
    // the command a `query` step is answered by: part of what a case with such a step runs against
    sql: L.isPlainObject(cfg.adapters) && cfg.adapters.sql !== undefined ? hashOf(command(cfg.adapters.sql)) : null,
  };
}

const isEnvironment = e => L.isPlainObject(e) && Array.isArray(e.defaultSetup) && e.defaultSetup.every(h => typeof h === 'string') && L.isPlainObject(e.hooks)
  && [...ENVIRONMENT.map(([k]) => k), 'sql'].every(k => e[k] === null || typeof e[k] === 'string');

/** What changed, of the environment, for the requests of one case; null when nothing did. */
function environmentChange(c, a, b) {
  const parts = ENVIRONMENT.filter(([k]) => a[k] !== b[k]).map(([, label]) => label);
  // The hooks the case runs: the ones it names, else the project's default ones.
  const ran = e => (Array.isArray(c.setup) ? c.setup.map(String) : e.defaultSetup);
  if (ran(a).join('\n') !== ran(b).join('\n')) parts.push('`defaultSetup`');
  else for (const h of ran(b)) if ((a.hooks[h] || null) !== (b.hooks[h] || null)) parts.push(`the hook \`${h}\``);
  if (a.sql !== b.sql && (Array.isArray(c.steps) ? c.steps : []).some(s => L.isPlainObject(s) && s.query !== undefined)) parts.push('the adapter of its `query` steps (`adapters.sql`)');
  return parts.length ? parts.join(', ') : null;
}

// ========== Two readings ==========

/** `SPEC §8 V3`, the second form of an invariant citation: the section says where the invariant stands, the bullet is what is cited. */
const INVARIANT_IN_SECTION = /§\s*\d+(?:\.\d+)*\s+V\d+\b/;
const targetsOf = c => (Array.isArray(c.derivedFrom) ? c.derivedFrom : []).flatMap(d => {
  const targets = L.citationTargets(d);
  const located = INVARIANT_IN_SECTION.test(String(d)) && targets.some(t => t.kind === 'invariant');
  return targets.filter(t => !(located && t.kind === 'section')).map(t => ({ ...t, raw: String(d) }));
});

/** A source as a reading: the hash of each target on demand, and the environment. */
const reading = src => ({ cited: t => citedHash(src, t), environment: environment(src) });

/** What a receipt keeps of a source for a set of predictions: the hash of every target they cite that names something, and the environment. */
function snapshot(src, cases) {
  const cited = {};
  for (const c of cases) {
    for (const t of targetsOf(c)) {
      if (!L.SOURCE_KINDS.includes(t.kind) || t.key in cited) continue;
      const h = citedHash(src, t);
      if (h !== null) cited[t.key] = h;
    }
  }
  return { cited: Object.fromEntries(Object.keys(cited).sort().map(k => [k, cited[k]])), environment: environment(src) };
}

/** A kept snapshot as a reading; null when it is not one (a receipt of before the tools kept it, or an altered one). */
function stored(snap) {
  if (!L.isPlainObject(snap) || !L.isPlainObject(snap.cited) || !isEnvironment(snap.environment)) return null;
  return { cited: t => (typeof snap.cited[t.key] === 'string' ? snap.cited[t.key] : null), environment: snap.environment };
}

const listed = (items, max = 3) => `${items.slice(0, max).join(', ')}${items.length > max ? `, … (${items.length})` : ''}`;

/**
 * Why the prediction of case `c` — its citations, its setup — no longer stands, or null while it does. `then` is
 * the reading its author was given, `now` the reading of the project; `moved` says whether any file the author
 * was given has changed since, which is all that can be said of a citation no tool can follow.
 */
function stands(c, then, now, moved) {
  const changed = [];
  const blind = [];
  let followed = 0;
  for (const t of targetsOf(c)) {
    if (t.kind === 'decision' || t.kind === 'recorded') continue;
    const a = t.kind === 'unknown' ? null : then.cited(t);
    const b = t.kind === 'unknown' ? null : now.cited(t);
    if (a === null && b === null) { if (!blind.includes(t.raw)) blind.push(t.raw); continue; }
    followed++;
    if (a === b) continue;
    const what = `${t.key}${b === null ? ' (no longer there)' : a === null ? ' (not there then)' : ''}`;
    if (!changed.includes(what)) changed.push(what);
  }
  if (changed.length) return `what it cites changed: ${listed(changed)}`;
  const env = environmentChange(c, then.environment, now.environment);
  if (env) return `what its requests run against changed: ${env}`;
  if (moved && blind.length) return `it cites what no tool can follow ("${blind[0]}"${blind.length > 1 ? `, … (${blind.length})` : ''}), and files have changed since`;
  if (moved && !followed) return 'it cites no source a tool can follow, and files have changed since';
  return null;
}

module.exports = { read, reading, snapshot, stored, stands, citedHash, environment, sectionStretches, invariantStretches };
