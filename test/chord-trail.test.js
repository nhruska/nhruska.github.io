/* =====================================================================
 * chord-trail.test.js - tap-trail capture + pattern naming
 * (music/shared/chord-trail.js, S-AUDITION-CAPTURE).
 * Run: node test/chord-trail.test.js
 * ===================================================================== */
'use strict';
var assert = require('assert');
global.window = global; // the shared scripts attach to window and read each other from it
var Circle = require('../music/shared/circle.js');
var T = require('../music/shared/theory.js');
var S = require('../music/shared/suggest-model.js');
var ChordTrail = require('../music/shared/chord-trail.js');

var passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + (e && e.message)); }
}
function trailOf(chords) {
  var t = ChordTrail.create();
  chords.forEach(t.push);
  return t;
}
function name(chords, root, mode) { return ChordTrail.namePattern(chords, root, mode || 'ionian'); }

test('no offer until two different chords are tapped', function () {
  assert.strictEqual(trailOf([]).offer('C', 'ionian'), null);
  assert.strictEqual(trailOf(['C', 'C', 'C']).offer('C', 'ionian'), null);
  assert.deepStrictEqual(trailOf(['C', 'G']).offer('C', 'ionian').chords, ['C', 'G']);
});
test('taps keep their order, and re-hearing the last chord does not repeat it', function () {
  assert.deepStrictEqual(trailOf(['C', 'Am', 'Am', 'F', 'C']).offer('C', 'ionian').chords, ['C', 'Am', 'F', 'C']);
});
test('a phrase played twice is kept once', function () {
  assert.deepStrictEqual(trailOf(['C', 'G', 'Am', 'F', 'C', 'G', 'Am', 'F']).offer('C', 'ionian').chords, ['C', 'G', 'Am', 'F']);
});
test('a partial repeat is not folded, so no chosen chord is lost', function () {
  assert.deepStrictEqual(ChordTrail.foldLoop(['C', 'G', 'Am', 'F', 'C', 'G']), ['C', 'G', 'Am', 'F', 'C', 'G']);
});
test('the trail never exceeds what Compose accepts, dropping the oldest taps', function () {
  var all = [];
  for (var i = 0; i < S.COMPOSE_MAX + 3; i++) all.push(T.ROOTS[i % 12] + (i >= 12 ? 'm' : ''));
  assert.deepStrictEqual(trailOf(all).offer('C', 'ionian').chords, all.slice(-S.COMPOSE_MAX));
});
test('clear empties the trail', function () {
  var t = trailOf(['C', 'G']);
  t.clear();
  assert.strictEqual(t.offer('C', 'ionian'), null);
});
test('the offer is a copy: changing it cannot change the trail', function () {
  var t = trailOf(['C', 'G']);
  t.offer('C', 'ionian').chords.push('F');
  assert.deepStrictEqual(t.offer('C', 'ionian').chords, ['C', 'G']);
});

test('every family names itself in all 12 keys', function () {
  T.ROOTS.forEach(function (root) {
    ChordTrail.FAMILIES.forEach(function (f) {
      var chords = T.realizeSection(f.roman, root);
      assert.ok(chords, f.name + ' does not realize in ' + root);
      var mode = f.roman[0] === 'i' ? 'aeolian' : 'ionian';
      assert.deepStrictEqual(name(chords, root, mode), { name: f.name, whole: true, next: null }, f.name + ' in ' + root);
    });
  });
});
test('names shared with Compose come from its own table', function () {
  var names = ChordTrail.FAMILIES.map(function (f) { return f.name; });
  S.PROGRESSIONS.forEach(function (p) { assert.strictEqual(names.indexOf(p.name) >= 0, !p.mode, p.name); });
});
test('one chord short offers the chord that finishes it', function () {
  assert.deepStrictEqual(name(['G', 'D', 'Em'], 'G'), { name: '4-chord song', whole: true, next: 'C' });
  assert.deepStrictEqual(name(['Dm', 'G'], 'C'), { name: 'Jazz turnaround', whole: true, next: 'C' });
  assert.deepStrictEqual(name(['Am', 'F', 'C'], 'A', 'aeolian'), { name: 'Minor pop', whole: true, next: 'G' });
});
test('the Andalusian finish is the major V, which the minor strip does not show', function () {
  assert.deepStrictEqual(name(['Am', 'G', 'F'], 'A', 'aeolian'), { name: 'Andalusian', whole: true, next: 'E' });
  assert.ok(Circle.diatonic('A', 'aeolian').every(function (d) { return d.chord !== 'E'; }));
});
test('two chords short stays quiet', function () {
  assert.strictEqual(name(['C', 'G'], 'C'), null);
  assert.strictEqual(name(['C', 'Am'], 'C'), null);
});
test('a pattern found after some wandering is named as the ending', function () {
  assert.deepStrictEqual(name(['Em', 'Dm', 'C', 'G', 'Am', 'F'], 'C'), { name: '4-chord song', whole: false, next: null });
});
test('landing back on the first chord still names the pattern', function () {
  assert.deepStrictEqual(name(['C', 'F', 'G', 'C'], 'C'), { name: 'Three-chord rock', whole: true, next: null });
});
test('chords in a blues key are not called rock', function () {
  assert.strictEqual(name(['C7', 'F7', 'G7'], 'C', 'blues'), null);
});
test('no key, no name', function () {
  assert.strictEqual(name(['C', 'F', 'G'], null), null);
});

/* ---- the likely next chord on the strip ---- */
var MAP = require('../music/shared/sugg.js').SUGG;
var Tracks = require('../music/shared/tracks.js');
var stripOf = function (root, mode) { return Tracks.studioTheory(root, mode).chords.map(function (c) { return c.chord; }); };
function next(chords, root, mode) { return trailOf(chords).next(root, mode || 'ionian', stripOf(root, mode || 'ionian'), MAP); }

test('nothing is pointed at before the first tap or after clearing', function () {
  assert.strictEqual(next([], 'C'), null);
  var t = trailOf(['C', 'G']); t.clear();
  assert.strictEqual(t.next('C', 'ionian', stripOf('C', 'ionian'), MAP), null);
});
test('it walks a player through a proven pattern, then home', function () {
  assert.strictEqual(next(['C'], 'C'), 'G');
  assert.strictEqual(next(['C', 'G'], 'C'), 'Am');
  assert.strictEqual(next(['C', 'G', 'Am'], 'C'), 'F');
  assert.strictEqual(next(['C', 'G', 'Am', 'F'], 'C'), 'C');
});
test("the player's own loop beats a textbook answer", function () {
  assert.strictEqual(next(['C', 'Em', 'F', 'C', 'Em'], 'C'), 'F');
});
test('each mode gets its own move, not the major-key one', function () {
  assert.strictEqual(next(['Am'], 'A', 'aeolian'), 'F');
  assert.strictEqual(next(['G'], 'G', 'mixolydian'), 'F');
  assert.strictEqual(next(['Dm'], 'D', 'dorian'), 'G');
  assert.strictEqual(next(['C7'], 'C', 'blues'), 'F7');
  assert.strictEqual(next(['C7', 'F7'], 'C', 'blues'), 'C7');
});
test('it never contradicts the Add button', function () {
  assert.strictEqual(name(['Am', 'G', 'F'], 'A', 'aeolian').next, 'E'); // E is not in A minor
  assert.strictEqual(next(['Am', 'G', 'F'], 'A', 'aeolian'), null);
});
test('the diminished chord resolves home', function () {
  assert.strictEqual(next(['Bdim'], 'C'), 'C');
});
test('in every key and mode the answer is on the strip and is not the chord just played', function () {
  var checked = 0;
  T.ROOTS.forEach(function (root) {
    ['ionian', 'aeolian', 'dorian', 'mixolydian', 'blues'].forEach(function (mode) {
      var strip = stripOf(root, mode);
      strip.forEach(function (a) {
        assert.ok(next([a], root, mode), 'silent after ' + a + ' in ' + root + ' ' + mode);
        strip.forEach(function (b) {
          if (a === b) return;
          var n = next([a, b], root, mode);
          var add = (name([a, b], root, mode) || {}).next;
          // Silent only while the Add button offers a chord this strip does not have.
          if (n === null) { assert.ok(add && strip.indexOf(add) < 0, a + ' ' + b + ' silent in ' + root + ' ' + mode); return; }
          assert.ok(!add || add === n, a + ' ' + b + ' points at ' + n + ' while offering ' + add);
          assert.ok(strip.indexOf(n) >= 0 && n !== b, a + ' ' + b + ' -> ' + n + ' in ' + root + ' ' + mode);
          checked++;
        });
      });
    });
  });
  assert.ok(checked > 2000, 'only checked ' + checked);
});

console.log('chord-trail.test.js: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
