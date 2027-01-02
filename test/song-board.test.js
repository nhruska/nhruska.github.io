/* The song builder's own sums (song-board.js): where the band is in the song, how
   long chords last, and what every drag does to the song. Runs the shipped module. */
'use strict';
var assert = require('assert');
var R = require('../music/shared/song-recipes.js');
var S = require('../music/shared/band-score.js');
global.window = global.window || global;
global.BandScore = S; global.BandPresets = require('../music/shared/band-presets.js');
var UI = require('../music/shared/band-ui.js') || {};
if (!UI.own) UI = global.BandUI;
var B = require('../music/shared/song-board.js');
var n = 0;
function ok(c, m) { assert.ok(c, m); n++; }
function eq(a, b, m) { assert.deepStrictEqual(a, b, m); n++; }
function sec(label, chords, more) { return Object.assign({ label: label, seq: chords.split(' ') }, more); }
function seqs(l) { return l.map(function (s) { return s.seq.join(' '); }); }

/* ---- lengths ---- */
var v = sec('Verse', 'C G Am F');
eq(R.lensOf(v), [4, 4, 4, 4], 'a bar each until someone says otherwise');
B.setLen(v, 1, 2);
eq(v.lens, [4, 2, 4, 4]); eq(B.barsIn(v), 4, 'a part bar still takes the whole bar'); eq(R.bars(v), 4);
B.setLen(v, 1, 4);
ok(!('lens' in v) && !('beats' in v), 'all alike again: stored the old way, so an older copy of the app reads it');
[0, 1, 2, 3].forEach(function (c) { B.setLen(v, c, 2); });
ok(v.beats === 2 && !v.lens, 'half a bar each is one number');
eq(R.lensOf(sec('Verse', 'C G', { lens: [4] })), [4, 4], 'lengths that do not match the chords are ignored');
eq(R.lensOf(sec('Verse', 'C G', { lens: [4, 3] })), [4, 4], 'so is a length the band cannot play');

/* ---- moving chords ---- */
var song = [sec('Verse', 'C G Am', { from: 'x', was: ['y'] }), sec('Chorus', 'F')];
B.setLen(song[0], 2, 8);
eq(B.moveChord(song, 0, 0, 0, 3), true); eq(seqs(song), ['G Am C', 'F'], 'to the end of its own section');
eq(song[0].lens, [4, 8, 4], 'a chord takes its length along');
ok(!song[0].from && !song[0].was, 'and the section is the player\'s own from then on');
eq(B.moveChord(song, 0, 1, 1, 0), true); eq(seqs(song), ['G C', 'Am F']); eq(song[1].lens, [8, 4]);
eq(B.moveChord(song, 0, 0, 0, 1), false, 'dropped where it was: nothing changes');
eq(B.moveChord([sec('Verse', 'C'), sec('Chorus', 'F')], 0, 0, 1, 0), false, 'a section keeps its last chord');
B.put(song[0], 99, 'D'); eq(song[0].seq.join(' '), 'G C D', 'past the end is the end');

/* ---- moving sections ---- */
var l = ['a', 'b', 'c'];
B.moveSection(l, 0, 3); eq(l.join(''), 'bca'); B.moveSection(l, 2, 0); eq(l.join(''), 'abc');
eq(B.moveSection(l, 1, 2), false, 'its own place'); eq(B.moveSection(l, 2, 4), false, 'past the end');

/* ---- where the band is: the band's own plan against this one, every section ---- */
var full = [sec('Intro', 'C F'), sec('Verse', 'C G Am F', { times: 2, lens: [4, 2, 2, 8] }), sec('Chorus', 'F G', { beats: 8, times: 4 }), sec('Outro', 'C')];
var track = UI.own({ id: 't', title: 'T', key: 'C', mode: 'major', bpm: 92, genre: 'pop',
  sections: full.map(function (s) { return { label: s.label, seq: s.seq, lens: R.lensOf(s), times: R.timesOf(s) }; }) });
ok(track && track.score, 'the band plays chords of different lengths');
var plan = B.plan(full); eq(plan.length, 8); eq(B.firstPlay(full, 2), 3); eq(B.firstPlay(full, 0), 0);
plan.forEach(function (at, i) {
  var inst = S.planAt(track.score, 'groove', i), tick = 0;
  eq(inst.bars, B.barsIn(at.section), at.section.label + ' is as long here as the band plays it');
  at.lens.forEach(function (beats, c) {
    var mid = B.locate(plan, { inst: inst, tick: tick + 240 }, 480), last = B.locate(plan, { inst: inst, tick: tick + beats * 480 - 1 }, 480);
    eq([mid.section === at.section, mid.round, mid.chord, last.chord], [true, at.round, c, c], at.section.label + ' ' + i + ' chord ' + c);
    eq(inst.chords[c].startTick, tick, 'and the band changes chord on the same tick');
    tick += beats * 480;
  });
});
eq(B.locate(plan, null, 480), null); eq(B.locate([], { inst: { index: 0 }, tick: 0 }, 480), null);

/* ---- chords that fit ---- */
[['C', 'major'], ['A', 'minor'], ['D', 'dorian'], ['G', 'mixolydian'], ['E', 'blues'], ['A#', 'major']].forEach(function (k) {
  var r = B.ranked({ root: k[0], mode: k[1] }, null, null), names = r.map(function (x) { return x.chord; });
  ok(names.length >= 7 && names.length === new Set(names).size, k.join(' ') + ': a handful, none twice');
  ok(names.every(function (c) { return /^[A-G]#?(m|7|m7|maj7)?$/.test(c); }), k.join(' ') + ': stored sharp, no dim: ' + names);
});
var after = B.ranked({ root: 'C', mode: 'major' }, 'G', null);
eq(after[0].chord, 'C', 'home after the V'); ok(after[after.length - 1].chord === 'G', 'the same chord again comes last');

/* ---- the ukulele's shape for every root sounds exactly that chord ---- */
var fs = require('fs'), path = require('path'), src = fs.readFileSync(path.join(__dirname, '../music/shared/chords-ukulele.js'), 'utf8');
var ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], OPEN = [7, 0, 4, 9];
var TONES = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10] };
Object.keys(TONES).forEach(function (q) {
  ROOTS.forEach(function (r, k) {
    var m = new RegExp('["\\s]' + r + q + '"?: \\[([\\d, ]+)\\]').exec(src);
    ok(m, 'a shape for ' + r + q);
    var got = m[1].split(',').map(function (f, i) { return (OPEN[i] + Number(f) + 12 - k) % 12; });
    eq(got.filter(function (x, i) { return got.indexOf(x) === i; }).sort(function (a, b) { return a - b; }), TONES[q], r + q + ' is spelled by its frets');
  });
});
/* ---- words: nobody's line is ever lost to a chord change ---- */
(function () {
  const M = require('../music/shared/song-model.js'), L = '[G]Leave the [C]light on [D]late', bare = function (x) { return x.replace(/\[[^\]]+\]/g, '').replace(/\s+/g, ' ').trim(); };
  [[['G', 'C', 'D'], L], [['G', 'Am', 'D'], '[G]Leave the [Am]light on [D]late'], [['G', 'C', 'D', 'Em'], L + ' [Em]'], [['A', 'D', 'E'], '[A]Leave the [D]light on [E]late']].forEach(function (x) {
    assert.strictEqual(M.chordsIntoWords(L, x[0]), x[1]); n++;
  });
  const pool = ['G', 'C', 'D', 'Em', 'Am'];
  for (let i = 0; i < 400; i++) {
    const seq = []; for (let k = 0; k < i % 8; k++) seq.push(pool[(i * 7 + k * k * 3 + k) % 5]);
    const out = M.chordsIntoWords(L, seq);
    assert.strictEqual(bare(out), bare(L)); assert.deepStrictEqual((out.match(/\[[^\]]+\]/g) || []).map(function (c) { return c.slice(1, -1); }), seq); n++;
  }
  // A whole sheet comes back as it was, lines without chords too, and follows a move.
  const sheet = [['Note', 'slowly'], ['Verse', L], ['', 'hum along'], ['Chorus', '[C] [D]'], ['Tag', 'the end']];
  const secs = M.keepWords(sheet, [{ label: 'Verse', seq: ['G', 'C', 'D'] }, { label: 'Chorus', seq: ['C', 'D'] }]);
  assert.deepStrictEqual(M.buildSongFromSections(secs).sheet, sheet); n++;
  secs[1].seq = ['C'];
  assert.deepStrictEqual(M.buildSongFromSections([secs[1], secs[0]]).sheet, [['Chorus', '[C]'], ['Tag', 'the end'], ['Note', 'slowly'], ['Verse', L], ['', 'hum along']]); n++;
  // Lengths outlive a new style while they still fit its chords.
  const r = R.rewrite(R.byId('rock'), { root: 'C', mode: 'major' }, [{ label: 'Verse', seq: ['C', 'G', 'Am', 'F'], lens: [2, 2, 4, 8], from: 'pop' }])[0];
  assert.deepStrictEqual(r.lens, r.seq.length === 4 ? [2, 2, 4, 8] : undefined); assert.strictEqual(r.seq.length, 4); n++;
})();

console.log('song-board: ' + n + ' checks passed');
