(f => window.fetch = async (...a) => { const r = await f(...a); if (r.status === 403 && (await r.clone().json().catch(() => ({}))).locked) return new Promise(() => {}); return r; })(window.fetch.bind(window));
const $ = s => document.querySelector(s);
const fmt = n => Number(n).toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const fmtU = n => Number(n).toLocaleString('en-IN', {minimumFractionDigits: 3, maximumFractionDigits: 4});
const fmtN = n => Number(n).toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 4});
const fmtDate = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); return m ? `${m[3]}-${m[2]}-${m[1]}` : s; };  // stored as 2026-11-26, shown as 26-11-2026
const sgn = n => (n >= 0 ? '+' : '−') + fmt(Math.abs(n));
const cls = v => v >= 0 ? 'gain' : 'loss';
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const NOISE = new Set(['fund', 'plan', 'growth', 'direct', 'regular', 'option', 'scheme', 'fof', 'the', 'of', 'and', 'india']);
const BRANDS = [[/^aditya birla sun life\s*/i, 'ABSL'], [/^icici prudential\s*/i, 'ICICI'], [/^motilal oswal\s*/i, 'MOSL'],
  [/^mirae asset\s*/i, 'Mirae'], [/^nippon india\s*/i, 'Nippon'], [/^lic mf\s*/i, 'LIC'], [/^franklin india\s*/i, 'Franklin']];
// Short chart label, e.g. "HDFC Balanced Advantage Fund - Direct Plan - Growth" -> "HDFC BA (D)"
function abbr(name) {
  let s = name.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (s === s.toUpperCase()) s = s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  const plan = /direct/i.test(s) ? 'D' : /regular/i.test(s) ? 'R' : '';
  let brand = null;
  for (const [re, b] of BRANDS) if (re.test(s)) { brand = b; s = s.replace(re, ''); break; }
  const words = s.split(/[\s\-&]+/).filter(Boolean);
  if (!brand) brand = words.shift();
  const rest = words.filter(w => !NOISE.has(w.toLowerCase()));
  const nice = w => /^[A-Z]+$/.test(w) && w.length > 4 ? w[0] + w.slice(1).toLowerCase() : w;
  const parts = []; let ini = '';
  for (const w of rest) {
    if (/^[A-Z]{2,4}$/.test(w)) { if (ini) { parts.push(ini); ini = ''; } parts.push(w); } else ini += w[0].toUpperCase();
  }
  if (ini) parts.push(ini);
  const short = rest.length === 1 ? nice(rest[0]) : parts.join(' ');
  return [brand, short, plan && `(${plan})`].filter(Boolean).join(' ');
}

let data = {funds: [], summary: {rows: []}}, view = {q: '', chip: 'all', key: null, dir: 1, page: 0};
let token = null, anaCharts = [], lastId = null;

// the person picked at the top of page 2; "" means all accounts
let holder = '';
try { holder = localStorage.getItem('holder') || ''; } catch {}
function setHolder(name) {
  holder = name || '';
  try { localStorage.setItem('holder', holder); } catch {}
}
async function api(url, opts = {}) {
  if (holder) opts = {...opts, headers: {...opts.headers, 'X-Holder': encodeURIComponent(holder)}};
  const r = await fetch(url, opts);
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || 'Something went wrong.');
  return d;
}
const NOT_COUNTED = '<small class="nc">not counted</small>';
// a fund added by hand on several dates counts once in totals: only its latest date (several lots on that date all count)
function counted(rows) {
  const last = new Map();
  for (const r of data.funds) if (!r.doc && !(last.get(fundKey(r)) >= r.date)) last.set(fundKey(r), r.date);
  return rows.filter(r => r.doc || r.date === last.get(fundKey(r)));
}
function toast(text, ok = true) {
  const t = $('#toast');
  t.textContent = text; t.className = 'toast show' + (ok ? '' : ' err');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.className = 'toast', ok ? 3800 : 60000);  // errors stay until tapped (or 60 s)
  t.onclick = () => { t.className = 'toast'; };
}
function countUp(id, to, f) {
  const el = $('#' + id), from = Number(el.dataset.v || 0), t0 = performance.now();
  el.dataset.v = to;
  const step = t => { const k = Math.min(1, (t - t0) / 650), e = 1 - Math.pow(1 - k, 3); el.textContent = f(from + (to - from) * e); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

function render(d) {
  data = d;
  renderTable(); renderAnalysis(); renderSummary();
}

function visible() {
  let f = data.funds.filter(x =>
    (view.chip === 'all' || (view.chip === 'profit' ? x.profit_loss >= 0 : x.profit_loss < 0)) &&
    (!view.q || (x.scheme + ' ' + x.folio).toLowerCase().includes(view.q)));
  if (view.key) f = [...f].sort((a, b) => (typeof a[view.key] === 'string' ? a[view.key].localeCompare(b[view.key]) : a[view.key] - b[view.key]) * view.dir);
  return f;
}
const PAGE = 20;
// shorter scheme name for the screen; the stored name is not changed
const shortName = n => String(n)
  .replace(/\((?:\s*formerly|\s*erstwhile)[^()]*(?:\([^()]*\))?[^()]*\)/gi, '')
  .replace(/Aditya Birla Sun Life/i, 'ABSL')
  .replace(/\b(Plan|Option)\b/gi, '')
  .replace(/\bFund\b/i, '')
  .replace(/\s+-\s+/g, ' ')
  .replace(/\s{2,}/g, ' ').trim();
function fundGroups() {  // one group per fund, oldest date first; search, filter and sort use the latest entry
  const all = new Map();
  for (const r of data.funds) all.set(fundKey(r), [...(all.get(fundKey(r)) || []), r]);
  const keep = new Set(visible().map(r => r.id));
  let g = [...all.values()].map(rows => rows.sort((a, b) => period(a).localeCompare(period(b)))).filter(rows => rows.some(r => keep.has(r.id)));
  const last = rows => rows[rows.length - 1], k = view.key;
  if (k) g.sort((a, b) => (typeof last(a)[k] === 'string' ? last(a)[k].localeCompare(last(b)[k]) : last(a)[k] - last(b)[k]) * view.dir);
  else g.sort((a, b) => a[0].scheme.localeCompare(b[0].scheme));
  return g;
}
const visible_idx = d => { data = d; return Math.max(0, fundGroups().findIndex(g => g.some(x => x.id === lastId))); };
/* ---- change since the previous statement, shown under each fund in Holdings ---- */
const dlt = (n, d = 2) => Math.abs(n) < 0.5 * 10 ** -d ? (0).toFixed(d) : (n > 0 ? '+' : '−') + Math.abs(n).toLocaleString('en-IN', {minimumFractionDigits: d, maximumFractionDigits: d});
const dcls = n => Math.abs(n) < 0.005 ? '' : cls(n);
const fundKey = r => String(r.folio).trim() + '|' + r.scheme.trim().toLowerCase();
const period = r => r.stmt || r.date;  // uploaded rows: the statement; rows added by hand: their date
function fundHistory() {  // fund -> statement -> totals of its lots in that statement
  const h = new Map();
  for (const r of data.funds) {
    const m = h.get(fundKey(r)) || new Map(), o = m.get(period(r)) || {cost: 0, mv: 0, units: 0, nav: 0};
    o.cost += r.cost; o.mv += r.market_value; o.units += Number(r.units) || 0; o.nav = r.nav;
    h.set(fundKey(r), m.set(period(r), o));
  }
  return h;
}
var wdEdits = {};  // saved edits to the Withdrawn rows
// same number style as the columns above
function wdShow(f, v) { return v === '' || v == null ? '' : f === 'units' ? fmtU(Number(v)) : fmt(Number(v)); }
function wdYes(w) { return Number(w.units) > 0 || Number(w.amount) > 0 ? '<b class="gain">Yes</b>' : '<b class="loss">No</b>'; }
function diffRow(rows, h) {  // newest statement or date minus the one before it
  const m = h.get(fundKey(rows[0]));
  // order by entry date, so upload order or a missing "as on" date cannot swap old and new
  const when = new Map();
  for (const r of data.funds) { const k = period(r); if (!when.has(k) || r.date > when.get(k)) when.set(k, r.date); }
  const byDate = list => [...list].sort((x, y) => when.get(x).localeCompare(when.get(y)) || x.localeCompare(y));
  const stmts = byDate(new Set(data.funds.filter(r => r.stmt).map(period)));
  const all = rows[0].stmt && stmts.length > 1 ? stmts : byDate(m.keys());
  const keys = all.slice(-2);
  if (keys.length < 2) return '';
  const [a, b] = keys.map(k => m.get(k));
  if (!a && !b) return '';
  const zero = {cost: 0, mv: 0, units: 0, nav: 0}, p = a || zero, q = b || zero;
  const noUnits = b && !q.units;
  const v = [q.cost - p.cost, q.mv - p.mv, (q.mv - q.cost) - (p.mv - p.cost), a && b && p.nav && q.nav ? q.nav - p.nav : 0, noUnits ? 0 : q.units - p.units];
  // Unchanged = nothing bought or sold. Market value can still move because the NAV moves.
  const badge = !a ? 'New' : !b ? 'Removed' : Math.abs(v[0]) < 0.5 && Math.abs(v[4]) < 0.0005 ? 'Unchanged' : 'Changed';
  const cell = (n, d = 2) => `<td class="n ${dcls(n)}">${dlt(n, d)}</td>`;
  // fewer units than in the previous statement means money left this fund (redeemed or switched out)
  const gone = noUnits ? 0 : p.units - q.units, out = gone >= 0.0005;
  const newer = rows.filter(r => period(r) === keys[1]).map(r => r.date).sort().pop() || when.get(keys[1]);
  const id = fundKey(rows[0]) + '|' + newer;
  const w = wdEdits[id] || {date: newer, units: out ? gone.toFixed(3) : '0', amount: out ? (gone * (q.nav || p.nav)).toFixed(2) : '0'};
  const box = (f, type, label) => `<input class="wdin" data-f="${f}" type="${type === 'date' ? 'date' : 'text'}" ${type === 'date' ? '' : 'inputmode="decimal"'} value="${esc(type === 'date' ? w[f] : wdShow(f, w[f]))}" aria-label="${label}">`;
  return `<tr class="chg"><td></td><td><span class="badge">${badge}</span></td><td><b>Difference</b></td><td></td>${cell(v[0])}${cell(v[1])}${cell(v[2])}${cell(v[3], 4)}${cell(v[4], 3)}<td></td></tr><tr class="chg wd wdt" data-id="${esc(id)}"><td></td><td></td><td><b>Withdrawn:</b> <span class="wdyn">${wdYes(w)}</span></td><td>${box('date', 'date', 'Withdrawal date')}</td><td><b>Amt.</b></td><td>${box('amount', 'number', 'Amount withdrawn')}</td><td></td><td></td><td></td><td><button type="button" class="wdx" data-wdclear aria-label="Delete withdrawal">Delete</button></td></tr>`;
}

// a fund with statement entries shows the ones added by hand between Difference and Withdrawn
function split(rows) {
  const stmt = rows.filter(r => r.doc), hand = rows.filter(r => !r.doc);
  return stmt.length ? [stmt, hand] : [hand, []];
}

function renderTable() {
  const all = fundGroups(), pages = Math.max(1, Math.ceil(all.length / PAGE));
  view.page = Math.max(0, Math.min(view.page, pages - 1));
  const start = view.page * PAGE, f = all.slice(start, start + PAGE);
  $('#recLabel').textContent = `Page ${view.page + 1} of ${pages}`;
  $('#pgInfo').textContent = all.length ? `Records ${start + 1}–${start + f.length} of ${all.length}` : '';
  $('#recPrev').disabled = $('#pgFirst').disabled = view.page <= 0;
  $('#recNext').disabled = $('#pgLast').disabled = view.page >= pages - 1;
  document.querySelectorAll('#tbl th[data-key]').forEach(th => {
    th.classList.remove('asc', 'desc');
    if (th.dataset.key === view.key) th.classList.add(view.dir > 0 ? 'asc' : 'desc');
  });
  const hist = fundHistory();
  $('#rows').innerHTML = f.length ? f.map((rows, i) => {
    const [main, hand] = split(rows), diff = diffRow([...main, ...hand], hist), cut = diff.indexOf('<tr class="chg wd');
    const line = (x, j) => `<tr class="${x.id === lastId ? 'new' : ''}${j ? '' : ' first'}${x.doc ? '' : ' man'}">
      <td class="n sn">${j ? '' : start + i + 1}</td><td class="${rows.some(r => !r.doc) ? 'manid' : ''}" title="${esc(x.scheme)}">${j ? '' : esc(shortName(x.scheme))}</td><td>${esc(fmtDate(x.date))}</td><td class="${rows.some(r => !r.doc) ? 'manid' : ''}">${j ? '' : esc(x.folio)}</td>
      <td class="n">${fmt(x.cost)}</td><td class="n">${fmt(x.market_value)}</td>
      <td class="n plv ${cls(x.profit_loss)}">${sgn(x.profit_loss)}${x.cost ? `<small> (${sgn(x.profit_loss / x.cost * 100)}%)</small>` : ''}</td>
      <td class="n">${x.nav ? fmtN(x.nav) : '–'}</td><td class="n">${fmtU(x.units)}</td>
      <td><button class="del" data-id="${x.id}" aria-label="Delete ${esc(x.scheme)}">Delete</button></td></tr>`;
    return main.map(line).join('') + diff.slice(0, Math.max(cut, 0))
      + hand.map((x, j) => line(x, main.length + j)).join('') + diff.slice(Math.max(cut, 0));
  }).join('') : `<tr><td colspan="10" class="empty">${data.funds.length ? 'No funds match your search.' : 'No funds yet. Use “Upload PDF” or “Add fund” to start.'}</td></tr>`;
  renderCards(f, hist, start);
  $('#foot').innerHTML = all.length ? `<tr><td colspan="10">Showing ${all.length} of ${new Set(data.funds.map(fundKey)).size} funds</td></tr>` : '';
}
/* phone: one card per fund, dates side by side, so nothing slides sideways */
function cardTable(rows, change) {
  const row = (label, cell, i) => `<tr><th>${label}</th>${rows.map(x => x.doc ? cell(x) : cell(x).replace('<td', '<td data-man')).join('')}${change ? change[i] : ''}</tr>`;
  const pct = x => (x.profit_loss >= 0 ? '+' : '−') + Math.abs(x.cost ? x.profit_loss / x.cost * 100 : 0).toFixed(2) + '%';
  return `<table class="ft"><tr><th></th>${rows.map(x => `<th class="${x.doc ? '' : 'mandate'}">${esc(fmtDate(x.date))}</th>`).join('')}${change ? '<th>Change</th>' : ''}</tr>
    ${row('Cost', x => `<td>${fmt(x.cost)}</td>`, 0)}
    ${row('Value', x => `<td>${fmt(x.market_value)}</td>`, 1)}
    ${row('Profit / Loss', x => `<td class="${cls(x.profit_loss)}">${sgn(x.profit_loss)}<small>${pct(x)}</small></td>`, 2)}
    ${row('NAV', x => `<td>${x.nav ? fmtN(x.nav) : '–'}</td>`, 3)}
    ${row('Units', x => `<td>${fmtU(x.units)}</td>`, 4)}
    <tr><th></th>${rows.map(x => `<td><button class="del" data-id="${x.id}" data-what="${esc(fmtDate(x.date) + ' entry of ' + x.scheme)}">Delete</button></td>`).join('')}${change ? '<td></td>' : ''}</tr></table>`;
}
function renderCards(f, hist, start) {
  $('#cards').innerHTML = f.length ? f.map((rows, i) => {
    const t = document.createElement('tbody'), [main, hand] = split(rows);
    t.innerHTML = diffRow([...main, ...hand], hist);
    const cells = t.rows.length ? [...t.rows[0].cells] : [], badge = cells.length ? cells[1].innerHTML : '';
    const change = cells.length && rows.length > 1 ? cells.slice(4, 9).map(c => c.outerHTML) : null;
    const x = cells.length ? t.rows[1].cells : null;
    const wd = x ? `<div class="wdt" data-id="${esc(t.rows[1].dataset.id)}"><b>Withdrawn</b><b>Date</b><b>Amount (₹)</b>${x[2].querySelector('.wdyn').outerHTML}${x[3].innerHTML}${x[5].innerHTML}${x[9].innerHTML}</div>` : '';
    const older = main.slice(0, -2);
    return `<section class="fcard${rows.some(r => !r.doc) ? ' man' : ''}"><h3>${start + i + 1}. ${esc(rows[0].scheme)}</h3>
      <p><span>Folio ${esc(rows[0].folio)}</span>${badge}</p>${cardTable(main.slice(-2), change)}${hand.length ? `<p><span>Added manually</span></p>${hand.map(x => cardTable([x])).join('')}` : ''}${wd}
      ${older.length ? `<details><summary>Older entries (${older.length})</summary>${older.map(x => cardTable([x])).join('')}</details>` : ''}</section>`;
  }).join('') : `<p class="empty">${data.funds.length ? 'No funds match your search.' : 'No funds yet. Use “Upload PDF” or “Add fund” to start.'}</p>`;
}
// an older page file (or a server not restarted after an update) has no card list: add it, don't stop the whole script
if (!$('#cards')) $('#recNav').before(Object.assign(document.createElement('div'), {id: 'cards'}));
$('#cards').addEventListener('click', async e => {
  const b = e.target.closest('button.del');
  if (b && confirm('Delete the ' + b.dataset.what + '?')) { lastId = null; render(await api('/api/funds/' + b.dataset.id, {method: 'DELETE'})); toast('Fund deleted.'); }
});
const AMT_CLASS = {'Total invested': 'amt-yellow', 'Current market value': 'amt-purple'};
// upload date of a stored PDF, shown as dd-mm-yyyy
const addedOn = doc => fmtDate(String(doc.uploaded || '').slice(0, 10));
// one analysis for each stored PDF
function anaGroups() {
  const by = data.summary.by_doc || {}, keys = [...new Set(data.funds.map(r => r.doc || ''))];
  const known = allDocs.filter(d => d.kind !== 'bank').map(d => d.id);
  const order = [...known.filter(k => keys.includes(k)), ...keys.filter(k => !known.includes(k))];
  const groups = [];
  for (const k of order) {
    const doc = allDocs.find(d => d.id === k), rows = data.funds.filter(r => (r.doc || '') === k);
    groups.push({name: doc ? doc.name : k ? 'Statement ' + fmtDate(rows[0].date) : 'Added manually',
      note: doc && addedOn(doc) ? 'added ' + addedOn(doc) : '', rows, summary: by[k] || data.summary});
  }
  return groups;
}
function renderAnalysis() {
  const groups = anaGroups();
  $('#anaWrap').innerHTML = groups.map((g, i) => {
    const rows = g.summary.rows || [];
    return `<h3 class="sumh">${esc(g.name)}${g.note ? ` <small>${esc(g.note)}</small>` : ''}</h3>
    <div class="grid2">
      <div class="card"><h2>Portfolio summary</h2>
        <div class="scroll"><table class="atable"><thead><tr><th>Metric</th><th>Fund</th><th class="n">Amount</th></tr></thead><tbody>${rows.length ? rows.map(r => `<tr><td>${esc(r.label)}</td><td${r.fund ? '' : ' class="nofund"'}>${esc(r.fund) || '–'}</td><td class="n ${r.tone} ${AMT_CLASS[r.label] || ''}">${esc(r.amount)}</td></tr>`).join('')
          : '<tr><td colspan="3" class="empty">Add funds to see the analysis.</td></tr>'}</tbody></table></div>
      </div>
      <div class="card"><h2>Profit vs loss</h2><div class="cv"><canvas id="pie${i}"></canvas></div></div>
    </div>
    <div class="card"><h2>Profit / loss by scheme</h2><div class="cv tall"><canvas id="bar${i}"></canvas></div></div>`;
  }).join('') || '<p class="empty">Add funds to see the analysis.</p>';
  drawCharts();
}
function drawCharts() {
  if ($('#tab-analysis').hidden) return;
  Chart.defaults.color = '#9db0d6'; Chart.defaults.font.family = "'IBM Plex Sans', sans-serif";
  anaCharts.forEach(c => c.destroy()); anaCharts = [];
  anaGroups().forEach((g, i) => {
    const s = g.summary, f = counted(g.rows);
    if (!$('#pie' + i)) return;
    anaCharts.push(new Chart($('#pie' + i), {type: 'doughnut',
      data: {labels: ['Total profit', 'Total loss'], datasets: [{data: [s.gain || 0, s.loss || 0], backgroundColor: ['#3dffa2', '#ff5c85'], borderColor: '#0a1220', borderWidth: 3, hoverOffset: 8}]},
      options: {maintainAspectRatio: false, cutout: '62%', plugins: {legend: {position: 'bottom'}, tooltip: {callbacks: {label: c => ` ${c.label}: ₹${fmt(c.parsed)}`}}}}}));
    anaCharts.push(new Chart($('#bar' + i), {type: 'bar',
      data: {labels: f.map(x => abbr(x.scheme)), datasets: [{data: f.map(x => x.profit_loss), borderRadius: 3, backgroundColor: f.map(x => x.profit_loss >= 0 ? '#3dffa2' : '#ff5c85')}]},
      options: {maintainAspectRatio: false, plugins: {legend: {display: false}, tooltip: {callbacks: {title: i => f[i[0].dataIndex].scheme, label: c => ` ${sgn(c.parsed.y)}`}}},
        scales: {x: {ticks: {autoSkip: false, minRotation: 90, maxRotation: 90, font: {size: 10}}, grid: {display: false}}, y: {grid: {color: 'rgba(130,170,230,.14)'}}}}}));
  });
}

/* ---- interactions ---- */
document.querySelectorAll('.tab-btn').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.tab-btn').forEach(x => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab').forEach(t => t.hidden = t.id !== 'tab-' + b.dataset.tab);
  drawCharts();
  if ((b.dataset.tab === 'summary' || b.dataset.tab === 'analysis') && token && !allDocs.length) loadDocs();
  window.scrollTo({top: 0, behavior: 'smooth'});
}));
$('#search').addEventListener('input', e => { view.q = e.target.value.trim().toLowerCase(); view.page = 0; renderTable(); });
$('#chips').addEventListener('click', e => {
  if (!e.target.dataset.chip) return;
  view.chip = e.target.dataset.chip; view.page = 0;
  document.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === e.target));
  renderTable();
});
$('#tbl thead').addEventListener('click', e => {
  const k = e.target.dataset.key;
  if (!k) return;
  if (view.key !== k) { view.key = k; view.dir = 1; } else if (view.dir === 1) view.dir = -1; else view.key = null;
  view.page = 0; renderTable();
});
document.addEventListener('keydown', e => {
  if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $('#search').focus(); }
  if (e.key === 'Escape' && document.activeElement === $('#search')) { $('#search').value = ''; view.q = ''; view.page = 0; renderTable(); $('#search').blur(); }
});
/* ---- print: builds a clean black-on-white page of ALL matching funds ---- */
const PRINT_CSS = `
    @page{size:A4 landscape;margin:12mm}
    body{font:12px/1.4 Arial,Helvetica,sans-serif;color:#000;background:#fff;margin:0}
    h1{font-size:18px;margin:0 0 2px}p{margin:0 0 10px;color:#444}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #bbb;padding:5px 6px;text-align:left;vertical-align:top}
    th{background:#eee;font-size:11px;text-transform:uppercase}thead{display:table-header-group}tfoot{display:table-row-group}tr{page-break-inside:avoid}
    .n,.d{white-space:nowrap}.n{text-align:right}.gain{color:#0a7d3e}.loss{color:#c0183f}tfoot td{font-weight:bold;background:#f5f5f5}
  `;
function printHtml() {
  const f = visible(), once = new Set(counted(f)), sum = k => [...once].reduce((a, x) => a + x[k], 0), pl = sum('profit_loss');
  const rows = f.map((x, i) => `<tr><td class="n">${i + 1}</td><td class="d">${esc(fmtDate(x.date))}</td><td>${esc(shortName(x.scheme))}${once.has(x) ? '' : ' <small>(older, not in total)</small>'}</td>
    <td class="n">${fmt(x.cost)}</td><td class="n">${fmt(x.market_value)}</td><td class="n ${cls(x.profit_loss)}">${sgn(x.profit_loss)}</td>
    <td>${esc(x.folio)}</td><td class="n">${x.nav ? fmtN(x.nav) : '–'}</td><td class="n">${fmtU(x.units)}</td></tr>`).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>GNM Fund</title><style>${PRINT_CSS}</style></head><body><h1>GNM Fund</h1>
  <p>${esc(data.as_on ? 'As on ' + data.as_on + ' · ' : '')}Printed ${esc(new Date().toLocaleDateString('en-GB').replace(/\//g, '-'))} · ${f.length} fund${f.length === 1 ? '' : 's'}</p>
  <table><thead><tr><th class="n">S.No</th><th>Date</th><th>Scheme name</th><th class="n">Cost</th><th class="n">Market value</th><th class="n">Profit / Loss</th><th>Folio No.</th><th class="n">NAV</th><th class="n">Units</th></tr></thead>
  <tbody>${rows}</tbody>
  <tfoot><tr><td colspan="3">Total</td><td class="n">${fmt(sum('cost'))}</td><td class="n">${fmt(sum('market_value'))}</td><td class="n ${cls(pl)}">${sgn(pl)}</td><td colspan="3"></td></tr></tfoot></table></body></html>`;
}
function sendPrint(html) {
  if (window.Android && window.Android.printHtml) { window.Android.printHtml(html); return; }  // inside the Android app
  const fr = document.createElement('iframe');
  fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  fr.onload = () => { fr.contentWindow.focus(); fr.contentWindow.print(); setTimeout(() => fr.remove(), 60000); };
  document.body.appendChild(fr);
  fr.srcdoc = html;
}
$('#printBtn').addEventListener('click', () => {
  if (!visible().length) return toast('No funds to print.', false);
  sendPrint(printHtml());
});
$('#addToggle').addEventListener('click', () => $('#addPanel').classList.toggle('open'));

// show market value and profit / loss while typing
$('#addForm').addEventListener('input', e => {
  const f = e.currentTarget, v = n => f.elements[n].value, has = v('nav') !== '' && v('units') !== '', mv = v('units') * v('nav');
  const box = $('#addMv');
  if (has) box.value = mv.toFixed(2);
  else if (box.readOnly) box.value = '';  // clear a worked-out figure once NAV or Units is removed
  box.readOnly = has;
  const cost = Number(v('cost')), pl = box.value - cost;
  $('#addPl').value = box.value !== '' && v('cost') !== '' ? sgn(pl) + (cost > 0 ? `  (${sgn(pl / cost * 100)}%)` : '') : '';
});
$('#addForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const before = new Set(data.funds.map(f => f.id));
    const d = await api('/api/funds', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(Object.fromEntries(new FormData(e.target)))});
    lastId = (d.funds.find(f => !before.has(f.id)) || {}).id;
    view.q = ''; view.chip = 'all'; $('#search').value = '';
    document.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c.dataset.chip === 'all'));
    view.page = Math.max(0, Math.floor(visible_idx(d) / PAGE)); render(d); e.target.reset(); toast('Fund added and sorted into place.');
  } catch (err) { toast(err.message, false); }
});
// after turning a page, start reading from the top of the new one
const showTop = nav => { const c = $(nav).closest('.card'); if (c.getBoundingClientRect().top < 0) c.scrollIntoView(); };
const goPage = p => { view.page = p; renderTable(); $('.scroll').scrollTop = 0; showTop('#recNav'); };
$('#recPrev').addEventListener('click', () => goPage(view.page - 1));
$('#recNext').addEventListener('click', () => goPage(view.page + 1));
$('#pgFirst').addEventListener('click', () => goPage(0));
$('#pgLast').addEventListener('click', () => goPage(1e9));
$('#rows').addEventListener('click', async e => {
  const id = e.target.dataset && e.target.dataset.id;
  if (id && confirm('Delete this fund?')) { lastId = null; render(await api('/api/funds/' + id, {method: 'DELETE'})); toast('Fund deleted.'); }
});

/* ---- secure PDF vault ---- */
const setLocked = locked => {
  $('#vault').hidden = locked;
  $('#lockState').className = 'lockpill' + (locked ? '' : ' open');
  $('#lockState em').textContent = locked ? 'Vault locked' : 'Vault unlocked';
};
const FORGOT = Symbol('forgot');
function ask(label, placeholder, type = 'password', forgot = false) {
  return new Promise(resolve => {
    const d = $('#dlg'), f = $('#dlgForm'), i = $('#dlgInput');
    $('#dlgLabel').textContent = label; i.placeholder = placeholder; i.value = ''; i.type = type;
    const done = v => { f.onsubmit = null; d.oncancel = null; d.close(); resolve(v); };
    f.onsubmit = e => { e.preventDefault(); done(i.value); };
    $('#dlgCancel').onclick = () => done(null);
    d.oncancel = () => done(null);
    const fg = $('#dlgForgot'); fg.hidden = !forgot; fg.onclick = () => done(FORGOT);
    d.showModal(); i.focus();
  });
}
$('#plusBtn').addEventListener('click', () => $('#pdfInput').click());
// shared by both pages: unlock with the PIN, send the PDF (asking for its password if needed) and return the reply
async function ensureUnlocked(label) {  // asks for the PIN once per session; returns false if cancelled
  if (token) return true;
  const pin = await ask(label || 'Enter your PIN to unlock the vault', 'PIN', 'password', true);
  if (pin === FORGOT) { await resetPin(true); return ensureUnlocked(label); }
  if (pin === null) return false;
  token = (await api('/api/unlock', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({pin})})).token;
  setLocked(false); loadDocs();
  return true;
}
async function secureUpload(file, url) {
  if (!(await ensureUnlocked('Enter your PIN to upload securely'))) return null;
  toast('Reading PDF...');
  let pw = null;
  for (;;) {
    const fd = new FormData();
    fd.append('pdf', file);
    if (pw) fd.append('password', pw);
    try { return await api(url, {method: 'POST', headers: {'X-Token': token}, body: fd}); }
    catch (err) {
      if (!/password/i.test(err.message)) throw err;
      pw = await ask('This PDF is password-protected. Enter its password', 'PDF password');
      if (pw === null) throw new Error('Upload cancelled.');
    }
  }
}
$('#pdfInput').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const d = await secureUpload(file, '/api/upload');
    if (!d) return;
    lastId = null; render(d); loadDocs();
    toast(`Stored encrypted and added ${d.imported} fund(s) to the table.` + (d.remembered ? ' Password saved, so next time it opens by itself.' : ''));
  } catch (err) { toast(err.message, false); }
});
$('#tImport').addEventListener('click', () => $('#bankInput').click());
$('#bankInput').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const d = await secureUpload(file, '/api/txns/upload');
    if (!d) return;
    tNew = null; tview.q = ''; tview.chip = 'all'; tview.page = 0; $('#tSearch').value = '';
    document.querySelectorAll('#tChips .chip').forEach(c => c.classList.toggle('active', c.dataset.chip === 'all'));
    tRender(d); loadDocs(); document.dispatchEvent(new Event('holderpicked'));
    toast(`Stored encrypted and added ${d.imported} entr${d.imported === 1 ? 'y' : 'ies'}` + (d.holder ? ` under ${d.holder}` : '') + (d.skipped ? `, skipped ${d.skipped} already in the ledger.` : '.') + (d.remembered ? ' Password saved, so next time it opens by itself.' : ''));
  } catch (err) { toast(err.message, false); }
});
$('#forgetPw').addEventListener('click', async () => {
  if (!confirm('Forget all saved PDF passwords? You will be asked for the password again next time.')) return;
  try { await api('/api/passwords', {method: 'DELETE', headers: {'X-Token': token}}); toast('Saved PDF passwords removed.'); }
  catch (err) { toast(err.message, false); }
});
$('#lockBtn').addEventListener('click', async () => {
  await fetch('/api/lock', {method: 'POST', headers: {'X-Token': token}});
  token = null; setLocked(true); toast('Vault locked.');
});
let allDocs = [];
// page 1 lists the fund statements, page 2 lists the bank / Google Pay statements (those are stored with kind "bank")
function renderDocs() {
  const bank = curPage === 2, docs = allDocs.filter(d => (d.kind === 'bank') === bank);
  $('#docs').innerHTML = docs.length ? docs.map(d =>
    `<li><span>${esc(d.name)} <small>${esc(d.uploaded)}, ${d.rows} rows</small></span>
     <span><button class="btn ghost" data-dl="${d.id}" data-name="${esc(d.name)}">Download</button>
     <button class="del" data-rm="${d.id}">Delete</button></span></li>`).join('') : '<li>No PDFs stored yet.</li>';
}
async function loadDocs() {
  try {
    allDocs = (await api('/api/docs', {headers: {'X-Token': token}})).docs;
    renderDocs();
    renderSummary(); renderAnalysis();
  } catch (err) { toast(err.message, false); }
}
$('#docs').addEventListener('click', async e => {
  const t = e.target.dataset;
  try {
    if (t.dl) {
      const r = await fetch(`/api/docs/${t.dl}/download`, {headers: {'X-Token': token}});
      if (!r.ok) throw new Error((await r.json()).error);
      const blob = await r.blob();
      if (window.Android) {  // inside the Android app
        const b64 = await new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result.split(',')[1]); fr.readAsDataURL(blob); });
        window.Android.saveFile(t.name, b64);
      } else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = t.name; a.click(); }
    } else if (t.rm && confirm('Delete this PDF and the rows imported from it?')) {
      lastId = null; render(await api('/api/docs/' + t.rm, {method: 'DELETE', headers: {'X-Token': token}})); loadDocs(); api('/api/txns').then(tRender);
    }
  } catch (err) { toast(err.message, false); }
});


/* ---- Summary: the four cards for each stored PDF separately (plus all of them combined at the top) ---- */
function renderSummary() {
  const groups = new Map();
  for (const r of data.funds) { const k = r.doc || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const known = allDocs.filter(d => d.kind !== 'bank').map(d => d.id);
  if (!groups.has('')) groups.set('', []);  // the manual row always shows, last, just above Withdrawals
  const order = [...known.filter(k => groups.has(k)), ...[...groups.keys()].filter(k => k && !known.includes(k)), ''];
  $('#sumPdfs').innerHTML = order.map(k => {
    const rows = counted(groups.get(k)), cost = rows.reduce((t, r) => t + r.cost, 0), mv = rows.reduce((t, r) => t + r.market_value, 0), pl = mv - cost;
    const doc = allDocs.find(d => d.id === k);
    const name = doc ? doc.name : k ? 'Statement ' + fmtDate(rows[0].date) : 'Added manually';
    const tone = k ? '' : ' manual';
    return `<h3 class="sumh${tone}">${esc(name)}</h3><section class="kpis${tone}">
      <div class="kpi"><span>Total cost</span><b>₹${fmt(cost)}</b></div>
      <div class="kpi"><span>Market value</span><b>₹${fmt(mv)}</b></div>
      <div class="kpi ${cls(pl)}"><span>Overall profit / loss</span><b>${pl >= 0 ? '+' : '−'}₹${fmt(Math.abs(pl))}</b><em class="pill ${cls(pl)}">${cost ? (pl >= 0 ? '+' : '−') + Math.abs(pl / cost * 100).toFixed(2) + '%' : '0.00%'}</em></div>
      <div class="kpi"><span>Funds tracked</span><b>${rows.length}</b></div></section>`;
  }).join('');
  renderWithdrawals();
}

// every withdrawal you typed in: added here, or in a Withdrawn box under Holdings
function renderWithdrawals() {
  if (!$('#wdRows')) return;
  const list = Object.entries(wdEdits).filter(([, w]) => Number(w.amount) > 0).sort((a, b) => b[1].date.localeCompare(a[1].date));
  $('#wdSchemes').innerHTML = [...new Set(data.funds.map(r => shortName(r.scheme)))].sort().map(n => `<option value="${esc(n)}">`).join('');
  // one more row under the PDF rows, laid out the same way
  document.querySelectorAll('.wdsum').forEach(el => el.remove());
  const total = list.reduce((t, [, w]) => t + Number(w.amount), 0), last = list[0]?.[1];
  const card = (label, value) => `<div class="kpi"><span>${label}</span><b>${value}</b></div>`;
  $('#sumPdfs').insertAdjacentHTML('beforeend', `<h3 class="sumh wdsum">Withdrawals</h3><section class="kpis wdsum">${card('Total withdrawn', rupee(total))}${card('Last withdrawal', last ? rupee(Number(last.amount)) : '–')}${card('Last withdrawn on', last?.date ? esc(fmtDate(last.date)) : '–')}${card('Withdrawals added', list.length)}</section>`);
  $('#wdRows').innerHTML = list.map(([key, w]) => {
    const own = key.startsWith('manual|'), fund = data.funds.find(r => key.startsWith(fundKey(r) + '|'));
    return `<tr><td>${w.date ? esc(fmtDate(w.date)) : '–'}</td><td>${esc(own ? w.scheme || '–' : fund ? shortName(fund.scheme) : '–')}</td><td class="n">${rupee(Number(w.amount))}</td>
      <td><button type="button" class="del" data-wd="${esc(key)}">Delete</button></td></tr>`;
  }).join('') || '<tr><td colspan="4" class="empty">No withdrawals added yet.</td></tr>';
}
async function saveWithdrawal(key, date, amount, scheme = '') {
  wdEdits = await api('/api/withdrawn', {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({key, date, units: '', amount, scheme})});
  renderWithdrawals();
}
$('#wdForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  try {
    await saveWithdrawal('manual|' + Date.now(), f.elements.date.value, f.elements.amount.value, f.elements.scheme.value.trim());
    f.reset(); toast('Withdrawal added.');
  } catch (err) { toast(err.message, false); }
});
$('#wdRows')?.addEventListener('click', async e => {
  const key = e.target.dataset.wd;
  if (!key || !confirm('Delete this withdrawal?')) return;
  try { await saveWithdrawal(key, '', ''); renderTable(); toast('Withdrawal deleted.'); } catch (err) { toast(err.message, false); }
});

api('/api/funds').then(render);


/* ================= page 2: expenditure ledger ================= */
let tdata = {txns: [], summary: {credit: 0, debit: 0, balance: 0}, as_on: ''}, tview = {q: '', chip: 'all', page: 0}, tNew = null;
const dash = n => Number(n) ? fmt(n) : '–';
function tVisible() {
  return tdata.txns.filter(x =>
    (tview.chip === 'all' || (tview.chip === 'credit' ? x.credit > 0 : x.debit > 0)) &&
    (!tview.q || (x.name + ' ' + shortEntry(x.name)).toLowerCase().includes(tview.q)));
}
function tRender(d) {
  if (d) { tdata = d; if (d.holder !== undefined) setHolder(d.holder); }
  drawHolders(tdata.holders);
  const s = tdata.summary;
  $('#tAsOn').textContent = tdata.as_on ? 'As on ' + fmtDate(tdata.as_on) : '';
  countUp('t-credit', s.credit, v => '₹' + fmt(v));
  countUp('t-debit', s.debit, v => '₹' + fmt(v));
  countUp('t-house', tdata.txns.reduce((t, x) => t + (x.kind === 'house' && !x.dup ? Number(x.debit) : 0), 0), v => '₹' + fmt(v));
  countUp('t-bal', s.balance, v => (v < 0 ? '−' : '') + '₹' + fmt(Math.abs(v)));
  countUp('t-n', tdata.txns.length, v => Math.round(v));
  $('#tkb').className = 'kpi ' + (s.balance < 0 ? 'loss' : 'gain');
  tRenderTable(); tRenderExpenses(); tRenderAnalysis(); tDrawCharts();
}
// one button per account holder found in the uploaded statements
function drawHolders(names = []) {
  $('#holderBar').hidden = !names.length;
  $('#holderBar').innerHTML = [['', 'All accounts'], ...names.map(n => [n, n])].map(([v, label]) =>
    `<button type="button" class="chip${v === holder ? ' active' : ''}" data-holder="${esc(v)}" aria-pressed="${v === holder}">${esc(label)}</button>`).join('');
  document.dispatchEvent(new CustomEvent('holder', {detail: holder}));
}
$('#holderBar').addEventListener('click', async e => {
  const name = e.target.dataset.holder;
  if (name === undefined || name === holder) return;
  setHolder(name); tview.page = 0; tNew = null;
  drawHolders([...document.querySelectorAll('#holderBar [data-holder]')].map(b => b.dataset.holder).filter(Boolean));
  // each section reloads what it is allowed to read: the Expenditure ledger, or the Investment list
  if (window.GATE?.section === 'investment') return document.dispatchEvent(new Event('holderpicked'));
  try { tRender(await api('/api/txns')); document.dispatchEvent(new Event('holderpicked')); }
  catch (err) { toast(err.message, false); }
});
/* Annually & Monthly Expenses: expended entries grouped by year and month, newest first */
function tRenderExpenses() {
  const spent = tdata.txns.filter(x => x.debit > 0 && !x.dup && x.kind !== 'investment').sort((a, b) => b.date.localeCompare(a.date));
  const group = len => spent.reduce((m, x) => { const k = x.date.slice(0, len); if (!m.has(k)) m.set(k, []); m.get(k).push(x); return m; }, new Map());
  const total = list => fmt(list.reduce((a, x) => a + x.debit, 0));
  const count = list => `${list.length} entr${list.length === 1 ? 'y' : 'ies'}`;
  const monthName = k => new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, 1).toLocaleDateString('en-GB', {month: 'long', year: 'numeric'});
  $('#tYears').innerHTML = [...group(4)].map(([y, l]) => `<tr><td>${esc(y)}</td><td>${count(l)}</td><td class="n loss">${total(l)}</td></tr>`).join('')
    || '<tr><td colspan="3" class="empty">No expenses yet.</td></tr>';
  const open = new Set([...document.querySelectorAll('#tMonths details[open]')].map(d => d.dataset.month));
  const first = !document.querySelector('#tMonths details');
  $('#tMonths').innerHTML = [...group(7)].map(([m, l], i) => `<details class="month" data-month="${esc(m)}"${open.has(m) || (first && !i) ? ' open' : ''}>
    <summary><span>${esc(monthName(m))}</span><small>${count(l)}</small><b class="loss">${total(l)}</b></summary>
    <table class="atable"><tbody>${l.map(x => `<tr><td>${esc(fmtDate(x.date))}</td><td title="${esc(x.name)}">${esc(shortEntry(x.name))}</td><td class="n">${fmt(x.debit)}</td></tr>`).join('')}</tbody></table></details>`).join('')
    || '<p class="empty">No expenses yet.</p>';
}
// SBI narrations ("WDL TFR UPI/DR/6244.../EKART/UTIB/...") read as: Withdrawn / UPI / EKART / UTIB / Online
// the statement gives the bank's 4-letter code; show its usual short name
const BANK_NAMES = {BKID: 'BOI', SBIN: 'SBI', IBKL: 'IDBI', UTIB: 'AXIS', HDFC: 'HDFC', ICIC: 'ICICI', PUNB: 'PNB', BARB: 'BOB', CNRB: 'CANARA', UBIN: 'UBI', IOBA: 'IOB', IDIB: 'INDIAN', CBIN: 'CBI', UCBA: 'UCO', MAHB: 'BOM', PSIB: 'PSB', KKBK: 'KOTAK', YESB: 'YES', INDB: 'INDUSIND', IDFB: 'IDFC', FDRL: 'FEDERAL', KARB: 'KBL', KVBL: 'KVB', SIBL: 'SIB', CIUB: 'CUB', TMBL: 'TMB', RATN: 'RBL', BDBL: 'BANDHAN', AUBL: 'AU', PYTM: 'PAYTM', AIRP: 'AIRTEL', IPOS: 'IPPB', HSBC: 'HSBC', SCBL: 'SC', CITI: 'CITI', DBSS: 'DBS', APGV: 'APGVB'};
const bankName = code => { const c = code.replace(/ /g, '').toUpperCase(); return BANK_NAMES[c] || c; };
function sbiEntry(text) {
  const t = text.replace(/\s+/g, ' ').replace(/\bM\/S\b\.?/i, 'M S').trim();
  if (!/^(WDL|DEP|DEBIT|ATM WDL|CSH DEP|CEMTEX|INTEREST CREDIT)\b/i.test(t)) return '';
  const way = /^(DEP|CSH DEP|CEMTEX|INTEREST)/i.test(t) ? 'Received' : 'Withdrawn';
  const out = (...p) => [way, ...p.map(v => (v || '').trim()).filter(Boolean)].join(' / ');
  const cut = v => v.replace(/\s*\d{10,}.*$/, '').trim();
  let m;
  if ((m = t.match(/(?:UPI|I)\/(?:DR|CR)\/\d+\/([^\/]+)\/ ?([A-Za-z](?: ?[A-Za-z]){1,3})(?![A-Za-z])/i))) return out('UPI', m[1], /^na$/i.test(m[2]) ? '' : bankName(m[2]), 'Online');
  if (/^ATM WDL/i.test(t)) return out('ATM', 'Cash');
  if (/^CSH DEP/i.test(t)) return out('Cash deposit');
  if (/^INTEREST/i.test(t)) return out('Interest');
  if ((m = t.match(/NEFT\*(.+)$/i))) return out('NEFT', cut(m[1].split('*').pop()), 'Online');
  if (/RTGS/i.test(t)) return out('RTGS', 'Online');
  if ((m = t.match(/AutoPay~([^~ ]+)/i))) return out('AutoPay', m[1], 'Online');
  if ((m = t.match(/SBICARD/i))) return out('SBI Card', 'Online');
  if (/Bill Payment-/i.test(t)) return out('Bill payment', 'Online');
  if ((m = t.match(/\bOF (M(?:r|rs|s)\.? .+?) AT \d/i))) return out('Transfer', m[1], 'Online');
  if ((m = t.match(/\bINB (.+)$/i))) return out('Net banking', cut(m[1]).replace(/ (Pv|& In)$/i, ''), 'Online');
  if ((m = t.match(/(?:ACH ?(?:Dr|Cr)|MANDATE DEBIT|CEMTEX DEP)\s+(.+)$/i))) return out(way === 'Received' ? 'Bank credit' : 'Auto-debit', m[1].replace(/^ACH ?(Cr|Dr)\s+/i, '').replace(/^\S*\d{6,}\s*/, '').replace(/^BD(ACH)?-\s*/i, '').replace(/ \d{6,}.*$/, ''), 'Online');
  if ((m = t.match(/\b(?:TRF|TFR)\b\s*(?:(?:TO|FROM)\b)?(.*)$/i))) return out('Transfer', cut(m[1].replace(/^[\s\/-]*\d{6,}[\s\/-]*/, ' ')), 'Online');
  return out('Online');
}
// ledger shows only who was paid and whether it was cash or online; the stored entry is unchanged
// bank statements cut long names short: show these in full
const FULL_NAMES = [[/\bGORLE SH(?:IV(?:RAM(?: KRISHNA)?)?)?\b/gi, 'Gorle Shivram Krishna']];
const fullNames = t => FULL_NAMES.reduce((s, [cut, full]) => s.replace(cut, full), t.replace(/(?<![A-Za-z])(TRF|TFR)(?![A-Za-z])/gi, 'Transfer'));
function shortEntry(text) {
  return fullNames(rawEntry(text));
}
function rawEntry(text) {
  const sbi = sbiEntry(text);
  if (sbi) return sbi;
  const mode = /\b(cash|atm)\b/i.test(text) ? 'Cash' : 'Online';
  const skip = /^(upi|neft|imps|rtgs|pos|ach|ecs|atm|dr|cr|p2[am]|cash|online|by|to|ref.*|\d+)$/i;
  const clean = text.trim().replace(/^(upi[\s\/-]+)?(paid to|received from|self transfer to)\s+/i, '');
  const parts = clean.split(/^(?:upi|neft|imps|rtgs|pos|ach|ecs)\b/i.test(clean) ? /\s*[\/-]\s*/ : /\s+-\s+/);
  const name = (parts.find(p => p && !skip.test(p)) || clean).replace(/\s*\([^)]*\)\s*$/, '').trim();
  return `${name || clean} · ${mode}`;
}
function tRenderTable() {
  const all = tVisible(), pages = Math.max(1, Math.ceil(all.length / PAGE));
  tview.page = Math.max(0, Math.min(tview.page, pages - 1));
  const start = tview.page * PAGE, f = all.slice(start, start + PAGE);
  $('#tLabel').textContent = `Page ${tview.page + 1} of ${pages}`;
  $('#tInfo').textContent = all.length ? `Records ${start + 1}–${start + f.length} of ${all.length}` : '';
  $('#tPrev').disabled = $('#tFirst').disabled = tview.page <= 0;
  $('#tNext').disabled = $('#tLast').disabled = tview.page >= pages - 1;
  $('#tRows').innerHTML = f.length ? f.map((x, i) => `<tr class="${x.id === tNew ? 'new' : ''}">
    <td class="n sn">${start + i + 1}</td><td>${esc(fmtDate(x.date))}</td><td title="${esc(x.name)}">${esc(shortEntry(x.name))}${x.dup ? NOT_COUNTED : ''}</td>
    <td class="n ${x.credit ? 'gain' : ''}">${dash(x.credit)}</td><td class="n ${x.debit ? 'loss' : ''}">${dash(x.debit)}</td>
    <td class="n plv ${cls(x.balance)}">${(x.balance < 0 ? '−' : '') + fmt(Math.abs(x.balance))}</td>
    <td><button class="del" data-tid="${x.id}" aria-label="Delete entry">Delete</button></td></tr>`).join('')
    : `<tr><td colspan="7" class="empty">${tdata.txns.length ? 'No entries match your search.' : 'No entries yet. Use “Add entry” to start.'}</td></tr>`;
  const counted = all.filter(x => !x.dup), repeats = all.length - counted.length;
  const sc = counted.reduce((a, x) => a + x.credit, 0), sd = counted.reduce((a, x) => a + x.debit, 0);
  $('#tFoot').innerHTML = all.length ? `<tr><td colspan="3">Showing ${all.length} of ${tdata.txns.length} entries${repeats ? ` · ${repeats} repeat${repeats === 1 ? '' : 's'} not counted` : ''}</td>
    <td class="n">${fmt(sc)}</td><td class="n">${fmt(sd)}</td><td class="n">${fmt(tdata.summary.balance)}</td><td></td></tr>` : '';
}
function tPrintHtml() {
  const f = tVisible(), sc = f.reduce((a, x) => a + (x.dup ? 0 : x.credit), 0), sd = f.reduce((a, x) => a + (x.dup ? 0 : x.debit), 0);
  const rows = f.map((x, i) => `<tr><td class="n">${i + 1}</td><td class="d">${esc(fmtDate(x.date))}</td><td>${esc(shortEntry(x.name))}${x.dup ? ' (repeat, not counted)' : ''}</td>
    <td class="n">${dash(x.credit)}</td><td class="n">${dash(x.debit)}</td><td class="n ${cls(x.balance)}">${(x.balance < 0 ? '−' : '') + fmt(Math.abs(x.balance))}</td></tr>`).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Expenditure Ledger</title><style>${PRINT_CSS}</style></head><body><h1>Expenditure Ledger${holder ? ' · ' + esc(holder) : ''}</h1>
  <p>${esc(tdata.as_on ? 'As on ' + fmtDate(tdata.as_on) + ' · ' : '')}Printed ${esc(new Date().toLocaleDateString('en-GB').replace(/\//g, '-'))} · ${f.length} entr${f.length === 1 ? 'y' : 'ies'}</p>
  <table><thead><tr><th class="n">Sl. No.</th><th>Date</th><th>Name and details of person or merchant</th><th class="n">Earned</th><th class="n">Expended</th><th class="n">Balance</th></tr></thead>
  <tbody>${rows}</tbody>
  <tfoot><tr><td colspan="3">Total</td><td class="n">${fmt(sc)}</td><td class="n">${fmt(sd)}</td><td class="n">${fmt(tdata.summary.balance)}</td></tr></tfoot></table></body></html>`;
}
const tGo = p => { tview.page = p; tRenderTable(); showTop('#tPrev'); };
$('#tPrev').addEventListener('click', () => tGo(tview.page - 1));
$('#tNext').addEventListener('click', () => tGo(tview.page + 1));
$('#tFirst').addEventListener('click', () => tGo(0));
$('#tLast').addEventListener('click', () => tGo(1e9));
$('#tSearch').addEventListener('input', e => { tview.q = e.target.value.trim().toLowerCase(); tview.page = 0; tRenderTable(); });
$('#tChips').addEventListener('click', e => {
  if (!e.target.dataset.chip) return;
  tview.chip = e.target.dataset.chip; tview.page = 0;
  document.querySelectorAll('#tChips .chip').forEach(c => c.classList.toggle('active', c === e.target));
  tRenderTable();
});
$('#tAddToggle').addEventListener('click', () => $('#tAddPanel').classList.toggle('open'));
$('#tPrint').addEventListener('click', () => { if (!tVisible().length) return toast('No entries to print.', false); sendPrint(tPrintHtml()); });
$('#tAddForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const d = await api('/api/txns', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(Object.fromEntries(new FormData(e.target)))});
    tNew = d.new_id; tview.q = ''; tview.chip = 'all'; $('#tSearch').value = '';
    document.querySelectorAll('#tChips .chip').forEach(c => c.classList.toggle('active', c.dataset.chip === 'all'));
    tdata = d; tview.page = Math.max(0, Math.floor(tVisible().findIndex(x => x.id === tNew) / PAGE));
    tRender(d); e.target.reset(); toast('Entry added.');
  } catch (err) { toast(err.message, false); }
});
$('#tRows').addEventListener('click', async e => {
  const id = e.target.dataset && e.target.dataset.tid;
  if (id && confirm('Delete this entry?')) { tNew = null; tRender(await api('/api/txns/' + id, {method: 'DELETE'})); toast('Entry deleted.'); }
});
/* bottom-right page navigation: pages 1 to 4 */
let curPage = 1;
function showPage(n) {
  curPage = n;
  for (let i = 1; i <= 4; i++) $('#page' + i).hidden = i !== n;
  $('#tabs1').hidden = n !== 1; $('#tabs2').hidden = n !== 2;
  document.querySelector('.topbar').classList.toggle('no-tabs', n > 2);
  $('#lockState').hidden = n > 2; $('#secLockState').hidden = n <= 2;
  if (n <= 2) $(n === 2 ? '#t-tab-ledger' : '#tab-holdings').appendChild($('#vault'));  // the Stored PDFs card shows on pages 1 and 2
  if (n <= 2) renderDocs();  // each of the two pages lists only its own PDFs
  $('#pgPrev').hidden = n === 1; $('#pgNext').hidden = n === 4;
  $('#pgPrev').innerHTML = `&lsaquo; Page ${n - 1}`; $('#pgNext').innerHTML = `Page ${n + 1} &rsaquo;`;
  if (n === 1) drawCharts(); else if (n === 2) tDrawCharts(); else if (n === 3) secLoad('web'); else secLoad('bank');
  window.scrollTo({top: 0, behavior: 'smooth'});
}
$('#pgPrev').addEventListener('click', () => showPage(curPage - 1));
$('#pgNext').addEventListener('click', () => showPage(curPage + 1));

/* ================= pages 3 and 4: saved passwords (stored encrypted in the vault, PIN needed) ================= */
const SEC = {
  web:  {page: '#page3', title: 'Website Passwords', nameLabel: 'Website name', userid: 'User ID', pin: 'PIN', namePh: 'Website name (e.g. gmail.com)',
         hint: 'Stored encrypted in the vault and protected by your PIN.'},
  misc: {page: '#page3', sub: true, title: 'Miscellaneous App Passwords', nameLabel: 'App name', userid: 'User ID', pin: 'PIN', namePh: 'App name (e.g. Netflix, Swiggy, Paytm)',
         hint: 'Stored encrypted in the vault and protected by your PIN.'},
  bank: {page: '#page4', title: 'Bank Passwords', nameLabel: 'Name of the Bank / Mobile / Gmail', noDigits: true, holder: 'Bank Holders', userid: 'User ID / GPay ID', txn: true, pin: 'ATM PIN / Mob. PIN',
         namePh: 'Name of Bank / Mob. / Gmail',
         hint: 'Stored encrypted in the vault. These are also tried automatically when you upload a password-protected bank PDF, so it opens without asking.'},
  mfapp: {page: '#page4', sub: true, title: 'Mutual Funds App Passwords', nameLabel: 'App name', userid: 'User ID', pin: 'PIN', namePh: 'App name (e.g. Groww, Zerodha Coin, Kuvera)',
         hint: 'Stored encrypted in the vault and protected by your PIN.'},
};
let secToken = null;
const secData = {web: [], misc: [], bank: [], mfapp: []}, secShown = new Set(), secFilled = new Set();
// bank entries are typed in separate boxes and saved as "Bank / Mobile / Gmail" and "Holder 1 / Holder 2"
const slashParts = v => String(v || '').split('/').map(x => x.trim()).filter(Boolean);
// one part per line, so a name or address is never broken in the middle
const partLines = p => p.length ? `<span class="parts">${p.map((x, n) => `<span class="part">${esc(x)}${n < p.length - 1 ? ' /' : ''}</span>`).join(' ')}</span>` : '';
const joinParts = (...v) => v.map(x => String(x || '').trim()).filter(Boolean).join(' / ');
const splitName = v => {  // back into the three boxes, for editing
  const p = slashParts(v), mail = p.filter(x => /@|gmail/i.test(x)), rest = p.filter(x => !/@|gmail/i.test(x));
  return {bank: rest[0] || '', mob: rest.slice(1).join(' / '), mail: mail.join(' / ')};
};
const BANK_BOXES = [['bank', 'Bank name', 60], ['mob', 'Mobile (e.g. Jio)', 40], ['mail', 'Gmail', 120]];
let secEdit = null;  // the row being edited: {k, id, name, password}
for (const [k, c] of Object.entries(SEC)) {
  if (!secFilled.has(c.page)) { $(c.page).innerHTML = ''; secFilled.add(c.page); }  // a page can hold several sections
  $(c.page).insertAdjacentHTML('beforeend', `
    ${c.sub ? `<div class="regbar" style="margin-top:26px"><h2 class="reg left">${c.title}</h2><p class="asof" id="${k}Count"></p></div>` : `<div class="regbar"><h2 class="reg left">${c.title}</h2><p class="asof" id="${k}Count"></p><h2 class="reg right">Vault</h2></div>`}
    <div class="card">
      <h2>Add details</h2>
      <form class="secform${c.holder ? ' hasholder' : ''}" id="${k}Form" autocomplete="off">
        ${c.holder ? BANK_BOXES.map(([f, ph, max]) => `<input type="text" id="${k}_${f}" placeholder="${ph}" maxlength="${max}" aria-label="${ph}">`).join('')
          + [1, 2].map(x => `<input type="text" id="${k}Holder${x}" placeholder="Bank Holder ${x}" maxlength="120" aria-label="Bank Holder ${x}">`).join('')
          : `<input type="text" id="${k}Name" placeholder="${c.namePh}" required maxlength="120" aria-label="${c.nameLabel}">`}
        ${c.userid ? `<input type="password" id="${k}UserId" placeholder="${c.userid}" maxlength="120" autocomplete="new-password" aria-label="${c.userid}">` : ''}
        <input type="password" id="${k}Pass" placeholder="Password" required maxlength="300" autocomplete="new-password" aria-label="Password">
        ${c.txn ? `<input type="password" id="${k}Txn" placeholder="Transaction password" maxlength="300" autocomplete="new-password" aria-label="Transaction password">` : ''}
        ${c.pin ? `<input type="password" id="${k}Pin" placeholder="${c.pin}" maxlength="60" autocomplete="new-password" aria-label="${c.pin}">` : ''}
        <button type="submit" class="btn primary">Save</button>
      </form>
    </div>
    <div class="card">
      <div class="delrow"><h2>Saved passwords</h2><button type="button" class="delall" data-delall="secrets" data-kind="${k}">Delete all</button></div>
      <div class="delsub"><label class="search"><input id="${k}Search" type="search" placeholder="Search" aria-label="Search"></label></div>
      <div class="scroll"><table><thead><tr><th class="n sn">S.No</th><th>${c.nameLabel}</th>${c.holder ? `<th>${c.holder}</th>` : ''}${c.userid ? `<th>${c.userid}</th>` : ''}<th>${c.txn ? 'Password / Transaction password' : 'Password'}</th>${c.pin ? `<th>${c.pin}</th>` : ''}<th></th></tr></thead><tbody id="${k}Rows"></tbody></table></div>
      <p class="hint">${c.hint}</p>
    </div>`);
  $(`#${k}Search`).addEventListener('input', () => secRender(k));
  $(`#${k}Form`).addEventListener('submit', async e => {
    e.preventDefault();
    const box = f => $(`#${k}_${f}`).value.trim();
    const name = c.holder ? joinParts(...BANK_BOXES.map(([f]) => box(f))) : $(`#${k}Name`).value.trim(), password = $(`#${k}Pass`).value, [holder, holder2] = c.holder ? [1, 2].map(x => $(`#${k}Holder${x}`).value.trim()) : ['', ''], userid = c.userid ? $(`#${k}UserId`).value.trim() : '', pin = c.pin ? $(`#${k}Pin`).value.trim() : '', txpass = c.txn ? $(`#${k}Txn`).value : '';
    if (!name) { toast('Enter a bank name, mobile or Gmail.', false); return; }
    if (c.noDigits && (badBankName(box('bank')) || badBankName(box('mob')) || badBankName(name))) { toast('Enter a bank name, a mobile operator (Jio, Airtel, BSNL) or Gmail - digits are only allowed for Gmail.', false); return; }
    try {
      if (!(await ensureSecUnlocked('Enter your PIN to save'))) return;
      secData[k] = (await api(`/api/secrets/${k}`, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Sec-Token': secToken}, body: JSON.stringify({name, holder, holder2, userid, pin, password, txpass})})).items;
      e.target.reset(); secRender(k); toast('Saved.');
    } catch (err) { secErr(err); }
  });
  $(`#${k}Rows`).addEventListener('click', async e => {
    const t = e.target.closest('[data-act]');
    if (!t) return;
    const id = t.dataset.id, item = secData[k].find(i => i.id === id);
    try {
      if (t.dataset.act === 'unlock') { secLoad(k); }
      else if (t.dataset.act === 'show') { secShown.has(id) ? secShown.delete(id) : secShown.add(id); secRender(k); }
      else if (t.dataset.act === 'edit' && item) { const prev = secEdit; secEdit = {k, id, name: item.name, ...splitName(item.name), h1: item.holder || '', h2: item.holder2 || '', userid: item.userid || '', pin: item.pin || '', password: item.password, txpass: item.txpass || ''}; if (prev && prev.k !== k) secRender(prev.k); secRender(k); }
      else if (t.dataset.act === 'cancel') { secEdit = null; secRender(k); }
      else if (t.dataset.act === 'save' && secEdit) { await secSave(k); }
      else if (t.dataset.act === 'copy' && item) { toast((await copyText(item.password)) ? 'Password copied.' : 'Could not copy.', true); }
      else if (t.dataset.act === 'del' && confirm('Delete this saved password?')) {
        secData[k] = (await api(`/api/secrets/${k}/${id}`, {method: 'DELETE', headers: {'X-Sec-Token': secToken}})).items;
        secShown.delete(id); secRender(k); toast('Deleted.');
      }
    } catch (err) { secErr(err); }
  });
  $(`#${k}Rows`).addEventListener('input', e => { if (secEdit && e.target.dataset.field) secEdit[e.target.dataset.field] = e.target.value; });
  $(`#${k}Rows`).addEventListener('keydown', e => {
    if (!secEdit || !e.target.dataset.field) return;
    if (e.key === 'Enter') { e.preventDefault(); secSave(k); }
    else if (e.key === 'Escape') { secEdit = null; secRender(k); }
  });
  secRender(k);
}
async function secSave(k) {
  const bank = k === 'bank';
  const name = bank ? joinParts(secEdit.bank, secEdit.mob, secEdit.mail) : secEdit.name.trim(), [holder, holder2] = bank ? [secEdit.h1.trim(), secEdit.h2.trim()] : ['', ''], userid = (secEdit.userid || '').trim(), pin = (secEdit.pin || '').trim(), password = secEdit.password, txpass = secEdit.txpass || '';
  if (!name || !password) { toast('Enter both the name and the password.', false); return; }
  if (SEC[k].noDigits && (badBankName(secEdit.bank) || badBankName(secEdit.mob) || badBankName(name))) { toast('Enter a bank name, a mobile operator (Jio, Airtel, BSNL) or Gmail - digits are only allowed for Gmail.', false); return; }
  try {
    secData[k] = (await api(`/api/secrets/${k}/${secEdit.id}`, {method: 'PUT', headers: {'Content-Type': 'application/json', 'X-Sec-Token': secToken}, body: JSON.stringify({name, holder, holder2, userid, pin, password, txpass})})).items;
    secEdit = null; secRender(k); toast('Changes saved.');
  } catch (err) { secErr(err); }
}
const setSecLocked = locked => {
  $('#secLockState').className = 'lockpill' + (locked ? '' : ' open');
  $('#secLockState em').textContent = locked ? 'Passwords locked' : 'Passwords unlocked';
};
async function resetPin(vault) {  // sets a new PIN after a security question; does not unlock anything
  const post = (url, body) => api(url, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  try {
    const q = await api('/api/sec/forgot');
    const answer = await ask(q.question, 'Your answer');
    if (answer === null) return;
    const {ticket} = await post('/api/sec/forgot', {id: q.id, answer});
    const fresh = await ask('Set a new PIN (at least 4 characters)', 'New PIN');
    if (fresh === null) return;
    const again = await ask('Type the new PIN again', 'New PIN');
    if (again === null) return;
    if (again !== fresh) throw new Error('The two PINs did not match. The old one is unchanged.');
    await post('/api/sec/pin', {ticket, vault, pin: fresh});
    toast('New PIN saved.');
  } catch (err) { toast(err.message); }
}
async function ensureSecUnlocked(label) {  // pages 3 and 4 have their own PIN, separate from the vault PIN
  if (secToken) return true;
  const pin = await ask(label || 'Enter the passwords PIN', 'PIN', 'password', true);
  if (pin === null) return false;
  if (pin === FORGOT) { await resetPin(false); return ensureSecUnlocked(label); }
  secToken = (await api('/api/sec/unlock', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({pin})})).token;
  setSecLocked(false);
  return true;
}
$('#secLockState').addEventListener('click', async () => {
  if (secToken) {
    await fetch('/api/sec/lock', {method: 'POST', headers: {'X-Sec-Token': secToken}});
    secToken = null; setSecLocked(true); secClear(); toast('Passwords locked.');
  } else secLoad(curPage === 4 ? 'bank' : 'web');
});
function secErr(err) {
  if (/unlock the password vault/i.test(err.message)) { secToken = null; setSecLocked(true); secClear(); }
  toast(err.message, false);
}
function secClear() { secEdit = null; for (const k of Object.keys(SEC)) secData[k] = []; secShown.clear(); for (const k of Object.keys(SEC)) secRender(k); }
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch (e) { /* fall back below (some WebViews block the clipboard API) */ }
  const a = document.createElement('textarea');
  a.value = t; a.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(a); a.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) { /* ignore */ }
  a.remove(); return ok;
}
// bank / mobile / gmail names: digits are only allowed in a Gmail / email entry (so a phone number can't be entered)
const badBankName = n => /\d/.test(n) && !/@|gmail/i.test(n);
function secRender(k) {
  const c = SEC[k], q = $(`#${k}Search`).value.trim().toLowerCase(), n = secData[k].length, cols = 4 + (c.holder ? 1 : 0) + (c.userid ? 1 : 0) + (c.pin ? 1 : 0);
  const items = secData[k].filter(i => (i.name + ' ' + (i.holder || '') + ' ' + (i.holder2 || '') + ' ' + (i.userid || '')).toLowerCase().includes(q));
  $(`#${k}Count`).textContent = secToken ? `${n} saved` : 'Locked';
  $(`#${k}Rows`).innerHTML = !secToken
    ? `<tr><td colspan="${cols}" class="empty">The vault is locked. <button type="button" class="btn ghost" data-act="unlock">Unlock with PIN</button></td></tr>`
    : items.length ? items.map((i, x) => secEdit && secEdit.id === i.id ? `<tr class="editing"><td class="n sn">${x + 1}</td>
        <td>${c.holder ? BANK_BOXES.map(([f, ph, max]) => `<input type="text" class="secedit" data-field="${f}" value="${esc(secEdit[f])}" maxlength="${max}" placeholder="${ph}" aria-label="${ph}">`).join('')
          : `<textarea rows="2" class="secedit" data-field="name" maxlength="120" aria-label="${c.nameLabel}">${esc(secEdit.name)}</textarea>`}</td>
        ${c.holder ? `<td>${[1, 2].map(x => `<input type="text" class="secedit" data-field="h${x}" value="${esc(secEdit['h' + x])}" maxlength="120" placeholder="Bank Holder ${x}" aria-label="Bank Holder ${x}">`).join('')}</td>` : ''}
        ${c.userid ? `<td><input type="${k !== 'bank' ? 'password' : 'text'}" class="secedit" data-field="userid" value="${esc(secEdit.userid)}" maxlength="120" placeholder="${c.userid}" autocomplete="off" aria-label="${c.userid}"></td>` : ''}
        <td><input type="${k !== 'bank' ? 'password' : 'text'}" class="secedit" data-field="password" value="${esc(secEdit.password)}" maxlength="300" autocomplete="off" placeholder="Password" aria-label="Password">${c.txn ? `<input type="text" class="secedit" data-field="txpass" value="${esc(secEdit.txpass)}" maxlength="300" autocomplete="off" placeholder="Transaction password" aria-label="Transaction password">` : ''}</td>
        ${c.pin ? `<td><input type="${k !== 'bank' ? 'password' : 'text'}" class="secedit" data-field="pin" value="${esc(secEdit.pin)}" maxlength="60" placeholder="${c.pin}" autocomplete="off" aria-label="${c.pin}"></td>` : ''}
        <td class="rowact"><button type="button" class="btn primary" data-act="save" data-id="${i.id}">Save</button><button type="button" class="btn ghost" data-act="cancel" data-id="${i.id}">Cancel</button></td></tr>`
      : `<tr><td class="n sn">${x + 1}</td><td>${c.holder ? partLines(slashParts(i.name)) : esc(i.name)}</td>${c.holder ? `<td>${partLines([i.holder, i.holder2].filter(Boolean)) || '–'}</td>` : ''}
        ${c.userid ? `<td class="pw">${i.userid ? (secShown.has(i.id) ? esc(i.userid.trim().split(/[\s\/]+/).filter(Boolean).join(' / ')) : i.userid.trim().split(/[\s\/]+/).filter(Boolean).map(() => '&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;').join(' / ')) : (c.holder ? '_____ / _____' : '–')}</td>` : ''}<td class="pw">${secShown.has(i.id) ? esc(i.password) : '&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;'}${c.txn ? ' / ' + (i.txpass ? (secShown.has(i.id) ? esc(i.txpass) : '&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;') : '–') : ''}</td>
        ${c.pin ? `<td class="pw">${i.pin ? (secShown.has(i.id) ? esc(i.pin.trim().split(/[\s\/]+/).filter(Boolean).join(' / ')) : i.pin.trim().split(/[\s\/]+/).filter(Boolean).map(() => '&bull;&bull;&bull;&bull;').join(' / ')) : '–'}</td>` : ''}
        <td class="rowact"><button type="button" class="btn ghost" data-act="show" data-id="${i.id}">${secShown.has(i.id) ? 'Hide' : 'Show'}</button><button type="button" class="btn ghost" data-act="edit" data-id="${i.id}">Edit</button><button type="button" class="btn ghost" data-act="copy" data-id="${i.id}">Copy</button><button type="button" class="del" data-act="del" data-id="${i.id}">Delete</button></td></tr>`).join('')
    : `<tr><td colspan="${cols}" class="empty">${n ? 'Nothing matches your search.' : 'No passwords saved yet. Add one above.'}</td></tr>`;
  // phone layout: tag each cell with its column heading, so a row can be shown as a card
  const heads = [...$(`#${k}Rows`).closest('table').querySelectorAll('thead th')].map(th => th.textContent.trim());
  $(`#${k}Rows`).querySelectorAll('tr').forEach(tr => [...tr.cells].forEach((td, x) => { if (td.colSpan === 1 && heads[x]) td.dataset.label = heads[x]; }));
}
async function secLoad(k) {
  try {
    if (!(await ensureSecUnlocked('Enter your PIN to view saved passwords'))) { for (const x of Object.keys(SEC).filter(x => SEC[x].page === SEC[k].page)) secRender(x); return; }
    // load every section that lives on the same page (page 4 holds bank + mutual fund app passwords)
    const same = Object.keys(SEC).filter(x => SEC[x].page === SEC[k].page);
    for (const x of same) secData[x] = (await api(`/api/secrets/${x}`, {headers: {'X-Sec-Token': secToken}})).items;
  } catch (err) { secErr(err); }
  for (const x of Object.keys(SEC).filter(x => SEC[x].page === SEC[k].page)) secRender(x);
}
api('/api/txns').then(tRender);


/* ================= page 2: analysis ================= */
const rupee = v => (v < 0 ? '−' : '') + '₹' + fmt(Math.abs(v));
const isOpening = x => /^opening balance$/i.test(x.name);
const tFlows = () => tdata.txns.filter(x => !isOpening(x) && !x.dup);  // the opening balance is not income, so it stays out of the flow figures
const CATS = [
  ['Rent', /\b(rent|landlord)\b/i],
  ['Investments', /\b(sip|mutual fund|zerodha|groww|coin|invest\w*|nps|ppf|demat)\b/i],
  ['Insurance', /\b(lic|insurance|premium)\b/i],
  ['Loan / EMI', /\b(emi|loan)\b/i],
  ['Cash withdrawal', /\b(atm|cash withdrawal|cash wdl)\b/i],
  ['Groceries', /\b(grocer\w*|supermarket|bigbasket|blinkit|zepto|dmart|instamart)\b/i],
  ['Food & dining', /\b(swiggy|zomato|restaurant|cafe|food|dining|dominos|pizza)\b/i],
  ['Bills & utilities', /\b(electricity|bescom|water|gas|broadband|internet|postpaid|prepaid|recharge|airtel|jio|vodafone|bill)\b/i],
  ['Transport', /\b(uber|ola|rapido|fuel|petrol|diesel|metro|irctc|fastag|bus)\b/i],
  ['Shopping', /\b(amazon|flipkart|myntra|ajio|shopping|store)\b/i],
  ['Health', /\b(pharmacy|hospital|clinic|medical|medicine|apollo|doctor)\b/i],
  ['Education', /\b(school|tuition|college|course|udemy|fees?)\b/i],
  ['Entertainment', /\b(netflix|spotify|prime|hotstar|movie|bookmyshow)\b/i],
  ['Transfers & UPI', /\b(neft|imps|upi|rtgs|transfer)\b/i],
];
const CAT_COLORS = ['#27e5ff', '#3dffa2', '#ffd43b', '#c084fc', '#ff5c85', '#ff9f43', '#4d8bff', '#f472b6', '#a3e635', '#2dd4bf', '#fb7185', '#818cf8', '#fbbf24', '#9aaccd'];
function catOf(name) { for (const [c, re] of CATS) if (re.test(name)) return c; return 'Other'; }
let tCharts = {};

function tRenderAnalysis() {
  const f = tFlows(), el = $('#tAnalysis');
  if (!f.length) {
    el.innerHTML = '<tr><td colspan="3" class="empty">Add entries to see the analysis.</td></tr>';
    $('#tTopDebit').innerHTML = $('#tTopCredit').innerHTML = '<tr><td class="empty">Nothing to show yet.</td></tr>';
    return;
  }
  const cr = f.filter(x => x.credit > 0), db = f.filter(x => x.debit > 0);
  const sc = cr.reduce((a, x) => a + x.credit, 0), sd = db.reduce((a, x) => a + x.debit, 0), net = sc - sd;
  const maxBy = (a, k) => a.reduce((m, x) => x[k] > m[k] ? x : m, a[0]);
  const first = f[0].date, last = f[f.length - 1].date;
  const days = Math.max(1, Math.round((new Date(last) - new Date(first)) / 864e5) + 1);
  const bals = tdata.txns, hi = bals.reduce((m, x) => x.balance > m.balance ? x : m, bals[0]), lo = bals.reduce((m, x) => x.balance < m.balance ? x : m, bals[0]);
  const rows = [
    ['Period', `${fmtDate(first)} to ${fmtDate(last)}`, days + (days === 1 ? ' day' : ' days'), ''],
    ['Entries', `${cr.length} earned, ${db.length} expended`, String(f.length), ''],
    ['Total earned', 'Money in', '₹' + fmt(sc), 'gain'],
    ['Total expended', 'Money out', '₹' + fmt(sd), 'loss'],
    [net >= 0 ? 'Net surplus' : 'Net deficit', sc ? `${Math.abs(net / sc * 100).toFixed(1)}% of earnings ${net >= 0 ? 'kept' : 'overspent'}` : '', rupee(net), net >= 0 ? 'gain' : 'loss'],
    ['Closing balance', 'After the last entry', rupee(tdata.summary.balance), tdata.summary.balance >= 0 ? 'gain' : 'loss', 'amt-purple'],
    ['Average spend per day', 'Total expended ÷ days in period', '₹' + fmt(sd / days), ''],
  ];
  if (cr.length) { const m = maxBy(cr, 'credit'); rows.push(['Largest earned', shortEntry(m.name), '₹' + fmt(m.credit), 'gain']); }
  if (db.length) { const m = maxBy(db, 'debit'); rows.push(['Largest expended', shortEntry(m.name), '₹' + fmt(m.debit), 'loss']); }
  if (db.length) rows.push(['Average expended', 'Per expended entry', '₹' + fmt(sd / db.length), '']);
  rows.push(['Highest balance', fmtDate(hi.date), rupee(hi.balance), 'gain'], ['Lowest balance', fmtDate(lo.date), rupee(lo.balance), lo.balance < 0 ? 'loss' : '']);
  el.innerHTML = rows.map(([l, d, a, tone, extra]) => `<tr><td>${esc(l)}</td><td>${esc(d) || '–'}</td><td class="n ${tone} ${extra || ''}">${esc(a)}</td></tr>`).join('');
  const top = (list, k, tone, withCat) => list.length ? [...list].sort((a, b) => b[k] - a[k]).slice(0, 5).map((x, i) =>
    `<tr><td class="n sn">${i + 1}</td><td>${esc(shortEntry(x.name))}<span class="sub">${esc(fmtDate(x.date))}${withCat ? ' · ' + esc(catOf(x.name)) : ''}</span></td><td class="n ${tone}">₹${fmt(x[k])}</td></tr>`).join('')
    : '<tr><td class="empty">Nothing to show yet.</td></tr>';
  $('#tTopDebit').innerHTML = top(db, 'debit', 'loss', true);
  $('#tTopCredit').innerHTML = top(cr, 'credit', 'gain');
}

function tDrawCharts() {
  if ($('#page2').hidden || $('#t-tab-analysis').hidden) return;
  Chart.defaults.color = '#9db0d6'; Chart.defaults.font.family = "'IBM Plex Sans', sans-serif";
  Object.values(tCharts).forEach(c => c.destroy()); tCharts = {};
  const f = tFlows(), all = tdata.txns, grid = {color: 'rgba(130,170,230,.14)'};
  const sc = f.reduce((a, x) => a + x.credit, 0), sd = f.reduce((a, x) => a + x.debit, 0);
  tCharts.pie = new Chart($('#tPie'), {type: 'doughnut',
    data: {labels: ['Earned (money in)', 'Expended (money out)'], datasets: [{data: [sc, sd], backgroundColor: ['#3dffa2', '#ff5c85'], borderColor: '#0a1220', borderWidth: 3, hoverOffset: 8}]},
    options: {maintainAspectRatio: false, cutout: '62%', plugins: {legend: {position: 'bottom'}, tooltip: {callbacks: {label: c => ` ${c.label}: ₹${fmt(c.parsed)}`}}}}});

  const dense = all.length > 60;
  tCharts.line = new Chart($('#tLine'), {type: 'line',
    data: {labels: all.map(x => fmtDate(x.date)), datasets: [{data: all.map(x => x.balance), borderColor: '#27e5ff', backgroundColor: 'rgba(39,229,255,.14)', fill: true, tension: .25, borderWidth: 2, pointRadius: dense ? 0 : 3, pointHoverRadius: 5}]},
    options: {maintainAspectRatio: false, interaction: {mode: 'index', intersect: false},
      plugins: {legend: {display: false}, tooltip: {callbacks: {title: i => fmtDate(all[i[0].dataIndex].date), afterTitle: i => all[i[0].dataIndex].name, label: c => ` Balance: ${rupee(c.parsed.y)}`}}},
      scales: {x: {ticks: {maxTicksLimit: 8, maxRotation: 0}, grid: {display: false}}, y: {grid}}}});

  const months = {};
  f.forEach(x => { const k = x.date.slice(0, 7); const m = months[k] || (months[k] = {c: 0, d: 0}); m.c += x.credit; m.d += x.debit; });
  const mk = Object.keys(months).sort();
  tCharts.month = new Chart($('#tMonth'), {type: 'bar',
    data: {labels: mk.map(k => k.slice(5) + '-' + k.slice(0, 4)), datasets: [
      {label: 'Earned', data: mk.map(k => months[k].c), backgroundColor: '#3dffa2', borderRadius: 3},
      {label: 'Expended', data: mk.map(k => months[k].d), backgroundColor: '#ff5c85', borderRadius: 3}]},
    options: {maintainAspectRatio: false, plugins: {legend: {position: 'bottom'}, tooltip: {callbacks: {label: c => ` ${c.dataset.label}: ₹${fmt(c.parsed.y)}`}}},
      scales: {x: {grid: {display: false}}, y: {grid, beginAtZero: true}}}});

  const cat = {};
  f.forEach(x => { if (x.debit > 0) { const k = catOf(x.name); cat[k] = (cat[k] || 0) + x.debit; } });
  const ck = Object.keys(cat).sort((a, b) => a === 'Other' ? 1 : b === 'Other' ? -1 : cat[b] - cat[a]);
  tCharts.cat = new Chart($('#tCat'), {type: 'doughnut',
    data: {labels: ck, datasets: [{data: ck.map(k => cat[k]), backgroundColor: ck.map((k, i) => k === 'Other' ? '#64748b' : CAT_COLORS[i % CAT_COLORS.length]), borderColor: '#0a1220', borderWidth: 3, hoverOffset: 8}]},
    options: {maintainAspectRatio: false, cutout: '58%', plugins: {legend: {position: 'right', labels: {boxWidth: 12, font: {size: 11}}},
      tooltip: {callbacks: {label: c => ` ${c.label}: ₹${fmt(c.parsed)} (${sd ? (c.parsed / sd * 100).toFixed(1) : 0}%)`}}}}});
}
document.querySelectorAll('.ttab-btn').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.ttab-btn').forEach(x => x.classList.toggle('active', x === b));
  document.querySelectorAll('.ttab').forEach(t => t.hidden = t.id !== 't-tab-' + b.dataset.tab);
  document.querySelectorAll('#page2 > .regbar, #page2 > .kpis').forEach(el => el.hidden = b.dataset.tab === 'investments');  // Investments is a blank page
  tDrawCharts(); window.scrollTo({top: 0, behavior: 'smooth'});
}));


/* phone layout: tag every table cell with its column heading so the CSS can show it as a label on stacked cards */
(function () {
  function label(table, bodies) {
    const heads = [...table.querySelectorAll('thead th')].map(th => th.textContent.trim());
    bodies.forEach(body => body.querySelectorAll('tr').forEach(tr => {
      let col = 0;
      [...tr.children].forEach(td => {
        const span = td.colSpan || 1;
        if (span === 1 && heads[col] && !td.querySelector('button')) td.dataset.label = heads[col];
        col += span;
      });
    }));
  }
  [['#tbl', '#rows', '#foot'], ['#ttbl', '#tRows', '#tFoot']].forEach(([t, b, f]) => {
    const table = document.querySelector(t), bodies = [document.querySelector(b), document.querySelector(f)];
    if (!table || bodies.some(x => !x)) return;
    const run = () => label(table, bodies);
    const mo = new MutationObserver(() => { mo.disconnect(); run(); bodies.forEach(x => mo.observe(x, {childList: true})); });
    bodies.forEach(x => mo.observe(x, {childList: true}));
    run();
  });
})();
// Pages 1 and 2: the vault pill in the top bar locks or unlocks the vault
$('#lockState').addEventListener('click', async () => {
  if (token) return $('#lockBtn').click();
  try { if (await ensureUnlocked()) toast('Vault unlocked.'); }
  catch (err) { toast(err.message, false); }
});


// Delete on a Withdrawn row: clears its date and amount (the fund entries stay)
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-wdclear]');
  if (!b || !confirm('Delete this withdrawal?')) return;
  try {
    wdEdits = await api('/api/withdrawn', {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({key: b.closest('.wdt').dataset.id, date: '', units: '', amount: ''})});
    renderTable(); renderWithdrawals(); toast('Withdrawal deleted.');
  } catch (err) { toast(err.message, false); }
});

// keep edits made in the Withdrawn table (computer rows and phone cards)
document.addEventListener('change', async e => {
  const t = e.target.closest('.wdin') && e.target.closest('.wdt');
  if (!t) return;
  const w = Object.fromEntries([...t.querySelectorAll('.wdin')].map(i => {
    if (i.dataset.f === 'date') return ['date', i.value];
    const raw = i.value.replace(/[,₹\s]/g, ''), v = raw !== '' && Number(raw) >= 0 ? raw : '';
    i.value = wdShow(i.dataset.f, v);
    return [i.dataset.f, v];
  }));
  t.querySelector('.wdyn').innerHTML = wdYes(w);
  try {
    wdEdits = await api('/api/withdrawn', {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({key: t.dataset.id, ...w})});
    renderWithdrawals();
    toast('Saved.');
  } catch (err) { toast(err.message, false); }
});
api('/api/withdrawn').then(d => { wdEdits = d; renderTable(); renderWithdrawals(); }).catch(() => {});

/* ---- "Delete all": one red button for each list that otherwise deletes one row at a time ---- */
const sure = (n, what) => {
  if (!n) { toast('Nothing to delete.', false); return false; }
  return confirm(`Delete ALL ${n} ${what}? This cannot be undone.`);
};
const many = (n, one, more) => n === 1 ? one : more;
const DELETE_ALL = {
  async funds() {
    const n = data.funds.length;
    if (!sure(n, many(n, 'fund entry', 'fund entries'))) return;
    lastId = null; render(await api('/api/funds', {method: 'DELETE'})); toast('All fund entries deleted.');
  },
  async txns() {
    const n = tdata.txns.length;
    if (!sure(n, many(n, 'ledger entry', 'ledger entries'))) return;
    tNew = null; tRender(await api('/api/txns', {method: 'DELETE'})); toast('All ledger entries deleted.');
  },
  async docs() {  // only the PDFs listed on this page
    const list = allDocs.filter(d => (d.kind === 'bank') === (curPage === 2));
    if (!sure(list.length, many(list.length, 'stored PDF, with the rows imported from it', 'stored PDFs, with the rows imported from them'))) return;
    try {
      for (const d of list) await api('/api/docs/' + d.id, {method: 'DELETE', headers: {'X-Token': token}});
      toast('All stored PDFs deleted.');
    } finally {  // show what is left even if one of them failed
      lastId = null; loadDocs();
      if (curPage === 2) api('/api/txns').then(tRender); else api('/api/funds').then(render);
    }
  },
  async withdrawals() {
    const keys = Object.entries(wdEdits).filter(([, w]) => Number(w.amount) > 0).map(([k]) => k);
    if (!sure(keys.length, many(keys.length, 'withdrawal', 'withdrawals'))) return;
    for (const k of keys) await saveWithdrawal(k, '', '');
    renderTable(); toast('All withdrawals deleted.');
  },
  async secrets(k) {
    if (!(await ensureSecUnlocked('Enter your PIN to delete'))) return;
    secData[k] = (await api(`/api/secrets/${k}`, {headers: {'X-Sec-Token': secToken}})).items;
    secRender(k);
    const n = secData[k].length;
    if (!sure(n, many(n, 'saved password in this list', 'saved passwords in this list'))) return;
    if (!confirm('Passwords cannot be recovered. Delete them?')) return;
    secData[k] = (await api(`/api/secrets/${k}`, {method: 'DELETE', headers: {'X-Sec-Token': secToken}})).items;
    secEdit = null; secShown.clear(); secRender(k); toast('All passwords in this list deleted.');
  },
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-delall]');
  if (!b || !DELETE_ALL[b.dataset.delall]) return;
  try { await DELETE_ALL[b.dataset.delall](b.dataset.kind); }
  catch (err) { b.dataset.delall === 'secrets' ? secErr(err) : toast(err.message, false); }
});
