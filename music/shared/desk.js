/* =====================================================================
 * desk.js - is there room for everything at once? (laptops + tablets)
 * ---------------------------------------------------------------------
 * The ONE place that decides. It puts `desk` on <html>; every wide-screen
 * rule (desk.css) and every wide-screen branch in songbook.js / tracks.js
 * reads that class, so a phone, which never gets it, cannot be affected.
 *
 *   desk      room for list + song + side column (laptop, tablet either way)
 *   deskTall  upright: the list goes under the song
 *
 * Also owns <html data-mid>: what the middle shows, 'song' or 'jam' (a track
 * with no chord sheet gives the middle to its scale and chords).
 *
 * Loaded in <head> before the stylesheets, so the first paint is right.
 * Contract + geometry: engineering-wiki/systems/desktop-layout.md
 * ===================================================================== */
(function (global) {
  'use strict';
  // 744 = the narrowest tablet held upright (iPad mini). 561 = one past the
  // sideways-phone shell's max-height (songbook.css), so the two never overlap.
  var WIDE = '(min-width:744px) and (min-height:561px)';
  var TALL = '(max-aspect-ratio:1/1)';
  var doc = global.document;
  var root = doc && doc.documentElement;
  var wide = global.matchMedia ? global.matchMedia(WIDE) : null;
  var tall = global.matchMedia ? global.matchMedia(TALL) : null;

  function on() { return !!(root && root.classList && root.classList.contains('desk')); }
  function typing(n) { return !!(n && (/^(INPUT|TEXTAREA|SELECT)$/.test(n.tagName) || n.isContentEditable)); }

  function sync() {
    if (!root || !root.classList || !wide) return;
    var was = on(), now = !!wide.matches;
    // A tablet's on-screen keyboard shortens the window. That is not the screen
    // getting smaller, so hold the layout until the typing ends.
    if (was && !now && typing(doc.activeElement)) return;
    root.classList.toggle('desk', now);
    root.classList.toggle('deskTall', now && !!(tall && tall.matches));
    if (was !== now) {
      try { doc.dispatchEvent(new CustomEvent('music:desk', { detail: { on: now } })); } catch (e) {}
    }
  }
  function mid(v) { if (root && v) root.setAttribute('data-mid', v); return root ? root.getAttribute('data-mid') : null; }

  /* What a key means here, or null. Pure, so it is unit tested without a page.
   * k = { key, mod, typing, control, layer, playArea }
   *   control   focus is on something the keyboard already operates
   *   layer     a sheet or dialog is open
   *   playArea  the Songs screen is showing */
  function action(k) {
    if (k.mod) return null;
    if (k.key === 'Escape') return k.typing ? 'leaveField' : 'back';
    if (k.typing || k.layer) return null;
    if (k.key === ' ') return k.control ? null : 'playPause';
    if (!k.playArea) return null;
    if (k.key === '/') return 'search';
    if (k.key === 'ArrowLeft') return 'prev';
    if (k.key === 'ArrowRight') return 'next';
    return null;
  }

  var api = { on: on, mid: mid, typing: typing, action: action, sync: sync, WIDE: WIDE };
  global.Desk = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  sync();
  [wide, tall].forEach(function (q) {
    if (!q) return;
    if (q.addEventListener) q.addEventListener('change', sync); else if (q.addListener) q.addListener(sync);
  });
  if (doc && doc.addEventListener) doc.addEventListener('focusout', function () { setTimeout(sync, 0); });
})(typeof window !== 'undefined' ? window : this);
