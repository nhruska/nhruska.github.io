/* =====================================================================
 * chord-trail.js  -  remember the chords a player taps by ear, and name them
 * ---------------------------------------------------------------------
 * The Studio's chords-in-this-key strip is a palette: a tap makes a sound and
 * commits nothing. This model keeps the ORDER of those taps so the sketch can
 * be handed to Compose instead of re-entered by hand
 * (docs/plans/design-audition-first-composing-20260903.md).
 *
 * Pure: no DOM, no storage. The trail is deliberately never persisted - the
 * strip has to stay a zero-commitment surface.
 *
 * No build step. Classic script. Exposes a single global: `ChordTrail`.
 * Loads AFTER circle.js, theory.js and suggest-model.js.
 * ===================================================================== */
(function (global) {
  'use strict';

  var C = global.Circle;
  var T = global.SongbookTheory;
  var S = global.SongbookSuggest;

  // Families the major-degree canon (PROGRESSIONS) cannot express, from the
  // songwriting-coach proven table. Everything else is DERIVED from that canon
  // so one pattern never carries two names across the app.
  var BORROWED = [
    { name: 'Classic-rock loop', roman: ['I', 'bVII', 'IV'] },
    { name: 'Minor pop', roman: ['i', 'bVI', 'bIII', 'bVII'] },
    { name: 'Andalusian', roman: ['i', 'bVII', 'bVI', 'V'] }
  ];
  var FAMILIES = S.PROGRESSIONS.filter(function (p) { return !p.mode; }).map(function (p) {
    return {
      name: p.name,
      roman: T.chordsFromDegrees('C', 'Major', p.degrees).map(function (c) { return C.romanFor(c, 'C'); })
    };
  }).concat(BORROWED);

  // A trail that is one phrase played 2+ times keeps one copy of the phrase.
  // Only EXACT repeats fold, so nothing the player chose is ever dropped.
  function foldLoop(chords) {
    var n = chords.length;
    for (var len = 2; len <= n / 2; len++) {
      if (n % len) continue;
      var repeats = chords.every(function (c, i) { return c === chords[i % len]; });
      if (repeats) return chords.slice(0, len);
    }
    return chords.slice();
  }

  function startsWith(list, head) {
    return head.length <= list.length && head.every(function (x, i) { return x === list[i]; });
  }

  // Name the phrase the trail currently ENDS on, longest first, so wandering
  // before the good part does not hide it. Returns null, or:
  //   { name, whole, next }
  //   whole - the pattern is the entire trail (else it is only the tail)
  //   next  - null when the pattern is complete, else the ONE chord that
  //           completes it (a canonical-sharp token)
  // Completion speaks only when a single chord is missing: earlier than that
  // two chords fit several families and the app would be guessing.
  function namePattern(chords, keyRoot, keyMode) {
    // Blues is excluded for the same reason completions() excludes it: its three
    // chords are the 12-bar form, not the major canon they would match here.
    if (!keyRoot || T.canonMode(keyMode) === 'Blues') return null;
    var romans = chords.map(function (c) { return C.romanFor(c, keyRoot); });
    // Landing back on the first chord closes the loop, it is not a new chord.
    var closed = romans.length > 3 && romans[romans.length - 1] === romans[0];
    if (closed) romans = romans.slice(0, -1);
    for (var from = 0; from <= romans.length - 2; from++) {
      var tail = romans.slice(from);
      for (var pass = 0; pass < 2; pass++) { // a finished pattern outranks an unfinished one
        for (var i = 0; i < FAMILIES.length; i++) {
          var f = FAMILIES[i], missing = f.roman.length - tail.length;
          if (missing !== pass || !startsWith(f.roman, tail)) continue;
          var next = pass ? T.realizeRoman(f.roman[tail.length], keyRoot) : null;
          if (pass && !next) continue;
          return { name: f.name, whole: from === 0, next: next };
        }
      }
    }
    return null;
  }

  // The chord a repeating phrase plays next, or null when nothing repeats yet.
  // Two chords in a row have to come round again before it counts: one shared
  // chord is just as likely the start of something new.
  function loopNext(taps) {
    var n = taps.length;
    for (var len = 2; len <= n - 2; len++) {
      var repeats = taps.every(function (c, i) { return i < len || c === taps[i - len]; });
      if (repeats) return taps[n - len];
    }
    return null;
  }

  // The ONE chord on the strip to point at after these taps, or null.
  //   strip - the chord tokens on screen; the answer is always one of them
  //   map   - the follower table Compose suggests from (sugg.js)
  // Strongest evidence first: the pattern already being offered, the player's own
  // loop, going round a finished pattern, a proven family they are inside, then
  // what commonly follows the last chord. A chord the map does not know (vii dim)
  // resolves home.
  function nextOnStrip(taps, keyRoot, keyMode, strip, map) {
    if (!taps.length || !strip.length) return null;
    var last = taps[taps.length - 1];
    // Compared as triads, so a follower of 'F' finds a blues strip's 'F7'.
    var find = function (chord) {
      var base = chord && S.baseTriad(chord);
      return strip.filter(function (c) { return S.baseTriad(c) === base && c !== last; })[0] || null;
    };
    var chords = foldLoop(taps);
    var p = namePattern(chords, keyRoot, keyMode);
    // The trail is already offering this chord by name: pointing anywhere else
    // would contradict it, so a chord off the strip means no pointer at all.
    if (p && p.next) return find(p.next);
    var hit = find(loopNext(taps)) || (p && p.whole ? find(chords[0]) : null);
    if (hit) return hit;
    if (keyRoot && T.canonMode(keyMode) !== 'Blues') {
      var romans = taps.map(function (c) { return C.romanFor(c, keyRoot); });
      var onStrip = strip.map(function (c) { return C.romanFor(c, keyRoot); });
      // Only families this key can play in full, so each mode gets its own moves.
      var playable = FAMILIES.filter(function (f) {
        return f.roman.every(function (r) { return onStrip.indexOf(r) >= 0; });
      });
      for (var from = 0; from < romans.length; from++) {
        var tail = romans.slice(from);
        for (var i = 0; i < playable.length; i++) {
          var r = playable[i].roman;
          if (r.length > tail.length && startsWith(r, tail)) {
            hit = strip[onStrip.indexOf(r[tail.length])];
            if (hit !== last) return hit;
          }
        }
      }
    }
    var known = S.followersOf(map || {}, last);
    for (var k = 0; k < known.length; k++) { hit = find(known[k]); if (hit) return hit; }
    return strip[0] === last ? null : strip[0];
  }

  // One trail per open Studio. The owner calls clear() on a key change and on close.
  function create() {
    var taps = [];
    return {
      // Re-tapping the chord that is already last is listening again, not
      // writing it twice. Older taps fall off past Compose's own chord limit.
      push: function (chord) {
        if (!chord || chord === taps[taps.length - 1]) return;
        taps.push(chord);
        if (taps.length > S.COMPOSE_MAX) taps.shift();
      },
      clear: function () { taps = []; },
      // What the strip can offer right now: null until 2 chords exist, else
      // { chords, pattern } where chords is exactly what Compose would receive.
      offer: function (keyRoot, keyMode) {
        if (taps.length < 2) return null;
        var chords = foldLoop(taps);
        return { chords: chords, pattern: namePattern(chords, keyRoot, keyMode) };
      },
      next: function (keyRoot, keyMode, strip, map) {
        return nextOnStrip(taps, keyRoot, keyMode, strip, map);
      }
    };
  }

  global.ChordTrail = { create: create, foldLoop: foldLoop, namePattern: namePattern, FAMILIES: FAMILIES };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.ChordTrail;

})(typeof window !== 'undefined' ? window : this);
