/* =====================================================================
 * band-lanes.js  -  the bar being played, drawn: four players, the beat
 * ---------------------------------------------------------------------
 * The picture on the band card, in the place a video has on other songs. One
 * bar at a time: a row for each player, a mark for each note (high notes sit
 * higher, long notes are longer, loud notes are brighter) and a line that moves
 * with the sound. Each row is also a button: tap to mute that player, hold (or
 * Shift+Enter) to hear only them.
 *
 *   html()                 the rows, their canvas, the beat and the numbered bars
 *   mount(card, o)  ->  { bar(position), refresh(), dispose() }
 *       o: { transport, names(), muted(lane), solo(), onMute(lane), onSolo(lane) }
 *       bar() on every beat, refresh() when a name, a mute or the state changed
 *
 * Pure, for the tests: mark(note, rowHeight) -> { y, thick }, columns(bars)
 *
 * It reads transport.notes() and transport.position(), so the picture and the
 * sound share one clock. It draws only while it plays and can be seen. Reduced
 * motion: no moving line, one drawing per bar. Colors: the app's tokens, each lane
 * its button's own (band.css), read again when the theme or accent changes.
 * music/sw.js CORE must precache this file. Loads before band-ui.js.
 * ===================================================================== */
(function (global) {
  'use strict';
  var LANES = ['drums', 'bass', 'keys', 'guitar'];
  var LOWEST = { bass: 28, keys: 48, guitar: 45 }, HOLD_MS = 480;
  function clamp(n) { return Math.max(0, Math.min(1, n)); }
  // Drums have three heights: kick low, snare and clap in the middle, the rest on top.
  function pitch(n) { return n.lane === 'drums' ? (n.midi === 36 ? 0.8 : n.midi === 38 || n.midi === 40 ? 0.5 : 0.2) : 1 - clamp((n.midi - LOWEST[n.lane]) / 30); }
  function mark(n, row) {
    var thick = Math.max(2, Math.min(7, row * 0.31));
    return { y: 1 + pitch(n) * (row - thick - 2), thick: thick };
  }
  function columns(bars) { return bars <= 8 ? bars : bars % 8 === 0 ? 8 : Math.ceil(bars / 2) <= 10 ? Math.ceil(bars / 2) : 8; }

  function html() {
    return {
      lanes: '<div class="bv-lanes" data-bdlanes role="group" aria-label="Players"><canvas aria-hidden="true"></canvas>'
        + LANES.map(function (l) { return '<button class="bv-lane" type="button" data-lane="' + l + '" aria-pressed="true"><span></span></button>'; }).join('') + '</div>',
      bars: '<div class="bv-pulse" data-bdbeats aria-hidden="true"><i></i><i></i><i></i><i></i></div><div class="bv-bars" data-bdbars aria-hidden="true"></div>'
    };
  }

  function mount(card, o) {
    var box = card.querySelector('[data-bdlanes]'), canvas = box.querySelector('canvas'), ink = canvas.getContext('2d');
    var bars = card.querySelector('[data-bdbars]'), beats = card.querySelector('[data-bdbeats]').children;
    var still = global.matchMedia ? global.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
    var paint = {}, font = '', seen = '', raf = 0, visible = true, gone = false;

    function playing() { return o.transport.status() === 'playing'; }
    function colors() {
      var css = getComputedStyle(card);
      [['row', '--surface-2'], ['line', '--line'], ['beat', '--line-strong'], ['live', '--txt'], ['word', '--txt-soft']].forEach(function (x) { paint[x[0]] = css.getPropertyValue(x[1]).trim(); });
      LANES.forEach(function (l) { paint[l] = getComputedStyle(box.querySelector('[data-lane="' + l + '"]')).color; }); // its button's
      font = css.fontFamily;
    }
    function draw() {
      var w = canvas.clientWidth, h = canvas.clientHeight, p = o.transport.position();
      if (!w || !h || !p) return;
      var part = o.transport.notes(), on = playing(), moving = on && !still.matches;
      var phase = (p.tick - p.bar * p.barTicks) / p.barTicks, solo = o.solo(), names = o.names();
      var key = [part.id, on, moving ? Math.floor(phase * w) : on ? 0 : phase, w, h, solo, LANES.map(function (l) { return o.muted(l) + names[l]; })].join('|');
      if (key === seen) return;
      seen = key;
      if (!font) colors();
      var scale = Math.min(global.devicePixelRatio || 1, 2), W = Math.round(w * scale), H = Math.round(h * scale);
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      ink.setTransform(scale, 0, 0, scale, 0, 0); ink.clearRect(0, 0, w, h);
      var left = 54, width = w - left - 2, row = h / 4;
      ink.textBaseline = 'middle'; ink.font = '600 12px ' + font;
      LANES.forEach(function (l, i) {
        ink.fillStyle = paint.word; ink.fillText(names[l], 4, (i + 0.5) * row, left - 8);
        ink.fillStyle = paint.row; ink.fillRect(left, row * i + 1, width, row - 2);
      });
      for (var j = 0; j < 16; j++) { ink.fillStyle = j % 4 ? paint.line : paint.beat; ink.fillRect(left + j * width / 16, 0, 1, h); }
      part.notes.forEach(function (n) {
        var i = LANES.indexOf(n.lane), end = n.at + (i === 0 ? Math.min(0.04, n.len) : n.len);
        var heard = solo ? solo === n.lane : !o.muted(n.lane), live = moving && phase >= n.at && phase < end;
        var x = left + Math.max(0, n.at) * width, len = Math.max(2, left + Math.min(1, end) * width - x - 1), m = mark(n, row);
        ink.globalAlpha = !heard ? 0.13 : live ? 1 : Math.min(0.95, 0.5 + n.vel * 0.6);
        ink.fillStyle = live && heard ? paint.live : paint[n.lane];
        ink.beginPath();
        if (ink.roundRect) ink.roundRect(x, i * row + m.y, len, m.thick, 2); else ink.rect(x, i * row + m.y, len, m.thick);
        ink.fill();
      });
      ink.globalAlpha = 1;
      if (!still.matches) { ink.fillStyle = paint.live; ink.fillRect(left + phase * width, 0, 2, h); }
    }
    function loop() { raf = 0; if (gone) return; draw(); start(); }
    function start() { if (!raf && !gone && visible && playing() && !still.matches && canvas.clientWidth) raf = requestAnimationFrame(loop); }
    function wake() { if (gone) return; draw(); start(); }

    // The song panel can be scrolled away, docked or covered: then nothing is drawn.
    var eye = global.IntersectionObserver ? new IntersectionObserver(function (list) { visible = list[list.length - 1].isIntersecting; if (visible) wake(); }) : null;
    if (eye) eye.observe(canvas);
    var size = global.ResizeObserver ? new ResizeObserver(function () { seen = ''; wake(); }) : null;
    if (size) size.observe(canvas);
    var theme = global.MutationObserver ? new MutationObserver(function () { font = seen = ''; wake(); }) : null;
    if (theme) theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });

    var drops = [];
    Array.prototype.forEach.call(box.querySelectorAll('.bv-lane'), function (b) {
      var lane = b.getAttribute('data-lane'), timer = null, held = false, moved = false, x = 0, y = 0;
      function drop() { clearTimeout(timer); timer = null; }
      drops.push(drop);
      b.addEventListener('pointerdown', function (e) {
        drop(); held = moved = false; x = e.clientX; y = e.clientY;
        if (e.button === 0) timer = setTimeout(function () { held = true; o.onSolo(lane); }, HOLD_MS);
      });
      b.addEventListener('pointermove', function (e) { if (Math.abs(e.clientX - x) + Math.abs(e.clientY - y) > 12) { drop(); moved = true; } });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (t) { b.addEventListener(t, drop); });
      b.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      b.addEventListener('keydown', function (e) { held = moved = false; if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); o.onSolo(lane); } });
      b.addEventListener('click', function () { if (held || moved) { held = moved = false; return; } o.onMute(lane); });
    });

    function bar(p) {
      var n = p.inst.bars;
      if (bars.children.length !== n) {
        var out = '';
        for (var i = 1; i <= n; i++) out += '<i>' + i + '</i>';
        bars.innerHTML = out; bars.style.setProperty('--bv-cols', columns(n));
      }
      Array.prototype.forEach.call(bars.children, function (b, i) { b.className = i === p.bar ? 'on' : i < p.bar ? 'done' : ''; });
      Array.prototype.forEach.call(beats, function (b, i) { b.className = playing() && i <= p.beat ? 'on' : ''; });
      wake();
    }
    function refresh() {
      var names = o.names(), solo = o.solo();
      Array.prototype.forEach.call(box.querySelectorAll('.bv-lane'), function (b) {
        var l = b.getAttribute('data-lane'), out = solo ? solo !== l : o.muted(l), state = solo === l ? 'Solo' : out ? 'Muted' : '';
        b.setAttribute('aria-pressed', String(!out));
        b.setAttribute('data-state', state.toLowerCase());
        b.firstChild.textContent = state;
        b.setAttribute('aria-label', names[l] + (state ? ', ' + state.toLowerCase() : '') + '. Hold, or Shift and Enter, to hear only this one');
      });
      seen = ''; wake();
    }
    return {
      bar: bar, refresh: refresh,
      dispose: function () { gone = true; drops.forEach(function (f) { f(); }); cancelAnimationFrame(raf); if (eye) eye.disconnect(); if (size) size.disconnect(); if (theme) theme.disconnect(); }
    };
  }

  var API = { LANES: LANES, mark: mark, columns: columns, html: html, mount: mount };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (typeof window !== 'undefined') window.BandLanes = API;
})(typeof window !== 'undefined' ? window : this);
