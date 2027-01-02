/* =====================================================================
 * band-recorder.js  -  the recorded band's speaker
 * ---------------------------------------------------------------------
 * sink(options) is what band-engine.js's transport plays through when the band is
 * the recorded one. band-worker.js turns a block (up to 12 bars, band-score.js
 * blocks) into four lanes of audio. Here they are kept, started on the audio clock
 * and mixed.
 *
 *   ready(blocks)    the context runs, the recordings are here and the first of
 *                    these blocks is rendered. Called inside the tap.
 *   want(blocks)     what is coming, most urgent first. Replaces the last list, so
 *                    dragging the tempo never leaves a queue of stale work.
 *   has(key)         is that block ready?
 *   play(ev, when)   one bar: { key, at } = the block and how far into it. Nothing
 *                    happens while the block already sounding runs on. Another block
 *                    takes over at the bar line.
 *   laneGain, flush, close, time, latency, stats: as band-engine.js sink().
 *
 * The mix is four lanes into one soft clipper, and the clipper is the sound: no
 * compressor and no room here, both are in the recordings and the players.
 *
 * Exposes window.BandRecorder and is require()-able in Node. Loads after
 * band-players.js. music/sw.js CORE must precache this file.
 * ===================================================================== */
(function (global) {
  'use strict';
  function players() { return global.BandPlayers || (typeof module !== 'undefined' && module.exports ? require('./band-players.js') : null); }
  // The worker sits beside this file and carries the same ?v=.
  var HERE = typeof document !== 'undefined' && document.currentScript ? document.currentScript.src : '';
  var FADE = 0.009, KEEP = 2; // blocks kept beyond the ones asked for
  var START_TIMEOUT = 2500;
  var TRIES = 3, RETRY_MS = 600; // a render that fails is tried again, then the band stops and says so

  /* ---- the worker, one for the page ---- */
  var worker = null, calls = {}, serial = 0, watchers = [], saved = true;
  function lost(message) {
    var all = calls;
    if (worker) worker.terminate();
    worker = null; calls = {};
    Object.keys(all).forEach(function (id) { all[id].no(new Error(message)); });
  }
  function start() {
    if (worker) return;
    if (!global.Worker || !HERE) throw new Error('This browser cannot run the recorded band');
    worker = new global.Worker(HERE.replace('band-recorder.js', 'band-worker.js'));
    worker.onerror = function (e) { lost((e && e.message) || 'The recorded band stopped'); };
    worker.onmessage = function (e) {
      var m = e.data, c = calls[m.id];
      if (m.total) { watchers.forEach(function (w) { w(m.got, m.total); }); return; }
      if (!c) return;
      delete calls[m.id];
      if (m.ok) saved = m.saved !== false;
      if (m.ok) c.yes(m); else c.no(new Error(m.message));
    };
  }
  function ask(message) {
    return new Promise(function (yes, no) {
      start();
      message.id = ++serial; calls[serial] = { yes: yes, no: no };
      worker.postMessage(message);
    });
  }
  // Fetch the recordings ahead of the first song.
  function prefetch() { return Promise.resolve().then(function () { return ask({ open: true }); }); }

  function sink(options) {
    var o = options || {}, request = o.ask || ask, LANES = players().LANES;
    var ctx = null, shaper = null, lanes = {}, gains = {}, blocks = {}, used = [], wanted = [], busy = null, waiting = [];
    var epoch = 0, now = null, closed = false, failures = 0, retry = null, onProgress = o.onProgress || function () {};
    var make = o.ctxFactory || function () {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) throw new Error('This browser cannot play audio');
      return new AC({ latencyHint: 'playback' });
    };
    function progress(got, total) { onProgress(got, total); }
    watchers.push(progress);

    function build() {
      ctx = make();
      shaper = ctx.createWaveShaper();
      shaper.curve = players().masterCurve();
      shaper.connect(ctx.destination);
      LANES.forEach(function (l) {
        lanes[l] = ctx.createGain();
        lanes[l].gain.value = gains[l] == null ? 1 : gains[l];
        lanes[l].connect(shaper);
      });
    }
    function keep(key, answer) {
      var made = {};
      LANES.forEach(function (l) {
        var d = answer.lanes[l], b = ctx.createBuffer(d.length, d[0].length, players().RATE);
        d.forEach(function (x, c) { if (b.copyToChannel) b.copyToChannel(x, c); else b.getChannelData(c).set(x); });
        made[l] = b;
      });
      blocks[key] = made; used.push(key);
      var spare = used.filter(function (k) { return !wanted.some(function (w) { return w.key === k; }) && !(now && now.key === k); });
      while (spare.length > KEEP) { var old = spare.shift(); delete blocks[old]; used.splice(used.indexOf(old), 1); }
    }
    function settle() {
      waiting = waiting.filter(function (w) { if (!blocks[w.key]) return true; w.yes(); return false; });
    }
    function work() {
      if (busy || closed || !ctx) return;
      var next = waiting.concat(wanted).filter(function (w) { return !blocks[w.key]; })[0];
      if (!next) return;
      busy = next.key;
      var era = epoch;
      request({ spec: next.spec }).then(function (answer) {
        busy = null; failures = 0;
        if (closed) return;
        // Put to rest while this was being made: only keep it if somebody asks again.
        if (era === epoch || waiting.concat(wanted).some(function (w) { return w.key === next.key; })) keep(next.key, answer);
        settle(); work();
      }, function (err) {
        busy = null;
        failures++;
        // Somebody waits for the start: they hear about it. Mid-song: try again, and
        // broken() tells the transport when to stop waiting.
        if (waiting.length) waiting.splice(0).forEach(function (w) { w.no(err); });
        else if (!closed && failures < TRIES) { clearTimeout(retry); retry = setTimeout(work, RETRY_MS); }
      });
    }
    function fade(voice, t) {
      voice.parts.forEach(function (p) {
        try { p.gain.gain.cancelScheduledValues(t); p.gain.gain.setTargetAtTime(0, t, FADE); p.src.stop(t + 0.065); } catch (e) {}
      });
    }
    var sounding = [];
    function begin(ev, when) {
      var t = Math.max(when, ctx.currentTime), into = ev.at + (t - when), voice = { key: ev.key, t0: t - into, parts: [] };
      LANES.forEach(function (l) {
        var src = ctx.createBufferSource(), gain = ctx.createGain();
        src.buffer = blocks[ev.key][l];
        if (into > 0) { gain.gain.setValueAtTime(0, t); gain.gain.setTargetAtTime(1, t, FADE); }
        src.connect(gain); gain.connect(lanes[l]);
        src.start(t, into);
        src.onended = function () { try { gain.disconnect(); } catch (e) {} voice.left--; if (!voice.left) { var i = sounding.indexOf(voice); if (i >= 0) sounding.splice(i, 1); } };
        voice.parts.push({ src: src, gain: gain });
      });
      voice.left = voice.parts.length;
      if (now) fade(now, t);
      now = voice; sounding.push(voice);
    }
    return {
      recorded: true,
      ready: function (list) {
        if (closed) return Promise.reject(new Error('closed'));
        try { if (!ctx) build(); } catch (e) { return Promise.reject(e); }
        clearTimeout(ctx.bandSleep); failures = 0;
        // The tap that allows sound is over by the time the recordings arrive.
        var running = ctx.state === 'running' ? Promise.resolve() : Promise.race([
          Promise.resolve(ctx.resume()),
          new Promise(function (_, no) { setTimeout(function () { no(Object.assign(new Error('Tap play to start the sound'), { tap: true })); }, START_TIMEOUT); })
        ]);
        wanted = list;
        waiting.splice(0).forEach(function (w) { w.yes(); }); // an older play(): its generation is over
        var first = new Promise(function (yes, no) {
          if (!list.length || blocks[list[0].key]) { yes(); return; }
          waiting.push({ key: list[0].key, spec: list[0].spec, yes: yes, no: no });
        });
        work();
        return Promise.all([running, first]);
      },
      want: function (list) { wanted = list; work(); },
      has: function (key) { return !!blocks[key]; },
      broken: function () { return failures >= TRIES; },
      time: function () { return ctx ? ctx.currentTime : 0; },
      latency: function () { return ctx ? (ctx.outputLatency || ctx.baseLatency || 0) : 0; },
      play: function (ev, when) {
        if (!ctx || !blocks[ev.key]) return;
        if (now && now.key === ev.key && Math.abs(when - ev.at - now.t0) < 0.004) return;
        begin(ev, when);
      },
      laneGain: function (lane, g) {
        gains[lane] = g;
        if (lanes[lane]) lanes[lane].gain.setTargetAtTime(g, ctx.currentTime, 0.015);
      },
      flush: function () {
        if (!ctx) return;
        sounding.splice(0).forEach(function (v) { fade(v, ctx.currentTime); });
        now = null;
        // The simple band plays on this same context, so the timer is the context's.
        clearTimeout(ctx.bandSleep);
        ctx.bandSleep = setTimeout(function () { if (ctx && !now && ctx.state === 'running') ctx.suspend(); }, 400);
      },
      // Nothing plays for now: the rendered audio is tens of megabytes, let it go.
      rest: function () {
        epoch++; clearTimeout(retry); failures = 0;
        waiting.splice(0).forEach(function (w) { w.yes(); }); // nobody listens any more
        this.flush(); blocks = {}; used = []; wanted = [];
      },
      // The simple sound takes over this context: it was started inside the tap.
      context: function () { return ctx || make(); },
      close: function () {
        closed = true;
        clearTimeout(retry); if (ctx) clearTimeout(ctx.bandSleep);
        watchers.splice(watchers.indexOf(progress), 1);
        waiting.splice(0).forEach(function (w) { w.no(new Error('closed')); });
        var c = ctx; ctx = null; lanes = {}; blocks = {}; used = []; wanted = []; now = null;
        if (c) setTimeout(function () { try { c.close(); } catch (e) {} }, 150);
      },
      stats: function () { return { state: ctx ? ctx.state : 'none', voices: sounding.length, buffers: used.length, busy: !!busy }; }
    };
  }

  // Single recordings by name, for the fretboard: { name: Float32Array }.
  function samples(names) { return Promise.resolve().then(function () { return ask({ samples: names }); }).then(function (m) { return m.samples; }); }
  // saved: false once this browser refused to keep the recordings (a full phone).
  var API = { sink: sink, prefetch: prefetch, samples: samples, saved: function () { return saved; }, stop: function () { lost('The band was switched off'); } };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (typeof window !== 'undefined') window.BandRecorder = API;
})(typeof window !== 'undefined' ? window : this);
