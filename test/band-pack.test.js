/* The recordings that ship: complete, unbroken, and every one free to share. */
'use strict';
var assert = require('assert'), fs = require('fs'), path = require('path'), crypto = require('crypto');
var P = require('../music/shared/band-presets.js');
var L = require('../music/shared/band-players.js');
var S = require('../music/shared/band-score.js');
var K = require('../music/shared/band-pack.js');
var B = require('../music/dev/build-band-pack.js');
var n = 0;
function ok(c, m) { assert.ok(c, m); n++; }
function eq(a, b, m) { assert.deepStrictEqual(a, b, m); n++; }
var dir = path.join(__dirname, '..', 'music', 'shared', 'band-pack', 'v1');
var bin = fs.readFileSync(path.join(dir, 'samples.bin')), index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
var text = function (f) { return fs.readFileSync(path.join(dir, f), 'utf8'); };
var manifest = JSON.parse(text('manifest.json')), credits = text('CREDITS.txt'), release = text('RELEASE.txt');

/* ---- what is in it, and on what terms ---- */
eq([bin.length, B.sha(bin), B.sha(bin)], [index.bytes, index.sha256, K.BANK], 'the app trusts exactly this bank');
eq(index.keys.map(function (k) { return k[0]; }).sort(), Object.keys(manifest).sort(), 'a recording with no source, or a source with no recording');
eq(index.keys.length, 253);
var from = 0, by = {};
index.keys.forEach(function (k) {
  var m = manifest[k[0]], part = bin.subarray(from, from += k[1] * 3 / 2);
  assert.strictEqual(B.sha(part), m.sha256, k[0] + ': other bytes than the manifest describes');
  assert.ok(B.FREE.indexOf(m.license) >= 0, k[0] + ': ' + m.license);
  assert.ok(m.source && m.collection && m.edits && /^https:\/\//.test(m.license_link) && /^https:\/\//.test(m.source_link), k[0] + ': incomplete source');
  // The bank this band was first built on was GPL-2 under these number keys. Every one
  // of them was made again from an MIT source.
  if (/^\d/.test(k[0])) assert.ok(m.license === 'MIT' && /^FluidR3_GM\.sf2 /.test(m.source), k[0] + ': not the replacement');
  by[m.license] = (by[m.license] || 0) + 1;
});
n++;
eq(from, bin.length, 'no bytes that no entry accounts for');
eq(by, { MIT: 147, 'CC-BY-3.0': 13, 'CC0-1.0': 93 });
ok(!/TimGM6mb/i.test(JSON.stringify(manifest)) && !/TimGM6mb/i.test(credits));
ok(/Alexander Holm/.test(credits) && /creativecommons\.org\/licenses\/by\/3\.0/.test(credits), 'the piano asks for a credit');
ok(/Frank Wen/.test(credits) && /Permission is hereby granted, free of charge/.test(credits), 'the MIT notice ships with the sounds it covers');
var line = release.split('\n').filter(function (l) { return /^Piano samples from/.test(l); })[0];
ok(line && fs.readFileSync(path.join(__dirname, '..', 'music', 'play', 'index.html'), 'utf8').indexOf(line) > 0, 'Settings copies the credit as the release notes word it');
var sw = fs.readFileSync(path.join(__dirname, '..', 'music', 'sw.js'), 'utf8');
ok(/band-pack\/v1\/CREDITS\.txt/.test(sw) && /band-pack\/v1\/RELEASE\.txt/.test(sw), 'the credits open with no connection');

/* ---- the builder refuses anything else ---- */
var ab = Buffer.from([128, 8, 0]), b64 = ab.toString('base64');
assert.throws(function () { B.build({ x: b64 }, { x: { license: 'GPL-2.0', sha256: B.sha(ab) } }); }, /not on the list/);
assert.throws(function () { B.build({ x: b64 }, { x: { license: 'MIT', sha256: 'no' } }); }, /not the recording/);
assert.throws(function () { B.build({ x: b64, y: b64 }, { x: { license: 'MIT', sha256: B.sha(ab) } }); }, /different recordings/); n++;

/* ---- the sound itself, bit for bit: 20 sections as the original renderer plays this bank ---- */
var ref = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'band-audio.json'), 'utf8'));
var bank = K.read(bin, index), missing = {};
var band = L.create(function (k) { var x = bank.sample(k); if (!x) missing[k] = 1; return x; });
eq([ref.bank_json_sha256, Object.keys(ref.audio).length], ['88362192845e23e145af0b9ab40a3cd99660eecf4e00393136c3b9048edfbfa8', 20]);
Object.keys(ref.audio).forEach(function (id) {
  var at = id.lastIndexOf('/'), p = P.byId(id.slice(0, at)), s = S.resolve(p), i = +id.slice(at + 1), pl = S.plan(s, 'song'), next = pl[i + 1];
  var r = band.render(S.blocks(s, pl[i], next && next.chords[0].chord, {}, p.bpm)[0].spec);
  L.LANES.forEach(function (l, x) {
    var h = crypto.createHash('sha256');
    r.lanes[l].forEach(function (d) { h.update(Buffer.from(d.buffer, d.byteOffset, d.byteLength)); });
    assert.deepStrictEqual([r.lanes[l][0].length, h.digest('hex')], ref.audio[id][x], id + ' ' + l + ' does not sound like the original renderer');
  });
});
n++;

/* ---- every song, and every sound a player can pick, renders from it ---- */
function sound(spec, what) {
  var r = band.render(spec), peak = 0;
  Object.keys(r.lanes).forEach(function (l) { r.lanes[l].forEach(function (c) { for (var i = 0; i < c.length; i += 7) { var v = Math.abs(c[i]); if (!(v <= 4)) throw new Error(what + ': broken audio in ' + l); if (v > peak) peak = v; } }); });
  assert.ok(peak > 0.05, what + ' is silent');
}
// A different place in each song, so every section number, the intro and the ending sound too.
P.PRESETS.forEach(function (p, x) {
  var s = S.resolve(p), pl = S.plan(s, 'song'), i = x % pl.length, next = pl[i + 1];
  sound(S.blocks(s, pl[i], next && next.chords[0].chord, {}, p.bpm)[0].spec, p.id + ' section ' + i);
});
n++;
var one = S.resolve(P.byId('band:signal-alley')), inst = S.planAt(one, 'song', 1);
L.STYLES.forEach(function (g, x) {
  var bass = L.BASSES[x % L.BASSES.length], keys = L.KEYS[x % L.KEYS.length];
  sound(S.blocks(one, inst, 'Fmaj7', { genre: g, bass: bass.id == null ? bass[0] : bass.id, keys: keys.id == null ? keys[0] : keys.id }, 100)[0].spec, g);
});
n++;
console.log('band-pack.test.js: ' + n + ' checks passed' + (Object.keys(missing).length ? ' (borrowed: ' + Object.keys(missing).join(' ') + ')' : ''));
