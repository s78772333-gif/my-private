// Splits statement entries into house expenses and investments
(() => {
  const q = s => document.querySelector(s), money = v => '₹' + fmt(v), sum = (a, k) => a.reduce((t, x) => t + x[k], 0);
  const decorate = () => {
    document.querySelectorAll('#tRows button[data-tid]').forEach(del => {
      const x = tdata.txns.find(t => t.id === del.dataset.tid);
      if (!x || del.parentNode.querySelector('.kindbtn')) return;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn ghost kindbtn'; b.textContent = 'Move to investments';
      b.onclick = async () => {
        try { tRender(await api(`/api/txns/${x.id}/kind`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({kind: 'investment'})})); }
        catch (e) { toast(e.message, false); }
      };
      del.before(b);
    });
  };
  new MutationObserver(decorate).observe(q('#tRows'), {childList: true});
  q('#t-tab-investments').insertAdjacentHTML('afterbegin', '<div class="card"><h2>From bank statements</h2><div class="kpis" id="bkTotal"></div><div class="scroll"><table class="atable"><thead><tr><th>Date</th><th>Name</th><th class="n">Invested</th><th class="n">Received</th><th></th></tr></thead><tbody id="bkRows"></tbody></table></div></div>');
  // a small table beside it: the Edelweiss entries only
  const main = q('#bkRows').closest('.card'), pair = document.createElement('div');
  pair.className = 'bkpair';
  main.before(pair);
  pair.append(main);
  pair.insertAdjacentHTML('beforeend', '<div class="card edcard"><h2>Edelweiss</h2><div class="scroll"><table class="atable"><thead><tr><th>Date</th><th class="n">Invested</th><th class="n">Received</th></tr></thead><tbody id="edRows"></tbody><tfoot id="edFoot"></tfoot></table></div></div>');
  const showEdelweiss = items => {
    const list = items.filter(x => /EDELWEISS/i.test(x.name));
    const cell = (v, label) => `<td class="n${v ? '' : ' none'}" data-label="${label}">${v ? money(v) : '–'}</td>`;
    q('#edRows').innerHTML = list.map(x => `<tr><td title="${esc(x.name)}">${esc(fmtDate(x.date))}</td>${cell(x.debit, 'Invested')}${cell(x.credit, 'Received')}</tr>`).join('')
      || '<tr><td colspan="3" class="empty">No Edelweiss entries.</td></tr>';
    q('#edFoot').innerHTML = list.length ? `<tr><td>Total</td><td class="n">${money(sum(list, 'debit'))}</td><td class="n">${money(sum(list, 'credit'))}</td></tr>` : '';
  };
  // page pill under the statements table: 10 rows at a time
  const PER = 10;
  let page = 0;
  main.insertAdjacentHTML('beforeend', '<div class="recnav bknav" role="group" aria-label="Statement pages"><button type="button" aria-label="First page">&laquo;</button><button type="button" aria-label="Previous page">&#9666;</button><span></span><button type="button" aria-label="Next page">&#9656;</button><button type="button" aria-label="Last page">&raquo;</button></div>');
  const nav = main.querySelector('.bknav'), [first, prev, next, last] = nav.querySelectorAll('button');
  const paginate = () => {
    const rows = [...q('#bkRows').rows], pages = Math.max(1, Math.ceil(rows.length / PER));
    page = Math.min(Math.max(page, 0), pages - 1);
    rows.forEach((r, i) => r.classList.toggle('bkoff', Math.floor(i / PER) !== page));
    nav.querySelector('span').textContent = `Page ${page + 1} of ${pages}`;
    first.disabled = prev.disabled = page === 0;
    next.disabled = last.disabled = page === pages - 1;
  };
  [[first, () => 0], [prev, () => page - 1], [next, () => page + 1], [last, () => Infinity]]
    .forEach(([b, to]) => b.onclick = () => { page = to(); paginate(); });
  document.addEventListener('holderpicked', () => { page = 0; });
  // the table shows only the fund house; the full statement text stays in the tooltip
  const HOUSES = [['SBI MF', /SBI ?S?MF|SBISMSMF|SBI ?MUTUAL/i], ['IDBI MF', /IDBI ?(MF|MUTUAL)/i], ['HDFC MF', /HDFCC?MF|HDFC ?MF|HDFC ?MUTUAL/i],
    ['UTI MF', /UTI ?MF|UTI ?MUTUAL/i], ['Axis MF', /AXIS ?(MF|MUT|ASS)/i], ['DSP MF', /DSP/i], ['Sundaram MF', /SUNDARAM/i], ['Franklin MF', /FRANKLIN/i],
    ['ICICI Pru MF', /ICICI ?PRU/i], ['Kotak MF', /KOTAK ?(MF|MUTUAL)/i], ['Nippon MF', /NIPPON/i], ['Motilal MF', /MOTILAL/i], ['Mirae MF', /MIRAE/i],
    ['Edelweiss', /EDELWEISS/i], ['Geojit', /GEOJIT/i], ['NSE', /NSE ?INDI/i]];
  const house = name => HOUSES.find(h => h[1].test(name))?.[0] || 'Other MF';
  const show = ({items, holder: picked, holders, flows}) => {
    document.dispatchEvent(new CustomEvent('flows', {detail: flows}));
    setHolder(picked); drawHolders(holders);
    document.dispatchEvent(new CustomEvent('statements', {detail: items}));
    showEdelweiss(items);
    q('#bkTotal').innerHTML = `<div class="kpi"><span>Invested</span><b>${money(sum(items, 'debit'))}</b></div><div class="kpi"><span>Received</span><b>${money(sum(items, 'credit'))}</b></div>`;
    q('#bkRows').innerHTML = items.map(x => `<tr><td>${esc(fmtDate(x.date))}</td><td title="${esc(x.name)}">${house(x.name)}</td><td class="n${x.debit ? '' : ' none'}" data-label="Invested">${x.debit ? money(x.debit) : '–'}</td><td class="n${x.credit ? '' : ' none'}" data-label="Received">${x.credit ? money(x.credit) : '–'}</td><td><button type="button" class="btn ghost" data-house="${x.id}">Move to house</button></td></tr>`).join('')
      || '<tr><td colspan="5" class="empty">Import a statement in Expenditure. Investments appear here.</td></tr>';
    paginate();
  };
  q('#bkRows').addEventListener('click', e => {
    const id = e.target.dataset.house;
    if (id) api('/api/investments/bank/' + id, {method: 'POST'}).then(show).catch(err => toast(err.message, false));
  });
  api('/api/investments/bank').then(show).catch(() => {});
  document.addEventListener('holderpicked', () => api('/api/investments/bank').then(show).catch(() => {}));
  // picks up entries imported or moved while another tab was open
  document.querySelector('.ttab-btn[data-tab=investments]')?.addEventListener('click', () => api('/api/investments/bank').then(show).catch(() => {}));
})();
