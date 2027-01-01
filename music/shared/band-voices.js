/* =====================================================================
 * band-voices.js  -  the built-in band's instruments, as math
 * ---------------------------------------------------------------------
 * render(patch, midi, rate) -> one mono note as Float32Array. Every sound is
 * computed on the phone: no recordings, so nothing to license, download or
 * lose offline. band-engine.js caches the buffers and shapes length + level.
 *
 * Plucked strings are Karplus-Strong loops with a body filter, the electric
 * piano is two-operator FM, the piano is decaying partials with the slight
 * sharpness of real strings, the organ is drawbars, drums are tuned noise and
 * sine sweeps. Noise is seeded: the same note always renders the same samples.
 *
 * Pure, no DOM. Exposes window.BandVoices and is require()-able in Node.
 * music/sw.js CORE must precache this file.
 * ===================================================================== */
(function (global) {
  'use strict';
  var TAU = Math.PI * 2;
  function noise(seed) {
    var a = (seed * 2654435761) >>> 0 || 1;
    return function () { a ^= a << 13; a >>>= 0; a ^= a >>> 17; a ^= a << 5; a >>>= 0; return a / 2147483648 - 1; };
  }
  function freq(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }

  // seconds: how long the note rings on its own. peak: where it is normalized.
  // release: how fast the engine damps it when the note is let go.
  // tune: false = a drum, one buffer whatever the midi number.
  var PATCHES = {
    kick: { seconds: 0.42, peak: 0.95, tune: false }, snare: { seconds: 0.3, peak: 0.62, tune: false },
    rim: { seconds: 0.09, peak: 0.42, tune: false }, hat: { seconds: 0.07, peak: 0.2, tune: false },
    open: { seconds: 0.42, peak: 0.2, tune: false }, ride: { seconds: 1.1, peak: 0.2, tune: false },
    crash: { seconds: 2.4, peak: 0.34, tune: false }, shaker: { seconds: 0.09, peak: 0.16, tune: false },
    bassFinger: { seconds: 2.2, peak: 0.72, release: 0.07 }, bassMute: { seconds: 0.9, peak: 0.74, release: 0.05 },
    bassPick: { seconds: 1.5, peak: 0.7, release: 0.04 }, upright: { seconds: 1.8, peak: 0.76, release: 0.09 },
    ep: { seconds: 3.2, peak: 0.34, release: 0.16 }, piano: { seconds: 3.2, peak: 0.34, release: 0.14 },
    organ: { seconds: 4.5, peak: 0.2, release: 0.05 },
    clean: { seconds: 1.8, peak: 0.34, release: 0.06 }, steel: { seconds: 2.6, peak: 0.36, release: 0.12 },
    nylon: { seconds: 2, peak: 0.4, release: 0.1 }, banjo: { seconds: 0.9, peak: 0.34, release: 0.06 },
    chop: { seconds: 0.16, peak: 0.36, release: 0.03 }
  };
  // Plucked strings: bright = pick softness (1 = all highs), damp = how fast highs
  // die, decay = loop gain at 1 s, pos = pluck point, body = [hz, amount] resonance.
  var STRINGS = {
    bassFinger: { bright: 0.16, damp: 0.5, t60: 2.4, pos: 0.22, body: [110, 0.5], sub: 0.5 },
    bassMute: { bright: 0.14, damp: 0.5, t60: 0.55, pos: 0.16, body: [120, 0.5], sub: 0.6 },
    bassPick: { bright: 0.42, damp: 0.5, t60: 1.3, pos: 0.1, body: [140, 0.4], sub: 0.45 },
    upright: { bright: 0.12, damp: 0.5, t60: 1.2, pos: 0.3, body: [95, 0.8], sub: 0.55 },
    clean: { bright: 0.4, damp: 0.42, t60: 2, pos: 0.18, body: [420, 0.25], sub: 0 },
    steel: { bright: 0.7, damp: 0.3, t60: 3, pos: 0.14, body: [190, 0.4], sub: 0 },
    nylon: { bright: 0.26, damp: 0.5, t60: 1.8, pos: 0.25, body: [170, 0.5], sub: 0 },
    banjo: { bright: 0.85, damp: 0.25, t60: 0.7, pos: 0.08, body: [720, 0.5], sub: 0 },
    chop: { bright: 0.8, damp: 0.4, t60: 0.14, pos: 0.1, body: [520, 0.5], sub: 0 }
  };

  function pluck(p, midi, rate, n) {
    var out = new Float32Array(n), f = freq(midi), period = rate / f;
    var rnd = noise(midi * 31 + 7), i, N = Math.max(2, Math.floor(period - 0.5));
    // The one-zero damping filter delays half a sample; the rest is an allpass so
    // high notes stay in tune.
    var frac = period - 0.5 - N, ap = (1 - frac) / (1 + frac);
    var line = new Float32Array(N), lp = 0;
    for (i = 0; i < N; i++) { lp += p.bright * (rnd() - lp); line[i] = lp; }
    // Plucking a string at a point removes the harmonics that have a node there.
    var d = Math.max(1, Math.round(N * p.pos)), comb = new Float32Array(N), mean = 0;
    for (i = 0; i < N; i++) { comb[i] = line[i] - line[(i - d + N) % N]; mean += comb[i]; }
    mean /= N;
    for (i = 0; i < N; i++) line[i] = comb[i] - mean;
    var loop = Math.pow(0.001, 1 / (f * p.t60)), k = 0, prev = 0, apX = 0, apY = 0;
    for (i = 0; i < n; i++) {
      var x = line[k];
      out[i] = x;
      var y = loop * ((1 - p.damp) * x + p.damp * prev); prev = x;
      var z = ap * y + apX - ap * apY; apX = y; apY = z;
      line[k] = z;
      if (++k === N) k = 0;
    }
    // Body: one resonant band mixed back in.
    var w = TAU * p.body[0] / rate, r = 1 - w * 0.35, a1 = -2 * r * Math.cos(w), a2 = r * r, y1 = 0, y2 = 0, g = (1 - r) * 2 * p.body[1];
    for (i = 0; i < n; i++) { var b = out[i] * g - a1 * y1 - a2 * y2; y2 = y1; y1 = b; out[i] += b; }
    if (p.sub) { // a phone speaker needs the octave, headphones want the fundamental
      var peak = 0; for (i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
      var a = TAU * f / rate, tau = rate * p.t60 * 0.3;
      for (i = 0; i < n; i++) {
        var e = Math.exp(-i / tau) * Math.min(1, i / (rate * 0.006));
        out[i] += peak * p.sub * e * (Math.sin(a * i) + 0.34 * Math.sin(2 * a * i + 0.4) + 0.12 * Math.sin(3 * a * i));
      }
    }
    return out;
  }
  function epiano(midi, rate, n) {
    var out = new Float32Array(n), w = TAU * freq(midi) / rate, bright = Math.max(0.25, 1.15 - (midi - 48) / 48);
    for (var i = 0; i < n; i++) {
      var t = i / rate, body = Math.exp(-t * (1.1 + midi / 90));
      var index = bright * (0.35 + 1.1 * Math.exp(-t * 5));
      var tine = 0.14 * Math.exp(-t * 16) * Math.sin(14 * w * i) * Math.max(0, 1 - midi / 110);
      out[i] = body * (Math.sin(w * i + index * Math.sin(w * i)) + 0.22 * Math.sin(2 * w * i)) + tine;
    }
    return out;
  }
  function piano(midi, rate, n) {
    var out = new Float32Array(n), f = freq(midi), B = 0.00032, top = Math.min(14, Math.floor(rate * 0.45 / f));
    // A decaying sine as a two-term recurrence: no Math.sin per sample, so a phone
    // can render the note while it plays.
    function partial(hz, ph, amp, decay) {
      var w = TAU * hz / rate, r = Math.exp(-decay / rate), c = 2 * r * Math.cos(w), r2 = r * r;
      var y1 = amp * Math.sin(ph - w) / r, y2 = amp * Math.sin(ph - 2 * w) / r2;
      for (var i = 0; i < n; i++) { var y = c * y1 - r2 * y2; out[i] += y; y2 = y1; y1 = y; }
    }
    for (var h = 1; h <= top; h++) {
      var fh = f * h * Math.sqrt(1 + B * h * h), amp = Math.pow(h, -1.25) * (h % 7 === 0 ? 0.3 : 1);
      var fast = 1.2 + 0.55 * h + midi / 60;
      // Two strings a hair apart give the slow bloom after the strike.
      partial(fh, h * 1.7, amp * 0.7, fast);
      partial(fh * 1.0006, h * 1.7, amp * 0.3, fast * 0.32);
    }
    var rnd = noise(midi + 500), lp = 0, m = Math.min(n, Math.floor(rate * 0.03));
    for (var k = 0; k < m; k++) { lp += 0.25 * (rnd() - lp); out[k] += lp * 0.35 * (1 - k / m); } // the hammer
    return out;
  }
  function organ(midi, rate, n) {
    var out = new Float32Array(n), f = freq(midi), bars = [[0.5, 0.5], [1, 1], [1.5, 0.35], [2, 0.5], [3, 0.16], [4, 0.1]];
    for (var i = 0; i < n; i++) {
      var t = i / rate, vib = 0.0022 * Math.sin(TAU * 5.8 * t) / 5.8 * f, v = 0;
      for (var b = 0; b < bars.length; b++) v += bars[b][1] * Math.sin(TAU * bars[b][0] * (f * t + vib));
      out[i] = v * (1 + 0.1 * Math.sin(TAU * 5.8 * t + 1));
    }
    return out;
  }
  function drum(patch, rate, n) {
    var out = new Float32Array(n), rnd = noise(patch.length * 97 + patch.charCodeAt(0)), i, t, phase = 0;
    if (patch === 'kick') {
      for (i = 0; i < n; i++) {
        t = i / rate; phase += TAU * (48 + 105 * Math.exp(-t * 34)) / rate;
        out[i] = Math.sin(phase) * Math.exp(-t * 9.5) + 0.22 * rnd() * Math.exp(-t * 260);
      }
      return out;
    }
    if (patch === 'rim') {
      for (i = 0; i < n; i++) { t = i / rate; out[i] = Math.exp(-t * 75) * (Math.sin(TAU * 1680 * t) + 0.6 * Math.sin(TAU * 820 * t)) + 0.3 * rnd() * Math.exp(-t * 300); }
      return out;
    }
    if (patch === 'snare') {
      var hp = 0, hx = 0;
      for (i = 0; i < n; i++) {
        t = i / rate; var x = rnd(); hp = 0.82 * (hp + x - hx); hx = x;
        out[i] = hp * 0.72 * Math.exp(-t * 17) + 0.6 * Math.exp(-t * 26) * (Math.sin(TAU * 186 * t) + 0.5 * Math.sin(TAU * 331 * t));
      }
      return out;
    }
    // Cymbals and shaker: high-passed noise over a cluster of clashing partials.
    var C = { hat: [62, 0.5, 0.9], open: [9, 0.5, 0.9], ride: [4.2, 1, 0.84], crash: [2, 0.55, 0.8], shaker: [44, 0, 0.93] }[patch];
    var partials = patch === 'ride' ? [3170, 4310, 5390, 6870, 8130] : [4130, 5870, 6510, 8390, 9730];
    var h1 = 0, x1 = 0, h2 = 0, x2 = 0;
    for (i = 0; i < n; i++) {
      t = i / rate; var r0 = rnd(), met = 0;
      if (C[1]) for (var k = 0; k < partials.length; k++) if (partials[k] < rate * 0.45) met += Math.sin(TAU * partials[k] * t + k) > 0 ? 0.2 : -0.2;
      var src = r0 * (patch === 'ride' ? 0.35 : 0.8) + met * C[1];
      h1 = C[2] * (h1 + src - x1); x1 = src; h2 = C[2] * (h2 + h1 - x2); x2 = h1;
      var env = Math.exp(-t * C[0]);
      if (patch === 'ride') env = 0.55 * Math.exp(-t * 38) + 0.45 * env;      // the ping, then the wash
      if (patch === 'shaker') env = Math.min(1, t / 0.018) * Math.exp(-Math.max(0, t - 0.018) * 55);
      out[i] = h2 * env;
    }
    return out;
  }

  function render(patch, midi, rate) {
    var P = PATCHES[patch];
    if (!P) return null;
    var n = Math.max(64, Math.round(P.seconds * rate));
    var out = P.tune === false ? drum(patch, rate, n)
      : patch === 'ep' ? epiano(midi, rate, n) : patch === 'piano' ? piano(midi, rate, n) : patch === 'organ' ? organ(midi, rate, n)
        : pluck(STRINGS[patch], midi, rate, n);
    var peak = 0, i;
    for (i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
    var g = peak > 0 ? P.peak / peak : 0;
    // No clicks: a short fade in (shorter on drums) and a real fade out.
    var a = Math.round(rate * (P.tune === false ? 0.0006 : 0.002)), z = Math.min(Math.round(n / 4), Math.round(rate * 0.08));
    for (i = 0; i < n; i++) out[i] *= g * Math.min(1, i / a) * Math.min(1, (n - 1 - i) / z);
    return out;
  }
  // Drums need their highs; everything tuned here is soft above 10 kHz.
  function rateFor(patch) { return PATCHES[patch] && PATCHES[patch].tune === false ? 44100 : 24000; }
  // Neighboring notes share a buffer and are bent up to a semitone by playback rate.
  function zone(patch, midi) { return PATCHES[patch].tune === false ? 0 : Math.round(midi / 2) * 2; }

  var API = { PATCHES: PATCHES, render: render, rateFor: rateFor, zone: zone, freq: freq };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (typeof window !== 'undefined') window.BandVoices = API;
})(typeof window !== 'undefined' ? window : this);
