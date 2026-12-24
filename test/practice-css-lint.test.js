/* =====================================================================
 * practice-css-lint.test.js - keeps the Practice tab's own stylesheet
 * (music/shared/practice.css) inside the app's design system.
 * ---------------------------------------------------------------------
 * The other CSS lints (consistency-lint, tracks-css-lint, layout-token-
 * lint) name songbook.css / tracks.css / repertoire-form.css. A new
 * stylesheet would sit outside every one of them, so it gets its own
 * gate: it may only COMPOSE the shared tokens, never invent a colour or
 * a radius, and a token it names must really exist (a typo in a custom
 * property name fails silently in a browser - the rule just falls back).
 * Also pins "ALL CSS is external" for the Practice markup.
 * Run: node test/practice-css-lint.test.js
 * ===================================================================== */
'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');

function read(rel) { return fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'); }
var OPEN = '/' + '*', CLOSE = '*' + '/';
function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
var commentRe = new RegExp(esc(OPEN) + '[\\s\\S]*?' + esc(CLOSE), 'g');

var css = read('music/shared/practice.css').replace(commentRe, '');
var songbook = read('music/shared/songbook.css').replace(commentRe, '');
var js = read('music/shared/practice.js');
var html = read('music/play/index.html');

var passed = 0, failed = 0, cases = [];
function test(name, fn) { cases.push([name, fn]); }
function run() {
  cases.forEach(function (c) {
    try { c[1](); passed++; console.log('  ✓ ' + c[0]); }
    catch (e) { failed++; console.log('  ✗ ' + c[0] + '\n      ' + e.message); }
  });
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

test('the stylesheet has real rules and its comments strip clean', function () {
  assert.strictEqual(css.indexOf(CLOSE), -1, 'a stray close-comment token survived');
  assert.ok((css.match(/\{/g) || []).length > 40, 'expected the Practice rules, found almost nothing');
  assert.ok(/\.drill\b/.test(css) && /\.dr-fb\b/.test(css));
});

test('no colour literal: every colour comes from a shared token', function () {
  var hits = css.match(/#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla)\s*\(/g) || [];
  assert.deepStrictEqual(hits, [], 'colour literals in practice.css: ' + hits.join(', '));
});

test('every custom property it uses is defined in songbook.css', function () {
  var used = {}, m, re = /var\(\s*(--[a-zA-Z0-9-]+)/g;
  while ((m = re.exec(css))) used[m[1]] = true;
  var names = Object.keys(used);
  assert.ok(names.length >= 8, 'expected practice.css to compose the shared tokens, found ' + names.length);
  var missing = names.filter(function (n) { return !new RegExp(esc(n) + '\\s*:').test(songbook); });
  assert.deepStrictEqual(missing, [], 'tokens used but never defined: ' + missing.join(', '));
});

test('every corner radius is a radius token', function () {
  var radii = css.match(/border-radius\s*:[^;}]*/g) || [];
  assert.ok(radii.length >= 5);
  var bad = radii.filter(function (r) { return !/border-radius\s*:\s*var\(--r-[a-z-]+\)\s*$/.test(r); });
  assert.deepStrictEqual(bad, [], 'radius literals: ' + bad.join(' | '));
});

test('right and wrong keep the fixed status colours, never the accent', function () {
  var good = css.match(/[^{}]*\.is-good[^{}]*\{[^}]*\}/g) || [], bad = css.match(/[^{}]*\.is-bad[^{}]*\{[^}]*\}/g) || [];
  assert.ok(good.length >= 2 && bad.length >= 2, 'expected is-good / is-bad rules');
  good.concat(bad).forEach(function (rule) {
    assert.ok(!/--accent/.test(rule), 'a right/wrong rule is tied to the accent theme: ' + rule.trim());
  });
  assert.ok(good.some(function (r) { return /var\(--good\)/.test(r); }) && bad.some(function (r) { return /var\(--bad\)/.test(r); }));
});

test('ALL CSS is external: the Practice markup carries no style attribute or style block', function () {
  assert.ok(!/style\s*=\s*\\?["']/.test(js), 'practice.js builds markup with an inline style attribute');
  assert.ok(!/<style[\s>]/i.test(js), 'practice.js injects a style block');
});

test('the app shell links the stylesheet exactly once', function () {
  var links = html.match(/<link[^>]+shared\/practice\.css[^>]*>/g) || [];
  assert.strictEqual(links.length, 1, 'expected one <link> to practice.css, found ' + links.length);
});

run();
