// A song somebody writes: every chord is heard on its beat, in every style, also
// when it changes twice a bar. Report 2027-01-02: guitar and keys in a new song
// sounded off the beat. New Pop songs had been given Groove's late, half-time
// players, and half-bar chords could be missed altogether.
const assert = require('assert'), path = require('path');
const M = path.join(__dirname, '..', 'music', 'shared') + path.sep;
const P = require(M + 'band-players.js'), S = require(M + 'band-score.js'), R = require(M + 'song-recipes.js'), U = require(M + 'band-ui.js');
const Presets = require(M + 'band-presets.js');
let pass = 0;
function ok(v, m) { assert.ok(v, m); pass++; }
const GUITAR = 3, KEYS = 2, BASS = 1, LATE = 0.045;

// Every block of a whole song in this style, with each chord and when it starts.
function song(style, mode, beats, genre) {
  const key = { root: style.tonic[R.minorish(mode) ? 'minor' : 'major'], mode: mode }, secs = R.write(style, key, []);
  const t = U.own({ id: style.id + mode, title: '', key: key.root, mode: mode, bpm: style.bpm, genre: genre || style.band,
    sections: secs.map(function (s) { return { label: s.label, seq: s.seq, beats: beats, times: R.timesOf(s) }; }) });
  const plan = S.plan(t.score, 'groove'), out = [];
  plan.forEach(function (inst, i) {
    S.blocks(t.score, inst, plan[i + 1] && plan[i + 1].chords[0].chord, {}, t.score.bpm).forEach(function (b) { out.push(b.spec); });
  });
  return out;
}
function heardAt(E, lanes, t) { return E.some(function (e) { return lanes.indexOf(e[5]) >= 0 && Math.abs(e[1] - t) < LATE; }); }
// How many chords these lanes strike where they start, out of how many.
function landed(specs, lanes, which) {
  let n = 0, hit = 0;
  specs.forEach(function (o) {
    const E = P.arrange(o).E, step = 15 / o.bpm;
    o.bars.forEach(function (bar, b) { bar.forEach(function (c) {
      if (!which(o, bar, b)) return;
      n++; if (heardAt(E, lanes, (b * 16 + c.step) * step)) hit++;
    }); });
  });
  return [hit, n];
}
const all = function () { return true; }, open = function (o, bar, b) { return !(o.intro && b < 2); };

/* ---- Pop and Rock ---- */
['pop', 'rock'].forEach(function (id) { ['major', 'minor'].forEach(function (mode) { [2, 4, 8].forEach(function (beats) {
  const style = R.byId(id), specs = song(style, mode, beats), name = [id, mode, beats].join(' ');
  let r = landed(specs, [GUITAR], all); ok(r[1] > 10 && r[0] === r[1], name + ': the guitar strikes every chord on its beat, ' + r);
  r = landed(specs, [KEYS], open); ok(r[0] === r[1], name + ': so do the keys, ' + r);
  specs.forEach(function (o) {
    const a = P.arrange(o), eighth = 30 / o.bpm;
    a.E.forEach(function (e) {
      if (e[5] !== GUITAR && e[5] !== KEYS) return;
      const off = Math.abs(e[1] / eighth - Math.round(e[1] / eighth)) * eighth;
      assert.ok(off < 0.08, name + ': a stroke ' + Math.round(off * 1000) + ' ms from an eighth'); // the last string of a strum is the latest
      assert.ok(e[1] >= 0 && e[1] + e[4] <= a.seconds + 1e-6 && e[3] > 0 && e[3] < 0.3, name);
      assert.ok(e[5] === KEYS || e[0] === (id === 'pop' ? 8 : 13), name + ': steel for Pop, driven electric for Rock');
    });
    pass++;
  });
}); }); });
// What was reported, measured the same way, so this test can tell the difference.
(function () {
  const r = landed(song(R.byId('pop'), 'major', 4, 'Groove'), [GUITAR, KEYS], open);
  ok(r[0] / r[1] < 0.7, 'the players Pop used to get miss the beat, ' + r);
})();

/* ---- twice a bar, in every style ---- */
P.SONG_STYLES.concat(P.STYLES).forEach(function (genre) {
  const style = R.STYLES.filter(function (s) { return s.band === genre; })[0] || R.byId('pop');
  const specs = song(style, style.mode, 2, genre), split = function (o, bar, b) { return bar.length > 1 && open(o, bar, b) && !o.drop; };
  let r = landed(specs, [BASS], split); ok(r[1] > 4 && r[0] === r[1], genre + ': the bass marks every half-bar chord, ' + r);
  if (genre === 'Reggae') return; // the skank stays between the beats
  r = landed(specs, [GUITAR, KEYS], split); ok(r[0] === r[1], genre + ': every half-bar chord is struck where it starts, ' + r);
});

/* ---- the chords a hand can hold ---- */
for (let pc = 0; pc < 12; pc++) P.qualities().forEach(function (q) {
  const shape = P.guitarShape(pc, q), a = P.arrange({ genre: 'Pop', bpm: 92, take: 'space', feel: 0, seed: 1, energy: 1, bars: [[{ step: 0, pc: pc, q: q }]], target: pc, at: 0, salt: 0, direction: '' });
  const has = function (n) { return shape.some(function (x) { return x % 12 === (pc + n) % 12; }); };
  ok(shape.length >= 4 && shape[0] % 12 === pc, pc + q + ': root at the bottom, ' + shape);
  ok(shape.every(function (n, i) { return !i || n > shape[i - 1]; }), pc + q + ': low to high, ' + shape);
  const third = /^(m(?!aj)|dim)/.test(q) ? 3 : q === 'sus2' ? 2 : q === 'sus4' ? 5 : 4;
  ok(has(third), pc + q + ': has its third, ' + shape);
  const seventh = /^maj/.test(q) ? 11 : q === 'dim7' ? 9 : /7|9|13/.test(q) && q !== 'add9' ? 10 : null;
  if (seventh != null) ok(has(seventh), pc + q + ': has its seventh, ' + shape);
  const color = { 'add9': 2, 'm9': 2, 'maj9': 2, '9': 2, '13': 9, '6': 9, 'm6': 9 }[q];
  // E flat m9 is out of reach from a low root: the keys play that ninth.
  if (color != null && pc + q !== '3m9') ok(has(color), pc + q + ': has the note it is named for, ' + shape);
  const fifth = /^dim|b5/.test(q) ? 6 : q === 'aug' ? 8 : null;
  if (fifth != null) ok(has(fifth), pc + q + ': has its altered fifth, ' + shape);
  const tones = P.arrange({ genre: 'Groove', bpm: 92, take: 'space', feel: 0, seed: 1, energy: 1, bars: [[{ step: 0, pc: pc, q: q }]], target: pc, at: 0, salt: 0, direction: '', closing: true }).C[0];
  ok(shape.every(function (n) { const up = (n - pc + 120) % 12; return !up || up === tones.third || up === tones.fifth || tones.notes.some(function (m) { return (m - n) % 12 === 0; }); }), pc + q + ': only its own notes, ' + shape);
  ok(a.E.length > 0);
});

/* ---- each arrangement leaves room somewhere else, and never on a chord ---- */
['Pop', 'Rock'].forEach(function (genre) {
  const bars = [0, 7, 9, 5, 0, 7, 9, 5].map(function (pc) { return [{ step: 0, pc: pc, q: pc === 9 ? 'm' : '' }]; }), seen = {};
  ['space', 'reply', 'answer', 'drop', 'drive'].forEach(function (take) {
    const o = { genre: genre, bpm: 92, take: take, feel: 0, seed: 1, energy: 1, bars: bars, target: 0, at: 0, salt: 0, direction: '' }, a = P.arrange(o), bar = 240 / 92;
    seen[a.E.filter(function (e) { return e[5] > 1; }).map(function (e) { return e[5] + ':' + Math.round(e[1] * 50); }).join()] = take;
    bars.forEach(function (x, b) { ok(heardAt(a.E, [GUITAR], b * bar) && heardAt(a.E, [KEYS], b * bar), genre + ' ' + take + ': bar ' + b + ' still starts on its chord'); });
    // One chord has let go when the next one speaks, but for a strum's own overlap.
    a.E.forEach(function (e) { if (e[5] > 1) assert.ok(e[1] + e[4] <= (Math.floor((e[1] + 0.03) / bar) + 1) * bar + 0.021, genre + ' ' + take + ': a note rings into the next chord'); });
  });
  ok(Object.keys(seen).length === 5, genre + ': five arrangements, ' + Object.keys(seen).length + ' different');
});
ok(R.forGenre('Jam').id === 'rock' && R.forGenre('Groove').id === 'pop', 'a genre named after the old players still finds its style');

/* ---- the songs that ship keep their players ---- */
ok(Presets.PRESETS.every(function (p) { return P.STYLES.indexOf(p.genre) >= 0; }), 'no shipped song uses Pop or Rock');
ok(P.STYLES.length === 11 && P.SONG_STYLES.join() === 'Pop,Rock');
console.log('band-song-styles.test.js: ' + pass + ' passed');
