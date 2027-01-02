/* Compose's recipes (song-recipes.js) and the built-in band playing the
   player's own song (BandUI.own). Runs the shipped modules. */
'use strict';
var assert = require('assert');
var R = require('../music/shared/song-recipes.js');
var S = require('../music/shared/band-score.js');
var G = require('../music/shared/band-guide.js');
global.window = global.window || global;
global.BandScore = S; global.BandPresets = require('../music/shared/band-presets.js');
var UI = require('../music/shared/band-ui.js') || {};
if (!UI.own) UI = global.BandUI;
var n = 0;
function ok(c, m) { assert.ok(c, m); n++; }
function eq(a, b, m) { assert.deepStrictEqual(a, b, m); n++; }
var KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
var LABELS = ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Solo', 'Outro'];
function bandTrack(style, key, secs) {
  return UI.own({ id: 't', title: 'T', key: key.root, mode: key.mode, bpm: style.bpm, genre: style.band,
    sections: secs.map(function (s) { return { label: s.label, seq: s.seq, beats: R.beatsOf(s), times: R.timesOf(s) }; }) });
}

/* ---- every recipe, every key ---- */
eq(R.STYLES.length, 11);
R.STYLES.forEach(function (style) {
  ok(S.GENRES.indexOf(style.band) >= 0, style.id + ' names a band that exists');
  ['major', 'minor', 'dorian', 'mixolydian', 'blues'].forEach(function (mode) {
    KEYS.forEach(function (root) {
      var key = { root: root, mode: mode };
      LABELS.forEach(function (l) {
        var list = R.options(style, key, l);
        assert.ok(list.length, style.id + ' ' + mode + ' ' + l + ' has chords');
        // Twelve-bar blues is dominant sevenths by definition, whatever the major mode.
        if (style.id !== 'blues' || mode !== 'mixolydian') list.forEach(function (o) { assert.ok(R.inMode(o.seq, key), style.id + ' ' + root + ' ' + mode + ' ' + l + ': ' + o.seq.join(' ')); });
      });
      var song = R.write(style, key, []), t = bandTrack(style, key, song);
      assert.deepStrictEqual(song.map(function (s) { return s.label; }), style.form);
      assert.ok(t, style.id + ' ' + root + ' ' + mode + ' is a song the band can play');
      // It ends at home: the last chord's root is the key.
      assert.strictEqual(S.parseChord(song[song.length - 1].seq.slice(-1)[0]).pc, S.notePc(root), style.id + ' ' + mode + ' ends on home');
      // Every same-named section is the same part.
      var by = {};
      song.forEach(function (s) { var k = s.seq.join(' '); assert.strictEqual(by[s.label] || k, k); by[s.label] = k; });
    });
  });
  var h = R.home(style), bars = R.write(style, h, []).reduce(function (a, s) { return a + R.bars(s); }, 0), secs = bars * 240 / h.bpm;
  ok(secs >= 90 && secs <= 180, style.id + ' runs like a song: ' + Math.round(secs) + 's');
});

/* ---- finishing what the player started ---- */
var mine = { label: 'Verse', seq: ['Dm', 'Am', 'A#', 'F7'], beats: 8 };
var dm = { root: 'D', mode: 'minor' }, rest = R.write(R.byId('pop'), dm, [mine]);
eq(rest.map(function (s) { return s.label; }), ['Chorus', 'Verse', 'Chorus', 'Bridge', 'Chorus', 'Outro'], 'only the missing sections, nothing before the verse');
eq([rest[1].seq, rest[1].beats, rest[1].from], [mine.seq, 8, undefined], 'the second verse is the player\'s own, bar lengths too');
rest[1].seq.push('C'); eq(mine.seq.length, 4, 'and a copy, not the same chords');
ok(rest[0].from === 'pop' && R.rest(R.byId('pop'), ['Verse'].concat(['Chorus', 'Verse', 'Chorus', 'Bridge', 'Chorus', 'Outro'])).length === 0, 'then there is nothing left to add');
// A style change replaces what the app wrote and never what the player wrote.
var again = R.rewrite(R.byId('jazz'), dm, [mine].concat(R.write(R.byId('pop'), dm, [mine])));
eq(again[0], mine); eq(again[2].seq, mine.seq);
ok(again[1].from === 'jazz' && /7$/.test(again[1].seq[0]), 'the chorus is a jazz one now');

var pop = R.byId('pop'), own = { label: 'Verse', seq: ['Dm', 'Am', 'A#', 'F7'] }, whole = R.finish(pop, dm, [own]);
eq(whole.map(function (s) { return s.label; }), pop.form, 'the wand writes the whole form, intro too');
eq(whole.filter(function (s) { return s.label === 'Verse'; }).map(function (s) { return [s.seq, s.times, s.from]; }), [[own.seq, 2, undefined], [own.seq, 2, undefined]], 'both verses are the player\'s, twice round');
eq([whole[0].seq, whole[0].times, own.times], [own.seq, 1, undefined], 'the intro is their idea once, and what they had is not changed in place');
R.STYLES.forEach(function (st) {
  ['minor', 'major', 'dorian', 'mixolydian'].forEach(function (m) {
    ['Verse', 'Chorus', 'Bridge'].forEach(function (l) {
      var k = { root: 'D', mode: m }, o = R.options(st, k, l)[0], w = R.finish(st, k, [{ label: l, seq: o.seq }]);
      ok(R.rest(st, w.map(function (s) { return s.label; })).length === 0 || st.form.indexOf(l) < 0, st.id + ' ' + m + ' ' + l + ' is complete');
      ok(w.every(function (s) { return s.label === l || s.label === 'Intro' || s.label === 'Outro' || s.seq.join() !== o.seq.join() || R.options(st, k, s.label).length === 1; }), st.id + ' ' + m + ' ' + l + ': no other part repeats their chords');
    });
  });
});
eq(R.finish(pop, dm, [Object.assign({ timesSet: true, times: 1 }, own)])[1].times, 1, 'a repeat count they chose stays');
eq(R.finish(pop, dm, [R.section('Verse', R.options(pop, dm, 'Verse')[0], pop)])[0].label, 'Verse', 'nothing goes before a section the app wrote: they may have removed it');

var sung = R.finish(pop, dm, [Object.assign({ words: { line: 'la' } }, own)]);
eq(sung.map(function (s) { return !!s.words; }), sung.map(function (s, i) { return i === 1; }), 'words stay with the section they were written for');
var many = R.finish(pop, dm, ['Intro', 'Verse', 'Chorus', 'Bridge'].map(function (l) { return { label: l, seq: ['C', 'F'] }; }));
eq(many.slice(0, 4).map(function (s) { return s.times; }), [undefined, undefined, undefined, undefined], 'a song with more than one section keeps its lengths');

/* ---- joins: the strongest arrival leads ---- */
eq([['G', 'C'], ['F', 'C'], ['A', 'D'], ['Am', 'F'], ['C', 'C'], ['F#', 'C']].map(function (p) { return R.lead(p[0], p[1], 'C'); }), [4, 3, 3, 2, 1, 0]);
eq([R.lead('G', 'Cm', 'C'), R.lead(null, 'C', 'C'), R.lead('A#', 'F', 'C')], [4, 0, 2], 'quality does not matter; no previous section is neutral');

/* ---- the band plays the player's song ---- */
var t = UI.own({ id: 'x', title: 'Mine', key: 'D', mode: 'minor', bpm: 92, genre: 'Groove', sections: [
  { label: 'Verse', seq: ['Dm', 'Am', 'A#', 'F7'], beats: 4, times: 2 }, { label: 'Chorus', seq: ['A#', 'C', 'Dm'], beats: 2, times: 1 },
  { label: 'Verse', seq: ['Dm', 'Am', 'A#', 'F7'], beats: 4, times: 1 }, { label: 'Verse', seq: ['Gm'], beats: 4, times: 1 }] });
eq(t.score.chartIds, ['Verse', 'Chorus', 'Verse 2'], 'the same verse is one chart, a different one is another');
var plan = [], i = 0, at;
while ((at = S.planAt(t.score, 'groove', i++))) { plan.push([at.chart, at.role, at.bars]); if (at.role === 'ending' || i > 40) break; }
eq(plan, [['Verse', 'form', 4], ['Verse', 'form', 4], ['Chorus', 'form', 2], ['Verse', 'form', 4], ['Verse 2', 'form', 1], ['Verse', 'ending', 1]], 'in the written order, repeats and all, then one bar of home');
eq(S.planAt(t.score, 'groove', 5).chords.map(function (c) { return c.chord; }), ['Dm']);
eq(t.score.charts.Chorus.chords.map(function (c) { return c.durationTicks / S.PPQ; }), [2, 2, 4], 'half-bar chords, the last one held to the bar line');
eq([t.score.charts.Verse.feel, t.score.charts.Chorus.feel, t.loop], ['A', 'B', false]);
// A new chord, bar length, order, key or tempo is a new track; nothing else is.
function band(f) { return UI.own(Object.assign({ id: 'x', title: 'Mine', key: 'D', mode: 'minor', bpm: 92, genre: 'Groove', sections: [{ label: 'Verse', seq: ['Dm', 'C'], beats: 4, times: 1 }] }, f)).band; }
eq(band({}), band({ title: 'Renamed' }));
[{ key: 'E' }, { bpm: 96 }, { genre: 'Funk' }, { sections: [{ label: 'Verse', seq: ['Dm', 'C'], beats: 8, times: 1 }] }, { sections: [{ label: 'Verse', seq: ['Dm', 'F'], beats: 4, times: 1 }] }]
  .forEach(function (f) { ok(band(f) !== band({}), JSON.stringify(f)); });
eq(UI.own({ id: 'x', title: 'L', key: 'C', mode: 'major', bpm: 92, genre: 'Groove', sections: [{ label: 'Verse', seq: ['C'], beats: 4, times: 1 }] }).loop, true, 'one section is a loop');
// Every mode Compose offers, and every chord its palette can build.
['major', 'minor', 'dorian', 'mixolydian', 'blues'].forEach(function (m) { ok(bandTrack(R.STYLES[0], { root: 'D', mode: m }, [{ label: 'Verse', seq: ['D'] }]), m); });
['', 'm', '7', 'maj7', 'm7', 'dim', 'dim7', 'm7b5', 'aug', 'sus2', 'sus4', '6', 'm6', 'add9'].forEach(function (q) {
  ok(bandTrack(R.STYLES[0], { root: 'C', mode: 'major' }, [{ label: 'Verse', seq: ['F#' + q, 'C'] }]), 'F#' + q);
});
ok(UI.own({ id: 'x', title: '', key: 'C', mode: 'major', bpm: 92, genre: 'Groove', sections: [] }) === null && UI.own({ sections: [{ label: 'Verse', seq: ['H'] }] }) === null, 'what it cannot play is null, never a crash');
// The scale guide names the moved note of a sus chord for what it is.
eq(['Csus4', 'Csus2', 'C6', 'Cadd9', 'C7'].map(function (c) { var l = G.landing('F#', c, 'C', 'major'); return l && l.to != null; }), [true, true, true, true, true]);

eq([R.inMode(['Dm', 'A#', 'F', 'C'], { root: 'D', mode: 'dorian' }), R.inMode(['Dm', 'G7', 'Bdim'], { root: 'D', mode: 'dorian' }), R.inMode(['G', 'D'], { root: 'G', mode: 'mixolydian' }), R.inMode(['G', 'Dm', 'Fmaj7'], { root: 'G', mode: 'mixolydian' }), R.inMode(['C', 'G#'], { root: 'C', mode: 'major' })], [false, true, false, true, true]);
// A new style keeps the repeats and the bar length the player set.
eq(R.rewrite(R.byId('jazz'), { root: 'C', mode: 'major' }, [Object.assign(R.write(R.STYLES[0], { root: 'C', mode: 'major' }, [])[1], { times: 4, timesSet: true })])[0].times, 4);
eq(R.rewrite(R.byId('jazz'), { root: 'C', mode: 'major' }, [Object.assign(R.write(R.STYLES[0], { root: 'C', mode: 'major' }, [])[1], { beats: 2 })])[0].beats, 2);
// The ending lands on the song's own home chord, not a borrowed or passing one.
function lastChord(key, mode, parts) {
  var tr = UI.own({ id: 'x', title: 'E', key: key, mode: mode, bpm: 92, genre: 'Groove', sections: parts.map(function (q, j) { return { label: j ? 'Bridge' : 'Verse', seq: q, beats: 4, times: 1 }; }) });
  for (var j = 0, a; (a = S.planAt(tr.score, 'groove', j)); j++) if (a.role === 'ending') return a.chords[a.chords.length - 1].chord;
}
eq([lastChord('A', 'minor', [['Am', 'F'], ['A', 'E']]), lastChord('C', 'major', [['Cmaj7', 'F'], ['C7', 'F']]), lastChord('A', 'blues', [['Am7', 'D7'], ['E7']])], ['Am', 'Cmaj7', 'Am7']);

/* ---- a verse the player writes keeps the key they picked, borrowed chords and all ---- */
var K = require('../music/shared/suggest-model.js').keyOfChords;
function keyFor(seq, root, mode) { var k = K(seq.split(' '), root ? { root: root, mode: mode } : null); return k && k.root + ' ' + k.mode; }
[['C', 'Major', 'C Bb F C'], ['C', 'Major', 'C D7 G C'], ['A', 'Minor', 'Am D Am D'], ['G', 'Major', 'G A7 D G'],
  ['A', 'Major', 'A G D A'], ['A', 'Minor', 'F G Am Am'], ['A', 'Minor', 'F E7 Am9'], ['C', 'Major', 'F G Am']].forEach(function (c) {
  eq(keyFor(c[2], c[0], c[1]), c[0] + ' ' + c[1].toLowerCase(), c[2] + ' stays in the picked key');
});
// A key left over from something else gives way to what was written.
eq([keyFor('D A Bm G', 'C', 'Major'), keyFor('Am F E Am', 'A', 'Major')], ['D major', 'A minor']);
// Nothing picked: the verse says.
eq([keyFor('Dm E Am Am'), keyFor('F E Am Am'), keyFor('E7 Am E7 Am'), keyFor('Am F C G'), keyFor('C G Am F'), keyFor('Bdim')],
  ['A minor', 'A minor', 'A minor', 'A minor', 'C major', null]);

// One section is a loop to practise over, even when it is set to repeat.
function loops(secs) { return UI.own({ id: 'l', title: 'L', key: 'C', mode: 'major', bpm: 92, genre: 'Groove', sections: secs }).loop; }
eq([loops([{ label: 'Verse', seq: ['C', 'F'], times: 2 }]), loops([{ label: 'Verse', seq: ['C', 'F'] }, { label: 'Chorus', seq: ['F', 'G'] }])], [true, false]);

console.log('song-recipes.test.js: ' + n + ' checks passed');
