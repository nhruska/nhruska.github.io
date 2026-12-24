/* =====================================================================
 * math-backup.test.js  -  unit tests for math/backup.js (the Math app's own
 * backup file: snapshot, refuse the wrong file, merge back in).
 * Run: node test/math-backup.test.js   (no deps; pure Node assert)
 * ===================================================================== */
'use strict';
var assert = require('assert');
var E = require('../math/engine.js');
var S = require('../math/store.js');
var K = require('../math/skills.js');
var B = require('../math/backup.js');
var MusicBackup = require('../music/shared/backup.js');

var passed = 0, failed = 0, cases = [];
function test(name, fn) { cases.push([name, fn]); }
function run() {
  cases.forEach(function (c) {
    try { c[1](); passed++; console.log('  ✓ ' + c[0]); }
    catch (e) { failed++; console.log('  ✗ ' + c[0] + '\n      ' + e.message); }
  });
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

var NOW = Date.UTC(2026, 11, 24, 18), ISO = '2026-12-24T18:00:00.000Z';

// failAfter: the Nth setItem from now throws once, like a full quota.
function phone(seed) {
  var map = {}; Object.keys(seed || {}).forEach(function (k) { map[k] = seed[k]; });
  var st = {
    failAfter: Infinity,
    get length() { return Object.keys(map).length; },
    key: function (i) { return Object.keys(map)[i]; },
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
    setItem: function (k, v) { if (st.failAfter-- === 0) throw new Error('QuotaExceededError'); map[k] = String(v); },
    removeItem: function (k) { delete map[k]; },
    dump: function () { return JSON.parse(JSON.stringify(map)); }
  };
  return st;
}
function session(ts, ms) {
  var cfg = E.normalizeCfg(E.PRESETS.addsub);
  return { ts: ts, mode: 'race', cfgKey: E.cfgKey(cfg), label: E.cfgLabel(cfg), n: 20, correct: 20, misses: 0, elapsedMs: ms, penaltyMs: 0, totalMs: ms };
}
function fact(n, last) { return { n: n, ok: n, miss: 0, ms: 1500, box: 3, last: last }; }

// The old phone: two players, each with facts, stars and race history.
function oldPhone() {
  var p = phone(), s = S.create(p);
  s.migrate();
  var ava = s.addProfile({ name: 'Ava', color: '#fb3b5c', cfg: E.PRESETS.addsub, start: 'add-10' });
  var sam = s.addProfile({ name: 'Sam', color: '#2dd4bf', cfg: E.PRESETS.tables, start: 'x-2-5-10' });
  s.setActive(sam.id);
  s.saveFacts(ava.id, { '+:4:5': fact(9, NOW - 5000) });
  s.saveEarned(ava.id, { 'add-10': { stars: 3, masteredAt: NOW - 9000 } });
  s.addSession(ava.id, session(NOW - 8000, 40000), E.isBetter);
  s.addSession(ava.id, session(NOW - 6000, 30000), E.isBetter);
  s.saveFacts(sam.id, { 'x:2:5': fact(4, NOW - 4000) });
  s.setPrefs({ sound: false });
  p.setItem(B.LAST_KEY, '2026-01-01T00:00:00.000Z');
  p.setItem('music.accent.v1', 'teal');
  return { storage: p, store: s, ava: ava, sam: sam, file: function () { return JSON.parse(JSON.stringify(B.snapshot(p, ISO))); } };
}

/* ---------- the file ---------- */
test('snapshot() holds every math. key and nothing of Music or this phone\'s own stamp', function () {
  var f = oldPhone().file();
  assert.strictEqual(f.app, 'math');
  assert.ok(Object.keys(f.data).length >= 7);
  assert.ok(Object.keys(f.data).every(function (k) { return k.indexOf('math.') === 0; }));
  assert.strictEqual(f.data[B.LAST_KEY], undefined);
  assert.strictEqual(B.fileName(f), 'math-backup-2026-12-24.json');
});

test('each app refuses the other app\'s file, by name', function () {
  var music = MusicBackup.snapshot(phone({ 'bt.custom.v1': '[]' }), ISO);
  assert.ok(/Music backup/.test(B.problem(music)));
  var v = MusicBackup.validate(oldPhone().file());
  assert.strictEqual(v.ok, false); assert.ok(/not a Music backup/.test(v.error));
});

test('Music\'s backup carries no Math key, so kids\' names never travel with songs', function () {
  var snap = MusicBackup.snapshot(oldPhone().storage, ISO);
  assert.deepStrictEqual(Object.keys(snap.data), ['music.accent.v1']);
});

test('problem() names a one-player file, a newer schema, no players, and junk', function () {
  assert.ok(/Import skills profile/.test(B.problem(K.exportProfile('Ava', {}, {}, NOW))));
  var newer = oldPhone().file(); newer.schema = S.SCHEMA_VERSION + 1;
  assert.ok(/newer version/.test(B.problem(newer)));
  assert.ok(/no players/.test(B.problem({ app: 'math', schema: 1, data: {} })));
  [null, 5, 'x', [], {}, { app: 'math' }].forEach(function (j) { assert.ok(/not a Math backup/.test(B.problem(j)), JSON.stringify(j)); });
  assert.strictEqual(B.problem(oldPhone().file()), null);
});

/* ---------- new phone ---------- */
test('a brand new phone gets everyone back: facts, stars, race history, looks, active player, sounds', function () {
  var old = oldPhone(), p = phone(), r = B.restore(p, old.file(), NOW), s = S.create(p);
  assert.deepStrictEqual(r.players, [{ name: 'Ava', isNew: true }, { name: 'Sam', isNew: true }]);
  assert.strictEqual(s.getActive().name, 'Sam');
  assert.deepStrictEqual(s.getProfiles().list[0], old.store.getProfiles().list[0]);
  assert.deepStrictEqual(s.getFacts(old.ava.id), old.store.getFacts(old.ava.id));
  assert.deepStrictEqual(s.getSessions(old.ava.id), old.store.getSessions(old.ava.id));
  assert.strictEqual(s.getEarned(old.ava.id)['add-10'].stars, 3);
  assert.strictEqual(s.best(old.ava.id, session(0, 0).cfgKey, 'race', E.isBetter).totalMs, 30000);
  assert.strictEqual(s.getPrefs().sound, false);
});

test('a player already named on the new phone is joined, not doubled, and takes the old look', function () {
  var old = oldPhone(), p = phone(), s = S.create(p);
  var fresh = s.addProfile({ name: 'ava ', color: '#111111', cfg: E.PRESETS.tables });
  B.restore(p, old.file(), NOW);
  var list = s.getProfiles().list;
  assert.deepStrictEqual(list.map(function (x) { return x.name; }), ['ava', 'Sam']);
  assert.strictEqual(list[0].id, fresh.id);
  assert.strictEqual(list[0].color, '#fb3b5c');
  assert.strictEqual(s.getActive().id, fresh.id, 'whoever is playing keeps playing');
  assert.strictEqual(s.getFacts(fresh.id)['+:4:5'].n, 9);
  assert.strictEqual(s.getSessions(fresh.id).length, 2);
});

test('a same-named player who HAS played keeps their own colour', function () {
  var p = phone(), s = S.create(p), me = s.addProfile({ name: 'Ava', color: '#111111' });
  s.saveFacts(me.id, { '+:1:1': fact(2, NOW - 100) });
  B.restore(p, oldPhone().file(), NOW);
  assert.strictEqual(s.getActive().color, '#111111');
  assert.deepStrictEqual(Object.keys(s.getFacts(me.id)).sort(), ['+:1:1', '+:4:5']);
});

test('two players sharing a name are never guessed between: they are added', function () {
  var p = phone(), s = S.create(p);
  s.addProfile({ name: 'Ava' }); s.addProfile({ name: 'Ava' });
  B.restore(p, oldPhone().file(), NOW);
  assert.strictEqual(s.getProfiles().list.length, 4);
});

/* ---------- same phone, older file ---------- */
test('an old backup never lowers a star, a fact or a race, and never removes a player', function () {
  var old = oldPhone(), f = old.file(), s = old.store;
  s.saveFacts(old.ava.id, { '+:4:5': fact(20, NOW - 10) });
  s.saveEarned(old.sam.id, { 'x-2-5-10': { stars: 2, masteredAt: null } });
  s.addSession(old.ava.id, session(NOW - 10, 20000), E.isBetter);
  var zoe = s.addProfile({ name: 'Zoe' });
  B.restore(old.storage, f, NOW);
  assert.strictEqual(s.getFacts(old.ava.id)['+:4:5'].n, 20);
  assert.strictEqual(s.getEarned(old.sam.id)['x-2-5-10'].stars, 2);
  assert.deepStrictEqual(s.getSessions(old.ava.id).map(function (x) { return x.totalMs; }), [40000, 30000, 20000]);
  assert.ok(s.getProfiles().list.some(function (x) { return x.id === zoe.id; }));
});

test('restoring the same file twice changes nothing the second time', function () {
  var p = phone(), f = oldPhone().file();
  B.restore(p, f, NOW); var once = p.dump();
  B.restore(p, f, NOW);
  assert.deepStrictEqual(p.dump(), once);
});

test('race history stays capped at MAX_SESSIONS, newest kept', function () {
  var old = oldPhone(), many = [];
  for (var i = 0; i < S.MAX_SESSIONS; i++) many.push(session(NOW + i, 1000 + i));
  var f = old.file(); f.data[S.KEYS.sessions(old.ava.id)] = JSON.stringify(many);
  B.restore(old.storage, f, NOW);
  var got = old.store.getSessions(old.ava.id);
  assert.strictEqual(got.length, S.MAX_SESSIONS);
  assert.strictEqual(got[0].ts, NOW);
});

/* ---------- undo, quota, hostile files ---------- */
test('undo() puts back exactly what was there, including nothing', function () {
  var p = phone({ 'music.accent.v1': 'teal' }), before = p.dump();
  assert.strictEqual(B.restore(p, oldPhone().file(), NOW).undo(), true);
  assert.deepStrictEqual(p.dump(), before);
});

test('a full phone at ANY write leaves everything as it was', function () {
  var f = oldPhone().file(), total = Object.keys(B.plan(phone(), f.data, NOW).writes).length;
  assert.ok(total >= 7);
  for (var i = 0; i < total; i++) {
    var p = phone(), s = S.create(p); s.addProfile({ name: 'Ava' });
    var before = p.dump(); p.failAfter = i;
    assert.throws(function () { B.restore(p, f, NOW); }, /Nothing was changed/, 'write ' + i);
    assert.deepStrictEqual(p.dump(), before, 'write ' + i);
  }
});

test('bad players, races and facts in a file are dropped, not stored', function () {
  var p = phone(), s = S.create(p);
  B.restore(p, { app: 'math', schema: 1, data: {
    'math.profiles.v1': JSON.stringify({ active: '../x', list: [null, { id: '../x', name: 'Bad' }, { id: 'p1', name: 'Ok', color: 'url(x)' }, { id: 'p1', name: 'Twin' }] }),
    'math.facts.p1.v1': JSON.stringify({ '+:4:5': { n: '9' }, 'zz': { n: 1 } }),
    'math.sessions.p1.v1': JSON.stringify([{ ts: 'x' }, 7, session(NOW, 5)]),
    'math.skills.p1.v1': '{broken',
    'music.accent.v1': 'red'
  } }, NOW);
  assert.deepStrictEqual(s.getProfiles().list.map(function (x) { return x.name; }), ['Ok']);
  assert.strictEqual(s.getActive().color, undefined);
  assert.deepStrictEqual(s.getFacts('p1'), {});
  assert.strictEqual(s.getSessions('p1').length, 1);
  assert.strictEqual(p.getItem('music.accent.v1'), null);
});

run();
