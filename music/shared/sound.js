/* =====================================================================
 * sound.js  -  zero-dependency scale/mode audition. Global: Sound
 * ---------------------------------------------------------------------
 * Makes a scale/mode hummable: tap play, hear it loop at a slow hum-along
 * tempo, and drive a marker across the notes so eye and ear land on the same
 * note together.
 *
 * Public API:
 *   Sound.noteHz(pc, octave)                    - A440 equal-temperament Hz
 *                                                  for a pitch class + octave
 *   Sound.playScale(pcs, opts) -> { stop(), retarget(newPcs), setTempo(bpm) }
 *     - loop an octave-folded ascent of the given scale.
 *     opts: rootOctave (default 4), bpm (default 72), loop (default true),
 *           octaves (default 1) - how many octaves the ascent climbs before
 *                        the closing root. A continuous two-octave run passes
 *                        2; the default 1 keeps a single-octave hum.
 *           rootDwell (default 1) - a duration MULTIPLIER applied only to
 *                        notes that share the scale's root pitch class (the
 *                        start, and, at octaves>1, every subsequent octave-up
 *                        root along the ascent) - a musical "landing" pause on
 *                        the root. It is a longer note, not a rest, so the run
 *                        doesn't stutter. Ignored (behaves as 1) when <= 1.
 *           onNote(i)  - fires once per note, i indexes the FULL played
 *                        sequence (length = pcs.length*octaves + 1: the
 *                        ascent plus the closing root an octave up).
 *                        Consumers with a pcs.length-token notes/degrees
 *                        line map the marker back with `i % pcs.length` -
 *                        every root hit (start of each octave pass, and the
 *                        closing root) lands the marker back on token 0, no
 *                        extra DOM node needed. After a retarget(), i
 *                        resumes counting from 0 against the NEW pcs - map
 *                        against the CURRENTLY active scale's length, not a
 *                        value captured at playScale() call time.
 *           onStop()   - fires once when playback ends (stop() called, the
 *                        non-looping pass finished, or another playScale()
 *                        call preempted this one). retarget() never fires
 *                        onStop - the loop keeps running, just on new pcs.
 *     handle.retarget(newPcs) - swaps the sounding scale to newPcs at the
 *       NEXT note boundary (no click/gap: the note already in flight finishes
 *       naturally; only the tick AFTER it picks up the new sequence,
 *       restarting the ascent from newPcs's own root - i resets to 0, not
 *       wherever the old sequence had reached). Lets a scale-chip switch keep
 *       the audition PLAYING for a live A/B compare instead of
 *       stop-then-restart. A no-op (silently ignored, playback continues
 *       unchanged) if newPcs is empty/unresolvable, or if playback has already
 *       stopped.
 *     handle.setTempo(bpm) - queues a new tempo, applied at the SAME next-tick
 *       boundary retarget() uses (the note already in flight keeps its
 *       already-scheduled duration; only the FOLLOWING tick's own scheduling
 *       interval changes) - a tempo-control tap never clicks/gaps the
 *       currently-sounding note. A no-op (ignored, current tempo continues) if
 *       bpm isn't a finite number > 0, or after stop().
 *   Sound.playPhrase(events, opts) -> { stop() } - a short written-out
 *     phrase: events = [{ midi:[60,64,67], dur:0.5 }, ...], one after another,
 *     several pitches in one event sounding together. Scheduled whole on the
 *     AudioContext clock. opts.onEvent(i), opts.onStop(finished). Used by the
 *     Practice tab for the scale in Hear the mode (chords are strummed by the
 *     chord pack instead).
 *   Sound.stopAll()                              - stop whatever is playing,
 *     app-wide, without holding a handle (teardown safety net for a view
 *     that's going away).
 *
 * ONLY ONE PLAYBACK APP-WIDE: playScale() stops any prior active playback
 * (calling its onStop) before starting - so the Studio and Compose surfaces
 * never sound over each other; starting one always silences the other.
 *
 * THE SWAP SEAM: every oscillator this module ever creates goes through the
 * ONE internal voice(a, freq, when, dur) function below. A future provider
 * (string synthesis or sampled tones) replaces ONLY voice()'s body -
 * noteHz/playScale/schedulePass and every consumer (tracks.js, songbook.js)
 * stay untouched. Keep all timbre decisions there.
 *
 * OWN AudioContext (not shared with audio.js/tuner.js): each module owns a
 * private lazy AudioContext (audio.js's ChordAudio has one, tuner.js has a
 * SEPARATE one for reference tones plus its own mic-input context) - none are
 * exported for reuse. sound.js follows the same convention rather than
 * inventing a cross-module sharing seam.
 *
 * Test-only hooks (leading underscore): _buildNoteSequence, _schedulePass,
 * _schedulePhrase, _nextIndex, _ctxState. Real (non-test) consumers use only the public API
 * above.
 * ===================================================================== */
(function (global) {
  'use strict';

  var AC = null;
  function ctx() { if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)(); return AC; }

  function whenRunning(a, play) {
    if (a.state === 'running') { play(); return; }
    a.resume().then(play);
  }

  // A440 equal temperament. MIDI 69 = A4 = 440Hz; MIDI = 12*(octave+1) + pc.
  // pc wraps to 0-11 and folds any overflow/underflow into the octave, so
  // noteHz(12, 4) === noteHz(0, 5) and noteHz(-1, 4) === noteHz(11, 3).
  function noteHz(pc, octave) {
    var oct = typeof octave === 'number' ? octave : 4;
    var wrapped = ((pc % 12) + 12) % 12;
    oct += Math.floor(pc / 12);
    var midi = 12 * (oct + 1) + wrapped;
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  // Pure: turns a scale's pitch-class list (as circle.js returns it - NOT
  // guaranteed monotonically increasing; e.g. F# major's pcs run
  // 6,8,10,11,1,3,5 because pitch classes wrap at 12 while the scale keeps
  // ascending) into an octave-folded ASCENDING note sequence, then appends
  // the closing root one octave above wherever the ascent left off. Every
  // entry is { pc, octave }. Length is always pcs.length + 1 for a non-empty
  // input, [] for an empty one.
  //
  // `octaves` (default 1) repeats the ascent that many times before the
  // closing root - each pass continues climbing from wherever the previous
  // pass left off (the same prev/oct carry-forward the closing root uses,
  // generalized across N passes).
  function buildNoteSequence(pcsIn, rootOctave, octaves) {
    var rootOct = typeof rootOctave === 'number' ? rootOctave : 4;
    var passes = (typeof octaves === 'number' && octaves > 0) ? Math.floor(octaves) : 1;
    var pcs = (pcsIn || []).map(function (p) { return ((p % 12) + 12) % 12; });
    if (!pcs.length) return [];
    var notes = [], oct = rootOct, prev = null;
    for (var pass = 0; pass < passes; pass++) {
      pcs.forEach(function (pc) {
        if (prev !== null && pc <= prev) oct++;
        notes.push({ pc: pc, octave: oct });
        prev = pc;
      });
    }
    var rootPc = notes[0].pc;
    if (rootPc <= prev) oct++;
    notes.push({ pc: rootPc, octave: oct });
    return notes;
  }

  // Pure: the loop-wrap arithmetic for the live ticker below. Returns the
  // next index (0..len-1) when looping wraps past the end, or -1 to signal
  // "sequence complete, stop" for a non-looping pass.
  function nextIndex(i, len, loop) {
    var n = i + 1;
    if (n < len) return n;
    return loop ? 0 : -1;
  }

  // THE SWAP SEAM (see header). Triangle-wave oscillator, short linear
  // attack into an exponential decay - hummable, not harsh (no click at
  // note-on, no abrupt cutoff at note-off). `a` is any AudioContext-shaped
  // object (real-time AudioContext OR OfflineAudioContext) so the exact same
  // function renders live playback and the offline render-evidence test.
  function voice(a, freq, when, dur, peakIn) {
    var o = a.createOscillator(), g = a.createGain();
    o.type = 'triangle';
    o.frequency.value = freq;
    var peak = (typeof peakIn === 'number' && peakIn > 0) ? peakIn : 0.22;
    var attack = Math.min(0.03, dur * 0.3);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(peak, when + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    o.connect(g); g.connect(a.destination);
    o.start(when); o.stop(when + dur + 0.02);
    return { o: o, g: g };   // so a phrase can be released early (playPhrase)
  }

  // Schedules ONE pass of `notes` (an array of { pc, octave }, as returned by
  // buildNoteSequence) onto `a`, starting at `startAt` (seconds, `a`'s own
  // clock), each note lasting `noteDur` seconds with a short release gap so
  // consecutive notes don't blur together. Works for both a single note
  // ([n]) and a full pass (the whole array) - the live ticker below calls it
  // once per note; the OfflineAudioContext test calls it once for the whole
  // sequence, then renders. Returns the scheduled pass duration (seconds).
  function schedulePass(a, notes, startAt, noteDur) {
    notes.forEach(function (n, i) {
      voice(a, noteHz(n.pc, n.octave), startAt + i * noteDur, noteDur * 0.85);
    });
    return notes.length * noteDur;
  }

  // While the recorded band is on, its recordings take over from voice() (band-neck.js).
  function band() { var w = global; return w.BandUI && w.BandUI.recorded && w.BandUI.recorded() && w.BandNeck ? w.BandNeck : null; }

  // ---- app-wide "only one playback at a time" singleton ----
  var activePlayback = null;
  function stopAll() { if (activePlayback) activePlayback.stop(); }

  function playScale(pcsIn, opts) {
    opts = opts || {};
    var notes = buildNoteSequence(pcsIn, opts.rootOctave, opts.octaves);
    var onNote = typeof opts.onNote === 'function' ? opts.onNote : null;
    var onStop = typeof opts.onStop === 'function' ? opts.onStop : null;
    if (!notes.length) { if (onStop) onStop(); return { stop: function () {} }; }
    var bpm = opts.bpm || 72;
    var noteDur = 60 / bpm; // quarter-note pulse at a hummable (slow) tempo
    var loop = opts.loop !== false;
    // Duration multiplier for root-pitch-class hits only (see header). <= 1
    // (including the default/omitted case) means "no dwell" - uniform per-note
    // timing.
    var rootDwell = (typeof opts.rootDwell === 'number' && opts.rootDwell > 1) ? opts.rootDwell : 1;

    stopAll(); // starting a new audition always silences whatever else was sounding

    var rec = band(), a = rec ? null : ctx();
    var stopped = false;
    var timers = [];
    // A queued scale swap, applied at the NEXT step() tick rather than
    // immediately - the note already scheduled via schedulePass keeps sounding
    // to its natural end (no click/gap); only the boundary after it picks up
    // the new sequence, restarting at index 0 (the new scale's own root) per
    // the header's contract.
    var pendingNotes = null;
    // A queued tempo swap - same next-tick-boundary mechanics as pendingNotes
    // above: the in-flight note keeps the noteDur it was already scheduled
    // with; only step()'s OWN next setTimeout (below) picks up the new
    // interval.
    var pendingBpm = null;
    var handle = { stop: doStop, retarget: retarget, setTempo: setTempo };
    activePlayback = handle;

    function clearTimers() { timers.forEach(clearTimeout); timers.length = 0; }
    function doStop() {
      if (stopped) return;
      stopped = true;
      clearTimers();
      if (activePlayback === handle) activePlayback = null;
      if (rec) rec.hush('line', true);
      if (onStop) onStop();
      // polite audio citizen (matches audio.js/tuner.js convention): release
      // the device's audio focus shortly after the loop actually stops.
      setTimeout(function () { if (a && a.state === 'running') a.suspend(); }, 500);
    }
    function retarget(newPcsIn) {
      if (stopped) return;
      var newNotes = buildNoteSequence(newPcsIn, opts.rootOctave, opts.octaves);
      if (!newNotes.length) return; // unresolvable target - keep playing the current scale
      pendingNotes = newNotes;
    }
    // Queues a tempo change - applied at the next tick, same boundary as
    // retarget() above. Invalid (non-finite / <= 0) bpm is silently ignored,
    // mirroring retarget()'s "unresolvable target" no-op.
    function setTempo(newBpm) {
      if (stopped) return;
      if (typeof newBpm !== 'number' || !isFinite(newBpm) || newBpm <= 0) return;
      pendingBpm = newBpm;
    }
    function step(i) {
      if (stopped) return;
      if (pendingNotes) { notes = pendingNotes; pendingNotes = null; i = 0; }
      if (pendingBpm) { bpm = pendingBpm; noteDur = 60 / bpm; pendingBpm = null; }
      if (onNote) onNote(i);
      // F17: any note sharing the ACTIVE sequence's root pitch class (index 0
      // of whichever `notes` is current - the retarget swap above already
      // landed by this point) gets the dwell multiplier: the ascent's start,
      // every subsequent octave-up root (octaves>1), and the closing root.
      var isRootHit = rootDwell > 1 && notes[i] && notes[i].pc === notes[0].pc;
      var thisDur = isRootHit ? noteDur * rootDwell : noteDur;
      if (rec) rec.strum([12 * (notes[i].octave + 1) + notes[i].pc], 'line');
      else schedulePass(a, [notes[i]], a.currentTime, thisDur);
      var ni = nextIndex(i, notes.length, loop);
      if (ni === -1) { timers.push(setTimeout(doStop, thisDur * 1000)); return; }
      timers.push(setTimeout(function () { step(ni); }, thisDur * 1000));
    }
    if (rec) rec.whenReady(function () { step(0); }, doStop);
    else whenRunning(a, function () { step(0); });
    return handle;
  }

  // ---- playPhrase: a short written-out phrase (the Practice tab) ----
  // events: [{ midi:[60,64,67], dur:0.5 }, ...] played one after another; an
  // event with several pitches sounds them together (a chord). Unlike the
  // looping scale audition above, the WHOLE phrase is put on the AudioContext
  // clock up front, so its rhythm cannot drift with a busy main thread - an
  // ear-training question has to sound the same every time it is asked.
  // Every pitch still goes through voice(), the one timbre seam, or to the recorded
  // band, which plays each event on a timer.
  //   opts.onEvent(i)        fires as event i starts (UI marker; timer-driven,
  //                          the audio itself does not depend on it)
  //   opts.onStop(finished)  fires once: true if it played to the end
  // Returns { stop() }. Starting one stops whatever else was sounding.
  function midiHz(m) { return noteHz(((m % 12) + 12) % 12, Math.floor(m / 12) - 1); }
  // Pure scheduling (test hook): puts `events` on `a` from `startAt`, returns
  // { voices, total } where total is the phrase length in seconds. A chord's
  // voices share the headroom of one note so stacking pitches never clips.
  function schedulePhrase(a, events, startAt) {
    var t = 0, voices = [], starts = [];
    (events || []).forEach(function (e) {
      if (!e || !e.midi || !e.midi.length || !(e.dur > 0)) return;
      var pk = 0.22 / Math.sqrt(e.midi.length);
      starts.push(t);
      e.midi.forEach(function (m) { voices.push(voice(a, midiHz(m), startAt + t, e.dur * 0.92, pk)); });
      t += e.dur;
    });
    return { voices: voices, total: t, starts: starts };
  }
  function playPhrase(events, opts) {
    opts = opts || {};
    var onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : null;
    var onStop = typeof opts.onStop === 'function' ? opts.onStop : null;
    var any = (events || []).some(function (e) { return e && e.midi && e.midi.length && e.dur > 0; });
    if (!any) { if (onStop) onStop(false); return { stop: function () {} }; }

    stopAll();
    var rec = band(), a = rec ? null : ctx(), stopped = false, timers = [], voices = [];
    var handle = { stop: function () { finish(false); } };
    activePlayback = handle;
    function finish(done) {
      if (stopped) return;
      stopped = true;
      timers.forEach(clearTimeout); timers.length = 0;
      if (!done && rec) rec.hush('line', true);
      else if (!done) {
        // released, never cut: a short ramp so stopping mid-note cannot click
        var t = a.currentTime;
        voices.forEach(function (v) {
          try { v.g.gain.cancelScheduledValues(t); v.g.gain.setTargetAtTime(0.0001, t, 0.02); v.o.stop(t + 0.12); } catch (e) { /* already ended */ }
        });
      }
      if (activePlayback === handle) activePlayback = null;
      if (onStop) onStop(!!done);
      // release audio focus once nothing else has started in the meantime
      setTimeout(function () { if (!activePlayback && a && a.state === 'running') a.suspend(); }, 600);
    }
    if (rec) rec.whenReady(function () {
      if (stopped) return;
      var t = 0, n = 0;
      (events || []).forEach(function (e) {
        if (!e || !e.midi || !e.midi.length || !(e.dur > 0)) return;
        var i = n++;
        timers.push(setTimeout(function () { rec.strum(e.midi, 'line'); if (onEvent) onEvent(i); }, t * 1000));
        t += e.dur;
      });
      timers.push(setTimeout(function () { finish(true); }, t * 1000));
    }, function () { finish(false); });
    else whenRunning(a, function () {
      if (stopped) return;
      var sched = schedulePhrase(a, events, a.currentTime + 0.04);
      voices = sched.voices;
      if (onEvent) sched.starts.forEach(function (st, i) { timers.push(setTimeout(function () { if (!stopped) onEvent(i); }, (st + 0.04) * 1000)); });
      timers.push(setTimeout(function () { finish(true); }, (sched.total + 0.08) * 1000));
    });
    return handle;
  }

  global.Sound = {
    noteHz: noteHz,
    playScale: playScale,
    playPhrase: playPhrase,
    stopAll: stopAll,
    _schedulePhrase: schedulePhrase,
    // test-only hooks (leading underscore - see header)
    _buildNoteSequence: buildNoteSequence,
    _schedulePass: schedulePass,
    _nextIndex: nextIndex,
    _ctxState: function () { return AC ? AC.state : null; }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.Sound;

})(typeof window !== 'undefined' ? window : this);
