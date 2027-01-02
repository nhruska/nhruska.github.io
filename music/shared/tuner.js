/* =====================================================================
 * tuner.js  -  shared mic auto-tuner + reference-tone strings
 * ---------------------------------------------------------------------
 * Instrument-agnostic. A chord pack calls:
 *
 *     Tuner.mount({ strings: [{ n, l, f }, ...] })
 *
 * and everything else - pitch detection (autocorrelation), the live
 * needle UI, the Start/Stop mic plumbing, and the reference-tone drones -
 * lives HERE, maintained once for every instrument. The only thing a pack
 * supplies is its open-string set (note name, label, frequency in Hz).
 *
 * Renders into #micBox (the live needle) and #tStrings (the string letters).
 * Call Tuner.stop() when leaving the Tune tab to silence mic + drones.
 * ===================================================================== */
(function (global) {
  'use strict';

  var AC = null;
  function ctx() { if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)(); return AC; }
  if (typeof window !== 'undefined' && window.addEventListener) {
    (function () { // unlock audio on first user gesture (iOS / autoplay policy)
      function unlock() {
        var a = ctx(); if (a.state === 'suspended') a.resume();
        window.removeEventListener('touchstart', unlock); window.removeEventListener('click', unlock);
      }
      window.addEventListener('touchstart', unlock); window.addEventListener('click', unlock);
    })();
  }

  /* ---------- reference tones (steady drone per string) ---------- */
  var droneNodes = null, droneIdx = -1;
  function stopDrone() {
    if (droneNodes) { try { droneNodes.forEach(function (n) { n.stop && n.stop(); }); } catch (e) { } droneNodes = null; }
    droneIdx = -1;
    document.querySelectorAll('.tStr').forEach(function (b) { b.classList.remove('droning'); });
  }
  function startDrone(freq, idx) {
    var a = ctx(); a.resume();
    var o = a.createOscillator(), o2 = a.createOscillator(), g = a.createGain();
    o.type = 'sine'; o2.type = 'triangle';
    o.frequency.value = freq; o2.frequency.value = freq;
    g.gain.setValueAtTime(0, a.currentTime); g.gain.linearRampToValueAtTime(0.2, a.currentTime + 0.05);
    o.connect(g); o2.connect(g); g.connect(a.destination);
    o.start(); o2.start();
    droneNodes = [o, o2]; droneIdx = idx;
  }
  function toggleDrone(freq, idx, btn) {
    if (droneIdx === idx) { stopDrone(); return; }
    stopDrone(); startDrone(freq, idx); if (btn) btn.classList.add('droning');
  }

  var nsdfBuf = null; // reused NSDF scratch buffer (grown on demand) — no per-frame alloc

  /* ---------- pitch detection (band-limited NSDF / McLeod) ----------
   * Normalised square-difference autocorrelation, searched ONLY across the
   * instrument's plausible period band, picking the FIRST strong peak (the
   * fundamental) instead of the global max. That first-peak rule is the
   * standard cure for octave errors (a low string reading an octave off would
   * otherwise land on the wrong string). Band-limiting both speeds it up
   * and refuses sub-octave lock-ons. Returns { freq, clarity }, clarity 0..1
   * (1 = perfectly periodic) - the confidence the loop gates noise on. */
  function detectPitch(buf, sr, fmin, fmax) {
    var n = buf.length, i, lag, rms = 0;
    for (i = 0; i < n; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / n);
    if (rms < 0.01) return { freq: -1, clarity: 0 };       // RMS floor: ignore room tone / breath
    fmin = fmin || 60; fmax = fmax || 1320;
    var minLag = Math.max(2, Math.floor(sr / fmax));
    var maxLag = Math.min(n - 2, Math.ceil(sr / fmin));
    if (maxLag <= minLag) return { freq: -1, clarity: 0 };
    // NSDF: n'(lag) = 2·Σ x[i]·x[i+lag] / Σ (x[i]² + x[i+lag]²)
    // (reuse one scratch buffer across frames — no per-frame allocation / GC churn)
    if (!nsdfBuf || nsdfBuf.length < maxLag + 2) nsdfBuf = new Float64Array(maxLag + 2);
    var nsdf = nsdfBuf;
    for (lag = minLag; lag <= maxLag; lag++) {
      var ac = 0, m = 0;
      for (i = 0; i < n - lag; i++) { var a = buf[i], b = buf[i + lag]; ac += a * b; m += a * a + b * b; }
      nsdf[lag] = m > 0 ? (2 * ac / m) : 0;
    }
    // "key maxima": the top of each positive lobe AFTER the first negative
    // zero-crossing (skipping the lag-0 self-correlation lobe entirely).
    var peaks = [], curMax = -1, curLag = -1, positive = false, seenNeg = false;
    for (lag = minLag; lag <= maxLag; lag++) {
      var v = nsdf[lag];
      if (!seenNeg) { if (v < 0) seenNeg = true; continue; }
      if (!positive) { if (v > 0) { positive = true; curMax = v; curLag = lag; } }
      else {
        if (v > curMax) { curMax = v; curLag = lag; }
        if (v <= 0) { peaks.push({ lag: curLag, val: curMax }); positive = false; curMax = -1; }
      }
    }
    if (positive && curLag > 0) peaks.push({ lag: curLag, val: curMax });
    if (!peaks.length) return { freq: -1, clarity: 0 };
    // the fundamental = the FIRST peak clearing 0.9× the strongest peak
    var strongest = 0; for (i = 0; i < peaks.length; i++) if (peaks[i].val > strongest) strongest = peaks[i].val;
    var thresh = strongest * 0.9, chosen = null;
    for (i = 0; i < peaks.length; i++) if (peaks[i].val >= thresh) { chosen = peaks[i]; break; }
    if (!chosen) return { freq: -1, clarity: 0 };
    // Edge guard: a peak pinned to the search boundary means the true fundamental
    // likely lies OUTSIDE the band (a wildly-flat string, or a tone above fmax).
    // Report low confidence so the gate drops it and the UI says "listening"
    // instead of a confident WRONG note that sends you tuning the wrong way.
    if (chosen.lag >= maxLag - 1 || chosen.lag <= minLag) return { freq: sr / chosen.lag, clarity: Math.min(chosen.val, 0.4) };
    // parabolic interpolation around the chosen lag for sub-sample precision
    var T0 = chosen.lag, y1 = nsdf[T0 - 1] || 0, y2 = nsdf[T0], y3 = nsdf[T0 + 1] || 0, den = y1 - 2 * y2 + y3;
    if (den) T0 = T0 + 0.5 * (y1 - y3) / den;
    return { freq: sr / T0, clarity: Math.max(0, Math.min(1, chosen.val)) };
  }
  /* ---------- guided-mode detection: cents from a KNOWN string ----------
   * detectPitchNear(buf, sr, fTarget) -> { freq, clarity }
   * The guided flow already knows which string is being tuned, so there is
   * nothing to identify: NSDF over lags [T/2.5 .. 1.4T] (T = sr / fTarget),
   * so the lag-0 lobe and its first negative crossing are inside the scan,
   * then pick the STRONGEST key maximum whose lag sits inside the window
   * [T*2^(-300/1200) .. T*2^(+500/1200)] - i.e. a frequency within -500..+300
   * cents of the string. Both octaves fall OUTSIDE that window by
   * construction, so no first-peak rule and no note naming are needed.
   * Why not detectPitch with a narrow band: its key-maxima scan skips
   * everything before the first negative zero-crossing, and a narrow band can
   * START inside the fundamental's own positive lobe, returning -1 on a clean
   * fundamental-heavy tone (measured in tools/tuner-lab.js E1).
   * freq -1 / clarity 0 when below the RMS floor or no peak lands in the window. */
  function detectPitchNear(buf, sr, fTarget) {
    var n = buf.length, i, lag, rms = 0;
    for (i = 0; i < n; i++) rms += buf[i] * buf[i];
    if (Math.sqrt(rms / n) < 0.01) return { freq: -1, clarity: 0 };   // same floor as detectPitch
    var T0 = sr / fTarget;
    var minLag = Math.max(2, Math.floor(T0 / 2.5)), maxLag = Math.min(n - 2, Math.ceil(T0 * 1.4));
    if (maxLag <= minLag) return { freq: -1, clarity: 0 };
    var loLag = T0 * Math.pow(2, -300 / 1200), hiLag = T0 * Math.pow(2, 500 / 1200);
    if (!nsdfBuf || nsdfBuf.length < maxLag + 2) nsdfBuf = new Float64Array(maxLag + 2);
    var nsdf = nsdfBuf;
    for (lag = minLag; lag <= maxLag; lag++) {
      var ac = 0, m = 0;
      for (i = 0; i < n - lag; i++) { var a = buf[i], b = buf[i + lag]; ac += a * b; m += a * a + b * b; }
      nsdf[lag] = m > 0 ? (2 * ac / m) : 0;
    }
    // key maxima: the top of every positive lobe (the lag-0 lobe included - the
    // window test below is what rejects it), strongest in-window wins
    var best = null, curMax = -1, curLag = -1, positive = false;
    for (lag = minLag; lag <= maxLag; lag++) {
      var v = nsdf[lag];
      if (!positive) { if (v > 0) { positive = true; curMax = v; curLag = lag; } }
      else {
        if (v > curMax) { curMax = v; curLag = lag; }
        if (v <= 0 || lag === maxLag) {
          if (curLag >= loLag && curLag <= hiLag && (!best || curMax > best.val)) best = { lag: curLag, val: curMax };
          positive = false; curMax = -1;
        }
      }
    }
    if (!best) return { freq: -1, clarity: 0 };
    // Sub-harmonic guard: a note well ABOVE the target (a G plucked while the
    // target is A) has a peak at TWICE its period that lands inside the window
    // and would read as a huge flat. Its true period sits near half the chosen
    // lag - if a comparable key maximum lives there, this is someone else's
    // sub-octave: report nothing (prefer no reading over a wrong reading). A
    // real target note has no comparable peak at T/2 unless the 2nd harmonic
    // alone carries the tone, which no plucked string does (measured: a
    // 0.25:1 fundamental:2nd low E keeps nsdf(T/2) near 0.5).
    // (checked at lag/2 .. lag/5 - a high E against target low E lands on 4T
    // and 5T of its own period - computed directly at those few lags, below
    // the scanned range)
    function nsdfAt(L) {
      if (L < 2 || L > n - 2) return 0;
      var ac = 0, m = 0;
      for (var q = 0; q < n - L; q++) { var a1 = buf[q], b1 = buf[q + L]; ac += a1 * b1; m += a1 * a1 + b1 * b1; }
      return m > 0 ? (2 * ac / m) : 0;
    }
    for (var d = 2; d <= 5; d++) {
      var sub = Math.round(best.lag / d), hm = 0;
      if (sub < 4) break;
      for (var o = -2; o <= 2; o++) { var v2 = (sub + o >= minLag && sub + o <= maxLag) ? nsdf[sub + o] : nsdfAt(sub + o); if (v2 > hm) hm = v2; }
      if (hm >= 0.9 * best.val) return { freq: -1, clarity: 0 };
    }
    // parabolic interpolation around the chosen lag (neighbours outside the
    // scanned range read as 0 - the scratch buffer may hold a previous frame)
    var L = best.lag, y1 = L - 1 >= minLag ? nsdf[L - 1] : 0, y2 = nsdf[L], y3 = L + 1 <= maxLag ? nsdf[L + 1] : 0;
    var den = y1 - 2 * y2 + y3;
    if (den) L = L + 0.5 * (y1 - y3) / den;
    return { freq: sr / L, clarity: Math.max(0, Math.min(1, best.val)) };
  }

  /* ---------- voice gate: is this frame the STRING, or just our own tone? ----------
   * The reference tone comes back through the phone speaker with harmonics
   * the cancellation does not remove (speaker + mic nonlinearity), and that
   * leftover is periodic at exactly the target - it reads as a perfectly
   * in-tune string and the loop walks itself with no guitar in the room
   * (operator UAT). So while the tone plays, a frame counts as voiced only
   * when the cancelled signal is clearly LOUDER than the tone's own leftover:
   * the caller tracks the quietest cancelled RMS it has heard (the floor,
   * slowly forgetting so a long held note cannot poison it) and the string
   * must beat it by `mult`. With the tone off the floor is 0 and only the
   * clarity hysteresis decides. Pure so Node can pin it. */
  var DRONE_FLOOR_MULT = 3, DRONE_FLOOR_FORGET = 1.002;
  function voiceGate(res, rms, reading, floor, clarityAcquire, clarityHold, mult) {
    if (!res || !(res.freq > 0)) return false;
    if (!(res.clarity > (reading ? clarityHold : clarityAcquire))) return false;
    if (floor > 0 && isFinite(floor) && !(rms > (mult || DRONE_FLOOR_MULT) * floor)) return false;
    return true;
  }
  function rmsOf(buf) { var t = 0; for (var i = 0; i < buf.length; i++) t += buf[i] * buf[i]; return Math.sqrt(t / buf.length); }

  /* ---------- drone cancellation ----------
   * cancelDrone(buf, sr, f0) -> NEW Float32Array; input never mutated.
   * The reference tone plays through the speaker while the mic listens, so
   * the drone lands INSIDE the detector: the autocorrelation of two close
   * tones peaks between them, pulled toward the louder one - a flat string
   * under a loud drone reads "in tune" (measured: -8 c reads -2.8 c at 4x).
   * We GENERATE the drone (sine + triangle at f0, startDrone), so its
   * frequency and shape are exact: subtract the least-squares projection of
   * the buffer onto sin/cos at f0 and 5f0 - NOT 3f0: the string's own 3rd
   * harmonic sits there too, and removing it leaves an even-harmonics-only
   * residual that is periodic at T/2, which the sub-harmonic guard in
   * detectPitchNear then rejects as someone else's sub-octave (measured:
   * every in-tune read went to -1). The drone's 3rd (1/9 of its triangle)
   * costs under 1 c at a 4x drone; the 5th is cheap to remove and harmless.
   * The ear still hears the beats in the room; the detector hears the string. */
  function cancelDrone(buf, sr, f0) {
    var n = buf.length, out = new Float32Array(n), i, k;
    for (i = 0; i < n; i++) out[i] = buf[i];
    var HARM = [1, 5];
    for (k = 0; k < HARM.length; k++) {
      var w = 2 * Math.PI * f0 * HARM[k] / sr, ss = 0, sc = 0, cc = 0, xs = 0, xc = 0;
      for (i = 0; i < n; i++) { var s = Math.sin(w * i), c = Math.cos(w * i); ss += s * s; sc += s * c; cc += c * c; xs += out[i] * s; xc += out[i] * c; }
      var det = ss * cc - sc * sc; if (!det) continue;
      var A = (xs * cc - xc * sc) / det, B = (xc * ss - xs * sc) / det;
      for (i = 0; i < n; i++) out[i] -= A * Math.sin(w * i) + B * Math.cos(w * i);
    }
    return out;
  }

  /* ---------- mic plumbing shared by both modes (secure-context only) ---------- */
  var STRINGS = [], micOn = false, micStream = null, micAC = null, micAnalyser = null, micBuf = null, micRAF = null;
  // Search band from the instrument's own strings.
  //  fmin ×0.6  ≈ 9 semitones of FLAT headroom — a tuner's job is to catch a
  //    badly-flat string and say "very flat", not pin to the edge and read a
  //    plausible-but-wrong note that sends you tightening the wrong way.
  //  fmax floored at 1400 keeps minLag small, so the first-peak rule can't
  //    overshoot a high string's fundamental and report an octave low.
  function bandLimits(strings) {
    if (!strings || !strings.length) return { fmin: 48, fmax: 1400 };
    var lo = Infinity, hi = 0;
    strings.forEach(function (s) { if (s.f < lo) lo = s.f; if (s.f > hi) hi = s.f; });
    return { fmin: lo * 0.6, fmax: Math.max(hi * 1.8, 1400) };
  }
  /* ---------- GUIDED TUNE (S-TUNER-GOAL-FLOW 2026-09-12) ----------
   * The operator's own workflow made deterministic: Start -> lowest string ->
   * approach from flat along the runway -> sustained arrival -> landed ->
   * the next string is heard -> ... -> done. The decision "where are we in the loop"
   * lives in TuneFlow (tune-flow.js, pure + Node-tested); THIS block owns the
   * audio (detectPitchNear on the KNOWN target, the drone and its
   * cancellation) and the pixels. Each frame is read against the string being
   * tuned and, once that one is in tune, against the next string too. */
  var TONE_KEY = 'music.tuner.tone.v1';           // '0' = tone off; absent/anything else = on (default ON)
  // Clarity needed to start reading a string, and to keep reading it through a
  // dip. The next string may ring over the last one, so it needs less.
  var CLARITY_ACQUIRE = 0.9, CLARITY_HOLD = 0.72, CLARITY_NEXT = 0.8;
  var flow = null, simActive = false, quietFrames = 0, reading = false;
  var droneFloor = Infinity;   // see voiceGate
  var lastCentsTxt = '', lastNoteTxt = '', prevPhase = '';
  function toneOn() { try { return localStorage.getItem(TONE_KEY) !== '0'; } catch (e) { return true; } }
  function setToneOn(on) { try { localStorage.setItem(TONE_KEY, on ? '1' : '0'); } catch (e) { } }
  // Runway position (0..100%) from cents: the POST sits at 60%. The long flat
  // stretch (0..60%) is the designed approach path; the short right stretch
  // is overshoot. Zoomed near the target (+/-10c fills most of
  // each side) so the last cents are visible moves.
  var POST_PCT = 60;
  function runwayPos(cents) {
    var c = Math.max(-50, Math.min(50, cents)), a = Math.abs(c);
    var off = a <= 10 ? (a / 10) * 40 : 40 + ((a - 10) / 40) * 10;   // 0..50
    var pos = c < 0 ? POST_PCT - off * (POST_PCT / 50) : POST_PCT + off * ((100 - POST_PCT) / 50);
    return Math.max(3, Math.min(97, pos));
  }
  function el(id) { return document.getElementById(id); }
  function guidedActive() { return !!flow && (micOn || simActive); }
  function targetTone(ev) {
    droneFloor = Infinity;
    stopDrone();   // also ends a tone left playing from before Start
    if (toneOn() && micOn) startDrone(ev.target.f, ev.index);
  }
  function ensureFlow() {
    if (flow) return flow;
    if (!global.TuneFlow) return null;
    flow = global.TuneFlow.create({ strings: STRINGS });
    flow.on('retarget', function (ev) {
      // the target's own tone drones while you tune it (cancelled out of the
      // mic path by cancelDrone) - swap it with the target
      targetTone(ev);
      reading = false; quietFrames = 0;
    });
    flow.on('landed', function () {
      // this string is done: silence its tone so the next pluck is heard cleanly
      stopDrone(); droneFloor = Infinity;
      // the ONE haptic: a single pulse when a string lands (operator: the
      // off-note buzz was a liability with the phone lying on the guitar)
      if (typeof navigator !== 'undefined' && navigator.vibrate) { try { navigator.vibrate(30); } catch (e) { } }
    });
    flow.on('reopen', targetTone);
    flow.on('done', function () { finishGuided(); });
    return flow;
  }
  /* IDLE chrome (G2, UI/UX polish 2026-10-08). Before Start (and after Stop) the
   * card carries NO live readout, so it must not reserve one: setIdle() toggles
   * .idle on #micBox + #micNote, and the portrait CSS then collapses the card to
   * its content, hides the runway (no target yet) and dims the big-note slot.
   * The slot names what Start will ask for - the first string, with a small
   * "next" cue - never a bare dot.
   * Live phases never carry .idle, so their geometry is untouched. */
  function idleNote() {
    if (!STRINGS.length) return 'Tune';
    return STRINGS[0].n;
  }
  function idleHint() {
    // Name the string the way the live hint does (t.l: "6th string (low E)") - a
    // guitar has two E strings, so the bare note name was ambiguous (review fix).
    var s0 = STRINGS[0];
    return s0 ? 'tap Start, then play the ' + (s0.l || (s0.n + ' string')) : 'tap Start, then play a string';
  }
  function setIdle(on) {
    var n = el('micNote'), b = n && n.parentNode;
    if (b) b.classList.toggle('idle', on);
    if (n) { n.classList.toggle('idle', on); }
  }
  function renderGuided(st) {
    var noteEl = el('micNote'), centsEl = el('micCents'), rw = el('micRunway'), puck = el('micPuck'), hold = el('micHold');
    if (!noteEl || !centsEl || !rw || !puck) return;
    var t = st.target, phase = st.phase, txt, note;
    if (phase === 'idle') { note = idleNote(); txt = idleHint(); }
    else if (phase === 'done') { note = '✓'; txt = 'all ' + STRINGS.length + ' strings in tune'; }
    else if (phase === 'landed') { note = t.n; txt = '✓ ' + t.n + ' in tune' + (st.next ? ' - now play ' + st.next.target.n : ''); }
    else if (st.cents == null) { note = t.n; txt = 'play the ' + t.l; }
    else {
      note = t.n;
      var c = Math.round(st.cents);
      if (st.hint === 'sharp') txt = '+' + c + '¢  ▼ sharp - back off, then come up';
      else if (phase === 'arriving') txt = (c > 0 ? '+' : '') + c + '¢  hold it...';
      else if (st.hint === 'near') txt = (c > 0 ? '+' : '') + c + '¢  almost - ease it up';
      else txt = c + '¢  ▲ keep tuning up';
    }
    if (note !== lastNoteTxt) { noteEl.textContent = note; lastNoteTxt = note; }
    if (txt !== lastCentsTxt) { centsEl.textContent = txt; lastCentsTxt = txt; }
    noteEl.classList.toggle('intune', phase === 'landed' || phase === 'done');
    setIdle(phase === 'idle');
    rw.classList.toggle('waiting', phase !== 'landed' && phase !== 'done' && st.cents == null);
    rw.classList.toggle('arriving', phase === 'arriving');
    // the needle is live on a landed string too: green only while it is still on it
    rw.classList.toggle('landed', phase === 'done' || (phase === 'landed' && st.hint === 'near'));
    rw.classList.toggle('sharp', phase !== 'landed' && phase !== 'done' && st.hint === 'sharp');
    if (phase === 'done') puck.style.left = POST_PCT + '%';
    else if (st.cents != null) puck.style.left = runwayPos(st.cents).toFixed(1) + '%';
    else if (phase === 'idle' || prevPhase !== phase) puck.style.left = '6%';
    if (hold) hold.style.width = (Math.max(0, Math.min(1, st.holdProgress || 0)) * 14).toFixed(1) + '%';
    var btns = document.querySelectorAll('#tStrings .tStr');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('done', !!st.progress[i]);
      btns[i].classList.toggle('cur', i === st.index && phase !== 'idle' && phase !== 'done');
      btns[i].classList.toggle('nxt', phase === 'landed' && !!st.next && st.next.index === i);
    }
    prevPhase = phase;
  }
  function applyFrame(cents, nowMs, nextCents) {
    if (!flow) return null;
    var st = flow.feed(cents, nowMs, nextCents);
    renderGuided(st);
    return st;
  }
  // Cents from the next string, or null while it is not the one sounding.
  function readNext(src, sr, next, rms, floor) {
    var res = detectPitchNear(src, sr, next.f);
    return voiceGate(res, rms, false, floor, CLARITY_NEXT, CLARITY_NEXT, DRONE_FLOOR_MULT) ? 1200 * Math.log2(res.freq / next.f) : null;
  }
  function guidedLoop() {
    if (!micOn || !flow) return;
    micAnalyser.getFloatTimeDomainData(micBuf);
    var st = flow.state(), f = st.target ? st.target.f : 0;
    if (f > 0 && st.phase !== 'done') {
      // the drone we play is subtracted from what we hear BEFORE detection -
      // otherwise a loud tone pulls the read toward "in tune" (measured: a
      // -8c string read -2.8c under a 4x drone; see tools/tuner-lab.js E3)
      var toneOnNow = droneIdx >= 0;
      var src = toneOnNow ? cancelDrone(micBuf, micAC.sampleRate, f) : micBuf;
      var res = detectPitchNear(src, micAC.sampleRate, f);
      var rms = rmsOf(src);
      // the tone's leftover floor: the quietest cancelled frame heard since the
      // last retarget / tone change, forgetting slowly (see voiceGate)
      if (toneOnNow) droneFloor = Math.min(droneFloor * DRONE_FLOOR_FORGET, rms); else droneFloor = 0;
      // clarity hysteresis: acquire at 0.9, hold through dips to 0.72; ~0.3s of
      // nothing releases (a brief dropout is not "the string stopped")
      var voiced = voiceGate(res, rms, reading, droneFloor, CLARITY_ACQUIRE, CLARITY_HOLD, DRONE_FLOOR_MULT);
      if (voiced) { reading = true; quietFrames = 0; }
      else if (++quietFrames > 18) reading = false;
      applyFrame(voiced ? 1200 * Math.log2(res.freq / f) : null, performance.now(),
        st.next && (st.phase === 'landed' || st.settled) ? readNext(src, micAC.sampleRate, st.next.target, rms, droneFloor) : null);
    }
    micRAF = requestAnimationFrame(guidedLoop);
  }
  function startGuided() {
    if (!ensureFlow()) { var c0 = el('micCents'); if (c0) c0.textContent = 'guided tuning failed to load - use the tones below'; return; }
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
      .then(function (stream) {
        micStream = stream;
        micAC = new (window.AudioContext || window.webkitAudioContext)();
        var src = micAC.createMediaStreamSource(micStream);
        micAnalyser = micAC.createAnalyser();
        micAnalyser.fftSize = 4096;          // ~93ms @44.1k: enough low-string wavelengths to lock on
        micBuf = new Float32Array(micAnalyser.fftSize);
        src.connect(micAnalyser);
        micOn = true;
        var t = el('micToggle'); if (t) t.textContent = 'Stop';
        flow.start(0);                       // fires 'retarget' -> drone + render
        renderGuided(flow.state());
        guidedLoop();
      })
      .catch(function () { var c = el('micCents'); if (c) c.textContent = 'Mic permission denied.'; });
  }
  function releaseMic() {
    micOn = false;
    if (micRAF) cancelAnimationFrame(micRAF);
    if (micStream) { micStream.getTracks().forEach(function (t) { t.stop(); }); micStream = null; }
    if (micAC) { micAC.close(); micAC = null; }
  }
  function finishGuided() {
    // every string landed: mic + tone off (battery, privacy); Start again restarts
    releaseMic(); stopDrone(); simActive = false;
    var t = el('micToggle'); if (t) t.textContent = 'Start again';
    if (flow) renderGuided(flow.state());
  }
  function stopGuided() {
    releaseMic(); stopDrone(); simActive = false;
    if (flow) { flow.stop(); renderGuided(flow.state()); }
    var t = el('micToggle'); if (t) t.textContent = 'Start';
  }

  /* ---------- demo mode (?tunerdemo=1): feel the loop with no mic ----------
   * A scripted approach-from-flat per string, fed through Tuner._sim, so a
   * githack branch preview shows the whole guided loop animating on any
   * phone before the mic is even granted. This is how feel VARIANTS
   * get compared on the device (see engineering-wiki/workflows/
   * branch-prototypes.md) - the demo drives the production flow + render
   * path, only the cents frames are synthetic. */
  var demoRAF = null, demoT0 = 0, demoSeed = 0;
  function demoFrame() {
    if (!simActive || !flow) { demoRAF = null; return; }
    var st = flow.state();
    if (st.phase === 'done') { demoRAF = null; return; }
    var now = performance.now(), el0 = (now - demoT0) / 1000;   // seconds since this string's retarget
    // 0-0.6s: silence (you reach for the peg); 0.6-3.0s: climb -38c -> 0 with a
    // peg-turn wobble; then settle inside the zone with a little hand tremor
    var cents = null, next = null;
    if (st.phase === 'landed') {
      // ring for a moment, then reach over and pluck the next string, flat
      if (now - st.landedAt < 900) cents = 0; else if (now - st.landedAt > 1500) next = -38;
    } else if (el0 > 0.6) {
      var k = Math.min(1, (el0 - 0.6) / 2.4);
      var climb = -38 * (1 - k) * (1 - k);                       // ease-out: fast at first, honing at the end
      var wobble = Math.sin(el0 * 7 + demoSeed) * 1.6 * (1 - k) + Math.sin(el0 * 13) * 0.6;
      cents = climb + wobble;
    }
    applyFrame(cents, now, next);
    demoRAF = requestAnimationFrame(demoFrame);
  }
  function startDemo() {
    if (!global.Tuner || !global.Tuner._sim) return;
    global.Tuner._sim.start();
    demoT0 = performance.now(); demoSeed = 0;
    flow.on('retarget', function () { demoT0 = performance.now(); demoSeed += 1.7; });
    if (!demoRAF) demoRAF = requestAnimationFrame(demoFrame);
  }
  function demoRequested() { try { return /[?&]tunerdemo=1/.test(location.search); } catch (e) { return false; } }

  /* ---------- shared controls ---------- */
  function micToggle() { if (micOn) stopGuided(); else startGuided(); }
  function renderToneBtn() { var b = el('toneToggle'); if (b) { b.textContent = toneOn() ? 'Tone: on' : 'Tone: off'; b.classList.toggle('on', toneOn()); b.setAttribute('aria-pressed', toneOn() ? 'true' : 'false'); } }
  function toggleTone() {
    var on = !toneOn(); setToneOn(on); renderToneBtn();
    droneFloor = Infinity;
    if (guidedActive() && flow.state().target) { if (on && flow.state().phase !== 'landed') { stopDrone(); startDrone(flow.state().target.f, flow.state().index); } else stopDrone(); }
  }
  function buildMic(box) {
    if (!box) return;
    var secure = window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
    if (!secure) {
      box.innerHTML = '<div class="micMsg"><b>The tuner needs a microphone</b>, which the browser only allows over <b>https</b>. Opened as a local file the mic is blocked - use the reference tones below to tune by ear, or open this page over https (it is live on GitHub Pages) to unlock it.</div>';
      return;
    }
    box.innerHTML = '<div class="micNote idle" id="micNote">' + idleNote() + '</div><div class="micCents" id="micCents">' + idleHint() + '</div>'
      // the runway: approach from the flat side toward the post at 60%
      + '<div class="runway waiting" id="micRunway"><div class="rwTrack"></div><div class="rwPost" id="micPost"></div><div class="rwHold" id="micHold"></div><div class="rwPuck" id="micPuck" style="left:6%"></div><div class="fl">♭ flat</div><div class="sh">sharp ♯</div></div>'
      // Primary CTA: .btn.red (the app's canonical accent-fill primary); the
      // tone toggle rides beside it as a ghost
      + '<div class="actions micActions"><button class="btn red" id="micToggle">Start</button><button class="btn ghost" id="toneToggle">Tone: on</button></div>';
    box.classList.add('idle');
    el('micToggle').onclick = micToggle;
    el('toneToggle').onclick = toggleTone;
    renderToneBtn();
  }

  /* ---------- string buttons: the progress row (guided) / reference tones (idle) ---------- */
  function buildStrings(elx) {
    if (!elx) return;
    elx.innerHTML = '';
    STRINGS.forEach(function (s, i) {
      var b = document.createElement('button'); b.className = 'tStr';
      b.innerHTML = '<span class="n">' + s.n + '</span>';
      b.setAttribute('aria-label', s.n + ', ' + s.l);
      b.onclick = function () {
        // while guided tuning runs a tap RETARGETS the loop (the buttons still
        // accept your input); otherwise it is the reference tone it always was
        if (guidedActive() && flow.state().phase !== 'done') { flow.retarget(i); renderGuided(flow.state()); }
        else toggleDrone(s.f, i, b);
      };
      elx.appendChild(b);
    });
  }

  /* =====================================================================
   * Public API
   * ===================================================================== */
  global.Tuner = {
    // strings: [{ n: 'G', l: '4th string', f: 392.00 }, ...]
    mount: function (opts) {
      opts = opts || {};
      STRINGS = opts.strings || [];
      flow = null; simActive = false;
      buildMic(opts.micBoxEl || document.getElementById('micBox'));
      buildStrings(opts.stringsEl || document.getElementById('tStrings'));
      // ?tunerdemo=1: run the scripted loop once the Tune tab is on screen
      if (demoRequested() && global.TuneFlow) {
        var kick = function (ev) { if (ev && ev.detail && ev.detail.tab !== 'tune') return; window.removeEventListener('music:tab-shown', kick); setTimeout(startDemo, 500); };
        var tuneScreen = document.getElementById('s-tune');
        if (tuneScreen && tuneScreen.offsetParent !== null) setTimeout(startDemo, 500); else window.addEventListener('music:tab-shown', kick);
      }
    },
    // silence mic + reference drones (call when leaving the Tune tab)
    stop: function () { stopGuided(); },
    // The pure detectors, for another surface that needs to hear a note (the
    // Practice tab's Find the note drill, via note-listener.js). ADDITIVE:
    // nothing on the Tune tab reads this. One implementation of pitch
    // detection in the app, not two that drift apart.
    dsp: { detectPitch: detectPitch, detectPitchNear: detectPitchNear, rmsOf: rmsOf, bandLimits: bandLimits },
    // true while the Tune tab holds the microphone (one mic owner at a time)
    micActive: function () { return !!micOn; },
    // Test hook (test/pw/scenarios/tune-guided.json): drives the SAME flow +
    // render path without a microphone - the mic only ever supplies cents
    // frames, so everything from cents to pixels under test is production code.
    _sim: {
      start: function () { releaseMic(); if (!ensureFlow()) return null; simActive = true; flow.start(0); renderGuided(flow.state()); var t = el('micToggle'); if (t) t.textContent = 'Stop'; return flow.state(); },
      feed: function (cents, nowMs, nextCents) { return applyFrame(cents, nowMs, nextCents); },
      state: function () { return flow ? flow.state() : null; }
    }
  };

  // expose the pure DSP for Node unit tests (no DOM/mic needed)
  if (typeof module !== 'undefined' && module.exports) {
    module.exports.detectPitch = detectPitch;
    module.exports.detectPitchNear = detectPitchNear;
    module.exports.cancelDrone = cancelDrone;
    module.exports.voiceGate = voiceGate;
    module.exports.rmsOf = rmsOf;
    module.exports.bandLimits = bandLimits;
    module.exports.readNext = readNext;
    module.exports.runwayPos = runwayPos;
  }

})(typeof window !== 'undefined' ? window : this);
