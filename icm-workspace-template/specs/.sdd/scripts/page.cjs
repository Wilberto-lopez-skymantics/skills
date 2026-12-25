'use strict';
/**
 * page.cjs — the look and the small helpers of the HTML pages the tools write: the dashboard
 * (`sdd.cjs dashboard`) and the freeze preview (`sdd.cjs preview`). Each page is one self-contained
 * file: no script, no request to anywhere. Zero dependencies (Node.js >= 18). Used by sdd.cjs and preview.cjs.
 */

const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Tool output and spec rows carry a little markdown (`code`, **bold**); render those two, nothing else.
const md = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
const when = s => (s ? esc(String(s).replace('T', ' ').slice(0, 16)) : '—');
const n = x => (typeof x === 'number' ? x.toLocaleString('en-US') : esc(x));
const details = (summary, body, openIt) => `<details${openIt ? ' open' : ''}><summary>${summary}</summary><div class="dbody">${body}</div></details>`;
const pill = (kind, text) => `<span class="pill ${kind}">${{ ok: '✓', warn: '!', bad: '✗', neutral: '·' }[kind]} ${esc(text)}</span>`;
// A long message folds: its first clause stays on the line; a comma list of paths becomes columns.
const fold = label => {
  const cut = label.indexOf(': ');
  if (label.length <= 140 || cut <= 0 || cut > 120) return md(label);
  const rest = label.slice(cut + 2);
  const items = rest.split(/,\s+/);
  const body = items.length > 4 ? `<ul class="cols mono">${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : `<p class="small">${md(rest)}</p>`;
  return md(label.slice(0, cut)) + details(items.length > 4 ? `${items.length} items` : 'detail', body);
};
const table = (cols, rows, opts = {}) => {
  const foldAbove = opts.foldAbove === undefined ? 8 : opts.foldAbove;
  if (!rows.length) return '<p class="muted">none</p>';
  const widths = opts.widths || cols.map(() => `${Math.floor(100 / cols.length)}%`);
  const html = `<table><colgroup>${widths.map(w => `<col style="width:${w}">`).join('')}</colgroup><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  return rows.length > foldAbove ? details(`${rows.length} rows`, html) : html;
};
const tile = (label, value, sub, kind) => `<div class="tile t-${kind || 'neutral'}"><div class="tlabel">${esc(label)}</div><div class="tvalue">${value}</div>${sub ? `<div class="tsub">${sub}</div>` : ''}</div>`;

const CSS = `:root{color-scheme:light;--bg:#f3f3f0;--card:#fcfcfb;--text:#0b0b0b;--text2:#52514e;--muted:#7b7a75;--line:#e2e1dc;--line2:#edece8;--accent:#2a78d6;--accent-soft:#d8e5f7;--good:#0ca30c;--good-text:#006300;--good-soft:#dff3df;--warn:#fab219;--warn-text:#7a4f00;--warn-soft:#fdf0cc;--bad:#d03b3b;--bad-text:#a52b2b;--bad-soft:#f8dcdc;--neutral:#b9b8b2}
@media (prefers-color-scheme: dark){:root:where(:not([data-theme="light"])){color-scheme:dark;--bg:#121211;--card:#1a1a19;--text:#f0efec;--text2:#c3c2b7;--muted:#8f8e87;--line:#2e2e2b;--line2:#262624;--accent:#3987e5;--accent-soft:#1f3b5e;--good:#0ca30c;--good-text:#7ddc7d;--good-soft:#17331a;--warn:#fab219;--warn-text:#f2c35a;--warn-soft:#3d2f0f;--bad:#e66767;--bad-text:#f08c8c;--bad-soft:#3f1c1c;--neutral:#5c5b56}}
:root[data-theme="dark"]{color-scheme:dark;--bg:#121211;--card:#1a1a19;--text:#f0efec;--text2:#c3c2b7;--muted:#8f8e87;--line:#2e2e2b;--line2:#262624;--accent:#3987e5;--accent-soft:#1f3b5e;--good:#0ca30c;--good-text:#7ddc7d;--good-soft:#17331a;--warn:#fab219;--warn-text:#f2c35a;--warn-soft:#3d2f0f;--bad:#e66767;--bad-text:#f08c8c;--bad-soft:#3f1c1c;--neutral:#5c5b56}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-wrap:anywhere}
.wrap{max-width:1200px;margin:0 auto;padding:24px 16px 48px}header{margin-bottom:16px}h1{font-size:1.45rem;margin:0 0 2px}.meta{color:var(--muted);font-size:.88rem}
h2{font-size:.78rem;margin:0 0 12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);font-weight:700}h3{font-size:.95rem;margin:18px 0 8px;font-weight:600}h3 .muted{font-weight:400}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.86em;background:var(--line2);padding:0 4px;border-radius:4px}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.82rem}.num{font-variant-numeric:tabular-nums;font-weight:600}.small{font-size:.86rem}.muted{color:var(--muted)}span.bad{color:var(--bad-text)}
.grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:16px;align-items:start}.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:18px 20px;grid-column:span 12}.c6{grid-column:span 6}@media (max-width:860px){.c6{grid-column:span 12}}
.strip{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 10px}.stage{flex:1 1 110px;border:1px solid var(--line);border-radius:8px;padding:8px 10px;text-align:center;background:var(--bg)}.stage .num{font-family:ui-monospace,Menlo,monospace;font-size:.78rem;color:var(--muted);font-weight:500}.stage .lbl{font-weight:600;font-size:.95rem}.stage .st{font-size:.7rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}.stage .tm{font-size:.74rem;color:var(--text2);font-variant-numeric:tabular-nums;margin-top:1px}
.stage.done{border-color:var(--good);background:var(--good-soft)}.stage.done .st{color:var(--good-text)}.stage.next{border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent);background:var(--card)}.stage.next .st{color:var(--accent)}.stage.todo{opacity:.65}.arrow{color:var(--muted);flex:0 0 auto}@media (max-width:600px){.arrow{display:none}}
.callout{display:grid;gap:6px;border-left:4px solid var(--accent);background:var(--accent-soft);padding:10px 14px;border-radius:0 8px 8px 0;margin:10px 0}.callout code{background:rgba(127,127,127,.15)}
ol.path{margin:8px 0 0;padding-left:20px;font-size:.9rem}ol.path li{margin:2px 0}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}.tile{border:1px solid var(--line);border-radius:8px;padding:12px 14px;border-top:3px solid var(--neutral)}.tile.t-ok{border-top-color:var(--good)}.tile.t-warn{border-top-color:var(--warn)}.tile.t-bad{border-top-color:var(--bad)}.tlabel{font-size:.8rem;color:var(--muted)}.tvalue{font-size:1.6rem;font-weight:600;line-height:1.2;font-variant-numeric:tabular-nums;margin:2px 0 6px}.tsub{font-size:.82rem;color:var(--text2)}
.pill{display:inline-block;border-radius:999px;padding:0 9px;font-size:.78rem;font-weight:600;line-height:1.6;white-space:nowrap}.pill.ok{background:var(--good-soft);color:var(--good-text)}.pill.bad{background:var(--bad-soft);color:var(--bad-text)}.pill.warn{background:var(--warn-soft);color:var(--warn-text)}.pill.neutral{background:var(--line2);color:var(--muted)}
ul.gates{list-style:none;padding:0;margin:0}ul.gates li{display:flex;gap:8px;padding:6px 0;border-bottom:1px solid var(--line2);font-size:.92rem}ul.gates li:last-child{border:0}ul.gates li>div{flex:1}ul.gates li.ok .mark{color:var(--good-text)}ul.gates li.bad .mark{color:var(--bad-text)}.mark{flex:0 0 1.1em;font-weight:700}ul.gates.small li{font-size:.84rem;padding:3px 0}
.sg{flex:1}.sg .row{display:flex;justify-content:space-between;gap:8px}
.budget{margin:8px 0 12px}.row{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:.92rem}.track{height:6px;background:var(--accent-soft);border-radius:3px;overflow:hidden;margin-top:5px}.fill{height:100%;background:var(--accent);border-radius:3px}.fill.warn{background:var(--warn)}.fill.bad{background:var(--bad)}.fill.ok{background:var(--good)}.sg .track{background:var(--line2)}
.stack{display:flex;gap:2px;height:14px;border-radius:4px;overflow:hidden;margin:4px 0 8px}.seg.warn{background:var(--warn)}.seg.accent{background:var(--accent)}.seg.neutral{background:var(--neutral)}.seg.ok{background:var(--good)}.legend{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:.88rem;color:var(--text2)}.sw{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}.sw.warn{background:var(--warn)}.sw.accent{background:var(--accent)}.sw.neutral{background:var(--neutral)}.sw.ok{background:var(--good)}
table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:.88rem}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line2);vertical-align:top}th{color:var(--muted);font-weight:600;font-size:.75rem;overflow-wrap:normal}td .num{font-weight:500}
dl.kv{display:grid;grid-template-columns:7.5rem minmax(0,1fr);gap:8px 14px;margin:0;font-size:.92rem}dl.kv dt{color:var(--muted)}dl.kv dd{margin:0}
details{margin-top:4px}summary{cursor:pointer;color:var(--accent);font-size:.86rem;font-weight:500;user-select:none}.dbody{margin-top:6px}ul.cols{list-style:none;margin:0;padding:0;columns:3 220px;column-gap:18px;font-size:.78rem;line-height:1.5}ul.cols li{break-inside:avoid}
.note{font-size:.82rem;color:var(--muted);margin:10px 0 0}`;

module.exports = { esc, md, when, n, details, pill, fold, table, tile, CSS };
