/* band-ui.test.js - the built-in band as the songbook and player see it:
 * records, identity, the switch, links, and the seams in the shared model. */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const shared = (f) => path.join(__dirname, '..', 'music', 'shared', f);

const store = {};
let sent = [];
global.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
global.document = { dispatchEvent: (e) => { sent.push(e.type); }, addEventListener() {} };
global.CustomEvent = function (type, o) { this.type = type; this.detail = o && o.detail; };
const BandUI = require(shared('band-ui.js'));
const Presets = require(shared('band-presets.js'));
const Score = require(shared('band-score.js'));
const Guide = require(shared('band-guide.js'));
const Model = require(shared('tracks-model.js'));
const Repertoire = require(shared('repertoire.js'));

let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ✓ ' + name); } catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + e.message); } }

/* In the browser `global` is window; under Node a module's `this` is its own
 * exports. The switch reads storage from that, so hand it the same one. */
function fresh() {
  const src = fs.readFileSync(shared('band-ui.js'), 'utf8');
  const win = { localStorage: global.localStorage, BandPresets: Presets, BandScore: Score, BandGuide: Guide, Esc: require(shared('esc.js')) };
  new Function('window', 'module', src)(win, undefined);
  return win.BandUI;
}

test('off by default, On is stored, Off removes the key, and each change is announced', () => {
  const ui = fresh(); sent = [];
  assert.strictEqual(ui.on(), false);
  ui.setOn(true); assert.strictEqual(store['music.band.v1'], '1'); assert.strictEqual(ui.on(), true);
  ui.setOn(false); assert.ok(!('music.band.v1' in store)); assert.strictEqual(ui.on(), false);
  assert.deepStrictEqual(sent, ['music:band', 'music:band']);
});
test('Off when it is already off announces nothing', () => {
  const ui = fresh(); sent = []; ui.setOn(false); assert.deepStrictEqual(sent, []);
});
test('a link switches it on for the visit without storing anything', () => {
  const ui = fresh(); ui.startVisit();
  assert.strictEqual(ui.on(), true); assert.deepStrictEqual(Object.keys(store), []);
  ui.setOn(false); assert.strictEqual(ui.on(), false, 'Off still wins during the visit');
});
test('blocked storage: reads as off, and On still works for the visit', () => {
  const real = global.localStorage;
  global.localStorage = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } };
  try { const ui = fresh(); assert.strictEqual(ui.on(), false); ui.setOn(true); assert.strictEqual(ui.on(), true); } finally { global.localStorage = real; }
});

const songs = BandUI.songs();
test('50 records, unique ids, each with a chord sheet, a key and a tempo', () => {
  assert.strictEqual(songs.length, 50);
  assert.strictEqual(new Set(songs.map((s) => s.id)).size, 50);
  songs.forEach((s) => { assert.ok(/^band:[a-z0-9-]+$/.test(s.id)); assert.ok(s.seq.length && s.sheet && s.bpm && s.genre, s.id); assert.ok(/^[A-G]#?$/.test(s.key), s.key); assert.ok(['major', 'minor', 'dorian', 'mixolydian'].includes(s.mode), s.mode); assert.ok(!('yt' in s)); });
});
test('song(id) answers with the switch off, so a setlist never loses a band song', () => {
  assert.strictEqual(BandUI.song('band:signal-alley').t, 'Signal Alley');
  ['signal-alley', 'band:nope', 'c17', null, undefined, 4].forEach((id) => assert.strictEqual(BandUI.song(id), null));
});
test('every station lists its songs, and All lists every one', () => {
  const sizes = Presets.STATIONS.map((st) => songs.filter((s) => BandUI.inStation(s, st.slug)).length);
  assert.deepStrictEqual(sizes, [12, 9, 17, 8, 9]);
  assert.strictEqual(songs.filter((s) => BandUI.inStation(s, null)).length, 50);
});

test('identity: a band song is its preset, and every other track key is unchanged', () => {
  const s = songs[0];
  assert.strictEqual(Model.trackKey(s), s.id);
  assert.strictEqual(Model.trackKey(Object.assign({}, s, { key: 'F#', title: 'x' })), s.id);
  const same = { title: s.title, artist: s.artist, key: s.key, mode: s.mode };
  assert.notStrictEqual(Model.trackKey(same), s.id);
  assert.strictEqual(Model.trackKey({ title: 'Blues Jam ', artist: 'Quist', key: 'A', mode: 'blues' }), 'blues jam|quist|A|blues');
});
test('repertoire: a track with the same title and artist never merges into a band song', () => {
  const s = songs[0], tr = { title: s.title, artist: s.artist, key: s.key, mode: s.mode, yt: 'abcdefghijk' };
  const list = Repertoire.build([s], [tr]);
  assert.strictEqual(list.length, 2);
  assert.ok(!list[0].yt && list[0].band === s.id);
  assert.strictEqual(list[1].yt, 'abcdefghijk');
  assert.strictEqual(Repertoire.playability(s).video, false, 'a band song has no video');
});

test('links: station, preset, section, pass and practice come through', () => {
  const l = BandUI.link('?band=1&preset=band%3Amidnight-exchange&section=B&occurrence=1&action=practice');
  assert.deepStrictEqual(l, { ok: true, preset: 'band:midnight-exchange', station: null, section: 'B', occurrence: 0, practice: true });
  assert.strictEqual(BandUI.link('?band=1&station=late-night').station, 'late-night');
  assert.strictEqual(BandUI.link('?band=1').ok, true);
});
test('links: anything off the list is dropped, never passed on', () => {
  const l = BandUI.link('?band=1&preset=band%3Amidnight-exchange&section=Z&occurrence=-4&action=delete&station=%3Cb%3E');
  assert.deepStrictEqual(l, { ok: true, preset: 'band:midnight-exchange', station: null, section: null, occurrence: 0, practice: false });
  assert.strictEqual(BandUI.link('?band=1&preset=__proto__').preset, null);
  assert.strictEqual(BandUI.link('?band=1&preset=band%3Amidnight-exchange&section=B&occurrence=999').occurrence, 0);
  ['', '?band=0', '?band=true', '?preset=band%3Amidnight-exchange', null].forEach((q) => assert.strictEqual(BandUI.link(q).ok, false));
});
test('links: a jam or video link stays a jam or video link', () => {
  ['?band=1&jam=1&key=A', '?jam=1&band=1&preset=band%3Amidnight-exchange', '?band=1&yt=abcdefghijk'].forEach((q) => assert.strictEqual(BandUI.link(q).ok, false));
});

test('the cue names the note to land on, and is silent when there is nothing to land', () => {
  const score = Score.resolve(Presets.byId('band:signal-alley'));
  const G = require(shared('band-guide.js')), inst = { chords: [{ chord: 'Dm7', durationTicks: 1920 }, { chord: 'G7', durationTicks: 1920 }] };
  const cue = (a, b, name) => BandUI.cueText({ inst, chord: { chord: a }, next: b ? { chord: b, name: name || b } : null }, score, b ? G.landing(a, b, 'D', 'dorian') : null);
  assert.strictEqual(cue('Dm7', 'G7', 'G13'), 'C down to B, 3rd of G13. Hold F.', 'the move the vamp is built on');
  assert.strictEqual(cue('G7', 'Dm7', 'Dm9'), 'B up to C, 7th of Dm9. Hold F.');
  assert.strictEqual(cue('Dm7', null), '');
  assert.strictEqual(cue('Dm7', 'Dm7'), '');
  assert.strictEqual(cue('A#maj7', null), 'Bb here, not B.', 'a borrowed chord says which note changes');
  assert.ok(!/A#|Gb/.test(cue('A#maj7', 'D7') + cue('Dm7', 'D7')), 'named from the chord');
});

/* ---- the seams in the player and the songbook, pinned at their call sites ---- */
const strip = (f) => fs.readFileSync(shared(f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const tracks = strip('tracks.js'), book = strip('songbook.js');
test('one playback owner: every way another track opens stops the band first', () => {
  assert.strictEqual((tracks.match(/\bstopBand\(\);/g) || []).length, 3);
  const open = tracks.slice(tracks.indexOf('function openStudio(t, o)'));
  assert.ok(open.indexOf('stopBand();') < open.indexOf('exitMini();') && open.indexOf('stopBand();') < open.indexOf('elPlayer.innerHTML'));
  const plain = tracks.slice(tracks.indexOf('function openPlayer(t)'), tracks.indexOf('function closePlayer()'));
  assert.ok(plain.indexOf('stopBand();') > 0 && plain.indexOf('stopBand();') < plain.indexOf('elPlayer.innerHTML'));
  const close = tracks.slice(tracks.indexOf('function closePlayer()'));
  assert.ok(/^function closePlayer\(\) \{\s*stopBand\(\);/.test(close));
});
test('band songs are appended after your own, and only when switched on', () => {
  assert.ok(/ALLSONGS = buildAllSongs\(CATALOG, customSongs\);\s*if \(bandOn\(\)\) ALLSONGS = ALLSONGS\.concat\(global\.BandUI\.songs\(\)\);/.test(book));
});

test('a band song is never copied, and lives in Band and All, not in Jams', () => {
  assert.strictEqual((book.match(/openForkForm\(/g) || []).length, 2, 'one caller and the function');
  assert.ok(/else if \(act && !s\.custom && !s\.band\) \{/.test(book));
  assert.ok(/songsSeg === 'jams'\) \{\s*filtered = filtered\.filter\(function \(rec\) \{ return npKeyFor\(rec\) != null && inJams\(rec\); \}\)/.test(book));
  assert.ok(/function inJams\(rec\) \{ var t = playTarget\(rec\); return !!t && !t\.band; \}/.test(book), 'what the band plays is never a jam, a song the player wrote included');
  assert.ok(/songsSeg === 'jams'\) recs = recs\.filter\(inJams\)/.test(book), 'the queue and the list agree');
});
test('a written song keeps its row in any key, and an edit is a new take of it', () => {
  const spec = { id: 'c:1', title: 'Mine', key: 'C', mode: 'major', bpm: 90, genre: 'Groove', sections: [{ label: 'Verse', seq: ['C', 'F'] }] };
  const a = BandUI.own(spec), b = BandUI.own(Object.assign({}, spec, { key: 'D', sections: [{ label: 'Verse', seq: ['D', 'G'] }] })), c = BandUI.own(Object.assign({}, spec, { bpm: 100 }));
  assert.strictEqual(new Set([a, b, c].map(Model.trackKey)).size, 3, 'each is its own take');
  assert.deepStrictEqual([a, b, c].map(Model.songKey), ['band:my:c:1', 'band:my:c:1', 'band:my:c:1']);
  assert.strictEqual(Model.songKey({ band: 'band:signal-alley' }), 'band:signal-alley');
  const jam = { title: 'Band:my:c:1:x', artist: 'me', key: 'E', mode: 'minor' };
  assert.strictEqual(Model.songKey(jam), Model.trackKey(jam), 'a title is never read as a band song');
});
test('only a real band song keeps the band queue under Jams, and only when switched on', () => {
  const own = require(shared('tracks-model.js')).trackKey({ title: 'Band: Little Wing', artist: 'me', key: 'E', mode: 'minor' });
  assert.ok(/^band:/.test(own), 'a jam named like this shares the prefix');
  assert.strictEqual(BandUI.song(own), null);
  assert.ok(/function bandQueue\(\) \{ return songsSeg === 'band' \|\| \(songsSeg === 'jams' && bandOn\(\) && !!global\.BandUI\.song\(nowKey\(\)\)\); \}/.test(book));
});
test('a band link waits out the first-run welcome instead of being dropped', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'music', 'play', 'index.html'), 'utf8');
  assert.strictEqual((page.match(/openBandLink\(bandLinked\)/g) || []).length, 1);
  assert.strictEqual((page.match(/if \((!?)hasLink\) \{/g) || []).length, 2, 'both halves of the instrument reload');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
