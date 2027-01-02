/* =====================================================================
 * band-pack.js  -  the recorded instruments: download once, keep, decode
 * ---------------------------------------------------------------------
 *   open({ base, progress }) -> Promise of { sample(key), keys, bytes, saved }
 *       base      the folder holding band-pack/ (ends in a slash)
 *       saved     false when this browser could not keep them for the next time
 *       progress  called with (bytes so far, bytes in all) while downloading
 *   sample(key)   one note as Float32Array at 24 kHz, or undefined. Decoded the
 *                 first time it is asked for.
 *
 * A pack folder (band-pack/v1/) never changes once it has shipped. New sounds
 * are a new folder, so an old app and a new one never read each other's files.
 * The recordings are one file, samples.bin. index.json says what is in it:
 *   { bytes, sha256, keys: [[key, samples], ...] } in file order.
 * Two samples share three bytes, 12 bits each, and the value read is v * |v|, which
 * keeps the quiet end of a note clean.
 *
 * The file lives in its own cache, not the app's: an app update empties that one,
 * and nobody should download the band twice. sw.js leaves these requests alone.
 * Every recording's source and license: band-pack/v1/manifest.json and CREDITS.txt.
 * Built by music/dev/build-band-pack.js.
 *
 * Runs in band-worker.js and in Node tests. The page loads it only for CACHE, the
 * name to look under. Exposes BandPack. music/sw.js CORE
 * must precache this file (not the recordings).
 * ===================================================================== */
(function (global) {
  'use strict';
  // BANK: the sha256 of samples.bin. It names the cache, so other recordings never
  // pass for these, and an older set is dropped once this one is in.
  var VERSION = 'v1', BANK = 'c406e3b2856781a9304c606ca85953d581f2b0354b8cfa10d86cea918501f73a';
  var CACHE = 'band-pack-' + BANK.slice(0, 12), PATIENCE = 15000;

  function decode(bytes) {
    var out = new Float32Array(Math.floor(bytes.length / 3) * 2), q = 0;
    for (var j = 0; j + 2 < bytes.length; j += 3) {
      var mid = bytes[j + 1], a = ((bytes[j] << 4) + (mid >> 4) - 2048) / 2047, b = (((mid & 15) << 8) + bytes[j + 2] - 2048) / 2047;
      out[q++] = a * Math.abs(a); out[q++] = b * Math.abs(b);
    }
    return out;
  }
  // bytes: the whole samples.bin. index: the parsed index.json.
  function read(bytes, index) {
    var at = {}, from = 0, done = {};
    index.keys.forEach(function (k) { var n = k[1] * 3 / 2; at[k[0]] = [from, from + n]; from += n; });
    if (from !== bytes.length || from !== index.bytes) throw new Error('band-pack: the recordings do not match their index');
    return {
      saved: true, bytes: from, keys: index.keys.map(function (k) { return k[0]; }),
      sample: function (key) {
        if (!done[key] && Object.prototype.hasOwnProperty.call(at, key)) done[key] = decode(bytes.subarray(at[key][0], at[key][1]));
        return done[key];
      }
    };
  }
  function hex(buffer) { return Array.prototype.map.call(new Uint8Array(buffer), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join(''); }
  function verify(bytes, index) {
    if (bytes.length !== index.bytes) return Promise.reject(new Error('band-pack: the download stopped early'));
    var subtle = global.crypto && global.crypto.subtle; // missing only where the page is not secure
    if (!subtle) return Promise.resolve(bytes);
    return subtle.digest('SHA-256', bytes).then(function (d) {
      if (hex(d) !== BANK) throw new Error('band-pack: the download is damaged');
      return bytes;
    });
  }
  // Bars on the phone but no data: give up, so the band can start without the recordings.
  function inTime(promise, ms) {
    var timer;
    return Promise.race([promise, new Promise(function (_, no) { timer = setTimeout(function () { no(new Error('band-pack: the download stalled')); }, ms); })])
      .then(function (x) { clearTimeout(timer); return x; }, function (e) { clearTimeout(timer); throw e; });
  }
  function download(url, total, progress, patience) {
    return inTime(global.fetch(url), patience).then(function (res) {
      if (!res.ok) throw new Error('band-pack: ' + res.status);
      if (!res.body || !res.body.getReader) return res.arrayBuffer().then(function (b) { return new Uint8Array(b); });
      var reader = res.body.getReader(), got = 0, parts = [];
      return (function next() {
        return inTime(reader.read(), patience).then(function (r) {
          if (!r.done) { parts.push(r.value); got += r.value.length; progress(Math.min(got, total), total); return next(); }
          var out = new Uint8Array(got), p = 0;
          parts.forEach(function (x) { out.set(x, p); p += x.length; });
          return out;
        }, function (e) { reader.cancel().catch(function () {}); throw e; });
      })();
    });
  }
  function open(o) {
    var dir = o.base + 'band-pack/' + VERSION + '/', progress = o.progress || function () {}, patience = o.patience || PATIENCE, store = null, saved = true;
    function kept(name) { return store ? store.match(dir + name).then(function (r) { return r || null; }) : Promise.resolve(null); }
    function keep(name, body, type) {
      // A full phone still plays the band, it just downloads it again next time.
      return store ? store.put(dir + name, new Response(body, { headers: { 'Content-Type': type } })).catch(function () { saved = false; }) : (saved = false, null);
    }
    var cache = global.caches ? global.caches.open(CACHE).catch(function () { return null; }) : Promise.resolve(null);
    return cache.then(function (c) { store = c; return Promise.all([kept('index.json'), kept('samples.bin')]); }).then(function (have) {
      if (have[0] && have[1]) {
        return Promise.all([have[0].json(), have[1].arrayBuffer()]).then(function (x) { return verify(new Uint8Array(x[1]), x[0]).then(function (b) { return read(b, x[0]); }); }).catch(fresh);
      }
      return fresh();
    });
    function fresh() {
      return inTime(global.fetch(dir + 'index.json'), patience).then(function (res) {
        if (!res.ok) throw new Error('band-pack: ' + res.status);
        return res.json();
      }).then(function (index) {
        return download(dir + 'samples.bin', index.bytes, progress, patience).then(function (bytes) { return verify(bytes, index); }).then(function (bytes) {
          var pack = read(bytes, index);
          return Promise.resolve(keep('samples.bin', bytes, 'application/octet-stream')).then(function () { return keep('index.json', JSON.stringify(index), 'application/json'); }).then(function () { pack.saved = saved; return saved ? sweep() : null; }).then(function () { return pack; });
        });
      });
    }
    // Recordings an older app version kept are of no use to this one.
    function sweep() {
      if (!store) return null;
      return global.caches.keys().then(function (names) {
        return Promise.all(names.map(function (n) { return n.indexOf('band-pack-') === 0 && n !== CACHE ? global.caches.delete(n) : null; }));
      }).catch(function () {});
    }
  }

  var API = { VERSION: VERSION, BANK: BANK, CACHE: CACHE, open: open, read: read, decode: decode };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else global.BandPack = API;
})(typeof self !== 'undefined' ? self : global);
