// NCD holdings: one table each for NUVAMA and GEOJIT
function loadNcd() {
  const page = document.querySelector('#pageNew');
  const cols = [['isin', 'SIN. NO.'], ['date', 'Pur. Date', 'date'], ['maturity', 'Maturity Date', 'date'], ['period', 'Period'], 
    ['name', 'NCD Names'], ['principal', 'Principal Amount', 'number'], ['rate', 'Rate of Interest', 'number']];
  const brokers = ['NUVAMA', 'GEOJIT'];
  let rows = [], saving = Promise.resolve();
  window.ncdSaved = () => saving;  // FY Interest & Tax waits for this before reading the bonds
  const month = new Date().toLocaleDateString('en-CA').slice(0, 7);
  // Interest = No. of NCDs x face value x rate x days / 365, where NCDs x face value is the principal
  const isCum = r => r.payout === 'cumulative' || /cumulative/i.test(r.name || '');
  const interest = (r, days) => isCum(r) ? 0 : Math.round(  // cumulative: paid only at maturity
    r.principal * r.rate * days / 36500 + 1e-6);
  // TDS: 10% of the interest, rounded up to the next rupee
  const tds = n => Math.ceil(n / 10 - 1e-9) || 0;
  // Nuvama bonds that are credited in full, with no TDS
  const NO_TDS = ['INE532F07EO3', 'INE532F07EY2', 'INE532F0EY2'];
  const noTds = (broker, isin) => broker === 'NUVAMA' && NO_TDS.includes(String(isin ?? '').trim().toUpperCase());
  // days of the current month on which the NCD is held: from its Date, up to the day before maturity
  const daysIn = r => {
    const [y, m] = month.split('-').map(Number), first = Date.UTC(y, m - 1, 1), end = Date.UTC(y, m, 1);
    const from = r.date ? Math.max(first, Date.parse(r.date)) : first, to = r.maturity ? Math.min(end, Date.parse(r.maturity)) : end;
    return Math.max(0, Math.round((to - from) / 864e5));
  };
  // Period: years from Pur. Date to Maturity Date, as a plain number (1.5 for a year and a half)
  const period = (from, to) => !from || !to || to < from ? '–' : String(Math.round((Date.parse(to) - Date.parse(from)) / 864e5 / 365.25 * 10) / 10);
  const calc = {terms: r => interest(r, daysIn(r)),
    yearly: r => r.maturity && r.maturity <= month + '-01' ? 0 : interest(r, 365)};
  // a bond pays either yearly or monthly; older entries without a choice count as monthly
  const GROUPS = [['yearly', 'Yearly'], ['monthly', 'Monthly'], ['cumulative', 'Cumulative']];
  const PAYING = GROUPS.slice(0, 2);  // cumulative bonds pay only at maturity, so they have no interest totals
  const groupOf = r => isCum(r) ? 'cumulative' : r.payout === 'yearly' ? 'yearly' : 'monthly';
  const of = (list, g) => list.filter(r => groupOf(r) === g);
  const column = {yearly: 'yearly', monthly: 'terms'};
  const figures = (list, g) => {
    const mine = of(list, g), each = mine.map(r => calc[column[g]](r));  // tax is rounded up bond by bond, as on each statement
    const amount = each.reduce((t, n) => t + n, 0), tax = each.reduce((t, n, i) => t + (noTds(mine[i].broker, mine[i].isin) ? 0 : tds(n)), 0);
    return [amount, tax, amount - tax];
  };
  const worded = (g, [amount, tax, got]) => `${g === 'yearly' ? 'Yearly' : 'Monthly'} collected: <b>${money(amount)}</b> &nbsp; Tax (10%): <b>${money(tax)}</b> &nbsp; Received: <b>${money(got)}</b>`;
  const collected = (list, g) => worded(g, figures(list, g));
  const money = n => '₹' + Number(n).toLocaleString('en-IN');
  const show = (r, k) => calc[k] ? money(calc[k](r)) : k === 'principal' ? money(r[k]) : k === 'rate' ? r[k] + '%'
    : (k === 'date' || k === 'maturity') ? r[k].split('-').reverse().join('-') : r[k] ?? '';
  const input = (r, [k, label, type = 'text']) => k === 'period' ? `<span data-period>${period(r.date, r.maturity)}</span>` : calc[k] ? (r.id ? show(r, k) : '–') :
    `<input type="${type}" data-k="${k}" aria-label="${label}" value="${esc(r[k] ?? '')}"${type === 'number' ? ' step="any" min="0"' : ''} style="width:100%;min-width:${type === 'date' ? 118 : 56}px">`;
  // every row is always open for typing; a changed row saves itself when you leave it
  const line = (r, sn, g) => `<tr data-id="${r.id || ''}" data-payout="${g}"><td>${sn}</td>${cols.map(c => `<td>${input(r, c)}${c[0] === 'name' && r.holder ? `<br><small>${esc(r.holder)}</small>` : ''}</td>`).join('')}<td><div style="display:flex;flex-direction:column;gap:4px">${
    !r.id ? '<button class="btn primary" data-act="save">Add</button>'
    : `<select data-k="payout" aria-label="Paid">${GROUPS.map(([v, t]) => `<option value="${v}"${v === g ? ' selected' : ''}>${t}</option>`).join('')}</select><button class="btn ghost" data-act="del">Delete</button>`}</div></td></tr>`;
  const sum = list => money(list.reduce((t, r) => t + r.principal, 0));
  const foot = (mine, g) => `Principal: <b>${sum(of(mine, g))}</b> &nbsp; ${g === 'cumulative' ? '(no interest collected before maturity)' : collected(mine, g)}`;
  // totals box: one column for each broker, then both added together
  const drawTotals = () => {
    const mine = x => rows.filter(r => r.broker === x);
    const lines = f => PAYING.map(([g]) => `<p style="line-height:2">${worded(g, f(g)).replaceAll(' &nbsp; ', '<br>')}</p>`).join('');
    page.querySelector('#ncdAll').innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:20px">${brokers.map((x, i) =>
      `<div${i ? ' style="border-left:1px solid var(--line);padding-left:20px"' : ''}><h2>${x} totals</h2>${lines(g => figures(mine(x), g))}</div>`).join('')
      }<div class="ncd-both"><h2>${brokers.join(' + ')}</h2><p style="line-height:2">Total principal: <b>${sum(rows.filter(r => brokers.includes(r.broker)))}</b></p></div></div>`;
  };
  const pdfs = {};
  const drawPdfs = b => {
    const list = pdfs[b] || [], when = ms => new Date(ms).toLocaleString('en-IN', {day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true});
    page.querySelector(`[data-broker="${b}"] [data-pdfs]`).innerHTML = `<tr><td colspan="${cols.length + 2}" style="color:var(--cy);font-weight:700">Uploaded PDFs</td></tr><tr><th>SL.NO.</th><th colspan="5">File name</th><th colspan="2">Uploaded on</th><th></th></tr>${
      list.map((f, i) => `<tr><td>${i + 1}</td><td colspan="5" style="overflow-wrap:anywhere">${esc(f.name)}</td><td colspan="2">${when(f.at)}</td><td><div style="display:flex;flex-direction:column;gap:4px"><button type="button" class="btn ghost" data-pdf="get" data-name="${esc(f.name)}">Download</button><button type="button" class="btn ghost" data-pdf="del" data-name="${esc(f.name)}">Delete</button></div></td></tr>`).join('') || `<tr><td colspan="${cols.length + 2}">No PDF uploaded yet.</td></tr>`}`;
  };
  // saves one typed-in row; the other rows are not redrawn, so typing elsewhere is kept
  const save = tr => {
    if (!tr.dataset.dirty) return;
    delete tr.dataset.dirty;
    const id = tr.dataset.id, broker = tr.closest('section').dataset.broker, body = {broker, payout: tr.dataset.payout};
    tr.querySelectorAll('[data-k]').forEach(i => body[i.dataset.k] = i.value);
    saving = saving.then(async () => {
      try {
        rows = await api('/api/ncd/' + id, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
        toast('Saved');
        // moved to another group, by the Paid choice or by the word cumulative in the name
        if (groupOf(rows.find(r => r.id === id) || body) !== tr.dataset.payout) return draw(broker);  // moved to the other group
        const mine = rows.filter(r => r.broker === broker), section = tr.closest('section');
        GROUPS.forEach(([g]) => section.querySelector(`[data-foot="${g}"]`).innerHTML = foot(mine, g));
        section.querySelector('[data-total]').innerHTML = sum(mine);
        drawTotals();
      } catch (err) { tr.dataset.dirty = 1; toast(err.message, false); }
    });
  };
  page.removeEventListener('focusout', page.ncdLeave);  // loadNcd can run again: keep only one listener
  page.addEventListener('focusout', page.ncdLeave = e => {
    const tr = e.target.closest('tr[data-id]');
    if (tr && tr.dataset.id && !tr.contains(e.relatedTarget)) save(tr);
  });
  page.onkeydown = e => {
    const tr = e.target.closest('tr[data-id]');
    if (e.key === 'Enter' && tr && tr.dataset.id && e.target.matches('input')) save(tr);
  };
  page.onchange = async e => {
    if (e.target.matches('select[data-k=payout]')) {
      const tr = e.target.closest('tr');
      if (tr.dataset.id) { tr.dataset.dirty = 1; save(tr); }
      return;
    }
    const inp = e.target.closest('[data-upload]');
    if (!inp || !inp.files[0]) return;
    const b = inp.closest('section').dataset.broker, form = new FormData();
    form.append('pdf', inp.files[0]);
    try {
      const d = await api('/api/ncd/pdf/' + b, {method: 'POST', body: form});
      pdfs[b] = d.files; rows = await api('/api/ncd'); toast(d.message);
      inp.value = ''; return draw(b);
    }
    catch (err) { toast(err.message, false); }
    drawPdfs(b);
  };
  const pdfClick = async btn => {
    const b = btn.closest('section').dataset.broker, url = `/api/ncd/pdf/${b}/${encodeURIComponent(btn.dataset.name)}`;
    if (btn.dataset.pdf === 'del' && btn.textContent !== 'Sure?') { btn.textContent = 'Sure?'; return; }
    try {
      if (btn.dataset.pdf === 'del') { pdfs[b] = await api(url, {method: 'DELETE'}); return drawPdfs(b); }
      const f = await api(url);
      if (window.Android) return window.Android.saveFile(f.name, f.data);
      Object.assign(document.createElement('a'), {href: 'data:application/pdf;base64,' + f.data, download: f.name}).click();
    } catch (err) { toast(err.message, false); }
  };
  const draw = b => {
    const mine = rows.filter(r => r.broker === b);
    let sn = 0;
    const head = `<tr><th>SL.NO.</th>${cols.map(c => `<th>${c[1]}</th>`).join('')}<th></th></tr>`;  // repeated above each group
    const group = ([g, title]) => `<tr><td colspan="${cols.length + 2}" style="color:var(--cy);font-weight:700">${title} bonds</td></tr>${head}${
      of(mine, g).map(r => line(r, ++sn, g)).join('')}${line({}, '+', g)}<tr><td colspan="${cols.length + 2}" data-foot="${g}">${foot(mine, g)}</td></tr>`;
    page.querySelector(`[data-broker="${b}"]`).innerHTML = `<h2 style="display:flex;align-items:center;gap:12px">${b}<img src="/static/${b.toLowerCase()}.png" alt="" style="height:40px;border-radius:6px"></h2><div class="scroll"><table class="atable"><tbody>${GROUPS.map(group).join('')}</tbody><tbody data-pdfs></tbody></table></div><p>Total principal: <b data-total>${sum(mine)}</b></p><label class="btn primary" style="display:inline-block;cursor:pointer">Upload PDF<input type="file" accept="application/pdf,.pdf" data-upload hidden></label>`;
    drawPdfs(b);
    drawTotals();
  };
  page.innerHTML = '<style>#pageNew .atable th,#pageNew .atable td{padding:8px 5px;min-width:0}#pageNew select{padding:6px 4px;font-size:.8rem;color:inherit;background:transparent}#pageNew option{color:#000;background:#fff}#pageNew [data-k=name]{min-width:230px!important}#pageNew input{padding:8px 4px;font-size:.84rem}#pageNew .atable{font-size:.84rem}#pageNew .atable td:nth-child(6){white-space:normal;min-width:150px;max-width:230px;overflow-wrap:anywhere}#pageNew .atable th{font-size:.66rem;letter-spacing:0}#pageNew .atable .btn{padding:7px 10px}#pageNew .card{padding:14px 10px}#pageNew .scroll{overflow-x:auto}#pageNew .ncd-both{background:#c8f7c5;border-radius:10px;padding:0 14px}#pageNew .ncd-both,#pageNew .ncd-both *{color:#0b4d1c;-webkit-text-fill-color:#0b4d1c}#pageNew .atable tbody th{color:var(--cy);text-transform:uppercase;text-align:left;font-weight:700}</style>' + '<div class="card" style="display:flex;justify-content:flex-end;gap:10px"><button type="button" class="btn ghost" id="ncdUndo">↶ Undo</button><button type="button" class="delall" id="ncdDelAll">Delete all</button></div>' + brokers.map(b => `<section class="card" data-broker="${b}"></section>`).join('') + '<section class="card" id="ncdAll"></section><section class="card"><h2>How the figures are calculated</h2><p class="hint" style="line-height:2">Monthly bonds: Interest = Principal × Rate × Days ÷ 36500 (Days = days held in the current month)<br>Yearly bonds: Interest = Principal × Rate ÷ 100 (nothing if matured on or before the 1st of this month)<br>Cumulative bonds: no interest until maturity<br>Each bond’s interest is rounded to the nearest rupee.<br>Tax = 10% of each bond’s interest, rounded up to the next rupee (no TDS on the Nuvama bonds INE532F07EO3 and INE532F07EY2). Received = Interest − Tax</p></section>';
  const all = () => brokers.forEach(draw);
  page.oninput = e => {  // show the period as soon as both dates are filled in
    const tr = e.target.closest('tr'), out = tr && tr.querySelector('[data-period]');
    if (tr && tr.dataset.id && e.target.matches('[data-k]')) tr.dataset.dirty = 1;
    if (out) out.innerHTML = period(tr.querySelector('[data-k=date]').value, tr.querySelector('[data-k=maturity]').value);
  };
  page.onclick = async e => {
    if (e.target.closest('#ncdUndo')) {
      try { await saving; await api('/api/undo/' + (window.GATE?.section || 'newpage'), {method: 'POST'}); rows = await api('/api/ncd'); all(); toast('Undone.'); }
      catch (err) { toast(err.message, false); }
      return;
    }
    const wipe = e.target.closest('#ncdDelAll');
    if (wipe) {
      if (!rows.length) return toast('Nothing to delete.', false);
      if (wipe.textContent !== 'Sure?') {  // a second click within 4 seconds confirms
        wipe.textContent = 'Sure?';
        setTimeout(() => wipe.textContent = 'Delete all', 4000);
        return;
      }
      try { await saving; rows = await api('/api/ncd', {method: 'DELETE'}); wipe.textContent = 'Delete all'; all(); toast('All bonds deleted. Undo brings them back.'); }
      catch (err) { toast(err.message, false); }
      return;
    }
    const file = e.target.closest('[data-pdf]');
    if (file) return pdfClick(file);
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const tr = btn.closest('tr'), id = tr.dataset.id, broker = btn.closest('section').dataset.broker, act = btn.dataset.act;
    if (act === 'del' && btn.textContent !== 'Sure?') { btn.textContent = 'Sure?'; return; }
    const body = {broker, payout: tr.dataset.payout};
    tr.querySelectorAll('[data-k]').forEach(i => body[i.dataset.k] = i.value);
    btn.disabled = true;
    try {
      rows = await api('/api/ncd' + (id ? '/' + id : ''), {method: act === 'del' ? 'DELETE' : 'POST',
        headers: {'Content-Type': 'application/json'}, body: act === 'del' ? undefined : JSON.stringify(body)});
      draw(broker);  // only this table, so typing in the other one is kept
    } catch (err) { toast(err.message, false); btn.disabled = false; }
  };
  api('/api/ncd').then(d => { rows = d; all(); }).catch(err => toast(err.message, false));
  brokers.forEach(b => api('/api/ncd/pdf/' + b).then(d => { pdfs[b] = d; if (page.querySelector(`[data-broker="${b}"] [data-pdfs]`)) drawPdfs(b); }).catch(err => toast(err.message, false)));
}
