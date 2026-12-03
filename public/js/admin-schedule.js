// Article editor: the schedule-publishing controls (src/routes/admin-articles.js).
(function () {
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-schedule-btn]');
    if (!b) return;
    var local = document.getElementById('scheduled_at_local');
    var hidden = document.getElementById('scheduled_for');
    if (local && hidden) hidden.value = local.value ? new Date(local.value).toISOString() : '';
  });
  document.querySelectorAll('[data-localtime]').forEach(function (el) {
    var iso = el.getAttribute('data-localtime'); if (!iso) return;
    var d = new Date(iso); if (!isNaN(d)) el.textContent = d.toLocaleString();
  });
})();
