/* =====================================================================
 * band-css-lint.test.js - keeps the built-in band inside the app's
 * design system (engineering-wiki/ux-philosophy/component-conventions.md).
 * ---------------------------------------------------------------------
 * band.css may lay things out. It may not invent a radius or a control:
 * every tappable thing the band draws is an existing primitive, except the two
 * instruments themselves, a fret (.nk-pad) and a player's lane (.bv-lane).
 * It writes no color and re-points none of the app's tokens, so the band always
 * follows the person's theme and accent. --bv- names are sizes.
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
const js = read('music/shared/band-ui.js') + read('music/shared/band-neck.js') + read('music/shared/band-lanes.js');
const html = read('music/play/index.html');

let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ✓ ' + name); } catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + e.message); } }

test('the stylesheet has real rules and its comments strip clean', () => {
  assert.ok(css.indexOf('*/') < 0 && (css.match(/\{/g) || []).length > 20);
});
test('the band writes no color, script included: it follows the theme and the accent', () => {
  assert.deepStrictEqual(js.match(/['"`]#[0-9a-fA-F]{3,8}['"`]|\b(?:rgb|hsl)a?\(|(?:fillStyle|strokeStyle|shadowColor)\s*=\s*['"`]/g) || [], []);
  assert.deepStrictEqual(css.match(/#[0-9a-fA-F]{3,8}\b(?![^{}]*\{)|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\s*\(/g) || [], []);
  const painted = css.match(/(?:color|background|border|outline|box-shadow|fill|stroke)[\w-]*\s*:[^;}]*/g) || [];
  assert.ok(painted.length > 30, 'found only ' + painted.length);
  const names = /\b(?:white|black|gr[ae]y|silver|red|orange|amber|yellow|gold|green|lime|teal|cyan|aqua|blue|navy|purple|violet|magenta|pink|brown)\b/;
  assert.deepStrictEqual(painted.filter((r) => names.test(r.replace(/var\([^)]*\)/g, ''))), []);
});
test('the band keeps the page\'s theme: no color scheme, and no app token set here', () => {
  assert.ok(!/color-scheme\s*:/.test(css));
  const set = [...css.matchAll(/[{;\s](--[\w-]+)\s*:/g)].map((m) => m[1]);
  assert.ok(set.length >= 3);
  // --csh-bg is the chip row's own knob: the surface its edge fades into.
  assert.deepStrictEqual(set.filter((n) => !/^--bv-(h|tall)$/.test(n) && n !== '--csh-bg'), []);
});
test('every token is the app\'s own (songbook.css), a fretboard dot color, or a --bv- one the band defines', () => {
  const names = [...new Set([...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]))];
  assert.ok(names.length >= 6);
  const has = (n, where) => new RegExp(n + '\\s*:').test(where);
  const set = (n) => has(n, css) || js.includes("setProperty('" + n + "'");
  assert.deepStrictEqual(names.filter((n) => n !== '--k-gap' && !(/^--bv-/.test(n) ? set(n) : has(n, /^--kx-/.test(n) ? tracks : songbook))), []);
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
