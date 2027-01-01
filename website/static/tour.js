// Tour guide: highlights each part of the opened section and explains how it works, with optional read aloud.
(() => {
  const q = s => document.querySelector(s);
  // [element, title, text, tab to open first]
  const nv = v => `.ntab-btn[data-view=${v}]`, tt = t => `.ttab-btn[data-tab=${t}]`, tb = t => `.tab-btn[data-tab=${t}]`, pv = v => `.pview-btn[data-view=${v}]`;
  const vault = (k, name) => [
    [`#${k}Form`, `Add ${name}`, 'Fill in the boxes and press Save. Passwords stay hidden on screen.'],
    [`#${k}Search`, 'Search', 'Type part of a name to find a saved entry.'],
    [`#${k}Search >> .card`, `Saved ${name}`, 'Your saved entries are listed here. Use the buttons in a row to show, change or delete it.']];
  const TOURS = {
    mutual: [
      ['#tabs1', 'Three views', 'Switch between Holdings, Summary and Analysis here.', tb('holdings')],
      ['#plusBtn', 'Upload a PDF', 'Choose your mutual fund statement to import your funds.'],
      ['#addToggle', 'Add a fund', 'No statement? Press this and type the fund in.'],
      ['#search', 'Find a fund', 'Type a fund name or folio number.'],
      ['#chips', 'Profit or loss', 'Show all funds, only those in profit, or only those in loss.'],
      ['#tbl, #cards', 'Your funds', 'Each fund with its cost, market value and profit or loss.'],
      ['#printBtn', 'Print', 'Print the funds you are viewing, or save them as a PDF.'],
      [tb('summary'), 'Summary', 'Totals for each of your statements.', tb('summary')],
      [tb('analysis'), 'Analysis', 'Charts and figures for each statement.', tb('analysis')]],
    expenditure: [
      ['#tabs2', 'Your views', 'Ledger, yearly expenses, monthly expenses and analysis.', tt('ledger')],
      ['#tImport', 'Import statement', 'Add entries from a bank statement.'],
      ['#tAddToggle', 'Add an entry', 'Press this to type money earned or spent.'],
      ['#tSearch', 'Search', 'Find entries by name or details.'],
      ['#ttbl', 'Entries', 'Every entry with money earned, money spent and the balance.'],
      [tt('annual'), 'Annual Expenses', 'Your expenses added up by year.', tt('annual')],
      [tt('monthly'), 'Monthly Expenses', 'Your expenses by month. Tap a month to see its entries.', tt('monthly')],
      [tt('analysis'), 'Analysis', 'Charts of money in, money out and where it went.', tt('analysis')]],
    newpage: [
      ['#tabs3', 'Tax Portal', 'NCD bonds, yearly interest and tax, and pensions and schemes.', nv('pageNew')],
      ['#pageNew section', 'NCD bonds', 'Yearly and Monthly bonds have separate tables. Type straight into any box. A row saves when you press Enter or move to another row.'],
      ['#pageNew section select', 'Yearly or Monthly', 'Choose how the bond pays and it moves to that table. Delete, below it, removes the bond.'],
      ['#pageNew [data-act=save]', 'Add a bond', 'Type the new bond in the row marked + and press Add.'],
      ['#pageNew section label.btn', 'Upload a PDF', 'Upload a holding statement or a bond list. The bonds are sorted into the tables for you.'],
      ['#pageNew section[data-broker=GEOJIT]', 'GEOJIT', 'Geojit has its own tables and its own Upload PDF button.'],
      ['#ncdAll', 'Totals', 'Interest collected, 10% tax and the amount received, for each broker.'],
      ['#ncdAll .ncd-both', 'NUVAMA + GEOJIT', 'The green box shows the total principal of both brokers.'],
      ['#fySel', 'Financial year', 'Pick the year, then a month, to see its interest and tax.', nv('newBlank')],
      ['#newBlank table', 'Interest and tax', 'Blue figures are calculated from Amount and Rate. Click a value to change it.'],
      ['#fyPreview', 'Preview', 'See the whole year on one page, ready to print.'],
      ['#others table', 'Pensions and schemes', 'Each payment and Monthly average are calculated for you and locked.', nv('others')],
      ['#oAdd', 'Add a scheme', 'Press to add a new row, then click its cells and type.'],
      ['#others .omonths', 'Month by month', 'Shows which months each scheme pays. Click a month to change its amount.']],
    banking: [...vault('bank', 'bank details'), ...vault('mfapp', 'fund app passwords')],
    website: [...vault('web', 'website passwords'), ...vault('misc', 'app passwords')],
  };
  TOURS.investment = [
    ['#allBank h2', 'All Bank Total', 'Your bank balances, month by month.'],
    ['#abMonths .yearnav', 'Year', 'Use the arrows to change the year.'],
    ['#abMonths [data-print]', 'Print year', 'Print the tables for the chosen year.'],
    ['#abMonths .abpick', 'Months', 'Tap a month to see its table.'],
    ['#abMonths table', 'Bank balances', 'One row for each bank. Type balances in the open boxes; totals add up on their own.'],
    ['#abMonths .abadd', 'Add value', 'Type an amount here to use with the + and − buttons.'],
    ['#abMonths .abop', 'Add or take away', 'Press + to add the amount, or − to take it away.']];
  const END = [
    ['#gUndo', 'Undo', 'Puts back what was there before your last change.'],
    ['#gBack', 'Contents', 'Goes back to the list of sections. You can restart this tour from any section.']];
  const talk = window.speechSynthesis;
  let steps, i, dir, layer, voice = false, timer;
  const start = document.createElement('button');
  start.type = 'button'; start.className = 'lockpill'; start.id = 'tourBtn'; start.textContent = 'Tour';
  start.style.cssText = 'background:none;cursor:pointer;font-family:inherit;color:var(--cy);order:10';
  q('.topbar').append(start);
  // "a >> .card" means the .card around a; with a comma list, the one on screen is taken
  const find = s => {
    const [sel, up] = s.split(' >> ');
    const el = [...document.querySelectorAll(sel)].find(e => e.getClientRects().length);
    return up ? el?.closest(up) : el;
  };
  // height of the bar that stays at the top of the screen while the page scrolls
  const barHeight = () => {
    const bar = q('.topbar');
    return ['sticky', 'fixed'].includes(getComputedStyle(bar).position) ? bar.offsetHeight + 4 : 4;
  };
  function place() {
    const el = find(steps[i][0]);
    if (!el) return;
    const [ring, card] = layer.children, r = el.getBoundingClientRect();
    const roof = el.closest('.topbar') ? 4 : barHeight(), floor = innerHeight - 4, wide = document.documentElement.clientWidth;
    // the card goes where it hides less of the highlighted part
    const h = card.offsetHeight, hidden = (from, to) => Math.max(0, Math.min(r.bottom, to) - Math.max(r.top, from));
    const below = hidden(innerHeight - 12 - h, innerHeight) <= hidden(0, 12 + h);
    card.style.top = below ? 'auto' : '12px'; card.style.bottom = below ? '12px' : 'auto';
    // the ring stays on screen, clear of the top bar and the card
    const top = Math.max(r.top - 6, below ? roof : Math.max(roof, h + 18));
    const bottom = Math.min(r.bottom + 6, below ? innerHeight - h - 18 : floor);
    const left = Math.max(r.left - 6, 2), right = Math.min(r.right + 6, wide - 2);
    ring.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${Math.max(right - left, 0)}px;height:${Math.max(bottom - top, 0)}px;box-sizing:border-box;border:2px solid var(--cy);border-radius:12px;box-shadow:0 0 0 9999px rgba(0,0,0,.65);pointer-events:none`;
  }
  const say = () => { talk?.cancel(); if (voice && layer) talk.speak(new SpeechSynthesisUtterance(`${steps[i][1]}. ${steps[i][2]}`)); };
  function show() {
    const [sel, title, text, tab] = steps[i];
    for (let k = i; k >= 0; k--) if (steps[k][3]) { q(steps[k][3])?.click(); break; }
    clearTimeout(timer);
    layer.children[1].hidden = true;  // no clicks on the old card while moving
    timer = setTimeout(() => {
      if (!layer) return;
      const el = find(sel);
      if (!el) {  // not on screen in this section, so move on
        if (i + dir < 0) dir = 1;
        i += dir;
        return i < steps.length ? show() : end();
      }
      if (!el.closest('.topbar')) {  // bring it to just under the top bar
        document.querySelectorAll('.scroll').forEach(box => box.scrollLeft = 0);
        el.scrollIntoView({block: 'start', inline: 'nearest', behavior: 'instant'});
        scrollBy(0, -barHeight() - 8);
      }
      const card = layer.children[1];
      card.hidden = false;
      card.querySelector('h2').textContent = title;
      card.querySelector('p').textContent = text;
      card.querySelector('small').textContent = `${i + 1} of ${steps.length}`;
      card.querySelector('[data-t=back]').hidden = !i;
      card.querySelector('[data-t=next]').textContent = i === steps.length - 1 ? 'Finish' : 'Next';
      place(); say();
      card.querySelector('[data-t=next]').focus({preventScroll: true});
    }, 300);
  }
  function end() {
    clearTimeout(timer); talk?.cancel(); layer.remove(); layer = null;
    const first = steps.find(s => s[3]);
    if (first) q(first[3])?.click();
    scrollTo(0, 0);
  }
  start.addEventListener('click', () => {
    // leave out buttons this section does not have, so the step numbers do not jump
    steps = [...TOURS[window.GATE?.section] || [], ...END].filter(s => !/^#g|select$|ncd-both/.test(s[0]) || q(s[0])); i = 0; dir = 1;
    layer = document.createElement('div');
    layer.style.cssText = 'position:fixed;inset:0;z-index:9999';
    layer.innerHTML = `<div></div><div class="card" hidden role="dialog" aria-label="Tour guide" style="position:fixed;left:12px;right:12px;max-width:400px;max-height:60vh;overflow:auto;margin:0 auto;background:#0d1828"><h2></h2><p style="margin:0 0 8px"></p><small style="display:block;margin-bottom:10px"></small><div style="display:flex;flex-wrap:wrap;gap:8px"><button type="button" class="btn ghost" data-t="skip">End tour</button><button type="button" class="btn ghost" data-t="voice"${talk ? '' : ' hidden'}>${voice ? 'Stop reading' : 'Read aloud'}</button><button type="button" class="btn ghost" data-t="back">Back</button><button type="button" class="btn primary" data-t="next">Next</button></div></div>`;
    layer.addEventListener('click', e => {
      const t = e.target.dataset.t;
      if (t === 'voice') { voice = !voice; e.target.textContent = voice ? 'Stop reading' : 'Read aloud'; say(); }
      else if (t === 'skip' || (t === 'next' && i === steps.length - 1)) end();
      else if (t) { dir = t === 'next' ? 1 : -1; i += dir; show(); }
    });
    document.body.append(layer); show();
  });
  addEventListener('keydown', e => { if (layer && e.key === 'Escape') end(); });
  addEventListener('resize', () => layer && place());
  // follow the highlighted part when the page is scrolled or grows as its data arrives
  const follow = () => layer && !layer.children[1].hidden && place();
  addEventListener('scroll', follow, true);
  new ResizeObserver(follow).observe(q('main'));
})();
