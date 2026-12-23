/* =====================================================================
 * roman-style.js  -  which Roman-numeral convention Compose labels use.
 * ---------------------------------------------------------------------
 * Storage: music.romanStyle.v1 = 'classical' | 'leadsheet'.
 *   classical (default) - numbered within the key's own mode: F in A minor
 *     reads VI.
 *   leadsheet - numbered against the major scale: F in A minor reads bVI.
 * Major and Blues keys read the same in both. A missing or unknown value
 * reads as the default (see decisions.md: D-ROMAN-STYLE).
 *
 * This file only stores the choice. The labels come from theory.js
 * romanInKey(chord, root, mode, style), which never reads storage. Pattern
 * matching (chord-trail, song-templates, studio-theory) uses Circle.romanFor
 * and must never depend on this preference.
 *
 * Additive `music.`-prefixed key: backup.js captures it with no
 * SCHEMA_VERSION bump.
 * ===================================================================== */
(function (root) {
  'use strict';

  var KEY = 'music.romanStyle.v1';
  var STYLES = ['classical', 'leadsheet'];

  // Null when storage is blocked (private mode / disabled); Node tests stub it.
  function defaultStore() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
    } catch (e) { /* storage blocked */ }
    return null;
  }

  function get() {
    var store = defaultStore();
    if (!store) return STYLES[0];
    try {
      var v = store.getItem(KEY);
      return STYLES.indexOf(v) >= 0 ? v : STYLES[0];
    } catch (e) { return STYLES[0]; }
  }

  function set(value) {
    if (STYLES.indexOf(value) < 0) return; // fixed vocabulary only
    var store = defaultStore();
    if (!store) return;
    try { store.setItem(KEY, value); } catch (e) { /* quota / private mode - app still runs */ }
  }

  var API = { KEY: KEY, STYLES: STYLES, get: get, set: set };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (root) root.RomanStyle = API;

})(typeof window !== 'undefined' ? window : this);
