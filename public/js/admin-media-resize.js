// Media library: shrink and re-encode images in the browser before upload (src/routes/admin-media.js).
document.addEventListener('submit', function (e) {
  var form = e.target;
  if (!form || !form.classList || !form.classList.contains('media-upload-form')) return;
  if (!window.IMG_RESIZE) return;
  var input = form.querySelector('input[type=file]');
  var file = input && input.files && input.files[0];
  if (!file || !window.IMG_RESIZE.isImage(file)) return; // non-image → normal upload
  e.preventDefault();
  var btn = form.querySelector('button[type=submit]');
  if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = 'Processing…'; }
  window.IMG_RESIZE.toVariants(file, { single: true }).then(function (res) {
    var v = res.variants[res.variants.length - 1];
    if (!v) throw new Error('resize failed');
    var base = file.name.replace(/\.[^.]+$/, '') || 'image';
    var fd = new FormData(form);
    fd.set('file', new File([v.blob], base + '.' + v.ext, { type: v.type }));
    fd.append('json', '1');
    return fetch(form.action, { method: 'POST', body: fd, credentials: 'same-origin' }).then(function (r) { return r.json(); });
  }).then(function (d) {
    if (d && d.ok) { window.location.assign('/admin/media'); }
    else { window.alert((d && d.error) || 'Upload failed.'); if (btn) { btn.disabled = false; btn.textContent = btn.dataset.label || 'Upload'; } }
  }).catch(function () { window.alert('Upload failed.'); if (btn) { btn.disabled = false; btn.textContent = btn.dataset.label || 'Upload'; } });
}, true);
