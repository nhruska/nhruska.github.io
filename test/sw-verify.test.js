/* =====================================================================
 * sw-verify.test.js  -  regression guard for the Service Worker's CORE
 * precache list (S-HARDEN A6, analysis-refactor-enhance-20260704).
 * ---------------------------------------------------------------------
 * "the law" (music/engineering-wiki/systems/offline-pwa.md) - every file the
 * app needs offline must be in music/sw.js's CORE array - had ZERO automated
 * verification; several missions have independently bumped CACHE. Asserts,
 * from the REAL sw.js + play/index.html source (regex-extracted; both are
 * classic <script>-tag files, no module boundary to require()):
 *
 *   (a) every CORE-listed relative path resolves to a real file/dir on disk.
 *   (b) every shared/*.js file loaded via a <script src> tag in
 *       play/index.html is precached in CORE - the actual A6 gap this test
 *       caught on its first run: shared/list-item.js, shared/repertoire.js
 *       and shared/repertoire-form.js were all script-tagged but had never
 *       been added to CORE (fixed in the same commit, CACHE v86->v87).
 *
 * The CACHE-bump-vs-diff check (did CACHE actually change when shared/play
 * files did?) needs git history a unit test doesn't have access to -
 * see scripts/check-cache-bump.sh for that half of A6.
 * Run: node test/sw-verify.test.js
 * ===================================================================== */
'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');

var MUSIC_ROOT = path.join(__dirname, '..', 'music');
var SW_PATH = path.join(MUSIC_ROOT, 'sw.js');
var INDEX_PATH = path.join(MUSIC_ROOT, 'play', 'index.html');

var swSrc = fs.readFileSync(SW_PATH, 'utf8');
var indexSrc = fs.readFileSync(INDEX_PATH, 'utf8');

// Extract the `var CORE = [ ... ];` array literal's string entries. CORE only
// ever holds single-quoted relative-path string literals (no expressions,
// no concatenation) - a regex over the array body is safe and avoids
// eval()-ing app source inside the test runner.
function extractCore(src) {
  var m = /var CORE = \[([\s\S]*?)\];/.exec(src);
  if (!m) throw new Error('sw-verify: could not find "var CORE = [...]" in sw.js - has the declaration shape changed?');
  // Strip `//` line comments FIRST - several CORE-adjacent comments contain an
  // apostrophe (e.g. "the play app's Tracks tab"), which would otherwise pair
  // up with a real string-literal quote and throw off every match after it.
  // Safe because no CORE path ever contains "//".
  var body = m[1].split('\n').map(function (line) {
    var idx = line.indexOf('//');
    return idx === -1 ? line : line.slice(0, idx);
  }).join('\n');
  var paths = [];
  var re = /'([^']+)'/g, mm;
  while ((mm = re.exec(body))) paths.push(mm[1]);
  return paths;
}

// Extract every shared/*.js path from <script src="../shared/X.js"> tags in
// play/index.html, normalized to the same './shared/X.js' shape CORE uses.
function extractSharedScriptTags(src) {
  var out = [];
  // The `?v=<VERSION>` cache-buster (scripts/stamp-asset-versions.py, added
  // 2026-09-03 to kill the mixed-build bug) is NOT part of the resource
  // identity - CORE precaches bare paths, so strip the query before comparing.
  // Matching `[^"?]+` rather than `[^"]+` is what keeps this test asserting the
  // precache correspondence instead of silently extracting zero tags.
  var re = /<script src="\.\.\/shared\/([^"?]+\.js)(?:\?v=[^"]*)?"><\/script>/g, mm;
  while ((mm = re.exec(src))) out.push('./shared/' + mm[1]);
  return out;
}

var corePaths = extractCore(swSrc);
var scriptPaths = extractSharedScriptTags(indexSrc);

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

test('CORE array was actually extracted (extraction sanity check)', function () {
  assert.ok(corePaths.length > 10, 'expected a substantial CORE list, got ' + corePaths.length + ' entries - extraction likely broken');
});

test('play/index.html script tags were actually extracted (extraction sanity check)', function () {
  assert.ok(scriptPaths.length > 10, 'expected several shared/*.js script tags, got ' + scriptPaths.length + ' - extraction likely broken');
});

corePaths.forEach(function (p) {
  test('CORE entry resolves to a real file/dir: ' + p, function () {
    var abs = path.join(MUSIC_ROOT, p);
    assert.ok(fs.existsSync(abs), 'CORE lists ' + p + ' but nothing exists at ' + abs);
  });
});

test('(A6) every shared/*.js <script src> in play/index.html is precached in CORE', function () {
  var missing = scriptPaths.filter(function (p) { return corePaths.indexOf(p) === -1; });
  assert.deepStrictEqual(missing, [], 'script-tagged but NOT in CORE (an install before ever going online 404s on these offline): ' + missing.join(', '));
});

test('(A5) esc.js specifically is both script-tagged and precached', function () {
  assert.ok(scriptPaths.indexOf('./shared/esc.js') !== -1, 'esc.js must be <script src>-loaded in play/index.html (before its consumers)');
  assert.ok(corePaths.indexOf('./shared/esc.js') !== -1, 'esc.js must be listed in sw.js CORE');
});

/* ---- offline resilience (operator UAT 2026-07-18: "I lost my Internet and
 * app wouldn't load") ---------------------------------------------------
 * The failure was bars-but-no-data: fetch() neither succeeds nor rejects for
 * tens of seconds, and network-first with no deadline strands the user on a
 * spinner even though the whole app sits in cache. These pin the deadline
 * race in sw.js and the connectivity UX in play/index.html. A REQUEST-LEVEL
 * hang can't be simulated by Playwright's set_offline, so the deadline is a
 * source contract here; the true-offline boot itself is proven end-to-end by
 * test/pw/scenarios/offline-boot.json. */
var swSrc = fs.readFileSync(path.join(__dirname, '..', 'music', 'sw.js'), 'utf8');
var playSrc = fs.readFileSync(path.join(__dirname, '..', 'music', 'play', 'index.html'), 'utf8');

test('sw.js: cached requests race the network against NET_DEADLINE_MS (bars-but-no-data never hangs the boot)', function () {
  assert.ok(/var NET_DEADLINE_MS = \d+/.test(swSrc), 'NET_DEADLINE_MS must exist');
  assert.ok(/Promise\.race\(/.test(swSrc), 'the same-origin handler must race the network against the deadline');
  assert.ok(/resolve\(cached\)/.test(swSrc), 'the deadline branch must resolve with the CACHED copy');
  assert.ok(/if \(!cached\) return answered;/.test(swSrc), 'a cache MISS must still wait for the network in full (first visits are never time-boxed)');
});

test('play/index.html: the OFFLINE pill + one-shot saved-for-offline cue are wired', function () {
  assert.ok(/id="offlinePill"/.test(playSrc), 'the appbar must carry the offline pill');
  assert.ok(/addEventListener\('online'/.test(playSrc) && /addEventListener\('offline'/.test(playSrc), 'the pill must track online/offline events');
  assert.ok(/music\.offlineReadyCued\.v1/.test(playSrc), 'the saved-for-offline confirmation must be a one-shot (localStorage-keyed) cue');
  assert.ok(/Saved to this device - your songs, chords and tuner work without internet/.test(playSrc), 'the cue copy leads with FUNCTIONAL VALUE (operator UAT 2026-07-18: no "now" framing - name what the user gets)');
  assert.ok(/not saved for offline yet/.test(playSrc), 'the Settings readiness line must answer "ready for offline?" in plain words, with the fix stated');
});

// (b) only follows the tags that exist, so deleting a tag AND its CORE entry
// together passed it: #367 re-merged a stale branch and silently dropped
// musician-profile.js that way. This asserts from the files on disk instead.
test('play/index.html: every shared/*.js module is script-tagged (a dropped tag silently turns its feature off)', function () {
  // The band's worker and what only it loads: the next test follows that chain instead.
  var NOT_SCRIPT_TAGGED = ['chords-guitar.js', 'chords-ukulele.js', 'band-worker.js', 'band-pack.js'];
  var page = fs.readFileSync(path.join(__dirname, '..', 'music', 'play', 'index.html'), 'utf8');
  var missing = fs.readdirSync(path.join(__dirname, '..', 'music', 'shared'))
    .filter(function (f) { return /\.js$/.test(f) && NOT_SCRIPT_TAGGED.indexOf(f) < 0; })
    .filter(function (f) { return page.indexOf('<script src="../shared/' + f + '?') < 0; });
  assert.deepStrictEqual(missing, [], 'shared modules with no script tag: ' + missing.join(', '));
});

test('the band worker is reachable from the page and precached, with everything it imports', function () {
  var read = function (f) { return fs.readFileSync(path.join(MUSIC_ROOT, 'shared', f), 'utf8'); };
  assert.ok(scriptPaths.indexOf('./shared/band-recorder.js') >= 0 && /band-worker\.js/.test(read('band-recorder.js')), 'the page loads band-recorder.js, which starts band-worker.js');
  var imports = (read('band-worker.js').match(/band-[a-z]+\.js/g) || []).filter(function (f) { return f !== 'band-worker.js'; });
  assert.ok(imports.indexOf('band-pack.js') >= 0 && imports.indexOf('band-players.js') >= 0, 'the worker imports the players and the pack');
  imports.concat('band-worker.js').forEach(function (f) { assert.ok(corePaths.indexOf('./shared/' + f) >= 0, f + ' must be in CORE'); });
});

test('play/index.html: the restore dialog warns before it replaces the Musician profile', function () {
  var page = fs.readFileSync(path.join(__dirname, '..', 'music', 'play', 'index.html'), 'utf8');
  assert.ok(/Backup\.restoreProfileWarning\(payload\.data\)/.test(page), 'the restore confirm must call restoreProfileWarning');
});

run();
