/* band-neck.test.js - the fretboard you play along on: which recording a fret
 * plays, what each dot means, how a landing is judged, and what the strings do.
 * Run: node test/band-neck.test.js */
'use strict';
const assert = require('assert');
const path = require('path');
const shared = (f) => path.join(__dirname, '..', 'music', 'shared', f);
global.Circle = require(shared('circle.js'));
const N = require(shared('band-neck.js')), S = require(shared('band-score.js')), P = require(shared('band-presets.js'));
const index = require(shared('band-pack/v1/index.json'));
const have = new Set(index.keys.map((k) => k[0]));
let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ✓ ' + name); } catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + e.message); } }
const song = (id) => S.resolve(P.byId('band:' + id));
function at(score, chart, i, tick) {
  const chords = S.planAt(score, 'song', [0, 1, 2, 3, 4, 5].find((k) => { const x = S.planAt(score, 'song', k); return x && x.role === 'form' && x.chart === chart; })).chords;
  return { inst: { chords }, chord: chords[i], next: chords[i + 1], tick: tick || 0 };
}
const view = (score, p, o) => N.view(p, score, Object.assign({ scale: 'auto', guided: true }, o));

test('every fret of every neck with every sound has its recording, near enough to sound real', () => {
  N.LAYOUTS.forEach((l) => N.SOUNDS.forEach((s) => {
    N.keysFor(l.id, s.id).forEach((k) => assert.ok(have.has(k), l.id + ' ' + s.id + ' wants ' + k));
    l.strings.forEach((open) => { for (let f = 0; f < 20; f++) assert.ok(N.source(open + f, s.id, l.id)[1] > 0); });
  }));
  assert.deepStrictEqual(N.source(69, 'nylon', 'ukulele'), ['10_68', Math.pow(2, 1 / 12)]);
  assert.deepStrictEqual(N.source(60, 'piano', 'ukulele'), ['p60', 1]);
  assert.deepStrictEqual(N.source(28, 'palm', 'bass'), ['soft_28', 1]);
  assert.strictEqual(N.source(60, 'palm', 'ukulele')[0], 'soft_36'); // two octaves down, a bass from a ukulele
});
test('Signal Alley: D Dorian stays put over Dm9 and G13, and C lands on B', () => {
  const score = song('signal-alley'), p = at(score, 'A', 0), v = view(score, p);
  assert.strictEqual(p.chord.name, 'Dm9'); assert.strictEqual(p.next.name, 'G13');
  assert.strictEqual(v.scale.name, 'D Dorian');
  assert.strictEqual(v.next, 11); assert.strictEqual(v.color, 11); // B is both the landing and Dorian's own note
  assert.strictEqual(v.cue, 'C down to B, 3rd of G13. Hold F.');
  assert.strictEqual(v.kind(2), 'root'); assert.strictEqual(v.kind(5), 'chord'); assert.strictEqual(v.kind(11), 'scale'); assert.strictEqual(v.kind(1), 'off');
  const g = view(score, Object.assign({}, p, { chord: p.next, next: p.chord }));
  assert.strictEqual(g.scale.name, 'D Dorian'); assert.strictEqual(g.kind(7), 'root'); assert.strictEqual(g.kind(11), 'chord');
  assert.strictEqual(g.kind(2), 'chord');
});
test('the other ways to follow: relative modes share the seven notes, shapes hold five', () => {
  const score = song('signal-alley'), p = at(score, 'A', 0), w = N.views(score);
  assert.deepStrictEqual(w.modes.map((m) => m.name), ['C Ionian', 'D Dorian', 'E Phrygian', 'F Lydian', 'G Mixolydian', 'A Aeolian', 'B Locrian']);
  const home = view(score, p).scale.pcs.slice().sort().join();
  w.modes.forEach((m, i) => assert.strictEqual(view(score, p, { scale: 'mode' + i }).scale.pcs.slice().sort().join(), home));
  assert.deepStrictEqual(w.shapes.map((s) => s.name), ['D minor / F major', 'E minor / G major', 'A minor / C major']);
  const five = view(score, p, { scale: 'shape0' });
  assert.deepStrictEqual(five.scale.pcs, [2, 5, 7, 9, 0]);
  assert.strictEqual(five.kind(11), 'off');
  assert.ok(five.next == null || five.scale.pcs.includes(five.next), 'a five-note shape never sends you outside itself');
  assert.strictEqual(view(score, Object.assign({}, p, { chord: p.next, next: null }), { scale: 'chord' }).scale.name, 'G Mixolydian');
  assert.strictEqual(view(score, p, { scale: 'five' }).scale.name, 'D minor pentatonic');
});
test('every chord of all 50 songs can be drawn, and the landing note is never hidden', () => {
  let n = 0;
  P.PRESETS.forEach((preset) => {
    const score = S.resolve(preset);
    for (let i = 0, x; i < 8 && (x = S.planAt(score, 'song', i)); i++) x.chords.forEach((c, k) => {
      const v = view(score, { inst: x, chord: c, next: x.chords[k + 1] });
      assert.ok(v.scale.pcs.length === 7 && v.scale.name.indexOf('undefined') < 0);
      v.tones.forEach((t) => assert.notStrictEqual(v.kind(t), 'off', preset.id + ' ' + c.name));
      for (let pc = 0; pc < 12; pc++) assert.ok(/^[A-G](#|b)?$/.test(v.name(pc)), v.name(pc));
      n++;
    });
  });
  assert.ok(n > 1000, n);
});
test('a landing counts from just before the change to one beat after it', () => {
  const goal = { pc: 11, due: 10, beat: 0.5 };
  assert.strictEqual(N.judge(goal, 11, 9.5), ''); assert.strictEqual(N.judge(goal, 11, 9.95), 'hit');
  assert.strictEqual(N.judge(goal, 0, 10.2), 'miss'); assert.strictEqual(N.judge(goal, 11, 10.6), 'late'); assert.strictEqual(N.judge(null, 11, 10), '');
});
test('a pull bends up to two frets, and a resting finger does not', () => {
  assert.strictEqual(N.bendCents(0, 40), 0); assert.strictEqual(N.bendCents(1, 40), 0);
  assert.ok(N.bendCents(-20, 40) > 100); assert.strictEqual(N.bendCents(-200, 40), 200); assert.strictEqual(N.bendCents(200, 40), -200);
});

function ctx() {
  const param = (v) => ({ value: v, log: [], setValueAtTime(x, t) { this.log.push(['set', x, t]); }, linearRampToValueAtTime(x, t) { this.log.push(['ramp', x, t]); }, setTargetAtTime(x, t) { this.log.push(['to', x, t]); }, cancelScheduledValues(t) { this.log.push(['cancel', t]); } });
  const c = { currentTime: 1, destination: {}, made: [] };
  c.createGain = () => ({ gain: param(1), connect() {}, disconnect() {} });
  c.createBufferSource = () => { const s = { playbackRate: param(1), detune: param(0), connect() {}, disconnect() {}, start(t) { s.at = t; }, stop(t) { s.end = t; } }; c.made.push(s); return s; };
  return c;
}
const note = (o) => Object.assign({ note: 69, sound: 'nylon', layout: 'ukulele', string: '0', pressure: 0.5, art: '', delay: 0 }, o);
test('a touch rings at once, and a string holds one note', () => {
  const c = ctx(), p = N.player(c, () => ({}));
  p.pluck(note()); assert.strictEqual(c.made[0].at, 1);
  p.pluck(note({ note: 71 })); assert.ok(c.made[0].end < 1.2, 'the first note stops');
  p.pluck(note({ string: '1' })); assert.ok(c.made[1].end > 4, 'another string does not stop it');
});
test('no recording, no sound: nothing is made up instead', () => {
  const c = ctx(); assert.strictEqual(N.player(c, () => null).pluck(note()), null); assert.strictEqual(c.made.length, 0);
});
test('a slide moves the note that is ringing, up to seven frets', () => {
  const c = ctx(), v = N.player(c, () => ({})).pluck(note());
  assert.strictEqual(v.glide(71), true); assert.deepStrictEqual(c.made[0].detune.log.pop().slice(0, 2), ['to', 200]);
  v.bend(50); assert.strictEqual(c.made[0].detune.log.pop()[1], 250); // a bend from where the slide ended
  assert.strictEqual(v.glide(77), false); assert.strictEqual(c.made.length, 1);
  v.damp(); assert.strictEqual(v.glide(70), false);
});
test('never more than twelve notes at once', () => {
  const c = ctx(), p = N.player(c, () => ({}));
  for (let i = 0; i < 40; i++) p.pluck(note({ string: String(i), sound: 'piano' }));
  assert.ok(p.count() <= 12, p.count());
});
test('notes struck together stay under full scale, whatever the chord', () => {
  // Each nylon string peaks near 1 before its gain of 0.37.
  for (let n = 1; n <= 6; n++) assert.ok(n * 0.37 * N.chordLevel(n) < 1, n);
  const c = ctx(); let gain = null; const make = c.createGain; c.createGain = () => (gain = make());
  N.player(c, () => ({})).pluck(note({ level: 0.5 })); assert.strictEqual(gain.gain.log[0][1], 0.185);
});
test('a tapped string keeps ringing: the free recordings are evened out, never past full scale', () => {
  global.BandPlayers = { RATE: 24000 };
  const Pack = require(shared('band-pack.js')), fs = require('fs'), file = (f) => fs.readFileSync(shared('band-pack/v1/' + f));
  const bank = Pack.read(new Uint8Array(file('samples.bin')), JSON.parse(file('index.json')));
  const db = (x, from, to) => { let e = 0; for (let i = from * 24000; i < to * 24000; i++) e += x[i | 0] * x[i | 0]; return 10 * Math.log10(e); };
  const held = (x, to) => db(x, to - 0.1, to) - db(x, 0, 0.1); // how far it has fallen by then
  const keys = new Set(); N.LAYOUTS.forEach((l) => N.SOUNDS.forEach((s) => N.keysFor(l.id, s.id).forEach((k) => keys.add(k))));
  let shaped = 0;
  keys.forEach((k) => {
    const raw = bank.sample(k), before = raw.slice(), x = N.evened(raw, k);
    assert.deepStrictEqual(raw, before, k + ' was changed in place'); // the band plays this one
    assert.strictEqual(x.length, raw.length);
    if (x === raw) { assert.ok(/^(p|soft_)/.test(k), k + ' is a plucked string with no ring of its own'); return; }
    shaped++;
    const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0); assert.ok(peak * 0.37 < 0.55, k + ' peaks at ' + peak); // 0.37: the loudest gain of these sounds
    for (let i = 1; i < x.length; i++) if (Math.abs(raw[i]) > 0.01) assert.ok(x[i] / raw[i] > 0.49 && x[i] / raw[i] < 4, k + ' at ' + i);
  });
  assert.strictEqual(shaped, 45);
  [['10_64', 1, 12], ['8_76', 1, 12], ['9_60', 0.5, 4], ['9_76', 0.5, 9]].forEach(([k, to, more]) => {
    const raw = bank.sample(k), gain = held(N.evened(raw, k), to) - held(raw, to);
    assert.ok(gain > more, k + ' rings only ' + gain.toFixed(1) + ' dB longer');
  });
  // whole chords, struck as strum() strikes them
  [[40, 47, 52, 56, 59, 64], [43, 47, 50, 55, 59, 67], [48, 52, 55, 60, 64], [45, 52, 57, 60, 64], [67, 60, 64, 72], [67, 62, 67, 71], [69, 60, 65, 69]].forEach((notes) => N.SOUNDS.slice(0, 4).forEach((s) => {
    const mix = new Float32Array(24000);
    notes.forEach((n, i) => {
      const [k, speed] = N.source(n, s.id, 'guitar'), x = N.evened(bank.sample(k), k), from = Math.round(i * 0.016 * 24000);
      for (let j = 0; from + j < mix.length && j * speed < x.length; j++) mix[from + j] += x[Math.floor(j * speed)] * s.gain * N.chordLevel(notes.length);
    });
    const top = mix.reduce((m, v) => Math.max(m, Math.abs(v)), 0); assert.ok(top > 0.05 && top < 1, s.id + ' ' + notes + ' peaks at ' + top);
  }));
});
/* strum(), with a browser's worth of stand-ins: what sounds, when, and what the page is told */
function stage(samples) {
  const made = [], told = [], loaded = [], c = ctx();
  c.state = 'running'; c.resume = c.suspend = () => Promise.resolve();
  c.createBuffer = (n, len) => ({ len, getChannelData: () => ({ set(x) { loaded.push(x); } }) });
  const src = c.createBufferSource; c.createBufferSource = () => { const s = src(); made.push(s); return s; };
  Object.assign(global, { AudioContext: function () { return c; }, BandPlayers: { RATE: 24000 }, BandRecorder: { samples },
    CustomEvent: function (t, o) { this.type = t; this.detail = o.detail; }, document: { dispatchEvent: (e) => told.push(e.detail) } });
  delete require.cache[require.resolve('../music/shared/band-neck.js')];
  return { neck: require('../music/shared/band-neck.js'), made, told, loaded };
}
const all = (keys) => Object.fromEntries(keys.map((k) => [k, new Float32Array(4)]));
const settle = () => new Promise((r) => setImmediate(r));
async function strums() {
  const go = async (name, fn) => { try { await fn(); passed++; console.log('  ✓ ' + name); } catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + e.message); } };
  await go('a tap that waits for its recordings plays when they come, and the newest tap wins', async () => {
    let yes; const s = stage((k) => new Promise((r) => { yes = yes || (() => r(all(k))); if (k) setImmediate(() => r(all(k))); }));
    s.neck.strum([60, 64, 67]); s.neck.strum([62, 65, 69, 72]); assert.strictEqual(s.made.length, 0);
    await settle(); await settle(); await settle();
    assert.strictEqual(s.made.length, 4); assert.ok(!s.told.some((t) => t.failed));
    s.neck.strum([60]); assert.strictEqual(s.made.length, 5, 'at once from now on');
  });
  await go('a chord tapped over a scale rings on, and stopping the scale leaves it', async () => {
    const s = stage((k) => Promise.resolve(all(k))); s.neck.strum([60]); await settle(); await settle();
    s.neck.strum([62], 'line'); s.neck.strum([64], 'line'); s.neck.hush('line', true);
    assert.deepStrictEqual(s.made.map((x) => x.end > 3), [true, false, false]);
  });
  await go('what a tap plays is the evened recording', async () => {
    const s = stage((k) => Promise.resolve(Object.fromEntries(k.map((x) => [x, new Float32Array(24000).fill(0.1)]))));
    s.neck.strum([64]); await settle(); await settle();
    assert.ok(s.loaded.length > 5 && s.loaded.every((x) => Math.abs(x[20000] - x[0]) > 0.005));
  });
  await go('a run waits for the recordings, so its first chord is not lost', async () => {
    const s = stage((k) => Promise.resolve(all(k))); let ran = 0;
    s.neck.whenReady(() => { ran++; s.neck.strum([60]); }); assert.strictEqual(ran, 0);
    await settle(); await settle(); assert.deepStrictEqual([ran, s.made.length], [1, 1]);
  });
  await go('no recordings, or one missing: silence, and the page is told', async () => {
    for (const samples of [() => Promise.reject(new Error('offline')), (k) => Promise.resolve(all(k.slice(1)))]) {
      const s = stage(samples); let gave = 0;
      s.neck.strum([60, 64]); s.neck.whenReady(() => assert.fail('ran'), () => gave++);
      await settle(); await settle(); await settle();
      assert.strictEqual(s.made.length, 0); assert.ok(s.told.some((t) => t.failed)); assert.strictEqual(gave, 1);
    }
  });
}
test('stored choices are checked, and a guitar player starts on a guitar', () => {
  let raw = null; global.localStorage = { getItem: () => raw, setItem() {} };
  assert.strictEqual(N.load('guitar-standard').layout, 'guitar'); assert.strictEqual(N.load('ukulele-gcea').layout, 'ukulele');
  raw = '{"layout":"harp","sound":7,"scale":"mode9","guided":"no","snap":true}';
  const c = N.load(''); assert.deepStrictEqual([c.layout, c.sound, c.scale, c.guided, c.snap], ['ukulele', 'nylon', 'auto', true, true]);
  raw = 'junk'; assert.strictEqual(N.load('').scale, 'auto');
});

strums().then(() => {
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
});
