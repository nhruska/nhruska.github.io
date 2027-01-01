/* =====================================================================
 * band-css-lint.test.js - keeps the built-in band inside the app's
 * design system (engineering-wiki/ux-philosophy/component-conventions.md).
 * ---------------------------------------------------------------------
 * band.css may lay things out. It may not invent a colour, a radius or a
 * control: every tappable thing the band draws is an existing primitive.
 * Run: node test/band-css-lint.test.js
 * ===================================================================== */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');

const css = strip(read('music/shared/band.css'));
const tracks = strip(read('music/shared/tracks.css'));
const songbook = strip(read('music/shared/songbook.css'));
const js = read('music/shared/band-ui.js') + read('music/shared/band-neck.js');
const html = read('music/play/index.html');

let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ✓ ' + name); } catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + e.message); } }

test('the stylesheet has real rules and its comments strip clean', () => {
  assert.ok(css.indexOf('*/') < 0 && (css.match(/\{/g) || []).length > 20);
});
test('no colour literal: every colour comes from a shared token', () => {
  assert.deepStrictEqual(css.match(/#[0-9a-fA-F]{3,8}\b(?![^{}]*\{)|\b(?:rgb|hsl)a?\s*\(/g) || [], []);
});
test('every token it uses is defined by the app: songbook.css, or the fretboard dot colors in tracks.css', () => {
  const names = [...new Set([...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]))];
  assert.ok(names.length >= 6);
  assert.deepStrictEqual(names.filter((n) => n !== '--k-gap' && !new RegExp(n + '\\s*:').test(/^--kx-/.test(n) ? tracks : songbook)), []);
  assert.ok(/--k-gap\s*:/.test(strip(read('music/shared/desk.css'))));
});
test('every corner radius is a radius token (the beat dots are circles)', () => {
  assert.deepStrictEqual((css.match(/border-radius\s*:[^;}]*/g) || []).filter((r) => !/:\s*(var\(--r-[a-z-]+\)|50%)\s*$/.test(r)), []);
});
test('every button the band draws is an existing primitive, never one of its own', () => {
  const tags = js.match(/<button[^>]*>?/g) || [];
  assert.ok(tags.length >= 9, 'found only ' + tags.length);
  // Bare buttons are the segments of .modeSwitch and .transposeChip, which style their own children.
  const bare = tags.filter((t) => !/class="(chip|iconBtn)\b/.test(t));
  assert.ok(bare.every((t) => /data-bdslow|data-bdfast|data-nk="(?:up|down)"/.test(t) || /^<button class="nk-pad"/.test(t) /* one fret of the playing neck, the only control of its own */ || t === "<button' + (is ? ' class=\"on\"' : '') + ' type=\"button\" role=\"radio\" data-len=\"' + x[0] + '\" aria-checked=\"' + is + '\">"), bare.join('\n'));
  ['modeSwitch', 'transposeChip', 'chipScrollWrap', 'chips'].forEach((c) => {
    assert.ok(new RegExp('class="' + c + '\\b').test(js), 'the band no longer uses .' + c);
    assert.ok(songbook.includes('.' + c + '{'), '.' + c + ' is gone from songbook.css');
  });
});
test('band.css never restyles a control: no fill, font or border on a shared class', () => {
  const rules = css.match(/[^{}]+\{[^}]*\}/g).filter((r) => /\.(chip|chips|iconBtn|modeSwitch|transposeChip|chipScrollWrap|btn)\b[^{,]*\{/.test(r));
  assert.ok(rules.length >= 3);
  rules.forEach((r) => assert.ok(!/(background|font|color|border(?!-radius))[\w-]*\s*:/.test(r.split('{')[1]), r.trim()));
});
test('chord names are Space Mono, like every other chord in the app', () => {
  assert.ok(/\.bd-chord\{[^}]*'Space Mono'/.test(css));
});
test('ALL CSS is external, and the shell links the sheet once', () => {
  assert.ok(!/style\s*=\s*\\?["']/.test(js) && !/<style[\s>]/i.test(js));
  assert.strictEqual((html.match(/<link[^>]+shared\/band\.css[^>]*>/g) || []).length, 1);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
