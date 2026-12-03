// Data the admin editors start from, delivered without inline script so the
// Content Security Policy can forbid it. Each value arrives in a
// <script type="application/json" data-global="__NAME"> block, which browsers
// never run (see jsonScript() in src/templates/base.js), and is copied to
// window.__NAME here. Loaded without defer, after the blocks and before the
// editor that reads them.
document.querySelectorAll('script[type="application/json"][data-global]').forEach(function (el) {
  var name = el.getAttribute('data-global');
  if (!/^__[A-Z_]+$/.test(name)) return;
  try { window[name] = JSON.parse(el.textContent); } catch (e) { /* leave it unset; the editor has a fallback */ }
});
