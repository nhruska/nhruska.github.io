/* =====================================================================
 * band-guide.js  -  which scale to play, and where to land next
 * ---------------------------------------------------------------------
 * The practice brain behind the built-in band. Pure: chords in, advice out.
 *
 *   sectionMode(chords, home)  the scale for a whole section. Home stays home
 *     unless at least two different chords fight it AND another scale on the
 *     same tonic fixes at least two missing notes (counted once a bar). So
 *     D Dorian stays D Dorian over Dm9 - G13 in both directions.
 *   landing(from, to, scalePcs) the smallest move from a 3rd / 7th of this chord
 *     to a 3rd / 7th of the next one, plus the note both chords share. With a list of
 *     pitch classes, only moves that stay inside it (a five-note shape).
 *
 *   borrowed(chord, tonic, mode) the chord's own notes that the scale lacks, and
 *     the scale note each one stands in for: in D Dorian, Bbmaj7 wants Bb, not B.
 *
 * A note is named from its chord: the 3rd of D7 is F#, never Gb. The chord's root
 * follows the key's spelling (circle.js). Returns null where there is
 * nothing honest to say: a repeated chord, no next chord, an unknown symbol.
 *
 * Exposes window.BandGuide and is require()-able in Node. Loads after
 * band-score.js. music/sw.js CORE must precache this file.
 * ===================================================================== */
(function (global) {
  'use strict';
  function dep(name, file) {
    if (global[name]) return global[name];
    if (typeof module !== 'undefined' && module.exports) { try { return require(file); } catch (e) {} }
    return null;
  }
  function score() { return dep('BandScore', './band-score.js'); }
  function circle() { return dep('Circle', './circle.js'); }
  // The four scales the Studio can show, in the order that settles a tie.
  var CANDIDATES = ['dorian', 'mixolydian', 'aeolian', 'ionian'];
  function mod12(n) { return ((n % 12) + 12) % 12; }
  function scalePcs(tonic, mode) {
    var C = circle(), S = score();
    return C && S ? C.scale(tonic, mode).map(S.notePc) : [];
  }
  // Root, 3rd and 7th tell you the chord; a triad uses its 5th instead of a 7th.
  function coreTones(p) { return [p.pc, p.third, p.seventh == null ? p.fifth : p.seventh]; }
  function missing(token, pcs) {
    var p = score().parseChord(token);
    return p ? coreTones(p).filter(function (t) { return pcs.indexOf(t) < 0; }) : [];
  }
  function cost(chords, pcs) {
    var BAR = score().BAR;
    return chords.reduce(function (n, c) { return n + missing(c.chord, pcs).length * Math.max(1, Math.round(c.durationTicks / BAR)); }, 0);
  }
  function bestMode(chords, tonic, home) {
    var best = home, bestCost = cost(chords, scalePcs(tonic, home));
    CANDIDATES.forEach(function (m) {
      var n = cost(chords, scalePcs(tonic, m));
      if (n < bestCost) { best = m; bestCost = n; }
    });
    return { mode: best, cost: bestCost };
  }
  function sectionMode(chords, tonic, home) {
    var homePcs = scalePcs(tonic, home), homeCost = cost(chords, homePcs), names = {};
    chords.forEach(function (c) { if (missing(c.chord, homePcs).length) names[c.chord] = true; });
    if (Object.keys(names).length < 2) return home;
    var best = bestMode(chords, tonic, home);
    return homeCost - best.cost >= 2 ? best.mode : home;
  }
  var SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  function noteName(pc, tonic, mode) {
    var C = circle(), token = SHARPS[mod12(pc)];
    return C && C.noteInKey ? C.noteInKey(tonic, mode, token) : token;
  }
  var LETTERS = 'CDEFGAB', NATURAL = [0, 2, 4, 5, 7, 9, 11];
  // How many letters above the root a note of this chord sits: a 3rd is two up.
  function steps(p, pc) {
    var semis = mod12(pc - p.pc);
    if (pc === p.pc) return 0;
    if (pc === p.third) return semis === 2 ? 1 : semis === 5 ? 3 : 2;
    if (pc === p.fifth) return 4;
    return semis < 9 ? 1 : semis === 9 && p.suffix !== 'dim7' ? 5 : 6;
  }
  // The note's name inside its chord. A double accidental falls back to the key's name.
  function toneName(p, pc, tonic, mode) {
    var root = noteName(p.pc, tonic, mode), i = (LETTERS.indexOf(root.charAt(0)) + steps(p, pc)) % 7;
    var d = mod12(pc - NATURAL[i]);
    return d === 0 ? LETTERS.charAt(i) : d === 1 ? LETTERS.charAt(i) + '#' : d === 11 ? LETTERS.charAt(i) + 'b' : noteName(pc, tonic, mode);
  }
  // Every core note of a chord by pitch class, for the neck: { 10: 'Bb', 2: 'D' }.
  function toneNames(chord, tonic, mode) {
    var p = score().parseChord(chord), out = {};
    if (p) [p.pc, p.third, p.fifth, p.seventh].forEach(function (pc) { if (pc != null) out[pc] = toneName(p, pc, tonic, mode); });
    return out;
  }
  // -> [{ pc, name, not }]: not is the scale note it replaces, or ''.
  function borrowed(chord, tonic, mode) {
    var p = score().parseChord(chord), pcs = scalePcs(tonic, mode);
    return missing(chord, pcs).map(function (pc) {
      var name = toneName(p, pc, tonic, mode);
      var same = pcs.map(function (s) { return noteName(s, tonic, mode); }).filter(function (n) { return n.charAt(0) === name.charAt(0); })[0];
      return { pc: pc, name: name, not: same || '' };
    });
  }
  function degree(p, pc) {
    var semis = mod12(pc - p.pc);
    if (pc === p.third && (semis === 2 || semis === 5)) return semis === 2 ? '2nd' : '4th'; // a sus chord
    if (pc === p.seventh && semis < 10 && p.suffix !== 'dim7') return semis === 9 ? '6th' : '9th';
    return pc === p.pc ? 'root' : pc === p.third ? '3rd' : pc === p.seventh ? '7th' : pc === p.fifth ? '5th' : 'color';
  }
  // The smallest step from a note that names this chord to a note that names the next:
  // a half step beats a whole step, then a note that moves beats one both chords share,
  // then a 3rd or 7th beats the root. The Band Library's own rule, step for step.
  // -> { from, to, semis, degree, keep } with pcs + names, or null.
  function landing(fromChord, toChord, tonic, mode, within) {
    var S = score(), a = S.parseChord(fromChord), b = S.parseChord(toChord);
    if (!a || !b || a.token === b.token) return null;
    var src = coreTones(a), dst = coreTones(b), best = null;
    src.forEach(function (from) {
      dst.forEach(function (to, i) {
        var d = mod12(to - from); if (d > 6) d -= 12;
        if (!d || Math.abs(d) > 2) return;
        if (within && (within.indexOf(from) < 0 || within.indexOf(to) < 0)) return;
        var rank = Math.abs(d) * 8 + (src.indexOf(to) >= 0 ? 4 : 0) + (i === 0 ? 1 : 0);
        if (!best || rank < best.rank) best = { rank: rank, from: from, to: to, semis: d };
      });
    });
    var keep = [b.third, b.seventh, b.pc, b.fifth].filter(function (t) { return t != null && src.indexOf(t) >= 0; })[0];
    if (!best && keep == null) return null;
    return {
      from: best ? best.from : null, to: best ? best.to : null, semis: best ? best.semis : 0,
      fromName: best ? toneName(a, best.from, tonic, mode) : '', toName: best ? toneName(b, best.to, tonic, mode) : '',
      degree: best ? degree(b, best.to) : '',
      keep: keep == null ? null : keep, keepName: keep == null ? '' : toneName(b, keep, tonic, mode)
    };
  }

  // "C down to B, 3rd of G13."
  function moveText(g, next) { return g.fromName + (g.semis > 0 ? ' up' : ' down') + ' to ' + g.toName + ', ' + g.degree + ' of ' + next + '.'; }

  var API = { CANDIDATES: CANDIDATES, scalePcs: scalePcs, missing: missing, sectionMode: sectionMode, bestMode: bestMode, landing: landing, moveText: moveText, borrowed: borrowed, toneNames: toneNames, noteName: noteName };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (typeof window !== 'undefined') window.BandGuide = API;
})(typeof window !== 'undefined' ? window : this);
