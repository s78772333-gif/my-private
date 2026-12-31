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
