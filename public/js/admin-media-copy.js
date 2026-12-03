// Media library: copy a file URL to the clipboard (src/routes/admin-media.js).
document.addEventListener('click', function (e) {
  var btn = e.target.closest('[data-copy]');
  if (!btn) return;
  var input = btn.closest('.media-copy').querySelector('input');
  input.focus(); input.select();
  var done = function () { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy'; }, 1500); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(input.value).then(done, done);
  else { try { document.execCommand('copy'); } catch (err) {} done(); }
});
