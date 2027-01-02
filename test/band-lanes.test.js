/* The drawn bar on the band card: where a note's mark sits, and how the bars wrap.
   What it draws comes from the engine (band-engine.test.js, band-recorded.test.js);
   the picture itself is checked in test/pw/scenarios/band-view.json. */
'use strict';
var assert = require('assert');
var L = require('../music/shared/band-lanes.js');
var S = require('../music/shared/band-score.js');
var n = 0;
function ok(c, m) { assert.ok(c, m); n++; }
function eq(a, b, m) { assert.deepStrictEqual(a, b, m); n++; }

eq(L.LANES, S.LANES, 'the same four players, in the same order');

// Every mark stays inside its row, whatever the note and however low the row.
[22, 44, 85].forEach(function (row) {
  L.LANES.forEach(function (lane) {
    for (var midi = 0; midi < 128; midi++) { var m = L.mark({ lane: lane, midi: midi }, row); assert.ok(m.y >= 0 && m.y + m.thick <= row && m.thick >= 2, lane + ' ' + midi + ' in ' + row); }
  });
  n++;
});
function y(lane, midi) { return L.mark({ lane: lane, midi: midi }, 60).y; }
ok(y('bass', 30) > y('bass', 40) && y('keys', 50) > y('keys', 70) && y('guitar', 50) > y('guitar', 70), 'a higher note sits higher');
ok(y('drums', 36) > y('drums', 38) && y('drums', 38) > y('drums', 42), 'kick low, snare in the middle, hats on top');
eq(y('drums', 38), y('drums', 40), 'both snares on one line');

// Up to eight bars on one line, then two even lines where they fit.
eq([1, 4, 8, 12, 16, 20, 24].map(L.columns), [1, 4, 8, 6, 8, 10, 8]);
for (var b = 1; b <= 64; b++) assert.ok(L.columns(b) >= 1 && L.columns(b) <= 10, 'a bar number keeps room at ' + b);
n++;

var h = L.html();
eq(h.lanes.match(/data-lane="(\w+)"/g).length, 4);
eq((h.bars.match(/<i>/g) || []).length, 4, 'one light for each beat');
ok(/<canvas aria-hidden="true">/.test(h.lanes) && !/style=/.test(h.lanes + h.bars));
console.log('band-lanes.test.js: ' + n + ' checks passed');
