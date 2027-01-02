/* =====================================================================
 * band-css-lint.test.js - keeps the built-in band inside the app's
 * design system (engineering-wiki/ux-philosophy/component-conventions.md).
 * ---------------------------------------------------------------------
 * band.css may lay things out. It may not invent a radius or a control:
 * every tappable thing the band draws is an existing primitive, except the two
 * instruments themselves, a fret (.nk-pad) and a player's lane (.bv-lane).
 * Its colors live in one block, the stage palette on .bd,.nk, which re-points
 * the app's tokens and names its own --bv- ones. A literal anywhere else fails.
 * Run: node test/band-css-lint.test.js
 * ===================================================================== */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');

const css = strip(read('music/shared/band.css'));
const stage = (css.match(/\.bd,\.nk\{color-scheme:dark;[^}]*\}/g) || []), rest = css.replace(stage[0], '');
const tracks = strip(read('music/shared/tracks.css'));
const songbook = strip(read('music/shared/songbook.css'));
const js = read('music/shared/band-ui.js') + read('music/shared/band-neck.js') + read('music/shared/band-lanes.js');
const html = read('music/play/index.html');

let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ✓ ' + name); } catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + e.message); } }

test('the stylesheet has real rules and its comments strip clean', () => {
  assert.ok(css.indexOf('*/') < 0 && (css.match(/\{/g) || []).length > 20);
});
test('colors are written in the one stage palette and nowhere else, script included', () => {
  assert.strictEqual(stage.length, 1);
  assert.ok(/^(--[\w-]+:[^;]+;?|color-scheme:dark;?)+$/.test(stage[0].replace(/^[^{]*\{|\}$/g, '').replace(/\s+/g, '')), 'the palette block holds tokens only');
  assert.deepStrictEqual(js.match(/['"]#[0-9a-fA-F]{3,8}['"]|\b(?:rgb|hsl)a?\(/g) || [], []);
  assert.deepStrictEqual(rest.match(/#[0-9a-fA-F]{3,8}\b(?![^{}]*\{)|\b(?:rgb|hsl)a?\s*\(/g) || [], []);
});
test('every token is the app\'s own (songbook.css), a fretboard dot color, or a --bv- one the band defines', () => {
  const names = [...new Set([...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]))];
  assert.ok(names.length >= 6);
  const has = (n, where) => new RegExp(n + '\\s*:').test(where);
  const set = (n) => has(n, css) || js.includes("setProperty('" + n + "'");
  assert.deepStrictEqual(names.filter((n) => n !== '--k-gap' && !(/^--bv-/.test(n) ? set(n) : has(n, /^--kx-/.test(n) ? tracks : songbook))), []);
  // What the stage re-points must be a real app token, or nothing follows it.
  const mine = [...stage[0].matchAll(/(--[\w-]+):/g)].map((m) => m[1]);
  assert.deepStrictEqual(mine.filter((n) => !/^--bv-/.test(n) && !has(n, songbook)), []);
  assert.deepStrictEqual(mine.filter((n) => /^--bv-/.test(n) && !css.includes('var(' + n + ')') && !js.includes(n)), [], 'a color nothing uses');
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
  assert.ok(bare.every((t) => /data-bdslow|data-bdfast/.test(t) || /^<button class="(?:nk-pad|bv-lane)"/.test(t) /* one fret, one player's lane: the two controls of its own */ || t === "<button' + (is ? ' class=\"on\"' : '') + ' type=\"button\" role=\"radio\" data-len=\"' + x[0] + '\" aria-checked=\"' + is + '\">"), bare.join('\n'));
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
