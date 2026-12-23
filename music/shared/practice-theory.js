/* =====================================================================
 * practice-theory.js  -  what the three Practice drills ASK and how an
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
 *  Hear the mode. One answer per question; the four modes share a root.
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

  // What the app plays. events: [{ midi:[...], dur:seconds }] for Sound.playPhrase.
  // The root always sounds FIRST, low and long, so "home" is never in doubt.
  //   beginner     - root, the scale up, the home chord
  //   intermediate - root, the scale up and back down, the home chord
  //   advanced     - root, the scale up once, quicker, no chord
  function modePhrase(rootName, mode, level) {
    level = lvl(level);
    var pc = pcOf(rootName); if (pc < 0) return [];
    var steps = modeSteps(mode), bass = 48 + pc, base = 60 + pc, ev = [];
    var step = level === 'advanced' ? 0.26 : 0.32;
    ev.push({ midi: [bass, base], dur: level === 'advanced' ? 0.6 : 0.85 });
    var up = steps.map(function (s) { return base + s; }).concat([base + 12]);
    up.forEach(function (m, i) { ev.push({ midi: [m], dur: i === up.length - 1 ? step * 1.6 : step }); });
    if (level === 'intermediate') {
      up.slice(0, -1).reverse().forEach(function (m, i, a) { ev.push({ midi: [m], dur: i === a.length - 1 ? step * 1.6 : step }); });
    }
    if (level !== 'advanced') ev.push({ midi: [bass, base, base + steps[2], base + steps[4]], dur: 1.1 });
    return ev;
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
  // The pitches of a built chord, for Sound.playPhrase (root low, triad above).
  // Only the three triads the palette offers (major, minor, diminished), so
  // the intervals are stated here; the root is read from the chord's own
  // spelling, which is why "E#dim" (the vii of F# major) still sounds.
  function chordMidi(chord) {
    var m = /^([A-G][#b]*)(m|dim)?$/.exec(String(chord || ''));
    var pc = m ? pcOf(m[1]) : -1;
    if (pc < 0) return [];
    var r = 48 + pc, third = m[2] ? 3 : 4, fifth = m[2] === 'dim' ? 6 : 7;
    return [r, r + third, r + fifth, r + 12];
  }

  var API = {
    LEVELS: LEVELS,
    pcName: pcName, pcOf: pcOf, flatName: flatName, noteLabel: noteLabel, midiOf: midiOf, hzOf: hzOf,
    FIND_MAX_FRET: FIND_MAX_FRET, stringNumber: stringNumber, isDroneString: isDroneString,
    findItems: findItems, findFrets: findFrets, findWhere: findWhere, checkFind: checkFind,
    MODES: MODES, MODE_NAME: MODE_NAME, MODE_HINT: MODE_HINT, MODE_FAMILY: MODE_FAMILY,
    modeItems: modeItems, modeRoots: modeRoots, modeNotes: modeNotes, modeRootName: modeRootName,
    modePhrase: modePhrase, phraseSeconds: phraseSeconds, modeTeach: modeTeach,
    FORMS: FORMS, BUILD_KEYS: BUILD_KEYS, formById: formById,
    buildItems: buildItems, buildItem: buildItem, buildCanonical: buildCanonical, buildAccepted: buildAccepted,
    buildPalette: buildPalette, checkBuild: checkBuild, chordForRoman: chordForRoman, buildTeach: buildTeach, chordMidi: chordMidi
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (root) root.PracticeTheory = API;

})(typeof window !== 'undefined' ? window : this);
