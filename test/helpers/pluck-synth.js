/* =====================================================================
 * pluck-synth.js  -  test-only audio: plucked strings, noise, a voice.
 * ---------------------------------------------------------------------
 * The Practice tab's note listener is tested by feeding it AUDIO through the
 * real detectors, never by handing it the answer. This file makes that
 * audio, and the same functions build the .wav Chromium plays as a fake
 * microphone (test/fixtures/make-practice-wav.js).
 *
 * Deterministic: noise comes from a seeded generator, never Math.random(),
 * so a failing case replays exactly.
 *
 *   track(seconds, sr)                      -> Float32Array of silence
 *   pluck(buf, sr, atSec, hz, opts)         add a decaying plucked string
 *   noiseBurst(buf, sr, atSec, durSec, amp, seed)
 *   voiceGlide(buf, sr, atSec, durSec, hz0, hz1, amp)
 *   tone(buf, sr, atSec, durSec, hz, amp)   a steady tone (the app's own sound)
 *   frames(buf, sr, hopHz, win, fn)         walk it the way a rAF loop would
 *   wav(buf, sr)                            -> Buffer, 16-bit mono PCM
 * ===================================================================== */
'use strict';

function rng(seed) {
  var s = (seed >>> 0) || 1;
  return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
function track(seconds, sr) { return new Float32Array(Math.round(seconds * sr)); }

// A plucked string: a harmonic series where the high partials die first, a
// few cents of sharp attack that settles, a little pick noise, and slight
// stiffness (partials a touch sharp). opts:
//   amp (0.5)      level at the attack
//   decay (0.9)    seconds for the fundamental to fall to 1/e
//   harmonics      relative partial levels (default: a fundamental-led string)
//   sharpCents (8) how sharp the first instants are
//   durSec         cut the note off after this long (a damped, staccato note)
function pluck(buf, sr, atSec, hz, opts) {
  opts = opts || {};
  var amp = opts.amp == null ? 0.5 : opts.amp, decay = opts.decay || 0.9;
  var harm = opts.harmonics || [1, 0.5, 0.28, 0.16, 0.09, 0.05];
  var sharp = opts.sharpCents == null ? 8 : opts.sharpCents;
  var start = Math.round(atSec * sr), dur = opts.durSec ? Math.round(opts.durSec * sr) : buf.length - start;
  var r = rng(opts.seed || 7), B = 0.00012, phases = harm.map(function () { return 0; });
  for (var i = 0; i < dur && start + i < buf.length; i++) {
    var t = i / sr;
    var f = hz * Math.pow(2, (sharp * Math.exp(-t / 0.04)) / 1200);
    var s = 0;
    for (var h = 0; h < harm.length; h++) {
      var k = h + 1, fk = f * k * Math.sqrt(1 + B * k * k);
      if (fk > sr * 0.45) break;
      phases[h] += 2 * Math.PI * fk / sr;
      s += harm[h] * Math.exp(-t * k / decay) * Math.sin(phases[h]);
    }
    var att = Math.min(1, t / 0.003);                              // 3 ms attack
    var pick = t < 0.012 ? (r() * 2 - 1) * 0.3 * (1 - t / 0.012) : 0; // pick scrape
    var rel = opts.durSec ? Math.min(1, (dur - i) / (0.02 * sr)) : 1; // 20 ms damp
    buf[start + i] += amp * att * rel * (s + pick);
  }
  return buf;
}
function noiseBurst(buf, sr, atSec, durSec, amp, seed) {
  var r = rng(seed || 99), start = Math.round(atSec * sr), n = Math.round(durSec * sr);
  for (var i = 0; i < n && start + i < buf.length; i++) {
    var env = Math.min(1, i / 40) * Math.exp(-i / (n / 3));
    buf[start + i] += amp * env * (r() * 2 - 1);
  }
  return buf;
}
// A hummed or spoken vowel: harmonic, clear, but the pitch MOVES (a glide
// plus vibrato). Exactly what a plucked string never does.
function voiceGlide(buf, sr, atSec, durSec, hz0, hz1, amp) {
  var start = Math.round(atSec * sr), n = Math.round(durSec * sr), ph = 0;
  for (var i = 0; i < n && start + i < buf.length; i++) {
    var u = i / n, t = i / sr;
    var f = hz0 * Math.pow(hz1 / hz0, u) * Math.pow(2, (30 * Math.sin(2 * Math.PI * 5.5 * t)) / 1200);
    ph += 2 * Math.PI * f / sr;
    var env = Math.min(1, i / (0.04 * sr)) * Math.min(1, (n - i) / (0.04 * sr));
    buf[start + i] += amp * env * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph) + 0.15 * Math.sin(4 * ph));
  }
  return buf;
}
function tone(buf, sr, atSec, durSec, hz, amp) {
  var start = Math.round(atSec * sr), n = Math.round(durSec * sr);
  for (var i = 0; i < n && start + i < buf.length; i++) {
    var env = Math.min(1, i / (0.03 * sr)) * Math.min(1, (n - i) / (0.03 * sr)), ph = 2 * Math.PI * hz * i / sr;
    buf[start + i] += amp * env * (Math.sin(ph) + 0.35 * Math.sin(3 * ph) / 3);
  }
  return buf;
}
// Walk the track like the app's loop: every 1/hopHz seconds hand `fn` the
// latest `win` samples (an AnalyserNode's time-domain buffer) and the clock.
// fn returning a truthy value stops the walk and is returned.
function frames(buf, sr, hopHz, win, fn) {
  var hop = Math.round(sr / hopHz), w = new Float32Array(win);
  for (var end = hop; end <= buf.length; end += hop) {
    var from = end - win;
    for (var i = 0; i < win; i++) w[i] = from + i >= 0 ? buf[from + i] : 0;
    var out = fn(w, (end / sr) * 1000);
    if (out) return out;
  }
  return null;
}
function wav(buf, sr) {
  var n = buf.length, out = Buffer.alloc(44 + n * 2);
  out.write('RIFF', 0); out.writeUInt32LE(36 + n * 2, 4); out.write('WAVE', 8);
  out.write('fmt ', 12); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(sr, 24); out.writeUInt32LE(sr * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36); out.writeUInt32LE(n * 2, 40);
  for (var i = 0; i < n; i++) out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, buf[i])) * 32767), 44 + i * 2);
  return out;
}

module.exports = { rng: rng, track: track, pluck: pluck, noiseBurst: noiseBurst, voiceGlide: voiceGlide, tone: tone, frames: frames, wav: wav };
