/* =====================================================================
 * sw.js  -  service worker for the Music app (offline + installable PWA)
 * ---------------------------------------------------------------------
 * Scope is /music/, covering both /music/play/ (the app shell) and
 * /music/shared/ (the engine, profiles, and song catalog). Paths are
 * relative to this file, so the same worker serves the live site and
 * githack preview URLs.
 *
 * Fetch strategy: network-first for same-origin GETs (you get the latest
 * whenever you have signal, falling back to the precache when offline),
 * cache-first for cross-origin assets (fonts, icons).
 *
 * Versioning: CACHE is the deploy version, set to the PR number
 * (music-v<PR#>) so the live build maps 1:1 to its PR. Bump CACHE - and the
 * paired VERSION in shared/build-stamp.js - in any commit that changes a
 * CORE-precached file; scripts/check-cache-bump.sh enforces the pair. Past
 * cache-bump history lives in git log + engineering-wiki/change-history.md.
 * ===================================================================== */
'use strict';
var CACHE = 'music-v402-25';
// Everything precached for offline use. Every shared/*.js that play/index.html
// or play/triad-inversions.html script-tags MUST appear here, or an offline
// install 404s on it (test/sw-verify.test.js guards this). The list order is
// cosmetic - the browser loads by the HTML script order, documented in
// engineering-wiki/systems/runtime-architecture.md.
var CORE = [
  './', './index.html',
  // Live data source for the Tracks tab (the standalone backing-tracks page was retired; its data stays).
  './backing-tracks/tracks.json',
  './play/', './play/index.html', './play/manifest.webmanifest',
  './play/icon.svg', './play/icon-maskable.svg',
  // The chord-inversions deep-dive walkthrough, linked from the Compose tab; precached so it works offline too.
  './play/triad-inversions.html',
  // The one HTML-escape util - loaded before every shared/*.js consumer in both HTML entry points.
  './shared/esc.js',
  './shared/toast.js',
  // Wide-screen layout (laptops + tablets): the gate and its stylesheet.
  './shared/desk.js', './shared/desk.css',
  // The authored version + freshness stamp; its VERSION mirrors CACHE above.
  './shared/build-stamp.js',
  './shared/accordion.js',
  // Versioned localStorage boot-migration runner; loaded before every other shared/*.js consumer.
  './shared/storage-migrate.js',
  './shared/shape-classify.js',
  './shared/diagram-pref.js',
  './shared/nav-history.js',
  './shared/solo-guide.js',
  './shared/context-hints.js',
  './shared/circle.js', './shared/key-explorer.js', './shared/queue.js', './shared/tracks-model.js', './shared/studio-theory.js', './shared/tracks.js', './shared/candidates.js',
  './shared/chord-pack-adapter.js', './shared/sugg.js',
  './shared/list-item.js', './shared/scroll-hint.js', './shared/repertoire.js', './shared/song-templates.js', './shared/competency.js',
  './shared/musician-profile.js',
  './shared/skill-md.js', './shared/zip-store.js',
  './shared/agent-readme.js', './shared/capabilities.js', './shared/jam-link.js', './shared/setup-doc.js',
  './agent/AGENTS.md', './agent/capabilities.json',
  './shared/repertoire-form.js',
  './shared/yt-info.js',
  './shared/playlist-import.js',
  './shared/theory.js', './shared/suggest-model.js', './shared/chord-trail.js', './shared/sheet-render.js', './shared/song-model.js', './shared/song-recipes.js', './shared/song-board.js', './shared/song-board.css', './shared/songbook.js', './shared/tune-flow.js', './shared/tuner.js', './shared/diagram.js',
  './shared/legend.js',
  './shared/notables.js',
  './shared/guidance-level.js',
  './shared/roman-style.js',
  './shared/callouts.js',
  './shared/chord-collapse.js',
 './shared/theme.js', './shared/audio.js',
  './shared/sound.js',
  './shared/practice-engine.js', './shared/practice-theory.js', './shared/note-listener.js', './shared/practice.js', './shared/practice.css',
  './shared/jam-queries.js',
  './shared/band-presets.js', './shared/band-players.js', './shared/band-pack.js', './shared/band-worker.js', './shared/band-recorder.js', './shared/band-score.js', './shared/band-guide.js', './shared/band-voices.js', './shared/band-engine.js', './shared/band-lanes.js', './shared/band-ui.js', './shared/band-neck.js', './shared/band.css', './shared/band-pack/v1/CREDITS.txt', './shared/band-pack/v1/RELEASE.txt',
  './shared/backup.js',
  './shared/songbook.css', './shared/tracks.css', './shared/songs.json',
  './shared/profiles/manifest.json',
  './shared/profiles/ukulele-gcea.js', './shared/profiles/guitar-standard.js',
  './shared/profiles/banjo-gdgbd.js',
  './shared/profiles/mandolin-gdae.js', './shared/profiles/mandola-cgda.js'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) { return c.addAll(CORE); }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      // Only ever touch OUR OWN caches (the 'music-' family) - the origin also
      // hosts the Math app's 'math-' caches (math/sw.js), and wiping those on
      // Music's activate would silently evict Math's offline install.
      return Promise.all(keys.map(function (k) { if (k.indexOf('music-') === 0 && k !== CACHE) return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

// Answer the app's "which build am I actually running?" query. The controlling
// worker replies with its CACHE tag, so Settings can show whether the installed
// PWA has picked up the latest push or is still serving an older precache.
self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'GET_VERSION' && e.ports && e.ports[0]) {
    e.ports[0].postMessage({ version: CACHE });
  }
});

// The bars-but-no-data deadline, shared by BOTH fetch handlers below
// (same-origin network-first, cross-origin cache-first-on-miss). 3.5s is
// generous for a healthy connection's HTML/JS/font answer and short enough
// that a dead one never strands the user on a spinner or freezes a
// render-blocking <link>.
var NET_DEADLINE_MS = 3500;
// Look up ONLY this worker's own cache. The origin-wide caches.match() also
// searches the sibling app's cache (Math and Music share the origin and both
// cache music/shared/*), and could answer with that app's stale copy.
function fromCache(req, opts) {
  return caches.open(CACHE).then(function (c) { return c.match(req, opts); });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  if (!/^https?:/.test(req.url)) return;         // skip chrome-extension: etc. (cache.put would throw)
  if (req.headers.has('range')) return;          // let the browser handle media byte-range itself
  // The band's recordings have a cache of their own (shared/band-pack.js).
  if (/\/shared\/band-pack\/.*\.(bin|json)$/.test(new URL(req.url).pathname)) return;
  var sameOrigin = new URL(req.url).origin === self.location.origin;
  if (sameOrigin) {
    // network-first WITH a cache-fallback deadline. True offline makes fetch()
    // REJECT fast and the catch-fallback below always worked - but a phone
    // that "lost internet" usually has bars-with-no-data, where fetch()
    // neither succeeds nor rejects for tens of seconds and the app hangs on
    // a spinner. When a cached copy exists, the network now gets
    // NET_DEADLINE_MS to answer; past that the cache serves IMMEDIATELY and
    // the (eventual) network response still refreshes the cache in the
    // background for next load. A cache MISS still waits for the network in
    // full - there is nothing to fall back to, and first-visit installs must
    // not be time-boxed. Fresh-when-online is preserved: a healthy network
    // answers well inside the deadline.
    e.respondWith(
      // ignoreSearch: the `?v=<VERSION>` the HTML carries on every local asset
      // (scripts/stamp-asset-versions.py) is a cache-buster, NOT part of the
      // resource identity - CORE precaches the bare paths, so an offline lookup
      // for `songbook.css?v=music-v394-2` must still resolve to `songbook.css`.
      // Online this branch is network-first anyway, so the fresh bytes win.
      fromCache(req, { ignoreSearch: true }).then(function (cached) {
        var netP = fetch(req).then(function (res) {
          if (res && res.status === 200) { var copy = res.clone(); caches.open(CACHE).then(function (c) { return c.put(req, copy); }).catch(function () {}); }
          return res;
        });
        var answered = netP.catch(function () {
          if (cached) return cached;
          if (req.mode === 'navigate') return fromCache('./play/').then(function (shell) { return shell || fromCache('./play/index.html'); });
          return Response.error();
        });
        if (!cached) return answered;
        // Keep the worker alive past the race so the background cache
        // refresh from a late network answer still lands.
        e.waitUntil(netP.catch(function () {}));
        return Promise.race([
          answered,
          new Promise(function (resolve) { setTimeout(function () { resolve(cached); }, NET_DEADLINE_MS); })
        ]);
      })
    );
  } else {
    // cross-origin (fonts/icons): cache-first, they rarely change. A HIT
    // resolves straight from cache with no network touch at all - so it can
    // never hang, and needs no deadline race. A MISS still has to reach the
    // network, and that is exactly where the same class of bug as the
    // same-origin handler above lives: a cross-origin fetch that HANGS
    // (rather than rejects) - a dead font CDN, a stalling proxy - never
    // settles, and an un-timeboxed cache-miss fetch blocks a render-blocking
    // <link> and freezes page parse indefinitely. Race the fetch against
    // NET_DEADLINE_MS; past the deadline, resolve to a failed response so
    // the parser moves on (a missing font/icon is cosmetic, a frozen parse
    // is not) while the fetch stays alive via waitUntil so a late answer
    // still lands in the cache for next time.
    e.respondWith(
      fromCache(req).then(function (cached) {
        if (cached) return cached;
        var netP = fetch(req).then(function (res) {
          if (res && (res.status === 200 || res.type === 'opaque')) { var copy = res.clone(); caches.open(CACHE).then(function (c) { return c.put(req, copy); }).catch(function () {}); }
          return res;
        }).catch(function () { return Response.error(); });
        e.waitUntil(netP.catch(function () {}));
        return Promise.race([
          netP,
          new Promise(function (resolve) { setTimeout(function () { resolve(Response.error()); }, NET_DEADLINE_MS); })
        ]);
      })
    );
  }
});
