/* =====================================================================
 * callouts.test.js  -  unit tests for the first-run per-tab callouts
 * (music/shared/callouts.js): the CONFIG shape + the additive show-once
 * store (shownFor / markShown / reset). The browser-only positioning glue
 * (mount) is exercised by the render smoke, not here.
 * Run: node test/callouts.test.js   (no deps; pure Node assert)
 * ===================================================================== */
'use strict';
var assert = require('assert');
var lsReset = require('./helpers/local-storage-reset.js');
function resetLocalStorage(seed) {
  global.localStorage = lsReset.fakeStore();
  if (seed) Object.keys(seed).forEach(function (k) { global.localStorage.setItem(k, seed[k]); });
}
resetLocalStorage();
var Callouts = require('../music/shared/callouts.js');

var passed = 0, failed = 0, cases = [];
function test(name, fn) { cases.push([name, fn]); }

test('exposes the three real tabs, in order (jam retired with SONGS-MERGE phase 1)', function () {
  // 'jam' stopped being a tab: the setlist is a SEGMENT of the Songs surface,
  // so its coach mark moved onto #segSet inside the library entry. A stale
  // 'jam' here would ask Callouts to teach a tab that no longer exists.
  assert.deepStrictEqual(Callouts.TABS, ['library', 'compose', 'tune']);
});

test('the retired jam coach mark left no orphan config behind', function () {
  assert.strictEqual(Callouts.CONFIG.jam, undefined, 'jam config should be gone, not merely unlisted');
});

test('the setlist segment is taught on the Songs surface (the job jam used to do)', function () {
  var lib = Callouts.configFor('library');
  var sels = lib.secondary.map(function (x) { return x.sel; });
  assert.ok(sels.indexOf('#segSet') !== -1,
    'the segment is the genuinely new thing on this surface - if nothing points at it, a returning user has to find their setlist by accident');
});

test('every tab has a primary target with a selector + non-empty text', function () {
  Callouts.TABS.forEach(function (tab) {
    var cfg = Callouts.configFor(tab);
    assert.ok(cfg, tab + ' has config');
    assert.ok(cfg.primary && typeof cfg.primary.sel === 'string' && cfg.primary.sel[0] === '#', tab + ' primary sel is an id');
    assert.ok(cfg.primary.text && cfg.primary.text.length > 0, tab + ' primary has copy');
    assert.ok(Array.isArray(cfg.secondary), tab + ' secondary is an array');
    cfg.secondary.forEach(function (s) {
      assert.ok(typeof s.sel === 'string' && s.text && s.text.length, tab + ' secondary well-formed');
    });
  });
});

test('primary copy stays in beginner vocabulary (no theory jargon)', function () {
  var banned = /\b(dominant|tonic|diatonic|mixolydian|dorian|aeolian|pentatonic)\b/i;
  Callouts.TABS.forEach(function (tab) {
    var cfg = Callouts.configFor(tab);
    assert.ok(!banned.test(cfg.primary.text), tab + ' primary avoids jargon: ' + cfg.primary.text);
    cfg.secondary.forEach(function (s) { assert.ok(!banned.test(s.text), tab + ' secondary avoids jargon'); });
  });
});

test('configFor returns null for an unknown tab', function () {
  assert.strictEqual(Callouts.configFor('practice'), null);
  assert.strictEqual(Callouts.configFor('nope'), null);
});

function overlap(a, aw, ah, b, bw, bh) { return a.left < b.left + bw && b.left < a.left + aw && a.top < b.top + bh && b.top < a.top + ah; }
function rect(l, t, w, h) { return { left: l, top: t, right: l + w, bottom: t + h }; }

test('placeLabels: neighbours in one bar never get stacked labels (phone review: Save tip hid the key tip)', function () {
  var items = [
    { rect: rect(14, 230, 332, 80), w: 240, h: 48 },
    { rect: rect(60, 86, 88, 44), w: 170, h: 30 },
    { rect: rect(300, 86, 46, 44), w: 180, h: 30 }
  ];
  var s = Callouts.placeLabels(items, [], 360, 640);
  assert.ok(s[0] && s[1] && s[2], 'all three fit');
  for (var i = 0; i < 3; i++) for (var j = i + 1; j < 3; j++) {
    assert.ok(!overlap(s[i], items[i].w, items[i].h, s[j], items[j].w, items[j].h), i + ' vs ' + j);
  }
});

test('placeLabels: a label wider than the old 220px allowance stays inside the right edge', function () {
  var s = Callouts.placeLabels([{ rect: rect(240, 86, 100, 44), w: 240, h: 44 }], [], 360, 640);
  assert.ok(s[0].left + 240 <= 352, 'right edge ' + (s[0].left + 240));
});

test('placeLabels: stays off a fixed bar, and drops a secondary that has no spot near its target', function () {
  var bar = rect(0, 560, 360, 80);
  var s = Callouts.placeLabels([{ rect: rect(14, 500, 332, 50), w: 200, h: 40 }], [bar], 360, 640);
  assert.ok(s[0].top + 40 <= 500, 'flips above rather than under the bar');
  var none = Callouts.placeLabels([{ rect: rect(0, 0, 360, 200), w: 200, h: 40 }, { rect: rect(0, 200, 360, 440), w: 200, h: 40 }], [], 360, 640);
  assert.strictEqual(none[1], null);
  assert.ok(none[0], 'the primary is always placed');
});

test('shownFor is false before any mark', function () {
  resetLocalStorage();
  assert.strictEqual(Callouts.shownFor('library'), false);
});

test('markShown flips only the named tab (additive, others untouched)', function () {
  resetLocalStorage();
  Callouts.markShown('library');
  assert.strictEqual(Callouts.shownFor('library'), true);
  assert.strictEqual(Callouts.shownFor('compose'), false);
  Callouts.markShown('compose');
  assert.strictEqual(Callouts.shownFor('library'), true, 'library survives a second mark');
  assert.strictEqual(Callouts.shownFor('compose'), true);
});

test('markShown persists as an object map, never a bare array', function () {
  resetLocalStorage();
  Callouts.markShown('tune');
  var raw = global.localStorage.getItem(Callouts.STORE);
  var o = JSON.parse(raw);
  assert.ok(o && typeof o === 'object' && !Array.isArray(o), 'stored value is an object');
  assert.strictEqual(o.tune, 1);
});

test('reset clears every tab (the "?" replay)', function () {
  resetLocalStorage();
  Callouts.markShown('library'); Callouts.markShown('jam');
  Callouts.reset();
  assert.strictEqual(Callouts.shownFor('library'), false);
  assert.strictEqual(Callouts.shownFor('jam'), false);
});

test('a corrupt store value degrades to "nothing shown" (defensive read)', function () {
  resetLocalStorage();
  global.localStorage.setItem(Callouts.STORE, '["library"]'); // wrong shape (array)
  assert.strictEqual(Callouts.shownFor('library'), false, 'array shape is ignored, not trusted');
  global.localStorage.setItem(Callouts.STORE, 'not json');
  assert.strictEqual(Callouts.shownFor('library'), false, 'garbage is ignored');
});

test('markShown re-marks cleanly after a corrupt read', function () {
  resetLocalStorage();
  global.localStorage.setItem(Callouts.STORE, 'not json');
  Callouts.markShown('compose');
  assert.strictEqual(Callouts.shownFor('compose'), true);
});

cases.forEach(function (c) {
  try { c[1](); passed++; console.log('  ✓ ' + c[0]); }
  catch (e) { failed++; console.log('  ✗ ' + c[0] + '\n      ' + e.message); }
});
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
