// Gallery block: carousel scrolling and the shared lightbox (src/templates/blocks.js).
(function () {
  var galleries = document.querySelectorAll('[data-gallery]');
  if (!galleries.length) return;
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  var lb = document.createElement('div');
  lb.className = 'gal-lightbox'; lb.hidden = true;
  lb.innerHTML = '<div class="gal-lb-backdrop" data-gal-close></div>'
    + '<button type="button" class="gal-lb-close" data-gal-close aria-label="Close">×</button>'
    + '<button type="button" class="gal-lb-nav gal-lb-prev" aria-label="Previous">‹</button>'
    + '<div class="gal-lb-stage" data-gal-stage role="dialog" aria-modal="true" aria-label="Media viewer"></div>'
    + '<button type="button" class="gal-lb-nav gal-lb-next" aria-label="Next">›</button>';
  document.body.appendChild(lb);
  var stage = lb.querySelector('[data-gal-stage]');
  var group = null, idx = 0, lastFocus = null;

  function draw() {
    var it = group[idx];
    var media = it.getAttribute('data-media');
    var src = it.getAttribute('data-src');
    var cover = it.getAttribute('data-cover');
    var alt = it.getAttribute('data-alt') || '';
    var capEl = it.querySelector('.gal-cap');
    var html = media === 'video'
      ? '<video class="gal-lb-media" src="' + esc(src) + '"' + (cover ? ' poster="' + esc(cover) + '"' : '') + ' controls autoplay playsinline></video>'
      : '<img class="gal-lb-media" src="' + esc(src) + '" alt="' + esc(alt) + '">';
    if (capEl) html += '<div class="gal-lb-cap rich">' + capEl.innerHTML + '</div>';
    stage.innerHTML = html;
  }
  function open(items, i) { group = items; idx = i; lastFocus = document.activeElement; draw(); lb.hidden = false; document.body.style.overflow = 'hidden'; lb.querySelector('.gal-lb-close').focus(); }
  function close() { lb.hidden = true; stage.innerHTML = ''; document.body.style.overflow = ''; group = null; if (lastFocus && lastFocus.focus) lastFocus.focus(); }
  function step(d) { if (!group) return; idx = (idx + d + group.length) % group.length; draw(); }

  lb.querySelectorAll('[data-gal-close]').forEach(function (b) { b.addEventListener('click', close); });
  lb.querySelector('.gal-lb-prev').addEventListener('click', function () { step(-1); });
  lb.querySelector('.gal-lb-next').addEventListener('click', function () { step(1); });
  document.addEventListener('keydown', function (e) {
    if (lb.hidden) return;
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
  });

  galleries.forEach(function (g) {
    var items = Array.prototype.slice.call(g.querySelectorAll('[data-gal-item]'));
    items.forEach(function (it, i) { it.addEventListener('click', function (e) { e.preventDefault(); open(items, i); }); });
    var track = g.querySelector('[data-gal-track]');
    function scrollByItem(d) { var first = track.querySelector('[data-gal-item]'); var w = first ? first.getBoundingClientRect().width + 16 : track.clientWidth * 0.8; track.scrollBy({ left: d * w, behavior: 'smooth' }); }
    var prev = g.querySelector('.gal-prev'), next = g.querySelector('.gal-next');
    if (prev) prev.addEventListener('click', function () { scrollByItem(-1); });
    if (next) next.addEventListener('click', function () { scrollByItem(1); });
  });
})();
