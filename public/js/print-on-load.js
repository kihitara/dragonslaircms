// Print view for PDF export: prints once the fonts have loaded (src/routes/admin-export.js).
(function () {
  function go() { try { window.focus(); window.print(); } catch (e) {} }
  function ready() {
    try {
      document.querySelectorAll('details').forEach(function (d) { d.open = true; });
    } catch (e) {}
    try {
      if (document.fonts && document.fonts.ready) { document.fonts.ready.then(go, go); return; }
    } catch (e) {}
    go();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready);
  else ready();
})();
