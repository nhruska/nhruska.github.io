/* The wide layout must never reach a phone. Two halves: every rule in desk.css
 * is scoped to .desk, and .desk's media query excludes phones either way up.
 * Plus the keyboard map, which is pure. */
'use strict';
var fs = require('fs'), path = require('path'), assert = require('assert');
var dir = path.join(__dirname, '..', 'music');
var css = fs.readFileSync(path.join(dir, 'shared/desk.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
var Desk = require('../music/shared/desk.js');
var n = 0;
function ok(v, m) { n++; assert.ok(v, m); }

// Split a selector list on commas that are not inside :is(...) / :not(...).
function split(sel) {
  var out = [], d = 0, cur = '';
  sel.split('').forEach(function (c) {
    if (c === '(') d++; if (c === ')') d--;
    if (c === ',' && !d) { out.push(cur.trim()); cur = ''; } else cur += c;
  });
  out.push(cur.trim());
  return out;
}
var rules = css.match(/[^{}]+(?=\{[^{}]*\})/g).map(function (s) { return s.trim(); });
ok(rules.length > 60, 'desk.css parsed: ' + rules.length + ' rules');
rules.forEach(function (sel) {
  split(sel).forEach(function (one) {
    // .deskKeys is the wide screen's own element; its base rule hides it.
    ok(/^\.desk[ .:[]/.test(one) || one === '.deskKeys', 'unscoped rule in desk.css: ' + one);
  });
});

// The gate's numbers against real screens.
var m = /min-width:(\d+)px\) and \(min-height:(\d+)px/.exec(Desk.WIDE);
function wide(w, h) { return w >= +m[1] && h >= +m[2]; }
[[412, 915], [915, 412], [360, 740], [740, 360], [448, 998], [998, 448], [320, 568]].forEach(function (s) { ok(!wide(s[0], s[1]), 'phone ' + s + ' must not match'); });
[[1366, 657], [1280, 720], [1440, 900], [1024, 768], [768, 1024], [744, 1133]].forEach(function (s) { ok(wide(s[0], s[1]), 'wide screen ' + s + ' must match'); });

function act(k, o) { return Desk.action(Object.assign({ key: k, playArea: true }, o)); }
ok(act(' ') === 'playPause' && act('ArrowLeft') === 'prev' && act('ArrowRight') === 'next' && act('/') === 'search' && act('Escape') === 'back', 'the four shortcuts');
['typing', 'layer', 'mod'].forEach(function (f) { var o = {}; o[f] = true; [' ', 'ArrowLeft', 'ArrowRight', '/'].forEach(function (k) { ok(act(k, o) === null, k + ' is inert when ' + f); }); });
ok(act(' ', { control: true }) === null, 'Space belongs to a control reached by keyboard');
ok(act('ArrowRight', { playArea: false }) === null && act(' ', { playArea: false }) === 'playPause', 'off Songs only Space still plays');
ok(act('Escape', { typing: true }) === 'leaveField' && act('q') === null, 'Escape in a field leaves the field');
console.log('desk-gate: ' + n + ' checks passed');
