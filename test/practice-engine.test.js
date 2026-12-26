/* =====================================================================
 * practice-engine.test.js  -  "repeat what you miss", pinned.
 * Run: node test/practice-engine.test.js   (no deps)
 *
 * The scheduler is pure: the random source and the clock are handed in, so
 * every case below replays exactly. What is pinned:
 *   - the same seed gives the same round
 *   - never the same question twice in a row
 *   - nobody starves: every item comes round, even with a hostile random
 *     source and a player who misses everything
 *   - a missed item comes back soon, then once more a little later
 *   - mix-ups are named as a pair ("Dorian heard as minor")
 *   - storage is defensive and rides the app's backup and restore
 * ===================================================================== */
'use strict';
var assert = require('assert');
var E = require('../music/shared/practice-engine.js');
var Backup = require('../music/shared/backup.js');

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
function seeded(seed) { var s = (seed >>> 0) || 1; return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function ids(n) { var a = []; for (var i = 0; i < n; i++) a.push('i' + i); return a; }
function fakeStore(seed) {
  var map = {};
  if (seed) Object.keys(seed).forEach(function (k) { map[k] = seed[k]; });
  return {
    get length() { return Object.keys(map).length; },
    key: function (i) { return Object.keys(map)[i]; },
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
    setItem: function (k, v) { map[k] = String(v); },
    removeItem: function (k) { delete map[k]; },
    _map: map
  };
}
// play `count` questions; `judge(id, i)` returns 'right' | 'wrong' | 'helped'
function play(eng, count, judge) {
  var seq = [];
  for (var i = 0; i < count; i++) { var id = eng.next(); seq.push(id); eng.answer(id, judge(id, i)); }
  return seq;
}

/* ---------- determinism ---------- */
test('same seed, same answers: the same round, question for question', function () {
  function round(seed) {
    var r = seeded(seed), j = seeded(seed + 99);
    return play(E.create({ items: ids(12), rng: r, now: function () { return 5; } }), 300, function () { return j() < 0.3 ? 'wrong' : 'right'; });
  }
  assert.deepStrictEqual(round(7), round(7));
  assert.notDeepStrictEqual(round(7), round(8), 'and a different seed is a different round');
});
test('with no rng handed in it is still deterministic (never Math.random)', function () {
  var a = play(E.create({ items: ids(6) }), 60, function () { return 'right'; });
  var b = play(E.create({ items: ids(6) }), 60, function () { return 'right'; });
  assert.deepStrictEqual(a, b);
});

/* ---------- no immediate repeats ---------- */
test('never the same question twice in a row, at any pool size from 2 up', function () {
  [2, 3, 5, 12, 40].forEach(function (n) {
    [1, 2, 3].forEach(function (seed) {
      var j = seeded(seed * 31);
      var seq = play(E.create({ items: ids(n), rng: seeded(seed) }), 800, function () { var x = j(); return x < 0.35 ? 'wrong' : x < 0.45 ? 'helped' : 'right'; });
      for (var i = 1; i < seq.length; i++) assert.notStrictEqual(seq[i], seq[i - 1], 'n=' + n + ' seed=' + seed + ' at ' + i);
    });
  });
});
test('a pool of one just repeats (nothing else to ask), an empty pool asks nothing', function () {
  var e = E.create({ items: ['only'] });
  assert.strictEqual(e.next(), 'only'); e.answer('only', 'wrong'); assert.strictEqual(e.next(), 'only');
  assert.strictEqual(E.create({ items: [] }).next(), null);
});
test('minGap 0 (Hear the mode): repeats are allowed, a run of three is not', function () {
  // the answer must not be guessable from "it is never the same twice"
  var seq = play(E.create({ items: ['major', 'minor'], rng: seeded(3), minGap: 0, maxRun: 2 }), 600, function () { return 'right'; });
  var doubles = 0;
  for (var i = 1; i < seq.length; i++) {
    if (seq[i] === seq[i - 1]) doubles++;
    if (i >= 2) assert.ok(!(seq[i] === seq[i - 1] && seq[i] === seq[i - 2]), 'three in a row at ' + i);
  }
  assert.ok(doubles > 40, 'same-again does happen (' + doubles + ' times in 600)');
});

/* ---------- no starvation ---------- */
function worstWait(seq, pool) {
  var last = {}, worst = 0;
  pool.forEach(function (id) { last[id] = -1; });
  seq.forEach(function (id, i) { worst = Math.max(worst, i - last[id]); last[id] = i; });
  pool.forEach(function (id) { worst = Math.max(worst, seq.length - last[id]); });
  return worst;
}
test('nobody starves: every item comes round, under a hostile rng and every kind of player', function () {
  var rngs = { zero: function () { return 0; }, one: function () { return 0.999999; }, seeded: seeded(5), nan: function () { return NaN; } };
  var players = {
    allWrong: function () { return 'wrong'; }, allRight: function () { return 'right'; }, allHelped: function () { return 'helped'; },
    oneBad: function (id) { return id === 'i0' ? 'wrong' : 'right'; }
  };
  [3, 8, 24].forEach(function (n) {
    Object.keys(rngs).forEach(function (rk) {
      Object.keys(players).forEach(function (pk) {
        var pool = ids(n), seq = play(E.create({ items: pool, rng: rngs[rk] }), 1500, players[pk]);
        var bound = Math.max(8, 3 * n) + n + 2;
        var w = worstWait(seq, pool);
        assert.ok(w <= bound, 'n=' + n + ' rng=' + rk + ' player=' + pk + ': an item waited ' + w + ' questions (bound ' + bound + ')');
      });
    });
  });
});
test('BROKEN ON PURPOSE: without the stale guard, a hostile rng starves most of the pool', function () {
  var pool = ids(8);
  var seq = play(E.create({ items: pool, rng: function () { return 0; }, staleAfter: 1e9 }), 400, function () { return 'right'; });
  var seen = {}; seq.forEach(function (id) { seen[id] = true; });
  assert.ok(Object.keys(seen).length < pool.length, 'the guard is what brings the rest round');
});

/* ---------- repeat the misses ---------- */
test('a missed item returns 2 to 3 questions later, then once more 5 to 6 after that', function () {
  [1, 2, 3, 4, 5, 6].forEach(function (seed) {
    var eng = E.create({ items: ids(20), rng: seeded(seed) });
    var first = eng.next(); eng.answer(first, 'wrong');
    var seq = [first];
    for (var i = 0; i < 14; i++) { var id = eng.next(); seq.push(id); eng.answer(id, 'right'); }
    var back = seq.indexOf(first, 1);
    assert.ok(back === 2 || back === 3, 'seed ' + seed + ': came back after ' + back);
    var again = seq.indexOf(first, back + 1);
    assert.ok(again - back === 5 || again - back === 6, 'seed ' + seed + ': second return after ' + (again - back));
  });
});
test('"Show me" (helped) comes back like a miss', function () {
  var eng = E.create({ items: ids(20), rng: seeded(2) });
  var first = eng.next(); eng.answer(first, 'helped');
  var seq = [first];
  for (var i = 0; i < 5; i++) { var id = eng.next(); seq.push(id); eng.answer(id, 'right'); }
  var back = seq.indexOf(first, 1);
  assert.ok(back === 2 || back === 3, 'came back after ' + back);
});
test('items you keep missing are asked more often than items you know, but never crowd them out', function () {
  var pool = ids(10), count = {};
  pool.forEach(function (id) { count[id] = 0; });
  var seq = play(E.create({ items: pool, rng: seeded(11) }), 2000, function (id) { return (id === 'i0' || id === 'i1') ? 'wrong' : 'right'; });
  seq.forEach(function (id) { count[id]++; });
  var weak = (count.i0 + count.i1) / 2, solid = 0;
  for (var i = 2; i < 10; i++) solid += count['i' + i];
  solid /= 8;
  assert.ok(weak > solid * 2, 'missed items asked ' + weak + ' times vs ' + solid.toFixed(0) + ' for known ones');
  assert.ok(solid > 2000 / 10 / 4, 'known items still get a fair share (' + solid.toFixed(0) + ')');
});
test('what was learned carries into the next sitting: weak items lead, strong ones wait', function () {
  var pool = ids(10), stats = {};
  pool.forEach(function (id, i) { stats[id] = i < 2 ? [0, 4, 0, 1] : [6, 0, 4, 1]; });
  var count = {}; pool.forEach(function (id) { count[id] = 0; });
  play(E.create({ items: pool, rng: seeded(4), stats: stats }), 400, function () { return 'right'; }).slice(0, 40).forEach(function (id) { count[id]++; });
  assert.ok(count.i0 + count.i1 >= 10, 'the two weak items take ' + (count.i0 + count.i1) + ' of the first 40');
});
test('stats() reports right, wrong, strength and the injected clock', function () {
  var t = 1000, eng = E.create({ items: ['a', 'b', 'c'], rng: seeded(1), now: function () { return t; } });
  var id = eng.next(); eng.answer(id, 'right'); t = 2000;
  var id2 = eng.next(); eng.answer(id2, 'wrong');
  var st = eng.stats();
  assert.deepStrictEqual(st[id], [1, 0, 1, 1000]);
  assert.deepStrictEqual(st[id2], [0, 1, 0, 2000]);
  assert.strictEqual(Object.keys(st).length, 2, 'unasked items are not written');
});
test('junk stats are read defensively', function () {
  var eng = E.create({ items: ['a', 'b'], stats: { a: 'nope', b: [NaN, -3, 99, 'x'], __proto__: { c: [1, 1, 1, 1] } } });
  assert.ok(eng.next());
  assert.strictEqual(eng._peek('b').st, 4, 'strength clamped');
  assert.strictEqual(eng._peek('b').w, 0);
});

/* ---------- the round tally ---------- */
test('the round summary counts right, wrong and shown, and names each mix-up as a pair', function () {
  var s = E.session();
  s.record({ ok: true });
  s.record({ ok: false, asked: 'Dorian', given: 'Minor', key: 'dorian>minor' });
  s.record({ ok: false, asked: 'Dorian', given: 'Minor', key: 'dorian>minor' });
  s.record({ ok: false, asked: 'Major', given: 'Mixolydian', key: 'major>mixolydian' });
  s.record({ helped: true, asked: 'F', given: 'G' });
  s.record({ ok: false });                                    // wrong with nothing named
  var sum = s.summary();
  assert.deepStrictEqual({ asked: sum.asked, right: sum.right, wrong: sum.wrong, helped: sum.helped }, { asked: 6, right: 1, wrong: 4, helped: 1 });
  assert.deepStrictEqual(sum.mixups, [{ asked: 'Dorian', given: 'Minor', n: 2 }, { asked: 'Major', given: 'Mixolydian', n: 1 }]);
});
test('an empty round summarizes to zeros', function () {
  assert.deepStrictEqual(E.session().summary(), { asked: 0, right: 0, wrong: 0, helped: 0, mixups: [] });
});

/* ---------- remembered mix-ups ---------- */
test('a wrong answer is remembered as a pair, a right answer wears it away', function () {
  var d = E.empty().drills.mode;
  E.noteMix(d, 'dorian>minor', 'Dorian', 'Minor', false, 10);
  E.noteMix(d, 'dorian>minor', 'Dorian', 'Minor', false, 20);
  E.noteMix(d, 'major>mixolydian', 'Major', 'Mixolydian', false, 30);
  assert.deepStrictEqual(E.topMix(d), { n: 2, asked: 'Dorian', given: 'Minor' });
  E.noteMix(d, 'dorian>', null, null, true, 40);
  assert.deepStrictEqual(E.topMix(d), { n: 1, asked: 'Major', given: 'Mixolydian' }, 'tie goes to the most recent');
  E.noteMix(d, 'dorian>', null, null, true, 50);
  E.noteMix(d, 'major>', null, null, true, 60);
  assert.strictEqual(E.topMix(d), null, 'learned: the line goes away');
});
test('topMix can be narrowed to one instrument', function () {
  var d = E.empty().drills.find;
  E.noteMix(d, 'guitar-standard|0|1>6', 'F', 'F#', false, 1);
  E.noteMix(d, 'ukulele-gcea|2|1>5', 'F', 'E', false, 2);
  assert.deepStrictEqual(E.topMix(d, 'ukulele-gcea|'), { n: 1, asked: 'F', given: 'E' });
  assert.strictEqual(E.topMix(d, 'banjo-gdgbd|'), null);
});
test('only the newest 12 mix-ups are kept', function () {
  var d = E.empty().drills.find;
  for (var i = 0; i < 30; i++) E.noteMix(d, 'a' + i + '>b', 'A' + i, 'B', false, i);
  assert.strictEqual(Object.keys(d.mix).length, 12);
  assert.ok(d.mix['a29>b'] && !d.mix['a0>b']);
});

/* ---------- storage ---------- */
test('the key lives under the music. prefix the backup already owns', function () {
  assert.strictEqual(E.KEY, 'music.practice.v1');
  assert.strictEqual(Backup.owned(E.KEY), true);
});
test('sanitize: anything that is not a well-formed state becomes an empty one', function () {
  [null, undefined, 3, 'x', [], { drills: 7 }, { drills: { find: [] } }, { level: 'advanced', mic: 'on' }].forEach(function (raw) {
    assert.deepStrictEqual(E.sanitize(raw), E.empty());
  });
});
test('sanitize keeps the good rows and drops the bad ones', function () {
  var out = E.sanitize({
    v: 9, level: 'advanced', mic: 'off', extra: 'ignored',
    drills: {
      find: { items: { ok: [3, 1, 2, 500], clamp: [1, 0, 99, 5], short: [1, 2], neg: [-1, 0, 0, 0], str: 'x' },
              mix: { 'a>b': [2, 9, 'F', 'F#'], bad1: [0, 1, 'A', 'B'], bad2: [1, 1, '', 'B'], bad3: 'x' } },
      nope: { items: { x: [1, 1, 1, 1] } }
    }
  });
  assert.ok(!('level' in out), 'no private copy of the level: GuidanceLevel owns it');
  assert.strictEqual(out.mic, 'off');
  assert.deepStrictEqual(out.drills.find.items, { ok: [3, 1, 2, 500], clamp: [1, 0, 4, 5] });
  assert.deepStrictEqual(out.drills.find.mix, { 'a>b': [2, 9, 'F', 'F#'] });
  assert.deepStrictEqual(Object.keys(out.drills).sort(), ['build', 'change', 'chord', 'find', 'mode', 'strum']);
});
test('load and save never throw: broken JSON, a blocked store, no store at all', function () {
  assert.deepStrictEqual(E.load(fakeStore({ 'music.practice.v1': '{not json' })), E.empty());
  var blocked = { getItem: function () { throw new Error('blocked'); }, setItem: function () { throw new Error('quota'); } };
  assert.deepStrictEqual(E.load(blocked), E.empty());
  assert.strictEqual(E.save(E.empty(), blocked), false);
  assert.deepStrictEqual(E.load(null), E.empty());        // Node: no localStorage
  assert.strictEqual(E.save(E.empty(), null), false);
});
test('progress survives the app\'s own backup and restore, onto a fresh device', function () {
  var a = fakeStore();
  var st = E.empty(); st.mic = 'off';
  var eng = E.create({ items: ['guitar-standard|0|1', 'guitar-standard|0|3'], rng: seeded(1), now: function () { return 77; } });
  var id = eng.next(); eng.answer(id, 'wrong');
  st.drills.find.items = eng.stats();
  E.noteMix(st.drills.find, id + '>6', 'F', 'F#', false, 77);
  assert.strictEqual(E.save(st, a), true);
  var payload = Backup.snapshot(a, '2026-01-01T00:00:00.000Z');
  assert.ok(JSON.stringify(payload).indexOf('music.practice.v1') > 0, 'the practice key is in the backup');
  var b = fakeStore();
  var res = Backup.restore(b, payload);
  assert.ok(res && res.ok !== false, 'restore accepted the payload');
  assert.deepStrictEqual(E.load(b), E.load(a));
  assert.deepStrictEqual(E.topMix(E.load(b).drills.find), { n: 1, asked: 'F', given: 'F#' });
});

run();
