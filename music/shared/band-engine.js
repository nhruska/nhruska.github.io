/* =====================================================================
 * band-engine.js  -  plays a band score: the clock and the speaker
 * ---------------------------------------------------------------------
 * transport(opts) owns time. A timer only wakes the loop: every note is placed
 * on the audio clock, and everything on screen reads position() from that same
 * clock, so the chart, the fretboard and the sound cannot drift apart. Notes are
 * handed over LOOKAHEAD (0.35 s) early. Those are never taken back: a cue, a loop,
 * an End or a tempo change rewrites what comes after them, so nothing doubles.
 *
 *   play / pause / toggle / dispose     pause resumes from the top of that bar
 *   cue(chartId)   jump there when this section ends (the bass walk-up into it is
 *                  rewritten to the real next chord). '#3' is a place in the plan.
 *   loop(on)       stay in this section      finish()  ending, then stop
 *   seek(fraction) to a bar                  setBpm(n) from the next note not yet handed over
 *   setMute(lane, on)  a gain only: muting never changes what is played
 *   position()     { inst, tick, bar, beat, chord, next, elapsed, total, ... }
 *   notes()        { id, notes } the bar sounding now, to draw. Each note is
 *                  { lane, at, len, midi, vel }, at and len in bars. at is below
 *                  0 for a note held over from the bar before. The same object until the bar or its players change.
 *
 *   setSound(o)    the recorded players' instruments and feel, from the next bar
 *   direct(kind)   'Build' or 'Break' for the next section, '' takes it back
 *
 * Two kinds of sink. The simple one is handed single notes (BandScore.compile). The
 * recorded one (band-recorder.js, sink.recorded) is handed bars of a rendered block,
 * so a change waits for its new audio: the old block plays on until the new one is
 * ready, then hands over at a bar line. If nothing is ready the clock waits, it never
 * runs on in silence. When the recordings cannot be had the status is 'error': no other
 * sound is put in their place, that is the player's choice (useSink).
 *
 * onEvent(type, data): 'state' (preparing|playing|paused|ended|error), 'chord',
 * 'bar', 'section', 'end'. 'end' fires once, at the end of the song and never
 * between sections. Each play() gets a new generation: a late answer from an
 * old one is ignored, so a fast skip cannot leave a ghost band playing.
 *
 * sink(ctxFactory) is the Web Audio half: band-voices.js buffers, four lane
 * gains, a small room, a limiter. It has its own AudioContext, suspended
 * whenever the band is not playing so it never holds audio focus. Tests pass
 * a fake sink and a fake timer.
 *
 * Exposes window.BandEngine and is require()-able in Node. Loads after
 * band-score.js + band-voices.js. music/sw.js CORE must precache this file.
 * ===================================================================== */
(function (global) {
  'use strict';
  function dep(name, file) {
    if (global[name]) return global[name];
    if (typeof module !== 'undefined' && module.exports) { try { return require(file); } catch (e) {} }
    return null;
  }
  var LOOKAHEAD = 0.35, TICK_MS = 50, LEAD_IN = 0.08, TAIL = 0.9, LATE = 0.03;

  function transport(opts) {
    var S = dep('BandScore', './band-score.js');
    var score = opts.score, sink = opts.sink, emit = opts.onEvent || function () {};
    var startTimer = opts.setInterval || function (fn, ms) { return setInterval(fn, ms); };
    var stopTimer = opts.clearInterval || function (id) { clearInterval(id); };
    var mode = S.MODES.indexOf(opts.mode) >= 0 ? opts.mode : 'song';
    var bpm = S.clampBpm(opts.bpm || score.bpm);
    var status = 'idle', generation = 0, timer = null;
    var at = { inst: S.planAt(score, mode, 0), tick: 0 }; // where play() starts
    var segs = [], endAt = null, seen = {};
    var cued = null, looping = false, finishing = false, loops = 0;
    var muted = {}, levels = {}, sound = Object.assign({}, opts.sound), soundId = 0, direction = '', parts = {}, asked = '';

    function setStatus(s, extra) { if (status === s) return; status = s; emit('state', Object.assign({ status: s }, extra || {})); }
    function tail() { return segs[segs.length - 1]; }
    function timeAt(seg, tick) { return seg.t0 + (tick - seg.tick0) * seg.spt; }

    // What follows `inst`: a finish beats a cue, a cue beats a loop, a loop beats the plan.
    // settled: as it will be once inst has started, its own cue used up.
    function following(inst, settled) {
      if (inst.role === 'ending') return null;
      if (finishing) return S.endingFor(score, inst.index + 1, mode);
      var n = cued && !settled ? cuedInstance(inst, cued) : looping ? S.again(inst) : S.planAt(score, mode, inst.index + 1);
      return n && !settled ? S.directed(n, direction) : n;
    }
    function cuedInstance(inst, chartId) {
      if (/^#\d+$/.test(chartId)) return S.planAt(score, mode, +chartId.slice(1));
      var i, x, span = score.order.length * 2 + 3;
      for (i = inst.index + 1; i <= inst.index + span && (x = S.planAt(score, mode, i)); i++) if (x.role === 'form' && x.chart === chartId) return x;
      for (i = inst.index; i >= 0; i--) { x = S.planAt(score, mode, i); if (x && x.role === 'form' && x.chart === chartId) return x; }
      return null;
    }
    // What would follow had nobody asked for anything just now.
    function unasked(inst) { return looping ? S.again(inst) : S.planAt(score, mode, inst.index + 1); }
    function nextChordOf(inst, settled) { var f = following(inst, settled); return f && f.chords.length ? f.chords[0].chord : null; }

    /* ---- the recorded band: one event a bar ---- */
    function signature(inst, settled) {
      return [inst.index, inst.occurrence, inst.role, inst.chart, inst.scene.at, inst.scene.direction || '', nextChordOf(inst, settled), bpm, soundId].join(':');
    }
    function part(inst, settled) {
      var sig = signature(inst, settled);
      if (!parts[sig]) {
        var evs = [], secs = S.BAR * S.secondsPerTick(bpm);
        S.blocks(score, inst, nextChordOf(inst, settled), sound, bpm).forEach(function (b) {
          var key = JSON.stringify(b.spec);
          for (var i = 0; i < b.bars; i++) evs.push({ tick: (b.bar + i) * S.BAR, key: key, spec: b.spec, at: i * secs });
        });
        if (Object.keys(parts).length > 12) parts = {};
        parts[sig] = { sig: sig, bpm: bpm, evs: evs };
      }
      return parts[sig];
    }
    // What to render, most urgent first: the rest of this section, then the next.
    function upcoming(inst, tick) {
      var list = [], n = following(inst), plan;
      function add(p, from) { p.evs.forEach(function (e) { if (e.tick >= from && !list.some(function (x) { return x.key === e.key; })) list.push({ key: e.key, spec: e.spec }); }); }
      add(part(inst), tick);
      if (n) add(part(n, true), 0);
      if (n && (cued || finishing || direction) && (plan = unasked(inst))) add(part(plan), 0);
      return list;
    }
    function request() {
      var seg = tail();
      if (!sink.recorded || !seg) return;
      var bar = Math.min(seg.ei, seg.evs.length - 1), id = signature(seg.inst) + '|' + bar;
      if (id === asked) return;
      asked = id;
      sink.want(upcoming(seg.inst, bar * S.BAR));
    }
    // The bar about to be handed over: is there newer audio for it, or none yet?
    // -> 'go', 'again' (the tempo changed here) or 'wait'.
    function settleBar(seg, now) {
      var tick = seg.evs[seg.ei].tick, when = timeAt(seg, tick), sig = signature(seg.inst);
      if (sig !== seg.sig) {
        var p = part(seg.inst);
        if (sink.has(p.evs[seg.ei].key)) {
          if (p.bpm !== seg.bpm) {
            segs.push({ inst: seg.inst, tick0: tick, t0: when, spt: S.secondsPerTick(p.bpm), bpm: p.bpm, sig: p.sig, evs: p.evs, ei: seg.ei, done: tick, cue: seg.cue });
            return 'again';
          }
          seg.evs = p.evs; seg.sig = p.sig;
        }
      }
      if (sink.has(seg.evs[seg.ei].key)) return 'go';
      if (when < now + LEAD_IN) seg.t0 += now + LEAD_IN - when; // the clock waits with us
      return 'wait';
    }

    function addSegment(inst, tick, t0, from, settled) {
      var next = nextChordOf(inst), p = sink.recorded ? part(inst, settled) : null, evs = p ? p.evs : S.compile(score, inst, next), ei = 0;
      while (ei < evs.length && evs[ei].tick < tick) ei++;
      segs.push({ inst: inst, tick0: tick, t0: t0, spt: S.secondsPerTick(bpm), bpm: bpm, sig: p && p.sig, evs: evs, ei: ei, done: tick, next: next, cue: from || null });
    }
    // A cue, loop or finish changed what comes next: rewrite only the unplayed notes.
    function replan() {
      var seg = tail();
      if (!seg || status !== 'playing' || sink.recorded) return; // recorded: settleBar sees it
      var next = nextChordOf(seg.inst);
      if (next === seg.next) return;
      seg.next = next;
      seg.evs = S.compile(score, seg.inst, next);
      seg.ei = 0;
      while (seg.ei < seg.evs.length && seg.evs[seg.ei].tick < seg.done) seg.ei++;
    }
    function pump(gen) {
      if (gen !== generation || status !== 'playing') return;
      var now = sink.time(), horizon = now + LOOKAHEAD, guard = 0;
      while (endAt == null && guard++ < 8) {
        var seg = tail(), step = 'go';
        while (seg.ei < seg.evs.length) {
          if (timeAt(seg, seg.evs[seg.ei].tick) >= horizon) break;
          if (sink.recorded && (step = settleBar(seg, now)) !== 'go') break;
          var ev = seg.evs[seg.ei], when = timeAt(seg, ev.tick);
          if (when >= now - LATE) sink.play(ev, Math.max(when, now), ev.dur * seg.spt);
          seg.ei++;
        }
        seg.done = Math.max(seg.done, Math.min(seg.inst.ticks, Math.ceil(seg.tick0 + (horizon - seg.t0) / seg.spt)));
        if (step === 'again') continue;
        if (step === 'wait' && sink.broken && sink.broken()) { stopped(seg); return; }
        var endT = timeAt(seg, seg.inst.ticks);
        if (step === 'wait' || endT >= horizon) break;
        var n = following(seg.inst), plan = null;
        if (!n) { endAt = endT + TAIL; break; }
        // Asked for too late to be ready: play what was planned, the ask still stands.
        if (sink.recorded && (cued || finishing || direction) && !sink.has(part(n, true).evs[0].key)) {
          plan = unasked(seg.inst);
          if (plan && cued && plan.role === 'ending') plan = null; // the song would stop: wait for the cue
          // The take made before the ask will do: settleBar swaps in the one that leads into it.
          var old = plan && !sink.has(part(plan).evs[0].key);
          if (plan && (!old || sink.has(part(plan, true).evs[0].key))) { addSegment(plan, 0, endT, null, old); continue; }
        }
        var from = cued;
        cued = null; direction = ''; // consumed by the section it chose
        addSegment(n, 0, endT, from);
      }
      while (segs.length > 1 && segs[1].t0 < now - 2) segs.shift(); // heard, and no longer on screen
      if (sink.warm && tail()) sink.warm(tail().evs, tail().ei);
      request();
      report();
      if (endAt != null && now >= endAt) {
        halt();
        at = { inst: S.planAt(score, mode, 0), tick: 0 };
        finishing = false; looping = false; cued = null; direction = '';
        setStatus('ended');
        emit('end', {});
      }
    }
    // The recorded band cannot go on. Play tries again from this bar.
    function stopped(seg) {
      at = { inst: seg.inst, tick: seg.evs[seg.ei].tick };
      halt();
      setStatus('error', { message: 'The recorded band stopped' });
    }
    function report() {
      var p = position();
      if (!p) return;
      var sec = p.inst.index + ':' + p.inst.occurrence + ':' + p.inst.role, ch = sec + ':' + p.chordIndex, bar = sec + ':' + p.bar + ':' + p.beat;
      if (sec !== seen.sec) { seen.sec = sec; emit('section', p); }
      if (ch !== seen.chord) { seen.chord = ch; emit('chord', p); }
      if (bar !== seen.bar) { seen.bar = bar; emit('bar', p); }
    }
    function halt() {
      generation++;
      if (timer != null) { stopTimer(timer); timer = null; }
      segs = []; endAt = null; asked = '';
      sink.flush();
    }

    function gainOf(lane) { return muted[lane] ? 0 : levels[lane] == null ? 1 : levels[lane]; }
    function open() {
      if (!sink.recorded) return sink.ready(S.compile(score, at.inst, nextChordOf(at.inst)).filter(function (e) { return e.tick >= at.tick; }));
      return sink.ready(upcoming(at.inst, at.tick));
    }
    function play() {
      if (status === 'disposed' || status === 'playing' || status === 'preparing') return Promise.resolve();
      var gen = ++generation;
      setStatus('preparing');
      return Promise.resolve(open()).then(function () {
        if (gen !== generation || status !== 'preparing') return;
        Object.keys(Object.assign({}, muted, levels)).forEach(function (l) { sink.laneGain(l, gainOf(l)); });
        seen = {}; endAt = null; segs = [];
        addSegment(at.inst, at.tick, sink.time() + LEAD_IN);
        setStatus('playing');
        timer = startTimer(function () { pump(gen); }, TICK_MS);
        pump(gen);
      }, function (err) {
        if (gen !== generation) return;
        setStatus('error', { message: String((err && err.message) || err || 'audio'), tap: !!(err && err.tap) });
      });
    }
    function pause() {
      if (status !== 'playing' && status !== 'preparing') return;
      var p = status === 'playing' ? position() : null;
      if (p) {
        at = { inst: p.inst, tick: p.bar * S.BAR };
        // The cued section was lined up but not heard yet: the cue still stands.
        if (!cued && tail().cue && tail().inst !== p.inst) cued = tail().cue;
      }
      halt();
      setStatus('paused');
    }
    function restartFrom(inst, tick) {
      var was = status === 'playing' || status === 'preparing';
      if (was) halt();
      at = { inst: inst, tick: tick };
      if (status === 'ended') setStatus('paused'); // moved off the end
      if (was) { status = 'paused'; return play(); }
      emit('section', position()); emit('chord', position());
      return Promise.resolve();
    }

    function heard() { return sink.time() - (sink.latency ? sink.latency() : 0); }
    function segNow() { // the one being heard, or null when stopped
      if (status !== 'playing' || !segs.length) return null;
      var t = heard();
      return segs.reduce(function (seg, x) { return x.t0 <= t ? x : seg; }, segs[0]);
    }
    /* ---- the bar on screen, as notes ---- */
    var DRUM = { kick: 36, snare: 38, rim: 38, clap: 38 }; // the simple band names its drums, a picture needs heights
    var LANE = ['drums', 'bass', 'keys', 'guitar'], drawn = { id: '', notes: [] }, arranged = {};
    function notes() {
      var p = position(), seg = segNow(), bar, id, out;
      if (!p) return drawn;
      if (sink.recorded) {
        var ev = (seg || part(p.inst)).evs[p.bar], secs = S.BAR * S.secondsPerTick((seg || { bpm: bpm }).bpm || bpm);
        id = p.bar + '|' + ev.key;
        if (id === drawn.id) return drawn;
        if (!arranged[ev.key]) {
          if (Object.keys(arranged).length > 7) arranged = {};
          arranged[ev.key] = dep('BandPlayers', './band-players.js').arrange(ev.spec).E;
        }
        out = arranged[ev.key].map(function (e) { return { lane: LANE[e[5]], at: (e[1] - ev.at) / secs, len: e[4] / secs, midi: e[2], vel: e[3] }; });
      } else {
        bar = p.bar * S.BAR;
        id = ['simple', p.inst.index, p.inst.occurrence, p.bar, p.next && p.next.chord].join('|');
        if (id === drawn.id) return drawn;
        out = (seg ? seg.evs : S.compile(score, p.inst, nextChordOf(p.inst)))
          .map(function (e) { return { lane: e.lane, at: (e.tick - bar) / S.BAR, len: e.dur / S.BAR, midi: e.lane === 'drums' ? DRUM[e.patch] || 42 : e.midi, vel: e.vel }; });
      }
      // A note held over the line is in both bars.
      return (drawn = { id: id, notes: out.filter(function (n) { return n.at < 1 && n.at + n.len > 0; }) });
    }

    function position() {
      var seg = segNow(), tick, i;
      if (seg) tick = Math.max(seg.tick0, Math.min(seg.inst.ticks - 1, seg.tick0 + (heard() - seg.t0) / seg.spt));
      var inst = seg ? seg.inst : at.inst;
      if (!inst) return null;
      if (!seg) tick = at.tick;
      var c = S.chordAt(inst.chords, tick), after = inst.chords[c.index + 1] || null;
      if (!after) {
        // The section on deck is already fixed once its notes are being scheduled.
        var deck = seg ? segs.slice(segs.indexOf(seg) + 1).filter(function (x) { return x.inst !== inst; })[0] : null;
        var n = deck ? deck.inst : following(inst);
        after = n && n.chords.length ? n.chords[0] : null;
      }
      var total = S.totalTicks(score, mode), before = 0, spt = S.secondsPerTick(bpm);
      if (isFinite(total)) for (i = 0; i < inst.index; i++) { var pi = S.planAt(score, mode, i); before += pi ? pi.ticks : 0; }
      var chordEnd = c.event.startTick + c.event.durationTicks;
      return {
        status: status, inst: inst, tick: tick, barTicks: S.BAR, bar: Math.floor(tick / S.BAR), beat: Math.floor((tick % S.BAR) / S.PPQ),
        chordIndex: c.index, chord: c.event, next: after, beatsLeft: Math.ceil((chordEnd - tick) / S.PPQ),
        elapsed: isFinite(total) ? (before + tick) * spt : null, total: isFinite(total) ? total * spt : null,
        cued: cued, looping: looping, finishing: finishing, direction: direction
      };
    }

    return {
      score: score, play: play, pause: pause, position: position, notes: notes,
      toggle: function () { if (status === 'playing' || status === 'preparing') { pause(); return Promise.resolve(); } return play(); },
      status: function () { return status; }, mode: function () { return mode; }, bpm: function () { return bpm; },
      muted: function (lane) { return !!muted[lane]; },
      setMute: function (lane, on) { muted[lane] = !!on; sink.laneGain(lane, gainOf(lane)); },
      setLevel: function (lane, g) { levels[lane] = g; sink.laneGain(lane, gainOf(lane)); },
      recorded: function () { return !!sink.recorded; },
      sound: function () { return Object.assign({}, sound); },
      setSound: function (o) { Object.assign(sound, o); soundId++; },
      direct: function (kind) { direction = direction === kind ? '' : kind || ''; replan(); emit('chord', position()); },
      cue: function (chartId) {
        if (!score.charts[chartId] && !(/^#\d+$/.test(chartId) && S.planAt(score, mode, +chartId.slice(1)))) return;
        if (status !== 'playing' && status !== 'preparing') {
          var x = cuedInstance({ index: -1, role: 'form' }, chartId);
          cued = null; looping = false; finishing = false; // a jump replaces what was pending
          if (x) restartFrom(x, 0);
          return;
        }
        cued = cued === chartId ? null : chartId; finishing = false; looping = false;
        replan(); emit('chord', position());
      },
      loop: function (on) { looping = !!on; if (on) { cued = null; finishing = false; } replan(); emit('chord', position()); },
      finish: function () { finishing = true; looping = false; cued = null; replan(); emit('chord', position()); },
      // Start at one occurrence of a section (a shared link). Falls back to its first.
      goTo: function (chartId, occurrence) {
        var hit = null, i, x;
        for (i = 0; i < score.order.length * 4 && (x = S.planAt(score, mode, i)); i++) {
          if (x.role !== 'form' || x.chart !== chartId) continue;
          if (!hit) hit = x;
          if (x.occurrence === occurrence) { hit = x; break; }
        }
        if (hit) restartFrom(hit, 0);
        return !!hit;
      },
      // Another speaker takes over at the top of this bar.
      useSink: function (next) {
        var was = status === 'playing' || status === 'preparing';
        if (was) pause();
        sink = next;
        return was ? play() : Promise.resolve();
      },
      seek: function (fraction) {
        var total = S.totalTicks(score, mode);
        if (!isFinite(total)) return Promise.resolve();
        var want = Math.max(0, Math.min(0.9999, fraction)) * total, i = 0, x;
        while ((x = S.planAt(score, mode, i)) && want >= x.ticks) { want -= x.ticks; i++; }
        cued = null; looping = false; finishing = false;
        return x ? restartFrom(x, Math.floor(want / S.BAR) * S.BAR) : Promise.resolve();
      },
      setMode: function (m) {
        if (S.MODES.indexOf(m) < 0 || m === mode) return Promise.resolve();
        mode = m; cued = null; looping = false; finishing = false;
        return restartFrom(S.planAt(score, mode, 0), 0);
      },
      setBpm: function (n) {
        bpm = S.clampBpm(n);
        var seg = tail();
        if (status === 'playing' && seg && endAt == null && !sink.recorded) {
          var from = Math.min(seg.done, seg.inst.ticks);
          segs.push({ inst: seg.inst, tick0: from, t0: timeAt(seg, from), spt: S.secondsPerTick(bpm), evs: seg.evs, ei: seg.ei, done: from, next: seg.next, cue: seg.cue });
        }
        return bpm;
      },
      dispose: function () { if (status === 'disposed') return; halt(); setStatus('disposed'); if (sink.close) sink.close(); }
    };
  }

  /* ---- the speaker ---- */
  var PAN = { drums: 0, bass: 0, keys: -0.28, guitar: 0.28 };
  var LANE_LEVEL = { drums: 0.85, bass: 0.75, keys: 1.25, guitar: 2 }; // balanced by measured loudness per genre
  var ROOM = { drums: 0.1, bass: 0, keys: 0.22, guitar: 0.2 };
  var MAX_VOICES = 44, CACHE_LIMIT = 90;

  function sink(ctxFactory) {
    var V = dep('BandVoices', './band-voices.js');
    var ctx = null, master = null, lanes = {}, voices = [], buffers = {}, order = [], warming = null, closed = false;
    var make = ctxFactory || function () {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) throw new Error('This browser cannot play audio');
      return new AC({ latencyHint: 'playback' });
    };
    function build() {
      ctx = make();
      master = ctx.createGain(); master.gain.value = 0.82;
      var limit = ctx.createDynamicsCompressor();
      limit.threshold.value = -12; limit.knee.value = 10; limit.ratio.value = 6; limit.attack.value = 0.004; limit.release.value = 0.16;
      master.connect(limit); limit.connect(ctx.destination);
      var room = ctx.createConvolver(), rate = ctx.sampleRate, n = Math.round(rate * 0.9), ir = ctx.createBuffer(2, n, rate);
      var r = dep('BandScore', './band-score.js').rng(77);
      for (var c = 0; c < 2; c++) { var d = ir.getChannelData(c), lp = 0; for (var i = 0; i < n; i++) { lp += 0.35 * ((r() * 2 - 1) - lp); d[i] = lp * Math.pow(1 - i / n, 3.2); } }
      room.buffer = ir; room.connect(master);
      Object.keys(LANE_LEVEL).forEach(function (l) {
        var level = ctx.createGain(), mute = ctx.createGain(), send = ctx.createGain(), pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
        level.gain.value = LANE_LEVEL[l]; send.gain.value = ROOM[l];
        level.connect(mute);
        if (pan) { pan.pan.value = PAN[l]; mute.connect(pan); pan.connect(master); } else mute.connect(master);
        mute.connect(send); send.connect(room);
        lanes[l] = { input: level, mute: mute };
      });
    }
    function bufferFor(patch, midi) {
      var z = V.zone(patch, midi), key = patch + ':' + z, b = buffers[key];
      if (!b) {
        var rate = V.rateFor(patch), data = V.render(patch, z, rate);
        b = ctx.createBuffer(1, data.length, rate);
        b.getChannelData(0).set(data);
        buffers[key] = b; order.push(key);
        while (order.length > CACHE_LIMIT) delete buffers[order.shift()];
      }
      return { buffer: b, zone: z };
    }
    function has(e) { return !!buffers[e.patch + ':' + V.zone(e.patch, e.midi)]; }
    // Render missing notes in short slices so the page stays responsive.
    function renderSlices(events, from, budgetMs, done) {
      var i = from || 0;
      (function slice() {
        if (closed || !ctx) { if (done) done(); return; }
        var t0 = Date.now();
        while (i < events.length && Date.now() - t0 < budgetMs) { if (!has(events[i])) bufferFor(events[i].patch, events[i].midi); i++; }
        if (i < events.length) setTimeout(slice, 0); else if (done) done();
      })();
    }
    function silence(v, t, release) {
      try {
        v.gain.gain.cancelScheduledValues(t);
        v.gain.gain.setTargetAtTime(0, t, release / 3);
        v.src.stop(t + release * 2);
      } catch (e) {}
    }
    return {
      // Resolves once the context really runs and the opening bars are rendered.
      ready: function (events) {
        if (closed) return Promise.reject(new Error('closed'));
        try { if (!ctx) build(); } catch (e) { return Promise.reject(e); }
        clearTimeout(ctx.bandSleep); // the recorded band may have put this same context to bed
        var running = ctx.state === 'running' ? Promise.resolve() : Promise.race([
          Promise.resolve(ctx.resume()),
          new Promise(function (_, no) { setTimeout(function () { no(new Error('Tap play to start the sound')); }, 2500); })
        ]);
        return running.then(function () {
          return new Promise(function (yes) { renderSlices(events.slice(0, 160), 0, 24, yes); });
        });
      },
      warm: function (events, from) {
        if (warming === events || !ctx) return;
        warming = events;
        renderSlices(events, from, 8);
      },
      time: function () { return ctx ? ctx.currentTime : 0; },
      latency: function () { return ctx ? (ctx.outputLatency || ctx.baseLatency || 0) : 0; },
      play: function (ev, when, seconds) {
        if (!ctx || !lanes[ev.lane]) return;
        var P = V.PATCHES[ev.patch], b = bufferFor(ev.patch, ev.midi), src = ctx.createBufferSource(), gain = ctx.createGain();
        src.buffer = b.buffer;
        if (P.tune !== false && ev.midi !== b.zone) src.playbackRate.value = Math.pow(2, (ev.midi - b.zone) / 12);
        var level = Math.pow(ev.vel, 1.4) * (ev.art === 'mute' ? 0.7 : 1);
        gain.gain.setValueAtTime(level, when);
        src.connect(gain); gain.connect(lanes[ev.lane].input);
        src.start(when);
        if (P.tune !== false) {
          var off = when + (ev.art === 'mute' ? Math.min(seconds, 0.05) : seconds), rel = ev.art === 'mute' ? 0.02 : P.release;
          gain.gain.setTargetAtTime(0, off, rel);
          src.stop(off + rel * 6);
        }
        var v = { src: src, gain: gain, when: when };
        voices.push(v);
        src.onended = function () { var i = voices.indexOf(v); if (i >= 0) voices.splice(i, 1); try { gain.disconnect(); } catch (e) {} };
        if (voices.length > MAX_VOICES) silence(voices.shift(), ctx.currentTime, 0.03);
      },
      laneGain: function (lane, g) {
        if (lanes[lane]) lanes[lane].mute.gain.setTargetAtTime(g, ctx.currentTime, 0.015);
      },
      // Stop everything heard or scheduled, then let go of audio focus.
      flush: function () {
        if (!ctx) return;
        var t = ctx.currentTime;
        voices.splice(0).forEach(function (v) { silence(v, t, 0.04); });
        clearTimeout(ctx.bandSleep);
        ctx.bandSleep = setTimeout(function () { if (ctx && !voices.length && ctx.state === 'running') ctx.suspend(); }, 400);
      },
      close: function () {
        closed = true;
        if (ctx) clearTimeout(ctx.bandSleep);
        var c = ctx; ctx = null; lanes = {}; buffers = {}; order = [];
        if (c) setTimeout(function () { try { c.close(); } catch (e) {} }, 150);
      },
      // For the browser check: what is loaded and sounding.
      stats: function () { return { state: ctx ? ctx.state : 'none', voices: voices.length, buffers: order.length }; }
    };
  }

  var API = { transport: transport, sink: sink, LOOKAHEAD: LOOKAHEAD };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (typeof window !== 'undefined') window.BandEngine = API;
})(typeof window !== 'undefined' ? window : this);
