// Media library: the Replace file control (src/routes/admin-media.js).
document.addEventListener('click', function (e) {
  var btn = e.target.closest('[data-replace-btn]');
  if (!btn) return;
  var input = btn.closest('.media-replace').querySelector('[data-replace-input]');
  input.click();
});
document.addEventListener('change', function (e) {
  var input = e.target.closest('[data-replace-input]');
  if (!input || !input.files || !input.files.length) return;
  var form = input.closest('form');
  var name = input.files[0].name;
  var msg = 'Replace this file with \u201c' + name + '\u201d? It overwrites the current file at the same URL, so every page using it updates to the new version. This can\u2019t be undone.';
  var go = function (yes) {
    if (yes) { form.requestSubmit ? form.requestSubmit() : form.submit(); }
    else { input.value = ''; }
  };
  if (window.confirmModal) {
    window.confirmModal(msg, { okLabel: 'Replace', danger: true, title: 'Replace file' }).then(go);
  } else {
    go(window.confirm(msg));
  }
});
