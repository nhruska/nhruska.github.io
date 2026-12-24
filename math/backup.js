/* =====================================================================
 * backup.js  -  the Math app's own backup file: every player, merged back
 * in on restore. window.MathBackup.
 * ---------------------------------------------------------------------
 * Separate from Music's backup on purpose (operator pick, 2026-12-24): songs
 * and kids' names never share a file. Same envelope shape as
 * music/shared/backup.js { app, schema, exportedAt, data: {key: rawString} },
 * with app 'math', so each app can name the other's file and refuse it.
 *
 * Restore MERGES, unlike Music's overwrite: a raw write of math.profiles.v1
 * would delete a player who only exists on the new phone.
 *   - players match by id, else by a name that is unique on both sides (a new
 *     phone asks for a name first, so "Ava" is already there under a new id);
 *     anyone unmatched is added, nobody is removed
 *   - facts and stars go through MathSkills.importProfile(), so the rules and
 *     the hardening are the ones a one-player import already has: more
 *     answers win, stars never go down
 *   - race history is the union of both sides, newest MAX_SESSIONS kept
 *
 * No DOM and no clock (callers pass `now`); every function takes a
 * Storage-like object. A new math.* per-player key must be added to plan().
 * ===================================================================== */
(function (root) {
  'use strict';

  var node = typeof module !== 'undefined' && module.exports;
  var S = (root && root.MathStore) || require('./store.js');
  var K = (root && root.MathSkills) || require('./skills.js');

  var LAST_KEY = 'math.lastBackup.v1'; // this phone's own stamp, never in the file
  var MAX_PLAYERS = 50; // a bound for a corrupt file, far above any household

  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function parse(data, key) {
    if (!data || typeof data[key] !== 'string') return null;
    try { return JSON.parse(data[key]); } catch (e) { return null; }
  }

  function collect(storage) {
    var out = {};
    for (var i = 0; i < storage.length; i++) {
      var k = storage.key(i);
      if (typeof k === 'string' && k.indexOf('math.') === 0 && k !== LAST_KEY) out[k] = storage.getItem(k);
    }
    return out;
  }

  function snapshot(storage, nowIso) {
    return { app: 'math', schema: S.SCHEMA_VERSION, exportedAt: nowIso, data: collect(storage) };
  }
  function fileName(payload) { return 'math-backup-' + payload.exportedAt.slice(0, 10) + '.json'; }

  // A usable player or null. Ids become storage keys, so their shape is strict.
  function readPlayer(p) {
    if (!isObj(p) || typeof p.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(p.id)) return null;
    var name = typeof p.name === 'string' ? p.name.replace(/[\r\n]/g, ' ').trim().slice(0, 20) : '';
    var out = { id: p.id, name: name || 'Player', created: isNum(p.created) ? p.created : 0 };
    if (/^#[0-9a-f]{3,8}$/i.test(p.color)) out.color = p.color;
    if (isObj(p.cfg)) out.cfg = p.cfg; // engine.js normalizeCfg validates it on every read
    if (typeof p.start === 'string' && /^[a-z0-9-]{1,32}$/.test(p.start)) out.start = p.start;
    return out;
  }
  function readPlayers(data) {
    var raw = parse(data, S.KEYS.profiles), seen = {}, list = [];
    (isObj(raw) && Array.isArray(raw.list) ? raw.list : []).forEach(function (p) {
      var ok = readPlayer(p);
      if (!ok || seen['$' + ok.id] || list.length >= MAX_PLAYERS) return;
      seen['$' + ok.id] = true; list.push(ok);
    });
    return { list: list, active: isObj(raw) ? raw.active : null };
  }
  function readSessions(raw) {
    return (Array.isArray(raw) ? raw : []).filter(function (s) {
      return isObj(s) && isNum(s.ts) && s.ts > 0 && typeof s.cfgKey === 'string' && typeof s.label === 'string' &&
        (s.mode === 'race' || s.mode === 'sprint' || s.mode === 'practice') &&
        isNum(s.n) && isNum(s.misses) && isNum(s.totalMs);
    });
  }
  function mergeSessions(mine, theirs) {
    var seen = {};
    return mine.concat(readSessions(theirs)).filter(function (s) {
      var k = s.ts + '|' + s.mode + '|' + s.cfgKey;
      if (seen[k]) return false;
      seen[k] = true; return true;
    }).sort(function (a, b) { return a.ts - b.ts; }).slice(-S.MAX_SESSIONS);
  }

  // null when the parsed file can be restored, else a sentence for the player.
  function problem(payload) {
    if (!isObj(payload)) return 'That file is not a Math backup';
    if (payload.app === 'music') return 'That is a Music backup. Restore it in the Music app';
    if (payload.schema === K.SCHEMA) return 'That file holds one player. Use Import skills profile';
    if (payload.app !== 'math' || !isNum(payload.schema) || !isObj(payload.data)) return 'That file is not a Math backup';
    if (payload.schema > S.SCHEMA_VERSION) return 'That backup is from a newer version. Update this app first';
    if (!readPlayers(payload.data).list.length) return 'That backup has no players in it';
    return null;
  }

  function nameKey(p) { return String(p.name).trim().toLowerCase(); }
  function byId(list, id) { return list.filter(function (p) { return p.id === id; })[0] || null; }
  function onlyNamed(list, key) {
    var hit = list.filter(function (p) { return nameKey(p) === key; });
    return hit.length === 1 ? hit[0] : null;
  }

  // What a restore would write: { writes: {key: string}, players: [{name, isNew}] }.
  function plan(storage, data, now) {
    var store = S.create(storage), mine = store.getProfiles(), theirs = readPlayers(data);
    var before = mine.list.slice(), list = mine.list.slice(), writes = {}, players = [], idMap = {};

    theirs.list.forEach(function (p) {
      var target = byId(before, p.id);
      if (!target && onlyNamed(theirs.list, nameKey(p))) {
        var named = onlyNamed(before, nameKey(p));
        // Not when that local player is another backed-up player by id.
        if (named && !byId(theirs.list, named.id)) target = named;
      }
      var id = target ? target.id : p.id;
      idMap['$' + p.id] = id;

      // A player new to this phone starts empty, whatever a deleted one left behind.
      var facts = target ? store.getFacts(id) : {}, earned = target ? store.getEarned(id) : {}, sessions = target ? store.getSessions(id) : [];
      if (!target) list.push(p);
      else if (target.id !== p.id && !Object.keys(facts).length && !sessions.length) {
        // Named on the new phone and never played: take the old look and setup.
        var next = {};
        Object.keys(target).forEach(function (k) { next[k] = target[k]; });
        ['color', 'cfg', 'start'].forEach(function (k) { if (p[k] !== undefined) next[k] = p[k]; });
        list[list.indexOf(target)] = next;
      }
      var merged = K.importProfile({
        schema: K.SCHEMA, skill: K.FRAMEWORK.id,
        facts: parse(data, S.KEYS.facts(p.id)), earned: parse(data, S.KEYS.earned(p.id))
      }, facts, earned, now);
      writes[S.KEYS.facts(id)] = JSON.stringify(merged.stats);
      // Stars the restored facts already earn are banked quietly, same as an import.
      writes[S.KEYS.earned(id)] = JSON.stringify(K.updateEarned(merged.earned, merged.stats, now).earned);
      writes[S.KEYS.sessions(id)] = JSON.stringify(mergeSessions(sessions, parse(data, S.KEYS.sessions(p.id))));
      players.push({ name: target ? target.name : p.name, isNew: !target });
    });

    var active = mine.active || idMap['$' + theirs.active] || list[0].id;
    writes[S.KEYS.profiles] = JSON.stringify({ active: active, list: list });
    // Sound and vibration stay this phone's own choice once it has made one.
    var prefs = parse(data, S.KEYS.prefs);
    if (storage.getItem(S.KEYS.prefs) == null && isObj(prefs)) writes[S.KEYS.prefs] = JSON.stringify(prefs);
    return { writes: writes, players: players };
  }

  function putBack(storage, prior, keys) {
    var clean = true;
    keys.forEach(function (k) {
      try { if (prior[k] == null) storage.removeItem(k); else storage.setItem(k, prior[k]); } catch (e) { clean = false; }
    });
    return clean;
  }

  // Merge a backup in, all or nothing. Returns { players, undo: fn -> bool };
  // throws an Error whose message is ready to show.
  function restore(storage, payload, now) {
    var why = problem(payload);
    if (why) throw new Error(why);
    var p = plan(storage, payload.data, now), keys = Object.keys(p.writes), prior = {}, done = [];
    keys.forEach(function (k) { prior[k] = storage.getItem(k); });
    try {
      keys.forEach(function (k) { storage.setItem(k, p.writes[k]); done.unshift(k); });
    } catch (e) {
      // Newest write first: undoing it frees the room the earlier values need.
      throw new Error(putBack(storage, prior, done) ? 'Not enough space here. Nothing was changed' : 'Not enough space here. Some progress may be mixed');
    }
    return { players: p.players, undo: function () { return putBack(storage, prior, keys); } };
  }

  var api = {
    LAST_KEY: LAST_KEY, collect: collect, snapshot: snapshot, fileName: fileName,
    problem: problem, plan: plan, restore: restore
  };
  if (root) root.MathBackup = api;
  if (node) module.exports = api;
})(typeof window !== 'undefined' ? window : null);
