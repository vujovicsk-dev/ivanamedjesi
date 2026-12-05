/*
 * desktop-scroll.js — klizač sa desne strane ekrana (samo na računaru).
 * Povlačenjem klizača, klikom na traku ili točkićem miša bilo gde na stranici
 * pomera se sadržaj aplikacije gore-dole. Na telefonu se ne prikazuje.
 */
(function () {
  var mq = window.matchMedia('(pointer: fine) and (min-width: 700px)');

  var css = document.createElement('style');
  css.textContent =
    '#imScroll{position:fixed;top:8px;bottom:8px;right:6px;width:14px;z-index:9999;border-radius:999px;background:rgba(90,56,37,.12);display:none;cursor:pointer}' +
    '#imScroll .t{position:absolute;left:2px;right:2px;top:0;min-height:48px;border-radius:999px;background:#5A3825;box-shadow:0 1px 3px rgba(0,0,0,.25);cursor:grab;transition:background .15s}' +
    '#imScroll:hover .t,#imScroll.drag .t{background:#6B1C2A}' +
    '#imScroll.drag .t{cursor:grabbing}' +
    'body.im-drag{user-select:none;-webkit-user-select:none}';
  document.head.appendChild(css);

  var track = document.createElement('div');
  track.id = 'imScroll';
  track.setAttribute('aria-hidden', 'true');
  var thumb = document.createElement('div');
  thumb.className = 't';
  track.appendChild(thumb);

  function main() { return document.querySelector('.gb-scroll'); }

  var dragging = null;

  function update() {
    var m = main();
    if (!mq.matches || !m) { track.style.display = 'none'; return; }
    var max = m.scrollHeight - m.clientHeight;
    if (max <= 2) { track.style.display = 'none'; return; }
    track.style.display = 'block';
    var th = track.clientHeight;
    var h = Math.max(48, Math.round(th * m.clientHeight / m.scrollHeight));
    thumb.style.height = h + 'px';
    thumb.style.top = Math.round((th - h) * (m.scrollTop / max)) + 'px';
  }

  thumb.addEventListener('pointerdown', function (e) {
    var m = main(); if (!m) return;
    e.preventDefault(); e.stopPropagation();
    dragging = { y: e.clientY, top: m.scrollTop };
    track.classList.add('drag'); document.body.classList.add('im-drag');
    thumb.setPointerCapture(e.pointerId);
  });
  thumb.addEventListener('pointermove', function (e) {
    if (!dragging) return;
    var m = main(); if (!m) return;
    var free = track.clientHeight - thumb.offsetHeight;
    var max = m.scrollHeight - m.clientHeight;
    if (free > 0) m.scrollTop = dragging.top + (e.clientY - dragging.y) * max / free;
    update();
  });
  function stop() { dragging = null; track.classList.remove('drag'); document.body.classList.remove('im-drag'); }
  thumb.addEventListener('pointerup', stop);
  thumb.addEventListener('pointercancel', stop);

  // klik na traku: skok na to mesto
  track.addEventListener('pointerdown', function (e) {
    if (e.target !== track) return;
    var m = main(); if (!m) return;
    var r = track.getBoundingClientRect();
    var free = track.clientHeight - thumb.offsetHeight;
    var pos = Math.min(Math.max(e.clientY - r.top - thumb.offsetHeight / 2, 0), free);
    m.scrollTo({ top: free > 0 ? pos / free * (m.scrollHeight - m.clientHeight) : 0, behavior: 'smooth' });
  });

  // točkić miša van kolone aplikacije (sa strane) takođe pomera sadržaj
  document.addEventListener('wheel', function (e) {
    if (!mq.matches) return;
    var m = main();
    if (!m || m.contains(e.target)) return;
    m.scrollTop += e.deltaY;
  }, { passive: true });

  document.addEventListener('scroll', update, true);
  window.addEventListener('resize', update);
  if (mq.addEventListener) mq.addEventListener('change', update);
  setInterval(update, 400);

  function init() { document.body.appendChild(track); update(); }
  if (document.body) init(); else document.addEventListener('DOMContentLoaded', init);
})();
