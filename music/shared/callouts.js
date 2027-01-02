/* =====================================================================
 * callouts.js  -  first-run per-tab orientation callouts
 * ---------------------------------------------------------------------
 * On the FIRST visit to each tab, a non-blocking coach-mark points at the
 * one thing to do first (a bright pulsing ring + label on the primary
 * input) plus one or two muted labels on the secondary inputs. It never
 * dims the screen or blocks a tap - the user can act immediately, and the
 * first tap (or a scroll, or an 8s timeout) dismisses it. Show-once per
 * tab (additive localStorage, per backup.js's merge rule); a '?' in the
 * appbar replays the current tab's callout on demand.
 *
 * Pedagogy (pedagogy-coach): teach ONE thing at the moment of relevance,
 * in the target level's vocabulary, never a wall of text on a screen the
 * user came to use. UX (ux-coach): collapse the gulf to the first job -
 * name the first action, get out of the way.
 *
 * The CONFIG (per-tab targets + copy) and the show-once store are pure and
 * unit-tested; mount() is the browser-only positioning glue.
 *
 * No build step. Classic script. Exposes a single global: `Callouts`.
 * ===================================================================== */
(function (global) {
  'use strict';

  var STORE = 'music.calloutsShown.v1'; // { [tab]: 1 } - additive, never a bare array

  // Per-tab orientation. `sel` is the element the callout attaches to; `text`
  // is ONE short line in beginner vocabulary (no "dominant", no "mode"). The
  // primary is the first expected input; secondaries are the next one or two
  // the eye should find, shown muted so the primary still leads.
  var CONFIG = {
    library: {
      // UAT 2026-08-09: the Library opens on the JAMS view now (playable
      // backing tracks, featured jam first) - the callout names that reality.
      primary: { sel: '#songsList', text: 'Tap any jam to play it - All has every song' },
      // SONGS-MERGE phase 1: the 'jam' tab entry retired with the tab. Its
      // teaching job moves here, because the setlist is now a SEGMENT of this
      // surface - and its old copy ("Save songs from Library - they line up
      // here") described travelling between two screens that are now one.
      //
      // The #search secondary gives up its slot: a search box with the
      // placeholder "Search a song or an artist..." teaches itself, while the
      // segment is the genuinely new thing a returning user has to find. Teach
      // the non-obvious one; three coach marks at once is already a crowded
      // screen.
      secondary: [
        { sel: '#addBtn', text: 'Add a song or video of your own' },
        { sel: '#segSet', text: 'Your setlist lives here - Start plays it hands-free' }
      ]
    },
    // The same tab when it opens on Home (the band is on).
    home: {
      primary: { sel: '#homeWrite', text: 'Your turn - write a song and the band plays it' },
      secondary: []
    },
    compose: {
      // The build grid is empty on first open (0 height); the suggested chords
      // are the one-tap way in - that's the first job.
      primary: { sel: '#suggest', text: 'Start with one of these - or tap a chord to hear it, then + to add it' },
      secondary: [
        { sel: '#keyChipSlot', text: 'Set a key to filter the chords' },
        { sel: '#cSave', text: 'Save keeps what sounds good' }
      ]
    },
    tune: {
      primary: { sel: '#micBox', text: 'Start - the tuner walks every string, low to high; bring each one UP to the post' },
      secondary: [
        { sel: '#tStrings', text: 'Tap a string to jump to it - or, with the tuner off, to hear its tone' }
      ]
    }
  };

  var TABS = ['library', 'compose', 'tune'];

  /* ---------- pure: show-once store (additive) ----------
   * Bare `localStorage` (guarded) so this runs unmodified in the browser AND
   * in Node tests - the IIFE's `global` is `window` in the browser but the
   * module's own exports object under Node, so `global.localStorage` would
   * miss the real store. Same pattern as guidance-level.js. */
  function ls() { return (typeof localStorage !== 'undefined' && localStorage) ? localStorage : null; }
  function readShown() {
    try {
      var s = ls(); if (!s) return {};
      var o = JSON.parse(s.getItem(STORE) || '{}');
      return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
    } catch (e) { return {}; }
  }
  function shownFor(tab) { return !!readShown()[tab]; }
  function markShown(tab) {
    if (!tab) return;
    try {
      var s = ls(); if (!s) return;
      var o = readShown();
      o[tab] = 1; // additive: only ever sets keys, never clears others
      s.setItem(STORE, JSON.stringify(o));
    } catch (e) {}
  }
  // Replay affordance: clear the whole map so every tab re-cues once more.
  function reset() {
    try { var s = ls(); if (s) s.removeItem(STORE); } catch (e) {}
  }
  function configFor(tab) { return CONFIG[tab] || null; }

  /* ---------- browser-only: positioning glue ---------- */
  // Resolve the element a callout attaches to. For a list container, point at
  // its first real child so the ring hugs a row, not the whole scroll area.
  function resolveTarget(doc, sel) {
    var el = doc.querySelector(sel);
    if (!el) return null;
    if (el.id === 'songsList' && el.firstElementChild) return el.firstElementChild;
    return el;
  }

  function visible(el) {
    if (!el) return false;
    if (el.hidden) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < (global.innerHeight || 9999);
  }

  /* ---------- pure: label placement ----------
   * Put each label beside its target without touching the screen edge, another
   * label, another target, or a fixed bar. `items` = [{ rect, w, h }] in priority
   * order (primary first), `blocks` = extra rects to stay off. Returns one
   * { left, top } per item, or null for a label with no free spot: a tip that
   * cannot be read is worse than no tip, and its ring still marks the control.
   * The primary always gets a place: with no room around a screen-tall target it
   * goes at that target's top, never over the button at its foot. */
  function hits(a, b) {
    return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  }
  function box(left, top, w, h) { return { left: left, top: top, right: left + w, bottom: top + h }; }
  function placeLabels(items, blocks, vw, vh) {
    var EDGE = 8, GAP = 14, STEP = 12, placed = [];
    return items.map(function (it, i) {
      var r = it.rect, maxTop = vh - it.h - EDGE;
      var left = Math.max(EDGE, Math.min(r.left, vw - it.w - EDGE));
      var avoid = placed.concat(blocks || []);
      items.forEach(function (o) { avoid.push(o.rect); });
      function free(l, t) {
        if (t < EDGE || t > maxTop) return false;
        var b = box(l, t, it.w, it.h);
        return !avoid.some(function (o) { return hits(b, o); });
      }
      var spot = null, below = r.bottom + GAP, above = r.top - GAP - it.h;
      for (var d = 0; d <= 72 && !spot; d += STEP) {
        if (free(left, below + d)) spot = { left: left, top: below + d };
        else if (free(left, above - d)) spot = { left: left, top: above - d };
      }
      if (!spot && i === 0) spot = { left: left, top: Math.max(EDGE, Math.min(r.top, maxTop)) };
      if (spot) placed.push(box(spot.left, spot.top, it.w, it.h));
      return spot;
    });
  }

  // (Re)position every ring + label from the targets' CURRENT rects. Split out
  // from placeMark so the settle-window loop below can re-hug the targets after
  // first-load reflow (fonts, banners, URL-bar) without rebuilding.
  function positionMarks(doc, marks) {
    var items = marks.map(function (m) {
      var r = m.el.getBoundingClientRect(), pad = m.primary ? 6 : 3;
      m.ring.style.left = (r.left - pad) + 'px';
      m.ring.style.top = (r.top - pad) + 'px';
      m.ring.style.width = (r.width + pad * 2) + 'px';
      m.ring.style.height = (r.height + pad * 2) + 'px';
      return { rect: r, w: m.lab.offsetWidth, h: m.lab.offsetHeight };
    });
    var blocks = [];
    ['.tabbar', '.bt-player.mini .bt-st-head'].forEach(function (sel) {
      var b = doc.querySelector(sel), r = b && b.getBoundingClientRect();
      if (r && r.width && r.height) blocks.push(r);
    });
    var spots = placeLabels(items, blocks, global.innerWidth || 400, global.innerHeight || 800);
    marks.forEach(function (m, i) {
      m.lab.style.visibility = spots[i] ? '' : 'hidden';
      if (!spots[i]) return;
      m.lab.style.left = spots[i].left + 'px';
      m.lab.style.top = spots[i].top + 'px';
    });
  }

  // Build one ring+label pair over `el`. `primary` sizes/brightens it.
  function placeMark(doc, layer, el, text, primary) {
    var ring = doc.createElement('div');
    ring.className = 'coRing' + (primary ? ' coPrimary' : ' coMuted');
    layer.appendChild(ring);
    var lab = doc.createElement('div');
    lab.className = 'coLabel' + (primary ? ' coPrimary' : ' coMuted');
    lab.textContent = text;
    layer.appendChild(lab);
    return { el: el, ring: ring, lab: lab, primary: primary };
  }

  // Draw the layer for `tab` around an already-resolved, visible primary `pEl`.
  function draw(doc, tab, cfg, pEl, opts) {
    // One layer per invocation; pointer-events:none so every tap falls through
    // to the real control underneath (the coach-mark never intercepts a tap).
    var layer = doc.createElement('div');
    layer.className = 'coLayer';
    layer.setAttribute('aria-hidden', 'true');
    doc.body.appendChild(layer);

    var marks = [placeMark(doc, layer, pEl, cfg.primary.text, true)];
    (cfg.secondary || []).forEach(function (s) {
      var el = resolveTarget(doc, s.sel);
      if (visible(el)) marks.push(placeMark(doc, layer, el, s.text, false));
    });

    positionMarks(doc, marks);
    markShown(tab); // once drawn, it has served its first-run turn

    var killed = false, timer = null;
    // Re-hug the targets through the first-load settle window. The ring is
    // position:fixed at a rect snapshot, but on a fresh load the page reflows
    // AFTER the first placement - the 'Space Mono' font swaps in, the offline
    // chip / notables banner dismisses, the mobile URL-bar collapses - and a
    // static ring would drift off its target (operator UAT: "has to be perfect
    // or we lose credibility on first load"). Re-measure on a short rAF cadence
    // (+ once fonts settle), stopping the moment it's killed. Cheap, exact fit.
    function reposition() {
      if (killed) return;
      positionMarks(doc, marks);
    }
    if (global.requestAnimationFrame) {
      var settleStart = null;
      (function settleTick(ts) {
        if (killed) return;
        reposition();
        if (settleStart == null) settleStart = ts || 0;
        if ((ts || 0) - settleStart < 700) global.requestAnimationFrame(settleTick);
      })();
    }
    if (doc.fonts && doc.fonts.ready && typeof doc.fonts.ready.then === 'function') {
      doc.fonts.ready.then(reposition).catch(function () {});
    }
    function kill() {
      if (killed) return; killed = true;
      if (timer) { clearTimeout(timer); timer = null; }
      doc.removeEventListener('pointerdown', onTap, true);
      var view = doc.getElementById('view');
      if (view) view.removeEventListener('scroll', kill);
      global.removeEventListener('resize', kill);
      if (layer.parentNode) layer.parentNode.removeChild(layer);
      if (typeof opts.onDone === 'function') opts.onDone();
    }
    // The user's first real interaction (a tap anywhere, or scrolling the
    // content) retires the callout - it has oriented, now get out of the way.
    function onTap() { kill(); }
    doc.addEventListener('pointerdown', onTap, true);
    var view = doc.getElementById('view');
    if (view) view.addEventListener('scroll', kill, { passive: true });
    global.addEventListener('resize', kill);
    timer = global.setTimeout(kill, 8000); // hard ceiling - never lingers
  }

  // Show the callout for `tab`. Non-blocking, self-dismissing. Returns true if
  // it drew or ARMED a watch for the target; false if the tab has no config /
  // already shown. `opts.force` bypasses the show-once guard (the '?' replay).
  //
  // The primary target can render asynchronously - Library songs paint after
  // the profile reload a fresh device does on "Start playing", which can be well
  // over a second later. So rather than poll a fixed window and give up, we draw
  // immediately if the target is ready, else watch the DOM (MutationObserver)
  // and draw the moment it appears - capped, and abandoned if the user navigates
  // to another tab meanwhile.
  function mount(tab, opts) {
    opts = opts || {};
    var doc = global.document;
    if (!doc) return false;
    var cfg = CONFIG[tab === 'library' && doc.querySelector('#segBand.on') ? 'home' : tab];
    if (!cfg) return false;
    if (!opts.force && shownFor(tab)) return false;

    var done = false, obs = null, deadline = null;
    function stillOnTab() {
      var a = doc.querySelector('.tabbar button.on');
      return !a || (a.dataset && a.dataset.tab === tab); // no tabbar (tests) -> don't block
    }
    function cleanup() {
      if (obs) { obs.disconnect(); obs = null; }
      if (deadline) { global.clearTimeout(deadline); deadline = null; }
    }
    function tryDraw() {
      if (done) return true;
      if (!opts.force && !stillOnTab()) { done = true; cleanup(); return true; } // moved on
      var pEl = resolveTarget(doc, cfg.primary.sel);
      if (!visible(pEl)) return false; // not ready yet - keep watching
      done = true; cleanup();
      draw(doc, tab, cfg, pEl, opts);
      return true;
    }
    if (tryDraw()) return true; // target already on-screen - the common tab-switch case
    // Target not painted yet (async render): watch until it is, then draw.
    if (global.MutationObserver && doc.body) {
      obs = new global.MutationObserver(function () { tryDraw(); });
      obs.observe(doc.body, { childList: true, subtree: true });
    }
    // Give up quietly if the target never paints (never marks unshown, so the
    // next visit re-tries with content already loaded). Generous, because a
    // cold-cache profile reload can take several seconds to render the song list.
    deadline = global.setTimeout(cleanup, 10000);
    return true;
  }

  global.Callouts = {
    STORE: STORE, CONFIG: CONFIG, TABS: TABS,
    shownFor: shownFor, markShown: markShown, reset: reset, configFor: configFor,
    placeLabels: placeLabels,
    mount: mount
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.Callouts;

})(typeof window !== 'undefined' ? window : this);
