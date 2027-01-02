/* =====================================================================
 * tune-walk.test.js  -  tune a whole instrument by ear, with no microphone
 * Run: node test/tune-walk.test.js
 *
 * Synthesized plucks go through the REAL detectors (tuner.js) into the REAL
 * loop (tune-flow.js), frame by frame, the way guidedLoop does it. Nobody
 * hands the loop an answer: it must work out from the sound alone that a
 * string is in tune and that the next one has been played, while the string
 * before it is still ringing.
 * ===================================================================== */
'use strict';
var assert = require('assert');
var T = require('../music/shared/tuner.js');
var TuneFlow = require('../music/shared/tune-flow.js');
var S = require('./helpers/pluck-synth.js');

var passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n      ' + e.message); }
}

var SR = 48000, WIN = 4096, FPS = 30;   // the smoothing is per frame: slower than this it lags a real phone
var PROFILES = {};
['guitar-standard', 'guitar-dropd', 'guitar-openg', 'ukulele-gcea', 'banjo-gdgbd', 'mandolin-gdae', 'mandola-cgda'].forEach(function (id) {
  PROFILES[id] = require('../music/shared/profiles/' + id + '.js').MusicProfiles[id].strings;
});

// Run `track` through the loop; returns what happened as ['landed:0', ...].
function listen(strings, track) {
  var flow = TuneFlow.create({ strings: strings }), log = [], reading = false, quiet = 0;
  ['landed', 'advance', 'reopen', 'done'].forEach(function (ev) {
    flow.on(ev, function (p) { log.push(ev + (p.index == null ? '' : ':' + p.index)); });
  });
  flow.on('retarget', function () { reading = false; quiet = 0; });
  flow.start();
  for (var at = WIN; at <= track.length; at += Math.round(SR / FPS)) {
    var buf = track.subarray(at - WIN, at), st = flow.state();
    if (!st.target) break;
    var res = T.detectPitchNear(buf, SR, st.target.f), rms = T.rmsOf(buf);
    var voiced = T.voiceGate(res, rms, reading, 0, 0.9, 0.72, 3);
    if (voiced) { reading = true; quiet = 0; } else if (++quiet > 18) reading = false;
    flow.feed(voiced ? 1200 * Math.log2(res.freq / st.target.f) : null, at / SR * 1000,
      st.next && (st.phase === 'landed' || st.settled) ? T.readNext(buf, SR, st.next.target, rms, 0) : null);
  }
  return { log: log, state: flow.state() };
}
function off(f, cents) { return f * Math.pow(2, cents / 1200); }

Object.keys(PROFILES).forEach(function (id) {
  test(id + ': each string plucked flat, then in tune, walks to the end', function () {
    var strings = PROFILES[id], b = S.track(strings.length * 2.4 + 1, SR), want = [];
    strings.forEach(function (s, i) {
      // the tuned string before it is still ringing (0.6 s) when this one is played
      if (i) S.pluck(b, SR, 0.05 + i * 2.4, off(s.f, -40), { amp: 0.3, durSec: 0.85 });
      S.pluck(b, SR, 0.05 + i * 2.4 + (i ? 0.85 : 0), s.f, { amp: 0.3, durSec: 2.15 });
      if (i) want.push('advance:' + i);
      want.push('landed:' + i);
    });
    var got = listen(strings, b);
    assert.deepStrictEqual(got.log.filter(function (e) { return e !== 'done'; }), want);
  });
  test(id + ': one string left ringing never advances', function () {
    var strings = PROFILES[id];
    var b = S.track(4, SR);
    [0.05, 1.3, 2.6].forEach(function (t) { S.pluck(b, SR, t, strings[0].f, { amp: 0.3, sharpCents: 0 }); });
    assert.deepStrictEqual(listen(strings, b).log, ['landed:0']);
  });
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
