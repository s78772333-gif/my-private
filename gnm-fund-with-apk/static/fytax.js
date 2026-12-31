// FY Interest & Tax: one row per NCD, with Interest, Tax and Received boxes for the chosen month
(() => {
  const box = document.querySelector('#newBlank');
  const MONTHS = ['Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec','Jan','Feb','Mar'];
  const HEAD = [['isin','SIN No'],['dt','Date (dd-mm-yy)'],['amount','Amount'],['rate','Rate']];
  const now = new Date(), start = now.getFullYear() - (now.getMonth() < 3 ? 1 : 0);
  const fyName = y => `${y}-${String(y + 1).slice(2)}`;
  let data = {}, fy = fyName(start), mon = (now.getMonth() + 9) % 12, queue = Promise.resolve();
  const rows = () => data[fy] || [];
  const money = n => '₹' + n.toLocaleString('en-IN', {maximumFractionDigits: 2});
  const save = () => {
    const body = JSON.stringify(data);
    queue = queue.then(() => api('/api/fytax', {method: 'PUT', headers: {'Content-Type': 'application/json'}, body}))
      .catch(e => toast(e.message, false));
  };
  const field = (k, label, value, extra = '') =>
    `<input ${extra} data-k="${k}" aria-label="${label}" value="${esc(value ?? '')}">`;
  // days in the chosen month (Jan to Mar fall in the second calendar year)
  const days = m => new Date(+fy.slice(0, 4) + (m > 8 ? 1 : 0), (m + 3) % 12 + 1, 0).getDate();
  const num = x => Number(String(x ?? '').replace(/[,₹\s]/g, '')) || 0;
  const round = n => Math.round(n * 100 + 1e-7) / 100;
  // TDS: 10% of the interest, rounded up to the next rupee
  const tds = n => Math.ceil(n / 10 - 1e-9) || 0;
  // Nuvama bonds that are credited in full, with no TDS
  const NO_TDS = ['INE532F07EO3', 'INE532F07EY2', 'INE532F0EY2'];
  const noTds = (broker, isin) => broker === 'NUVAMA' && NO_TDS.includes(String(isin ?? '').trim().toUpperCase());
  const rupees = n => Math.round(n + 1e-6);  // interest is paid in whole rupees
  // Monthly: Interest = Amount x Rate x days / 36500. Yearly: Amount x Rate / 100. Tax = TDS, Received = Interest - Tax. A typed figure wins.
  // Cumulative bond: everything is paid at maturity. Estimate: compounded yearly, simple for the months left over.
  const atMaturity = r => {
    const c = r.c || [], typed = i => c[i] !== undefined && c[i] !== '';
    const interest = typed(0) ? +c[0] : estimate(r);
    if (interest === '') return ['', '', ''];
    const tax = typed(1) ? +c[1] : typed(2) ? round(interest - c[2]) : tds(interest);
    return [interest, tax, typed(2) ? +c[2] : round(interest - tax)];
  };
  // a rate you type wins; otherwise the actual maturity amount, in proportion to the Amount
  const estimate = r => {
    const amount = num(r.amount), rate = num(r.rate) / 100;
    if (!(r.keep?.rate && rate) && num(r.due)) return amount ? rupees(amount * (num(r.due) / (num(r.base) || amount) - 1)) : '';
    if (!amount || !rate || !r.from || !r.mat) return '';
    const [y, m, d] = r.from.split('-').map(Number), [y2, m2, d2] = r.mat.split('-').map(Number);
    const n = (y2 - y) * 12 + m2 - m + (d2 - d) / 30;
    return n > 0 ? Math.round(amount * ((1 + rate) ** Math.floor(n / 12) * (1 + rate * (n % 12) / 12) - 1)) : '';
  };
  // it counts in the month totals only in the month it matures
  const maturesIn = (r, m) => !!r.mat && r.mat.slice(0, 7) ===
    `${+fy.slice(0, 4) + (m > 8 ? 1 : 0)}-${String((m + 3) % 12 + 1).padStart(2, '0')}`;
  // a cumulative row stays empty until the financial year in which it matures
  const open = r => !r.mat || MONTHS.some((_, m) => maturesIn(r, m));
  const inYear = r => open(r) ? atMaturity(r) : ['', '', ''];
  // before maturity the figures show only as grey hints, and are not counted
  const hint = (r, i) => {
    const v = atMaturity(r)[i], due = r.mat ? `Due ${r.mat.split('-').reverse().join('-')}` : 'At maturity';
    return v === '' ? (i ? '' : due) : i ? money(v) : `${due}: ${money(v)}`;
  };
  const calc = (r, m) => {
    if (groupOf(r) === 'Cumulative') return maturesIn(r, m) ? atMaturity(r) : ['', '', ''];
    const v = r.m[m] || [], typed = i => v[i] !== undefined && v[i] !== '';
    const can = num(r.amount) && num(r.rate) && (groupOf(r) !== 'Yearly' || months(r).includes(m));  // yearly: only in its own month
    const interest = typed(0) ? +v[0] : can ? rupees(num(r.amount) * num(r.rate) * (groupOf(r) === 'Yearly' ? 0.01 : held(r, m) / 36500)) : '';
    const tax = typed(1) ? +v[1] : interest === '' ? '' : typed(2) ? round(interest - v[2]) : noTds(brokerOf(r), r.isin) ? 0 : tds(interest);
    const got = typed(2) ? +v[2] : interest === '' ? '' : round(interest - tax);
    return [interest, tax, got];
  };
  // accepts 100921, 10/9/21 or 10.09.2021 and returns 10-09-21; null if it is not a real date
  const asDate = text => {
    const m = text.match(/^(\d{2})(\d{2})(\d{2}|\d{4})$/) || text.match(/^(\d{1,2})[-/.: ]+(\d{1,2})[-/.: ]+(\d{2}|\d{4})$/);
    if (!m) return null;
    const [d, mo, y] = [+m[1], +m[2], +m[3].slice(-2)], real = new Date(2000 + y, mo - 1, d);
    return real.getDate() === d && real.getMonth() === mo - 1 ? [d, mo, y].map(n => String(n).padStart(2, '0')).join('-') : null;
  };
  const BROKERS = ['NUVAMA', 'GEOJIT'];
  // rows saved before the two brokers: the starting rows r17 onwards are GEOJIT, all the others NUVAMA
  const brokerOf = r => r.broker || (+(/^r(\d+)$/.exec(r.id)?.[1] || 0) >= 17 ? 'GEOJIT' : 'NUVAMA');
  const GROUPS = ['Monthly', 'Yearly', 'Cumulative'];
  const groupOf = r => r.cum || /^\s*c/i.test(r.mode || '') ? 'Cumulative' : /^\s*y/i.test(r.mode || '') ? 'Yearly' : 'Monthly';  // anything else counts as monthly
  // whole year: all 12 months; a yearly bond uses the months with typed figures, or else the month of its Date
  const months = r => {
    if (groupOf(r) !== 'Yearly') return MONTHS.map((_, m) => m);
    const typed = MONTHS.map((_, m) => m).filter(m => (r.m[m] || []).some(v => v !== undefined && v !== ''));
    if (typed.length) return typed;
    const due = +String(r.dt || '').split('-')[1];  // paid in the month of its Date (dd-mm-yy)
    return [due ? (due + 8) % 12 : mon];  // without a date: the chosen month
  };
  const totals = () => {
    const sum = (i, all, g, b) => round(rows().filter(r => (!g || groupOf(r) === g) && (!b || brokerOf(r) === b)).reduce((t, r) => t + (g === 'Cumulative' ? Number(inYear(r)[i]) || 0
      : (all ? months(r) : [mon]).reduce((s, m) => s + (Number(calc(r, m)[i]) || 0), 0)), 0));
    box.querySelectorAll('[data-total]').forEach(el => el.textContent = money(sum(+el.dataset.total, false, '', el.dataset.b)));
    box.querySelectorAll('[data-sub]').forEach(el => el.textContent = money(sum(+el.dataset.sub, false, el.dataset.g, el.dataset.b)));
    box.querySelectorAll('[data-amt]').forEach(el => el.textContent = money(round(rows()
      .filter(r => (!el.dataset.b || brokerOf(r) === el.dataset.b) && (!el.dataset.g || groupOf(r) === el.dataset.g))
      .reduce((t, r) => t + num(r.amount), 0))));
    box.querySelector('#fyYear').textContent = `Whole year ${fy}: Interest ${money(sum(0, 1))}, Tax ${money(sum(1, 1))}, Received ${money(sum(2, 1))}`;
    box.querySelector('#fyRule').textContent = `${MONTHS[mon]} has ${days(mon)} days. Interest = Amount × Rate × ${days(mon)} ÷ 36500, Tax = 10% of Interest, rounded up to the next rupee (yearly bonds: Interest = Amount × Rate ÷ 100, shown only in the month of its Date), Received = Interest − Tax. Blue figures are calculated; type over one to use your own, or clear it to calculate again.`;
  };
  const isTyped = (r, i) => (r.m[mon]?.[i] ?? '') !== '';
  // older entries keep rate and mode together ("9.16. Mt .20"): split them once
  const split = () => Object.values(data).flat().forEach(r => {
    if (r.mode !== undefined) return;
    const [, rate, mode] = String(r.rate ?? '').match(/^\s*(\d+(?:\.\d+)?)?\.?\s*(.*)$/);
    r.rate = rate || ''; r.mode = mode;
  });
  // one table per broker: Yearly bonds, then Monthly bonds, then the broker's total for the month
  // an empty yearly row says which month its interest comes in
  const dueText = r => groupOf(r) === 'Cumulative' ? '' : groupOf(r) === 'Yearly' && num(r.amount) && num(r.rate) && !months(r).includes(mon)
    ? `In ${months(r).map(m => MONTHS[m]).join(', ')}` : '';
  const bondRows = (b, g) => {
    const cells = attr => [0, 1, 2].map(x => `<th ${attr}="${x}" data-b="${b}" data-g="${g}"></th>`).join('');
    return `<tr class="fygroup"><th colspan="9">${g} bonds</th></tr>
      <tr class="fyhead"><th>Sl</th>${HEAD.map(h => `<th>${h[1]}</th>`).join('')}<th>Interest</th><th>Tax</th><th>Received</th><th></th></tr>${
      rows().filter(r => brokerOf(r) === b && groupOf(r) === g).map((r, n) => `<tr data-id="${r.id}"><td>${n + 1}</td>${HEAD.map(([k, label]) => `<td>${field(k, label, r[k], `class="d-${k}"`)}</td>`).join('')}${
      ['Interest', 'Tax', 'Received'].map((label, i) => `<td>${field(i, label, (g === 'Cumulative' ? inYear(r) : calc(r, mon))[i], `class="${isTyped(r, i) ? '' : 'calc'}" type="number" step="any" min="0" inputmode="decimal"${g === 'Cumulative' && !open(r) ? ' disabled' : ''} placeholder="${g === 'Cumulative' ? hint(r, i) : i ? '' : dueText(r)}"`)}</td>`).join('')
      }<td class="fyrow"><button type="button" class="btn ghost" data-del aria-label="Delete row">✕</button></td></tr>`).join('')}
      <tr class="fysub"><th colspan="3">${g === 'Cumulative' ? 'Cumulative total (at maturity)' : `${g} total`}</th><th data-amt data-b="${b}" data-g="${g}"></th><th></th>${cells('data-sub')}<th></th></tr>
      <tr><td colspan="9"><button type="button" class="btn primary" data-add="${g}" data-b="${b}">Add ${g.toLowerCase()} row</button></td></tr>`;
  };
  const figureCells = b => [0, 1, 2].map(i => `<td data-total="${i}" data-b="${b}"></td>`).join('');
  // NCD page -> this page: SIN No, Date, Amount, Rate, broker and Monthly/Yearly come from there.
  // Figures typed here stay. Earlier financial years are history and are left alone.
  const hasTyped = r => Object.values(r.m || {}).some(v => v.some(x => x !== undefined && x !== ''));
  async function link() {
    if (fy < fyName(start)) return;
    await window.ncdSaved?.();  // let a row still being saved on the NCD page finish
    const ncds = await api('/api/ncd');
    if (!ncds.length) return;
    split();
    const y = +fy.slice(0, 4), first = `${y}-04-01`, last = `${y + 1}-03-31`;
    const key = x => String(x ?? '').trim().toUpperCase();
    const before = JSON.stringify(rows());
    const live = ncds.filter(n => !(n.maturity && n.maturity <= first) && !(n.date && n.date > last));
    const ids = new Set(live.map(n => n.id)), used = new Set();
    // rows whose NCD was deleted or has matured: drop the empty ones, keep any with typed figures
    const list = rows().filter(r => !r.ncd || ids.has(r.ncd) || hasTyped(r));
    list.forEach(r => { if (r.ncd && !ids.has(r.ncd)) delete r.ncd; });
    // Match in passes, surest first: same SIN No, then same purchase date and amount or rate,
    // then a SIN No with two neighbouring characters swapped. Geojit lists carry no SIN No.
    const isins = new Set(live.map(n => key(n.isin)).filter(Boolean));
    const dmy = d => d ? d.split('-').reverse().map(p => p.slice(-2)).join('-') : '';
    const amt = (r, n) => num(r.amount) === Number(n.principal);
    const swapped = (a, b) => a.length === b.length && [...a].some((_, i) =>
      a.slice(0, i) + (a[i + 1] || '') + a[i] + a.slice(i + 2) === b);
    const stray = r => !isins.has(key(r.isin));
    const passes = [
      (r, n) => key(n.isin) && key(r.isin) === key(n.isin) && amt(r, n),
      (r, n) => key(n.isin) && key(r.isin) === key(n.isin),
      (r, n) => n.date && r.dt === dmy(n.date) && amt(r, n) && (!key(n.isin) || stray(r)),
      (r, n) => n.date && r.dt === dmy(n.date) && parseFloat(r.rate) === Number(n.rate) && (!key(n.isin) || stray(r)),
      (r, n) => key(n.isin) && stray(r) && amt(r, n) && swapped(key(r.isin), key(n.isin)),
    ];
    const match = new Map();
    for (const n of live) { const r = list.find(x => x.ncd === n.id); if (r) { match.set(n, r); used.add(r); } }
    for (const same of passes) for (const n of live) {
      if (match.has(n)) continue;
      const r = list.find(x => !x.ncd && !used.has(x) && brokerOf(x) === n.broker && same(x, n));
      if (r) { match.set(n, r); used.add(r); }
    }
    for (const n of live) {
      let r = match.get(n);
      if (!r) list.push(r = {id: 'ncd' + n.id, own: true, isin: '', m: {}});
      used.add(r);
      const kept = r.keep || {}, from = r.from;
      Object.assign(r, {ncd: n.id, broker: n.broker, mode: n.payout === 'cumulative' || /cumulative/i.test(n.name || '') ? 'Cu' : n.payout === 'yearly' ? 'Yr' : 'Mt',
        from: n.date || '', mat: n.maturity || '', cum: n.payout === 'cumulative' || /cumulative/i.test(n.name || ''), due: n.due || '', base: n.principal});
      if (kept.dt) r.from = from;
      if (key(n.isin)) r.isin = n.isin;
      if (n.date && !kept.dt) r.dt = n.date.split('-').reverse().map(p => p.slice(-2)).join('-');
      if (Number(n.principal) && !kept.amount) r.amount = String(n.principal);
      if ((Number(n.rate) || n.due) && !kept.rate) r.rate = String(n.rate);
    }
    data[fy] = list;
    if (JSON.stringify(list) !== before) save();
  }
  // days of the chosen month the bond is held: from its purchase date up to the day before maturity
  const held = (r, m) => {
    const y = +fy.slice(0, 4) + (m > 8 ? 1 : 0), mo = (m + 3) % 12;
    const first = Date.UTC(y, mo, 1), end = Date.UTC(y, mo + 1, 1);
    const from = r.from ? Math.max(first, Date.parse(r.from)) : first, to = r.mat ? Math.min(end, Date.parse(r.mat)) : end;
    return Math.max(0, Math.round((to - from) / 864e5));
  };

  function draw() {
    split();
    const lefts = [...box.querySelectorAll('.scroll')].map(el => el.scrollLeft);
    const years = [...new Set([...Object.keys(data), fyName(start - 1), fyName(start), fyName(start + 1)])].sort();
    box.innerHTML = `<div class="card"><div class="delrow"><h2>FY Interest &amp; Tax</h2><span class="fyacts"><button type="button" class="btn ghost" id="fyUndo">↶ Undo</button><button type="button" class="delall" id="fyDelAll">Delete all</button></span></div>
      <div class="fybar"><label>Financial year <select id="fySel">${years.map(y => `<option${y === fy ? ' selected' : ''}>${y}</option>`).join('')}</select></label>
        <div class="chips">${MONTHS.map((m, i) => `<button type="button" class="chip${i === mon ? ' active' : ''}" data-m="${i}">${m}</button>`).join('')}</div></div></div>
      ${BROKERS.map(b => `<div class="card"><h2>${b}</h2><div class="scroll"><table class="fytable"><tbody>${['Yearly', 'Monthly', 'Cumulative'].map(g => bondRows(b, g)).join('')}
        <tr class="fysum"><th colspan="3">${b} ${MONTHS[mon]} total</th><th data-amt data-b="${b}"></th><th></th>${[0, 1, 2].map(i => `<th data-total="${i}" data-b="${b}"></th>`).join('')}<th></th></tr></tbody></table></div></div>`).join('')}
      <div class="card"><div class="scroll"><table class="fytable fyover">
        <thead><tr class="fyhead"><th>${MONTHS[mon]}</th><th>Amount</th><th>Interest</th><th>Tax</th><th>Received</th></tr></thead>
        <tbody>${BROKERS.map(b => `<tr><th>${b}</th><td data-amt data-b="${b}"></td>${figureCells(b)}</tr>`).join('')}</tbody>
        <tfoot><tr class="fysum"><th>${MONTHS[mon]} total</th><th data-amt></th>${[0, 1, 2].map(i => `<th data-total="${i}"></th>`).join('')}</tr></tfoot></table></div>
      <p class="hint" id="fyRule"></p><p class="hint" id="fyYear"></p></div>`;
    totals();
    box.querySelectorAll('.scroll').forEach((el, i) => el.scrollLeft = lefts[i] || 0);
  }
  // puts back what was there before the last saved change (the app keeps the last 20)
  async function undo() {
    try {
      await queue;
      await api('/api/undo/newpage', {method: 'POST'});
      data = await api('/api/fytax'); carry(); draw(); toast('Undone.');
    } catch (e) { toast(e.message, false); }
  }
  // Others amounts are taxed like the bonds: [Income, Tax 10%, Received] for one month's total
  const taxed = n => { const tax = round(n * 0.1); return [round(n), tax, round(n - tax)]; };
  // the Others table (Pensions & Schemes), laid out like the Preview tables above; paper = the printed version
  const othersTable = (list, paper) => {
    const names = [9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7, 8].map(m => MONTHS[m].toUpperCase());  // Jan to Dec
    const whole = n => n ? String(Math.round(n)) : '';
    const total = v => v.reduce((t, n) => t + n, 0);
    const sums = names.map((_, i) => total(list.map(r => r.months[i])));
    const on = paper ? '' : ' fyjan', line = paper ? '' : ' fyjan monthline';
    const cell = (v, cls = on) => `<td class="${cls}">${v}</td>`;
    const place = (info, months) => paper ? info + months : months + info;
    const row = (sl, name, deposit, rate, months, cls = '') => `<tr class="${cls}">${cell(sl)}${cell(name, 'fyscheme' + (paper ? '' : line))}${place(cell(whole(deposit)) + cell(rate, line), months.map(n => cell(whole(n), line)).join(''))}${cell(whole(total(months)))}</tr>`;
    const head = (v, cls = on) => `<th class="${cls}">${v}</th>`;
    const titles = `<tr>${head('SL. NO.')}${head('Scheme', paper ? '' : line)}${place(head('Deposit') + head('Rate %', line), names.map(n => head(paper ? n : 'Amount', 'c0' + line)).join(''))}${head('Total')}</tr>`;
    const months = paper ? '' : `<tr class="fyname"><td colspan="2" class="fyjan monthline">Others</td>${names.map(n => `<td class="fymon c0 fyjan monthline">${n}</td>`).join('')}<td colspan="3" class="fyjan"></td></tr>`;
    return `<table class="fyoth"><colgroup><col class="osl"><col class="oname">${place('<col class="odep"><col class="orate">', '<col class="omon">'.repeat(12))}<col class="otot"></colgroup>
      <thead>${months}${titles}</thead><tbody>${list.map((r, n) => row(n + 1, esc(r.name), r.deposit, esc(r.rate), r.months)).join('')}
      ${row('', 'Total', total(list.map(r => r.deposit)), '', sums, paper ? 'fypg' : 'fytot')}
      ${row('', 'Tax 10%', 0, '', sums.map(n => taxed(n)[1]))}
      ${row('', 'Received', 0, '', sums.map(n => taxed(n)[2]), paper ? 'fypg' : 'fytot')}</tbody></table>`;
  };
  // what goes on paper: a summary first, then the Monthly and the Yearly bonds, six months to a table
  const printSheet = others => {
    const inr = n => n ? Math.round(n).toLocaleString('en-IN') : '–';
    const list = g => rows().filter(r => groupOf(r) === g);
    const sum = (rs, m, i) => round(rs.reduce((t, r) => t + (months(r).includes(m) ? Number(calc(r, m)[i]) || 0 : 0), 0));
    const year = (rs, i) => round(ORDER.reduce((t, m) => t + sum(rs, m, i), 0));
    const amount = rs => round(rs.reduce((t, r) => t + num(r.amount), 0));
    const full = m => `${MONTHS[m]} ${+fy.slice(0, 4) + (m > 8 ? 1 : 0)}`;
    const cells = f => [0, 1, 2].map(i => `<td class="c${i}">${inr(f(i))}</td>`).join('');
    const heads = '<th class="c0">Interest</th><th class="c1">Tax</th><th class="c2">Received</th>';
    const title = text => `<div class="fyptitle">${text}</div>`;
    const mt = list('Monthly'), yr = list('Yearly');
    const ORDER = MONTHS.map((_, m) => m);  // on paper the year runs Apr to Mar
    const lines = ['Interest', 'Tax', 'Received'];
    // Others by month, April first like ORDER (its own list starts in January)
    const oth = ORDER.map(m => taxed(others.reduce((t, r) => t + r.months[(m + 3) % 12], 0)));
    const othYear = i => round(oth.reduce((t, v) => t + v[i], 0));
    // whole-year totals for each broker, shown under the summary table
    const brokerBox = b => `<div><h3>${b} totals</h3>${['Yearly', 'Monthly'].map(g => {
      const list = rows().filter(r => brokerOf(r) === b && groupOf(r) === g);
      return `<p>${['collected', 'Tax', 'Received'].map((name, i) => `${i ? name : `${g} ${name}`}: <b>${money(year(list, i))}</b>`).join('<br>')}</p>`;
    }).join('')}</div>`;
    const summary = `<section>${title('Summary')}
      <table class="fypsum"><colgroup><col class="plab">${'<col>'.repeat(16)}</colgroup><thead><tr><th></th>${ORDER.map(m => `<th>${full(m)}</th>`).join('')}<th>Monthly total</th><th>Yearly total</th><th>Others total</th><th>Grand total</th></tr></thead><tbody>
      ${lines.map((name, i) => `<tr class="c${i}"><td>${name}</td>${[...ORDER.map(m => sum(mt, m, i)), year(mt, i), year(yr, i), othYear(i), year(mt, i) + year(yr, i) + othYear(i)].map(n => `<td>${inr(n)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <div class="fypbrokers">${BROKERS.map(brokerBox).join('')}</div>
      <div class="fyprules"><b>How the figures are calculated</b><br>
        Monthly bonds: Interest = Amount × Rate × days in the month ÷ 36500<br>
        Yearly bonds: Interest = Amount × Rate ÷ 100, shown in the month of the bond’s Date<br>
        Interest is rounded to the nearest rupee. Tax = 10% of each bond’s Interest, rounded up to the next rupee. Received = Interest − Tax. No TDS on the Nuvama bonds INE532F07EO3 and INE532F07EY2<br>
        Others (Pensions &amp; Schemes): Tax = 10% of the amount paid. It is in the Grand total and the two Summary statements.<br>
        A figure typed by hand replaces the calculated one. Figures in the tables are rounded to whole rupees, so a total can differ by a few rupees from adding the rows.</div></section>`;
    // page 2: how each broker's Monthly and Yearly bonds add up to the year's totals
    const finalSheet = () => {
      const row = (name, list, cls = '') => `<tr class="${cls}"><td>${name}</td>${[0, 1, 2].map(i => `<td class="c${i}">${inr(year(list, i))}</td>`).join('')}</tr>`;
      const of = (b, g) => rows().filter(r => brokerOf(r) === b && (!g || groupOf(r) === g));
      const all = rows();
      const grand = i => round(year(all, i) + othYear(i));
      return `<section class="fypfinal">${title('SUMMARY')}<table><thead><tr><th></th>${heads}</tr></thead><tbody>
        ${BROKERS.map(b => `${row(`${b} Monthly`, of(b, 'Monthly'))}${row(`${b} Yearly`, of(b, 'Yearly'))}${row(`${b} total`, of(b), 'fypg')}`).join('')}
        <tr class="fypg"><td>Others</td>${cells(othYear)}</tr>
        <tr class="fypg"><td>GRAND TOTAL</td>${cells(grand)}</tr></tbody></table>
        <div class="fyprules">Total Received = Total Interest and Others ${inr(grand(0))} − Total Tax ${inr(grand(1))} = <b>${inr(grand(2))}</b></div></section>`;
    };
    // page 3: month by month statement for income tax, without broker names
    const taxSheet = () => {
      const all = rows();
      const due = m => new Date(+fy.slice(0, 4) + (m > 8 ? 1 : 0), (m + 3) % 12 + 1, 0) >= now;  // month not over yet
      return `<section class="fypfinal">${title(`Statement of Interest, Pension and Scheme Income and Tax, FY ${fy}`)}
        <table><thead><tr><th>Month</th><th class="c0">Income</th><th class="c1">Tax @ 10%</th><th class="c2">Net amount</th></tr></thead><tbody>
        ${ORDER.map(m => `<tr><td>${full(m)}${due(m) ? ' *' : ''}</td>${cells(i => round(sum(all, m, i) + oth[m][i]))}</tr>`).join('')}
        <tr class="fypg"><td>TOTAL</td>${cells(i => round(year(all, i) + othYear(i)))}</tr></tbody></table>
        <div class="fyprules">All amounts are in rupees. Income is bond interest plus Pensions &amp; Schemes. Net amount = Income − Tax.<br>Tax on bond interest is 10%, rounded up to the next rupee for each bond, and may differ from the TDS actually deducted.<br>* Expected: the month was not over on ${now.toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric'})}.<br>Figures are from the investor’s own records; please verify with Form 26AS / AIS.</div></section>`;
    };
    const half = (name, list, part) => `<section>${title(`${name} bonds, ${full(part[0])} to ${full(part[5])}`)}
      <table class="fyphalf"><colgroup><col class="psl"><col class="pisin"><col class="pamt">${'<col>'.repeat(18)}</colgroup>
      <thead><tr><th rowspan="2">Sl.</th><th rowspan="2">SIN No.</th><th rowspan="2">Amount</th>${part.map(m => `<th colspan="3" class="pm">${full(m)}</th>`).join('')}</tr>
      <tr>${part.map(() => heads).join('')}</tr></thead><tbody>
      ${list.map((r, n) => `<tr><td>${n + 1}</td><td class="pisin">${esc(r.isin ?? '')}</td><td>${inr(num(r.amount))}</td>${part.map(m => cells(i => sum([r], m, i))).join('')}</tr>`).join('')}
      <tr class="fypg"><td>Total</td><td></td><td>${inr(amount(list))}</td>${part.map(m => cells(i => sum(list, m, i))).join('')}</tr></tbody></table></section>`;
    // Monthly and Yearly print alike: six months to a table
    const halves = (name, list) => list.length ? half(name, list, ORDER.slice(0, 6)) + half(name, list, ORDER.slice(6)) : '';
    return `<div class="fyp"><h2>FY Interest &amp; Tax ${fy}</h2>${summary}${BROKERS.map(b => `<div class="fypbroker">${
      halves(`${b} Monthly`, mt.filter(r => brokerOf(r) === b))}${halves(`${b} Yearly`, yr.filter(r => brokerOf(r) === b))}${halves(`${b} Cumulative`, list('Cumulative').filter(r => brokerOf(r) === b))}</div>`).join('')}<section class="fyothp">${title('Others')}${othersTable(others, true)}</section>${finalSheet()}${taxSheet()}</div>`;
  };
  // printable page laid out like the Excel sheet: Sl. No., Amount, then every month's Interest (headed by the month), Tax and Received
  function preview(others) {
    split();  // the reloaded rows still keep rate and Monthly/Yearly together
    let page = document.querySelector('#fyPage');
    if (!page) {
      page = document.body.appendChild(document.createElement('div'));
      page.id = 'fyPage';
      page.addEventListener('click', e => {
        const id = e.target.closest('button')?.id;
        if (id === 'fyPrint') window.print();
        else if (id === 'fyClose') { page.remove(); document.body.classList.remove('fyprint'); }
      });
    }
    const ORDER = [9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7, 8];  // Jan to Dec, as in the sheet
    const whole = n => n ? String(Math.round(n)) : '';  // whole rupees, empty when there is nothing
    // Amount, then Interest, Tax, Received for each month (a yearly bond only in its own month)
    const figures = r => {
      const own = months(r);
      return [num(r.amount), ...ORDER.flatMap(m => own.includes(m) ? calc(r, m).map(x => Number(x) || 0) : [0, 0, 0])];
    };
    const add = list => Array.from({length: 37}, (_, i) => round(list.reduce((t, v) => t + v[i], 0)));
    const line = (first, v, cls = '') => `<tr class="${cls}"><td>${first}</td><td>${whole(v[0])}</td>${v.slice(1).map((n, i) => `<td class="c${i % 3}">${whole(n)}</td>`).join('')}</tr>`;
    const nameRow = g => `<tr class="fyname"><td colspan="2">${g}</td>${ORDER.map(m => `<td></td><td class="fymon c0">${MONTHS[m].toUpperCase()}</td><td></td>`).join('')}</tr>`;
    const group = (g, b) => {
      const list = rows().filter(r => groupOf(r) === g && brokerOf(r) === b).map(figures);
      return `${list.map((v, n) => line(n + 1, v)).join('')}${line('Total', add(list), 'fytot')}`;
    };
    // Monthly and Yearly share one layout: SL. No., Amount, then each month's Interest, Tax and Received
    const sheet = (group_, b) => `<div class="fywide"><table><colgroup><col class="sl"><col class="amt">${'<col>'.repeat(36)}</colgroup>
      <thead>${nameRow(group_)}<tr><th>SL. NO.</th><th>Amount</th>${ORDER.map(() => `<th class="c0">Interest</th><th class="c1">Tax</th><th class="c2">Received</th>`).join('')}</tr></thead>
      <tbody>${group(group_, b)}</tbody></table></div>`;
    // TOTAL table: every month's Interest, Tax and Received for all bonds, as on the FY page
    const monthTotals = b => {
      const t = add(rows().filter(r => !b || brokerOf(r) === b).map(figures));
      const cls = (i, k) => `fyjan c${i}${i === 0 && k < 2 ? ' janright' : i === 2 && k > 0 ? ' monthline' : ''}`;
      const lead = (a, tag = 'td') => `<${tag} class="fyjan janright">${a}</${tag}>`;
      return `<table class="fysum"><colgroup><col class="sl">${'<col>'.repeat(36)}</colgroup>
        <thead><tr class="fyname"><td class="fyjan janright">TOTAL</td>${ORDER.map((m, k) => `<td colspan="3" class="fymon fyjan c0${k > 0 ? ' monthline' : ''}${k < 2 ? ' janright' : ''}">${MONTHS[m].toUpperCase()}</td>`).join('')}</tr>
        <tr>${lead('', 'th')}${ORDER.map((_, k) => ['Interest', 'Tax', 'Received'].map((h, i) => `<th class="${cls(i, k)}">${h}</th>`).join('')).join('')}</tr></thead>
        <tbody><tr class="fytot">${lead('Sum')}${ORDER.map((_, k) => [0, 1, 2].map(i => `<td class="${cls(i, k)}">${whole(t[1 + k * 3 + i])}</td>`).join('')).join('')}</tr></tbody></table>`;
    };
    const next = String(+fy.slice(0, 4) + 1);
    page.innerHTML = `<div class="fysheet"><div class="fytools">
        <button type="button" id="fyPrint">PRINT</button><button type="button" id="fyClose">CLOSE</button></div>
      <h2>FY Interest &amp; Tax ${fy}</h2>
      <p class="fynote">Apr to Dec are ${fy.slice(0, 4)}; Jan to Mar are ${next}.</p>
      ${BROKERS.map(b => `<h3 class="fybroker">${b}</h3>${GROUPS.map(g => sheet(g, b)).join('')}`).join('')}
      ${BROKERS.map(b => `<h3 class="fybroker">${b} TOTAL</h3><div class="fypair"><div class="fywide fysumbox">${monthTotals(b)}</div></div>`).join('')}</div>`;
    // mark January's Interest, Tax and Received cells (columns 3 to 5) so only they stay blue
    page.querySelectorAll('table:not(.fysum) tr').forEach(tr => {
      let col = 0;
      for (const c of tr.cells) { if (col >= 2 && col + c.colSpan <= 5) c.classList.add('fyjan'); col += c.colSpan; }
    });
    // double lines between all the months, down to the Monthly total (not the Yearly part)
    for (const tr of page.querySelectorAll('table:not(.fysum) tr')) {
      let col = 0;
      for (const c of tr.cells) {
        const end = col + c.colSpan;  // a month ends after columns 5, 8, 11 and so on
        if (end > 5 && (end - 2) % 3 === 0) c.classList.add('monthline');
        if (col === 0 || col === 2 || col === 5) c.classList.add('janright');
        c.classList.add('fyjan');  // every month in the Monthly part gets January's blue
        col += c.colSpan;
      }
    }
    page.querySelector('.fysheet').insertAdjacentHTML('beforeend', `<h3 class="fybroker">Others</h3><div class="fywide fyothbox">${othersTable(others)}</div>` + printSheet(others));
    document.body.classList.add('fyprint');
    page.querySelectorAll('.fysheet > .fywide').forEach(el => el.style.setProperty('--fyhead', el.querySelector('thead tr').getBoundingClientRect().height + 'px'));
  }
  box.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'fyUndo') return undo();
    if (b.id === 'fyDelAll') {  // the chosen year only; the empty list stops last year's rows being copied back
      const n = rows().length;
      if (!n) return toast('Nothing to delete.', false);
      if (!confirm(`Delete all ${n} rows for ${fy}, both NUVAMA and GEOJIT? Undo can bring them back.`)) return;
      data[fy] = []; save(); return draw();
    }
    if (b.dataset.m) mon = +b.dataset.m;
    else if (b.dataset.add) { (data[fy] ||= []).push({id: 'n' + Date.now(), own: true, broker: b.dataset.b, mode: {Yearly: 'Yr', Cumulative: 'Cu'}[b.dataset.add] || 'Mt', cum: b.dataset.add === 'Cumulative', m: {}}); save(); }
    else if (b.hasAttribute('data-del')) {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Delete?'; return; }
      data[fy] = rows().filter(r => r.id !== b.closest('tr').dataset.id); save();
    }
    draw();
    if (b.dataset.add) box.querySelector(`tr[data-id="${rows().at(-1).id}"] input`).focus();  // jump to the new row
  });
  box.addEventListener('change', e => {
    if (e.target.id === 'fySel') { fy = e.target.value; return draw(); }
    const tr = e.target.closest('tr'), k = e.target.dataset.k, r = rows().find(x => x.id === tr.dataset.id);
    if (k === 'dt' && e.target.value.trim()) {
      const good = asDate(e.target.value.trim());
      if (!good) { e.target.value = r.dt || ''; return toast('Type the date as dd-mm-yy.', false); }
      r.dt = e.target.value = good;
    }
    else if (!/^\d$/.test(k)) r[k] = e.target.value.trim();
    const cum = groupOf(r) === 'Cumulative';
    // your own Amount, Rate or Date on a cumulative row is kept; empty it to get the NCD page's value back
    if (cum && ['amount', 'rate', 'dt'].includes(k)) {
      (r.keep ||= {})[k] = !!e.target.value.trim();
      if (k === 'dt' && r.dt) r.from = '20' + r.dt.split('-').reverse().join('-');
      if (!r.keep[k]) link().then(draw).catch(err => toast(err.message, false));
    }
    if (/^\d$/.test(k)) {
      const v = cum ? r.c ||= ['', '', ''] : r.m[mon] ||= ['', '', ''];
      v[k] = e.target.value === '' ? '' : Number(e.target.value);
      if (k !== '2') v[2] = '';  // Received follows the new Interest or Tax
    }
    (groupOf(r) === 'Cumulative' ? inYear(r) : calc(r, mon)).forEach((value, i) => {
      const el = tr.querySelector(`[data-k="${i}"]`);
      el.value = value; el.classList.toggle('calc', cum ? (r.c?.[i] ?? '') === '' : !isTyped(r, i));
      if (cum) el.placeholder = hint(r, i); else if (!i) el.placeholder = dueText(r);
    });
    totals();
    save();
  });
  // a new year starts with the same NCDs and empty boxes
  const carry = () => { const last = Object.keys(data).sort().filter(y => y < fy).pop();
    if (!data[fy] && last) data[fy] = data[last].map(r => ({...r, m: {}})); };
  box.addEventListener('change', e => { if (e.target.id === 'fySel') { carry(); link().then(draw).catch(err => toast(err.message, false)); } });
  // Preview sits in the top tab bar, so it loads the latest figures before opening
  document.querySelector('#fyPreview').addEventListener('click', async () => {
    try { await queue; data = await api('/api/fytax'); carry(); await link(); preview(await window.othersSheet(fy)); } catch (e) { toast(e.message, false); }
  });
  document.querySelector('[data-view=newBlank]').addEventListener('click', async () => {
    try { await queue; data = await api('/api/fytax'); carry(); await link(); draw(); } catch (e) { toast(e.message, false); }
  });
})();
