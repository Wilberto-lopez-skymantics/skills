#!/usr/bin/env node
'use strict';
/**
 * alterations.cjs — what no case would notice (oracle-standard.md §What no case would notice). Used by
 * `oracle.cjs unnoticed`; zero dependencies (Node.js >= 18).
 *
 * `oracle.cjs repeat` keeps what a build answered to every case. Here one thing at a time is altered in a kept
 * response — a field left out, a value changed, two items swapped, a header added — and the assertion code of
 * `oracle run` is asked whether the step that received the response still passes. An alteration that passes is
 * one a second build could make without any case failing: in a step that states the value loosely, or, for what a
 * step leaves unstated, in every step that received such a response.
 *
 * Nothing is sent to a build. The list finds an assertion that is too loose on a response it does receive; it
 * cannot find a request that no case sends.
 */
const L = require('./sdd-lib.cjs');

const UUID_G = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
const UUID = new RegExp(UUID_G.source);
const ISO = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z|[+-]\d{2}:\d{2})$/;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const clone = v => JSON.parse(JSON.stringify(v));

/** Another character of the same class: a digit stays a digit, a letter keeps its case (and stays a hex digit). */
const otherChar = c => (/[0-9]/.test(c) ? (c === '0' ? '1' : '0') : /[a-z]/.test(c) ? (c === 'a' ? 'b' : 'a') : c === 'A' ? 'B' : 'A');
const withOtherCharAt = (s, i) => s.slice(0, i) + otherChar(s[i]) + s.slice(i + 1);

/**
 * Another value of the same form, which is the wrong value that is hardest to notice: an id stays an id of its
 * version, a timestamp stays a timestamp, a word stays a word. A step that pins the value notices it; a step that
 * only checks its form does not.
 */
function otherString(s) {
  const ids = [...s.matchAll(UUID_G)];
  if (ids.length) return withOtherCharAt(s, ids[ids.length - 1].index + 35);
  const t = s.match(ISO);
  if (t) return withOtherCharAt(s, t[1].length - 1);
  for (let i = s.length - 1; i >= 0; i--) if (/[0-9A-Za-z]/.test(s[i])) return withOtherCharAt(s, i);
  return `${s}x`;
}

/**
 * otherString first, then the same string changed in another place: a pattern can fix the place the first one
 * changes ("v12-final") and still admit other values. An id or a timestamp has one other value worth trying.
 */
function otherStrings(s) {
  const out = [otherString(s)];
  if (UUID.test(s) || ISO.test(s)) return out;
  const letters = [];
  for (let i = 0; i < s.length; i++) if (/[0-9A-Za-z]/.test(s[i])) letters.push(i);
  const digits = letters.filter(i => /[0-9]/.test(s[i]));
  for (const i of [digits[digits.length - 1], digits[0], letters[0]]) {
    if (i === undefined) continue;
    const x = withOtherCharAt(s, i);
    if (!out.includes(x)) out.push(x);
  }
  return out;
}

function otherValue(v) {
  if (typeof v === 'string') return otherString(v);
  if (typeof v === 'number') return v + 1 !== v ? v + 1 : -v; // past 2^53 a number plus one is itself
  if (typeof v === 'boolean') return !v;
  return 'x'; // null: a value where there was none
}

/** Every other value to try in place of a scalar; an alteration passes when one of them does. */
const otherValues = v => (typeof v === 'string' ? otherStrings(v) : [otherValue(v)]);

/**
 * The plain alternatives of every $oneOf in a rendered expectation. Where a response holds one of them, the
 * others are tried in its place: "another value of the same form" would miss exactly the values it admits.
 */
function alternatives(expect) {
  const sets = [];
  const walk = v => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!L.isPlainObject(v)) return;
    if (Array.isArray(v.$oneOf)) sets.push(v.$oneOf.filter(x => x === null || typeof x !== 'object'));
    Object.values(v).forEach(walk);
  };
  walk(expect);
  return v => (v !== null && typeof v === 'object' ? [] : [...new Set(sets.filter(s => s.includes(v)).flat())].filter(x => x !== v));
}

/** The last id a string carries, or null. */
const lastId = s => { const ids = [...String(s).matchAll(UUID_G)]; return ids.length ? ids[ids.length - 1][0] : null; };

const pathOf = tokens => tokens.map(t => (typeof t === 'number' ? `[${t}]` : `.${t}`)).join('');
const normOf = tokens => tokens.map(t => (typeof t === 'number' ? '[*]' : `.${t}`)).join('');

const NEW_ID = 'another id passes: the id is new in this response, and no step that receives such a response again names it';
const SAYS = {
  absent: 'can be left out',
  null: 'can be null',
  value: 'another value passes',
  order: 'two of its items can change places',
};

/**
 * Every single change of a JSON value (a body, the rows of a query, the JSON a command printed), as
 * { kind, tokens, make, also }: `make()` gives a copy of the root with that one change, and `also` holds the
 * same change made with other values (ctx.others(v): the other alternatives of a $oneOf that admits v).
 *
 *   absent  a field left out                       null   a value replaced by null
 *   value   another value of the same form         order  two items of an array swapped
 *   added   one field more in an object, one item more in an array
 *
 * `ctx.free(path)` says that the value at a concrete path ($.data[0].id) may differ between two builds (SPEC §9,
 * oracle.config.json#variablePaths). Such a value is left alone with everything below it, unless it is one an
 * earlier step captured and every build has to return again (`ctx.names(v, site)`): which entity a response
 * names is never free, and neither is a stored moment that nothing has changed since. Whether the value is there,
 * and whether it is null, are not free either.
 *
 * `fresh` marks a string whose id no earlier step captured (`ctx.known(id)`): the id is new in this response, so
 * the step that receives it can state its form and nothing more.
 */
function jsonAlterations(root, ctx) {
  const out = [];
  const maker = (tokens, mutate) => () => {
    const holder = { v: clone(root) };
    let parent = holder;
    let key = 'v';
    for (const t of tokens) { parent = parent[key]; key = t; }
    mutate(parent, key);
    return holder.v;
  };
  const change = (kind, tokens, mutate, more = {}) => { out.push({ kind, tokens, ...more, make: maker(tokens, mutate) }); };
  const ownerOf = tokens => tokens.slice(0, -1).reduce((o, t) => o[t], root);
  const visit = (v, tokens) => {
    const member = tokens.length > 0;
    if (member && typeof tokens[tokens.length - 1] === 'string') change('absent', tokens, (p, k) => { delete p[k]; });
    if (member && v !== null) change('null', tokens, (p, k) => { p[k] = null; });
    const free = ctx.free(`$${pathOf(tokens)}`);
    const names = free && typeof v === 'string' ? ctx.names(v, member ? { key: tokens[tokens.length - 1], owner: ownerOf(tokens) } : {}) : '';
    if (free && !names && v !== null) { ctx.left(tokens); return; }
    if (Array.isArray(v)) {
      const j = v.findIndex(x => !L.deepEqual(x, v[0]));
      if (j > 0) change('order', tokens, (p, k) => { const a = p[k]; [a[0], a[j]] = [a[j], a[0]]; });
      change('added', tokens, (p, k) => { p[k].push(p[k].length ? clone(p[k][p[k].length - 1]) : null); }, { says: 'one item more passes' });
      v.forEach((x, i) => visit(x, [...tokens, i]));
    } else if (L.isPlainObject(v)) {
      change('added', tokens, (p, k) => { let name = 'unnoticed'; while (has(p[k], name)) name += '_'; p[k][name] = null; }, { says: 'an unknown field in it passes' });
      for (const [k, x] of Object.entries(v)) visit(x, [...tokens, k]);
    } else {
      const says = !names ? (v === null ? 'a value passes where it is null' : SAYS.value)
        : ISO.test(v) ? 'another moment passes, where the response returns one that a step captured and nothing has changed since'
          : 'another id passes, where the response returns one that a step captured';
      const fresh = typeof v === 'string' && !names && lastId(v) !== null && !ctx.known(lastId(v));
      const [first, ...rest] = [...otherValues(v), ...ctx.others(v)];
      change('value', tokens, (p, k) => { p[k] = first; }, { says, variant: names ? 'named' : '', fresh, also: rest.map(x => maker(tokens, (p, k) => { p[k] = x; })) });
    }
  };
  visit(root, []);
  return out;
}

/** The alterations of a JSON value as alterations of an observation: `where` is body | rows | stdoutJson. */
function underRoot(where, root, ctx, wrap) {
  return jsonAlterations(root, ctx).map(a => ({
    where,
    kind: a.kind,
    tokens: a.tokens,
    path: where + pathOf(a.tokens),
    norm: where + normOf(a.tokens),
    variant: a.variant || '',
    says: a.says || SAYS[a.kind],
    fresh: a.fresh || false,
    make: () => wrap(a.make()),
    also: (a.also || []).map(make => () => wrap(make())),
  }));
}

/** Every single change of one HTTP response: its status, its contractual headers, its body. */
function httpAlterations(r, ctx) {
  const out = [];
  // The statuses the operation declares, and any other that a $oneOf of this step admits.
  for (const st of new Set([...ctx.statuses, ...ctx.others(r.status)])) {
    if (st !== r.status) out.push({ where: 'status', kind: 'value', path: 'status', norm: 'status', variant: String(st), says: `${st} passes as well`, make: () => ({ ...r, status: st }) });
  }
  for (const h of ctx.headerNames) {
    const at = { where: 'header', name: h, path: `headers.${h}`, norm: `headers.${h}`, variant: '' };
    if (has(r.headers, h)) {
      out.push({ ...at, kind: 'absent', says: SAYS.absent, make: () => { const headers = { ...r.headers }; delete headers[h]; return { ...r, headers }; } });
      const [first, ...rest] = [...otherStrings(String(r.headers[h])), ...ctx.others(r.headers[h])].map(x => () => ({ ...r, headers: { ...r.headers, [h]: x } }));
      const id = lastId(r.headers[h]);
      out.push({ ...at, kind: 'value', says: SAYS.value, fresh: id !== null && !ctx.known(id), make: first, also: rest });
    } else out.push({ ...at, kind: 'added', says: 'can be sent', make: () => ({ ...r, headers: { ...r.headers, [h]: 'x' } }) });
  }
  if (r.body === null) out.push({ where: 'body', kind: 'added', tokens: [], path: 'body', norm: 'body', variant: '', says: 'a body can be sent', make: () => ({ ...r, body: {} }) });
  else {
    out.push({ where: 'body', kind: 'absent', tokens: [], path: 'body', norm: 'body', variant: '', says: SAYS.absent, make: () => ({ ...r, body: null }) });
    out.push(...underRoot('body', r.body, ctx, body => ({ ...r, body })));
  }
  return out;
}

/**
 * Every single change of what one step observed. `ctx.group(n, response)` names the kind of response an http
 * response is (its operation and status); the same alteration is one alteration wherever such a response occurs.
 */
function stepAlterations(step, kind, obs, ctx) {
  if (kind === 'http') {
    const g = ctx.group(null, obs);
    return httpAlterations(obs, { ...ctx, statuses: g.statuses }).map(a => ({ ...a, group: g.label }));
  }
  if (kind === 'parallel') {
    return obs.responses.flatMap((r, n) => {
      const g = ctx.group(n, r);
      const inPlace = response => ({ ...obs, responses: obs.responses.map((x, m) => (m === n ? response : x)) });
      return httpAlterations(r, { ...ctx, statuses: g.statuses }).map(a => ({
        ...a,
        group: g.label,
        response: n,
        path: `responses[${n}].${a.path}`,
        make: () => inPlace(a.make()),
        also: (a.also || []).map(make => () => inPlace(make())),
      }));
    });
  }
  const g = ctx.group(null, obs);
  const tag = list => list.map(a => ({ ...a, group: g.label }));
  if (kind === 'query') return tag(underRoot('rows', obs.rows, ctx, rows => ({ ...obs, rows })));
  const out = [...new Set([obs.exitCode === 0 ? 1 : 0, ...ctx.others(obs.exitCode)])].map(other => (
    { where: 'exitCode', kind: 'value', path: 'exitCode', norm: 'exitCode', variant: String(other), says: `${other} passes as well`, make: () => ({ ...obs, exitCode: other }) }
  ));
  // What a command printed is one thing, read as text or as JSON: an altered JSON value is printed text as well.
  if (obs.stdoutJson !== undefined) out.push(...underRoot('stdoutJson', obs.stdoutJson, ctx, v => ({ ...obs, stdoutJson: v, stdout: JSON.stringify(v) })));
  else {
    const [first, ...rest] = otherStrings(obs.stdout).map(x => () => ({ ...obs, stdout: x }));
    const id = lastId(obs.stdout);
    out.push({ where: 'stdout', kind: 'value', path: 'stdout', norm: 'stdout', variant: '', says: SAYS.value, fresh: id !== null && !ctx.known(id), make: first, also: rest });
  }
  return tag(out);
}

const show = v => { const s = JSON.stringify(v); return s.length > 90 ? `${s.slice(0, 87)}...` : s; };
const stated = (why, at) => ({ why, at, stated: true });
const unstated = why => ({ why, at: null, stated: false });

/**
 * What an altered value was held against in one expectation: { why, stated, at }. `stated` says whether the
 * expectation states that part of the response at all (a step is held to what it states; what it leaves unstated
 * is another step's to state), and `at` is the path of the expectation that stood for the value.
 */
function heldAgainst(e, alt) {
  if (alt.where === 'status' || alt.where === 'exitCode' || alt.where === 'stdout') {
    return has(e, alt.where) ? stated(`expects ${show(e[alt.where])}`, alt.where) : unstated(`${alt.where} not stated`);
  }
  if (alt.where === 'header') {
    if (e.headers === undefined) return unstated('headers not stated');
    const k = Object.keys(e.headers).find(h => h.toLowerCase() === alt.name);
    return k === undefined ? unstated('header not named') : stated(`expects ${show(e.headers[k])}`, `headers.${alt.name}`);
  }
  if (!has(e, alt.where)) {
    return alt.where === 'stdoutJson' && has(e, 'stdout') ? stated(`expects stdout ${show(e.stdout)}`, 'stdout') : unstated(`${alt.where} not stated`);
  }
  const subset = e.bodyMatch === 'subset';
  let node = e[alt.where];
  const seen = [];
  for (const t of alt.tokens) {
    if (L.isMatcher(node)) break;
    if (Array.isArray(node) && typeof t === 'number') node = node[t];
    else if (L.isPlainObject(node) && typeof t === 'string') {
      if (!has(node, t)) return unstated(subset ? 'bodyMatch: subset, and the field is not named' : 'the field is not named');
      node = node[t];
    } else break;
    if (node === undefined) return unstated('not stated');
    seen.push(t);
  }
  if (alt.kind === 'added' && subset && L.isPlainObject(node) && !L.isMatcher(node)) return unstated('bodyMatch: subset');
  return stated(`expects ${show(node)}`, alt.where + normOf(seen));
}

/**
 * The same for one step. The responses of a `parallel` step are matched to its expectations in any order: the
 * expectation of an altered response is the one that admits its status, where they agree on what they say.
 */
function heldBy(expect, rendered, alt, obs) {
  if (alt.response === undefined) return heldAgainst(expect, alt);
  const status = obs.responses[alt.response].status;
  const raw = expect.responses || [];
  const helds = (rendered.responses || raw)
    .map((e, m) => [e, raw[m] || e])
    .filter(([e]) => L.isPlainObject(e) && (e.status === undefined || L.matchJson(e.status, status, { mode: 'exact' }).length === 0))
    .map(([, r]) => heldAgainst(r, alt));
  return helds.length && helds.every(h => h.why === helds[0].why && h.stated === helds[0].stated) ? helds[0] : unstated('one of the expected responses');
}

/**
 * One line where several alterations say one thing: headers that no step states, a body that no step states,
 * what a `subset` leaves out, a matcher that stands for a whole value, a field that can be left out (then nothing
 * at or below it is checked).
 */
function collapse(entries, groups) {
  const out = [];
  const sig = e => e.steps.map(s => `${s.case}#${s.step}`).join(' ');
  const every = (e, test) => e.steps.every(s => test(s.why));
  const most = list => list.reduce((a, e) => (e.steps.length > a.length ? e.steps : a), []);
  const byGroup = new Map();
  for (const e of entries) byGroup.set(e.group, [...(byGroup.get(e.group) || []), e]);
  for (const [group, list] of byGroup) {
    let rest = list;
    const fold = (covered, entry) => {
      if (!covered.length) return;
      rest = rest.filter(e => !covered.includes(e));
      out.push({ ...entry, group, covers: covered.length, steps: entry.steps || most(covered) });
    };
    if (!groups.get(group).statesHeaders) {
      fold(rest.filter(e => e.where === 'header'), { where: 'header', kind: 'unstated', path: 'headers', stated: false, says: 'no step states them: a contractual header added, left out or changed passes' });
    }
    // A body (the rows of a query, the JSON a command printed) that no step states.
    for (const where of ['body', 'rows', 'stdoutJson']) {
      const bare = rest.filter(e => e.where === where && !e.stated && every(e, why => why === `${where} not stated`));
      const whole = bare.find(e => e.kind === 'absent' && e.path === where);
      fold(bare, { where, kind: 'unstated', path: where, stated: false, steps: whole ? whole.steps : undefined, says: whole ? 'can be left out: no step checks anything in it' : 'no step states it: only what a capture reads has to be there' });
    }
    // What a `subset` leaves out, where no other step states it.
    const partial = new Map();
    for (const e of rest.filter(x => !x.stated && every(x, why => why.startsWith('bodyMatch: subset')))) {
      const k = JSON.stringify([e.where, sig(e)]);
      partial.set(k, [...(partial.get(k) || []), e]);
    }
    for (const covered of partial.values()) {
      if (covered.length < 2) continue;
      const where = covered[0].where;
      const names = [...new Set(covered.filter(e => e.kind === 'absent').map(e => e.path.slice(where.length + 1)))];
      const parts = [];
      if (covered.some(e => e.kind === 'added')) parts.push('an unknown field passes');
      if (names.length) parts.push(`any change of ${names.slice(0, 8).join(', ')}${names.length > 8 ? ', …' : ''} passes`);
      fold(covered, { where, kind: 'subset', path: where, stated: false, says: `only part of it is stated (bodyMatch: subset)${parts.length ? `: ${parts.join(', and ')}` : ''}` });
    }
    // One matcher that lets several alterations pass, in the same steps.
    const under = new Map();
    for (const e of rest.filter(x => x.stated)) {
      const ats = [...new Set(e.steps.map(s => s.at))];
      if (ats.length !== 1 || !ats[0]) continue;
      const k = JSON.stringify([ats[0], sig(e)]);
      under.set(k, { at: ats[0], covered: [...((under.get(k) || {}).covered || []), e] });
    }
    for (const { at, covered } of under.values()) {
      if (covered.length < 2) continue;
      const below = covered.some(e => e.path !== at);
      fold(covered, { where: covered[0].where, kind: 'form', path: at, stated: true, says: below ? 'only its form is stated: nothing in it is checked' : covered.map(e => e.says).join('; ') });
    }
    for (const top of rest.filter(e => e.kind === 'absent' && e.tokens).sort((a, b) => a.path.length - b.path.length)) {
      if (!rest.includes(top)) continue;
      const below = rest.filter(e => e !== top && e.where === top.where && e.stated === top.stated && sig(e) === sig(top)
        && (e.path === top.path || e.path.startsWith(`${top.path}.`) || e.path.startsWith(`${top.path}[`)));
      if (!below.length) continue;
      rest = rest.filter(e => !below.includes(e));
      top.covers = below.length + 1;
      top.says = 'can be left out: nothing at or below it is checked';
    }
    out.push(...rest);
  }
  const order = { status: 0, exitCode: 0, header: 1, body: 2, rows: 2, stdoutJson: 2, stdout: 2 };
  return out
    .map(({ tokens, steps, ...e }) => ({ ...e, steps: steps.map(({ at, ...s }) => s) }))
    .sort((a, b) => a.group.localeCompare(b.group) || order[a.where] - order[b.where] || a.path.localeCompare(b.path) || a.kind.localeCompare(b.kind));
}

/**
 * Alter the kept responses of every graded case, one thing at a time, and list what passes.
 *
 * A step is held to what it states: an alteration of a value its expectation names, which it does not notice, is
 * listed for that step whatever other steps do. What a step leaves unstated (no `headers`, no `body`, a member
 * outside a `subset`) is listed only when no step that received a response of the same kind notices it. So is
 * the one thing a step cannot state: which id a string carries when the id is new in that very response (a step
 * that receives such a response again, with the id captured, can: the replay of a create).
 *
 * @param cases  the graded cases (probes state nothing, so there is nothing of theirs to notice)
 * @param kept   { cases: { <id>: { gen, steps: [{ kind, obs, after }], requests } } }, as `oracle.cjs repeat` keeps it
 * @param opts   usable(c, k)             → null | why the kept responses are not the ones of the case as it is now
 *               grade(c, i, obs, vars, k) → null | { path, reason }: what `oracle run` reports for step i given `obs`
 *               group(c, i, n, response)  → { label, statuses }: the kind of response, and the statuses it could be instead
 *               expectation(c, i, vars, k) → the expectation of step i as `oracle run` holds a response against it
 *               headerNames, isFree(path)
 *               names(value, vars, { c, i, k, key, entity }) → '' | the captures a free value is, and has to be again
 * @returns { graded, without, skipped, tried, noticed, left, unnoticed, lines }
 */
function findUnnoticed(cases, kept, opts) {
  const keys = new Map();
  const groups = new Map();
  const left = new Set();
  const result = { graded: [], without: [], skipped: [] };
  for (const c of cases) {
    const k = kept.cases[c.id];
    if (!k) { result.without.push(c.id); continue; }
    const before = i => (i ? k.steps[i - 1].after : {});
    let why = k.steps.length !== c.steps.length ? `it has ${c.steps.length} step(s) and ${k.steps.length} kept response(s)` : opts.usable(c, k);
    for (let i = 0; !why && i < c.steps.length; i++) {
      if (!c.steps[i].expect) continue;
      const f = opts.grade(c, i, k.steps[i].obs, before(i), k);
      if (f) why = `its kept responses do not pass it (step ${i + 1} ${f.path}: ${f.reason})`;
    }
    if (why) { result.skipped.push({ case: c.id, reason: why }); continue; }
    result.graded.push(c.id);
    const written = JSON.stringify([c, k.gen || null]);
    c.steps.forEach((step, i) => {
      if (!step.expect) return;
      const vars = before(i);
      const { kind, obs } = k.steps[i];
      const rendered = opts.expectation(c, i, vars, k);
      let label = null;
      const ctx = {
        headerNames: opts.headerNames,
        free: opts.isFree,
        names: (v, site) => opts.names(v, vars, { c, i, k, key: site.key, entity: L.isPlainObject(site.owner) && typeof site.owner.id === 'string' ? site.owner.id : undefined }),
        // An id the case wrote, generated or captured before this step: one its author can state.
        known: id => written.includes(id) || Object.values(vars).some(x => typeof x === 'string' && x.includes(id)),
        others: alternatives(rendered),
        left: tokens => left.add(`${label}|${normOf(tokens)}`),
        group: (n, response) => {
          const g = opts.group(c, i, n, response);
          label = g.label;
          const states = n === null ? step.expect.headers !== undefined : (step.expect.responses || []).some(e => L.isPlainObject(e) && e.headers !== undefined);
          groups.set(g.label, { statesHeaders: (groups.get(g.label) || {}).statesHeaders || states });
          return g;
        },
      };
      for (const alt of stepAlterations(step, kind, obs, ctx)) {
        const key = [alt.group, alt.where, alt.kind, alt.norm, alt.variant].join('|');
        let e = keys.get(key);
        if (!e) keys.set(key, e = { group: alt.group, where: alt.where, kind: alt.kind, path: alt.norm, says: alt.says, tokens: alt.tokens, noticed: false, loose: [], open: [] });
        // Noticed: the step fails with every value tried. One that passes is enough for a second build to pass with.
        if ([alt.make, ...(alt.also || [])].every(make => opts.grade(c, i, make(), vars, k))) { e.noticed = true; continue; }
        const held = heldBy(step.expect, rendered, alt, obs);
        const list = held.stated && !alt.fresh ? e.loose : e.open;
        if (held.stated && alt.fresh) e.fresh = true;
        if (!list.some(s => s.case === c.id && s.step === i + 1)) list.push({ case: c.id, step: i + 1, path: alt.path, why: held.why, at: held.at });
      }
    });
  }
  const all = [...keys.values()];
  const listed = all
    .filter(e => e.loose.length || (!e.noticed && e.open.length))
    .map(e => ({
      group: e.group,
      where: e.where,
      kind: e.kind,
      path: e.path,
      says: e.fresh && !e.loose.length ? NEW_ID : e.says,
      tokens: e.tokens,
      stated: e.loose.length > 0,
      // The steps to change: the ones that state the value loosely, else the ones that receive it and state nothing.
      steps: e.loose.length ? e.loose : e.open,
    }));
  return { ...result, tried: all.length, noticed: all.length - listed.length, left: left.size, unnoticed: listed.length, lines: collapse(listed, groups) };
}

module.exports = { otherString, otherStrings, otherValue, alternatives, jsonAlterations, httpAlterations, stepAlterations, heldAgainst, findUnnoticed };
