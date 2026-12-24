/* =====================================================================
 * context-hints.js  -  one short hint per screen, about what is ON it
 * ---------------------------------------------------------------------
 * Replaces the generic help button. The song view, the Studio and Compose
 * each carry one quiet line drawn from the song, scale or chords on screen;
 * a tap opens a little more. Always there, never pops up, never dismissed
 * (a one-time tip is a Notable, see notables.js).
 *
 * The builders are pure: they take DISPLAY names the caller has already
 * spelled for the key, and derive no theory. Each returns
 *   { line: string, more: [string] }
 *
 * Copy rules (copy-coach): `line` fits one row on a 360px phone, so keep it
 * near 40 characters. Beginner words: chord, song, key, play, practice, tune.
 * Intermediate adds scale, solo and numerals. Advanced adds mode, pentatonic.
 * An unset level reads as beginner.
 *
 * No build step. Classic script. Exposes a single global: `ContextHints`.
 * ===================================================================== */
(function (global) {
  'use strict';

  function lvl(l) { return l === 'intermediate' || l === 'advanced' ? l : 'beginner'; }
  function compact(list) { return list.filter(Boolean); }
  function and(list) {
    if (list.length < 2) return list.join('');
    return list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
  }
  function or(list) { return and(list).replace(' and ', ' or '); }

  function times(n) { return n === 2 ? 'twice' : n + ' times'; }

  // The chord change that comes up most, from the chords in playing order.
  // -> { from, to, count } | null. Either direction is the same change to the
  // fingers, so G to C and C to G count together. Ties go to the first heard.
  function topChange(chords) {
    var seen = {}, best = null;
    (chords || []).forEach(function (c, i) {
      var p = chords[i - 1];
      if (!i || p === c) return;
      var k = [p, c].sort().join('|');
      if (!seen[k]) seen[k] = { from: p, to: c, count: 0 };
      seen[k].count++;
      if (!best || seen[k].count > best.count) best = seen[k];
    });
    return best;
  }

  /* Song view. d = { level, home (chord name, or null when the key is only a
   * guess), key ('G major'), chords (unique), romans (parallel to chords),
   * outside (chords not in the key), change (topChange), scale ('G major
   * pentatonic'), notes } */
  function song(d) {
    var level = lvl(d.level), ch = d.change, n = (d.chords || []).length;
    var change = ch && ('The change to practice: ' + ch.from + ' to ' + ch.to
      + (ch.count > 1 ? '. It comes up ' + times(ch.count) + ' here.' : '.'));
    if (n < 2) return { line: 'One chord: ' + (d.chords || [])[0] + '. Work on a steady strum.', more: ['Count 1, 2, 3, 4 out loud and strum on each number.'] };
    if (!d.home) {
      return { line: ch ? 'Practice ' + ch.from + ' to ' + ch.to + ' first' : n + ' chords in this song',
        more: compact([ch && ch.count > 1 && 'That change comes up ' + times(ch.count) + ' here.',
          'Go back and forth, four slow strums on each chord.']) };
    }
    var outside = (d.outside || []).length ? 'Outside the key: ' + and(d.outside) + '.' : null;
    var solo = d.scale && 'To solo, play ' + d.notes.join(' ') + '.';
    if (level === 'beginner') {
      return { line: d.home + ' is home - the song rests there', more: compact([
        change, 'Go back and forth, four slow strums on each chord.']) };
    }
    if (level === 'intermediate') {
      return { line: n <= 5 ? 'In ' + d.key + ': ' + d.romans.join(' ') : n + ' chords in ' + d.key,
        more: compact([n <= 5 ? 'That is ' + and(d.chords) + ', in the order you meet them.' : null, outside, solo, change]) };
    }
    return { line: d.scale ? 'Solo in ' + d.scale : 'In ' + d.key, more: compact([
      d.notes && d.notes.length && 'Notes: ' + d.notes.join(' ') + '.',
      outside && outside + ' Aim for the chord\'s own notes when it comes round.',
      change]) };
  }

  /* Studio. d = { level, scaleKey (a SoloGuide key), notes, minorOverMajor }.
   * Intermediate and advanced open the full SoloGuide card, so `more` is the
   * beginner's version only. {i} is a degree index into notes. */
  var LAND = { ionian: [0, 2, 4], aeolian: [0, 2, 4], dorian: [0, 2, 4], mixolydian: [0, 2, 6],
    pentMajor: [0, 2, 3], pentMinor: [0, 1, 3], blues: [0, 4] };
  // Root and 5th only: a minor scale's 3rd rubs against a major key.
  var LAND_RUB = { aeolian: [0, 4], dorian: [0, 4], pentMinor: [0, 3], blues: [0, 4] };
  var COLOR = {
    ionian: '{3} leans down into {2}',
    aeolian: '{5} leans down into {4}',
    dorian: '{5} is the Dorian note - hold it',
    mixolydian: '{6} is the Mixolydian note - hold it',
    pentMajor: '{4} floats - best over the IV chord',
    pentMinor: 'Bend {2} up into {3}',
    blues: 'Pass through {3}, do not park on it'
  };
  function studio(d) {
    var notes = d.notes || [], key = d.scaleKey;
    if (!notes.length || !LAND[key]) return null;
    var level = lvl(d.level);
    if (level === 'beginner') {
      return { line: 'Start and end on ' + notes[0] + ', the bright dot', more: [
        'Play one dot at a time, slowly, up and then back down.',
        'Lost? Go back to ' + notes[0] + ' and start again from there.'] };
    }
    if (level === 'advanced') {
      return { line: COLOR[key].replace(/\{(\d)\}/g, function (m, i) { return notes[i]; }), more: [] };
    }
    var land = ((d.minorOverMajor && LAND_RUB[key]) || LAND[key]).map(function (i) { return notes[i]; });
    return { line: 'Land on ' + or(land) + ' to sound settled', more: [] };
  }

  /* Compose. d = { level, home (chord, null with no key), key ('C major'),
   * chords (the progression, in order), endsHome, romans, outside, lead (the chord that
   * pulls home), starter ([4 chords] | null), borrow ([chords] | null),
   * finish ({ chord, name } | null) } */
  function compose(d) {
    var level = lvl(d.level), ch = d.chords || [], n = ch.length;
    var pull = d.lead && d.home && (d.lead + ' leads back to ' + d.home + '. Put it last and the loop pulls you round again.');
    var finish = d.finish && ('Add ' + d.finish.chord + ' to finish a known pattern: ' + d.finish.name + '.');
    var borrow = d.borrow && ('Try ' + or(d.borrow) + ': outside ' + d.key + ', and it still fits. Look under All.');
    if (!n) {
      if (level === 'beginner') return { line: 'Tap a chord to hear it, + to keep it', more: compact([
        d.starter && 'Not sure? Try ' + d.starter.join(', ') + '. Four strums on each.',
        'Four chords is enough for a song.']) };
      if (!d.home) return { line: 'Pick a key to see which chords fit', more: ['The key button is at the top, between the flat and the sharp.'] };
      if (level === 'intermediate') return { line: 'Every chord here fits ' + d.key, more: compact([
        d.home + ' is home. Start or end there and it sounds settled.', pull]) };
      return { line: borrow ? 'Tap All to borrow from outside the key' : 'Every chord here fits ' + d.key, more: compact([borrow, pull]) };
    }
    if (n === 1 && level === 'beginner') return { line: 'Add a second chord, then play both', more: ['Four strums on each, then go round again.'] };
    if (!d.home) return { line: n + (n === 1 ? ' chord' : ' chords') + ' so far, no key set', more: ['Pick a key at the top to see which chords fit these.'] };
    if (level === 'beginner') {
      return { line: d.endsHome ? 'It ends on ' + d.home + ', so it sounds finished' : 'End on ' + d.home + ' to make it sound finished',
        more: compact([finish, 'Play it round and round, four strums on each chord.']) };
    }
    var outside = (d.outside || []).length ? and(d.outside) + (d.outside.length > 1 ? ' are' : ' is') + ' outside ' + d.key : null;
    if (level === 'intermediate') {
      return { line: n <= 6 ? 'So far: ' + d.romans.join(' ') : n + ' chords in ' + d.key, more: compact([finish, ch[n - 1] !== d.lead && pull, outside && outside + '. If you like it, keep it.']) };
    }
    return { line: outside || 'All in ' + d.key + ' - try an outside chord', more: compact([finish, borrow, pull]) };
  }

  /* ---------- the one visual ----------
   * paint(host, hint, state, panel?)
   * state = { open } is the caller's, so a re-render keeps a hint open. Pass
   * `panel` to open an existing element instead of the hint's own text. The
   * button survives a repaint, so focus does too. */
  var uid = 0;
  function paint(host, hint, state, panel) {
    if (!host || !global.document) return;
    host.hidden = !hint;
    if (!hint) { if (panel) panel.hidden = true; return; }
    var btn = host.querySelector('.ctxHint'), box = panel || host.querySelector('.ctxHintMore');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ctxHint';
      btn.appendChild(document.createElement('span'));
      host.appendChild(btn);
      if (!box) { box = document.createElement('div'); box.className = 'ctxHintMore'; host.appendChild(box); }
      if (!box.id) box.id = 'ctxHint' + (++uid);
      btn.setAttribute('aria-controls', box.id);
    }
    btn.firstChild.textContent = hint.line;
    if (!panel) {
      box.textContent = '';
      hint.more.forEach(function (t) { var p = document.createElement('p'); p.textContent = t; box.appendChild(p); });
    }
    function sync() {
      box.hidden = !state.open;
      btn.setAttribute('aria-expanded', state.open ? 'true' : 'false');
    }
    btn.onclick = function () { state.open = !state.open; sync(); };
    sync();
  }

  var API = { topChange: topChange, song: song, studio: studio, compose: compose, paint: paint };
  global.ContextHints = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : this);
