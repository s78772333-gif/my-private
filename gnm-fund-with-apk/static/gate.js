// Shows only the section that was opened. The server blocks the data of every other section.
(() => {
  const G = window.GATE, q = s => document.querySelector(s), all = s => document.querySelectorAll(s);
  token = G.token; secToken = G.sec;
  const page = {mutual: 1, expenditure: 2, investment: 2, website: 3, banking: 4}[G.section];
  if (token) { setLocked(false); if (page && G.section !== 'investment') loadDocs(); }  // the Tax Portal keeps its own PDF lists
  if (secToken) setSecLocked(false);
  if (page) showPage(page);
  else { all('main > [id^=page]').forEach(el => el.hidden = el.id !== 'pageNew'); all('#tabs1,#tabs2').forEach(el => el.hidden = true); q('#tabs3').hidden = false; loadNcd();
    all('.ntab-btn').forEach(b => b.onclick = () => all('.ntab-btn').forEach(x => {
      x.classList.toggle('active', x === b); q('#' + x.dataset.view).hidden = x !== b; }));
  }
  if (G.section === 'investment') {
    q('.ttab-btn[data-tab=investments]').click(); q('#tabs2').style.display = 'none';
    // pill bar at the top: All bank total
    const tabs = document.createElement('nav');
    tabs.className = 'tabs'; tabs.id = 'tabsInv'; tabs.setAttribute('role', 'tablist');
    tabs.innerHTML = [['allbank', 'All bank total']]
      .map(([v, name]) => `<button type="button" class="pview-btn" data-view="${v}" role="tab">${name}</button>`).join('');
    const view = v => {
      q('#pageNew').hidden = true; q('#page2').hidden = false;
      q('#t-tab-investments').dataset.view = v; sessionStorage.setItem('invView', v);  // kept after Undo reloads
      all('.pview-btn').forEach(b => { b.classList.toggle('active', b.dataset.view === v); b.setAttribute('aria-selected', b.dataset.view === v); });
    };
    tabs.onclick = e => { if (e.target.dataset.view) { view(e.target.dataset.view); scrollTo(0, 0); } };
    q('#tabs2').after(tabs);
    view('allbank');
  }
  if (G.section === 'expenditure') q('.ttab-btn[data-tab=investments]').remove();
  const css = document.createElement('style');
  css.textContent = '.pagenav,#lockState,#secLockState,#lockBtn{display:none!important}';
  document.head.appendChild(css);
  const back = document.createElement('a');
  back.id = 'gBack';
  back.href = '/'; back.textContent = '‹ Contents'; back.className = 'btn ghost';
  q('.topbar').appendChild(back);
  back.style.cssText = 'text-decoration:none';
  q('.brand p').textContent = G.title;
  // Undo: puts back what was there before the last change in this section
  const undo = document.createElement('button');
  undo.id = 'gUndo'; undo.type = 'button'; undo.textContent = '↶ Undo'; undo.className = 'btn ghost';
  undo.onclick = async () => {
    undo.disabled = true;
    try {
      await api('/api/undo/' + G.section, {method: 'POST'});
      sessionStorage.setItem('undoTab', q('.tab-btn.active, .ttab-btn.active')?.dataset.tab || '');
      sessionStorage.setItem('undone', '1');
      location.reload();
    } catch (e) { toast(e.message, false); undo.disabled = false; }
  };
  // Contents, Tour and Undo sit together in one row (above the tab bar on a phone)
  const row = document.createElement('div');
  row.id = 'gActions';
  q('#tourBtn')?.removeAttribute('style');  // so it matches the other two
  row.append(...[back, q('#tourBtn'), page && undo].filter(Boolean));
  q('.topbar').appendChild(row);
  if (sessionStorage.getItem('undone')) {
    const tab = sessionStorage.getItem('undoTab');
    if (tab) q(`[data-tab="${tab}"]`)?.click();
    sessionStorage.removeItem('undone');
    toast('Undone.', true);
  }
  // going back with the browser's Back button must not show a locked section again
  addEventListener('pageshow', e => { if (e.persisted) location.replace('/'); });
})();

// Show SBI SL and TATA CD in swapped positions
(function () {
  function swap() {
    document.querySelectorAll("table").forEach(table => {
      const rows = [...table.rows];
      const find = name => rows.find(r => r.cells[0]?.textContent.trim() === name);
      const a = find("TATA CD"), b = find("SBI SL");

      // swap only while TATA CD is still above SBI SL
      if (!a || !b || a.rowIndex > b.rowIndex) return;

      const marker = document.createComment("swap");
      a.before(marker);
      b.before(a);
      marker.replaceWith(b);
    });
  }

  new MutationObserver(swap).observe(document.body, { childList: true, subtree: true });
  swap();
})();
