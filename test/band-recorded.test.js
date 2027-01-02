/* The recorded band: what the players play, how the clock waits for their audio,
   and the speaker. No sound files are needed here: band-pack.test.js has those. */
'use strict';
var assert = require('assert'), fs = require('fs'), path = require('path'), crypto = require('crypto');
var P = require('../music/shared/band-presets.js');
var L = require('../music/shared/band-players.js');
var S = require('../music/shared/band-score.js');
var E = require('../music/shared/band-engine.js');
var R = require('../music/shared/band-recorder.js');
var U = require('../music/shared/band-ui.js');
var n = 0;
function ok(c, m) { assert.ok(c, m); n++; }
function eq(a, b, m) { assert.deepStrictEqual(a, b, m); n++; }
var flush = function () { return new Promise(function (r) { setImmediate(r); }); };

/* ---- the notes of all 50 songs, as the Band Library v4 engine plays them ----
   These hashes were written once, from notes checked one by one against the original
   engine. A mismatch means the songs changed. Do not rewrite the file to get green. */
var notes = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'band-notes.json'), 'utf8')), sections = 0;
function songHash(p) {
  var s = S.resolve(p), pl = S.plan(s, 'song'), h = crypto.createHash('sha256');
  pl.forEach(function (inst, i) {
    var b = S.blocks(s, inst, pl[i + 1] && pl[i + 1].chords[0].chord, {}, p.bpm);
    assert.strictEqual(b.length, 1, p.id + ': a preset section is one block');
    h.update(JSON.stringify(L.arrange(b[0].spec).E)); sections++;
  });
  return h.digest('hex').slice(0, 16);
}
if (process.argv[2] === '--print') { var o = {}; P.PRESETS.forEach(function (p) { o[p.id] = songHash(p); }); console.log(JSON.stringify(o, null, 1)); process.exit(0); }
P.PRESETS.forEach(function (p) { assert.strictEqual(songHash(p), notes[p.id], p.id + ' plays different notes'); });
eq([Object.keys(notes).length, sections], [50, 732]);

/* ---- blocks ---- */
function preset(slug) { return S.resolve(P.byId('band:' + slug)); }
var alley = preset('signal-alley');
var b2 = S.blocks(alley, S.planAt(alley, 'song', 2), 'Fmaj7', { seed: 7, bass: 2, energy: 0.7 }, 92)[0].spec;
eq([b2.seed, b2.bass, b2.energy, b2.bpm, b2.feel, b2.target, b2.bars.length], [7, 2, 0.7, 92, 1, 5, 8]);
var long = S.fromSections({ tonic: 'C', bpm: 100, genre: 'Folk', written: true }, [{ id: 'V', chords: Array.from({ length: 20 }, function (_, i) { return { chord: i % 2 ? 'G7' : 'C', beats: 4 }; }) }]);
var lb = S.blocks(long, S.planAt(long, 'groove', 0), 'F');
eq(lb.map(function (b) { return [b.bar, b.bars, b.spec.target]; }), [[0, 8, 0], [8, 12, 5]], 'a long section is cut, and each piece leads into the next');
var half = S.fromSections({ tonic: 'C', bpm: 100, genre: 'Folk' }, [{ id: 'V', chords: [{ chord: 'C', beats: 2 }, { chord: 'Am7', beats: 2 }] }]);
eq(S.blocks(half, S.planAt(half, 'groove', 0), 'F')[0].spec.bars, [[{ step: 0, pc: 0, q: '' }, { step: 8, pc: 9, q: 'm7' }]], 'two chords in a bar');

/* ---- a written song goes to the same players ---- */
var mine = U.own({ id: 's1', title: 'Mine', key: 'G', mode: 'major', bpm: 104, genre: 'Folk', sections: [
  { label: 'Intro', seq: ['G', 'C', 'G', 'D'] }, { label: 'Verse', seq: ['G', 'C', 'G', 'D'] }, { label: 'Chorus', seq: ['C', 'D', 'G', 'G'] },
  { label: 'Verse', seq: ['G', 'C', 'G', 'D'] }, { label: 'Chorus', seq: ['C', 'D', 'G', 'G'] }] });
var mp = S.plan(mine.score, 'groove');
eq(mp.map(function (i) { return [i.scene.intro, i.scene.bridge, i.scene.lift, i.scene.closing].map(Number).join(''); }), ['1000', '0000', '0100', '0000', '0110', '0001'], 'it opens, its last chorus is the biggest, and it ends');
ok(L.arrange(S.blocks(mine.score, mp[4], 'G')[0].spec).E.length > 40);
eq([mine.artist, U.song('band:signal-alley').artist], ['', 'Nikolaus Hruska'], 'only the songs that ship with the app carry the band name');

/* ---- the clock waits for audio ---- */
function rig(o) {
  var r = { now: 10, have: {}, asks: [], bars: [], log: [], auto: true, fn: null, gains: {} };
  var sink = {
    recorded: true, time: function () { return r.now; }, latency: function () { return 0; },
    ready: function (list) { r.first = list; if (r.fail) return Promise.reject(Object.assign(new Error('no pack'), r.fail)); r.give(list); return Promise.resolve(); },
    want: function (list) { r.asks.push(list); if (r.auto) r.give(list); }, has: function (k) { return !!r.have[k]; }, broken: function () { return !!r.dead; },
    play: function (ev, when) { assert.ok(r.have[ev.key], 'a bar went out with no audio'); r.bars.push({ key: ev.key, spec: ev.spec, at: ev.at, tick: ev.tick, when: when }); },
    laneGain: function (l, g) { r.gains[l] = g; }, flush: function () {}, close: function () {}
  };
  r.give = function (list) { list.forEach(function (x) { r.have[x.key] = 1; }); };
  r.t = E.transport(Object.assign({ score: alley, sink: sink, setInterval: function (f) { r.fn = f; return 1; }, clearInterval: function () { r.fn = null; },
    onEvent: function (t, d) { r.log.push([t, d]); } }, o || {}));
  r.run = function (s) { var end = r.now + s; while (r.now < end - 1e-9 && r.fn) { r.now += 0.05; r.fn(); } };
  r.start = async function () { r.t.play(); await flush(); assert.strictEqual(r.t.status(), 'playing'); };
  return r;
}
function steady(bars, secs) { return bars.every(function (b, i) { return !i || Math.abs(b.when - bars[i - 1].when - secs) < 1e-6; }); }

// Node ends quietly, with 0, when nothing is left to wait for.
var finished = false;
process.on('exit', function (code) { if (!finished && !code) { console.error('band-recorded.test.js stopped before its end'); process.exitCode = 1; } });

(async function () {
  // A whole song: every bar once, on the beat, from the sections in order.
  var r = rig(); await r.start(); r.run(330);
  eq([r.bars.length, r.t.status(), steady(r.bars, 3)], [108, 'ended', true]);
  ok(r.asks.every(function (l) { return l.length <= 3; }), 'never more than three blocks on order');

  // A cue: the bass is rewritten to lead into it, then it plays.
  r = rig({ mode: 'jam' }); await r.start(); r.run(1); r.t.cue('B'); r.run(8);
  eq(r.bars[3].spec.target, 5, 'the last bar of the intro walks to F');
  eq(r.bars[0].spec.target, 2, 'the bar already out is not taken back');
  r.run(4.5); eq([r.t.position().inst.chart, r.t.position().chord.chord, steady(r.bars, 3)], ['B', 'Fmaj7', true]);

  // A cue nobody had time to render: the planned section plays, the cue stands.
  r = rig({ mode: 'jam' }); await r.start(); r.run(8); r.auto = false; r.t.cue('B'); r.run(5);
  eq([r.t.position().inst.chart, r.t.position().cued, steady(r.bars, 3)], ['A', 'B', true]);
  r.auto = true; r.run(24); eq([r.t.position().inst.chart, r.t.position().cued], ['B', null]);

  // Nothing ready at all: the clock stops with the sound and both go on together.
  r = rig({ mode: 'song' }); r.auto = false; r.t.play(); r.have = {}; await flush();
  r.have = {}; r.give(r.first.slice(0, 1)); r.run(20);
  eq([r.bars.length, r.t.position().inst.index, r.t.position().bar], [4, 0, 3], 'held at the end of the intro');
  var held = r.t.position().elapsed; r.run(10); ok(Math.abs(r.t.position().elapsed - held) < 0.06, 'the chart holds still');
  r.auto = true; r.give(r.first); r.run(4); eq([r.t.position().inst.index, r.bars[4].when >= 40], [1, true]);

  // A new tempo starts on the first bar whose audio exists, never before.
  r = rig(); await r.start(); r.auto = false; r.run(1); r.t.setBpm(120); r.run(5);
  eq([r.t.bpm(), steady(r.bars, 3)], [120, true], 'still the old tempo');
  r.auto = true; r.t.setBpm(160); r.run(6);
  var out = r.bars.slice(-3); ok(steady(out, 1.5) && out[2].spec.bpm === 160, 'then the new one, at a bar line');
  ok(r.bars.every(function (b, i) { return !i || b.when > r.bars[i - 1].when + 1.4; }), 'no bar doubles');

  // Another bass, another take: from the next bar, same clock.
  r = rig(); await r.start(); r.run(4); r.t.setSound({ bass: 2 }); r.t.setSound({ seed: 99 }); r.run(6);
  eq([r.bars[1].spec.bass, r.bars[3].spec.bass, r.bars[3].spec.seed, steady(r.bars, 3)], [undefined, 2, 99, true]);

  // Build and Break shape the next section only.
  r = rig(); await r.start(); r.run(1); r.t.direct('Break'); eq(r.t.position().direction, 'Break'); r.run(38);
  eq([r.bars[4].spec.direction, r.bars[4].spec.drop, r.bars[12].spec.direction, r.t.position().direction], ['Break', true, '', '']);

  // Loop: same place, a fresh performance each time round.
  r = rig({ mode: 'song' }); r.t.goTo('A', 0); await r.start(); r.t.loop(true); r.run(50);
  eq([r.t.position().inst.index, new Set(r.bars.map(function (b) { return b.key; })).size >= 2], [1, true]);

  // Pause and play again resumes from the top of the bar.
  r = rig(); await r.start(); r.run(17); var bar = r.t.position().bar; r.t.pause(); r.bars = []; await r.start(); r.run(0.2);
  eq([bar, r.bars[0].tick, r.bars[0].at], [1, S.BAR, 3]);

  // Levels and mutes are gains, and a muted player stays muted.
  r.t.setLevel('bass', 0.5); r.t.setMute('bass', true); r.t.setLevel('bass', 0.7); eq(r.gains.bass, 0); r.t.setMute('bass', false); eq(r.gains.bass, 0.7);

  var simple = { played: 0, time: function () { return r.now; }, ready: function () { return Promise.resolve(); }, play: function () { simple.played++; }, laneGain: function () {}, flush: function () {} };
  // No recordings: it says so. Nothing else is ever played in their place, and Play tries again.
  r = rig(); r.fail = {}; r.t.play(); await flush(); await flush();
  eq([r.t.status(), r.t.recorded(), r.bars.length, r.log[r.log.length - 1][1].message], ['error', true, 0, 'no pack']);
  r.fail = null; await r.start(); r.run(10); eq([r.t.status(), r.bars.length > 2], ['playing', true]);
  // The renderer dies mid-song: the clock waits, then it stops and says so, and Play goes on from that bar.
  r = rig(); await r.start(); r.auto = false; r.run(40);
  var held = r.t.position(); eq(r.t.status(), 'playing'); r.run(5); eq(r.t.position().bar, held.bar, 'waiting, not running on');
  r.dead = true; r.run(1); eq([r.t.status(), r.log.filter(function (e) { return e[0] === 'state' && e[1].status === 'error'; }).length], ['error', 1]);
  var got = r.bars.length; r.dead = false; r.auto = true; await r.start(); r.run(40);
  var whole = rig(); await whole.start(); whole.run(90);
  eq(r.bars.slice(0, got + 8).map(function (b) { return b.key + b.at; }), whole.bars.slice(0, got + 8).map(function (b) { return b.key + b.at; }), 'no bar lost, none twice');
  // Changing the sound by hand keeps the place.
  r = rig(); await r.start(); r.run(20); var was = r.t.position(); r.t.useSink(simple); await flush(); await flush();
  eq([r.t.status(), r.t.recorded(), r.t.position().inst.index, r.t.position().bar], ['playing', false, was.inst.index, was.bar]);

  /* ---- the speaker ---- */
  var starts = [], ctx = { currentTime: 0, state: 'running', destination: {}, resume: function () { return Promise.resolve(); }, suspend: function () {}, close: function () {} };
  function param() { return { value: 1, setValueAtTime: function () {}, setTargetAtTime: function () {}, cancelScheduledValues: function () {} }; }
  ctx.createGain = function () { return { gain: param(), connect: function () {}, disconnect: function () {} }; };
  ctx.createWaveShaper = function () { return { connect: function () {} }; };
  ctx.createBuffer = function (c, len) { return { length: len, getChannelData: function () { return new Float32Array(len); } }; };
  ctx.createBufferSource = function () { var s = { connect: function () {}, start: function (t, at) { starts.push([t, at]); }, stop: function (t) { s.stopped = t; } }; return s; };
  var asked = [], sink = R.sink({ ctxFactory: function () { return ctx; }, ask: function (m) {
    asked.push(m.spec); return Promise.resolve({ lanes: { drums: [new Float32Array(9), new Float32Array(9)], bass: [new Float32Array(9)], keys: [new Float32Array(9), new Float32Array(9)], guitar: [new Float32Array(9), new Float32Array(9)] } });
  } });
  await sink.ready([{ key: 'a', spec: 'A' }, { key: 'b', spec: 'B' }]); await flush(); await flush();
  eq([asked, sink.has('a'), sink.has('b')], [['A', 'B'], true, true]);
  sink.play({ key: 'a', at: 0 }, 1); sink.play({ key: 'a', at: 3 }, 4); eq(starts.length, 4, 'four players start once, the next bar just runs on');
  sink.play({ key: 'b', at: 3 }, 7); eq([starts.length, starts[7]], [8, [7, 3]], 'another take enters mid-block');
  ctx.currentTime = 10.5; sink.play({ key: 'a', at: 0 }, 10); eq(starts[11], [10.5, 0.5], 'late is still in time');
  sink.want([]); await flush(); eq(sink.stats().buffers <= 3, true, 'old blocks are let go');
  var bad = R.sink({ ctxFactory: function () { return ctx; }, ask: function () { return Promise.reject(new Error('offline')); } });
  await assert.rejects(bad.ready([{ key: 'x', spec: 'X' }]), /offline/); n++;

  // Mid-song a render is tried again by itself, and three misses in a row say it is broken.
  var tries = 0, dies = R.sink({ ctxFactory: function () { return ctx; }, ask: function () { tries++; return Promise.reject(new Error('gone')); } });
  await dies.ready([]); dies.want([{ key: 'x', spec: 'X' }]); await flush(); eq([tries, dies.broken()], [1, false]);
  await new Promise(function (yes) { setTimeout(yes, 1500); }); eq([tries, dies.broken()], [3, true]);
  await dies.ready([]); eq(dies.broken(), false, 'Play starts the count again');
  // One audio clock for both sounds: the one that stops must not put the other to sleep.
  var slept = 0; ctx.suspend = function () { slept++; };
  sink.flush(); await bad.ready([]); await new Promise(function (yes) { setTimeout(yes, 500); }); eq(slept, 0);
  sink.flush(); await new Promise(function (yes) { setTimeout(yes, 500); }); eq(slept, 1, 'left alone, it does sleep');
  sink.rest(); eq(sink.stats().buffers, 0, 'a closed player holds no audio');
  // Closed while a section is still being made: it is not kept, unless the next song wants that very one.
  var answer, late = R.sink({ ctxFactory: function () { return ctx; }, ask: function () { return new Promise(function (yes) { answer = yes; }); } });
  var done4 = { lanes: { drums: [new Float32Array(9)], bass: [new Float32Array(9)], keys: [new Float32Array(9)], guitar: [new Float32Array(9)] } };
  late.ready([]); late.want([{ key: 'x', spec: 'X' }]); late.rest(); answer(done4); await flush(); eq(late.stats().buffers, 0, 'nothing comes back after it is closed');
  late.want([{ key: 'y', spec: 'Y' }]); late.rest(); late.want([{ key: 'y', spec: 'Y' }]); answer(done4); await flush(); eq(late.has('y'), true);

  // Build and Break are for one time through, also when the section loops.
  r = rig({ mode: 'jam' }); await r.start(); r.t.loop(true); r.t.direct('Break'); r.run(70);
  var drops = r.bars.filter(function (b) { return b.tick === 0; }).map(function (b) { return JSON.parse(JSON.stringify(b.spec)).direction || ''; });
  eq(drops.filter(function (d) { return d === 'Break'; }).length, 1, 'one stripped-back pass, not every one: ' + drops);

  // The picture is drawn from the very notes the recorded bar was made of.
  r = rig(); r.t.play(); await flush(); await flush(); r.run(4.3);
  var pos = r.t.position(), pic = r.t.notes(), bar = r.bars.filter(function (b) { return b.when <= r.now; }).pop();
  var spb = S.BAR * S.secondsPerTick(r.t.bpm()), want = L.arrange(bar.spec).E.filter(function (e) { return e[1] < bar.at + spb && e[1] + e[4] > bar.at; });
  eq(pic.notes.length, want.length); ok(want.length > 5 && pos.barTicks === S.BAR);
  eq(pic.notes.map(function (x) { return [x.lane, x.midi, +(x.at * spb + bar.at).toFixed(6)]; }), want.map(function (e) { return [L.LANES ? L.LANES[e[5]] : ['drums', 'bass', 'keys', 'guitar'][e[5]], e[2], +e[1].toFixed(6)]; }));
  ok(r.t.notes() === pic, 'drawn once a bar');

  // A download that goes quiet is given up on.
  var PK = require('../music/shared/band-pack.js'), realFetch = global.fetch;
  global.fetch = function (u) { return /index/.test(u) ? Promise.resolve({ ok: true, json: function () { return Promise.resolve({ bytes: 9, keys: [] }); } }) : Promise.resolve({ ok: true, body: { getReader: function () { return { read: function () { return new Promise(function () {}); }, cancel: function () { return Promise.resolve(); } }; } } }); };
  await assert.rejects(PK.open({ base: 'http://x/', patience: 50 }), /stalled/); n++;
  // Damage in the kept copy is noticed, and the good copy is fetched and kept in its place.
  var V1 = require('path').join(__dirname, '..', 'music', 'shared', 'band-pack', 'v1') + '/', FS = require('fs'), bin = FS.readFileSync(V1 + 'samples.bin'), list = FS.readFileSync(V1 + 'index.json', 'utf8');
  var hurt = Buffer.from(bin), shelf = {}, fetched = 0, full = false; hurt[5000] ^= 255;
  var body = function (x) { return { ok: true, json: function () { return Promise.resolve(JSON.parse(x)); }, arrayBuffer: function () { return Promise.resolve(new Uint8Array(x).buffer); } }; };
  global.caches = { keys: function () { return Promise.resolve([]); }, open: function () { return Promise.resolve({
    match: function (u) { return Promise.resolve(shelf[u.split('/').pop()]); },
    put: function (u, r) { if (full) return Promise.reject(new Error('QuotaExceededError')); shelf[u.split('/').pop()] = r; return Promise.resolve(); } }); } };
  global.fetch = function (u) { fetched++; return Promise.resolve(body(/index/.test(u) ? list : bin)); };
  shelf = { 'index.json': body(list), 'samples.bin': body(bin) };
  eq([(await PK.open({ base: 'http://x/' })).saved, fetched], [true, 0], 'a good copy needs no network');
  shelf['samples.bin'] = body(hurt); await PK.open({ base: 'http://x/' });
  eq([fetched, Buffer.from(await shelf['samples.bin'].arrayBuffer()).equals(bin)], [2, true]);
  shelf = {}; full = true; eq((await PK.open({ base: 'http://x/' })).saved, false, 'a full phone plays, and says it could not keep them');
  delete global.caches;
  global.fetch = realFetch;

  finished = true;
  console.log('band-recorded.test.js: ' + n + ' checks passed');
  process.exit(0); // the speakers' idle timers
})().catch(function (e) { console.error(e); process.exit(1); });
