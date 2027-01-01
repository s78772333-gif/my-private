/* Monthly SIP tracker. Banks, dates and amounts follow sheet EXP 26.
   Fixed formulas (per month):  Paid = amounts entered,  Left = bank budget - paid,
   top cards = the four banks added together. */
(() => {
  const box = $('#sipTracker');
  // bank key: [bank name, budget]
  const GROUPS = {boi: ['BOI', 4000], sbi: ['SBI 1 (GNM)', 4000], idbi: ['IDBI', 8000], main: ['SBI 2 (GB)', 25000]};
  // id | bank | day | fund | SIP amount | name used by the earlier version. Example data only: edit it in the app.
  const SEED = `f0|boi|2|Motilal|2000|MOTILAL
f1|boi|7|Nippon|2000|NIPON
f2|sbi|17|Edelweiss|2000|EDELWIS
f3|sbi|22|Mirae|2000|MIRAI
f4|idbi|10|Kotak|2000|KOTAK
f5|idbi|12|HDFC Defence|3000|HDFC DEFEN
f6|idbi|28|ICICI Cycle|1000|ICIC CYCLE
f7|idbi|13|ICICI Rural|2000|ICIC RURAL
f8|main|2|DSP BL Tax Saver|1000|DSP BL TAX S
f9|main|6|DSP BL Mid Cap|1000|DSP BL MID C
f10|main|9|SBI Energy Opp|2000|SBI ENERGYOP
f11|main|10|Franklin|2000|FRANKLIN
f12|main|14|Sundram|2000|SUNDRAM
f13|main|15|Axis Bluechip|2000|AXIS BLUCHIP
f14|main|18|HDFC Retirement|3000|HDFC RETAIR
f15|main|19|HDFC Realty Index|3000|HDFC Realty Ind
f16|main|20|HDFC Focused|3000|HDFC FOCUSD
f17|main|15|HDFC Midcap|2000|HDFC MIDCAP
f18|main|21|HDFC Midcap|1000|HDFC MIDCAP
f19|main|22|UTI New 24|2000|UTI NEW24
f20|main|20|Birla Sun Life|2000|BIRLA SUNLIFE
f21|main|28|DSP BL S&M|1000|DSP BL S&M`.split('\n').map(l => l.split('|'));
  const data = {
    v: 5,
    // the sheet's formula leaves Birla Sun Life out, so it starts as "not counted"
    funds: SEED.map(([id, group, day, name, amount]) => ({id, group, day: +day, name, amount: +amount, counted: id !== 'f20'})),
    names: Object.fromEntries(Object.entries(GROUPS).map(([k, v]) => [k, v[0]])),
    budgets: Object.fromEntries(Object.entries(GROUPS).map(([k, v]) => [k, v[1]])),
    paid: {}  // {'2026-12': {fundId: amount}}: every month starts empty
  };
  const now = new Date();
  let month = new Date(now.getFullYear(), now.getMonth(), 1), editing = false, ready = false, removing = false, removingRow = false, bankScroll = 0;
  const key = () => `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
  const rs = n => (n < 0 ? '−₹' : '₹') + Math.abs(n).toLocaleString('en-IN');
  const tone = n => n > 0 ? 'st-due' : 'st-ok';
  const amt = v => Math.max(0, +v || 0);

  // every bank still in the list; removed ones stay removed
  const bankIds = () => Object.keys(data.names);

  // with a person picked, banks marked with someone else's initials, e.g. "(GB)", are left out
  let who = '', jump = false;  // jump: show the picked person's latest statement month
  const initialsOf = name => (name || '').split(' ').filter(Boolean).map(w => w[0]).join('').toUpperCase();
  const theirs = g => {
    const tag = data.names[g]?.match(/\(([^)]+)\)/)?.[1].toUpperCase();
    return !who || !tag || tag === initialsOf(who);
  };
  const shownBanks = () => bankIds().filter(theirs);

  // ---- payments read from bank statements: worked out each time, never typed or stored twice ----
  let stmt = [], flows = [];
  document.addEventListener('flows', e => flows = e.detail || []);
  // [label, how a statement writes it, how a fund name writes it]
  const AMCS = [['SBI MF', /SBI ?S?MF|SBISMSMF|SBI ?MUTUAL/i, /^SBI\b/i], ['HDFC MF', /HDFC ?MF|HDFC ?MUTUAL/i, /^HDFC/i], ['DSP MF', /DSP/i, /DSP/i],
    ['Sundaram MF', /SUNDARAM/i, /SUNDA?RAM/i], ['UTI MF', /UTI ?MF|UTI ?MUTUAL/i, /^UTI/i], ['ICICI Pru MF', /ICICI ?PRU/i, /^ICI/i],
    ['Kotak MF', /KOTAK ?(MF|MUTUAL)/i, /KOTAK/i], ['Axis MF', /AXIS ?(MF|MUTUAL)/i, /^AXIS/i], ['Nippon MF', /NIPPON/i, /NIPP?ON/i],
    ['Motilal MF', /MOTILAL/i, /MOTILAL/i], ['Edelweiss MF', /EDELWEISS(?! ?Securities)/i, /EDELW/i], ['Mirae MF', /MIRAE/i, /MIRA/i],
    ['Franklin MF', /FRANKLIN/i, /FRANKLIN/i], ['Birla MF', /ABSL|BIRLA/i, /ABSL|BIRLA/i], ['Geojit', /GEOJIT/i, /GEOJIT/i], ['NSE', /NSE INDIA/i, /^NSE\b/i]];

  // one month of statement payments: {paid: {fundId: amount}, extra: [rows that match no fund]}
  function fromStatements(m) {
    const r = readMonth(m);
    const today = new Date(), current = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    if (m < current) return r;
    // this month and later: regular payments of the two months before are still to be given
    const [y, mm] = m.split('-').map(Number);
    for (const back of [1, 2]) {
      const d = new Date(y, mm - 1 - back, 1), prev = readMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
      // pair each earlier payment with one row already listed (same fund house and amount, date within 3 days)
      const free = [...r.extra], missing = [];
      const rows = [...prev.extra].sort((a, b) => a.day - b.day);
      for (const gap of [0, 1, 2, 3]) for (const f of rows) {
        if (f.used) continue;
        const i = free.findIndex(e => e.group === f.group && e.payee === f.payee && e.amount === f.amount && Math.abs(e.day - f.day) === gap);
        if (i >= 0) { free.splice(i, 1); f.used = true; }
      }
      for (const f of rows) if (!f.used) missing.push(f);
      for (const f of missing) {
        const fundHouse = AMCS.some(a => a[0] === f.payee) && !['Geojit', 'NSE'].includes(f.payee);
        const repeats = new Set(stmt.filter(x => x.debit > 0 && x.name.includes(f.payee)).map(x => x.date.slice(0, 7))).size > 1;
        if (fundHouse || repeats) r.extra.push({...f, id: `${f.id}|due${back}`, due: true});
      }
    }
    return r;
  }

  // the bank in your list that matches the account a statement came from, e.g. SBI + Gorle Narsimha Murty = SBI 1 (GNM)
  function accountGroup(x) {
    if (!x.acct_bank) return null;
    const same = bankIds().filter(g => data.names[g].split(' ')[0].toUpperCase() === x.acct_bank);
    const initials = initialsOf(x.acct_holder);
    const mine = same.filter(g => (data.names[g].match(/\(([^)]+)\)/)?.[1] || '').toUpperCase() === initials);
    if (mine.length === 1) return mine[0];
    // a bank listed once without initials needs no holder name to tell it apart
    return same.length === 1 && !data.names[same[0]].includes('(') ? same[0] : null;
  }

  function readMonth(m) {
    const paid = {}, extra = {};
    for (const x of stmt.filter(x => x.debit > 0 && x.date.startsWith(m))) {
      const gpay = x.name.match(/ - ([A-Za-z ]+?) \d{4}( - |$)/);  // "... - IDBI 8400 - Ref ..."
      const text = x.name.split(/ - [A-Za-z ]+? \d{4}/)[0];
      const amc = AMCS.find(a => a[1].test(text));
      const payee = amc ? amc[0] : text.replace(/^UPI Paid to /i, '').replace(/[\d*\/:_-]{4,}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 28) || 'Payment';
      const day = +x.date.slice(8, 10);
      const account = accountGroup(x);
      const same = amc && !who ? data.funds.filter(f => f.group in data.names && (!account || f.group === account) && !(f.id in paid) && amc[2].test(f.name)) : [];
      const exact = same.filter(f => Math.abs(f.amount - x.debit) < 1).sort((a, b) => Math.abs(a.day - day) - Math.abs(b.day - day));
      const fund = exact[0] || (same.length === 1 ? same[0] : null);
      if (fund) { paid[fund.id] = x.debit; continue; }
      if (/GEOJIT|NSE ?INDI|EDELWEISS ?SECURITIES/i.test(text)) continue;  // money sent to a broker is not a SIP
      const banks = gpay ? bankIds().filter(g => data.names[g].split(' ')[0].toUpperCase() === gpay[1].trim().toUpperCase()) : [];
      const chosen = data.stmtBank?.[payee];
      const group = who ? `stmt:${x.acct_bank || 'Bank'}` : chosen in data.names ? chosen : account || (banks.length === 1 ? banks[0] : 'stmt');
      let n = 0, id;
      do id = `s|${group}|${payee}|${x.debit}|${day}|${n++}`; while (id in extra);
      const row = extra[id] ||= {id, group, payee, day, name: payee, amount: 0, auto: true, counted: true};
      row.amount = x.debit;
      paid[id] = row.amount;
    }
    return {paid, extra: Object.values(extra)};
  }
  // what was typed or ticked by hand wins over the statement
  const paidIn = m => ({...fromStatements(m).paid, ...data.paid[m]});
  const fundsNow = () => [...(who ? [] : data.funds), ...fromStatements(key()).extra];
  const groupIds = () => who ? [...new Set(fundsNow().map(f => f.group))] : fromStatements(key()).extra.some(f => f.group === 'stmt') ? [...shownBanks(), 'stmt'] : shownBanks();
  const nameOf = g => data.names[g] ?? (g.startsWith('stmt:') ? g.slice(5) : 'From statements');
  document.addEventListener('holder', e => {
    if (who === e.detail) return;
    who = e.detail; editing = false; jump = !!who;
    if (!who) month = new Date(now.getFullYear(), now.getMonth(), 1);
    if (ready) draw();
  });
  document.addEventListener('statements', e => {
    stmt = e.detail;
    const last = stmt.filter(x => x.debit > 0).map(x => x.date).sort().pop();
    if (jump && last) month = new Date(+last.slice(0, 4), +last.slice(5, 7) - 1, 1);
    jump = false;
    if (ready) draw();
  });

  // the formulas
  // a bank's budget is the sum of its counted funds' SIP amounts, plus statement payments that match no fund
  const budgetOf = g => fundsNow().filter(f => f.group === g && f.counted !== false).reduce((t, f) => t + amt(f.amount), 0);

  function totals(g) {
    const paid = paidIn(key());
    const budget = budgetOf(g);
    const spent = fundsNow().filter(f => f.group === g && f.counted !== false).reduce((t, f) => t + (paid[f.id] || 0), 0);
    return {budget, spent, left: budget - spent};
  }

  function draw() {
    const top = box.querySelector('.st-list')?.scrollTop || 0;
    const groups = groupIds().map(g => {
      const head = editing && g !== 'stmt'
        ? `<div class="st-head"><input class="st-bank" data-bank="${g}" value="${esc(data.names[g])}" aria-label="Bank name"><b></b><span>Budget</span><input type="number" data-budget="${g}" value="${budgetOf(g)}" readonly tabindex="-1" aria-label="Budget, added up from the fund amounts" title="Added up from the fund amounts"></div>`
        : `<div class="st-head"><b>${esc(nameOf(g))}</b></div>`;
      const rows = (editing ? data.funds : fundsNow().sort((a, b) => a.day - b.day)).filter(f => f.group === g).map(f => f.auto && !f.due
        ? `<div class="st-row auto paid"><input type="checkbox" checked disabled aria-label="Paid"><small style="white-space:nowrap">${Math.min(f.day, new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate())} ${month.toLocaleDateString('en-US', {month: 'short'})}</small><span class="st-name">${esc(f.name)}</span><input class="n" value="${f.amount}" readonly aria-label="Paid ${esc(f.name)}, from statement"></div>`
        : f.due && !editing
        ? `<div class="st-row auto" data-id="${esc(f.id)}"><input type="checkbox" data-tick aria-label="${esc(f.name)} paid"><small style="white-space:nowrap">${Math.min(f.day, new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate())} ${month.toLocaleDateString('en-US', {month: 'short'})}</small><span class="st-name">${esc(f.name)}</span><input class="n" type="number" min="0" data-paid placeholder="${f.amount}" aria-label="Paid ${esc(f.name)}"></div>`
        : editing
        ? `<div class="st-row edit" data-id="${f.id}"><input type="checkbox" data-count ${f.counted !== false ? 'checked' : ''} aria-label="Count ${esc(f.name)} in totals" title="Count in totals"><input type="number" min="1" max="31" data-f="day" value="${f.day}" aria-label="Date"><input data-f="name" value="${esc(f.name)}" aria-label="Fund name"><input class="n" type="number" min="0" data-f="amount" value="${f.amount}" aria-label="SIP amount"><button type="button" data-del aria-label="Delete fund">×</button></div>`
        : `<div class="st-row" data-id="${f.id}"><input type="checkbox" data-tick aria-label="${esc(f.name)} paid"><small style="white-space:nowrap">${Math.min(f.day, new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate())} ${month.toLocaleDateString('en-US', {month: 'short'})}</small><span class="st-name">${esc(f.name)}${f.counted === false ? ' <small>(not counted)</small>' : ''}</span><input class="n" type="number" min="0" data-paid placeholder="${f.amount}" aria-label="Paid ${esc(f.name)}"></div>`).join('');
      const foot = !editing && rows ? `<div class="st-head st-foot" data-sum="${g}"><b></b><span>Budget <i></i></span><span>Paid <i></i></span><span>Left <strong></strong></span></div>` : '';
      return head + rows + foot;
    }).join('');
    box.innerHTML = `<div class="card st-box"><div class="st-bar"><button type="button" class="btn ghost" data-go="-1" aria-label="Previous month">‹</button><b>${month.toLocaleDateString('en-IN', {month: 'long', year: 'numeric'})}</b><button type="button" class="btn ghost" data-go="1" aria-label="Next month">›</button>${who ? '' : `<button type="button" class="btn ghost" data-edit>${editing ? 'Done' : 'Edit'}</button><button type="button" class="delall" data-wipe>Delete all</button>`}</div>
      <div class="st-sum"><div><span>Budget</span><b data-t="budget"></b></div><div><span>Paid</span><b data-t="spent"></b></div><div><span>Left</span><b data-t="left"></b></div></div>
      <div class="st-list">${groups || '<p class="empty">No investments in the uploaded statements for this month.</p>'}</div></div>
      <div class="card st-box"><div class="st-bankhead"><h3 class="st-title">Bank totals</h3><div class="st-bankbtns" id="stBankBtns"></div></div><div class="st-table" id="stBanks"></div></div>
      <div class="card st-box"><h3 class="st-title">Mutual funds</h3><div id="stMF"></div></div>`;
    refresh();
    box.querySelector('.st-list').scrollTop = top;
  }

  // updates figures and ticks in place, so typing and tapping are not interrupted by a redraw
  function refresh() {
    const all = {budget: 0, spent: 0, left: 0};
    for (const g of groupIds()) {
      const t = totals(g);
      const sumBox = box.querySelector(`input[data-budget="${g}"]`);
      if (sumBox) sumBox.value = t.budget;
      for (const k in all) all[k] += t[k];
      box.querySelectorAll(`[data-sum="${g}"]`).forEach(head => {
        const [b, p] = head.querySelectorAll('i'), left = head.querySelector('strong');
        b.textContent = rs(t.budget); p.textContent = rs(t.spent);
        left.textContent = rs(t.left); left.className = tone(t.left);
      });
    }
    for (const k in all) box.querySelector(`[data-t="${k}"]`).textContent = rs(all[k]);
    box.querySelector('[data-t="left"]').className = tone(all.left);
    drawTables(all);
    if (editing) return;
    const paid = paidIn(key());
    box.querySelectorAll('.st-list .st-row[data-id]').forEach(row => {
      const v = paid[row.dataset.id], input = row.querySelector('[data-paid]');
      row.classList.toggle('paid', v > 0);
      input.placeholder = fundsNow().find(f => f.id === row.dataset.id).amount;
      row.querySelector('[data-tick]').checked = v > 0;
      if (document.activeElement !== input) input.value = v ?? '';
    });
  }

  // show 6 rows of the bank grid; the header and total rows stay in place while the rest scroll
  let rowsWatch;
  function fitRows(wrap) {
    const table = wrap.querySelector('table');
    const fit = () => {
      const rows = table.tBodies[0].rows;
      if (!table.offsetHeight || rows.length <= 6) { wrap.style.height = wrap.style.maxHeight = ''; return; }  // hidden tab, or nothing to scroll
      const height = rows[5].offsetTop + rows[5].offsetHeight + table.tFoot.offsetHeight;
      const bars = wrap.offsetHeight - wrap.clientHeight;  // borders and the sideways scrollbar
      wrap.style.height = wrap.style.maxHeight = `${height + bars}px`;
      wrap.style.scrollPadding = `${table.tHead.offsetHeight}px 0 ${table.tFoot.offsetHeight}px`;
    };
    rowsWatch?.disconnect();
    rowsWatch = new ResizeObserver(fit);  // also runs when the tab is first shown
    rowsWatch.observe(table);
    fit();
  }

  // table 2: month (rows) by bank (columns), amounts typed in.
  function drawTables(all) {
    // December, then the 12 months of the following year, then that year's total
    const year = month.getFullYear() + (month.getMonth() === 11 ? 1 : 0);
    const months = Array.from({length: 13}, (_, i) => new Date(year - 1, 11 + i, 1));
    const id = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const num = n => n.toLocaleString('en-IN');
    const banks = who ? shownBanks() : groupIds().filter(g => g !== 'stmt');  // no "From statements" column here
    const sums = banks.map(() => 0);  // each bank's total for the year
    let grand = 0, yearIn = 0, yearOut = 0;
    const both = (r, w, net, any) => `<td class="st-flow">${[['Received', r], ['Withdrawn', w], ['Net balance', net]].map(([label, v]) => `<label><span>${label}</span><output>${any ? num(v) : ''}</output></label>`).join('')}</td>`;
    const head = banks.map(g => `<th><input data-bank="${g}" value="${esc(data.names[g])}" aria-label="Bank name">${removing ? `<button type="button" class="st-rmbank" data-rmbank="${g}" aria-label="Remove ${esc(data.names[g])}" title="Remove this bank">×</button>` : ''}</th>`).join('');
    const rows = months.map((d, i) => {
      const m = id(d);
      let total = 0, got = 0, took = 0, any = false;
      const cells = banks.map((g, j) => {
        const own = data.bankTotals?.[m]?.[g];
        const v = own ?? 0;  // typed amounts only, payments are not added in
        total += v;
        if (i) sums[j] += v;  // the first December is not part of the year
        {  // every month: received - withdrawn = balance
          const fl = data.bankFlow?.[m]?.[g] || (own === undefined ? {} : {r: own});
          got += fl.r || 0; took += fl.w || 0; any ||= fl.r !== undefined || fl.w !== undefined;
          const box1 = (k, label) => `<label><span>${label}</span><input type="text" inputmode="decimal" data-flow="${k}" data-total="${g}" data-month="${m}" value="${fl[k] !== undefined ? num(fl[k]) : ''}" aria-label="${label}, ${esc(nameOf(g))} ${m}"></label>`;
          return `<td class="st-flow">${box1('r', 'Received')}${box1('w', 'Withdrawn')}<label><span>Net balance</span><output>${own !== undefined ? num(v) : ''}</output></label></td>`;
        }
      }).join('');
      if (i) { grand += total; yearIn += got; yearOut += took; }
      return `<tr><th>${d.toLocaleDateString('en-US', {month: 'short'})} ${String(d.getFullYear()).slice(2)}</th>${cells}${both(got, took, total, any)}</tr>`;
    }).join('');
    const extra = (data.bankRows || []).filter(r => r.year === year).map(r => {
      let total = 0;
      const cells = banks.map((g, j) => {
        const own = data.bankTotals?.[r.id]?.[g];
        total += own ?? 0; sums[j] += own ?? 0;
        return `<td><input type="text" inputmode="decimal" data-total="${g}" data-month="${r.id}" value="${own !== undefined ? num(own) : ''}" aria-label="${esc(nameOf(g))} ${esc(r.name)}"></td>`;
      }).join('');
      grand += total;
      return `<tr><th class="st-xrow"><input data-row="${r.id}" value="${esc(r.name)}" aria-label="Row name">${removingRow ? `<button type="button" class="st-rmbank" data-rmrow="${r.id}" aria-label="Remove row ${esc(r.name)}" title="Remove this row">×</button>` : ''}</th>${cells}<td>${total ? num(total) : ''}</td></tr>`;
    }).join('');
    const wrap = box.querySelector('#stBanks'), left = wrap.firstChild ? wrap.scrollLeft : bankScroll, down = wrap.scrollTop;
    const on = document.activeElement?.dataset.total ? {...document.activeElement.dataset} : null;
    wrap.innerHTML = `<table class="st-grid"><thead><tr><th>Month</th>${head}<th>Total</th></tr></thead><tbody>${rows}${extra}</tbody><tfoot><tr><th>Total ${year}</th>${sums.map(v => `<td>${v ? num(v) : ''}</td>`).join('')}${both(yearIn, yearOut, grand, yearIn || yearOut || grand)}</tr></tfoot></table>`;
    box.querySelector('#stBankBtns').innerHTML = `<button type="button" class="btn ghost st-addbank" data-addrow>+ Add row</button><button type="button" class="btn ghost st-addbank" data-addbank>+ Add bank</button><button type="button" class="btn ghost st-removebank" data-removerow aria-pressed="${removingRow}">${removingRow ? 'Done removing' : '× Remove row'}</button><button type="button" class="btn ghost st-removebank" data-removebank aria-pressed="${removing}">${removing ? 'Done removing' : '× Remove bank'}</button>`;
    fitRows(wrap);
    wrap.scrollLeft = left;
    wrap.scrollTop = down;
    wrap.onscroll = () => bankScroll = wrap.scrollLeft;
    if (on) wrap.querySelector(`[data-total="${on.total}"][data-month="${on.month}"]${on.flow ? `[data-flow="${on.flow}"]` : ''}`)?.focus();

    if (who) showFlows(wrap);
    drawAllBank();
    drawMF();

  }

  // one small table per fund house, read from the month list
  function drawMF() {
    const paid = paidIn(key()), houses = new Map();
    const HOUSE = [['HDFC', /HDFC/i], ['DSP', /DSP/i], ['ICICI', /ICICI|ICIC /i], ['SBI', /^SBI/i], ['Axis', /AXIS/i], ['UTI', /UTI/i],
      ['Birla Sun Life', /BIRLA/i], ['Sundaram', /SUNDA?RA?M/i]];
    for (const f of fundsNow().filter(f => groupIds().includes(f.group)).sort((a, b) => a.day - b.day)) {
      const name = HOUSE.find(h => h[1].test(f.name))?.[0] || f.name.trim().split(/\s+/)[0];
      houses.set(name, [...(houses.get(name) || []), f]);
    }
    const total = list => list.filter(f => f.counted !== false).reduce((t, f) => t + amt(f.amount), 0);
    box.querySelector('#stMF').innerHTML = [...houses].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([name, list]) =>
      `<table class="mftable"><caption>${esc(name)} MF</caption><thead><tr><th>Day</th><th>Fund</th><th>Bank</th><th>Amount</th><th>Paid</th></tr></thead><tbody>${list.map(f =>
        `<tr><td>${f.day}</td><td>${esc(f.name)}${f.counted === false ? ' <small>(not counted)</small>' : ''}</td><td>${esc(nameOf(f.group))}</td><td>${rs(amt(f.amount))}</td><td>${paid[f.id] > 0 ? rs(paid[f.id]) : '–'}</td></tr>`).join('')}</tbody><tfoot><tr><td colspan="3">Total</td><td>${rs(total(list))}</td><td>${rs(list.filter(f => f.counted !== false).reduce((t, f) => t + amt(paid[f.id]), 0))}</td></tr></tfoot></table>`).join('')
      || '<p class="empty">No funds this month.</p>';
  }

  // the "All bank total" tab: your own list of banks and balances, saved with the tracker
  function drawAllBank() {
    let card = document.getElementById('allBank');
    if (!card) {
      card = Object.assign(document.createElement('div'), {id: 'allBank', className: 'card'});
      card.innerHTML = '<h2>All bank total</h2>';
      box.parentNode.append(card);
    }
    drawMonths(card);
  }

  // January to December tables. A month's own column and "Current" can be typed in, as can
  // January's opening column; the previous-month column is carried from the month before.
  const MROWS = [['boi', 'BOI Bs'], ['cen', 'CEN Bs'], ['bob', 'BOB Bs'], ['edel', 'EDEL Bs'], ['geo', 'GEO Bs'], ['jio', 'ICICI Jio'], ['icici', 'ICICI Bs'], ['idbi', 'IDBI Bs'], ['po', 'P O'], ['sbibs', 'SBI BS'], ['tata', 'TATA CD'], ['total', 'TOTAL'], ['brfo', 'Br/Fo'], ['sbisl', 'SBI SL'], ['all', 'ALL TOT']];
  let monthSeed = null, seedAsked = false;

  // 2026 holds the starting figures. Every other year (2020 to 2099) starts blank and
  // works the same way; months carry forward within their own year only.
  const FIRST_YEAR = 2020, LAST_YEAR = 2099;
  let viewYear = now.getFullYear(), viewMonth = now.getMonth(), lastChange = '';

  function monthValues(year) {
    const own = data.monthly || {}, pick = (key, fallback) => own[key] ?? fallback ?? null;
    const columns = fn => Object.fromEntries(MROWS.filter(([k]) => k !== 'total' && k !== 'all').map(([k]) => [k, fn(k)]));
    let tables = [], before;
    // January 2027 opens with December 2026's Current balances (locked: shown, not typed)
    const closing = year === 2027 ? monthValues(2026)[11][2] : null;
    for (let y = year; y === year; y++) {  // each year stands on its own
      const base = y === 2026, pre = base ? '' : `${y}:`, opens = base || y === FIRST_YEAR;
      if (!base) before = [0, 1, 2].map(() => columns(() => null));  // every year except 2026 starts blank
      tables = [];
      for (let m = 0; m < 12; m++) {
        const prev = opens && m === 0 ? columns(k => pick(`${pre}p.${k}`, base ? monthSeed.prev[k] : null)) : m === 0 && !base ? columns(k => closing ? closing[k] ?? null : pick(`${pre}p.${k}`, null)) : before[1];
        const mid = opens && m === 0 ? columns(k => pick(`${pre}j.${k}`, base ? monthSeed.jan[k] : null)) : columns(k => pick(`${pre}${m}m.${k}`, before[2][k]));
        const cur = columns(k => pick(`${pre}${m}.${k}`, (base ? monthSeed.cur[m]?.[k] : null) ?? before?.[2][k]));
        // an ADD VALUE makes this month's column = previous month + that value
        for (const k in mid) { const add = own[`add.${pre}${m}.${k}`]; if (add !== undefined) mid[k] = (prev[k] || 0) + add; }
        // a minus value makes Current = this month's column - that value
        for (const k in cur) { const sub = own[`sub.${pre}${m}.${k}`]; if (sub !== undefined) cur[k] = (mid[k] || 0) - sub; }
        before = [prev, mid, cur];
        tables.push(before);
      }
    }
    for (const col of tables.flat()) {
      col.total = MROWS.reduce((t, [k]) => ['total', 'brfo', 'sbisl', 'all'].includes(k) ? t : t + (col[k] || 0), 0);
      col.all = col.total - (col.brfo || 0);
    }
    return tables;
  }

  // when the month figure changes, Current moves by the same amount (so earlier minuses are kept)
  function follow(am, ak, oldMid, oldCur, newMid) {
    const value = oldCur === null || oldCur === undefined ? newMid : oldCur + newMid - (oldMid || 0);
    data.monthly[`${viewYear === 2026 ? '' : `${viewYear}:`}${am}.${ak}`] = Math.round(value * 100) / 100;
    delete data.monthly[`sub.${viewYear === 2026 ? '' : `${viewYear}:`}${am}.${ak}`];
  }

  function drawMonths(card) {
    if (!monthSeed) {
      if (seedAsked || !ready) return;
      seedAsked = true;
      fetch('/api/tracker/monthly-seed').then(r => { if (!r.ok) throw r.status; return r.json(); })
        .then(s => { monthSeed = s; card.querySelector('#abError')?.remove(); drawMonths(card); })
        .catch(e => {
          // say why the tables are missing instead of leaving the card empty
          seedAsked = false;
          let note = card.querySelector('#abError');
          if (!note) card.append(note = Object.assign(document.createElement('p'), {id: 'abError'}));
          note.textContent = `The month tables could not load${e ? ` (error ${e})` : ''}. Close the app completely, start it again, then reload this page.`;
        });
      return;
    }
    let wrap = card.querySelector('#abMonths');
    if (wrap && +wrap.dataset.year !== viewYear) { wrap.remove(); wrap = null; }
    if (!wrap) {
      const year = viewYear, pre = year === 2026 ? '' : `${year}:`, opens = year === 2026 || year === FIRST_YEAR;
      wrap = Object.assign(document.createElement('div'), {id: 'abMonths'});
      wrap.dataset.year = year;
      const short = i => new Date(year - 1, 11 + i, 1).toLocaleDateString('en-US', {month: 'short'}) + '-' + String(year - (i ? 0 : 1)).slice(-2);
      const arrow = (step, mark, label) => `<button type="button" class="btn ghost" data-step="${step}" aria-label="${label}"${year + step < FIRST_YEAR || year + step > LAST_YEAR ? ' disabled' : ''}>${mark}</button>`;
      wrap.innerHTML = `<div class="yearnav">${arrow(-1, '◀', 'Previous year')}<strong>${year}</strong>${arrow(1, '▶', 'Next year')}<button type="button" class="btn ghost" data-print>Print year</button></div><div class="abpick">${Array.from({length: 12}, (_, i) => `<button type="button" data-month="${i}">${new Date(year, i, 1).toLocaleDateString('en-US', {month: 'short'})}</button>`).join('')}</div><div class="absum"></div><p class="ablast" role="status" hidden></p><p class="abhint">Type an amount in ADD VALUE, then press + (saved in the month column) or − (taken from Current).</p>` + Array.from({length: 12}, (_, m) => {
        const title = new Date(year, m, 1).toLocaleDateString('en-US', {month: 'long', year: 'numeric'});
        const rows = MROWS.map(([k, name]) => {
          const sum = k === 'total' || k === 'all';
          const cells = [0, 1, 2].map(c => {
            const key = c === 2 ? `${pre}${m}.${k}` : m === 0 && (opens || (year !== 2026 && year !== 2027 && c === 0)) ? `${pre}${c ? 'j' : 'p'}.${k}` : c === 1 ? `${pre}${m}m.${k}` : '';
            return `<td data-cell="${m}.${c}.${k}">${key && !sum ? `<input type="text" inputmode="tel" data-mkey="${key}" aria-label="${name}, ${title}, ${c === 2 ? 'Current' : short(m + c)}">` : ''}</td>`;
          });
          const add = `<td>${sum ? '' : `<input type="text" inputmode="tel" class="abadd" data-add="${pre}${m}.${k}" data-at="${m}.${k}" aria-label="Add value, ${name}, ${title}">`}</td>`;
          return `<tr${sum ? ' class="sum"' : ''}><th>${name}</th>${cells[0]}${add}${cells[1]}${cells[2]}<td class="abx">${sum ? '' : ['+', '−'].map(op => `<button type="button" class="abop" data-op="${op}" data-at="${m}.${k}" aria-label="${op === '+' ? 'Add to' : 'Take away from'} ${name}, ${title}">${op}</button>`).join('')}</td></tr>`;
        }).join('');
        return `<table class="mtable"><caption>${title}</caption><thead><tr><th>Bank</th><th>${short(m)}</th><th>ADD VALUE</th><th>${short(m + 1)}</th><th>Current</th><th class="abx">+ / −</th></tr></thead><tbody>${rows}</tbody></table>`;
      }).join('');
      wrap.addEventListener('click', e => {
        const { op, at } = e.target.dataset;
        if (op) {
          const row = e.target.closest('tr'), box = row.querySelector('.abadd'), v = Number(box.value.replace(/[\s,]/g, '').replace(/^[+-]|[+-]$/g, ''));  // 50, +50 and 50+ all mean 50
          if (!(v > 0)) return toast('Type the amount in ADD VALUE first.', false);
          const [am, ak] = at.split('.'), key = `${box.dataset.add}`, stored = `${op === '+' ? 'add' : 'sub'}.${key}`;
          data.monthly ||= {};
          if (op === '+') {
            // add to the figure already in the month column: 3000 and 50 gives 3050
            const own = am === '0' && (viewYear === 2026 || viewYear === FIRST_YEAR) ? 'j' : `${am}m`;
            const col = monthValues(viewYear)[am], had = col[1][ak] || 0;
            data.monthly[`${viewYear === 2026 ? '' : `${viewYear}:`}${own}.${ak}`] = Math.round((had + v) * 100) / 100;
            delete data.monthly[stored];
            follow(am, ak, had, col[2][ak], Math.round((had + v) * 100) / 100);
          } else {
            // take away from the figure already in Current: 4000 and 50 gives 3950
            const col = monthValues(viewYear)[am], had = col[2][ak] ?? col[1][ak] ?? 0;
            data.monthly[`${viewYear === 2026 ? '' : `${viewYear}:`}${am}.${ak}`] = Math.round((had - v) * 100) / 100;
            delete data.monthly[stored];
          }
          const col = op === '+' ? 1 : 2, result = monthValues(viewYear)[am][col][ak];
          lastChange = `${row.cells[0].textContent}: ${op === '+' ? 'added' : 'took away'} ${v}. ${op === '+' ? row.closest('table').tHead.rows[0].cells[3].textContent : 'Current'} is now ${result}.`;
          box.value = '';
          toast(lastChange); save(); return drawMonths(card);
        }
        if ('print' in e.target.dataset) return printMonths(wrap);
        if (e.target.dataset.month) { viewMonth = +e.target.dataset.month; return drawMonths(card); }
        const step = +e.target.dataset.step;
        if (!step) return;
        viewYear += step;
        drawMonths(card);
      });
      // a box is saved when you leave it; typing the same figure again still counts
      wrap.addEventListener('input', e => e.target.dataset.typed = '1');
      wrap.addEventListener('keydown', e => { const sign = e.key === 'Enter' && e.target.dataset.add && e.target.value.trim().match(/^[+-]|[+-]$/)?.[0];
        if (sign) { e.preventDefault(); e.target.closest('tr').querySelector(`[data-op="${sign === '+' ? '+' : '−'}"]`).click(); }
        else if (e.key === 'Enter' && (e.target.dataset.mkey || e.target.dataset.add)) { e.preventDefault(); e.target.blur(); } });
      wrap.addEventListener('focusout', e => {
        const input = e.target, adding = input.dataset.add, key = input.dataset.mkey || adding;
        if (!key || adding || !ready) return;
        if (!input.dataset.typed) return;
        delete input.dataset.typed;
        const [m, c, k] = adding ? [input.dataset.at.split('.')[0], '2', input.dataset.at.split('.')[1]] : input.parentElement.dataset.cell.split('.');
        const old = monthValues(viewYear)[m][c][k], oldCur = monthValues(viewYear)[m][2][k];
        // month boxes take sums: 11881+1000, or +1000 / -500 on the amount already there
        let value = parseFloat(input.value);
        const sum = input.value.replace(/[\s,]/g, '');
        if (sum) {
          if (!/^[+-]?(\d+\.?\d*|\.\d+)([+-](\d+\.?\d*|\.\d+))*$/.test(sum)) {
            toast('Type a number or a sum, like +1000.', false);
            return drawMonths(card);
          }
          const total = sum.match(/[+-]?[\d.]+/g).reduce((t, n) => t + Number(n), adding || /^[+-]/.test(sum) ? old || 0 : 0);
          value = Math.round(total * 100) / 100;
        }
        data.monthly ||= {};
        if (c === '1') delete data.monthly[`add.${pre}${m}.${k}`];  // a typed figure replaces the worked-out one
        if (c === '2') delete data.monthly[`sub.${pre}${m}.${k}`];
        if (c === '1' && Number.isFinite(value) && value !== old) follow(m, k, old, oldCur, value);
        if (adding) { input.value = ''; if (!Number.isFinite(value)) return; }
        if (Number.isFinite(value)) data.monthly[key] = value; else delete data.monthly[key];
        // say what changed: old amount, what was added or taken away, new amount
        const after = monthValues(viewYear)[m][c][k] || 0, diff = Math.round((after - (old || 0)) * 100) / 100;
        if (diff) {
          const f = n => n.toLocaleString('en-IN', {maximumFractionDigits: 2});
          const where = `${input.closest('tr').cells[0].textContent} (${input.closest('table').tHead.rows[0].cells[[1, 3, 4][+c]].textContent})`;
          lastChange = `${where}: ${f(old || 0)} ${diff > 0 ? '+' : '−'} ${f(Math.abs(diff))} = ${f(after)}. ${diff > 0 ? 'Added' : 'Taken away'} ${f(Math.abs(diff))}.`;
          toast(lastChange);
        }
        save(); drawMonths(card);
      });
      card.append(wrap);
    }
    const tables = monthValues(viewYear);
    wrap.querySelectorAll('.mtable').forEach((t, i) => t.classList.toggle('on', i === viewMonth));
    wrap.querySelectorAll('.abpick button').forEach((b, i) => b.setAttribute('aria-pressed', i === viewMonth));
    const pre = viewYear === 2026 ? '' : `${viewYear}:`;
    const last = wrap.querySelector('.ablast');
    last.textContent = lastChange ? `✓ Last change: ${lastChange}` : ''; last.hidden = !lastChange;
    const [before, , current] = tables[viewMonth], diff = current.all - before.all;
    const fmt = v => v.toLocaleString('en-IN', {maximumFractionDigits: 2});
    wrap.querySelector('.absum').innerHTML = [['Total in banks', fmt(current.total)], ['After Br/Fo', fmt(current.all)], ['Change from last month', (diff > 0 ? '+' : '') + fmt(diff)]]
      .map(([label, v]) => `<div><small>${label}</small><b>${v}</b></div>`).join('');
    wrap.querySelectorAll('[data-cell]').forEach(td => {
      const [m, c, k] = td.dataset.cell.split('.'), v = tables[m][c][k], input = td.firstElementChild;
      const text = v === null ? '' : String(Math.round(v * 100) / 100);
      if (input) input.value = text; else td.textContent = text;
    });
  }

  // prints the year like the Word sheet: A4 landscape, three months on each page
  function printMonths(wrap) {
    document.getElementById('abPrint')?.remove();
    const out = Object.assign(document.createElement('div'), {id: 'abPrint'});
    const tables = [...wrap.querySelectorAll('.mtable')];
    for (let q = 0; q < 12; q += 3) {
      const page = out.appendChild(document.createElement('section'));
      page.innerHTML = `<h2>All bank total</h2><h3>${wrap.dataset.year}</h3><div></div>`;
      tables.slice(q, q + 3).forEach(t => {
        const copy = t.cloneNode(true), typed = t.querySelectorAll('input');
        copy.querySelectorAll('input').forEach((input, i) => input.replaceWith(typed[i].value));
        page.lastElementChild.append(copy);
      });
    }
    document.body.append(out);
    document.body.classList.add('abprint');
    // cleared on the next touch, so other print buttons are not affected
    addEventListener('pointerdown', () => { document.body.classList.remove('abprint'); out.remove(); }, {once: true, capture: true});
    if (window.Android?.printLandscape) Android.printLandscape(); else window.print();
  }

  // a picked person's Bank totals come straight from their statements: nothing to type
  function showFlows(wrap) {
    const two = n => n.toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
    const cells = (r, w) => `<td>${two(r)}</td><td>${two(w)}</td><td class="${r < w ? 'st-due' : 'st-ok'}">${r < w ? '−' : ''}${two(Math.abs(r - w))}</td>`;
    const rows = flows.map(f => `<tr><th>${new Date(+f.month.slice(0, 4), +f.month.slice(5) - 1, 1).toLocaleDateString('en-US', {month: 'short'})} ${f.month.slice(2, 4)}</th><td>${esc(f.bank)}</td>${cells(f.received, f.withdrawn)}</tr>`).join('');
    const sum = k => flows.reduce((t, f) => t + f[k], 0);
    wrap.innerHTML = `<table class="st-grid st-flows"><thead><tr><th>Month</th><th>Bank</th><th>Received</th><th>Withdrawn</th><th>Net balance</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><th>Total</th><td></td>${cells(sum('received'), sum('withdrawn'))}</tr></tfoot></table>`;
    box.querySelector('#stBankBtns').innerHTML = '';
    fitRows(wrap);
  }

  async function save() {
    try {
      const res = await fetch('/api/tracker', {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)});
      if (!res.ok) throw 0;
    } catch { toast('Could not save. Try again.', false); }
  }

  box.addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t || !ready) return;
    if ('addbank' in t.dataset) {
      const g = 'b' + Date.now();
      data.names[g] = 'New bank'; data.budgets[g] = 0;
      save(); draw();
      return box.querySelector(`#stBanks [data-bank="${g}"]`).select();
    }
    if ('addrow' in t.dataset) {
      const r = {id: 'r' + Date.now(), year: month.getFullYear() + (month.getMonth() === 11 ? 1 : 0), name: 'New row'};
      (data.bankRows ||= []).push(r);
      save(); draw();
      return box.querySelector(`#stBanks [data-row="${r.id}"]`).select();
    }
    if ('wipe' in t.dataset) {
      if (!data.funds.length && !Object.keys(data.paid).length && !Object.keys(data.bankTotals || {}).length && !data.bankRows?.length) return toast('Nothing to delete.', false);
      if (!confirm('Delete ALL SIP funds, paid amounts and bank totals for every month? Your banks stay. This cannot be undone.')) return;
      data.funds = []; data.paid = {}; data.bankTotals = {}; data.bankFlow = {}; data.bankRows = [];
      save();
    }
    else if (t.dataset.rmrow) {
      const r = data.bankRows.find(x => x.id === t.dataset.rmrow);
      if (!confirm(`Remove the row "${r.name}" and its amounts? This cannot be undone.`)) return;
      data.bankRows = data.bankRows.filter(x => x !== r);
      delete data.bankTotals?.[r.id];
      if (!data.bankRows.some(x => x.year === r.year)) removingRow = false;
      save();
    }
    else if ('removebank' in t.dataset) { removing = !removing; removingRow = false; }
    else if ('removerow' in t.dataset) {
      const year = month.getFullYear() + (month.getMonth() === 11 ? 1 : 0);
      if (!removingRow && !data.bankRows?.some(r => r.year === year)) return toast('No added rows to remove. Month rows are fixed.', false);
      removingRow = !removingRow; removing = false;
    }
    else if (t.dataset.rmbank) {
      const g = t.dataset.rmbank, n = data.funds.filter(f => f.group === g).length;
      if (!confirm(`Remove ${data.names[g]}?${n ? ` Its ${n} fund${n > 1 ? 's' : ''} will be deleted too.` : ''} Its amounts for every month will leave the totals. This cannot be undone.`)) return;
      data.funds = data.funds.filter(f => f.group !== g);
      delete data.names[g]; delete data.budgets[g];
      for (const m of [...Object.values(data.bankTotals || {}), ...Object.values(data.bankFlow || {})]) delete m[g];
      removing = false;
      save();
    }
    else if (t.dataset.go) month = new Date(month.getFullYear(), month.getMonth() + +t.dataset.go, 1);
    else if ('edit' in t.dataset) editing = !editing;
    else if (t.dataset.add) { data.funds.push({id: 'f' + Date.now(), group: t.dataset.add, day: 1, name: 'New fund', amount: 1000, counted: true}); save(); }
    else if ('del' in t.dataset) {
      if (!confirm('Delete this fund? Its paid amounts will no longer be counted.')) return;
      data.funds = data.funds.filter(f => f.id !== t.closest('[data-id]').dataset.id); save();
    }
    draw();
  });
  box.addEventListener('input', e => {  // the budget follows the amount while you type
    const t = e.target;
    if (!ready || t.dataset.f !== 'amount') return;
    data.funds.find(f => f.id === t.closest('[data-id]').dataset.id).amount = amt(t.value);
    refresh();
  });
  box.addEventListener('change', e => {
    if (!ready) return draw();
    const t = e.target, id = t.closest('[data-id]')?.dataset.id, f = fundsNow().find(x => x.id === id);
    if (t.dataset.row) {  // the name of an added row
      const r = data.bankRows.find(x => x.id === t.dataset.row);
      r.name = t.value.trim() || r.name; t.value = r.name;
      return save();
    }
    if (t.dataset.flow) {  // the balance is what gets counted in the totals
      const {flow, total: g, month: m} = t.dataset;
      const all = (data.bankFlow ||= {})[m] ||= {}, totalsOf = (data.bankTotals ||= {})[m] ||= {};
      const fl = all[g] ||= totalsOf[g] === undefined ? {} : {r: totalsOf[g]};
      const v = t.value.replace(/[,₹\s]/g, '');
      if (v === '') delete fl[flow]; else if (+v >= 0) fl[flow] = +v;
      if (fl.r === undefined && fl.w === undefined) delete totalsOf[g];
      else totalsOf[g] = Math.round(((fl.r || 0) - (fl.w || 0)) * 100) / 100;
    }
    else if (t.dataset.total) {  // bank totals are typed by hand; clearing a cell empties it
      delete data.bankFlow?.[t.dataset.month]?.[t.dataset.total];  // a figure typed directly replaces received and withdrawn
      const own = (data.bankTotals ||= {})[t.dataset.month] ||= {};
      const v = t.value.replace(/[,₹\s]/g, '');
      if (v === '') delete own[t.dataset.total]; else if (+v >= 0) own[t.dataset.total] = +v;
    }
    else if (t.dataset.bank) {  // clearing the name of an added bank with no funds removes it
      const g = t.dataset.bank, name = t.value.trim();
      if (name) data.names[g] = name;
      else if (!(g in GROUPS) && !data.funds.some(f => f.group === g)) {
        delete data.names[g]; delete data.budgets[g];
        for (const m of [...Object.values(data.bankTotals || {}), ...Object.values(data.bankFlow || {})]) delete m[g];
      }
      save();
      return setTimeout(() => {  // redraws every table with the new name, keeping the cursor where it moved to
        const on = {...document.activeElement?.dataset};
        draw();
        if (on.total) box.querySelector(`[data-total="${on.total}"][data-month="${on.month}"]${on.flow ? `[data-flow="${on.flow}"]` : ''}`)?.focus();
      });
    }
    else if ('give' in t.dataset) {  // sent: corrects this month's payment; not sent yet: changes the SIP amount
      const paid = data.paid[key()] ||= {};
      if (t.value === '') return refresh();
      if (paidIn(key())[id] > 0) paid[id] = amt(t.value); else f.amount = amt(t.value);
    }
    else if ('count' in t.dataset) f.counted = t.checked;
    else if (t.dataset.f) f[t.dataset.f] = t.dataset.f === 'name' ? t.value.trim() || f.name : t.dataset.f === 'day' ? Math.min(31, Math.max(1, Math.round(+t.value) || f.day)) : amt(t.value);
    else {
      const paid = data.paid[key()] ||= {};
      const listed = id in fromStatements(key()).paid;  // a statement payment is switched off with a 0
      if ('tick' in t.dataset) { if (t.checked) { if (listed) delete paid[id]; else paid[id] = f.amount; } else if (listed) paid[id] = 0; else delete paid[id]; }
      else if (t.value === '') delete paid[id];
      else paid[id] = amt(t.value);
      if (!t.dataset.total) t.blur();  // lets the row above show the same figure
    }
    save();
    if (t.dataset.total || 'give' in t.dataset) setTimeout(editing && 'give' in t.dataset ? draw : refresh); else refresh();  // lets Tab reach the next cell first
  });

  draw();
  // changes are accepted only after the saved copy has loaded, so it is never overwritten by the starting list
  fetch('/api/tracker').then(r => { if (!r.ok) throw 0; return r.json(); })
    .then(d => { if (d.funds) {
        if (!(d.v >= 4)) {  // very old saved list: put funds in the sheet's banks, keeping paid amounts
          d.funds.forEach(f => { const r = SEED.find(x => x[0] === f.id); if (r) f.group = r[1]; });
          d.budgets = {...data.budgets};
          d.names = {...data.names};
        }
        if (!(d.v >= 5)) {  // tidy the names, leaving any you changed yourself
          d.funds.forEach(f => { const r = SEED.find(x => x[0] === f.id); if (r && f.name.replace(/\s+/g, ' ').trim() === r[5]) f.name = r[3]; });
          const order = SEED.map(r => r[0]), pos = f => order.indexOf(f.id) < 0 ? 99 : order.indexOf(f.id);
          d.funds.sort((x, y) => pos(x) - pos(y));
          d.v = 5;
        }
        Object.assign(data, d);
      } ready = true; draw(); })
    .catch(() => toast('Could not load the tracker. Reopen the app.', false));
})();
