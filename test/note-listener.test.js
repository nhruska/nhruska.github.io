/* =====================================================================
 * note-listener.test.js  -  Find the note: does the mic path tell the truth?
 * Run: node test/note-listener.test.js   (no deps, no microphone)
 *
 * Every case feeds AUDIO (test/helpers/pluck-synth.js: decaying plucks,
 * noise, a voice, the app's own tone) through the REAL detectors in
 * music/shared/tuner.js. Nothing here hands the listener an answer.
 *
 * What is pinned, in the order a player would hit it:
 *   1. every note the drill can ask, on every shipped instrument, is heard
 *   2. a wrong note is named, and only after it has clearly settled
 *   3. the right note in another octave still counts (the mic cannot be
 *      trusted on octaves, so the drill never punishes one)
 *   4. the previous note, still ringing, cannot answer the next question
 *   5. claps, noise, a voice and the app's own sound never mark an answer
 *   6. slightly out of tune is still the right note
 * The "BROKEN ON PURPOSE" cases switch one safeguard off and show the bad
 * outcome appears, so each guard is proven to be the thing doing the work.
 * ===================================================================== */
'use strict';
var assert = require('assert');
var T = require('../music/shared/tuner.js');
var NL = require('../music/shared/note-listener.js');
var PT = require('../music/shared/practice-theory.js');
var S = require('./helpers/pluck-synth.js');

var passed = 0, failed = 0, cases = [];
function test(name, fn) { cases.push([name, fn]); }
function run() {
  cases.forEach(function (c) {
    try { c[1](); passed++; console.log('  ok ' + c[0]); }
    catch (e) { failed++; console.log('  FAIL ' + c[0] + '\n      ' + e.message); }
  });
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

var SR = 48000, WIN = 4096, HOP = 60;
var IDS = ['guitar-standard', 'guitar-dropd', 'guitar-openg', 'ukulele-gcea', 'banjo-gdgbd', 'mandolin-gdae', 'mandola-cgda'];
var PROFILES = {};
IDS.forEach(function (id) { PROFILES[id] = require('../music/shared/profiles/' + id + '.js').MusicProfiles[id]; });
var GTR = PROFILES['guitar-standard'];

// the detectors the app itself uses: the very object practice.js is handed
// (window.Tuner.dsp), which must be the tuner's own functions, not copies
var DSP = T.Tuner.dsp;
assert.strictEqual(DSP.detectPitch, T.detectPitch);
assert.strictEqual(DSP.detectPitchNear, T.detectPitchNear);

function listener(profile, target, knobs, dsp) {
  var o = { dsp: dsp || DSP, band: NL.bandFor(profile.strings, 12) }, k;
  for (k in (knobs || {})) o[k] = knobs[k];
  var L = NL.create(o);
  L.setTarget(target);
  L.arm(0, 0);
  return L;
}
// Walk `buf` through L the way the app's loop does. `hooks` run once their
// time arrives ({at: ms, fn(L, ms)}). Returns every verdict, with its time.
function walk(L, buf, hooks) {
  var out = [], todo = (hooks || []).slice(), unclear = 0;
  S.frames(buf, SR, HOP, WIN, function (w, ms) {
    while (todo.length && ms >= todo[0].at) todo.shift().fn(L, ms);
    var e = L.feedAudio(w, SR, ms);
    if (e && e.type === 'note') { e.at = ms; out.push(e); }
    else if (e) unclear++;
  });
  walk.unclear = unclear;      // nudges ("played, but nothing settled") from the last walk
  return out;
}
function one(profile, target, build, knobs, dsp) {
  var buf = build(S.track(build.seconds || 1.0, SR));
  return walk(listener(profile, target, knobs, dsp), buf);
}
function pc(m) { return ((m % 12) + 12) % 12; }

/* ---------- 1. every askable note, every instrument ---------- */
test('every note Find the note can ask is heard, on all 7 instruments (advanced range)', function () {
  var n = 0, miss = [];
  IDS.forEach(function (id) {
    var p = PROFILES[id];
    PT.findItems(p, 'advanced').forEach(function (it) {
      var b = S.track(0.55, SR); S.pluck(b, SR, 0.1, it.hz);
      var ev = walk(listener(p, it.midi), b);
      n++;
      if (ev.length !== 1 || ev[0].midi !== it.midi || !PT.checkFind(it, ev[0].midi).ok) miss.push(it.id + ' heard ' + (ev[0] && ev[0].midi));
    });
  });
  assert.ok(n > 350, 'swept the whole population, not a sample (' + n + ')');
  assert.deepStrictEqual(miss, [], miss.length + ' of ' + n + ' notes misheard');
});

test('a right answer lands fast: within 250 ms of the pluck', function () {
  var worst = 0;
  PT.findItems(GTR, 'intermediate').forEach(function (it) {
    var b = S.track(0.6, SR); S.pluck(b, SR, 0.1, it.hz);
    var ev = walk(listener(GTR, it.midi), b);
    assert.strictEqual(ev.length, 1, it.id);
    worst = Math.max(worst, ev[0].at - 100);
  });
  assert.ok(worst <= 250, 'slowest right answer took ' + worst + ' ms');
});

/* ---------- 2. wrong notes ---------- */
test('a wrong note is named correctly, and never sooner than a quarter second', function () {
  var n = 0, bad = [], soonest = Infinity;
  IDS.forEach(function (id) {
    var p = PROFILES[id];
    PT.findItems(p, 'intermediate').forEach(function (it, i) {
      if (i % 3) return;                       // every third item keeps the suite quick
      var off = [2, -1, 5][(i / 3) % 3], played = it.midi + off;
      var b = S.track(0.75, SR); S.pluck(b, SR, 0.1, PT.hzOf(played));
      var ev = walk(listener(p, it.midi), b);
      n++;
      var chk = ev[0] && PT.checkFind(it, ev[0].midi);
      if (ev.length !== 1 || ev[0].midi !== played || chk.ok || chk.heard !== PT.pcName(pc(played))) bad.push(it.id + ' +' + off + ' heard ' + (ev[0] && ev[0].midi));
      else soonest = Math.min(soonest, ev[0].at - 100);
    });
  });
  assert.ok(n > 60, 'enough wrong-note cases ran (' + n + ')');
  assert.deepStrictEqual(bad, []);
  assert.ok(soonest >= 250, 'a wrong verdict came after only ' + soonest + ' ms');
});

test('the neighbouring fret (one semitone off) is not mistaken for the target', function () {
  PT.findItems(GTR, 'beginner').forEach(function (it) {
    [1, -1].forEach(function (d) {
      var b = S.track(0.75, SR); S.pluck(b, SR, 0.1, PT.hzOf(it.midi + d));
      var ev = walk(listener(GTR, it.midi), b);
      assert.strictEqual(ev.length, 1, it.id);
      assert.strictEqual(ev[0].midi, it.midi + d, it.id + ' ' + d);
    });
  });
});

/* ---------- 3. octaves ---------- */
test('the right note an octave up or down still counts (pitch class, never the octave)', function () {
  var it = PT.findItems(GTR, 'beginner').filter(function (x) { return x.name === 'G' && x.midi === 55; })[0];
  assert.ok(it, 'open G exists');
  [-12, 12].forEach(function (d) {
    var b = S.track(0.6, SR); S.pluck(b, SR, 0.1, PT.hzOf(it.midi + d));
    var ev = walk(listener(GTR, it.midi), b);
    assert.strictEqual(ev.length, 1);
    assert.ok(PT.checkFind(it, ev[0].midi).ok, 'octave ' + d + ' accepted');
    assert.ok(ev[0].at - 100 <= 250, 'and judged as quickly as any right note');
  });
});

test('a low E with a weak fundamental (the classic octave trap) is never marked wrong', function () {
  var weak = [0.25, 1, 0.8, 0.5, 0.3, 0.2];          // 2nd partial 4x the fundamental
  var lowE = PT.findItems(GTR, 'beginner').filter(function (x) { return x.midi === 40; })[0];
  var b = S.track(0.8, SR); S.pluck(b, SR, 0.1, lowE.hz, { harmonics: weak });
  var ev = walk(listener(GTR, lowE.midi), b);
  assert.strictEqual(ev.length, 1, 'it was heard');
  assert.ok(PT.checkFind(lowE, ev[0].midi).ok, 'heard as E (midi ' + ev[0].midi + ')');
  // and when a DIFFERENT note was asked, the misread octave still names E
  var askF = PT.findItems(GTR, 'beginner').filter(function (x) { return x.midi === 41; })[0];
  var ev2 = walk(listener(GTR, askF.midi), b);
  ev2.forEach(function (e) { assert.strictEqual(pc(e.midi), 4, 'named E, whichever octave'); });
});

/* ---------- 4. the previous note is still ringing ---------- */
function ringOut(targetMidi, knobs) {
  // a loud open A is plucked, THEN the next question appears while it rings
  var b = S.track(2.2, SR); S.pluck(b, SR, 0.05, 110, { decay: 2.5, amp: 0.6 });
  var L = listener(GTR, 52, knobs);
  return walk(L, b, [{ at: 400, fn: function (l, ms) { l.setTarget(targetMidi); l.arm(ms, 150); } }]).filter(function (e) { return e.at > 400; });
}
test('a note still ringing from the last question cannot answer the next one', function () {
  assert.deepStrictEqual(ringOut(41), [], 'ringing A is not marked as a wrong F');
  assert.deepStrictEqual(ringOut(57), [], 'ringing A does not auto-answer a new A either');
  assert.deepStrictEqual(ringOut(45), [], 'not even when the very same pitch is asked again');
});
test('BROKEN ON PURPOSE: with the attack gate off, the ringing note DOES answer', function () {
  var gateOff = { attackRatio: 0, attackAbs: 0, keepRatio: 0 };
  var ev = ringOut(45, gateOff);
  assert.strictEqual(ev.length, 1, 'the attack gate is what prevents this');
  assert.strictEqual(ev[0].midi, 45);
  // and with the two-note guard off as well, it marks a wrong note nobody played
  var bothOff = { attackRatio: 0, attackAbs: 0, keepRatio: 0, ringAbs: 1e9 };
  var ev2 = ringOut(41, bothOff);
  assert.strictEqual(ev2.length, 1);
  assert.strictEqual(pc(ev2[0].midi), 9, 'the old A, reported as the answer to "play F"');
});
function overRing(oldDecay, gapSec, newMidi, target, knobs) {
  var b = S.track(gapSec + 1.3, SR);
  S.pluck(b, SR, 0.05, 110, { decay: oldDecay, amp: 0.5 });              // open A, left ringing
  S.pluck(b, SR, 0.05 + gapSec, PT.hzOf(newMidi), { amp: 0.5 });
  var L = listener(GTR, 52, knobs);
  var ev = walk(L, b, [{ at: 400, fn: function (l, ms) { l.setTarget(target); l.arm(ms, 150); } }]);
  return ev.filter(function (e) { return e.at > 400; });
}
test('a new pluck over a fading note IS judged, right or wrong', function () {
  // the last note was played about two seconds ago and has mostly died away
  var right = overRing(1.0, 1.8, 53, 53);
  assert.strictEqual(right.length, 1);
  assert.strictEqual(right[0].midi, 53, 'heard the new F, not the old A');
  var wrong = overRing(1.0, 1.8, 55, 53);
  assert.strictEqual(wrong.length, 1);
  assert.strictEqual(wrong[0].midi, 55, 'and a wrong G is named as G');
});
test('two notes at once: the old note and phantom notes are never reported', function () {
  // Measured before the guard existed: a right E played over a ringing A came
  // back as "A" (E is A's third harmonic, so together they read as one low A),
  // and a G over that A came back as a phantom G an octave too low.
  var n = 0;
  [[1.0, 0.85], [1.0, 1.2], [1.5, 1.2], [1.5, 1.6], [2.5, 1.2], [2.5, 2.0], [3.5, 2.0], [3.5, 2.6]].forEach(function (c) {
    [[64, 64], [55, 53], [53, 53], [59, 52], [52, 52]].forEach(function (q) {
      var ev = overRing(c[0], c[1], q[0], q[1]); n++;
      ev.forEach(function (e) {   // the octave may be misread, the NOTE may not
        assert.strictEqual(pc(e.midi), pc(q[0]), 'ring ' + c + ', played ' + q[0] + ', asked ' + q[1] + ': heard ' + e.midi);
      });
    });
  });
  assert.strictEqual(n, 40);
});
test('BROKEN ON PURPOSE: without the two-note guard, the OLD note is marked as the answer', function () {
  var ev = overRing(1.5, 1.2, 64, 64, { ringAbs: 1e9 });
  assert.strictEqual(ev.length, 1);
  assert.strictEqual(ev[0].midi, 45, 'a right E would have been marked wrong as "A"');
});
test('KNOWN LIMIT: a new pluck over a still-loud note gets no verdict, and says so', function () {
  // two strings sounding about equally: the mic cannot tell which is the
  // answer. The honest outcome is no mark plus a nudge to play it again.
  var ev = overRing(2.5, 1.2, 53, 53);
  assert.strictEqual(ev.length, 0, 'never a guess');
  assert.ok(walk.unclear >= 1, 'the listener reports that something was played');
});
test('no wrong note is ever marked right, including notes that are harmonics of the target', function () {
  // The riskiest wrong notes are the target's own overtones (a fifth, a third
  // or a seventh up in a higher octave) and its near neighbours.
  var offs = [-19, -7, -5, -2, -1, 1, 2, 5, 7, 19, 28, 31, 34], n = 0, bad = [];
  [40, 43, 44, 45, 49, 52, 57, 60].forEach(function (t) {
    offs.forEach(function (d) {
      var played = t + d;
      if (played < 38 || played > 88) return;
      var b = S.track(0.7, SR); S.pluck(b, SR, 0.1, PT.hzOf(played));
      var ev = walk(listener(GTR, t), b); n++;
      ev.forEach(function (e) { if (pc(e.midi) === pc(t)) bad.push('asked ' + t + ', played ' + played + ', heard ' + e.midi + ' via ' + e.via); });
    });
  });
  assert.ok(n > 80, n + ' cases');
  assert.deepStrictEqual(bad, []);
});

/* ---------- 5. things that are not an answer ---------- */
test('silence, a clap and a burst of noise give no verdict', function () {
  assert.deepStrictEqual(walk(listener(GTR, 52), S.track(1.0, SR)), []);
  var clap = S.track(1.0, SR); S.noiseBurst(clap, SR, 0.2, 0.08, 0.8, 3);
  assert.deepStrictEqual(walk(listener(GTR, 52), clap), []);
  var hiss = S.track(1.2, SR); S.noiseBurst(hiss, SR, 0.1, 1.0, 0.3, 5);
  assert.deepStrictEqual(walk(listener(GTR, 52), hiss), []);
  assert.ok(walk.unclear >= 1, 'a long noise earns the "did not catch that" nudge, never a mark');
});
test('a clap over a ringing string does not hand the verdict to the old string', function () {
  var b = S.track(2.0, SR);
  S.pluck(b, SR, 0.05, 110, { decay: 2.5, amp: 0.5 });
  S.noiseBurst(b, SR, 0.9, 0.08, 0.9, 11);
  var ev = walk(listener(GTR, 52), b, [{ at: 400, fn: function (l, ms) { l.setTarget(41); l.arm(ms, 150); } }]).filter(function (e) { return e.at > 400; });
  assert.deepStrictEqual(ev, []);
});
function voice(knobs) {
  // someone talks or hums: clear and harmonic, but the pitch keeps moving
  var b = S.track(1.8, SR); S.voiceGlide(b, SR, 0.1, 1.5, 196, 262, 0.4);
  return walk(listener(GTR, 40, knobs), b);                    // E asked: not on the glide's path
}
test('a voice (moving pitch) is never marked as a wrong note', function () {
  assert.deepStrictEqual(voice(), []);
});
test('BROKEN ON PURPOSE: without the steadiness bar, the voice IS marked wrong', function () {
  var ev = voice({ wrongMs: 110, wrongSpread: 1e9, clarityWrong: 0 });
  assert.ok(ev.length >= 1, 'the higher bar for "wrong" is what protects the player');
});
test('a short, damped WRONG note gives no verdict, a short RIGHT note still counts', function () {
  var wrong = S.track(0.8, SR); S.pluck(wrong, SR, 0.1, PT.hzOf(54), { durSec: 0.16 });
  assert.deepStrictEqual(walk(listener(GTR, 52), wrong), [], 'too brief to be sure it was wrong');
  var right = S.track(0.8, SR); S.pluck(right, SR, 0.1, PT.hzOf(52), { durSec: 0.16 });
  var ev = walk(listener(GTR, 52), right);
  assert.strictEqual(ev.length, 1);
  assert.strictEqual(ev[0].midi, 52);
});
test('the app\'s own sound is ignored while it plays, and the next pluck is judged', function () {
  var b = S.track(2.2, SR);
  S.tone(b, SR, 0.1, 0.8, PT.hzOf(57), 0.5);                  // "Hear it": the app plays A
  S.pluck(b, SR, 1.4, PT.hzOf(57), { amp: 0.5 });             // then the player plays it
  var L = listener(GTR, 57);
  var ev = walk(L, b, [{ at: 90, fn: function (l) { l.hold(1000); } }]);
  assert.strictEqual(ev.length, 1, 'exactly one verdict');
  assert.ok(ev[0].at > 1400, 'and it came from the pluck (' + ev[0].at + ' ms), not the speaker');
});
test('BROKEN ON PURPOSE: without hold(), the app\'s own tone answers the question', function () {
  var b = S.track(1.2, SR); S.tone(b, SR, 0.1, 0.8, PT.hzOf(57), 0.5);
  var ev = walk(listener(GTR, 57), b);
  assert.strictEqual(ev.length, 1, 'hold() is what stops this');
  assert.ok(ev[0].at < 600);
});

/* ---------- 6. real instruments are never perfectly in tune ---------- */
test('30 cents flat or sharp is still the right note', function () {
  [-30, 30, -40, 40].forEach(function (c) {
    var b = S.track(0.6, SR); S.pluck(b, SR, 0.1, PT.hzOf(52) * Math.pow(2, c / 1200));
    var ev = walk(listener(GTR, 52), b);
    assert.strictEqual(ev.length, 1, c + ' cents');
    assert.strictEqual(ev[0].midi, 52, c + ' cents heard as ' + ev[0].midi);
    assert.ok(Math.abs(ev[0].cents - c) < 12, 'and the cents are reported (' + ev[0].cents.toFixed(1) + ')');
  });
});
test('a quiet pluck in a noisy room is heard, loud room noise alone is not', function () {
  var b = S.track(1.0, SR);
  S.noiseBurst(b, SR, 0, 1.0, 0.02, 21);
  S.pluck(b, SR, 0.3, PT.hzOf(52), { amp: 0.18 });
  var ev = walk(listener(GTR, 52), b);
  assert.strictEqual(ev.length, 1);
  assert.strictEqual(ev[0].midi, 52);
});

/* ---------- the contract around a verdict ---------- */
test('one verdict per question: silent after latching, until arm() is called', function () {
  var b = S.track(1.6, SR);
  S.pluck(b, SR, 0.1, PT.hzOf(52));
  S.pluck(b, SR, 0.9, PT.hzOf(55));
  var L = listener(GTR, 52);
  assert.strictEqual(walk(L, b).length, 1);
  assert.strictEqual(L.state(), 'latched');
  var L2 = listener(GTR, 52);
  var ev = walk(L2, b, [{ at: 700, fn: function (l, ms) { l.setTarget(55); l.arm(ms, 100); } }]);
  assert.strictEqual(ev.length, 2, 're-armed, the second pluck is its own question');
  assert.strictEqual(ev[1].midi, 55);
});
test('a fumbled wrong note followed by the right one is marked right once', function () {
  var b = S.track(1.4, SR);
  S.pluck(b, SR, 0.1, PT.hzOf(54), { durSec: 0.12 });        // brushed the wrong fret
  S.pluck(b, SR, 0.45, PT.hzOf(52));                         // then found it
  var ev = walk(listener(GTR, 52), b);
  assert.strictEqual(ev.length, 1);
  assert.strictEqual(ev[0].midi, 52);
});
test('deterministic: the same audio gives the same verdict, to the millisecond', function () {
  function go() { var b = S.track(0.8, SR); S.pluck(b, SR, 0.1, PT.hzOf(47)); return walk(listener(GTR, 45), b); }
  assert.deepStrictEqual(go(), go());
});
test('the verdict comes from the detectors: deaf detectors hear nothing', function () {
  var stub = { detectPitch: function () { return { freq: -1, clarity: 0 }; }, detectPitchNear: function () { return { freq: -1, clarity: 0 }; }, rmsOf: DSP.rmsOf };
  var b = S.track(0.8, SR); S.pluck(b, SR, 0.1, PT.hzOf(52));
  assert.deepStrictEqual(walk(listener(GTR, 52, null, stub), b), []);
});
test('the search band covers each instrument and no more', function () {
  IDS.forEach(function (id) {
    var p = PROFILES[id], band = NL.bandFor(p.strings, 12);
    var lo = Math.min.apply(null, p.strings.map(function (s) { return s.f; }));
    var hi = Math.max.apply(null, p.strings.map(function (s) { return s.f; })) * 2;
    assert.ok(band.fmin < lo && band.fmin > lo * 0.8, id + ' low edge');
    assert.ok(band.fmax > hi, id + ' high edge');
  });
  assert.deepStrictEqual(NL.bandFor([], 12), { fmin: 60, fmax: 1500, loMidi: 36, hiMidi: 96 });
});

run();
