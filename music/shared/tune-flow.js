/* =====================================================================
 * tune-flow.js  -  Guided Tune state machine (pure, DOM-free, deterministic)
 * ---------------------------------------------------------------------
 * The LOOP behind guided tuning, with no mic, no DOM, no clock of its own:
 *
 *     Start -> lowest string -> approach from flat -> sustained arrival
 *           -> landed -> the NEXT string is heard -> ... -> done
 *
 * tuner.js owns the audio (detectPitchNear, drone) and the pixels; THIS
 * file owns the decision "where are we in the loop", so the whole flow is
 * provable in Node. The caller feeds one detector frame at a time:
 *
 *     var flow = TuneFlow.create({ strings: [{ n, l, f }, ...] });
 *     flow.start();                       // target = strings[0]
 *     flow.feed(cents, nowMs);            // cents vs the CURRENT target, or
 *                                         // null for an unvoiced frame
 *     flow.feed(cents, nowMs, nextCents); // + the same frame read against
 *                                         // state().next (null = not heard)
 *     flow.on('landed', function (ev, st) { ... });
 *
 * Contract (the operator's stated model of tuning: approach from flat):
 *   - phases: 'idle' | 'approach' | 'arriving' | 'landed' | 'done'
 *   - hints:  'sharp' at >= sharpCents (+3), 'flat' at <= flatCents (-4),
 *             else 'near' - the same thresholds as tuner.js tuneHint.
 *   - smoothing lives HERE: a 5-frame median of voiced frames, then an EMA
 *     keyed to distance from target (fast attack far out, heavy damping
 *     when honing). A frame > 40 c from the running median is a glitch and
 *     is ignored unless 4 consecutive glitch frames agree, then adopted.
 *     start()/retarget() reset the window and EMA so the first voiced
 *     frame snaps (no lag on a new target).
 *   - arrival must be SUSTAINED and VOICED: smoothed |cents| <= inTuneCents
 *     enters 'arriving'; staying inside the zone for holdMs lands it; a
 *     voiced frame outside the zone, or an unvoiced gap longer than gapMs,
 *     drops back to 'approach'. Sharp frames never count toward arrival -
 *     overshoot is a normal approach state, never an error, never an
 *     advance.
 *   - ADVANCE IS DRIVEN BY THE PLAYER. A landed string stays the target,
 *     its needle live, until the next undone string is HEARD for nextMs:
 *     its pitch is at most nextSharpCents (one step) above that string, any
 *     amount below it, and clearly not the landed string (apart()). "Next"
 *     is by order, not by pitch: a ukulele goes G down to C. Playing the
 *     next string counts from the moment the current one has SETTLED in the
 *     zone (settleMs), so a short pluck never has to wait for the landing.
 *   - two things still run on celebrateMs: the last string (-> 'done') and
 *     a next string tuned to the same note, which no pitch can tell apart.
 *   - a landed string that is then pulled out of tune (a steady read past
 *     reopenCents for reopenMs) reopens: 'approach' again, its check gone.
 *   - the HOLD ACCUMULATES: voiced in-zone time adds up across brief dips
 *     (a pluck decaying, a flat-side wobble of < wobbleCents); only a pause
 *     longer than gapMs, a sharp read, or a real departure resets it.
 *   - the RATCHET: the peg is the controller. A read moving UP shows at
 *     once; a read going flatter must persist dropFrames frames by
 *     dropCents before the needle drops (flat side only).
 *   - ALL time comes from the nowMs argument. No Date.now, no timers.
 *   - state() returns a fresh plain object every call.
 *
 * Events (handler gets the payload, then flow.state()):
 *   'retarget' { index, target }      'landed' { index, target, nowMs }
 *   'advance'  { index, target }      'done'   { nowMs }
 *   'reopen'   { index, target }      (a landed string went out of tune)
 * ===================================================================== */
(function (global) {
  'use strict';

  var DEFAULTS = {
    holdMs: 250,        // VOICED in-zone time that must ACCUMULATE before a string lands
    settleMs: 120,      // in-zone time after which playing the next string also counts as landing this one
    celebrateMs: 700,   // how long the last string shows 'landed' before 'done'
    inTuneCents: 3,     // |cents| <= this is "in the zone" for arrival
    wobbleCents: 2,     // out of the zone by less than this PAUSES the hold instead of resetting it
    sharpCents: 3,      // >= this reads 'sharp' (overshoot - back off, come up)
    flatCents: -4,      // <= this reads 'flat' (keep coming up - the good direction)
    gapMs: 700,         // a pause (unvoiced, or a small wobble) longer than this resets the hold
    medianFrames: 5,    // shorter than tuner.js's 8: guided mode tracks a moving peg
    honeK: 0.07,        // EMA coefficient when honing (|cents| <= 5)
    midK: 0.16,         // ... closing in (5 < |cents| <= 15)
    farK: 0.35,         // ... far off (fast attack)
    dropCents: 1.5,     // RATCHET: a flatter read must fall by at least this ...
    dropFrames: 6,      // ... for this many consecutive frames before the needle drops (0 = off)
    nextMs: 120,        // how long the next string must be heard before the loop moves to it
    nextSharpCents: 200, // the next string may be up to one step sharp and still be recognised
    reopenCents: 8,     // a landed string reading further out than this ...
    reopenMs: 700       // ... for this long is out of tune again
  };
  var NEXT_GAP_MS = 80;    // a dropout longer than this restarts the next-string count
  var APART_CENTS = 120;   // a pitch this far from the landed string is another string
  var REOPEN_MAX = 60;     // ... and one further out than this never reopens the landed string
  var SAME_CENTS = 50;     // neighbours closer than this cannot be told apart by pitch
  var GLITCH_CENTS = 40;   // a frame this far from the running median is a blip
  var GLITCH_ADOPT = 4;    // ... unless this many consecutive blips agree
  function median(arr) {
    var s = arr.slice().sort(function (a, b) { return a - b; }), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // Same thresholds as tuner.js tuneHint: tight on the sharp side, a little
  // room on the flat side, because you land coming UP from flat.
  function hintFor(cents, opts) {
    if (cents === null) return null;
    if (cents >= opts.sharpCents) return 'sharp';
    if (cents <= opts.flatCents) return 'flat';
    return 'near';
  }

  // EMA coefficient by distance from target (mirrors tuner.js micLoop):
  // far off -> track quickly (fast attack); closing in -> moderate;
  // honing (<= 5 c) -> heavy damping so the read sits dead still.
  function emaK(acents, o) {
    if (acents > 15) return o.farK;
    if (acents > 5) return o.midK;
    return o.honeK;
  }

  function create(opts) {
    opts = opts || {};
    if (!opts.strings || !opts.strings.length) throw new Error('TuneFlow.create: opts.strings is required');
    var strings = opts.strings.slice();
    var o = {};
    for (var key in DEFAULTS) o[key] = (opts[key] == null) ? DEFAULTS[key] : opts[key];

    var phase = 'idle', index = 0, target = null;
    var progress = strings.map(function () { return false; });
    var listeners = {};

    // smoothing state. `ema` tracks the signal; `shown` is what the user sees -
    // the RATCHET: the peg is the controller, so a read that goes UP (toward
    // the post) shows at once, a read that goes FLATTER must persist for
    // dropFrames frames by dropCents before the needle follows it down.
    var window = [], glitchRun = [], ema = null, shown = null, dropRun = 0, raw = null;
    // timing state (all in the caller's nowMs)
    var holdAcc = 0, lastInZoneAt = null, lastVoicedAt = null, landedAt = null, lastNow = null;
    // settled = this string's last voiced read was in the zone long enough to
    // count as tuned if the next string is played now. It survives silence.
    var settled = false, nextSince = null, nextHeardAt = null, outSince = null;

    function emit(name, payload) {
      var fns = (listeners[name] || []).slice();
      for (var i = 0; i < fns.length; i++) fns[i](payload, state());
    }

    function resetSmoothing() { window = []; glitchRun = []; ema = null; shown = null; dropRun = 0; raw = null; }
    function clearTimers() { holdAcc = 0; lastInZoneAt = null; lastVoicedAt = null; landedAt = null; settled = false; nextSince = null; nextHeardAt = null; outSince = null; }
    function resetHold() { phase = 'approach'; holdAcc = 0; lastInZoneAt = null; }

    // Push one voiced frame through median + glitch gate + EMA. Returns the
    // new smoothed cents.
    function smooth(cents) {
      if (window.length) {
        var ref = median(window);
        if (Math.abs(cents - ref) > GLITCH_CENTS) {
          // A blip must not yank the read. But if the deviation PERSISTS and
          // the blips agree with each other, it is a real move - adopt it.
          if (glitchRun.length && Math.abs(cents - glitchRun[glitchRun.length - 1]) > GLITCH_CENTS) glitchRun = [];
          glitchRun.push(cents);
          if (glitchRun.length >= GLITCH_ADOPT) { window = [cents]; glitchRun = []; }
          else return shown;
        } else {
          glitchRun = [];
          window.push(cents); while (window.length > o.medianFrames) window.shift();
        }
      } else {
        window = [cents];
      }
      var med = median(window);
      if (ema === null) ema = med;                    // first voiced frame snaps
      else ema += (med - ema) * emaK(Math.abs(med), o);
      // the ratchet (flat side only - on the sharp side a drop is the way home)
      if (shown === null || o.dropFrames <= 0 || shown >= o.sharpCents || ema >= shown - o.dropCents) { shown = ema; dropRun = 0; }
      else if (++dropRun >= o.dropFrames) { shown = ema; dropRun = 0; }
      return shown;
    }

    function holdProgress() {
      if (phase === 'landed') return 1;
      if (phase !== 'arriving') return 0;
      return Math.max(0, Math.min(1, holdAcc / o.holdMs));
    }

    function state() {
      return {
        phase: phase,
        index: index,
        target: target,
        cents: shown,
        rawCents: raw,
        hint: hintFor(shown, o),
        progress: progress.slice(),
        holdProgress: holdProgress(),
        landedAt: phase === 'landed' ? landedAt : null,
        settled: settled,
        next: nextInfo()
      };
    }

    // Point the flow at string i: phase 'approach', fresh smoothing, timers
    // cleared. Emits nothing - callers emit ('advance' must precede the
    // 'retarget' on the auto-advance path).
    function moveTo(i) {
      index = i;
      target = strings[i];
      phase = 'approach';
      resetSmoothing();
      clearTimers();
    }
    function goTo(i) {
      moveTo(i);
      emit('retarget', { index: index, target: target });
    }

    function nextUndone(from) {
      for (var step = 1; step <= strings.length; step++) {
        var i = (from + step) % strings.length;
        if (!progress[i]) return i;
      }
      return -1;
    }

    function nextInfo() {
      if (phase === 'idle' || phase === 'done') return null;
      var i = nextUndone(index);
      return i < 0 || i === index ? null : { index: i, target: strings[i] };
    }
    function gapTo(i) { return 1200 * Math.log2(strings[i].f / target.f); }
    // Is a pitch `nextCents` off string i clearly NOT the current string? The
    // margin shrinks for neighbours a whole step apart, which have no room for it.
    function apart(i, nextCents) {
      var gap = gapTo(i);
      return Math.abs(gap + nextCents) >= Math.min(APART_CENTS, Math.abs(gap) * 0.45);
    }
    // One frame of listening for the next string; true once it has been heard
    // for nextMs.
    function heardNext(i, nextCents, nowMs) {
      var ok = typeof nextCents === 'number' && isFinite(nextCents) && nextCents <= o.nextSharpCents && apart(i, nextCents);
      if (ok) {
        if (nextSince === null || nowMs - nextHeardAt > NEXT_GAP_MS) nextSince = nowMs;
        nextHeardAt = nowMs;
        return nowMs - nextSince >= o.nextMs;
      }
      return false;
    }
    function land(nowMs) {
      phase = 'landed'; landedAt = nowMs; progress[index] = true;
      emit('landed', { index: index, target: target, nowMs: nowMs });
    }
    function advanceTo(i) {
      moveTo(i);
      emit('advance', { index: index, target: target });
      emit('retarget', { index: index, target: target });
    }

    function start(i) {
      if (i == null) i = 0;
      if (i < 0 || i >= strings.length) return;
      if (phase === 'idle' || phase === 'done') progress = strings.map(function () { return false; });
      goTo(i);
    }

    function retarget(i) {
      if (phase === 'done') return;
      if (i == null || i < 0 || i >= strings.length) return;
      goTo(i);   // from 'landed' no 'advance' fires
    }

    function stop() {
      phase = 'idle';
      resetSmoothing();
      clearTimers();
      lastNow = null;
    }

    function feed(cents, nowMs, nextCents) {
      if (phase === 'idle' || phase === 'done') return state();
      lastNow = nowMs;
      var voiced = typeof cents === 'number' && isFinite(cents);
      var nx = nextUndone(index);

      // the player moved on: the next string is sounding
      if ((phase === 'landed' || settled) && nx >= 0 && nx !== index && heardNext(nx, nextCents, nowMs)) {
        if (phase !== 'landed') land(nowMs);
        advanceTo(nx);
        return state();
      }
      // While it is being recognised its pitch must not count against this string.
      if (nextHeardAt === nowMs) return state();

      if (phase === 'landed') {
        if (nx < 0) {
          if (nowMs - landedAt >= o.celebrateMs) { phase = 'done'; clearTimers(); emit('done', { nowMs: nowMs }); }
          return state();
        }
        if (Math.abs(gapTo(nx)) < SAME_CENTS) {
          if (nowMs - landedAt >= o.celebrateMs) advanceTo(nx);
          return state();
        }
        // The needle stays live. A read this far off is another string.
        if (voiced && Math.abs(cents) <= REOPEN_MAX) {
          raw = cents;
          if (Math.abs(smooth(cents)) <= o.reopenCents) outSince = null;
          else if (outSince === null) outSince = nowMs;
          else if (nowMs - outSince >= o.reopenMs) {
            progress[index] = false; phase = 'approach'; clearTimers();
            emit('reopen', { index: index, target: target });
          }
        } else if (outSince !== null && !voiced) outSince = null;
        return state();
      }

      if (voiced) {
        raw = cents;
        lastVoicedAt = nowMs;
        var sm = smooth(cents);
        var a = Math.abs(sm), inZone = a <= o.inTuneCents;
        // a small flat-side wobble just outside the zone PAUSES the hold; a
        // sharp read or a real departure resets it
        var wobble = !inZone && sm < 0 && a <= o.inTuneCents + o.wobbleCents;
        if (inZone) {
          if (lastInZoneAt !== null && nowMs - lastInZoneAt <= o.gapMs) holdAcc += nowMs - lastInZoneAt;
          lastInZoneAt = nowMs;
          if (holdAcc >= o.settleMs) settled = true;
          phase = 'arriving';
          if (holdAcc >= o.holdMs) land(nowMs);
        } else if (wobble) {
          if (lastInZoneAt !== null && nowMs - lastInZoneAt > o.gapMs) { resetHold(); settled = false; }
        } else {
          resetHold(); settled = false;                        // drifted out / overshot - re-approach
        }
      } else if (phase === 'arriving' && lastInZoneAt !== null && nowMs - lastInZoneAt > o.gapMs) {
        resetHold();                                           // the string died out - not sustained
      }
      return state();
    }

    function on(name, fn) {
      if (!listeners[name]) listeners[name] = [];
      listeners[name].push(fn);
      return function () {
        var arr = listeners[name] || [], i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      };
    }

    return { start: start, feed: feed, retarget: retarget, stop: stop, state: state, on: on };
  }

  var TuneFlow = { create: create, DEFAULTS: DEFAULTS };
  global.TuneFlow = TuneFlow;
  if (typeof module !== 'undefined' && module.exports) module.exports = TuneFlow;

})(typeof window !== 'undefined' ? window : this);
