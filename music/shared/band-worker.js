/* =====================================================================
 * band-worker.js  -  renders the recorded band away from the page
 * ---------------------------------------------------------------------
 * A Web Worker, so the chart and the buttons stay smooth while a section is being
 * made. band-recorder.js is the only thing that talks to it.
 *
 *   in   { id, open: true }            load the recordings
 *        { id, spec }                  render one block (band-players.js)
 *        { id, samples: [name] }       copies of single recordings, for band-neck.js
 *   out  { got, total }                download progress
 *        { id, ok: true, seconds, lanes }, { id, ok: true, samples }
 *        or { id, ok: false, message }
 *
 * lanes hold Float32Arrays, handed over without a copy. The ?v= this file was
 * loaded with goes on to the files it loads. music/sw.js CORE must precache it.
 * ===================================================================== */
'use strict';
importScripts('band-players.js' + self.location.search, 'band-pack.js' + self.location.search);
var opening = null, saved = true, band = null, recordings = null;
function ready() {
  if (!opening) {
    opening = BandPack.open({
      base: self.location.href.split('?')[0].replace(/[^/]*$/, ''),
      progress: function (got, total) { self.postMessage({ got: got, total: total }); }
    }).then(function (pack) { recordings = pack.sample; band = BandPlayers.create(pack.sample); saved = pack.saved; });
    opening.catch(function () { opening = null; }); // the next ask tries again
  }
  return opening;
}
self.onmessage = function (e) {
  var m = e.data, out = [];
  ready().then(function () {
    if (m.open) return { id: m.id, ok: true, saved: saved };
    if (m.samples) {
      var copies = {};
      m.samples.forEach(function (k) { var x = recordings(k); if (x) { copies[k] = x.slice(); out.push(copies[k].buffer); } });
      return { id: m.id, ok: true, saved: saved, samples: copies };
    }
    var r = band.render(m.spec);
    Object.keys(r.lanes).forEach(function (l) { r.lanes[l].forEach(function (d) { out.push(d.buffer); }); });
    return { id: m.id, ok: true, saved: saved, seconds: r.seconds, lanes: r.lanes };
  }).then(function (reply) { self.postMessage(reply, out); }, function (err) {
    self.postMessage({ id: m.id, ok: false, message: String((err && err.message) || err) });
  });
};
