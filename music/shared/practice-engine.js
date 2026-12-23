/* =====================================================================
 * practice-engine.js  -  the Practice tab's memory: which item comes next,
 * what a round added up to, and what survives to the next visit.
 * ---------------------------------------------------------------------
 * PURE. No DOM, no audio, no Date.now() and no Math.random() of its own:
 * the caller injects `rng` (0 <= x < 1) and `now` (ms), so a seeded test
 * replays a session exactly. Exposes window.PracticeEngine and is
 * require()-able in Node (test/practice-engine.test.js).
 *
 * THE RULE THE OWNER PICKED: show only the round result and which items
 * get mixed up, and quietly repeat those more often. So there are no
 * levels, bars or streaks in here - only three small mechanisms:
 *
 *   1. A RETURN TRIP for a miss. A missed item comes back 2-3 questions
 *      later, then 5-6 questions after it is answered right, then it
 *      rejoins the pool. Short gaps first, widening - the spacing effect,
 *      inside one sitting.
 *   2. WEIGHTS for everything else. Each item carries a strength 0..4
 *      (right +1, wrong -2). Weak items are drawn more often, strong ones
 *      less, never-seen ones in between.
 *   3. TWO GUARDS. No item repeats back to back (`minGap`), and no item
 *      waits longer than `staleAfter` questions, however badly the rest of
 *      the round is going. The stale guard runs FIRST so a pile of return
 *      trips cannot starve the rest of the pool.
 *
 * Recognition drills where the item IS the answer (Hear the mode) pass
 * minGap 0: "never the same twice running" would leak the answer. They get
 * `maxRun` instead - at most that many of one item in a row.
 *
 * Storage: ONE additive key, `music.practice.v1`, under the already-owned
 * `music.` prefix, so backup.js carries it with no schema bump. Every read
 * goes through sanitize(): a corrupt or foreign value reads as empty.
 *
 *   PracticeEngine.create(opts) -> scheduler
 *     opts: { items:[id], stats:{id:[right,wrong,strength,lastMs]},
 *             rng, now, minGap=1, maxRun=2, staleAfter }
 *     .next()            -> id | null
 *     .answer(id, kind)  -> kind: 'right' | 'wrong' | 'helped'
 *     .stats()           -> the stats map, ready to persist
 *   PracticeEngine.session() -> round tally
 *     .record({ ok, helped, asked, given, key })
 *     .summary() -> { asked, right, wrong, helped, mixups:[{asked,given,n}] }
 *   PracticeEngine.load(store) / save(state, store) / sanitize(raw)
 *   PracticeEngine.noteMix(drillState, key, asked, given, ok, nowMs)
 *   PracticeEngine.topMix(drillState, prefix) -> { asked, given, n } | null
 * ===================================================================== */
(function (root) {
  'use strict';

  var KEY = 'music.practice.v1';
  var DRILLS = ['find', 'mode', 'build'];
  var LEVELS = ['beginner', 'intermediate', 'advanced'];
  var MAX_STRENGTH = 4;
  // Draw weight by strength; index 5 is "never seen at all". A weak item is
  // about nine times as likely as a solid one - enough to feel, not enough
  // to turn the round into the same three questions.
  var WEIGHT = [6, 4, 2, 1.2, 0.7, 3];
  var MAX_ITEMS = 400;   // per drill, oldest dropped first
  var MAX_MIX = 12;      // remembered mix-up pairs per drill

  function num(v, d) { return (typeof v === 'number' && isFinite(v)) ? v : d; }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  /* ---------------- scheduler ---------------- */
  function create(opts) {
    opts = opts || {};
    var items = (opts.items || []).slice();
    var rng = typeof opts.rng === 'function' ? opts.rng : function () { return 0.5; };
    var now = typeof opts.now === 'function' ? opts.now : function () { return 0; };
    var n = items.length;
    var minGap = Math.max(0, Math.floor(num(opts.minGap, 1)));
    var maxRun = Math.max(1, Math.floor(num(opts.maxRun, 2)));
    var staleAfter = Math.max(8, Math.floor(num(opts.staleAfter, n * 3)));
    var src = opts.stats || {};
    // per-item working state. `st` = strength, `seen` = question index it was
    // last drawn at in THIS sitting (-1 = not yet), `due`/`stage` = the return
    // trip after a miss.
    var S = Object.create(null);
    items.forEach(function (id) {
      var a = has(src, id) && Array.isArray(src[id]) ? src[id] : null;
      var r = a ? Math.max(0, Math.floor(num(a[0], 0))) : 0;
      var w = a ? Math.max(0, Math.floor(num(a[1], 0))) : 0;
      S[id] = {
        r: r, w: w,
        st: a ? Math.max(0, Math.min(MAX_STRENGTH, Math.floor(num(a[2], 0)))) : 0,
        t: a ? num(a[3], 0) : 0,
        fresh: (r + w) === 0, seen: -1, due: null, stage: 0
      };
    });
    var q = 0;            // index of the NEXT question to draw
    var recent = [];      // ids drawn, newest last

    function blocked(id) {
      if (n < 2) return false;
      if (minGap > 0) {
        var gap = Math.min(minGap, n - 1);
        for (var i = 0; i < gap && i < recent.length; i++) if (recent[recent.length - 1 - i] === id) return true;
        return false;
      }
      // repeats allowed, a long run is not
      if (recent.length < maxRun) return false;
      for (var k = 0; k < maxRun; k++) if (recent[recent.length - 1 - k] !== id) return false;
      return true;
    }
    function age(id) { return q - S[id].seen; }   // unseen: q + 1

    function next() {
      if (!n) return null;
      var eligible = items.filter(function (id) { return !blocked(id); });
      if (!eligible.length) eligible = items.slice();
      var pick = null, i, id;
      // 1. nobody waits forever: the longest-waiting item past the bound wins
      var oldest = null;
      for (i = 0; i < eligible.length; i++) {
        id = eligible[i];
        if (age(id) > staleAfter && (oldest === null || age(id) > age(oldest))) oldest = id;
      }
      if (oldest !== null) pick = oldest;
      // 2. a return trip that has come due (earliest first)
      if (pick === null) {
        var dueId = null;
        for (i = 0; i < eligible.length; i++) {
          id = eligible[i];
          if (S[id].due !== null && S[id].due <= q && (dueId === null || S[id].due < S[dueId].due)) dueId = id;
        }
        if (dueId !== null) pick = dueId;
      }
      // 3. weighted draw
      if (pick === null) {
        var total = 0, ws = [];
        for (i = 0; i < eligible.length; i++) {
          id = eligible[i];
          var base = S[id].fresh ? WEIGHT[5] : WEIGHT[S[id].st];
          var w = base * (1 + Math.min(age(id), 3 * n) / Math.max(1, n));
          ws.push(w); total += w;
        }
        var x = Math.max(0, Math.min(0.999999, +rng() || 0)) * total;
        pick = eligible[eligible.length - 1];
        for (i = 0; i < eligible.length; i++) { x -= ws[i]; if (x < 0) { pick = eligible[i]; break; } }
      }
      S[pick].seen = q;
      recent.push(pick); if (recent.length > 8) recent.shift();
      q++;
      return pick;
    }

    // kind: 'right' | 'wrong' | 'helped'. 'helped' = got there after asking to
    // be shown: it schedules like a miss (it comes back) but is nobody's mix-up.
    function answer(id, kind) {
      var s = S[id]; if (!s) return;
      s.fresh = false; s.t = now();
      var jitter = Math.floor(Math.max(0, Math.min(0.999999, +rng() || 0)) * 2);
      if (kind === 'right') {
        s.r++; s.st = Math.min(MAX_STRENGTH, s.st + 1);
        if (s.stage === 1) { s.stage = 2; s.due = q + 4 + jitter; }   // 5-6 questions on
        else { s.stage = 0; s.due = null; }
      } else {
        s.w++; s.st = Math.max(0, s.st - 2);
        s.stage = 1; s.due = q + 1 + jitter;                          // 2-3 questions on
      }
    }

    function stats() {
      var out = {};
      items.forEach(function (id) { var s = S[id]; if (s.r + s.w > 0) out[id] = [s.r, s.w, s.st, s.t]; });
      return out;
    }

    return { next: next, answer: answer, stats: stats, _peek: function (id) { return S[id]; }, _q: function () { return q; } };
  }

  /* ---------------- one round ---------------- */
  function session() {
    var t = { asked: 0, right: 0, wrong: 0, helped: 0 }, mix = Object.create(null), order = [];
    return {
      // r: { ok, helped, asked, given, key }. A mix-up is counted only for a
      // real wrong answer that named something - never for "show me".
      record: function (r) {
        r = r || {};
        t.asked++;
        if (r.helped) t.helped++;
        else if (r.ok) t.right++;
        else {
          t.wrong++;
          if (r.asked && r.given) {
            var k = r.key || (r.asked + '>' + r.given);
            if (!mix[k]) { mix[k] = { asked: String(r.asked), given: String(r.given), n: 0 }; order.push(k); }
            mix[k].n++;
          }
        }
      },
      summary: function () {
        var list = order.map(function (k) { return mix[k]; });
        list.sort(function (a, b) { return b.n - a.n; });   // stable: first-missed first on ties
        return { asked: t.asked, right: t.right, wrong: t.wrong, helped: t.helped, mixups: list };
      }
    };
  }

  /* ---------------- persisted state ---------------- */
  function emptyDrill() { return { items: {}, mix: {} }; }
  function empty() {
    var d = {};
    DRILLS.forEach(function (k) { d[k] = emptyDrill(); });
    return { v: 1, level: null, mic: null, drills: d };
  }
  // Anything can be in storage: an older build, a newer build, a hand edit, a
  // restored backup from another device. Keep what is well-formed, drop the rest.
  function sanitize(raw) {
    var out = empty();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    if (LEVELS.indexOf(raw.level) >= 0) out.level = raw.level;
    if (raw.mic === 'off') out.mic = 'off';
    var ds = (raw.drills && typeof raw.drills === 'object' && !Array.isArray(raw.drills)) ? raw.drills : {};
    DRILLS.forEach(function (k) {
      var d = has(ds, k) ? ds[k] : null;
      if (!d || typeof d !== 'object' || Array.isArray(d)) return;
      var its = (d.items && typeof d.items === 'object' && !Array.isArray(d.items)) ? d.items : {};
      Object.keys(its).forEach(function (id) {
        var a = its[id];
        if (!Array.isArray(a) || a.length < 3) return;
        var r = num(a[0], -1), w = num(a[1], -1), s = num(a[2], -1);
        if (r < 0 || w < 0 || s < 0) return;
        out.drills[k].items[id] = [Math.floor(r), Math.floor(w), Math.min(MAX_STRENGTH, Math.floor(s)), num(a[3], 0)];
      });
      var mx = (d.mix && typeof d.mix === 'object' && !Array.isArray(d.mix)) ? d.mix : {};
      Object.keys(mx).forEach(function (key) {
        var m = mx[key];
        if (!Array.isArray(m) || m.length < 4) return;
        if (!(num(m[0], 0) > 0) || typeof m[2] !== 'string' || typeof m[3] !== 'string' || !m[2] || !m[3]) return;
        out.drills[k].mix[key] = [Math.floor(m[0]), num(m[1], 0), m[2].slice(0, 60), m[3].slice(0, 60)];
      });
      prune(out.drills[k]);
    });
    return out;
  }
  function prune(d) {
    var ids = Object.keys(d.items);
    if (ids.length > MAX_ITEMS) {
      ids.sort(function (a, b) { return d.items[a][3] - d.items[b][3]; });
      ids.slice(0, ids.length - MAX_ITEMS).forEach(function (id) { delete d.items[id]; });
    }
    var ks = Object.keys(d.mix);
    if (ks.length > MAX_MIX) {
      ks.sort(function (a, b) { return d.mix[a][1] - d.mix[b][1]; });
      ks.slice(0, ks.length - MAX_MIX).forEach(function (k) { delete d.mix[k]; });
    }
  }
  function defaultStore() {
    try { if (typeof localStorage !== 'undefined' && localStorage) return localStorage; } catch (e) { /* blocked */ }
    return null;
  }
  function load(store) {
    store = store || defaultStore();
    if (!store) return empty();
    try { return sanitize(JSON.parse(store.getItem(KEY) || 'null')); } catch (e) { return empty(); }
  }
  function save(state, store) {
    store = store || defaultStore();
    if (!store) return false;
    try { store.setItem(KEY, JSON.stringify(sanitize(state))); return true; } catch (e) { return false; }
  }

  // The remembered mix-ups behind the home card's one quiet line. A wrong
  // answer adds to its pair; a right answer for the same question wears every
  // pair for that question down by one, so the line goes away once it is learned.
  // `key` is "<askedId>><givenId>"; the asked half is everything before the '>'.
  function noteMix(d, key, asked, given, ok, nowMs) {
    if (!d || !d.mix) return;
    if (ok) {
      var head = String(key).split('>')[0] + '>';
      Object.keys(d.mix).forEach(function (k) {
        if (k.indexOf(head) !== 0) return;
        d.mix[k][0]--; if (d.mix[k][0] <= 0) delete d.mix[k];
      });
      return;
    }
    if (!asked || !given) return;
    var m = d.mix[key];
    if (m) { m[0]++; m[1] = num(nowMs, 0); } else d.mix[key] = [1, num(nowMs, 0), String(asked).slice(0, 60), String(given).slice(0, 60)];
    prune(d);
  }
  // Most-missed pair (ties: most recent). `prefix` narrows to one instrument.
  function topMix(d, prefix) {
    if (!d || !d.mix) return null;
    var best = null;
    Object.keys(d.mix).forEach(function (k) {
      if (prefix && k.indexOf(prefix) !== 0) return;
      var m = d.mix[k];
      if (!best || m[0] > best[0] || (m[0] === best[0] && m[1] > best[1])) best = m;
    });
    return best ? { n: best[0], asked: best[2], given: best[3] } : null;
  }

  var API = {
    KEY: KEY, DRILLS: DRILLS, LEVELS: LEVELS,
    create: create, session: session,
    empty: empty, sanitize: sanitize, load: load, save: save,
    noteMix: noteMix, topMix: topMix
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (root) root.PracticeEngine = API;

})(typeof window !== 'undefined' ? window : this);
