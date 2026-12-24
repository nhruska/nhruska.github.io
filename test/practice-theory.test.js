/* =====================================================================
 * practice-theory.test.js  -  the musical content of the six drills.
 * Run: node test/practice-theory.test.js   (no deps)
 *
 * A wrong "wrong" is the fastest way to lose a musician, so every claim the
 * drills make is checked here against the app's own theory tables (Circle)
 * and against every shipped instrument profile.
 * ===================================================================== */
'use strict';
var assert = require('assert');
var PT = require('../music/shared/practice-theory.js');
var Circle = require('../music/shared/circle.js');

var passed = 0, failed = 0, cases = [];
function test(name, fn) { cases.push([name, fn]); }
function run() {
  cases.forEach(function (c) {
    try { c[1](); passed++; console.log('  ok ' + c[0]); }
    catch (e) { failed++; console.log('  FAIL ' + c[0] + '\n      ' + e.message); }
  });
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}
var IDS = ['guitar-standard', 'guitar-dropd', 'guitar-openg', 'ukulele-gcea', 'banjo-gdgbd', 'mandolin-gdae', 'mandola-cgda'];
var P = {};
IDS.forEach(function (id) { P[id] = require('../music/shared/profiles/' + id + '.js').MusicProfiles[id]; });
var MANIFEST = require('../music/shared/profiles/manifest.json');

/* ---------- names ---------- */
test('pitch-class names are the app\'s canonical sharp names', function () {
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(PT.pcName), ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']);
  assert.strictEqual(PT.pcName(-1), 'B');
  assert.strictEqual(PT.pcName(24), 'C');
});
test('each sharp shows its flat twin: exactly Db Eb Gb Ab Bb', function () {
  assert.deepStrictEqual([1, 3, 6, 8, 10].map(PT.flatName), ['Db', 'Eb', 'Gb', 'Ab', 'Bb']);
  [0, 2, 4, 5, 7, 9, 11].forEach(function (pc) { assert.strictEqual(PT.flatName(pc), null); });
  assert.strictEqual(PT.noteLabel(6), 'F# / Gb');
  assert.strictEqual(PT.noteLabel(5), 'F');
});
test('flat and sharp spellings are the same note going in', function () {
  [['Gb', 'F#'], ['Bb', 'A#'], ['Db', 'C#'], ['Eb', 'D#'], ['Ab', 'G#']].forEach(function (p) {
    assert.strictEqual(PT.pcOf(p[0]), PT.pcOf(p[1]), p.join(' = '));
  });
  assert.strictEqual(PT.pcOf('H'), -1);
  assert.strictEqual(PT.pcOf('E#'), 5, 'E# (the 7th of F# major) is F');
  assert.strictEqual(PT.pcOf('Cb'), 11);
  assert.strictEqual(PT.pcOf('F##'), 7);
  // and it agrees with Circle's own table for all twelve canonical names
  Circle.ORDER.forEach(function (n, i) { assert.strictEqual(PT.pcOf(n), (i * 7) % 12, n); });
});

/* ---------- Find the note: every profile ---------- */
test('the test covers every profile the app ships', function () {
  var shipped = require('fs').readdirSync(__dirname + '/../music/shared/profiles').filter(function (f) { return /\.js$/.test(f); }).map(function (f) { return f.replace(/\.js$/, ''); }).sort();
  assert.deepStrictEqual(shipped, IDS.slice().sort());
  (MANIFEST.profiles || MANIFEST).forEach(function (m) { var id = m.id || m; assert.ok(P[id], 'manifest profile ' + id); });
});
test('string numbers match the app\'s own labels on every instrument', function () {
  IDS.forEach(function (id) {
    P[id].strings.forEach(function (s, i) {
      var n = PT.stringNumber(P[id], i);
      assert.ok(new RegExp('^' + n + '(st|nd|rd|th) string').test(s.l), id + ' string ' + i + ': ' + n + ' vs "' + s.l + '"');
    });
    var nums = P[id].strings.map(function (s, i) { return PT.stringNumber(P[id], i); }).sort();
    assert.deepStrictEqual(nums, P[id].strings.map(function (s, i) { return i + 1; }), id + ': every string numbered once');
  });
});
test('re-entrant ukulele: the 4th string is the HIGH G, numbered by position not pitch', function () {
  var uke = P['ukulele-gcea'], items = PT.findItems(uke, 'beginner');
  var g = items.filter(function (it) { return it.stringNo === 4 && it.fret === 0; })[0];
  assert.strictEqual(g.name, 'G');
  assert.strictEqual(g.midi, 67, 'G4, above the open C string');
  var c = items.filter(function (it) { return it.stringNo === 3 && it.fret === 0; })[0];
  assert.strictEqual(c.midi, 60);
  assert.ok(g.midi > c.midi, 'string 4 sounds higher than string 3');
});
test('banjo: the short 5th string is only ever asked open', function () {
  var banjo = P['banjo-gdgbd'];
  ['beginner', 'intermediate', 'advanced'].forEach(function (lv) {
    var fifth = PT.findItems(banjo, lv).filter(function (it) { return it.stringNo === 5; });
    assert.deepStrictEqual(fifth.map(function (it) { return it.fret; }), [0], lv);
    assert.strictEqual(fifth[0].name, 'G');
    assert.strictEqual(fifth[0].midi, 67);
  });
});
test('every question is a real note on that string: pitch = open string + fret', function () {
  var total = 0;
  IDS.forEach(function (id) {
    ['beginner', 'intermediate', 'advanced'].forEach(function (lv) {
      var items = PT.findItems(P[id], lv), seen = {};
      assert.ok(items.length >= 8, id + ' ' + lv + ' has enough to ask (' + items.length + ')');
      items.forEach(function (it) {
        total++;
        assert.ok(!seen[it.id], 'unique id ' + it.id); seen[it.id] = true;
        var open = P[id].strings[it.string].f;
        assert.ok(Math.abs(1200 * Math.log(it.hz / (open * Math.pow(2, it.fret / 12))) / Math.LN2) < 6, it.id + ' pitch');
        assert.strictEqual(it.name, PT.pcName(it.midi));
        assert.ok(it.fret <= PT.FIND_MAX_FRET[lv]);
        assert.strictEqual(it.id.split('|')[0], id);
        var frets = PT.findFrets(P[id], it);
        assert.strictEqual(frets.length, P[id].strings.length);
        assert.strictEqual(frets[it.string], it.fret);
        assert.strictEqual(frets.filter(function (f) { return f === -1; }).length, frets.length - 1);
      });
    });
  });
  assert.ok(total > 600, 'swept ' + total + ' questions');
});
test('levels only widen the range: beginner is naturals near the nut, and a subset of the rest', function () {
  IDS.forEach(function (id) {
    var b = PT.findItems(P[id], 'beginner'), m = PT.findItems(P[id], 'intermediate'), a = PT.findItems(P[id], 'advanced');
    b.forEach(function (it) { assert.strictEqual(it.name.length, 1, id + ' beginner asks ' + it.name); assert.ok(it.fret <= 3); });
    var mid = {}, adv = {};
    m.forEach(function (it) { mid[it.id] = 1; }); a.forEach(function (it) { adv[it.id] = 1; });
    b.forEach(function (it) { assert.ok(mid[it.id], it.id + ' stays at the middle level'); });
    m.forEach(function (it) { assert.ok(adv[it.id], it.id + ' stays at the top level'); });
    assert.ok(m.some(function (it) { return it.name.length === 2; }), id + ': sharps arrive at the middle level');
  });
  assert.deepStrictEqual(PT.findItems(P['guitar-standard'], 'nonsense'), PT.findItems(P['guitar-standard'], 'beginner'));
  assert.deepStrictEqual(PT.findItems(null, 'beginner'), []);
});
test('checking an answer: the note counts in any octave, and the wrong note is named', function () {
  var f = PT.findItems(P['guitar-standard'], 'beginner').filter(function (it) { return it.stringNo === 6 && it.fret === 1; })[0];
  assert.strictEqual(f.name, 'F');
  assert.deepStrictEqual(PT.checkFind(f, f.midi), { ok: true, exact: true, heard: 'F', heardPc: 5 });
  assert.strictEqual(PT.checkFind(f, f.midi + 12).ok, true);
  assert.strictEqual(PT.checkFind(f, f.midi + 12).exact, false);
  assert.strictEqual(PT.checkFind(f, f.midi - 24).ok, true);
  var miss = PT.checkFind(f, f.midi + 1);
  assert.strictEqual(miss.ok, false);
  assert.strictEqual(miss.heard, 'F#');
  assert.strictEqual(PT.findWhere(f), 'F is fret 1 on the 6th string (low E).');
  var open = PT.findItems(P['guitar-standard'], 'beginner').filter(function (it) { return it.stringNo === 5 && it.fret === 0; })[0];
  assert.strictEqual(PT.findWhere(open), 'A is the open 5th string.');
});

/* ---------- Hear the mode ---------- */
test('each mode is the scale Circle says it is, in every root', function () {
  var steps = { major: [0, 2, 4, 5, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10], dorian: [0, 2, 3, 5, 7, 9, 10], minor: [0, 2, 3, 5, 7, 8, 10] };
  PT.modeRoots('advanced').forEach(function (root) {
    PT.MODES.forEach(function (mode) {
      var notes = PT.modeNotes(root, mode);
      assert.strictEqual(notes.length, 7);
      assert.deepStrictEqual(notes.map(function (n) { return (PT.pcOf(n) - PT.pcOf(root) + 12) % 12; }), steps[mode], root + ' ' + mode);
      // one letter per degree: a correctly spelled scale never repeats a letter
      var letters = {}; notes.forEach(function (n) { letters[n[0]] = 1; });
      assert.strictEqual(Object.keys(letters).length, 7, root + ' ' + mode + ' spelled ' + notes.join(' '));
    });
  });
  assert.strictEqual(PT.modeRoots('advanced').length, 12);
});
test('what is played starts on the root, held, and contains exactly the mode', function () {
  ['beginner', 'intermediate', 'advanced'].forEach(function (lv) {
    PT.modeRoots(lv).forEach(function (root) {
      PT.MODES.forEach(function (mode) {
        var ev = PT.modePhrase(root, mode, lv), rpc = PT.pcOf(root);
        assert.ok(ev.length >= 9);
        assert.ok(ev[0].midi.every(function (m) { return m % 12 === rpc; }), 'opens on the root');
        assert.ok(ev[0].dur >= ev[1].dur * 1.8, 'and holds it');
        assert.ok(ev.every(function (e) { return e.midi.length === 1; }), 'one note at a time, like the scale button: chords are strummed, not stacked here');
        var pcs = {}; ev.forEach(function (e) { e.midi.forEach(function (m) { pcs[(m - rpc + 120) % 12] = 1; }); });
        var want = {}; Circle.MODE_STEPS[mode === 'major' ? 'ionian' : mode === 'minor' ? 'aeolian' : mode].forEach(function (s) { want[s] = 1; });
        assert.deepStrictEqual(Object.keys(pcs).sort(), Object.keys(want).sort(), root + ' ' + mode + ' ' + lv);
        ev.forEach(function (e) { assert.ok(e.dur > 0.2 && e.dur < 1.5); e.midi.forEach(function (m) { assert.ok(m >= 60 && m <= 84); }); });
      });
    });
  });
  assert.deepStrictEqual(PT.modePhrase('H', 'major', 'beginner'), []);
});
test('the four modes sound different: no two phrases are the same notes', function () {
  ['beginner', 'intermediate', 'advanced'].forEach(function (lv) {
    var sig = PT.MODES.map(function (m) { return JSON.stringify(PT.modePhrase('D', m, lv)); });
    assert.strictEqual(sig.filter(function (s, i) { return sig.indexOf(s) === i; }).length, 4, lv);
  });
});
test('levels shape the mode drill: two choices, then four; a fixed easy root, then any root', function () {
  assert.deepStrictEqual(PT.modeItems('beginner'), ['major', 'minor']);
  assert.deepStrictEqual(PT.modeItems('intermediate'), ['major', 'mixolydian', 'dorian', 'minor']);
  assert.deepStrictEqual(PT.modeItems('advanced'), PT.modeItems('intermediate'));
  assert.deepStrictEqual(PT.modeRoots('beginner'), ['C', 'D', 'E', 'G', 'A']);
  var up = PT.phraseSeconds(PT.modePhrase('C', 'major', 'intermediate')), adv = PT.phraseSeconds(PT.modePhrase('C', 'major', 'advanced'));
  assert.ok(adv < up * 0.6, 'the top level hears it once, quicker (' + adv.toFixed(1) + ' s vs ' + up.toFixed(1) + ' s)');
  assert.ok(PT.phraseSeconds(PT.modePhrase('C', 'major', 'beginner')) < 6, 'a beginner hears the whole thing in under 6 seconds');
});
test('a wrong answer teaches with the real notes that differ', function () {
  assert.strictEqual(PT.modeTeach('dorian', 'minor', 'D', 'intermediate'), 'That was Dorian. It is minor with a brighter 6th: B here, not Bb.');
  assert.strictEqual(PT.modeTeach('minor', 'dorian', 'D', 'intermediate'), 'That was minor. Its 6th is low: Bb here, not B.');
  assert.strictEqual(PT.modeTeach('mixolydian', 'major', 'G', 'advanced'), 'That was Mixolydian. It is major with a lower 7th: F here, not F#.');
  assert.strictEqual(PT.modeTeach('major', 'mixolydian', 'G', 'advanced'), 'That was major. Its 7th leans up into the root: F# here, not F.');
  assert.strictEqual(PT.modeTeach('major', 'minor', 'C', 'intermediate'), 'That was Major. Its 3rd is high (E here, not Eb), so it sits on the major side.');
  assert.strictEqual(PT.modeTeach('dorian', 'mixolydian', 'A', 'advanced'), 'That was Dorian. Its 3rd is low (C here, not C#), so it sits on the minor side.');
  assert.strictEqual(PT.modeTeach('minor', 'major', 'C', 'beginner'), 'That was minor. Its 3rd note sits lower, so it sounds darker.');
});
test('every teaching line is one short sentence pair with no dashes, semicolons or curly quotes', function () {
  var n = 0;
  ['beginner', 'intermediate', 'advanced'].forEach(function (lv) {
    PT.modeItems(lv).forEach(function (a) { PT.modeItems(lv).forEach(function (g) {
      if (a === g) return;
      PT.modeRoots(lv).forEach(function (root) {
        var line = PT.modeTeach(a, g, root, lv); n++;
        assert.ok(line.length > 20 && line.length <= 110, line);
        assert.ok(!/[\u2013\u2014\u2018\u2019\u201C\u201D;]/.test(line), line);
        assert.ok(!/undefined|null|NaN/.test(line), line);
      });
    }); });
  });
  assert.ok(n > 150);
});

/* ---------- Build it ---------- */
function item(id) { return PT.buildItem(id); }
test('the 12-bar: the standard form and its common variants are all accepted', function () {
  var it = item('blues12|A');
  assert.strictEqual(it.bars, 12);
  assert.deepStrictEqual(PT.buildCanonical(it.form), ['I', 'I', 'I', 'I', 'IV', 'IV', 'I', 'I', 'V', 'IV', 'I', 'I']);
  var ok = [
    'I I I I IV IV I I V IV I I',      // the textbook form
    'I IV I I IV IV I I V IV I I',     // quick change
    'I I I I IV IV I I V IV I V',      // turnaround on the V
    'I I I I IV IV I I V V I I',       // the older V V form
    'I IV I I IV IV I I V V I V'       // all three at once
  ];
  ok.forEach(function (s) { assert.strictEqual(PT.checkBuild(it, s.split(' ')).ok, true, s); });
  assert.strictEqual(PT.buildAccepted(it.form).length, 8);
});
test('the 12-bar: real mistakes are rejected, and the first wrong bar is named', function () {
  var it = item('blues12|A');
  var bad = PT.checkBuild(it, 'I I I I IV IV I I IV V I I'.split(' '));     // bars 9 and 10 swapped
  assert.strictEqual(bad.ok, false);
  // bar 10 as a V is a real 12-bar (V V I I), so only bar 9 is the mistake
  assert.deepStrictEqual(bad.wrong, [8]);
  assert.deepStrictEqual(bad.first, { bar: 8, want: 'V', got: 'IV' });
  assert.strictEqual(PT.buildTeach(it, bad), 'Bar 9 is the V: E.');
  var two = PT.checkBuild(it, 'I I I I I IV I I IV IV I I'.split(' '));
  assert.deepStrictEqual(two.wrong, [4, 8]);
  assert.strictEqual(PT.buildTeach(it, two), 'Bar 5 is the IV: D. 1 more to fix.');
  ['I I I I I I I I V IV I I', 'I I I I IV IV I I V IV I', 'IV I I I IV IV I I V IV I I', 'I I I I IV IV I I V IV I I I'].forEach(function (s) {
    assert.strictEqual(PT.checkBuild(it, s.split(' ')).ok, false, s);
  });
  assert.strictEqual(PT.checkBuild(it, []).ok, false);
});
test('the correction is against the variant the player was going for', function () {
  var it = item('blues12|E');
  // a quick-change 12-bar with one slip in bar 10: the fix shown keeps the quick change
  var res = PT.checkBuild(it, 'I IV I I IV IV I I V I I I'.split(' '));
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.best[1], 'IV', 'keeps their quick change');
  assert.deepStrictEqual(res.wrong, [9]);
  assert.strictEqual(PT.buildTeach(it, res), 'Bar 10 is the IV: A.');
});
test('quick-change is its own form at the top level and insists on bar 2', function () {
  var it = item('blues12q|G');
  assert.strictEqual(PT.checkBuild(it, 'I IV I I IV IV I I V IV I I'.split(' ')).ok, true);
  assert.strictEqual(PT.checkBuild(it, 'I I I I IV IV I I V IV I I'.split(' ')).ok, false);
  assert.ok(PT.buildItems('advanced').indexOf('blues12q|G') >= 0);
  assert.ok(PT.buildItems('intermediate').indexOf('blues12q|G') < 0);
});
test('chords are spelled in the key: flat keys read with flats, never A#', function () {
  var f = item('blues12|F');
  assert.strictEqual(PT.chordForRoman(f, 'IV'), 'Bb');
  var bb = item('pop4|A#');
  assert.strictEqual(bb.keyName, 'Bb');
  assert.deepStrictEqual(PT.buildPalette(bb, 'advanced').map(function (c) { return c.chord; }), ['Bb', 'Cm', 'Dm', 'Eb', 'F', 'Gm', 'Adim']);
  PT.buildItems('advanced').forEach(function (id) {
    var it = item(id), pal = PT.buildPalette(it, 'advanced');
    assert.strictEqual(pal.length, 7, id);
    var letters = {}; pal.forEach(function (c) { letters[c.root[0]] = 1; });
    assert.strictEqual(Object.keys(letters).length, 7, id + ' spelled ' + pal.map(function (c) { return c.chord; }).join(' '));
    pal.forEach(function (c, i) { assert.strictEqual(PT.pcOf(c.root), (PT.pcOf(it.key) + [0, 2, 4, 5, 7, 9, 11][i]) % 12, id + ' ' + c.roman); });
  });
});
test('every form at every level can be built from the chords on offer', function () {
  var n = 0;
  ['beginner', 'intermediate', 'advanced'].forEach(function (lv) {
    var items = PT.buildItems(lv);
    assert.ok(items.length >= 10, lv + ' has ' + items.length + ' forms to ask');
    items.forEach(function (id) {
      var it = item(id), pal = PT.buildPalette(it, lv), have = {};
      pal.forEach(function (c) { have[c.roman] = c.chord; });
      PT.buildAccepted(it.form).forEach(function (seq) {
        seq.forEach(function (r) { assert.ok(have[r], id + ' at ' + lv + ' needs ' + r); });
        assert.strictEqual(PT.checkBuild(it, seq).ok, true); n++;
      });
      assert.strictEqual(PT.checkBuild(it, PT.buildCanonical(it.form)).ok, true);
    });
  });
  assert.ok(n > 300, n + ' accepted sequences checked');
});
test('levels shape Build it: fewer chords and friendlier keys first, nothing locked', function () {
  var b = item('blues12|G');
  assert.deepStrictEqual(PT.buildPalette(b, 'beginner').map(function (c) { return c.roman; }), ['I', 'IV', 'V']);
  assert.strictEqual(PT.buildPalette(b, 'intermediate').length, 6);
  assert.strictEqual(PT.buildPalette(b, 'advanced').length, 7);
  PT.buildItems('beginner').forEach(function (id) { assert.ok(['G', 'C', 'D', 'A', 'E'].indexOf(id.split('|')[1]) >= 0, id); });
  assert.strictEqual(item('nope|C'), null);
  assert.strictEqual(item('blues12|H'), null);
});
test('every chord a drill can sound has a voicing the app can strum, on every instrument', function () {
  assert.strictEqual(PT.chordToken('Bb'), 'A#');
  assert.strictEqual(PT.chordToken('E#dim'), 'Fdim', 'the vii of F# major is not silent');
  assert.strictEqual(PT.chordToken('Cbm'), 'Bm');
  assert.strictEqual(PT.chordToken('???'), '');
  assert.strictEqual(PT.modeHome('A#', 'dorian', 'intermediate'), 'A#m');
  assert.strictEqual(PT.modeHome('G', 'mixolydian', 'beginner'), 'G');
  assert.strictEqual(PT.modeHome('G', 'major', 'advanced'), null, 'the top level gets no home chord');
  global.window = global.window || {};   // the adapter attaches itself to window
  var CPA = require('../music/shared/chord-pack-adapter.js');
  var tokens = {};
  PT.buildItems('advanced').forEach(function (id) {
    PT.buildPalette(PT.buildItem(id), 'advanced').forEach(function (c) { tokens[PT.chordToken(c.chord)] = 1; });
  });
  PT.modeRoots('advanced').forEach(function (r) { ['major', 'minor'].forEach(function (m) { tokens[PT.modeHome(r, m, 'beginner')] = 1; }); });
  assert.strictEqual(Object.keys(tokens).length, 36, 'twelve roots, three qualities');
  var silent = [];
  IDS.forEach(function (id) {
    var pack = CPA.buildAdapter(P[id]);
    Object.keys(tokens).forEach(function (t) { if (!pack.hasChord(t)) silent.push(id + ' ' + t); });
  });
  // Drop D and open G have no diminished shape anywhere in the app, so there the
  // vii falls back to its root tone, exactly as it does in Compose.
  var noDim = silent.filter(function (x) { return !/^(guitar-dropd|guitar-openg) [A-G]#?dim$/.test(x); });
  assert.deepStrictEqual(noDim, []);
});
test('short forms name the slot as a chord, long forms as a bar', function () {
  var it = item('pop4|C');
  var res = PT.checkBuild(it, ['I', 'IV', 'vi', 'IV']);
  assert.strictEqual(PT.buildTeach(it, res), 'Chord 2 is the V: G.');
  assert.strictEqual(PT.buildTeach(it, PT.checkBuild(it, ['I', 'V', 'vi', 'IV'])), '');
});


/* ---------- Find the chord: every profile ---------- */
function eachChordItem(fn) {
  IDS.forEach(function (id) { PT.LEVELS.forEach(function (lv) { var items = PT.chordItems(P[id], lv); items.forEach(function (it) { fn(it, items, id, lv); }); }); });
}
test('every shape asked really sounds its chord: only its notes, with root, 3rd and any 7th', function () {
  var n = 0;
  eachChordItem(function (it, items, id) {
    n++;
    it.pcs.forEach(function (pc) { assert.ok(it.tones.indexOf(pc) >= 0, id + ' ' + it.name + ' sounds ' + PT.pcName(pc)); });
    [it.tones[0], it.tones[1]].concat(it.tones.length > 3 ? [it.tones[3]] : []).forEach(function (pc) { assert.ok(it.pcs.indexOf(pc) >= 0, id + ' ' + it.name + ' is missing ' + PT.pcName(pc)); });
  });
  assert.ok(n > 300, 'checked ' + n);
});
test('the shapes are the app\'s own, one item per chord, and levels only widen the pool', function () {
  IDS.forEach(function (id) {
    var ids = PT.LEVELS.map(function (lv) { return PT.chordItems(P[id], lv).map(function (i) { assert.strictEqual(i.frets, P[id].chords[i.name]); return i.id; }); });
    ids.forEach(function (l) { assert.strictEqual(new Set(l).size, l.length, id); });
    assert.strictEqual(ids[0].length, 8, id + ' has the eight first chords');
    ids[0].forEach(function (x) { assert.ok(ids[1].indexOf(x) >= 0); });
    ids[1].forEach(function (x) { assert.ok(ids[2].indexOf(x) >= 0); });
    assert.ok(ids[2].length > ids[1].length);
  });
});
test('four different shapes, the asked one once, and no wrong one that would pass for it', function () {
  var r = 1; function rng() { r = (r * 16807) % 2147483647; return r / 2147483647; }
  var places = [0, 0, 0, 0];
  eachChordItem(function (it, items, id, lv) {
    for (var k = 0; k < 4; k++) {
      var c = PT.chordChoices(items, it, lv, rng);
      assert.strictEqual(c.length, 4, id + ' ' + lv + ' ' + it.name);
      assert.strictEqual(new Set(c.map(function (o) { return o.frets.join(); })).size, 4);
      assert.strictEqual(c.filter(function (o) { return o === it; }).length, 1);
      c.forEach(function (o) { assert.ok(o === it || !PT.passesFor(o, it), id + ': ' + o.name + ' passes for ' + it.name); });
      places[c.indexOf(it)]++;
    }
  });
  places.forEach(function (n) { assert.ok(n > 200, 'the answer favors a position: ' + places); });
});
test('what would pass: Em for Cmaj7 and C for Am7, but never plain A for A7', function () {
  var by = {}; PT.chordItems(P['guitar-standard'], 'advanced').forEach(function (i) { by[i.name] = i; });
  assert.ok(PT.passesFor(by.Em, by.Cmaj7)); assert.ok(PT.passesFor(by.C, by.Am7));
  assert.ok(!PT.passesFor(by.A, by.A7)); assert.ok(!PT.passesFor(by.A7, by.A)); assert.ok(!PT.passesFor(by.Am, by.A));
});
test('past the first level one wrong shape shares the root, when there is one', function () {
  var items = PT.chordItems(P['guitar-standard'], 'intermediate');
  items.forEach(function (it) {
    assert.ok(PT.chordChoices(items, it, 'intermediate', function () { return 0.4; }).some(function (o) { return o !== it && o.pc === it.pc; }), it.name);
  });
});
test('a wrong shape is named, with the notes that differ', function () {
  var by = {}; PT.chordItems(P['guitar-standard'], 'advanced').forEach(function (i) { by[i.name] = i; });
  assert.strictEqual(PT.chordTeach(by.A, by.Am), 'That shape is Am. A has C#, not C.');
  assert.strictEqual(PT.chordTeach(by.A7, by.A), 'That shape is A. A7 has G as well.');
  assert.strictEqual(PT.chordTeach(by.A, by.A7), 'That shape is A7. A has no G.');
  assert.strictEqual(PT.chordTeach(by.G, by.D), 'That shape is D. The check mark is on G.');
  assert.deepStrictEqual(PT.chordNotes(by.Bb), ['Bb', 'D', 'F']);
});

/* ---------- Hear the change ---------- */
test('home, the asked chord, home again, in every key', function () {
  assert.deepStrictEqual(PT.changePhrase('G', 'V'), ['G', 'D', 'G']);
  assert.deepStrictEqual(PT.changePhrase('A#', 'IV'), ['A#', 'D#', 'A#']);
  assert.deepStrictEqual(PT.changePhrase('C', 'bVII'), ['C', 'A#', 'C']);
  Circle.ORDER.forEach(function (k) {
    PT.changeItems('advanced').forEach(function (r) {
      var c = PT.changeChord(k, r);
      assert.strictEqual(Circle.romanFor(c, k), r, k + ' ' + r + ' = ' + c);
    });
  });
});
test('changes widen by level, spelled in the key', function () {
  assert.deepStrictEqual(PT.changeItems('beginner'), ['IV', 'V']);
  assert.strictEqual(PT.changeItems('intermediate').length, 4);
  assert.strictEqual(PT.changeItems('advanced').length, 6);
  PT.changeItems('beginner').forEach(function (r) { assert.ok(PT.CHANGE_HINT[r]); });
  assert.strictEqual(PT.changeChord('C', 'bVII'), 'Bb'); assert.strictEqual(PT.changeChord('A#', 'IV'), 'Eb');
});
test('what a miss teaches is true of the notes: shared home note, the pull, the step', function () {
  Circle.ORDER.forEach(function (k) {
    PT.changeItems('advanced').forEach(function (r) {
      var c = PT.changeChord(k, r), minor = /m$/.test(c), root = PT.pcOf(c.replace(/m$/, '')), home = PT.pcOf(k);
      var tones = [0, minor ? 3 : 4, 7].map(function (t) { return (root + t) % 12; }), line = PT.changeTeach(k, r);
      assert.strictEqual(/is minor/.test(line), minor, line);
      assert.strictEqual(/keeps the home note/.test(line), tones.indexOf(home) >= 0, line);
      assert.strictEqual(/just under home|pulls up/.test(line), tones.indexOf((home + 11) % 12) >= 0, line);
      if (/step above/.test(line)) assert.strictEqual((root - home + 12) % 12, 2);
      if (/step below/.test(line)) assert.strictEqual((root - home + 12) % 12, 10);
    });
  });
});
test('every chord in Hear the change has a voicing on every instrument', function () {
  global.window = global.window || global;
  var A = require('../music/shared/chord-pack-adapter.js');
  IDS.forEach(function (id) {
    var pack = A.buildAdapter(P[id]);
    Circle.ORDER.forEach(function (k) { PT.changeItems('advanced').forEach(function (r) { PT.changePhrase(k, r).forEach(function (t) { assert.ok(pack.hasChord(t), id + ' ' + t); }); }); });
  });
});

/* ---------- strum in time ---------- */
function seededN(seed) { var s = seed >>> 0 || 1; function u() { s = (s * 1664525 + 1013904223) >>> 0; return (s + 0.5) / 4294967296; } return { u: u, gauss: function () { return Math.sqrt(-2 * Math.log(u())) * Math.cos(6.283185307 * u()); } }; }
function perfectTaps(it, e) { var out = []; for (var b = 0; b < PT.STRUM_BARS; b++) it.cells.split('').forEach(function (c, i) { if (c !== '.') out.push((b * 8 + i) * e); }); return out; }
function judge(id, taps, lv, lag) { return PT.judgeStrum(PT.strumItem(id), taps, { eighthMs: PT.strumEighthMs(lv), windowMs: PT.STRUM_WINDOW[lv], lag: lag || 0 }); }
function eachStrum(fn) { PT.LEVELS.forEach(function (lv) { PT.strumItems(lv).forEach(function (id) { fn(id, lv, PT.strumEighthMs(lv), PT.strumItem(id)); }); }); }
test('every pattern is one bar a swinging hand can play: downs on the beat, ups between', function () {
  var seen = {};
  eachStrum(function (id, lv, e, it) {
    seen[it.cells] = id;
    assert.strictEqual(it.cells.length, 8, id);
    it.cells.split('').forEach(function (c, i) { assert.ok(c === '.' || c === (i % 2 ? 'U' : 'D'), id + ' cell ' + i); });
  });
  assert.strictEqual(Object.keys(seen).length, 10, 'ten different patterns');
  PT.LEVELS.forEach(function (lv) { assert.ok(PT.strumItems(lv).length >= 3, lv); });
  assert.strictEqual(PT.strumWords(PT.strumItem('island')), 'down on beat 1, down on beat 2, up on the "and" of 2, up on the "and" of 3, down on beat 4, up on the "and" of 4');
});
test('a player with human timing passes, whatever steady delay the speaker adds', function () {
  var r = seededN(11);
  eachStrum(function (id, lv, e) {
    var fails = 0, n = 200, k, minGap = Infinity, p = perfectTaps(PT.strumItem(id), e);
    for (k = 1; k < p.length; k++) minGap = Math.min(minGap, p[k] - p[k - 1]);
    var room = Math.min(250, e * 0.6, minGap * 0.4) - 20;
    for (k = 0; k < n; k++) { var lag = (r.u() * 2 - 1) * room; if (!judge(id, p.map(function (t) { return t + lag + r.gauss() * 22; }), lv).ok) fails++; }
    assert.ok(fails <= 4, id + ' at ' + lv + ': ' + fails + ' of ' + n + ' good players marked wrong');
  });
});
test('a long headphone delay learned in one round carries into the next', function () {
  var e = PT.strumEighthMs('beginner'), a = judge('downs', perfectTaps(PT.strumItem('downs'), e).map(function (t) { return t + 220; }), 'beginner');
  assert.ok(a.ok); assert.ok(Math.abs(a.lag - 220) < 40, String(a.lag));
  assert.ok(judge('downup', perfectTaps(PT.strumItem('downup'), e).map(function (t) { return t + 220; }), 'beginner', a.lag).ok);
});
test('tapping something else never passes: half a beat off, another pattern, or at random', function () {
  var r = seededN(5);
  eachStrum(function (id, lv, e, it) {
    var p = perfectTaps(it, e);
    // an unbroken run of eighths moved by one is still an unbroken run of eighths
    if (id !== 'eighths') [e, -e].forEach(function (shift) { assert.ok(!judge(id, p.map(function (t) { return t + shift; }), lv).ok, id + ' half a beat off'); });
    PT.strumItems(lv).forEach(function (o) { if (o !== id) assert.ok(!judge(id, perfectTaps(PT.strumItem(o), e), lv).ok, o + ' tapped for ' + id); });
    var lucky = 0, k;
    for (k = 0; k < 300; k++) if (judge(id, p.map(function () { return r.u() * 16 * e; }), lv).ok) lucky++;
    assert.ok(lucky <= 3, id + ': ' + lucky + ' random rounds passed');
  });
});
test('what went wrong is named: early, late, missed, extra, and where', function () {
  var lv = 'beginner', e = PT.strumEighthMs(lv), p = perfectTaps(PT.strumItem('downup'), e);   // cells 0 2 3 4 6 7, twice
  function off(cell, ms) { return p.map(function (t) { return Math.round(t / e) % 8 === cell ? t + ms : t; }); }
  assert.strictEqual(PT.strumTeach(judge('downup', off(3, 170), lv)), 'Late on the "and" of 2, both times.');
  assert.strictEqual(PT.strumTeach(judge('downup', off(4, -170), lv)), 'Early on beat 3, both times.');
  assert.strictEqual(PT.strumTeach(judge('downup', p.filter(function (t) { return Math.round(t / e) % 8 !== 7; }), lv)), 'Missed the "and" of 4, both times.');
  assert.strictEqual(PT.strumTeach(judge('downup', p.concat([e, 9 * e]), lv)), 'Extra tap on the "and" of 1, both times.');
  var one = judge('downup', p.slice(1), lv);
  assert.ok(!one.ok || one.bad === 1); assert.strictEqual(one.strokes[0].mark, 'missed');
});
test('speeding up says so, and no taps at all is not a wrong answer', function () {
  var lv = 'advanced', e = PT.strumEighthMs(lv), p = perfectTaps(PT.strumItem('island'), e);
  assert.ok(/sped up/.test(PT.strumTeach(judge('island', p.map(function (t) { return t * 0.96; }), lv))), PT.strumTeach(judge('island', p.map(function (t) { return t * 0.96; }), lv)));
  assert.strictEqual(judge('island', [], lv).tapped, false);
  assert.strictEqual(judge('island', p.map(function (t) { return t - 16 * e; }), lv).tapped, false, 'taps while listening are not judged');
});

run();
