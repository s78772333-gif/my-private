// Pensions & Schemes: the OTHERS table. Blue figures are calculated; locked ones cannot be typed over.
(() => {
  const box = document.querySelector('#others');
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const JAN_DEC = MONTHS.map((_, i) => i + 1);  // the month table runs Jan to Dec, as in FY Preview
  const FY_ORDER = [4,5,6,7,8,9,10,11,12,1,2,3];  // calendar months from April to March
  const FREQ = {Monthly: 12, Quarterly: 4, 'Half-yearly': 2, Yearly: 1};  // payments a year
  const now = new Date(), start = now.getFullYear() - (now.getMonth() < 3 ? 1 : 0);
  const fyName = y => `${y}-${String(y + 1).slice(2)}`;
  let rows = [], fy = fyName(start), queue = Promise.resolve();
  const money = n => '₹' + n.toLocaleString('en-IN', {maximumFractionDigits: 2});
  const round = n => Math.round(n * 100 + 1e-7) / 100;
  const has = v => v !== undefined && v !== '' && v !== null;
  const perYear = r => FREQ[r.freq] || 12;  // a row added by hand is monthly
  const pays = (r, m) => (m - (+r.first || 1) + 12) % (12 / perYear(r)) === 0;
  // Yearly = Deposit x Rate / 100, Each payment = Yearly / payments a year, Average = Yearly / 12. These are fixed.
  // A yearly total can be typed only for a row without both Deposit and Rate, such as a pension.
  const fromRate = r => !!(+r.deposit && +r.rate);
  const yearly = r => fromRate(r) ? round(r.deposit * r.rate / 100) : has(r.yearly) ? +r.yearly : '';
  const each = r => yearly(r) === '' ? '' : round(yearly(r) / perYear(r));
  const average = r => yearly(r) === '' ? '' : Math.round(yearly(r) / 12);
  const amount = (r, y, m) => has(r.typed?.[`${y}:${m}`]) ? +r.typed[`${y}:${m}`] : pays(r, m) ? each(r) : '';
  const CALC = {yearly, pay: each, avg: average};
  const save = () => {
    const body = JSON.stringify(rows);
    queue = queue.then(() => api('/api/others', {method: 'PUT', headers: {'Content-Type': 'application/json'}, body}))
      .catch(e => toast(e.message, false));
  };
  const text = (r, k, label) => `<input data-k="${k}" class="o-${k}" aria-label="${label}" value="${esc(r[k] ?? '')}">`;
  const num = (r, k, label) => `<input type="number" step="any" min="0" inputmode="decimal" data-k="${k}" class="o-${k}" aria-label="${label}" value="${esc(r[k] ?? '')}">`;
  const figure = (r, k, label) => `<input type="number" step="any" min="0" inputmode="decimal" data-k="${k}" class="o-${k}" aria-label="${label}">`;
  // fills the calculated boxes and totals without redrawing, so the cursor stays where it is
  function fill() {
    box.querySelectorAll('tr[data-id]').forEach(tr => {
      const r = rows.find(x => x.id === tr.dataset.id);
      tr.querySelectorAll('[data-k]').forEach(el => {
        const k = el.dataset.k;
        if (k in CALC) {
          el.readOnly = k !== 'yearly' || fromRate(r);
          el.tabIndex = el.readOnly ? -1 : 0;
          if (el !== document.activeElement) el.value = CALC[k](r);
          el.classList.toggle('calc', k !== 'yearly' || fromRate(r));
        }
        else if (k === 'got') { el.value = amount(r, fy, +el.dataset.m); el.classList.toggle('calc', !has(r.typed?.[`${fy}:${el.dataset.m}`])); }
        else if (el !== document.activeElement) el.value = r[k] ?? '';  // the name appears in both tables
      });
      const total = tr.querySelector('[data-rowtotal]');
      if (total) total.textContent = money(round(FY_ORDER.reduce((t, m) => t + (Number(amount(r, fy, m)) || 0), 0)));
    });
    const sum = f => money(round(rows.reduce((t, r) => t + (Number(f(r)) || 0), 0)));
    const totals = {deposit: r => r.deposit, yearly, avg: average, year: r => FY_ORDER.reduce((t, m) => t + (Number(amount(r, fy, m)) || 0), 0)};
    for (const k in totals) box.querySelector(`[data-total="${k}"]`).textContent = sum(totals[k]);
    box.querySelectorAll('[data-month]').forEach(el => el.textContent = sum(r => amount(r, fy, +el.dataset.month)));
  }
  function draw() {
    const lefts = [...box.querySelectorAll('.scroll')].map(el => el.scrollLeft);
    const years = [...new Set([fyName(start - 1), fyName(start), fyName(start + 1), fy])].sort();
    const head = list => `<tr class="fyhead">${list.map(h => `<th>${h}</th>`).join('')}</tr>`;
    box.innerHTML = `<div class="card"><div class="delrow"><h2>OTHERS</h2><span class="fyacts"><button type="button" class="btn ghost" id="oUndo">↶ Undo</button><button type="button" class="delall" id="oDelAll">Delete all</button></span></div>
      <div class="scroll"><table class="fytable"><thead>${head(['Sl', 'Scheme', 'Deposit', 'Rate %', 'Yearly total', 'Each payment', 'Monthly average', 'Remarks', ''])}</thead>
      <tbody>${rows.map((r, n) => `<tr data-id="${esc(r.id)}"><td>${n + 1}</td><td>${text(r, 'name', 'Scheme')}</td><td>${num(r, 'deposit', 'Deposit')}</td><td>${num(r, 'rate', 'Rate %')}</td>
        <td>${figure(r, 'yearly', 'Yearly total')}</td><td>${figure(r, 'pay', 'Each payment')}</td><td>${figure(r, 'avg', 'Monthly average')}</td><td>${text(r, 'note', 'Remarks')}</td>
        <td class="fyrow"><button type="button" class="btn ghost" data-del aria-label="Delete row">✕</button></td></tr>`).join('')}</tbody>
      <tfoot><tr class="fysum"><th colspan="2">Total</th><th data-total="deposit"></th><th></th><th data-total="yearly"></th><th></th><th data-total="avg"></th><th colspan="2"></th></tr></tfoot></table></div>
      <p><button type="button" class="btn primary" id="oAdd">Add row</button></p>
      <p class="hint">Yearly total = Deposit × Rate ÷ 100. Each payment = Yearly total ÷ payments a year, and it fills that scheme’s pay months below. A row you add is paid monthly; type over the months to change that. Monthly average = Yearly total ÷ 12. Blue figures are fixed. Type a Yearly total only where Deposit or Rate % is blank.</p></div>
      <div class="card"><div class="fybar"><label>Financial year <select id="oFy">${years.map(y => `<option${y === fy ? ' selected' : ''}>${y}</option>`).join('')}</select></label>
        <span class="hint">Apr to Dec are ${fy.slice(0, 4)}; Jan to Mar are ${+fy.slice(0, 4) + 1}.</span></div>
      <div class="scroll"><table class="fytable omonths"><thead>${head(['Sl', 'Scheme', ...MONTHS, 'Year total'])}</thead>
      <tbody>${rows.map((r, n) => `<tr data-id="${esc(r.id)}"><td>${n + 1}</td><td>${text(r, 'name', 'Scheme')}</td>
        ${JAN_DEC.map(m => `<td class="om"><input type="number" step="any" min="0" inputmode="decimal" data-k="got" data-m="${m}" aria-label="${MONTHS[m - 1]} amount"></td>`).join('')}<th data-rowtotal></th></tr>`).join('')}</tbody>
      <tfoot><tr class="fysum"><th colspan="2">Total</th>${JAN_DEC.map(m => `<th class="om" data-month="${m}"></th>`).join('')}<th data-total="year"></th></tr></tfoot></table></div></div>`;
    fill();
    box.querySelectorAll('.scroll').forEach((el, i) => el.scrollLeft = lefts[i] || 0);
  }
  // once only: brings a row saved earlier in line with the Excel sheet, then leaves it to you
  function matchExcel() {
    let changed = false;
    for (const r of rows) {
      if (r.excel || r.id !== 'o1') continue;
      if (r.id === 'o1' && +r.deposit === 3000000 && +r.rate === 7.8) Object.assign(r, {rate: '', yearly: 41964});
      r.excel = 1; changed = true;
    }
    if (changed) save();
  }
  const load = async () => { await queue; rows = await api('/api/others'); matchExcel(); draw(); };
  // for the Preview: each scheme with its Jan to Dec amounts of the chosen year
  window.othersSheet = async year => {
    await load();
    return rows.map(r => ({name: r.name ?? '', deposit: Number(r.deposit) || 0, rate: r.rate ?? '',
      months: JAN_DEC.map(m => Number(amount(r, year, m)) || 0)}));
  };
  box.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'oUndo') {
      try { await queue; await api('/api/undo/newpage', {method: 'POST'}); await load(); toast('Undone.'); }
      catch (err) { toast(err.message, false); }
      return;
    }
    if (b.id === 'oDelAll') {
      if (!rows.length) return toast('Nothing to delete.', false);
      if (!confirm(`Delete all ${rows.length} rows in OTHERS? Undo can bring them back.`)) return;
      rows = []; save();
    }
    else if (b.id === 'oAdd') { rows.push({id: 'o' + Date.now(), typed: {}}); save(); }
    else if (b.hasAttribute('data-del')) {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Delete?'; return; }
      rows = rows.filter(r => r.id !== b.closest('tr').dataset.id); save();
    }
    else return;
    draw();
    if (b.id === 'oAdd') box.querySelector('tbody tr:last-child input').focus();  // the new row in the first table
  });
  // takes what is in a box of the first table into its row, then refreshes both tables
  function take(el, r) {
    const k = el.dataset.k;
    r[k] = el.value.trim();
    // a new amount also replaces what was typed under this year's months
    if (['deposit', 'rate', 'yearly'].includes(k))
      for (const month in r.typed) if (month.startsWith(fy + ':')) delete r.typed[month];
    fill();
  }
  const rowOf = el => rows.find(x => x.id === el.closest('tr')?.dataset.id);
  box.addEventListener('input', e => {  // show it below while typing
    const r = rowOf(e.target);
    if (r && e.target.dataset.k !== 'got') take(e.target, r);
  });
  box.addEventListener('change', e => {
    if (e.target.id === 'oFy') { fy = e.target.value; return draw(); }
    const r = rowOf(e.target);
    if (!r) return;
    if (e.target.dataset.k === 'got') { (r.typed ||= {})[`${fy}:${e.target.dataset.m}`] = e.target.value; fill(); }
    else take(e.target, r);
    save();
  });
  document.querySelector('[data-view=others]').addEventListener('click', () => load().catch(e => toast(e.message, false)));
})();
