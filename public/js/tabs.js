// Tabs block: tab switching, groups and arrow-key navigation (src/templates/blocks.js).
document.querySelectorAll('[data-tabs]').forEach(function (root) {
  var tabs = Array.prototype.slice.call(root.querySelectorAll('[data-tab]'));
  var panels = Array.prototype.slice.call(root.querySelectorAll('[data-tab-panel]'));
  if (!tabs.length) return;
  var toggles = Array.prototype.slice.call(root.querySelectorAll('[data-group-toggle]'));
  var gpanels = Array.prototype.slice.call(root.querySelectorAll('[data-group-panel]'));
  function openGroup(gi) {
    toggles.forEach(function (b, j) { b.setAttribute('aria-expanded', j === gi ? 'true' : 'false'); });
    gpanels.forEach(function (p, j) { p.hidden = j !== gi; });
  }
  function activate(idx, focus) {
    var key = String(idx);
    tabs.forEach(function (t) {
      var on = t.getAttribute('data-tab') === key;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
      if (on) { var g = t.closest('[data-group]'); if (g) openGroup(Number(g.getAttribute('data-group'))); }
    });
    panels.forEach(function (p) { p.hidden = p.getAttribute('data-tab-panel') !== key; });
  }
  toggles.forEach(function (btn, gi) {
    btn.addEventListener('click', function () {
      openGroup(gi);
      var first = gpanels[gi] && gpanels[gi].querySelector('[data-tab]');
      if (first) activate(Number(first.getAttribute('data-tab')));
    });
  });
  tabs.forEach(function (tab) {
    tab.setAttribute('role', 'tab');
    tab.tabIndex = tab.getAttribute('aria-selected') === 'true' ? 0 : -1;
    tab.addEventListener('click', function () { activate(Number(tab.getAttribute('data-tab'))); });
    tab.addEventListener('keydown', function (e) {
      var pos = tabs.indexOf(tab), n = tabs.length, to = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') to = (pos + 1) % n;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') to = (pos - 1 + n) % n;
      else if (e.key === 'Home') to = 0;
      else if (e.key === 'End') to = n - 1;
      if (to !== null) { e.preventDefault(); activate(Number(tabs[to].getAttribute('data-tab')), true); }
    });
  });
});
