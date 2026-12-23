/* =====================================================================
 * note-listener.js  -  "which note did they just play?" for the Practice
 * tab's Find the note drill. Pure state machine over audio frames.
 * ---------------------------------------------------------------------
 * The Tune tab asks "how many cents from THIS string?" over and over. This
 * asks a different question, once per pluck: which NOTE was that. It reuses
 * the tuner's own detectors (injected as `dsp`, never copied) and adds only
 * the judgement around them. No DOM, no mic, no clock of its own: the caller
 * passes audio buffers and `nowMs`. Exposes window.NoteListener;
 * require()-able in Node (test/note-listener.test.js drives it with
 * synthesized plucks, noise and octave traps through the REAL detectors).
 *
 * THE RULE: PREFER NO ANSWER OVER A WRONG ANSWER. A missed pluck costs the
 * player one more pluck. A wrong mark they did not earn costs their trust.
 * So the bar for "wrong" is higher than the bar for "right":
 *
 *   right - the pitch class asked for, held steady for `rightMs`.
 *   wrong - some other note, held steady for `wrongMs` (over twice as
 *           long), every frame clear, and barely moving in pitch. A plucked
 *           string holds its pitch; a voice, a slide and room noise do not.
 *
 * And nothing is judged at all unless it began with an ATTACK:
 *
 *   deaf       a new question just appeared (or the app itself is making
 *              sound). Nothing is judged. The quietest level heard is
 *              remembered as the floor.
 *   waitAttack the level must jump clear of that floor. This is what stops
 *              the PREVIOUS note, still ringing, from answering the next
 *              question, and what makes the app's own sound harmless.
 *   listening  detectors run. Only frames that stay louder than what was
 *              ringing before the attack count, so a clap over a ringing
 *              string cannot hand the verdict to the old string.
 *   latched    one verdict was given. Silent until arm() is called again.
 *
 * TWO NOTES AT ONCE. If the last note is still clearly sounding when the new
 * one is plucked, the detectors (built for one note) can report the old note
 * or a phantom below both. So what was sounding before the attack is noted,
 * and while it matters only "the asked-for note" or "a note higher than the
 * old one" can earn a verdict. Everything else earns { type:'unclear' }, a
 * nudge to play it again, never a mark.
 *
 * WHAT IT CANNOT KNOW: which string was plucked. It reports a pitch. The
 * drill decides what that pitch earns (practice-theory.js checkFind).
 *
 *   NoteListener.create({ dsp, band:{fmin,fmax}, loMidi, hiMidi, ...knobs })
 *     .setTarget(midi|null)        the pitch asked for (null = no question)
 *     .arm(nowMs, deafMs)          new question: forget, then wait for an attack
 *     .hold(untilMs)               the app is playing sound until then
 *     .feedAudio(buf, sr, nowMs)   -> null | { type:'note', midi, hz, cents, heldMs, via }
 *                                          | { type:'unclear' }  (played, faded, no verdict)
 *     .state()                     -> 'deaf'|'hold'|'waitAttack'|'listening'|'latched'
 *     .level()                     -> last frame's loudness, 0..1 (for a level meter)
 *   NoteListener.bandFor(strings, maxFret) -> { fmin, fmax, loMidi, hiMidi }
 * ===================================================================== */
(function (root) {
  'use strict';

  var DEFAULTS = {
    rightMs: 110,        // steady time before the asked-for note counts
    wrongMs: 260,        // steady time before any other note counts
    clarityStart: 0.9,   // to begin a run (the tuner's own acquire gate)
    clarityKeep: 0.8,    // to stay in it
    clarityWrong: 0.9,   // the run's mean clarity needed for a "wrong" verdict
    wrongSpread: 25,     // cents the pitch may wander over a "wrong" run
    sameNote: 0.65,      // semitones a frame may sit from the run's note
    gapMs: 60,           // unvoiced time a run survives (a dropout, not a stop)
    attackRatio: 1.8,    // level must rise this far above the floor ...
    attackAbs: 0.015,    // ... and above this, to count as an attack
    keepRatio: 1.3,      // judged frames must stay this far above the old floor
    quietMs: 180,        // that long below it ends the listen
    floorRise: 0.3,      // the floor relaxes upward by this fraction per second
    minFrames: 3,
    nearCents: 50,       // known-target read counts within this of the target
    unclearFrames: 3,    // loud frames with no verdict before a fade reports 'unclear'
    unclearMs: 700,      // or this long still sounding with nothing settled
    ringAbs: 0.008,      // an older note this loud before the attack is "still ringing" ...
    ringShare: 0.2       // ... when it is at least this share of the new note's level
  };

  function midiFloat(hz) { return 69 + 12 * Math.log(hz / 440) / Math.LN2; }
  function hzOf(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }

  // The detector's search band for one instrument: its lowest open string to
  // its highest string at `maxFret`, with room either side. Tighter than the
  // tuner's (which keeps 9 semitones of flat headroom for a slack string):
  // nothing below the open strings is ever asked for here.
  function bandFor(strings, maxFret) {
    var lo = Infinity, hi = 0;
    (strings || []).forEach(function (s) { if (s.f < lo) lo = s.f; if (s.f > hi) hi = s.f; });
    if (!isFinite(lo) || !hi) return { fmin: 60, fmax: 1500, loMidi: 36, hiMidi: 96 };
    var top = hi * Math.pow(2, (maxFret || 12) / 12);
    return {
      fmin: lo * 0.9, fmax: Math.max(top * 1.6, 1400),
      loMidi: Math.round(midiFloat(lo)) - 1, hiMidi: Math.round(midiFloat(top)) + 13
    };
  }

  function create(opts) {
    opts = opts || {};
    var dsp = opts.dsp;
    var P = {}, k;
    for (k in DEFAULTS) P[k] = (opts[k] != null && isFinite(opts[k])) ? +opts[k] : DEFAULTS[k];
    var band = opts.band || { fmin: 60, fmax: 1500 };
    var loMidi = opts.loMidi != null ? opts.loMidi : (band.loMidi != null ? band.loMidi : 0);
    var hiMidi = opts.hiMidi != null ? opts.hiMidi : (band.hiMidi != null ? band.hiMidi : 127);

    var st = 'deaf', until = 0, floor = Infinity, keep = 0, lastT = null;
    var target = null, lastRms = 0, quietSince = null;
    var run = null;   // { midi, t0, last, frames, sumClar, lo, hi, cents:[] }
    var ringLog = [];          // what was sounding BEFORE the attack: [{ t, midi|null }]
    var ringMidi = null, floorAt = 0, peak = 0;
    var heard = 0, since = 0, told = false;   // the 'unclear' nudge: loud frames since the attack, when it began, said yet

    function setTarget(midi) { target = (midi == null || !isFinite(midi)) ? null : Math.round(midi); }
    function arm(nowMs, deafMs) {
      st = 'deaf'; until = nowMs + Math.max(0, deafMs || 0); floor = Infinity; run = null; quietSince = null; lastT = null;
      ringLog = [];
    }
    // While waiting for an attack, note what is already sounding. When the
    // new pluck lands on top of it the mic hears two notes at once, and a
    // one-note detector can then report the OLD note, or a phantom note below
    // both. Knowing what was there lets the verdict refuse those readings.
    function trackRing(buf, sr, rms, nowMs) {
      var m = null;
      if (rms >= P.ringAbs) {
        var f = dsp.detectPitch(buf, sr, band.fmin, band.fmax);
        if (f && f.freq > 0 && f.clarity >= P.clarityKeep) m = Math.round(midiFloat(f.freq));
      }
      ringLog.push({ t: nowMs, midi: m });
      if (ringLog.length > 16) ringLog.shift();
    }
    // The newest reading from at least 90 ms before the attack: later frames
    // already have the new pluck's first instants inside their window.
    function ringBefore(nowMs) {
      for (var i = ringLog.length - 1; i >= 0; i--) if (ringLog[i].t <= nowMs - 90) return ringLog[i].midi;
      return null;
    }
    function hold(untilMs) { st = 'hold'; until = untilMs; floor = Infinity; run = null; quietSince = null; }
    function isTargetPc(midi) { return target != null && ((midi - target) % 12 + 12) % 12 === 0; }

    // One frame's reading, or null when nothing clear is sounding.
    function read(buf, sr) {
      var free = dsp.detectPitch(buf, sr, band.fmin, band.fmax);
      var gate = run ? P.clarityKeep : P.clarityStart;
      var out = null;
      if (free && free.freq > 0 && free.clarity >= gate) {
        var mf = midiFloat(free.freq);
        if (mf >= loMidi - 0.5 && mf <= hiMidi + 0.5) out = { mf: mf, clarity: free.clarity, via: 'free' };
      }
      // The asked-for pitch gets a second, sharper look. detectPitchNear only
      // searches around ONE known frequency, so neither octave can fool it
      // (tuner.js). It can only ever confirm the target, never invent a miss.
      // And it is only consulted when the free detector heard nothing clear,
      // or heard the target's own pitch class in another octave. When the free
      // detector clearly names a DIFFERENT note, that reading stands: a note
      // that happens to be a harmonic of the target (two octaves and a seventh
      // up, say) also correlates at the target's period, and letting the near
      // read overrule it marked that wrong note right (measured: 4 of 1208).
      if (target != null && dsp.detectPitchNear && !(out && Math.round(out.mf) === target) && (!out || isTargetPc(Math.round(out.mf)))) {
        var fT = hzOf(target), near = dsp.detectPitchNear(buf, sr, fT);
        if (near && near.freq > 0 && near.clarity >= gate) {
          var c = 1200 * Math.log(near.freq / fT) / Math.LN2;
          if (Math.abs(c) <= P.nearCents) out = { mf: target + c / 100, clarity: near.clarity, via: 'near' };
        }
      }
      return out;
    }

    function feedAudio(buf, sr, nowMs) {
      var rms = dsp.rmsOf(buf);
      lastRms = rms;
      var dt = lastT == null ? 0 : Math.max(0, Math.min(250, nowMs - lastT)); lastT = nowMs;

      if (st === 'latched') return null;
      if (st === 'hold') {
        if (nowMs < until) return null;
        arm(nowMs, 150);              // the speaker has stopped: start clean
      }
      // the floor: the quietest level since arming, drifting up slowly so a
      // steady room hum becomes the floor instead of a permanent "attack"
      if (rms < floor) floor = rms; else if (isFinite(floor)) floor = Math.min(rms, floor * (1 + P.floorRise * dt / 1000));
      if (st === 'deaf') {
        if (nowMs < until) { trackRing(buf, sr, rms, nowMs); return null; }
        st = 'waitAttack';
      }
      if (st === 'waitAttack') {
        if (rms >= P.attackAbs && rms >= floor * P.attackRatio) {
          st = 'listening'; keep = Math.max(P.attackAbs * 0.8, floor * P.keepRatio); run = null; quietSince = null; heard = 0; since = nowMs; told = false;
          floorAt = isFinite(floor) ? floor : 0; ringMidi = ringBefore(nowMs); peak = rms;
        } else { trackRing(buf, sr, rms, nowMs); return null; }
      }
      if (rms > peak) peak = rms;
      // ---- listening ----
      if (rms < keep) {
        // what was attacked has faded back into what was already there
        if (quietSince == null) quietSince = nowMs;
        if (nowMs - quietSince > P.quietMs) {
          // Something was played and it faded with no verdict. Say so (once per
          // attack) so the screen can ask for a cleaner note instead of sitting
          // there as if nothing happened. Never a mark, only a nudge.
          var tell = heard >= P.unclearFrames && !told;
          st = 'waitAttack'; floor = rms; run = null; quietSince = null; heard = 0; told = false;
          return tell ? { type: 'unclear' } : null;
        }
        if (run && nowMs - run.last > P.gapMs) run = null;
        return null;
      }
      quietSince = null; heard++;
      var r = read(buf, sr);
      // still sounding after a long listen and nothing settled: nudge once
      if (!told && nowMs - since >= P.unclearMs) { told = true; return { type: 'unclear' }; }
      if (!r) { if (run && nowMs - run.last > P.gapMs) run = null; return null; }
      if (run && Math.abs(r.mf - run.midi) <= P.sameNote) {
        var c2 = (r.mf - run.midi) * 100;
        run.last = nowMs; run.frames++; run.sumClar += r.clarity; run.cents.push(c2);
        if (c2 < run.lo) run.lo = c2; if (c2 > run.hi) run.hi = c2;
        if (r.via === 'near') run.near++;
      } else {
        if (r.clarity < P.clarityStart) return null;
        var m0 = Math.round(r.mf), c0 = (r.mf - m0) * 100;
        run = { midi: m0, t0: nowMs, last: nowMs, frames: 1, sumClar: r.clarity, lo: c0, hi: c0, cents: [c0], near: r.via === 'near' ? 1 : 0 };
      }
      var held = run.last - run.t0, right = isTargetPc(run.midi);
      if (run.frames < P.minFrames) return null;
      if (right ? held < P.rightMs : held < P.wrongMs) return null;
      // Two notes at once (an older one was still clearly audible under this
      // pluck). Then only two readings can be believed:
      //   right - the asked-for note, unless it is merely the old note again
      //   wrong - a note HIGHER than the old one. Phantom readings from two
      //           notes sounding together always sit at or below both, so a
      //           higher reading has to be new sound. Anything else: no mark.
      var mix = floorAt >= P.ringAbs && floorAt >= peak * P.ringShare;
      if (mix) {
        if (right) { if (ringMidi != null && run.midi === ringMidi && ringMidi !== target) { run = null; return null; } }
        else if (!(ringMidi != null && run.midi > ringMidi)) { run = null; return null; }
      }
      if (!right) {
        // the higher bar: clear all the way through, and steady in pitch
        if (run.sumClar / run.frames < P.clarityWrong) return null;
        if (run.hi - run.lo > P.wrongSpread) { run = null; return null; }
      }
      var sorted = run.cents.slice().sort(function (a, b) { return a - b; });
      var med = sorted[sorted.length >> 1];
      var ev = { type: 'note', midi: run.midi, hz: hzOf(run.midi + med / 100), cents: med, heldMs: held, via: run.near * 2 > run.frames ? 'near' : 'free' };
      st = 'latched'; run = null;
      return ev;
    }

    return {
      setTarget: setTarget, arm: arm, hold: hold, feedAudio: feedAudio,
      state: function () { return st; },
      level: function () { return Math.max(0, Math.min(1, lastRms * 4)); },
      params: function () { var o = {}; for (var q in P) o[q] = P[q]; return o; }
    };
  }

  var API = { create: create, bandFor: bandFor, DEFAULTS: DEFAULTS, midiFloat: midiFloat, hzOf: hzOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (root) root.NoteListener = API;

})(typeof window !== 'undefined' ? window : this);
