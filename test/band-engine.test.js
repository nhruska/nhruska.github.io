/* The built-in band: recipes, arranger, scale guide, instruments and clock.
   Runs the shipped modules; the clock gets a fake speaker and a fake timer. */
'use strict';
var assert = require('assert');
var P = require('../music/shared/band-presets.js');
var S = require('../music/shared/band-score.js');
var G = require('../music/shared/band-guide.js');
var V = require('../music/shared/band-voices.js');
var E = require('../music/shared/band-engine.js');
var n = 0;
function ok(c, m) { assert.ok(c, m); n++; }
function eq(a, b, m) { assert.deepStrictEqual(a, b, m); n++; }
function preset(slug) { return P.byId('band:' + slug); }
var flat = function (s) { return JSON.stringify(s); };

/* ---- recipes ---- */
eq(P.PRESETS.length, 50);
eq(new Set(P.PRESETS.map(function (p) { return p.id; })).size, 50, 'ids are unique');
eq(new Set(P.PRESETS.map(function (p) { return p.genre; })).size, 11);
P.PRESETS.forEach(function (p) {
  assert.ok(P.isBandId(p.id) && P.PROGRESSIONS.indexOf(p.progression) >= 0 && P.SHAPES.indexOf(p.shape) >= 0 && P.TAKES.indexOf(p.take) >= 0, p.id);
  assert.ok(S.GENRES.indexOf(p.genre) >= 0 && S.notePc(p.tonic) >= 0 && p.bpm >= 40 && p.bpm <= 220 && Number.isInteger(p.seed), p.id);
  assert.strictEqual(p.progression === '12-bar blues', p.shape === 'Blues', p.id);
});
eq(P.STATIONS.map(function (s) { return P.stationPresets(s.slug).length; }), [12, 9, 17, 8, 9], 'station sizes');
ok(P.byId('band:nope') === null && P.byId('constructor') === null && P.byId('band:__proto__') === null && P.byId(null) === null, 'unknown ids are null');
ok(P.station('late-night').bpm[0] === 65 && P.stationPresets('nope').length === 0);

/* ---- fixture A: Dm9 two bars, G13 two bars, twice, at 80 ---- */
var vamp = [{ chord: 'Dm9', beats: 8 }, { chord: 'G13', beats: 8 }];
var fx = S.fromSections({ tonic: 'D', mode: 'dorian', bpm: 80, genre: 'Jazz funk' },
  [{ id: 'A', chords: vamp.concat(vamp) }, { id: 'B', chords: [{ chord: 'Fmaj7', beats: 16 }] }]);
eq([fx.charts.A.bars, fx.charts.A.ticks], [8, 15360]);
eq(fx.charts.A.ticks * S.secondsPerTick(80), 24, '24 seconds at 80');
eq(fx.charts.A.chords.map(function (c) { return c.startTick; }), [0, 3840, 7680, 11520], 'repeated chords keep their own bars');
eq(S.seq(fx), ['Dm7', 'G7', 'Fmaj7'], 'the summary is deduplicated, the chart is not');
// Two identical bars in a row stay two events, a split bar and a pickup hold their beats.
var split = S.fromSections({ tonic: 'C', bpm: 100 }, [{ id: 'A', chords: [{ chord: 'C', beats: 4 }, { chord: 'C', beats: 4 }, { chord: 'F', beats: 2 }, { chord: 'G7', beats: 2 }, { chord: 'C', beats: 3 }, { chord: 'G7', beats: 1 }] }]);
eq(split.charts.A.chords.map(function (c) { return [c.chord, c.startTick, c.durationTicks]; }),
  [['C', 0, 1920], ['C', 1920, 1920], ['F', 3840, 960], ['G7', 4800, 960], ['C', 5760, 1440], ['G7', 7200, 480]]);
eq(S.sheet(split)[0][1], '[C] [C] [F] [G7] [C] [G7]');
assert.throws(function () { S.fromSections({ tonic: 'C' }, [{ id: 'A', chords: [{ chord: 'C', beats: 3 }] }]); }, /whole bars/);
assert.throws(function () { S.fromSections({ tonic: 'C' }, [{ id: 'A', chords: [{ chord: 'C', beats: 0 }] }]); }, /positive/);
assert.throws(function () { S.fromSections({ tonic: 'C' }, [{ id: 'A', chords: [{ chord: 'Hm', beats: 4 }] }]); }, /unknown chord/);
assert.throws(function () { S.fromSections({ tonic: 'C' }, [{ id: 'A', chords: [{ chord: 'C', beats: 4 * 65 }] }]); }, /too long/);
n += 4;

/* ---- forms ---- */
var alley = S.resolve(preset('signal-alley'));
var song = S.plan(alley, 'song');
eq(song.reduce(function (a, i) { return a + i.bars; }, 0), 108, 'AABA song = 108 bars');
eq(S.totalTicks(alley, 'song') * S.secondsPerTick(alley.bpm), 324, '5:24 at 80');
eq(song.map(function (i) { return i.role === 'form' ? i.chart : i.role; }).join(' '), 'intro A A B A A A B A break A A B A ending');
eq(song.filter(function (i) { return i.chart === 'A' && i.role === 'form'; }).map(function (i) { return i.occurrence; }), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
eq(song[song.length - 1].chords.slice(-1)[0].chord, 'Dm9', 'the ending lands home');
ok(S.planAt(alley, 'song', song.length) === null && S.plan(alley, 'jam') === null && S.planAt(alley, 'jam', 5000), 'only a jam is endless');
ok(Object.isFrozen(alley) && Object.isFrozen(alley.charts.A.chords[0]), 'a score cannot be edited');
var total = 0;
P.PRESETS.forEach(function (p) {
  var s = S.resolve(p), pl = S.plan(s, 'song');
  pl.forEach(function (inst, i) {
    total++;
    var next = pl[i + 1] ? pl[i + 1].chords[0].chord : null, ev = S.compile(s, inst, next);
    assert.ok(ev.length, p.id);
    ev.forEach(function (e) {
      assert.ok(Number.isInteger(e.tick) && e.tick >= 0 && e.dur > 0 && e.tick + e.dur <= inst.ticks && e.vel > 0 && e.vel <= 1, p.id + ' ' + flat(e));
      assert.ok(V.PATCHES[e.patch] && S.LANES.indexOf(e.lane) >= 0 && (e.lane === 'drums' || (e.midi >= 26 && e.midi <= 90)), p.id + ' ' + flat(e));
    });
    assert.ok(inst.role !== 'form' || ['drums', 'bass'].every(function (l) { return ev.some(function (e) { return e.lane === l; }); }), p.id);
  });
});
eq(total, 732, 'every section of every preset compiles in range');

/* ---- determinism, and what a seed covers ---- */
var i2 = S.planAt(alley, 'song', 2);
eq(flat(S.compile(alley, i2, 'Fmaj7')), flat(S.compile(S.resolve(preset('signal-alley')), S.planAt(alley, 'song', 2), 'Fmaj7')), 'same recipe, same notes');
ok(flat(S.compile(alley, i2, 'Fmaj7')) !== flat(S.compile(S.resolve(preset('signal-alley'), { seed: 5 }), i2, 'Fmaj7')), 'another seed is another take');
ok(flat(S.compile(alley, S.planAt(alley, 'song', 1), 'Dm9')) !== flat(S.compile(alley, i2, 'Dm9')), 'a repeat is not a photocopy');
function walk(next) { return S.compile(alley, i2, next); }
var toF = walk('Fmaj7'), toD = walk('Dm9'), lastBeat = i2.ticks - 480;
eq(flat(toF.filter(function (e) { return e.lane !== 'bass' || e.tick < lastBeat; })), flat(toD.filter(function (e) { return e.lane !== 'bass' || e.tick < lastBeat; })), 'a cue changes only the walk-up');
ok(flat(toF) !== flat(toD), 'and it does change the walk-up');
function lead(ev) { return ev.filter(function (e) { return e.lane === 'bass'; }).pop().midi % 12; }
ok([4, 6].indexOf(lead(toF)) >= 0, 'a half step from F');
ok([1, 3].indexOf(lead(toD)) >= 0, 'a half step from D');

/* ---- spelling and transposition ---- */
var mid = S.resolve(preset('midnight-exchange'));
eq([mid.tonic, mid.tonicName, mid.bpm, mid.mode], ['A#', 'Bb', 86, 'dorian']);
eq(mid.charts.A.chords.map(function (c) { return c.name; }), ['Bbm9', 'Eb13', 'Bbm9', 'Eb13', 'Bbm9', 'Eb13', 'Bbm9', 'Eb13'], 'a bar each, as the library wrote it');
eq(mid.charts.A.chords[0].chord, 'A#m9', 'tokens stay canonical-sharp');
eq(S.resolve(preset('signal-alley'), { tonic: 'Bb' }).charts.A.chords.map(function (c) { return c.chord; }), mid.charts.A.chords.map(function (c) { return c.chord; }), 'a transposed vamp is the same vamp');
eq(S.sheet(alley)[0], ['A', '[Dm7] [G7] [Dm7] [G7]']);
eq(S.sheet(S.resolve(preset('third-cup')))[0][0], 'Chorus 1');

/* ---- takes give something up ---- */
function hits(take, lane, from, to) {
  var s = S.resolve(Object.assign({}, preset('signal-alley'), { take: take }));
  return S.compile(s, S.planAt(s, 'song', 3), 'Dm9').filter(function (e) { return e.lane === lane && e.tick >= from && e.tick < to; }).length;
}
var B2 = 6 * S.BAR;
eq([hits('drop', 'keys', B2 + 20, B2 + S.BAR - 20), hits('drop', 'guitar', B2 + 20, B2 + S.BAR - 20)], [0, 0], 'drop: nothing on top in the next-to-last bar');
ok(hits('drive', 'keys', B2, B2 + S.BAR) > 0);
eq(hits('reply', 'guitar', S.BAR + 20, 2 * S.BAR - 20), 0, 'reply: guitar leaves alternate bars');
ok(hits('drive', 'drums', 0, 8 * S.BAR) >= hits('space', 'drums', 0, 8 * S.BAR));

/* ---- scale and landing advice ---- */
function sec(list) { return list.map(function (c) { return { chord: c[0], durationTicks: c[1] * S.BAR }; }); }
eq(G.sectionMode(alley.charts.A.chords, 'D', 'dorian'), 'dorian', 'Signal Alley stays D Dorian');
eq(G.sectionMode(alley.charts.B.chords, 'D', 'dorian'), 'dorian');
eq(G.scalePcs('D', 'dorian'), [2, 4, 5, 7, 9, 11, 0], 'D E F G A B C');
var go = G.landing('Dm9', 'G13', 'D', 'dorian'), back = G.landing('G13', 'Dm9', 'D', 'dorian');
eq([go.fromName, go.toName, go.degree, go.keepName], ['C', 'B', '3rd', 'F']);
eq([back.fromName, back.toName, back.degree, back.keepName], ['B', 'C', '7th', 'F']);
// Every landing in all 50 songs is spelled by its place in the chord it belongs to.
var STEP = { root: 0, '2nd': 1, '9th': 1, '3rd': 2, '4th': 3, '5th': 4, '6th': 5, '7th': 6 }, LET = 'CDEFGAB', spelled = 0, plain = [];
P.PRESETS.forEach(function (p) {
  var s = S.resolve(p);
  s.chartIds.forEach(function (id) { var c = s.charts[id].chords; c.forEach(function (x, i) {
    var y = c[(i + 1) % c.length], g = G.landing(x.chord, y.chord, s.tonic, s.mode);
    if (!g || g.to == null) return;
    spelled++;
    if ((LET.indexOf(g.toName.charAt(0)) - LET.indexOf(y.name.charAt(0)) + 7) % 7 !== STEP[g.degree]) plain.push(g.toName + ' ' + g.degree + ' of ' + y.name);
  }); });
});
ok(spelled > 700 && plain.every(function (x) { return x === 'D 3rd of A#7'; }), 'misspelled: ' + plain); // C## would help nobody
ok(G.landing('Dm9', 'Dm9', 'D', 'dorian') === null && G.landing('Dm9', null, 'D', 'dorian') === null, 'nothing to say');
eq(G.sectionMode(sec([['Am9', 2], ['E7', 2]]), 'A', 'aeolian'), 'aeolian', 'one borrowed chord does not move the scale');
eq(G.missing('E7', G.scalePcs('A', 'aeolian')), [8], 'its G sharp is shown on its own');
var dorC = alley, c3 = S.resolve(Object.assign({}, preset('signal-alley'), { shape: 'ABAC' }));
eq(G.sectionMode(c3.charts.C.chords, 'D', 'dorian'), 'aeolian', 'two borrowed chords do');
eq(G.sectionMode(sec([['Bbmaj7', 1], ['C', 1]]), 'D', 'dorian'), 'dorian', 'one conflicting chord is not enough');
eq(G.landing('Bbm9', 'Eb13', 'A#', 'dorian').toName, 'G', 'names follow the key');
eq(G.landing('A#m7', 'Cm7', 'A#', 'dorian').toName.replace('#', ''), G.landing('A#m7', 'Cm7', 'A#', 'dorian').toName, 'no sharps in Bb');

/* ---- instruments ---- */
Object.keys(V.PATCHES).forEach(function (p) {
  var rate = V.rateFor(p), b = V.render(p, 46, rate), peak = 0;
  for (var i = 0; i < b.length; i++) { assert.ok(isFinite(b[i]), p); peak = Math.max(peak, Math.abs(b[i])); }
  assert.ok(peak > 0.1 && peak <= 1 && Math.abs(b[0]) < 0.01 && Math.abs(b[b.length - 1]) < 0.01, p + ' ' + peak);
  n++;
});
eq(flat(Array.from(V.render('steel', 52, 8000)).slice(0, 50)), flat(Array.from(V.render('steel', 52, 8000)).slice(0, 50)), 'a note renders the same twice');
function cents(patch, midi) { // autocorrelation around the expected period
  var r = V.rateFor(patch), b = V.render(patch, midi, r), p = r / V.freq(midi), o = Math.round(r * 0.08), best = [0, 0, 0], c = {};
  for (var l = Math.floor(p * 0.95) - 1; l <= Math.ceil(p * 1.05) + 1; l++) { var s = 0; for (var i = 0; i < 3000; i++) s += b[o + i] * b[o + i + l]; c[l] = s; if (s > best[0]) best = [s, l]; }
  var a = c[best[1] - 1], m = c[best[1]], z = c[best[1] + 1], off = a == null || z == null ? 0 : (a - z) / (2 * (a - 2 * m + z));
  return 1200 * Math.log2(p / (best[1] + off));
}
['bassFinger', 'bassMute', 'bassPick', 'upright'].forEach(function (p) { [28, 35, 42].forEach(function (m) { assert.ok(Math.abs(cents(p, m)) < 8, p + m + ' ' + cents(p, m)); n++; }); });
['ep', 'piano', 'clean', 'steel', 'nylon'].forEach(function (p) { [48, 60, 70].forEach(function (m) { assert.ok(Math.abs(cents(p, m)) < 12, p + m + ' ' + cents(p, m)); n++; }); });

/* ---- the clock ---- */
function rig(recipe, o) {
  var r = { now: 10, played: [], flushes: 0, log: [], gains: {}, fn: null, hold: null };
  var sink = {
    time: function () { return r.now; }, latency: function () { return 0; },
    ready: function () { return r.hold || { then: function (f) { f(); return { then: function () {} }; } }; },
    play: function (ev, when, sec) { r.played.push({ ev: ev, when: when, sec: sec }); },
    laneGain: function (l, g) { r.gains[l] = g; }, flush: function () { r.flushes++; }, close: function () { r.closed = true; }
  };
  r.t = E.transport(Object.assign({
    score: S.resolve(recipe, o && o.over), sink: sink, setInterval: function (f) { r.fn = f; return 1; }, clearInterval: function () { r.fn = null; },
    onEvent: function (type, d) { r.log.push([type, d]); }
  }, o || {}));
  r.run = function (sec) { var end = r.now + sec; while (r.now < end - 1e-9 && r.fn) { r.now += 0.05; r.fn(); } };
  r.count = function (type, st) { return r.log.filter(function (e) { return e[0] === type && (!st || e[1].status === st); }).length; };
  return r;
}
// Promise.resolve(thenable) settles on a microtask, so the clock tests are async.
var flush = function () { return new Promise(function (r) { setImmediate(r); }); };
async function start(r) { r.t.play(); await flush(); assert.strictEqual(r.t.status(), 'playing'); }

(async function () {
  // A whole song: every section in order, no gap, no repeat, one end.
  var r = rig(preset('signal-alley'), { mode: 'song' });
  await start(r);
  var t0 = r.now + 0.08; // lead-in
  r.run(330);
  eq(r.log.filter(function (e) { return e[0] === 'section'; }).map(function (e) { return e[1].inst.index; }), song.map(function (i) { return i.index; }));
  eq([r.count('end'), r.t.status()], [1, 'ended'], 'end fires once, at the end');
  var want = 0;
  song.forEach(function (inst, i) { want += S.compile(alley, inst, song[i + 1] ? song[i + 1].chords[0].chord : null).length; });
  eq(r.played.length, want, 'every note once');
  ok(r.played.every(function (p, i) { return i === 0 || p.when >= r.played[i - 1].when - 0.03; }), 'in order');
  var b = r.played.filter(function (p) { return p.ev.phraseId.split('.')[0] === '3' && p.ev.lane === 'drums'; })[0];
  ok(Math.abs(b.when - (t0 + 4 * 3 + 24 * 2)) < 0.02, 'B starts exactly 4 + 16 bars in: ' + (b.when - t0));

  // Fixture timing on the clock: A is 24 seconds.
  eq(r.log.filter(function (e) { return e[0] === 'chord'; }).length > 40, true);

  // Pause resumes from the top of the bar; nothing plays while paused.
  r = rig(preset('signal-alley'), { mode: 'song' }); await start(r);
  r.run(13.3); // 1.2 s into bar 5: the first bar of A
  var before = r.t.position(); r.t.pause();
  eq([r.t.status(), r.fn, before.inst.index, before.bar], ['paused', null, 1, 0]);
  var cnt = r.played.length; r.now += 60; eq(r.played.length, cnt);
  eq([r.t.position().inst.index, r.t.position().tick], [1, 0]);
  await start(r);
  ok(r.played[cnt].when >= r.now, 'nothing late after a long pause');
  eq(r.played[cnt].ev.tick < 480, true, 'from the top of the bar');

  // Cue: B while a return to A was planned. The walk-up, the hint and the section agree.
  r = rig(preset('signal-alley'), { mode: 'jam' }); await start(r);
  r.run(3); r.t.cue('B');
  eq(r.t.position().next.chord, 'G13', 'mid-section the next chord is still the chart');
  r.run(7.5); // the last bar of the 12 s intro
  eq([r.t.position().chord.chord, r.t.position().next.chord, r.t.position().cued], ['G13', 'Fmaj7', 'B']);
  r.run(3.5);
  eq([r.t.position().inst.chart, r.t.position().chord.chord, r.t.position().cued], ['B', 'Fmaj7', null]);
  var bass = r.played.filter(function (p) { return p.ev.lane === 'bass' && p.when < 22; }).pop();
  ok([4, 6].indexOf(bass.ev.midi % 12) >= 0, 'the bass walked to F, not back to D: ' + bass.ev.midi);
  var keys = r.played.map(function (p) { return p.ev.phraseId + '|' + p.ev.lane + '|' + p.ev.patch + '|' + p.ev.midi + '|' + p.ev.tick; });
  eq(new Set(keys).size, keys.length, 'a cue never doubles a note');

  // Loop stays, finish ends with the ending.
  r = rig(preset('signal-alley'), { mode: 'jam' }); await start(r);
  r.t.loop(true); r.run(80);
  eq([r.t.position().inst.index, r.t.position().looping], [0, true]);
  r.t.finish(); r.run(45);
  eq([r.count('end'), r.t.status()], [1, 'ended'], 'a jam ends when asked');

  // Mute is a gain: the notes sent are the same.
  var a1 = rig(preset('midnight-exchange'), { mode: 'groove' }), a2 = rig(preset('midnight-exchange'), { mode: 'groove' });
  await start(a1); await start(a2); a2.t.setMute('keys', true);
  a1.run(20); a2.run(20);
  eq(a2.gains.keys, 0);
  eq(flat(a1.played), flat(a2.played), 'muting never rerolls the band');

  // Tempo changes from the next unplayed note, without a gap or a double.
  r = rig(preset('signal-alley'), { mode: 'groove' }); await start(r);
  r.run(5); var k = r.played.length; r.t.setBpm(160); r.t.setBpm(120); r.run(5);
  ok(r.played.slice(1).every(function (p, i) { return p.when - r.played[i].when < 0.8 && p.when >= r.played[i].when - 0.03; }) && r.played.length > k);
  keys = r.played.map(function (p) { return p.ev.phraseId + p.ev.lane + p.ev.patch + p.ev.midi + '@' + p.ev.tick; });
  eq(new Set(keys).size, keys.length);
  eq(r.t.bpm(), 120);

  // Seek and go-to land on a bar.
  r = rig(preset('signal-alley'), { mode: 'song' });
  r.t.seek(0.5); eq([r.t.position().inst.index, r.t.position().tick % S.BAR], [7, 0]);
  ok(r.t.goTo('B', 1) && r.t.position().inst.occurrence === 1 && r.t.position().inst.chart === 'B');
  ok(r.t.goTo('B', 99) && r.t.position().inst.occurrence === 0, 'an impossible repeat falls back to the first');
  ok(!r.t.goTo('Z', 0) && r.t.status() === 'idle', 'finding a place never starts the sound');

  // Paused after the cued section is lined up but before it is heard: the cue stands.
  r = rig(preset('signal-alley'), { mode: 'jam' }); await start(r);
  r.t.cue('B'); r.run(12 - 0.2); // the intro is 12 s and starts after the 0.08 s lead-in
  eq([r.t.position().inst.chart, r.t.position().cued], ['A', null], 'B is lined up, the intro is still heard');
  r.t.pause(); eq(r.t.position().cued, 'B');
  await start(r); r.run(4); eq(r.t.position().inst.chart, 'B', 'and B still comes next');

  // A section picked while paused replaces whatever was pending.
  r = rig(preset('signal-alley'), { mode: 'jam' }); await start(r);
  r.t.cue('B'); r.t.pause(); r.t.cue('A'); eq([r.t.position().inst.chart, r.t.position().cued], ['A', null]);
  await start(r); r.t.finish(); r.t.pause(); r.t.cue('B');
  eq([r.t.position().inst.chart, r.t.position().finishing, r.t.position().looping], ['B', false, false]);

  // Scrubbing back after the end leaves the end.
  r = rig(preset('signal-alley'), { mode: 'groove' }); await start(r); r.run(120);
  eq(r.t.status(), 'ended'); r.t.seek(0.2); eq([r.t.status(), r.t.position().tick > 0], ['paused', true]);

  // A place on the road, by number: the second A, not just any A.
  r = rig(preset('signal-alley'), { mode: 'song' }); r.t.cue('#4');
  eq([r.t.position().inst.index, r.t.status()], [4, 'idle'], 'stopped: it goes there and waits');
  r = rig(preset('signal-alley'), { mode: 'song' }); await start(r); r.run(3); r.t.cue('#4');
  eq([r.t.position().inst.index, r.t.position().cued], [0, '#4']); r.run(11);
  eq([r.t.position().inst.index, r.t.position().cued], [4, null], 'playing: it goes there when this section ends');
  r.t.cue('#999'); r.t.cue('#-1'); r.t.cue('#x'); eq(r.t.position().cued, null, 'no such place');

  // The bar on screen is the bar that sounds: same notes, same moments, drawn once.
  r = rig(preset('signal-alley'), { mode: 'song' }); await start(r); r.run(4.3);
  var pos = r.t.position(), pic = r.t.notes(), line = pos.bar * S.BAR;
  eq(pos.barTicks, S.BAR); ok(r.t.notes() === pic, 'the same picture until the bar changes');
  r.run(2); // the whole of that bar has been handed over now
  var heardThen = r.played.filter(function (p) { return p.ev.tick >= line && p.ev.tick < line + S.BAR; });
  eq(pic.notes.filter(function (x) { return x.at >= 0; }).map(function (x) { return x.lane + Math.round(x.at * S.BAR); }).sort(), heardThen.map(function (p) { return p.ev.lane + (p.ev.tick - line); }).sort());
  ok(pic.notes.every(function (x) { return x.at < 1 && x.at + x.len > 0 && x.midi > 0 && x.vel > 0; }));
  ok(r.t.notes() !== pic, 'the next bar is a new picture');
  eq(rig(preset('signal-alley')).t.notes().notes.length > 0, true, 'and there is one before Play');

  // A slow start that is overtaken by pause or dispose stays silent.
  r = rig(preset('signal-alley')); var open; r.hold = new Promise(function (y) { open = y; });
  r.t.play(); eq(r.t.status(), 'preparing'); r.t.pause(); open(); await flush();
  eq([r.t.status(), r.played.length, r.fn], ['paused', 0, null]);
  r = rig(preset('signal-alley')); r.hold = new Promise(function (y) { open = y; });
  r.t.play(); r.t.dispose(); open(); await flush(); await flush();
  eq([r.t.status(), r.played.length, r.closed], ['disposed', 0, true]);
  r.t.play(); await flush(); eq(r.played.length, 0, 'disposed stays disposed');
  r = rig(preset('signal-alley')); r.hold = Promise.reject(new Error('no sound'));
  r.t.play(); await flush(); await flush();
  eq([r.t.status(), r.log[r.log.length - 1][1].message], ['error', 'no sound']);
  r.hold = null; await start(r); ok(r.played.length > 0, 'and can be retried');

  // A janky page: late notes are dropped, the clock is not dragged.
  r = rig(preset('signal-alley'), { mode: 'song' }); await start(r);
  r.run(2); r.now += 3; r.fn();
  ok(r.played.every(function (p) { return p.when >= 10; }) && Math.abs(r.t.position().elapsed - 4.92) < 0.06, 'still in time: ' + r.t.position().elapsed);

  /* ---- shuffle ---- */
  var rand = S.rng(9), ids = P.stationPresets('late-night').map(function (p) { return p.id; }), bag = S.bag(rand), prev = null;
  for (var round = 0; round < 50; round++) {
    var got = ids.map(function () { var x = bag.next(ids); assert.notStrictEqual(x, prev); prev = x; return x; });
    assert.strictEqual(new Set(got).size, ids.length);
  }
  n++;
  eq([bag.next([]), S.bag(rand).next(['a'])], [null, 'a']);

  console.log('band-engine.test.js: ' + n + ' checks passed');
})().catch(function (e) { console.error(e); process.exit(1); });
