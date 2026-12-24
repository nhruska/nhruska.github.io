/* =====================================================================
 * make-practice-wav.js  -  builds the fake-microphone audio for the
 * Practice tab's end-to-end scenario (test/pw/scenarios/practice-find-mic.json).
 * Run: node test/fixtures/make-practice-wav.js
 *
 * Output: test/fixtures/practice-pluck-a2.wav - 3 seconds, one plucked open
 * A string (110 Hz) that dies away before the file ends. Chromium loops the
 * file as the microphone, so the app hears a fresh pluck every 3 seconds.
 * Made with the same synth the node tests use (test/helpers/pluck-synth.js),
 * deterministic, so regenerating it gives the same bytes.
 * ===================================================================== */
'use strict';
var fs = require('fs'), path = require('path');
var S = require('../helpers/pluck-synth.js');

var SR = 16000;                      // plenty for a 110 Hz string, and a small file
var buf = S.track(3.0, SR);
S.pluck(buf, SR, 0.4, 110, { amp: 0.6, decay: 0.45 });
// fade the tail so the loop point is silent (no click, no leftover ring)
for (var i = Math.round(2.4 * SR); i < buf.length; i++) buf[i] *= Math.max(0, 1 - (i - 2.4 * SR) / (0.3 * SR));
var out = path.join(__dirname, 'practice-pluck-a2.wav');
fs.writeFileSync(out, S.wav(buf, SR));
console.log('wrote ' + out + ' (' + fs.statSync(out).size + ' bytes)');
