/* =====================================================================
 * practice-theory.js  -  what the six Practice drills ASK and how an
 * answer is CHECKED. Pure: no DOM, no audio, no storage, no randomness.
 * ---------------------------------------------------------------------
 * Every note name, scale and chord here is read from circle.js (the theory
 * SSOT). This file adds only what a drill needs on top: which items exist
 * for an instrument at a level, what counts as right, and the one line a
 * wrong answer teaches. Exposes window.PracticeTheory; require()-able in
 * Node (test/practice-theory.test.js).
 *
 * WHAT COUNTS AS RIGHT (the trust contract - change these deliberately):
 *
 *  Find the note. The mic hears PITCH. It cannot see which string was
 *    plucked (the same pitch lives on several strings) and an octave can be
 *    misread. So an answer is right when its PITCH CLASS matches: F is F in
 *    any octave, on any string, and F# is Gb. The drill never claims the
 *    string was verified.
 *  Find the chord. The shape the app itself draws for that chord. A shape
 *    that would pass for the asked chord is never offered as a wrong choice.
 *  Hear the mode. One answer per question; the four modes share a root.
 *  Hear the change. One answer: the chord between two home chords.
 *  Strum in time. Taps are judged against each other and the pattern, never
 *    against an absolute clock: speakers and headphones add a delay nobody can
 *    see. A steady delay is taken out first, so only UNEVEN timing, a missed
 *    strum or an extra tap counts against the player.
 *  Build it. Compared by scale DEGREE (root + major/minor/diminished), so a
 *    chord is the same answer however it is spelled. A 12-bar has several
 *    honest forms: the plain "12-bar blues" accepts all of them, and a NAMED
 *    form ("quick-change") pins only the bars its name is about.
 *
 * LEVELS change how hard the ask is and how much help comes with it. They
 * never remove a drill.
 * ===================================================================== */
(function (root) {
  'use strict';

  var Circle = root.Circle || (typeof require === 'function' ? require('./circle.js') : null);

  var LEVELS = ['beginner', 'intermediate', 'advanced'];
  function lvl(level) { return LEVELS.indexOf(level) >= 0 ? level : 'beginner'; }

  /* ---------- pitch helpers (names come from Circle's own tables) ---------- */
  // Circle.ORDER is the 12 roots by fifths from C: ORDER[k] has pitch class
  // 7k mod 12, and 7 is its own inverse mod 12, so pc -> name is ORDER[7pc mod 12].
  function pcName(pc) { return Circle.ORDER[(((pc % 12) + 12) % 12) * 7 % 12]; }
  // Any correctly spelled name, including the ones only a key-aware spelling
  // produces (E# in F# major, Cb in Gb major): letter plus accidentals.
  var LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function pcOf(name) {
    var m = /^([A-G])([#b]*)$/.exec(String(name == null ? '' : name));
    if (!m) return -1;
    var pc = LETTER_PC[m[1]];
    for (var i = 0; i < m[2].length; i++) pc += m[2][i] === '#' ? 1 : -1;
    return ((pc % 12) + 12) % 12;
  }
  function isNatural(pc) { return pcName(pc).length === 1; }
  // The flat twin of a sharp name ("F#" -> "Gb"), or null for a natural. Read
  // from the key-aware speller: against C major the five chromatic notes take
  // the flat-degree spelling.
  function flatName(pc) {
    var s = pcName(pc);
    if (s.length === 1) return null;
    var f = Circle.noteInKey('C', 'major', s);
    return f && f !== s ? f : null;
  }
  // Keyless display: the sharp name the rest of the app uses, with its flat
  // twin beside it so neither spelling is "the wrong one".
  function noteLabel(pc) { var f = flatName(pc); return f ? pcName(pc) + ' / ' + f : pcName(pc); }
  function midiOf(hz) { return Math.round(69 + 12 * Math.log(hz / 440) / Math.LN2); }
  function hzOf(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }

  /* =====================================================================
   * FIND THE NOTE
   * ===================================================================== */
  var FIND_MAX_FRET = { beginner: 3, intermediate: 5, advanced: 11 };

  // "6th string (low E)" -> 6. The profile's own label is the authority; the
  // count-from-the-far-end rule is only the fallback for a pack without one.
  function stringNumber(profile, idx) {
    var s = profile.strings[idx], m = s && /^(\d+)(?:st|nd|rd|th)\b/.exec(String(s.l || ''));
    return m ? parseInt(m[1], 10) : profile.strings.length - idx;
  }
  // A short string that is not fretted in normal playing (the banjo's 5th).
  // Only its open note is asked: fret numbers on it are counted two different
  // ways, so any fretted question there could be read as wrong.
  function isDroneString(profile, idx) { return /drone/i.test(String(profile.strings[idx].l || '')); }

  // findItems(profile, level) -> every question this instrument can be asked.
  // id is stable across sessions: "<profileId>|<stringIdx>|<fret>".
  function findItems(profile, level) {
    level = lvl(level);
    var out = [], maxFret = FIND_MAX_FRET[level];
    if (!profile || !profile.strings) return out;
    profile.strings.forEach(function (s, i) {
      var open = midiOf(s.f), top = isDroneString(profile, i) ? 0 : maxFret;
      for (var fret = 0; fret <= top; fret++) {
        var midi = open + fret, pc = ((midi % 12) + 12) % 12;
        if (level === 'beginner' && !isNatural(pc)) continue;
        out.push({
          id: profile.id + '|' + i + '|' + fret,
          string: i, fret: fret, midi: midi, pc: pc, hz: hzOf(midi),
          name: pcName(pc), label: noteLabel(pc),
          stringNo: stringNumber(profile, i), stringLabel: s.l
        });
      }
    });
    return out;
  }
  // The fret array Diagram.render draws for "this one note": the asked string
  // fretted (or open), every other string muted.
  function findFrets(profile, item) {
    return profile.strings.map(function (s, i) { return i === item.string ? item.fret : -1; });
  }
  function findWhere(item) {
    return item.fret === 0 ? item.name + ' is the open ' + item.stringLabel + '.' : item.name + ' is fret ' + item.fret + ' on the ' + item.stringLabel + '.';
  }
  // checkFind(item, heardMidi) -> { ok, exact, heard }
  //   ok    - pitch class matches (the contract above)
  //   exact - the very pitch asked for, not an octave away
  //   heard - the note name that was heard
  function checkFind(item, heardMidi) {
    var pc = ((Math.round(heardMidi) % 12) + 12) % 12;
    return { ok: pc === item.pc, exact: Math.round(heardMidi) === item.midi, heard: pcName(pc), heardPc: pc };
  }

  /* =====================================================================
   * HEAR THE MODE
   * ===================================================================== */
  var MODES = ['major', 'mixolydian', 'dorian', 'minor'];
  var MODE_NAME = { major: 'Major', mixolydian: 'Mixolydian', dorian: 'Dorian', minor: 'Minor' };
  // The one fact that tells each mode from its nearest neighbor. Shown on the
  // answer buttons at the middle level, where the names are still new.
  var MODE_HINT = { major: 'bright', mixolydian: 'major, lower 7th', dorian: 'minor, brighter 6th', minor: 'dark' };
  var MODE_FAMILY = { major: 'major', mixolydian: 'major', dorian: 'minor', minor: 'minor' };
  // Comfortable roots for a root that stays put all round (open-string keys).
  var EASY_ROOTS = ['C', 'D', 'E', 'G', 'A'];

  // beginner: the two that differ most. Everyone else: all four.
  function modeItems(level) { return lvl(level) === 'beginner' ? ['major', 'minor'] : MODES.slice(); }
  function modeRoots(level) { return lvl(level) === 'advanced' ? Circle.ORDER.slice().sort(function (a, b) { return pcOf(a) - pcOf(b); }) : EASY_ROOTS.slice(); }
  function modeSteps(mode) { return Circle.MODE_STEPS[mode === 'major' ? 'ionian' : mode === 'minor' ? 'aeolian' : mode]; }
  function modeNotes(rootName, mode) { return Circle.scaleInKey(rootName, mode); }
  function modeRootName(rootName, mode) { return Circle.preferredTonicName(rootName, mode); }

  // What the app plays. events: [{ midi:[n], dur:seconds }] for Sound.playPhrase,
  // one note at a time from the octave the scale button uses. The root always
  // sounds FIRST and longest, so "home" is never in doubt.
  //   beginner     - root, the scale up, then the home chord (modeHome)
  //   intermediate - root, the scale up and back down, then the home chord
  //   advanced     - root, the scale up once, quicker, no chord
  function modePhrase(rootName, mode, level) {
    level = lvl(level);
    var pc = pcOf(rootName); if (pc < 0) return [];
    var steps = modeSteps(mode), base = 60 + pc, ev = [];
    var step = level === 'advanced' ? 0.26 : 0.32;
    ev.push({ midi: [base], dur: level === 'advanced' ? 0.6 : 0.85 });
    var up = steps.map(function (s) { return base + s; }).concat([base + 12]);
    up.forEach(function (m, i) { ev.push({ midi: [m], dur: i === up.length - 1 ? step * 1.6 : step }); });
    if (level === 'intermediate') {
      up.slice(0, -1).reverse().forEach(function (m, i, a) { ev.push({ midi: [m], dur: i === a.length - 1 ? step * 1.6 : step }); });
    }
    return ev;
  }
  // The home chord strummed after the scale, as a chord token. None at advanced.
  function modeHome(rootName, mode, level) {
    if (lvl(level) === 'advanced' || pcOf(rootName) < 0) return null;
    return pcName(pcOf(rootName)) + (MODE_FAMILY[mode] === 'minor' ? 'm' : '');
  }
  function phraseSeconds(ev) { return ev.reduce(function (t, e) { return t + e.dur; }, 0); }

  // The one line a wrong answer teaches. Names the real notes for this root
  // (the 3rd, 6th or 7th that carries the difference), never just the rule.
  function modeTeach(asked, given, rootName, level) {
    level = lvl(level);
    var name = MODE_NAME[asked];
    if (level === 'beginner') {
      return asked === 'minor' ? 'That was minor. Its 3rd note sits lower, so it sounds darker.'
        : 'That was major. Its 3rd note sits higher, so it sounds brighter.';
    }
    var a = modeNotes(rootName, asked), g = modeNotes(rootName, given);
    if (MODE_FAMILY[asked] !== MODE_FAMILY[given]) {
      return asked === 'major' || asked === 'mixolydian'
        ? 'That was ' + name + '. Its 3rd is high (' + a[2] + ' here, not ' + g[2] + '), so it sits on the major side.'
        : 'That was ' + name + '. Its 3rd is low (' + a[2] + ' here, not ' + g[2] + '), so it sits on the minor side.';
    }
    if (asked === 'mixolydian') return 'That was Mixolydian. It is major with a lower 7th: ' + a[6] + ' here, not ' + g[6] + '.';
    if (asked === 'major') return 'That was major. Its 7th leans up into the root: ' + a[6] + ' here, not ' + g[6] + '.';
    if (asked === 'dorian') return 'That was Dorian. It is minor with a brighter 6th: ' + a[5] + ' here, not ' + g[5] + '.';
    return 'That was minor. Its 6th is low: ' + a[5] + ' here, not ' + g[5] + '.';
  }

  /* =====================================================================
   * FIND THE CHORD
   * ===================================================================== */
  // Only shapes the instrument's own profile lists are asked, so the drill
  // teaches the same fingering the rest of the app draws and strums.
  var CHORD_TONES = { '': [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10] };
  var CHORD_MODE = { '': 'major', m: 'minor', '7': 'mixolydian', maj7: 'major', m7: 'minor' };   // the scale its notes are spelled in
  var FIRST_CHORDS = ['C', 'D', 'E', 'G', 'A', 'Am', 'Dm', 'Em'];
  function chordParts(name) {
    var m = /^([A-G][#b]?)(maj7|m7|m|7)?$/.exec(String(name || ''));
    return m ? { root: m[1], pc: pcOf(m[1]), q: m[2] || '' } : null;
  }
  // The pitch classes a fret array really sounds on this instrument.
  function shapePcs(profile, frets) {
    var out = [];
    frets.forEach(function (fr, i) {
      if (fr < 0) return;
      var pc = (midiOf(profile.strings[i].f) + fr) % 12;
      if (out.indexOf(pc) < 0) out.push(pc);
    });
    return out;
  }
  // chordItems(profile, level) -> [{ id, name, label, pc, q, tones, frets, pcs }]
  //   beginner     - the eight first chords
  //   intermediate - every major, minor and 7th on a natural root
  //   advanced     - every root, plus maj7 and m7
  function chordItems(profile, level) {
    level = lvl(level);
    var out = [], seen = {}, all = (profile && profile.chords) || {};
    Object.keys(all).forEach(function (name) {
      var c = chordParts(name); if (!c || seen[c.pc + c.q]) return;
      if (level === 'beginner' && FIRST_CHORDS.indexOf(name) < 0) return;
      if (level === 'intermediate' && (!isNatural(c.pc) || (c.q !== '' && c.q !== 'm' && c.q !== '7'))) return;
      seen[c.pc + c.q] = true;
      var flat = flatName(c.pc);
      out.push({
        id: profile.id + '|' + pcName(c.pc) + c.q, name: name,
        label: pcName(c.pc) + c.q + (flat ? ' / ' + flat + c.q : ''),
        pc: c.pc, q: c.q, tones: CHORD_TONES[c.q].map(function (t) { return (c.pc + t) % 12; }),
        frets: all[name], pcs: shapePcs(profile, all[name])
      });
    });
    return out;
  }
  function shapeDistance(a, b) {
    return a.frets.reduce(function (t, f, i) { return t + Math.min(4, Math.abs(f - b.frets[i])); }, 0);
  }
  // Would a player be right to call this shape the asked chord? Yes when it
  // sounds nothing else and has the 3rd (and the 7th, if the chord has one):
  // Em is C major 7 without its root. Plain A is not an A7, it lacks the 7th.
  function passesFor(o, item) {
    return o.pcs.every(function (pc) { return item.tones.indexOf(pc) >= 0; })
      && o.pcs.indexOf(item.tones[1]) >= 0 && (item.tones.length < 4 || o.pcs.indexOf(item.tones[3]) >= 0);
  }
  // Four shapes to choose from, the asked one among them, and never a wrong one
  // that would pass for it. Past the first level the wrong ones are the
  // near misses (same root, or almost the same fingering).
  function chordChoices(items, item, level, rng) {
    function pull(list) { return list.splice(Math.min(list.length - 1, Math.floor(rng() * list.length)), 1)[0]; }
    var pool = items.filter(function (o) {
      return o !== item && !passesFor(o, item);
    });
    var picks = [item];
    if (lvl(level) !== 'beginner') {
      var twins = pool.filter(function (o) { return o.pc === item.pc; });
      if (twins.length) { var tw = pull(twins); picks.push(tw); pool.splice(pool.indexOf(tw), 1); }
      pool.sort(function (a, b) { return shapeDistance(a, item) - shapeDistance(b, item); });
      pool = pool.slice(0, 5);
    }
    while (picks.length < 4 && pool.length) picks.push(pull(pool));
    var out = [];
    while (picks.length) out.push(pull(picks));
    return out;
  }
  // A chord's notes, spelled in its own key ("Bb D F", never "A# D F").
  function chordNotes(item) {
    var root = pcName(item.pc), mode = CHORD_MODE[item.q];
    return item.tones.map(function (pc) { return Circle.noteInKey(root, mode, pcName(pc)); });
  }
  function chordTeach(asked, given) {
    var head = 'That shape is ' + given.label + '. ';
    if (asked.pc !== given.pc) return head + 'The check mark is on ' + asked.label + '.';
    var a = chordNotes(asked), g = chordNotes(given);
    var only = a.filter(function (n, i) { return given.tones.indexOf(asked.tones[i]) < 0; });
    var extra = g.filter(function (n, i) { return asked.tones.indexOf(given.tones[i]) < 0; });
    if (!extra.length) return head + asked.label + ' has ' + only.join(' and ') + ' as well.';
    if (!only.length) return head + asked.label + ' has no ' + extra.join(' or ') + '.';
    return head + asked.label + ' has ' + only.join(' and ') + ', not ' + extra.join(' and ') + '.';
  }

  /* =====================================================================
   * HEAR THE CHANGE
   * ===================================================================== */
  // Home, one chord, home again. Framing it with home on both sides keeps the
  // ear in the key: two bare chords a 4th apart could be I IV or V I.
  var CHANGES = {
    beginner: ['IV', 'V'],
    intermediate: ['ii', 'IV', 'V', 'vi'],
    advanced: ['ii', 'iii', 'IV', 'V', 'vi', 'bVII']
  };
  var CHANGE_HINT = { IV: 'a gentle step away', V: 'wants to go home' };
  function changeItems(level) { return CHANGES[lvl(level)].slice(); }
  function changeChord(key, roman) {
    if (roman === 'bVII') return Circle.noteInKey(key, 'major', pcName(pcOf(key) + 10));
    return chordForRoman({ key: key }, roman);
  }
  // [home, asked, home] as chord tokens the pack can strum
  function changePhrase(key, roman) {
    var home = pcName(pcOf(key));
    return [home, chordToken(changeChord(key, roman)), home];
  }
  // One line on how the chord that was played sits against home.
  function changeTeach(key, roman) {
    var home = Circle.preferredTonicName(key, 'major'), lead = Circle.scaleInKey(key, 'major')[6];
    var why = {
      ii: 'It is minor, one step above home.',
      iii: 'It is minor and has ' + lead + ', the note just under home.',
      IV: 'It is major and keeps the home note, ' + home + '.',
      V: 'It is major. Its ' + lead + ' pulls up to ' + home + '.',
      vi: 'It is minor and keeps the home note, ' + home + '.',
      bVII: 'It is major, one whole step below home.'
    };
    return 'That was the ' + roman + ': ' + changeChord(key, roman) + '. ' + why[roman];
  }

  /* =====================================================================
   * STRUM IN TIME
   * ===================================================================== */
  // One bar of eighth notes: D down, U up, '.' no strum. The hand keeps
  // swinging through the gaps, so a down always lands on a beat (even cell)
  // and an up always lands between beats (odd cell). The unit test holds that.
  var STRUMS = [
    { id: 'downs',   title: 'Steady downs',      cells: 'D.D.D.D.', levels: ['beginner'] },
    { id: 'upthree', title: 'One up after 3',    cells: 'D.D.DUD.', levels: ['beginner'] },
    { id: 'downup',  title: 'Down, down-up',     cells: 'D.DUD.DU', levels: ['beginner', 'intermediate'] },
    { id: 'eighths', title: 'Steady down-ups',   cells: 'DUDUDUDU', levels: ['intermediate'] },
    { id: 'skip3',   title: 'Skip beat 3',       cells: 'D.DU.UD.', levels: ['intermediate'] },
    { id: 'island',  title: 'Island strum',      cells: 'D.DU.UDU', levels: ['intermediate', 'advanced'] },
    { id: 'back',    title: 'Only 2 and 4',      cells: '..D...D.', levels: ['advanced'] },
    { id: 'offbeat', title: 'Only the ups',      cells: '.U.U.U.U', levels: ['advanced'] },
    { id: 'threes',  title: 'Three, three, two', cells: 'D..U..D.', levels: ['advanced'] },
    { id: 'skip23',  title: 'Skip 2 and 3',      cells: 'D..U.UDU', levels: ['advanced'] }
  ];
  var STRUM_BARS = 2;                                                  // bars to hear, then as many to tap
  var STRUM_BPM = { beginner: 72, intermediate: 84, advanced: 104 };
  var STRUM_WINDOW = { beginner: 110, intermediate: 90, advanced: 75 };   // ms either side that is in time
  function strumItems(level) { level = lvl(level); return STRUMS.filter(function (s) { return s.levels.indexOf(level) >= 0; }).map(function (s) { return s.id; }); }
  function strumItem(id) { for (var i = 0; i < STRUMS.length; i++) if (STRUMS[i].id === id) return STRUMS[i]; return null; }
  function strumEighthMs(level) { return 30000 / STRUM_BPM[lvl(level)]; }
  // where a cell sits in the count: "beat 2", or "the and of 2" between beats
  function strumPlace(cell) { var b = Math.floor(cell / 2) + 1; return cell % 2 ? 'the "and" of ' + b : 'beat ' + b; }
  function strumWords(item) {
    var out = [];
    item.cells.split('').forEach(function (c, i) { if (c !== '.') out.push((c === 'D' ? 'down on ' : 'up on ') + strumPlace(i)); });
    return out.join(', ');
  }
  function median(a) { if (!a.length) return 0; var s = a.slice().sort(function (x, y) { return x - y; }), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

  // judgeStrum(item, taps, { eighthMs, windowMs, lag }) -> {
  //   ok, tapped, lag, drift, strokes:[{ bar, cell, off, mark }], extras:[{ bar, cell }], bad }
  // taps: ms, 0 = the moment beat 1 of the first tapping bar is heard.
  // lag:  the steady delay learned from this player's last good round.
  // mark: 'ok' | 'early' | 'late' | 'missed'.
  //
  // THE STEADY DELAY. A tap that is 80 ms late every single time may be the
  // player or may be the headphones, and nothing here can tell which. So the
  // delay that fits the taps best is removed before anything is judged. It is
  // bounded to well under half the closest gap between strums, so tapping a
  // whole pattern on the wrong half of the beat can never be explained away.
  function judgeStrum(item, taps, opts) {
    var e = opts.eighthMs, win = Math.min(opts.windowMs, e * 0.3), prior = opts.lag || 0;
    var cells = item.cells.split(''), want = [], b, i, bars = STRUM_BARS;
    for (b = 0; b < bars; b++) for (i = 0; i < 8; i++) if (cells[i] !== '.') want.push({ bar: b, cell: i, at: (b * 8 + i) * e });
    var minGap = Infinity;
    for (i = 1; i < want.length; i++) minGap = Math.min(minGap, want[i].at - want[i - 1].at);
    var room = Math.min(250, e * 0.6, minGap * 0.4), reach = e * 0.6;
    var sorted = taps.slice().sort(function (x, y) { return x - y; });

    function fit(lag) {
      var got = want.map(function () { return null; }), extra = [], hits = 0, cost = 0;
      sorted.forEach(function (raw) {
        var t = raw - lag;
        if (Math.min(t, raw) < -e * 0.6 || t > (bars * 8 - 0.35) * e) return;    // still listening, or already done
        var best = -1;
        for (var k = 0; k < want.length; k++) if (best < 0 || Math.abs(t - want[k].at) < Math.abs(t - want[best].at)) best = k;
        var off = t - want[best].at;
        if (Math.abs(off) > reach) { extra.push(t); return; }
        if (got[best] === null) got[best] = off;
        else if (Math.abs(off) < Math.abs(got[best])) { extra.push(want[best].at + got[best]); got[best] = off; }
        else extra.push(t);
      });
      got.forEach(function (o) { if (o === null) cost += win * 3; else { if (Math.abs(o) <= win) hits++; cost += Math.min(Math.abs(o), win * 2); } });
      return { lag: lag, got: got, extra: extra, hits: hits, score: hits * 1000 - cost - extra.length * win - Math.abs(lag - prior) * 0.2 };
    }
    var best = null, step, f;
    function allowed(lag) { return Math.max(-150, prior - room, Math.min(350, prior + room, lag)); }
    for (step = -room; step <= room; step += 5) { f = fit(allowed(prior + step)); if (!best || f.score > best.score) best = f; }
    // then centre on the typical tap: two late strums must read as two late
    // strums, not as everything else being a little early
    best = fit(allowed(best.lag + median(best.got.filter(function (o) { return o !== null; }))));

    var strokes = want.map(function (w, k) {
      var o = best.got[k];
      return { bar: w.bar, cell: w.cell, off: o, mark: o === null ? 'missed' : Math.abs(o) <= win ? 'ok' : o < 0 ? 'early' : 'late' };
    });
    var extras = best.extra.map(function (t) { var c = Math.max(0, Math.min(bars * 8 - 1, Math.round(t / e))); return { bar: Math.floor(c / 8), cell: c % 8 }; });
    var bad = strokes.filter(function (s) { return s.mark !== 'ok'; }).length + extras.length;
    function mid(bar) { return median(strokes.filter(function (s) { return s.bar === bar && s.off !== null; }).map(function (s) { return s.off; })); }
    var res = {
      tapped: strokes.some(function (s) { return s.off !== null; }) || extras.length > 0,
      ok: false, lag: best.lag, drift: mid(bars - 1) - mid(0), strokes: strokes, extras: extras, bad: bad
    };
    // One slip in a bar or so is still in time. The same slip in both bars is
    // not a slip: it is a different pattern.
    res.ok = bad === 0 || (bad <= Math.floor(want.length / 6) && strumSlip(res).n < 2);
    return res;
  }
  // The place that went wrong most (first in the bar on a tie), or null.
  function strumSlip(res) {
    var by = {}, best = null;
    function add(cell, kind) { var k = cell + kind; by[k] = by[k] || { cell: cell, kind: kind, n: 0 }; by[k].n++; }
    res.strokes.forEach(function (s) { if (s.mark !== 'ok') add(s.cell, s.mark); });
    res.extras.forEach(function (x) { add(x.cell, 'extra'); });
    Object.keys(by).forEach(function (k) { var c = by[k]; if (!best || c.n > best.n || (c.n === best.n && c.cell < best.cell)) best = c; });
    return best;
  }
  var STRUM_SLIP = { early: 'Early on ', late: 'Late on ', missed: 'Missed ', extra: 'Extra tap on ' };
  function strumSlipWords(s) { return (STRUM_SLIP[s.kind] + strumPlace(s.cell)).toLowerCase(); }
  function strumTeach(res) {
    var s = strumSlip(res); if (!s) return '';
    // the whole pattern pulling one way says more than any single strum
    var fell = res.strokes.filter(function (x) { return x.mark === 'missed'; }).length;
    if (Math.abs(res.drift) > 60 && fell <= 1) return res.drift < 0 ? 'You sped up in the second bar. Let the beat pull you back.' : 'You slowed down in the second bar. Stay with the beat.';
    var more = res.bad - s.n;
    return STRUM_SLIP[s.kind] + strumPlace(s.cell) + (s.n > 1 ? ', both times' : '') + '.' + (more > 0 ? ' ' + more + ' more to fix.' : '');
  }

  /* =====================================================================
   * BUILD IT
   * ===================================================================== */
  // segs: the form in chunks; each chunk lists the bar patterns that are
  // accepted there, the FIRST being the one shown as the answer. The accepted
  // set for a form is every way of choosing one pattern per chunk.
  var B_LAST = [['V', 'IV', 'I', 'I'], ['V', 'IV', 'I', 'V'], ['V', 'V', 'I', 'I'], ['V', 'V', 'I', 'V']];
  var FORMS = [
    { id: 'rock3', title: 'I IV V', ask: 'I, IV and V', levels: LEVELS,
      segs: [[['I', 'IV', 'V']]] },
    { id: 'blues12', title: '12-bar blues', ask: 'a 12-bar blues', levels: LEVELS, cols: 4,
      segs: [[['I', 'I', 'I', 'I'], ['I', 'IV', 'I', 'I']], [['IV', 'IV', 'I', 'I']], B_LAST],
      note: 'Any common 12-bar counts: a quick change in bar 2, and a V in bar 10 or bar 12.' },
    { id: 'blues12q', title: 'Quick-change 12-bar blues', ask: 'a quick-change 12-bar blues', levels: ['advanced'], cols: 4,
      segs: [[['I', 'IV', 'I', 'I']], [['IV', 'IV', 'I', 'I']], B_LAST],
      note: 'Quick change: bar 2 goes to the IV and comes straight back.' },
    { id: 'pop4', title: 'I V vi IV', ask: 'I, V, vi, IV', levels: ['intermediate', 'advanced'],
      segs: [[['I', 'V', 'vi', 'IV']]] },
    { id: 'doowop', title: 'I vi IV V', ask: 'I, vi, IV, V', levels: ['intermediate', 'advanced'],
      segs: [[['I', 'vi', 'IV', 'V']]] },
    { id: 'axis', title: 'vi IV I V', ask: 'vi, IV, I, V', levels: ['intermediate', 'advanced'],
      segs: [[['vi', 'IV', 'I', 'V']]] },
    { id: 'jazz251', title: 'ii V I', ask: 'ii, V, I', levels: ['intermediate', 'advanced'],
      segs: [[['ii', 'V', 'I']]] }
  ];
  var BUILD_KEYS = {
    beginner: ['G', 'C', 'D', 'A', 'E'],
    intermediate: ['C', 'G', 'D', 'A', 'E', 'F'],
    advanced: ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
  };
  function formById(id) { for (var i = 0; i < FORMS.length; i++) if (FORMS[i].id === id) return FORMS[i]; return null; }
  function buildItems(level) {
    level = lvl(level);
    var out = [];
    FORMS.forEach(function (f) {
      if (f.levels.indexOf(level) < 0) return;
      BUILD_KEYS[level].forEach(function (k) { out.push(f.id + '|' + k); });
    });
    return out;
  }
  function buildItem(id) {
    var p = String(id).split('|'), f = formById(p[0]);
    if (!f || pcOf(p[1]) < 0) return null;
    return { id: id, form: f, key: p[1], keyName: Circle.preferredTonicName(p[1], 'major'), bars: buildCanonical(f).length };
  }
  function buildCanonical(form) { return form.segs.reduce(function (a, seg) { return a.concat(seg[0]); }, []); }
  function buildAccepted(form) {
    var out = [[]];
    form.segs.forEach(function (seg) {
      var nextOut = [];
      out.forEach(function (head) { seg.forEach(function (alt) { nextOut.push(head.concat(alt)); }); });
      out = nextOut;
    });
    return out;
  }
  // The chords on offer, spelled in the key. beginner: only the chords the
  // form uses (the job is matching number to chord). intermediate: I to vi.
  // advanced: all seven, the diminished one included.
  function buildPalette(item, level) {
    level = lvl(level);
    var dia = Circle.diatonicInKey(item.key, 'major');
    var used = {};
    buildAccepted(item.form).forEach(function (seq) { seq.forEach(function (r) { used[r] = true; }); });
    return dia.filter(function (d, i) {
      if (level === 'beginner') return !!used[d.roman];
      if (level === 'intermediate') return i < 6;
      return true;
    }).map(function (d) { return { roman: d.roman, chord: d.chord, root: d.root, quality: d.quality }; });
  }
  // checkBuild(item, romans) -> { ok, best, wrong:[barIndex], first:{bar,want,got}|null }
  // `best` is the accepted form closest to what was built, so the correction
  // shown is against the variant the player was actually going for.
  function checkBuild(item, romans) {
    var acc = buildAccepted(item.form), best = acc[0], bestD = Infinity;
    acc.forEach(function (seq) {
      var d = Math.abs(seq.length - romans.length);
      for (var i = 0; i < seq.length; i++) if (romans[i] !== seq[i]) d++;
      if (d < bestD) { bestD = d; best = seq; }
    });
    var wrong = [];
    for (var i = 0; i < best.length; i++) if (romans[i] !== best[i]) wrong.push(i);
    var first = wrong.length ? { bar: wrong[0], want: best[wrong[0]], got: romans[wrong[0]] || null } : null;
    return { ok: bestD === 0, best: best, wrong: wrong, first: first };
  }
  function chordForRoman(item, roman) {
    var dia = Circle.diatonicInKey(item.key, 'major');
    for (var i = 0; i < dia.length; i++) if (dia[i].roman === roman) return dia[i].chord;
    return '';
  }
  function buildTeach(item, res) {
    if (!res.first) return '';
    var f = res.first, n = res.wrong.length;
    var head = (item.bars > 4 ? 'Bar ' : 'Chord ') + (f.bar + 1) + ' is the ' + f.want + ': ' + chordForRoman(item, f.want) + '.';
    return n > 1 ? head + ' ' + (n - 1) + ' more to fix.' : head;
  }
  // The app's chord TOKEN for a chord spelled in a key: sharps only, which is
  // what the chord pack looks voicings up by ("Bb" -> "A#", "E#dim" -> "Fdim").
  function chordToken(chord) {
    var m = /^([A-G][#b]*)(m|dim)?$/.exec(String(chord || ''));
    return m ? pcName(pcOf(m[1])) + (m[2] || '') : '';
  }

  var API = {
    LEVELS: LEVELS,
    pcName: pcName, pcOf: pcOf, flatName: flatName, noteLabel: noteLabel, midiOf: midiOf, hzOf: hzOf,
    FIND_MAX_FRET: FIND_MAX_FRET, stringNumber: stringNumber, isDroneString: isDroneString,
    findItems: findItems, findFrets: findFrets, findWhere: findWhere, checkFind: checkFind,
    MODES: MODES, MODE_NAME: MODE_NAME, MODE_HINT: MODE_HINT, MODE_FAMILY: MODE_FAMILY,
    modeItems: modeItems, modeRoots: modeRoots, modeNotes: modeNotes, modeRootName: modeRootName,
    modePhrase: modePhrase, modeHome: modeHome, phraseSeconds: phraseSeconds, modeTeach: modeTeach,
    chordItems: chordItems, chordChoices: chordChoices, chordNotes: chordNotes, passesFor: passesFor, chordTeach: chordTeach,
    CHANGES: CHANGES, CHANGE_HINT: CHANGE_HINT, changeItems: changeItems, changeChord: changeChord, changePhrase: changePhrase, changeTeach: changeTeach,
    STRUM_BARS: STRUM_BARS, STRUM_BPM: STRUM_BPM, strumItems: strumItems, strumItem: strumItem, strumPlace: strumPlace,
    STRUM_WINDOW: STRUM_WINDOW, strumWords: strumWords, strumEighthMs: strumEighthMs, judgeStrum: judgeStrum, strumSlip: strumSlip, strumSlipWords: strumSlipWords, strumTeach: strumTeach,
    FORMS: FORMS, BUILD_KEYS: BUILD_KEYS, formById: formById,
    buildItems: buildItems, buildItem: buildItem, buildCanonical: buildCanonical, buildAccepted: buildAccepted,
    buildPalette: buildPalette, checkBuild: checkBuild, chordForRoman: chordForRoman, buildTeach: buildTeach, chordToken: chordToken
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (root) root.PracticeTheory = API;

})(typeof window !== 'undefined' ? window : this);
