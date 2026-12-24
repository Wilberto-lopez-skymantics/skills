'use strict';
/**
 * preview.cjs — what a freeze locks, in the terms of the person who approves it, and what differs from the
 * last lock. Zero dependencies (Node.js >= 18). Used by sdd.cjs (`preview`, `freeze`); no gate reads the page.
 *
 *   record(input)        what a freeze keeps in the lock (`summary`): the baseline of the next comparison
 *   legacy(lock)         the little a lock of an earlier pipeline holds to compare with (its outcome keys)
 *   compare(base, now)   what was added, changed or removed between two records
 *   shown(record, named) one hash over what a page says in words: a page is of a content when the two agree
 *   render(page)         the page: one self-contained HTML file
 *   lines(page)          the same in a few lines, for the terminal
 *
 * `input` is what sdd.cjs has read once `check` passed: the parsed contracts, the oracle's cases and
 * configuration, the text of the spec, the deferred rows of the gap register.
 */
const crypto = require('crypto');
const L = require('./sdd-lib.cjs');
const PG = require('./page.cjs');

// ========== Small things ==========

/** JSON with its keys in order: the same value gives the same text, however a file wrote it. */
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (L.isPlainObject(v)) return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  return JSON.stringify(v === undefined ? null : v);
}
const digest = (v, n = 10) => crypto.createHash('sha256').update(stable(v)).digest('hex').slice(0, n);
const clip = (s, n) => { const t = String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const own = (o, k) => L.isPlainObject(o) && Object.prototype.hasOwnProperty.call(o, k);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;

const PHRASES = {
  200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified',
  307: 'Temporary Redirect', 308: 'Permanent Redirect', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found',
  405: 'Method Not Allowed', 406: 'Not Acceptable', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 412: 'Precondition Failed',
  413: 'Content Too Large', 415: 'Unsupported Media Type', 422: 'Unprocessable Content', 428: 'Precondition Required', 429: 'Too Many Requests',
  500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
};

/** A case is written from the spec (`domain`), derived from the contracts and the profile (`generated`), or a probe. */
const kindOf = c => (c.probe ? 'probe' : L.isGeneratedProfileCase(c) ? 'generated' : 'domain');
/** What a case sends, and what it expects: told apart, so that a changed expectation is named as one. */
const requestOf = c => ({ setup: c.setup || null, steps: c.steps.map(({ expect, note, ...rest }) => rest) });
const expectOf = c => c.steps.map(s => (s.expect === undefined ? null : s.expect));

// ========== The frozen set, in words ==========

/** `- **V1:** …` bullets of the spec → [[id, text]], in the order of their numbers. */
function invariantsOf(text) {
  const out = new Map();
  for (const m of String(text || '').matchAll(/^\s*[-*]\s+(?:\*\*)?(V\d+)\b([^\n]*)$/gm)) {
    if (!out.has(m[1])) out.set(m[1], m[2].replace(/^[\s:*—–-]+/, '').trim());
  }
  return [...out.entries()].sort((a, b) => Number(a[0].slice(1)) - Number(b[0].slice(1)));
}

/**
 * What checks each outcome: the cases and the UI tests `check` credited with it (`input.credit`, written where the
 * credit is given, so nothing here is inferred), and the error codes the cases state for it.
 */
function evidence(input) {
  const credit = input.credit || {};
  const codes = new Map();
  for (const a of input.asserted || []) {
    if (!L.isPlainObject(a.body) || typeof a.body.code !== 'string') continue;
    for (const st of a.op.statuses) {
      if (st === 'default' || !L.statusCovers(st, a.status)) continue;
      const key = `op:${a.op.operationId}:${st}`;
      if (!codes.has(key)) codes.set(key, new Set());
      codes.get(key).add(a.body.code);
    }
  }
  return { cases: credit.cases || new Map(), ui: credit.ui || new Map(), codes };
}

/**
 * Every operation and command with its outcomes: what the spec says of it, and per outcome the words of the
 * contract (a response's description, an exit code's meaning) or, for an error, the codes the cases state there.
 */
function operations(input) {
  const ev = evidence(input);
  const kinds = new Map((input.cases || []).map(c => [c.id, kindOf(c)]));
  const titles = new Map((input.cases || []).map(c => [c.id, c.title]));
  const covered = k => (input.items ? input.items.get(k) : true);
  const outcome = (key, label, words, codes) => {
    const ids = [...(ev.cases.get(key) || [])];
    return {
      key, label, words, codes,
      domain: ids.filter(id => kinds.get(id) === 'domain').map(id => ({ id, title: titles.get(id) || '' })),
      generated: ids.filter(id => kinds.get(id) === 'generated').length,
      ui: [...(ev.ui.get(key) || [])].sort(),
      exempt: covered(key) === 'exempt',
    };
  };
  const spoken = id => (input.spoken && input.spoken.get(id)) || '';
  const http = (input.ops || []).map(o => ({
    id: o.operationId,
    call: `${o.method} ${o.path}`,
    says: spoken(o.operationId) || clip(o.op.summary || o.op.description, 400),
    outcomes: o.statuses.filter(st => st !== 'default').map(st => {
      const key = `op:${o.operationId}:${st}`;
      const codes = [...(ev.codes.get(key) || [])].sort().map(code => { const e = input.errorCodes && input.errorCodes.get(code); return { code, title: e ? e.title : '', when: e ? e.description || '' : '' }; });
      let res = null;
      try { res = L.deref(input.doc, (o.op.responses || {})[st]); } catch { /* a reference that resolves nowhere is `check`'s to report */ }
      const said = clip(res && res.description, 200);
      const words = codes.length ? codes.map(c => (c.title ? `${c.title} (${c.code})` : c.code)).join(' · ') : said || PHRASES[st] || '';
      return outcome(key, st, words, codes);
    }),
  }));
  const cli = (input.commands || []).map(c => ({
    id: c.name,
    call: c.usage,
    says: clip(c.description, 400) || spoken(c.name),
    outcomes: c.exitCodes.map(x => outcome(`cmd:${c.name}:${x.code}`, `exit ${x.code}`, `${clip(x.meaning, 200)}${x.error ? ` (${x.error})` : ''}`, [])),
  }));
  return [...http, ...cli];
}

/** What may differ between two builds and still pass: declared in the spec, in the oracle's configuration, and in the cases. */
function freedoms(input) {
  const cfg = input.cfg || {};
  const counts = {};
  const regex = new Set();
  const subset = new Set();
  const bump = k => { counts[k] = (counts[k] || 0) + 1; };
  const walk = v => {
    if (L.isMatcher(v)) {
      if (v.$type !== undefined) bump(`$type ${v.$type}`);
      if (v.$regex !== undefined) { bump('$regex'); regex.add(String(v.$regex)); }
      if (v.$any !== undefined) bump('$any');
      if (v.$oneOf !== undefined) { bump('$oneOf'); (Array.isArray(v.$oneOf) ? v.$oneOf : []).forEach(walk); }
      return;
    }
    if (Array.isArray(v)) v.forEach(walk);
    else if (L.isPlainObject(v)) Object.values(v).forEach(walk);
  };
  for (const c of input.cases || []) {
    if (c.probe) continue;
    for (const s of c.steps) {
      if (!L.isPlainObject(s.expect)) continue;
      for (const e of Array.isArray(s.expect.responses) ? s.expect.responses : [s.expect]) {
        if (!L.isPlainObject(e)) continue;
        if (e.bodyMatch === 'subset') subset.add(c.id);
        for (const [k, v] of Object.entries(e)) if (k !== 'bodyMatch') walk(v);
      }
    }
  }
  return {
    boundary: [...(input.boundary || [])],
    variablePaths: [...(cfg.variablePaths || [])],
    uiVariableText: [...(cfg.uiVariableText || [])],
    regex: [...regex].sort(),
    subset: [...subset].sort(),
    exempt: Object.keys((input.manifest && input.manifest.coverageExempt) || {}).sort(),
    matchers: Object.fromEntries(Object.keys(counts).sort().map(k => [k, counts[k]])),
  };
}

// ========== The record a lock keeps, and the comparison of two ==========

/**
 * What a freeze keeps in the lock, outside its hash: enough to say in words, at the next freeze, what was added,
 * changed or removed. A case written from the spec is kept by its id (a hand-given id is stable) with its title
 * and two short hashes; a derived case or a probe by a hash of its content (its id is its position in a file).
 */
function record(input) {
  // `decisions`: the decisions and the change requests there were. A case changed later is named by one of that iteration when it is not among these.
  const out = { v: 1, outcomes: {}, invariants: {}, cases: {}, generated: [], probes: [], freedoms: freedoms(input), deferred: {}, decisions: [...(input.decisions || [])].sort() };
  for (const o of operations(input)) for (const x of o.outcomes) out.outcomes[x.key] = clip(x.words, 200);
  for (const [id, text] of invariantsOf(input.specText)) out.invariants[id] = clip(text, 400);
  for (const c of input.cases || []) {
    const k = kindOf(c);
    if (k === 'domain') out.cases[c.id] = { t: clip(c.title, 200), r: digest(requestOf(c)), e: digest(expectOf(c)) };
    else out[k === 'probe' ? 'probes' : 'generated'].push(digest({ title: c.title, setup: c.setup || null, steps: c.steps }));
  }
  out.generated.sort();
  out.probes.sort();
  for (const g of input.deferred || []) out.deferred[g.id] = clip(g.text, 300);
  return out;
}

/** A lock written before the record existed holds the declared outcome keys at most (`outcomes`, kept for the slice cap). */
function legacy(lock) {
  return Array.isArray(lock && lock.outcomes) ? { v: 0, outcomes: Object.fromEntries(lock.outcomes.map(k => [String(k), ''])) } : { v: 0 };
}

/**
 * One hash over what a page says in words: the record without its list of decisions (a decision that names no
 * changed case is not on the page), and the decisions the page names for each changed or removed case.
 */
const shown = (rec, named) => crypto.createHash('sha256').update(stable({ record: { ...rec, decisions: null }, named: named || {} })).digest('hex');

/** Added, changed, removed. A part the base does not hold comes back null: nothing can be said of it. */
function compare(base, now) {
  const keyed = (was, is, same) => {
    if (!L.isPlainObject(was)) return null;
    return {
      added: Object.keys(is).filter(k => !own(was, k)),
      removed: Object.keys(was).filter(k => !own(is, k)),
      changed: Object.keys(is).filter(k => own(was, k) && !same(was[k], is[k])),
    };
  };
  const listed = (was, is) => (Array.isArray(was) ? { added: is.filter(x => !was.includes(x)), removed: was.filter(x => !is.includes(x)) } : null);
  // Contents compared as a multiset: two derived cases can be the same request under two ids.
  const bag = (was, is) => {
    if (!Array.isArray(was)) return null;
    const left = [...was];
    let added = 0;
    for (const h of is) { const i = left.indexOf(h); if (i < 0) added++; else left.splice(i, 1); }
    return { added, removed: left.length };
  };

  const oc = keyed(base.outcomes, now.outcomes, (a, b) => a === b || a === '');
  const inv = keyed(base.invariants, now.invariants, (a, b) => a === b);
  const cs = keyed(base.cases, now.cases, (a, b) => a.r === b.r && a.e === b.e);
  const df = keyed(base.deferred, now.deferred, (a, b) => a === b);
  const bf = L.isPlainObject(base.freedoms) ? base.freedoms : null;
  const kinds = bf ? [...new Set([...Object.keys(bf.matchers || {}), ...Object.keys(now.freedoms.matchers)])].sort() : [];
  return {
    recorded: base.v >= 1,
    outcomes: oc && {
      added: oc.added.map(key => ({ key, words: now.outcomes[key] })),
      removed: oc.removed.map(key => ({ key, words: base.outcomes[key] })),
      changed: oc.changed.map(key => ({ key, was: base.outcomes[key], now: now.outcomes[key] })),
    },
    invariants: inv && {
      added: inv.added.map(id => ({ id, text: now.invariants[id] })),
      removed: inv.removed.map(id => ({ id, text: base.invariants[id] })),
      changed: inv.changed.map(id => ({ id, was: base.invariants[id], now: now.invariants[id] })),
    },
    cases: cs && {
      added: cs.added.map(id => ({ id, title: now.cases[id].t })),
      removed: cs.removed.map(id => ({ id, title: base.cases[id].t })),
      changed: cs.changed.map(id => {
        const sends = base.cases[id].r !== now.cases[id].r;
        const expects = base.cases[id].e !== now.cases[id].e;
        return { id, title: now.cases[id].t, what: sends && expects ? 'what it sends and what it expects' : expects ? 'what it expects' : 'what it sends' };
      }),
    },
    generated: bag(base.generated, now.generated),
    probes: bag(base.probes, now.probes),
    freedoms: bf && {
      boundary: listed(bf.boundary || [], now.freedoms.boundary),
      variablePaths: listed(bf.variablePaths || [], now.freedoms.variablePaths),
      uiVariableText: listed(bf.uiVariableText || [], now.freedoms.uiVariableText),
      regex: listed(bf.regex || [], now.freedoms.regex),
      subset: listed(bf.subset || [], now.freedoms.subset),
      exempt: listed(bf.exempt || [], now.freedoms.exempt),
      matchers: kinds.map(kind => ({ kind, was: (bf.matchers || {})[kind] || 0, now: now.freedoms.matchers[kind] || 0 })).filter(x => x.was !== x.now),
    },
    deferred: df && {
      added: df.added.map(id => ({ id, text: now.deferred[id] })),
      removed: df.removed.map(id => ({ id, text: base.deferred[id] })),
      changed: df.changed.map(id => ({ id, was: base.deferred[id], now: now.deferred[id] })),
    },
  };
}

/** The comparison as counts: [added, changed, removed] per part, null where nothing can be said. */
function counts(diff) {
  if (!diff) return null;
  const three = d => (d ? [d.added.length, (d.changed || []).length, d.removed.length] : null);
  const f = diff.freedoms;
  const lists = f ? ['boundary', 'variablePaths', 'uiVariableText', 'regex', 'subset', 'exempt'].map(k => f[k]) : [];
  return {
    outcomes: three(diff.outcomes),
    invariants: three(diff.invariants),
    cases: three(diff.cases),
    generated: diff.generated ? [diff.generated.added, 0, diff.generated.removed] : null,
    probes: diff.probes ? [diff.probes.added, 0, diff.probes.removed] : null,
    freedoms: f ? [lists.reduce((a, l) => a + l.added.length, 0), f.matchers.length, lists.reduce((a, l) => a + l.removed.length, 0)] : null,
    deferred: three(diff.deferred),
  };
}

// ========== The page ==========

const EXTRA_CSS = `
.pill.add{background:var(--good-soft);color:var(--good-text)}.pill.chg{background:var(--warn-soft);color:var(--warn-text)}.pill.del{background:var(--bad-soft);color:var(--bad-text)}
.op{border-top:1px solid var(--line2);padding:12px 0 6px}.op:first-of-type{border-top:0;padding-top:0}.op h3{margin:0 0 4px}.op p{margin:0 0 8px}
ul.plain{list-style:none;margin:0;padding:0}ul.plain li{padding:5px 0;border-bottom:1px solid var(--line2);font-size:.92rem}ul.plain li:last-child{border:0}
tr.gone td{color:var(--muted)}td.st{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.86rem;white-space:nowrap}
.was{color:var(--muted);font-size:.86rem}a{color:var(--accent)}`;

/**
 * page: {
 *   title, pipeline, writtenAt, frozen (the hash a freeze of this content gets), next (the lock version it gets),
 *   base: { version, hash, frozenAt, reason, recorded } | null (first freeze), unchanged (nothing to freeze),
 *   record, diff, operations, invariants, deferredRows, openGaps, screens, uiSpecs, suites,
 *   coverage, checkWarnings, unread (files of the frozen set that nothing reads), exemptions, unnoticed, decisions,
 *   gates, files: { pipeline, modified, added, removed }
 * }
 */
function render(page) {
  const { esc, md, when, n, details, table } = PG;
  const d = page.diff;
  const mark = (kind, text) => `<span class="pill ${kind}">${esc(text)}</span>`;
  const NEW = mark('add', 'new');
  const CHANGED = mark('chg', 'changed');
  const REMOVED = mark('del', 'removed');
  const set = (part, list, key) => new Set((d && d[part] ? d[part][list] : []).map(x => x[key]));
  const lockName = page.base ? `lock v${page.base.version}` : '';
  const c3 = counts(d);
  const delta = t => (t ? `<span class="num">+${t[0]}</span> new · <span class="num">${t[1]}</span> changed · <span class="num">${t[2]}</span> removed` : '<span class="muted">not kept in that lock</span>');
  const any = t => !!t && (t[0] + t[1] + t[2] > 0);
  const tile = (label, t, total) => `<div class="tile t-${!t ? 'neutral' : any(t) ? 'warn' : 'ok'}"><div class="tlabel">${esc(label)}</div><div class="tvalue">${t ? `+${t[0]} <span class="muted">~</span>${t[1]} <span class="muted">−</span>${t[2]}` : '—'}</div><div class="tsub">${esc(total)}</div></div>`;

  // ----- header and what the freeze is -----
  const opCount = page.operations.length;
  const outCount = Object.keys(page.record.outcomes).length;
  const domainCount = Object.keys(page.record.cases).length;
  const totals = `${plural(outCount, 'outcome')} across ${plural(opCount, 'operation')} · ${plural(page.invariants.length, 'rule')} · ${plural(domainCount, 'case')} written from the spec, ${page.record.generated.length} derived, ${plural(page.record.probes.length, 'probe')}${page.screens.rows.length ? ` · ${plural(page.screens.rows.length, 'screen')}` : ''} · ${plural(page.deferredRows.length, 'deferred gap')}`;
  const kind = !page.base ? `first freeze: lock v${page.next}` : page.unchanged ? `${lockName}: nothing to freeze` : `${lockName} → v${page.next}`;
  let lead;
  if (!page.base) lead = `<div class="callout"><b>First freeze.</b><span>Nothing is locked yet, so everything on this page is new. Approving the freeze makes it lock v${esc(page.next)}: every build is graded against it, and it changes again only through a change you approve.</span></div>`;
  else if (page.unchanged) lead = `<div class="callout"><b>Nothing differs from ${esc(lockName)}.</b><span>The frozen set is what that lock holds: there is nothing to freeze. This page describes it as it is.</span></div>`;
  else lead = `<div class="callout"><b>Nothing is frozen yet.</b><span>Approving the freeze replaces ${esc(lockName)} (frozen ${when(page.base.frozenAt)}${page.base.reason ? `: ${esc(page.base.reason)}` : ''}) with lock v${esc(page.next)}. What differs from it is marked ${NEW} ${CHANGED} ${REMOVED} on this page and listed first.</span></div>`;

  // ----- since the last lock -----
  let since = '';
  if (page.base && !page.unchanged) {
    const li = (m, html) => `<li>${m} ${html}</li>`;
    const items = [];
    if (d.outcomes) {
      d.outcomes.added.forEach(x => items.push(li(NEW, `outcome <code>${esc(x.key)}</code> — ${md(x.words)}`)));
      d.outcomes.changed.forEach(x => items.push(li(CHANGED, `outcome <code>${esc(x.key)}</code> — ${md(x.now)} <span class="was">(was: ${md(x.was)})</span>`)));
      d.outcomes.removed.forEach(x => items.push(li(REMOVED, `outcome <code>${esc(x.key)}</code>${x.words ? ` — ${md(x.words)}` : ''}`)));
    }
    if (d.invariants) {
      d.invariants.added.forEach(x => items.push(li(NEW, `rule <code>${esc(x.id)}</code> — ${md(x.text)}`)));
      d.invariants.changed.forEach(x => items.push(li(CHANGED, `rule <code>${esc(x.id)}</code> — ${md(x.now)} <span class="was">(was: ${md(x.was)})</span>`)));
      d.invariants.removed.forEach(x => items.push(li(REMOVED, `rule <code>${esc(x.id)}</code> — ${md(x.text)}`)));
    }
    // An existing case changes only by a decision of this iteration or by a change request: one that was not there at the last lock.
    const named = id => {
      const by = (page.decisions && page.decisions[id]) || [];
      const say = list => list.map(x => `<code>${esc(x.id)}</code>${x.text ? ` ${md(x.text)}` : ''}`).join('; ');
      if (!by.length) return ' <span class="bad">named by no decision and no change request</span>';
      const since = by.filter(x => x.fresh !== false);
      return since.length ? ` <span class="was">named by ${say(since)}</span>` : ` <span class="bad">named by no decision and no change request since ${esc(lockName)}</span> <span class="was">(earlier: ${say(by)})</span>`;
    };
    if (d.cases) {
      d.cases.added.forEach(x => items.push(li(NEW, `case <code>${esc(x.id)}</code> — ${md(x.title)}`)));
      d.cases.changed.forEach(x => items.push(li(CHANGED, `case <code>${esc(x.id)}</code> — ${md(x.title)}: ${esc(x.what)} changed.${named(x.id)}`)));
      d.cases.removed.forEach(x => items.push(li(REMOVED, `case <code>${esc(x.id)}</code> — ${md(x.title)}.${named(x.id)}`)));
    }
    if (d.generated && (d.generated.added || d.generated.removed)) items.push(li(CHANGED, `cases derived from the contracts and the profile: ${d.generated.added} new, ${d.generated.removed} no longer derived (they follow the contracts as they are now)`));
    if (d.probes && (d.probes.added || d.probes.removed)) items.push(li(CHANGED, `probes: ${d.probes.added} new, ${d.probes.removed} gone`));
    if (d.freedoms) {
      const f = d.freedoms;
      const each = (list, what) => { list.added.forEach(x => items.push(li(NEW, `${what} <code>${esc(x)}</code>`))); list.removed.forEach(x => items.push(li(REMOVED, `${what} <code>${esc(x)}</code>`))); };
      f.boundary.added.forEach(x => items.push(li(NEW, `may differ, in the spec's words — ${md(x)}`)));
      f.boundary.removed.forEach(x => items.push(li(REMOVED, `may differ, in the spec's words — ${md(x)}`)));
      each(f.variablePaths, 'a response path that is not compared:');
      each(f.uiVariableText, 'rendered text that is not compared:');
      each(f.regex, 'a pattern a case accepts:');
      each(f.subset, 'a case that states only a part of the response:');
      each(f.exempt, 'an outcome no case checks:');
      f.matchers.forEach(x => items.push(li(CHANGED, `values a case accepts by kind, <code>${esc(x.kind)}</code>: ${x.now} place(s) <span class="was">(was ${x.was})</span>`)));
    }
    if (d.deferred) {
      d.deferred.added.forEach(x => items.push(li(NEW, `left for a later version: <code>${esc(x.id)}</code> — ${md(x.text)}`)));
      d.deferred.changed.forEach(x => items.push(li(CHANGED, `left for a later version: <code>${esc(x.id)}</code> — ${md(x.now)} <span class="was">(was: ${md(x.was)})</span>`)));
      d.deferred.removed.forEach(x => items.push(li(REMOVED, `no longer deferred: <code>${esc(x.id)}</code> — ${md(x.text)}${page.gapStatus && page.gapStatus[x.id] ? ` <span class="was">(now ${esc(page.gapStatus[x.id])})</span>` : ' <span class="was">(its row is gone)</span>'}`)));
    }
    page.screens.rows.filter(s => s.mark).forEach(s => items.push(li(s.mark === 'added' ? NEW : CHANGED, `screen <a href="${esc(s.href)}">${esc(s.name)}</a>`)));
    page.screens.removed.forEach(s => items.push(li(REMOVED, `screen ${esc(s)}`)));
    const older = d.recorded ? '' : `<p class="note">${esc(lockName)} was frozen by a pipeline that kept no record to compare with${d.outcomes ? ' beyond the declared outcomes' : ''}. What differs from it is listed by ${d.outcomes ? 'outcome, by screen and by file' : 'screen and by file'}; the rules, the cases, what may differ and the deferred gaps are shown below as they are now. The freeze you approve keeps the record the next comparison reads.</p>`;
    since = `<section class="card"><h2>Since ${esc(lockName)}</h2><div class="tiles">${tile('Outcomes', c3.outcomes, `${outCount} declared`)}${tile('Rules', c3.invariants, `${page.invariants.length} in the spec`)}${tile('Cases from the spec', c3.cases, `${domainCount} now`)}${tile('May differ', c3.freedoms, 'declared freedoms')}${tile('Deferred gaps', c3.deferred, `${page.deferredRows.length} now`)}</div>`
      + `<p class="note">+ new · ~ changed · − removed.</p>${older}`
      + (items.length ? `<ul class="plain" style="margin-top:10px">${items.join('')}</ul>` : `<p class="muted" style="margin-top:10px">Nothing a product owner reads differs${page.files.pipeline || page.files.modified.length + page.files.added.length + page.files.removed.length ? ': the files below changed without changing an outcome, a rule, a case, a declared freedom or a deferred gap' : ''}.</p>`)
      + '</section>';
  }

  // ----- what the system does -----
  const addedOut = set('outcomes', 'added', 'key');
  const changedOut = new Map((d && d.outcomes ? d.outcomes.changed : []).map(x => [x.key, x.was]));
  const removedOut = d && d.outcomes ? d.outcomes.removed : [];
  const checkedBy = x => {
    const total = x.domain.length + x.generated;
    const tests = x.ui || [];
    const ui = tests.length ? `UI test${tests.length === 1 ? '' : 's'} ${tests.map(f => `<code>${esc(f.replace(/^specs\/fixtures\/ui\//, ''))}</code>`).join(', ')}` : '';
    if (!total) return `<span class="muted">${ui || (x.exempt ? 'no case: declared exempt' : 'no case')}</span>`;
    const list = `<ul class="plain small">${x.domain.map(c => `<li><code>${esc(c.id)}</code> ${md(c.title)}</li>`).join('')}${x.generated ? `<li class="muted">${plural(x.generated, 'case')} derived from the contracts and the profile</li>` : ''}</ul>`;
    return (x.domain.length ? details(plural(total, 'case'), list) : `<span class="muted">${plural(total, 'case')}, derived from the contracts and the profile</span>`) + (ui ? `<div class="small muted">and ${ui}</div>` : '');
  };
  const opBlocks = page.operations.map(o => {
    const gone = removedOut.filter(x => x.key.split(':')[1] === o.id);
    const isNew = !!(d && d.outcomes) && o.outcomes.length > 0 && o.outcomes.every(x => addedOut.has(x.key));
    const rows = o.outcomes.map(x => [
      `${esc(x.label)}${!isNew && addedOut.has(x.key) ? ` ${NEW}` : ''}${changedOut.has(x.key) ? ` ${CHANGED}` : ''}`,
      `${md(x.words)}${x.codes.filter(c => c.when).length ? `<div class="was">${x.codes.filter(c => c.when).map(c => md(c.when)).join(' · ')}</div>` : ''}${changedOut.has(x.key) ? `<div class="was">was: ${md(changedOut.get(x.key))}</div>` : ''}`,
      checkedBy(x),
    ]);
    gone.forEach(x => rows.push([`${esc(x.key.split(':').slice(2).join(':'))} ${REMOVED}`, `<span class="muted">${md(x.words)}</span>`, '']));
    return `<div class="op"><h3><code>${esc(o.id)}</code> <span class="muted">${esc(o.call)}</span>${isNew ? ` ${NEW}` : ''}</h3>${o.says ? `<p class="small">${md(o.says)}</p>` : ''}${table(['Outcome', 'In words', 'Checked by'], rows, { widths: ['14%', '56%', '30%'], foldAbove: 999 })}</div>`;
  });
  const live = new Set(page.operations.map(o => o.id));
  const goneOps = [...new Set(removedOut.map(x => x.key.split(':')[1]).filter(id => !live.has(id)))];
  goneOps.forEach(id => opBlocks.push(`<div class="op"><h3><code>${esc(id)}</code> ${REMOVED}</h3>${table(['Outcome', 'In words'], removedOut.filter(x => x.key.split(':')[1] === id).map(x => [esc(x.key.split(':').slice(2).join(':')), `<span class="muted">${md(x.words)}</span>`]), { widths: ['14%', '86%'], foldAbove: 999 })}</div>`));
  const does = opBlocks.length ? `<section class="card"><h2>What the system does</h2><p class="note" style="margin:0 0 12px">Every operation with each outcome it can have. The words are the spec's and the contracts'; the cases are what a build is graded by.</p>${opBlocks.join('')}</section>` : '';

  // ----- rules -----
  const addedInv = set('invariants', 'added', 'id');
  const changedInv = new Map((d && d.invariants ? d.invariants.changed : []).map(x => [x.id, x.was]));
  const invItems = page.invariants.map(([id, text]) => `<li><code>${esc(id)}</code> ${md(text)}${addedInv.has(id) ? ` ${NEW}` : ''}${changedInv.has(id) ? ` ${CHANGED}<div class="was">was: ${md(changedInv.get(id))}</div>` : ''}</li>`);
  (d && d.invariants ? d.invariants.removed : []).forEach(x => invItems.push(`<li class="muted"><code>${esc(x.id)}</code> ${md(x.text)} ${REMOVED}</li>`));
  const rules = `<section class="card c6"><h2>Rules that always hold</h2>${invItems.length ? `<ul class="plain">${invItems.join('')}</ul>` : '<p class="muted">The spec states no invariant.</p>'}</section>`;

  // ----- deferred -----
  const addedDef = set('deferred', 'added', 'id');
  const changedDef = set('deferred', 'changed', 'id');
  const defItems = page.deferredRows.map(g => `<li><code>${esc(g.id)}</code> ${md(g.text)}${addedDef.has(g.id) ? ` ${NEW}` : ''}${changedDef.has(g.id) ? ` ${CHANGED}` : ''}</li>`);
  (d && d.deferred ? d.deferred.removed : []).forEach(x => defItems.push(`<li class="muted"><code>${esc(x.id)}</code> ${md(x.text)} ${mark('del', 'no longer deferred')}</li>`));
  const later = `<section class="card c6"><h2>Left for a later version</h2>${defItems.length ? `<ul class="plain">${defItems.join('')}</ul>` : '<p class="muted">No gap is deferred.</p>'}${page.openGaps ? `<p class="note"><span class="bad">${plural(page.openGaps, 'gap')} still open</span> in specs/GAPS.md: Stage 04 ends only when each is resolved, confirmed or deferred by a decision.</p>` : '<p class="note">Gaps deferred by a decision (specs/GAPS.md). No gap is open.</p>'}</section>`;

  // ----- screens -----
  let screens = '';
  if (page.screens.rows.length || page.screens.removed.length) {
    const rows = page.screens.rows.map(s => [`<a href="${esc(s.href)}">${esc(s.name)}</a>${s.mark === 'added' ? ` ${NEW}` : s.mark === 'changed' ? ` ${CHANGED}` : ''}`, s.captured ? 'captured: a build is compared with it' : '<span class="muted">no captured state</span>']);
    page.screens.removed.forEach(s => rows.push([`<span class="muted">${esc(s)}</span> ${REMOVED}`, '']));
    screens = `<section class="card"><h2>Screens</h2>${table(['Screen state (the wireframe as it is now)', 'Compared with a build'], rows, { widths: ['60%', '40%'], foldAbove: 40 })}<p class="note">Each link opens the wireframe file as it is now: look at every screen marked new or changed before you approve.</p></section>`;
  }

  // ----- what may differ -----
  const f = page.record.freedoms;
  const fd = d && d.freedoms;
  const flist = (label, key, note) => {
    const added = new Set(fd ? fd[key].added : []);
    const gone = fd ? fd[key].removed : [];
    if (!f[key].length && !gone.length) return '';
    const fmt = key === 'boundary' ? md : x => `<code>${esc(x)}</code>`;
    const items = [...f[key].map(x => `<li>${fmt(x)}${added.has(x) ? ` ${NEW}` : ''}${key === 'exempt' && page.exemptions[x] ? ` <span class="was">${md(page.exemptions[x])}</span>` : ''}</li>`), ...gone.map(x => `<li class="muted">${fmt(x)} ${REMOVED}</li>`)];
    return `<h3>${esc(label)} <span class="muted">${esc(note)}</span></h3><ul class="plain">${items.join('')}</ul>`;
  };
  const changedKinds = new Map((fd ? fd.matchers : []).map(x => [x.kind, x.was]));
  const kindsNow = Object.entries(f.matchers);
  const matcherLine = kindsNow.length || changedKinds.size
    ? `<h3>Values a case accepts by kind <span class="muted">the number of places in the graded cases</span></h3><p class="small">${[...kindsNow.map(([k, v]) => `<code>${esc(k)}</code> × ${v}${changedKinds.has(k) ? ` <span class="was">(was ${changedKinds.get(k)})</span>` : ''}`), ...[...changedKinds.entries()].filter(([k]) => !own(f.matchers, k)).map(([k, was]) => `<code>${esc(k)}</code> × 0 <span class="was">(was ${was})</span>`)].join(' · ')}</p>`
    : '';
  let unnoticed = '';
  if (page.unnoticed) {
    const u = page.unnoticed;
    unnoticed = `<h3>What no case would notice <span class="muted">oracle.cjs unnoticed${u.current ? '' : ', on earlier cases'}</span></h3><p class="small">${n(u.tried)} alteration(s) of the prototype's answers tried: ${n(u.noticed)} noticed, <b>${n(u.unnoticed)} not</b>, ${n(u.left)} left alone as declared free.${u.current ? '' : ' <span class="bad">The cases or the configuration changed since: run it again.</span>'}</p>${u.lines.length ? `<ul class="plain small">${u.lines.map(x => `<li><code>${esc(x.group)}</code> <code>${esc(x.path)}</code>: ${md(x.says)}</li>`).join('')}</ul><p class="note">Each line is something a second build could do differently and pass. Its reason is in specs/phase-integrity-check.md.</p>` : ''}`;
  }
  const freedomBody = [
    flist('In the spec\'s words', 'boundary', 'SPEC §9'),
    flist('Response paths that are not compared', 'variablePaths', 'oracle.config.json#variablePaths'),
    flist('Rendered text that is not compared', 'uiVariableText', 'oracle.config.json#uiVariableText'),
    matcherLine,
    flist('Patterns a case accepts', 'regex', '$regex'),
    flist('Cases that state only a part of the response', 'subset', 'bodyMatch: subset'),
    flist('Outcomes no case checks', 'exempt', 'manifest.coverageExempt'),
    unnoticed,
  ].join('');
  const may = `<section class="card"><h2>What may differ between two builds and still pass</h2>${freedomBody || '<p class="muted">Nothing is declared free.</p>'}</section>`;

  // ----- how it is checked -----
  const addedCase = set('cases', 'added', 'id');
  const changedCase = set('cases', 'changed', 'id');
  const suiteBlocks = page.suites.map(s => details(`${esc(s.file)} — ${plural(s.cases.length, 'case')}`, `<ul class="plain small">${s.cases.map(c => `<li><code>${esc(c.id)}</code> ${md(c.title)}${addedCase.has(c.id) ? ` ${NEW}` : ''}${changedCase.has(c.id) ? ` ${CHANGED}` : ''}</li>`).join('')}</ul>`)).join('');
  const uiRows = page.uiSpecs.rows.map(s => `<li><code>${esc(s.file)}</code>${s.mark === 'added' ? ` ${NEW}` : s.mark === 'changed' ? ` ${CHANGED}` : ''}</li>`).concat(page.uiSpecs.removed.map(s => `<li class="muted"><code>${esc(s)}</code> ${REMOVED}</li>`));
  const checked = `<section class="card"><h2>How it is checked</h2><dl class="kv"><dt>Cases</dt><dd>${plural(domainCount, 'case')} written from the spec, each predicted a second time from the spec alone · ${plural(page.record.generated.length, 'case')} derived from the contracts and the profile · ${plural(page.record.probes.length, 'probe')} (requests two builds are compared on)</dd>`
    + `${page.coverage ? `<dt>Coverage</dt><dd>${esc(page.coverage.replace(/^coverage:\s*/, ''))}</dd>` : ''}<dt>Check</dt><dd>sdd.cjs check passes${page.checkWarnings ? `, ${plural(page.checkWarnings, 'warning')}` : ''}</dd>${uiRows.length ? `<dt>UI tests</dt><dd><ul class="plain small">${uiRows.join('')}</ul></dd>` : ''}</dl>`
    + `${suiteBlocks ? `<h3>The cases written from the spec</h3>${suiteBlocks}` : ''}</section>`;

  // ----- what the freeze would lock without anything reading it -----
  const loose = page.unread || [];
  const one = loose.length === 1;
  const unread = loose.length ? `<section class="card"><h2>Locked without being read</h2><p class="note" style="margin:0 0 8px"><span class="bad">${plural(loose.length, 'file')} in the folders this freeze locks ${one ? 'is' : 'are'} read by no tool.</span> Whoever builds from the frozen set reads ${one ? 'it' : 'them'} as part of the spec, and no check and no case covers what ${one ? 'it says' : 'they say'}. <code>node specs/.sdd/scripts/sdd.cjs check</code> says where each belongs; one that belongs nowhere is taken out of these folders before the freeze.</p><ul class="cols mono">${loose.map(x => `<li>${esc(x)}</li>`).join('')}</ul></section>` : '';

  // ----- the exit gates of Stage 04, when that is the stage -----
  const gates = page.gates ? `<section class="card"><h2>Before the freeze</h2><p class="note" style="margin:0 0 8px">What Stage 04 asks for besides the lock this freeze writes.</p><ul class="gates">${page.gates.map(g => `<li class="${g.ok ? 'ok' : 'bad'}"><span class="mark">${g.ok ? '✓' : '✗'}</span><div>${PG.fold(g.label)}</div></li>`).join('')}</ul></section>` : '';

  // ----- files -----
  const fl = page.files;
  const fileLines = [...(fl.pipeline ? [`~ ${fl.pipeline}`] : []), ...fl.modified.map(x => `~ ${x}`), ...fl.added.map(x => `+ ${x}`), ...fl.removed.map(x => `− ${x}`)];
  const files = page.base ? `<section class="card"><h2>Files</h2>${fileLines.length ? details(`${plural(fileLines.length, 'line')}: what differs from ${esc(lockName)}, file by file`, `<ul class="cols mono">${fileLines.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`) : '<p class="muted">No file of the frozen set differs.</p>'}</section>` : '';

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Freeze preview — ${esc(page.title)}</title>
<style>
${PG.CSS}${EXTRA_CSS}
</style></head><body><div class="wrap">
<header><h1>${esc(page.title)}: what this freeze locks</h1><div class="meta">Freeze preview · ${esc(kind)} · pipeline ${esc(page.pipeline)} · written ${when(page.writtenAt)} · of the frozen set <code>${esc(String(page.frozen).slice(0, 12))}</code> · written again by <code>node specs/.sdd/scripts/sdd.cjs preview</code></div></header>
${FROZEN_MARK}
<div class="grid">
<section class="card"><h2>Before you approve</h2>${lead}<p class="small" style="margin:8px 0 0">${esc(totals)}</p>${loose.length ? `<p class="small" style="margin:6px 0 0"><span class="bad">${plural(loose.length, 'file')} would be locked without being read</span>: named further down, under that heading.</p>` : ''}</section>
${since}
${does}
${rules}${later}
${screens}
${may}
${checked}
${unread}
${gates}
${files}
</div></div></body></html>
`;
}

/** The same in a few lines. */
function lines(page) {
  const d = page.diff;
  const out = [];
  const outCount = Object.keys(page.record.outcomes).length;
  const domainCount = Object.keys(page.record.cases).length;
  const totals = `${plural(outCount, 'outcome')} across ${plural(page.operations.length, 'operation')} · ${plural(page.invariants.length, 'rule')} · ${plural(domainCount, 'case')} written from the spec, ${page.record.generated.length} derived, ${plural(page.record.probes.length, 'probe')}${page.screens.rows.length ? ` · ${plural(page.screens.rows.length, 'screen')}` : ''} · ${plural(page.deferredRows.length, 'deferred gap')}`;
  // Said whatever kind of freeze it is: the files it would lock that nothing reads.
  const loose = page.unread || [];
  const unread = loose.length ? [`  ⚠ ${plural(loose.length, 'file')} in the folders this freeze locks ${loose.length === 1 ? 'is' : 'are'} read by no tool: ${loose.slice(0, 6).join(', ')}${loose.length > 6 ? ', …' : ''} — whoever builds from the frozen set reads ${loose.length === 1 ? 'it' : 'them'} as part of the spec, and no check and no case covers what ${loose.length === 1 ? 'it says' : 'they say'} (\`sdd.cjs check\` says where each belongs)`] : [];
  if (!page.base) { out.push(`Freeze preview: first freeze, lock v${page.next} — ${page.title}`, `  ${totals}`, ...unread); return out; }
  if (page.unchanged) { out.push(`Freeze preview: nothing differs from lock v${page.base.version} — ${page.title}`, `  ${totals}`, ...unread); return out; }
  out.push(`Freeze preview: lock v${page.base.version} → v${page.next} — ${page.title}`, `  ${totals}`);
  out.push(`  since lock v${page.base.version} (${String(page.base.frozenAt || '').slice(0, 10) || 'no date'}${page.base.reason ? `, "${page.base.reason}"` : ''}):`);
  const c = counts(d);
  const row = (label, t, extra) => out.push(`    ${label.padEnd(11)}${t ? `+${t[0]} new, ${t[1]} changed, ${t[2]} removed` : 'not kept in that lock'}${extra ? `  ${extra}` : ''}`);
  const ids = (list, key) => (list.length ? list.slice(0, 6).map(x => x[key]).join(', ') + (list.length > 6 ? ', …' : '') : '');
  const named = (...lists) => { const s = lists.map(([m, l, k]) => (l.length ? `${m} ${ids(l, k)}` : '')).filter(Boolean).join('; '); return s ? `(${s})` : ''; };
  row('outcomes', c.outcomes, d.outcomes ? named(['+', d.outcomes.added, 'key'], ['~', d.outcomes.changed, 'key'], ['−', d.outcomes.removed, 'key']) : '');
  row('rules', c.invariants, d.invariants ? named(['+', d.invariants.added, 'id'], ['~', d.invariants.changed, 'id'], ['−', d.invariants.removed, 'id']) : '');
  row('cases', c.cases, d.cases ? named(['+', d.cases.added, 'id'], ['~', d.cases.changed, 'id'], ['−', d.cases.removed, 'id']) : '');
  if (d.generated) out.push(`    ${'derived'.padEnd(11)}+${d.generated.added} new, ${d.generated.removed} no longer derived; probes +${d.probes.added}, −${d.probes.removed}`);
  row('may differ', c.freedoms);
  row('deferred', c.deferred, d.deferred ? named(['+', d.deferred.added, 'id'], ['~', d.deferred.changed, 'id'], ['−', d.deferred.removed, 'id']) : '');
  const screens = [...page.screens.rows.filter(s => s.mark).map(s => `${s.mark === 'added' ? '+' : '~'} ${s.name}`), ...page.screens.removed.map(s => `− ${s}`)];
  if (screens.length) out.push(`    ${'screens'.padEnd(11)}${screens.slice(0, 8).join(', ')}${screens.length > 8 ? ', …' : ''}`);
  const fl = page.files;
  const files = [...(fl.pipeline ? [`~ ${fl.pipeline}`] : []), ...fl.modified.map(x => `~ ${x}`), ...fl.added.map(x => `+ ${x}`), ...fl.removed.map(x => `− ${x}`)];
  out.push(`    ${'files'.padEnd(11)}${files.length ? files.slice(0, 6).join(', ') + (files.length > 6 ? `, … (${files.length} in all)` : '') : 'none differs'}`);
  if (!d.recorded) out.push(`  lock v${page.base.version} was frozen by a pipeline that kept no record to compare with${d.outcomes ? ' beyond the declared outcomes' : ''}: this freeze keeps one`);
  const lone = unnamed(page);
  out.push(...unread);
  if (lone.length) out.push(`  ⚠ ${plural(lone.length, 'changed or removed case')} named by no decision (specs/DECISION_LOG.md) and no change request (specs/changes/SCR-*.md)${d.recorded ? ` since lock v${page.base.version}` : ''}: ${lone.slice(0, 6).join(', ')}${lone.length > 6 ? ', …' : ''} — an existing case changes only by one of this iteration (Stage 04 Part A 10, Stage 00 §3)`);
  return out;
}

/** The changed and removed cases that nothing names: no decision and no change request, or none that was not already there at the last lock. */
function unnamed(page) {
  const d = page.diff;
  if (!d || !d.cases) return [];
  return [...d.cases.changed, ...d.cases.removed].map(x => x.id).filter(id => !((page.decisions && page.decisions[id]) || []).some(x => x.fresh !== false));
}

/** The kept copy of a page says that its lock was frozen from it: the one line a freeze adds to what was shown. */
const FROZEN_MARK = '<!--frozen-->';
const stamp = (html, lock) => html.replace(FROZEN_MARK, () => `<div class="callout"><b>Lock v${PG.esc(lock.lockVersion)} was frozen from this page.</b><span>Frozen ${PG.when(lock.frozenAt)}, approved by ${PG.esc(lock.approvedBy)}${lock.reason ? `: ${PG.esc(lock.reason)}` : ''}. The page is kept as it was shown before the freeze.</span></div>`);

module.exports = { stable, digest, invariantsOf, operations, freedoms, record, legacy, shown, compare, counts, unnamed, render, lines, stamp };
