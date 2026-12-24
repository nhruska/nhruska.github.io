/* =====================================================================
 * context-hints.test.js  -  the one-line hints on Song, Studio and Compose
 * (music/shared/context-hints.js) plus firstChordIsHome, the check that
 * decides whether a keyless song's first chord may be called home.
 * The painted result is covered by test/pw/scenarios/context-hints.json.
 * Run: node test/context-hints.test.js   (no deps; pure Node assert)
 * ===================================================================== */
'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var H = require('../music/shared/context-hints.js');

var passed = 0, failed = 0, cases = [];
function test(name, fn) { cases.push([name, fn]); }
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }
var LEVELS = ['beginner', 'intermediate', 'advanced'];

var SONG = { home: 'G', key: 'G major', chords: ['G', 'D', 'Em', 'C'], romans: ['I', 'V', 'vi', 'IV'], outside: [],
  change: { from: 'G', to: 'D', count: 2 }, scale: 'G major pentatonic', notes: ['G', 'A', 'B', 'D', 'E'] };
var COMPOSE = { home: 'C', key: 'C major', chords: ['C', 'G', 'Am'], endsHome: false, romans: ['I', 'V', 'vi'], outside: [],
  lead: 'G', starter: ['C', 'G', 'Am', 'F'], borrow: ['Fm', 'Bb'], finish: { chord: 'F', name: 'Four-chord pop' } };
function withLevel(d, level, extra) { return Object.assign({}, d, { level: level }, extra || {}); }

test('topChange: either direction is one change, repeats of a chord are not a change, ties go to the first heard', function () {
  assert.deepStrictEqual(H.topChange(['G', 'C', 'G', 'D']), { from: 'G', to: 'C', count: 2 });
  assert.deepStrictEqual(H.topChange(['G', 'G', 'D', 'C']), { from: 'G', to: 'D', count: 1 });
  assert.strictEqual(H.topChange(['G', 'G']), null);
  assert.strictEqual(H.topChange([]), null);
});

test('song: each level gets its own line, and an unset level reads as beginner', function () {
  assert.strictEqual(H.song(withLevel(SONG, 'beginner')).line, 'G is home - the song rests there');
  assert.strictEqual(H.song(withLevel(SONG, 'intermediate')).line, 'In G major: I V vi IV');
  assert.strictEqual(H.song(withLevel(SONG, 'advanced')).line, 'Solo in G major pentatonic');
  assert.deepStrictEqual(H.song(withLevel(SONG, undefined)), H.song(withLevel(SONG, 'beginner')));
});

test('song: with no sure home, no level claims a home or a key', function () {
  LEVELS.forEach(function (l) {
    var h = H.song(withLevel(SONG, l, { home: null }));
    assert.strictEqual(h.line, 'Practice G to D first');
    assert.ok(!/home|major|minor/.test(h.more.join(' ')), l);
    assert.ok(/twice/.test(h.more[0]), 'two times reads "twice"');
  });
});

test('song: a one-chord song talks about the strum, never a change', function () {
  assert.ok(/One chord: A/.test(H.song({ chords: ['A'], level: 'beginner' }).line));
});

test('studio: beginners start on the root, intermediates get landing notes, advanced get the color note', function () {
  var d = { scaleKey: 'mixolydian', notes: ['G', 'A', 'B', 'C', 'D', 'E', 'F'] };
  assert.strictEqual(H.studio(withLevel(d, 'beginner')).line, 'Start and end on G, the bright dot');
  assert.strictEqual(H.studio(withLevel(d, 'intermediate')).line, 'Land on G, B or F to sound settled');
  assert.strictEqual(H.studio(withLevel(d, 'advanced')).line, 'F is the Mixolydian note - hold it');
});

test('studio: a minor scale over a major key never tells you to land on the clashing 3rd', function () {
  var d = { level: 'intermediate', scaleKey: 'pentMinor', notes: ['A', 'C', 'D', 'E', 'G'] };
  assert.strictEqual(H.studio(d).line, 'Land on A, C or E to sound settled');
  assert.strictEqual(H.studio(Object.assign({ minorOverMajor: true }, d)).line, 'Land on A or E to sound settled');
});

test('studio: every scale the guide cards cover has a hint at every level', function () {
  var cards = require('../music/shared/solo-guide.js').cards;
  Object.keys(cards).forEach(function (k) {
    LEVELS.forEach(function (l) {
      var h = H.studio({ level: l, scaleKey: k, notes: ['A', 'B', 'C#', 'D', 'E', 'F#', 'G#'] });
      assert.ok(h && !/undefined|\{/.test(h.line), k + ' ' + l);
    });
  });
  assert.strictEqual(H.studio({ scaleKey: 'nope', notes: ['A'] }), null);
});

test('compose: the line follows the chords, from empty to finished', function () {
  assert.strictEqual(H.compose(withLevel(COMPOSE, 'beginner', { chords: [] })).line, 'Tap a chord to hear it, + to keep it');
  assert.strictEqual(H.compose(withLevel(COMPOSE, 'beginner', { chords: ['C'] })).line, 'Add a second chord, then play both');
  assert.strictEqual(H.compose(withLevel(COMPOSE, 'beginner')).line, 'End on C to make it sound finished');
  assert.strictEqual(H.compose(withLevel(COMPOSE, 'beginner', { endsHome: true })).line, 'It ends on C, so it sounds finished');
  assert.strictEqual(H.compose(withLevel(COMPOSE, 'intermediate')).line, 'So far: I V vi');
  assert.strictEqual(H.compose(withLevel(COMPOSE, 'advanced', { outside: ['Fm'] })).line, 'Fm is outside C major');
  assert.strictEqual(H.compose(withLevel(COMPOSE, 'intermediate', { home: null })).line, '3 chords so far, no key set');
});

test('copy: beginner text stays inside the beginner words, all copy is plain ASCII, lines stay short', function () {
  var all = [];
  LEVELS.forEach(function (l) {
    [{}, { home: null }, { outside: ['F'] }].forEach(function (x) { all.push([l, H.song(withLevel(SONG, l, x))]); });
    ['ionian', 'aeolian', 'dorian', 'mixolydian', 'pentMajor', 'pentMinor', 'blues'].forEach(function (k) {
      all.push([l, H.studio({ level: l, scaleKey: k, notes: ['F#', 'G#', 'A#', 'B', 'C#', 'D#', 'E#'] })]);
    });
    [{}, { chords: [] }, { chords: ['C'] }, { home: null }, { chords: [], home: null }, { endsHome: true }].forEach(function (x) {
      all.push([l, H.compose(withLevel(COMPOSE, l, x))]);
    });
  });
  all.forEach(function (p) {
    var text = [p[1].line].concat(p[1].more).join(' ');
    assert.ok(p[1].line.length <= 42, p[1].line);
    assert.ok(/^[ -~]+$/.test(text) && !/;|undefined|null/.test(text), text);
    if (p[0] === 'beginner') assert.ok(!/scale|mode\b|pentatonic|numeral|\b(IV|vi|ii)\b|interval|degree|root|octave/i.test(text), text);
  });
});

test('firstChordIsHome: agrees only when the other chords back the first one', function () {
  global.window = global.window || {};
  var S = require('../music/shared/songbook.js');
  var isHome = (S.firstChordIsHome || (global.Songbook || window.Songbook).firstChordIsHome);
  assert.strictEqual(isHome(['G', 'D', 'Em', 'C'], 'G', 'Major'), true);
  assert.strictEqual(isHome(['F', 'Bb', 'Ab', 'Db'], 'F', 'Major'), false, 'half the chords are outside F major');
  assert.strictEqual(isHome(['Em', 'C', 'G', 'D'], 'E', 'Minor'), false, 'as likely to be in G');
  assert.strictEqual(isHome(['Am', 'E7', 'G', 'D', 'F', 'C'], 'A', 'Minor'), true, 'the E7 settles A minor');
});

test('wiring: loaded by the page, cached for offline, and the generic help icon is gone from the styles', function () {
  assert.ok(/shared\/context-hints\.js/.test(read('music/play/index.html')));
  assert.ok(/'\.\/shared\/context-hints\.js'/.test(read('music/sw.js')));
  assert.ok(!/\.helpIcon\b/.test(read('music/shared/songbook.css')));
  assert.ok(!/bt-st-guidebtn/.test(read('music/shared/tracks.css')));
});

cases.forEach(function (c) {
  try { c[1](); passed++; console.log('  ✓ ' + c[0]); }
  catch (e) { failed++; console.log('  ✗ ' + c[0] + '\n      ' + e.message); }
});
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
