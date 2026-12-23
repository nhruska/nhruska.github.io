/* =====================================================================
 * roman-style.test.js  -  the Roman-numeral convention preference
 * (music/shared/roman-style.js) and the labels it selects
 * (theory.js romanInKey's `style`). Run: node test/roman-style.test.js
 * ===================================================================== */
'use strict';
var assert = require('assert');
var lsReset = require('./helpers/local-storage-reset.js');
var RomanStyle = require('../music/shared/roman-style.js');
var Circle = require('../music/shared/circle.js');
var T = require('../music/shared/theory.js');

var passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + e.message); }
}
var ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
// Hand-written from theory-professor-review-20260703.md, not derived from the code.
var LEAD = {
  Major: 'I ii iii IV V vi vii°',
  Minor: 'i ii° bIII iv v bVI bVII',
  Mixolydian: 'I ii iii° IV v vi bVII',
  Dorian: 'i ii bIII IV v vi° bVII'
};
var CLASSICAL = {
  Major: 'I ii iii IV V vi vii°',
  Minor: 'i ii° III iv v VI VII',
  Mixolydian: 'I ii iii° IV v vi VII',
  Dorian: 'i ii III IV v vi° VII'
};
function labels(root, mode, style) {
  return Circle.diatonic(root, mode.toLowerCase()).map(function (d) { return T.romanInKey(d.chord, root, mode, style); }).join(' ');
}

test('unset, corrupt or blocked storage reads as classical', function () {
  global.localStorage = lsReset.fakeStore();
  assert.strictEqual(RomanStyle.get(), 'classical');
  global.localStorage.setItem(RomanStyle.KEY, 'nonsense');
  assert.strictEqual(RomanStyle.get(), 'classical');
  delete global.localStorage;
  assert.strictEqual(RomanStyle.get(), 'classical');
});
test('set() round-trips both styles and ignores anything else', function () {
  global.localStorage = lsReset.fakeStore();
  RomanStyle.set('leadsheet');
  assert.strictEqual(global.localStorage.getItem('music.romanStyle.v1'), 'leadsheet');
  RomanStyle.set('nonsense');
  assert.strictEqual(RomanStyle.get(), 'leadsheet');
  RomanStyle.set('classical');
  assert.strictEqual(RomanStyle.get(), 'classical');
});
Object.keys(LEAD).forEach(function (mode) {
  test(mode + ': both conventions, all 12 roots', function () {
    ROOTS.forEach(function (r) {
      assert.strictEqual(labels(r, mode, 'leadsheet'), LEAD[mode], r + ' ' + mode + ' leadsheet');
      assert.strictEqual(labels(r, mode, 'classical'), CLASSICAL[mode], r + ' ' + mode + ' classical');
      assert.strictEqual(labels(r, mode), CLASSICAL[mode], r + ' ' + mode + ' default');
    });
  });
});
test('E Mixolydian D reads bVII, 7ths and lowercase saved modes included', function () {
  assert.strictEqual(T.romanInKey('D', 'E', 'mixolydian', 'leadsheet'), 'bVII');
  assert.strictEqual(T.romanInKey('Fmaj7', 'A', 'minor', 'leadsheet'), 'bVI');
  assert.strictEqual(T.romanInKey('E7', 'A', 'Minor', 'leadsheet'), 'V');
});
test('lead sheet tells F from F# in A minor; classical calls both VI', function () {
  assert.strictEqual(T.romanInKey('F', 'A', 'Minor', 'leadsheet'), 'bVI');
  assert.strictEqual(T.romanInKey('F#', 'A', 'Minor', 'leadsheet'), 'VI');
  assert.strictEqual(T.romanInKey('F', 'A', 'Minor'), 'VI');
  assert.strictEqual(T.romanInKey('F#', 'A', 'Minor'), 'VI');
});
test('Blues and borrowed chords read the same in both styles', function () {
  [['C7', 'Blues'], ['F7', 'Blues'], ['G', 'Blues'], ['A7', 'Blues'], ['A#', 'Major'], ['F#', 'Major']].forEach(function (p) {
    assert.strictEqual(T.romanInKey(p[0], 'C', p[1], 'leadsheet'), T.romanInKey(p[0], 'C', p[1]), p.join(' '));
  });
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
