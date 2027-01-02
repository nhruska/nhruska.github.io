/* =====================================================================
 * song-board.js  -  the song builder's screen: see it, hear it, change it
 * ---------------------------------------------------------------------
 * One song, two layouts, the same edits. A phone gets the BOARD: every section
 * in a strip, one section open below it with its chords, the players and chords
 * that fit next. A laptop gets the TIMELINE: the sections side by side, each
 * chord as wide as it is long, over every note the band plays.
 *
 * The song itself stays in songbook.js. This file draws it, follows the band,
 * and asks for changes through `edit`. Nothing here is stored.
 *
 *   mount(o) -> { now, row, panel, render(), keep(), wake(), show(i), opened(), close(), busy() }
 *     run          the element that holds the sections (#songSections)
 *     sheets       where a sheet is put
 *     sections()   the song, as songbook.js keeps it. Changed only inside edit()
 *     edit(msg, fn)   one change, one Undo
 *     key(), genre(), desk(), score()
 *     name(chord), roman(chord), picture(chord), strum(chord)
 *     live()       null, or { transport, plan, playing } while this song is up
 *     play(i), loop(i), swap(i), builder(i), add()
 *     tap(el, fn)  the app's one tap wiring. mixer: who plays (band-ui.js)
 *     arm(el) -> true on the second tap. icons: { play, close }
 *
 * Pure, for the tests: plan, locate, setLen, put, take, moveChord, moveSection, ranked
 *
 * music/sw.js CORE must precache this file. Loads before songbook.js.
 * ===================================================================== */
(function (global) {
  'use strict';
  function dep(name, file) { return global[name] || (typeof require === 'function' ? require(file) : null); }
  var Recipes = function () { return dep('SongRecipes', './song-recipes.js'); };
  var Circle = function () { return dep('Circle', './circle.js'); };
  var Score = function () { return dep('BandScore', './band-score.js'); };
  var ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var FLAT = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#', Cb: 'B', Fb: 'E', 'E#': 'F', 'B#': 'C' };
  var KINDS = [['', 'major'], ['m', 'minor'], ['7', '7'], ['maj7', 'maj7'], ['m7', 'm7'], ['sus4', 'sus4'], ['sus2', 'sus2'], ['add9', 'add9'], ['6', '6'], ['9', '9'], ['dim', 'dim'], ['m7b5', 'm7b5'], ['aug', 'aug']];
  var LABELS = ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Solo', 'Outro'];
  var LONG = { 2: 'Half a bar', 4: '1 bar', 8: '2 bars' }, PLAYS = { 1: 'Once', 2: 'Twice', 4: '4 times' };
  var BAR_PX = 128, HOLD_MS = 300, HANDS_OFF_MS = 2500;
  function sharp(c) { var m = /^([A-G][#b]?)(.*)$/.exec(c); return m ? (FLAT[m[1]] || m[1]) + m[2] : c; }
  function sum(l) { return l.reduce(function (a, b) { return a + b; }, 0); }

  /* ---- the song, as numbers ---- */
  function barsIn(s) { return Math.max(1, Math.ceil(sum(Recipes().lensOf(s)) / 4)); }
  // Every time a section plays, in order. Keeps what it was when the band got it,
  // so an edit made while it plays does not move the place in the song.
  function plan(sections) {
    var out = [];
    sections.forEach(function (s) {
      var lens = Recipes().lensOf(s), times = Recipes().timesOf(s);
      for (var i = 0; i < times; i++) out.push({ section: s, round: i, times: times, lens: lens });
    });
    return out;
  }
  function firstPlay(sections, i) { return plan(sections.slice(0, i)).length; }
  // Where the band is. `round` counts a one-section loop around again.
  function locate(list, p, ticksABeat) {
    if (!p || !p.inst || !list.length) return null;
    var n = p.inst.index, over = n >= list.length;
    if (over && p.inst.role === 'ending') return null;
    var at = list[n % list.length], beat = p.tick / ticksABeat, c = 0, from = 0;
    while (c < at.lens.length - 1 && beat >= from + at.lens[c]) { from += at.lens[c]; c++; }
    return { section: at.section, round: at.round, times: at.times, chord: c, inChord: beat - from, beat: beat, part: beat / (Math.max(1, Math.ceil(sum(at.lens) / 4)) * 4) };
  }
  // Chord lengths go back to one number once they all agree.
  function setLens(s, lens) {
    delete s.lens;
    if (lens.every(function (x) { return x === lens[0]; })) { if (lens[0] === 4) delete s.beats; else s.beats = lens[0]; } else s.lens = lens;
  }
  function mine(s) { delete s.from; delete s.was; } // the player's own chords now
  function setLen(s, c, beats) { var l = Recipes().lensOf(s); l[c] = beats; setLens(s, l); }
  function put(s, at, chord, beats) {
    var l = Recipes().lensOf(s); at = Math.max(0, Math.min(at, l.length));
    l.splice(at, 0, beats || Recipes().beatsOf(s)); s.seq.splice(at, 0, chord); setLens(s, l); mine(s);
  }
  function take(s, c) {
    var l = Recipes().lensOf(s), out = { chord: s.seq.splice(c, 1)[0], beats: l.splice(c, 1)[0] };
    if (l.length) setLens(s, l); mine(s);
    return out;
  }
  // `at` is the gap it is dropped in, counted before it is picked up.
  function moveChord(sections, s, c, to, at) {
    if (s === to && (at === c || at === c + 1)) return false;
    if (s !== to && sections[s].seq.length === 1) return false;
    var x = take(sections[s], c);
    put(sections[to], s === to && at > c ? at - 1 : at, x.chord, x.beats);
    return true;
  }
  function moveSection(sections, i, at) {
    var to = at > i ? at - 1 : at;
    if (to === i || to < 0 || to >= sections.length) return false;
    sections.splice(to, 0, sections.splice(i, 1)[0]);
    return true;
  }
  // Chords that fit between two others, best first. `w` is how well.
  function ranked(key, prev, next) {
    var R = Recipes(), C = Circle(), list = [], root = ROOTS.indexOf(key.root), minor = R.minorish(key.mode), blues = key.mode === 'blues';
    function add(c) { if (list.indexOf(c) < 0) list.push(c); }
    if (blues) [0, 5, 7].forEach(function (n) { add(ROOTS[(root + n) % 12] + '7'); });
    C.diatonicInKey(key.root, blues ? 'mixolydian' : key.mode).forEach(function (d) { if (!/dim/.test(d.chord) && d.quality !== '\u00b0') add(sharp(d.chord)); });
    (minor ? [7, 5] : [10, 2, 8]).forEach(function (n) { add(ROOTS[(root + n) % 12]); });
    return list.map(function (c, i) {
      return { chord: c, i: i, w: (prev ? R.lead(prev, c, key.root) : 0) + (next ? R.lead(c, next, key.root) : 0) - (c === prev || c === next ? 5 : 0) };
    }).sort(function (a, b) { return b.w - a.w || a.i - b.i; });
  }

  /* ---- drawing ---- */
  function make(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function button(cls, text, label) { var b = make('button', cls, text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); return b; }
  function tint(label) { return ' sb-' + String(label).toLowerCase().replace(/[^a-z]/g, ''); }
  function still() { return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  // Every note of a section, on the same arranger the band plays from.
  var LOWEST = { bass: 28, keys: 48, guitar: 45 };
  function notesOf(score, n) {
    var S = Score(), P = dep('BandPlayers', './band-players.js'), inst = S.planAt(score, 'groove', n), next = S.planAt(score, 'groove', n + 1), out = [], bar = 240 / score.bpm;
    S.blocks(score, inst, next && next.chords && next.chords[0] && next.chords[0].chord, { feel: 1, energy: 1 }, score.bpm).forEach(function (b) {
      P.arrange(b.spec).E.forEach(function (e) { out.push({ lane: S.LANES[e[5]], at: b.bar + e[1] / bar, len: e[4] / bar, midi: e[2], vel: e[3] }); });
    });
    return { notes: out, bars: inst.bars };
  }
  function paintPart(canvas, part, heard) {
    var w = canvas.clientWidth, h = canvas.clientHeight, S = Score();
    if (!w || !h) return;
    var k = Math.min(global.devicePixelRatio || 1, 2), x = canvas.getContext('2d'), css = getComputedStyle(canvas), row = h / 4, bar = w / part.bars;
    function token(n) { return css.getPropertyValue(n).trim(); }
    canvas.width = Math.round(w * k); canvas.height = Math.round(h * k); x.setTransform(k, 0, 0, k, 0, 0);
    S.LANES.forEach(function (l, r) { x.fillStyle = token(r % 2 ? '--surface' : '--surface-2'); x.fillRect(0, r * row, w, row); });
    for (var b = 0; b < part.bars * 4; b++) { x.fillStyle = token(b % 4 ? '--line' : '--line-strong'); x.fillRect(b * bar / 4, 0, 1, h); }
    var probe = canvas.parentNode.appendChild(make('i')); // tokens can be formulas: read what the browser makes of them
    S.LANES.forEach(function (l, r) {
      probe.className = 'sbInk-' + l; x.fillStyle = getComputedStyle(probe).color;
      part.notes.forEach(function (n) {
        if (n.lane !== l) return;
        var high = l === 'drums' ? (n.midi === 36 ? 0.82 : n.midi === 38 || n.midi === 40 ? 0.5 : 0.18) : 1 - Math.max(0, Math.min(1, (n.midi - LOWEST[l]) / 34));
        var thick = Math.max(2, Math.min(6, row * 0.16));
        x.globalAlpha = heard(l) ? Math.min(1, 0.45 + n.vel * 0.7) : 0.13;
        x.fillRect(Math.max(0, n.at) * bar, r * row + 3 + high * (row - thick - 6), Math.max(2, (l === 'drums' ? Math.min(0.05, n.len) : n.len) * bar - 1), thick);
      });
    });
    x.globalAlpha = 1; probe.parentNode.removeChild(probe);
  }

  function mount(o) {
    var now = make('div', 'sbNow'), row = make('div', 'sbRow'), names = make('div', 'sbNames'), lane = make('div', 'sbRun'), panel = make('div', 'sbPanel');
    var browser = typeof global.requestAnimationFrame === 'function' && typeof getComputedStyle === 'function';
    var open = 0, pinned = false, heardAt = -1, sheet = null, drag = null, every = true, lanes = null, lanesOn = null, idle = null, idleFor = null, parts = {}, partsFor = null, seen = '', raf = 0, touched = 0, tiles = [];
    var bits = {};
    row.hidden = now.hidden = panel.hidden = true;
    row.appendChild(names); row.appendChild(lane); lane.appendChild(o.run);
    var plus = button('sbStop sbPlus', null, 'Add a section'); plus.appendChild(make('b', '', '+')); plus.appendChild(make('small', '', 'section'));
    o.tap(plus, function () { o.add(); }); lane.appendChild(plus);

    /* the chord, where it is, the one after, and the beat */
    (function () {
      var c = make('div', 'sbNowChord'), w = make('div', 'sbNowWhere'), n = make('div', 'sbNowNext'), b = make('div', 'sbBeats');
      bits.chord = c.appendChild(make('b', 'chord-name')); bits.roman = c.appendChild(make('span', 'rn'));
      bits.where = w.appendChild(make('b')); bits.bar = w.appendChild(make('span'));
      n.appendChild(make('span', '', 'next')); bits.next = n.appendChild(make('b', 'chord-name'));
      b.setAttribute('aria-hidden', 'true'); bits.beats = [0, 1, 2, 3].map(function () { return b.appendChild(make('i')); });
      [c, w, n, b].forEach(function (x) { now.appendChild(x); });
    })();

    function secs() { return o.sections(); }
    function plural(n) { return n + (n === 1 ? ' bar' : ' bars'); }
    function sizeText(s) { var t = Recipes().timesOf(s); return plural(barsIn(s)) + (t > 1 ? ' x' + t : ''); }
    function shape(c) { var p = o.picture(c), box = make('span', 'sbShape'); if (!p) return null; box.setAttribute('aria-hidden', 'true'); box.appendChild(p.el); if (p.as) box.appendChild(make('small', '', 'as ' + o.name(p.as))); return box; }
    function face(el, c) {
      var n = o.name(c), nm = make('span', 'chord-name' + (n.length > 4 ? ' long' : ''), n), d = shape(c);
      el.appendChild(make('span', 'rn', o.roman(c))); el.appendChild(nm); if (d) el.appendChild(d);
    }
    function key(el, k) { el.setAttribute('data-k', k); return el; }

    /* ---- one chord ---- */
    function tile(i, c, beats, wide) {
      var chord = secs()[i].seq[c], b = key(button('sbTile' + (wide ? '' : beats > 4 ? ' w2' : '') + (sheet && sheet.kind === 'chord' && sheet.section === secs()[i] && sheet.c === c ? ' sel' : ''), null,
        o.name(chord) + ', ' + o.roman(chord) + ', ' + beats + ' beats. Change it'), 'tile' + i + '.' + c);
      face(b, chord);
      var t = make('span', 'sbTicks'); for (var k = 0; k < beats; k++) t.appendChild(make('i')); b.appendChild(t);
      if (wide) b.style.width = beats / 4 * BAR_PX - 4 + 'px';
      o.tap(b, function () { if (!playing()) o.strum(chord); openSheet({ kind: 'chord', section: secs()[i], c: c }); });
      grab(b, { kind: 'chord', s: i, c: c });
      tiles.push({ el: b, s: i, c: c, ticks: t });
      return b;
    }
    function tilesOf(i, wide) {
      var box = make('div', 'sbTiles'), lens = Recipes().lensOf(secs()[i]);
      secs()[i].seq.forEach(function (x, c) { box.appendChild(tile(i, c, lens[c], wide)); });
      return box;
    }
    function playButton(i) {
      var b = key(button('iconBtn songSectPlay', null, 'Play from ' + secs()[i].label), 'play' + i); b.innerHTML = o.icons.play;
      o.tap(b, function () { o.play(i); });
      return b;
    }
    function headButton(i, cls) {
      var s = secs()[i], b = key(button(cls, null, s.label + ', ' + sizeText(s) + '. Name, repeats and more'), 'head' + i);
      b.appendChild(make('span', 'songSectName', s.label)); b.appendChild(make('small', '', sizeText(s)));
      o.tap(b, function () { pick(i); openSheet({ kind: 'section', section: secs()[i] }); });
      return b;
    }

    /* ---- the sections: a strip on a phone, the whole song on a laptop ---- */
    function drawSections(desk) {
      o.run.innerHTML = '';
      secs().forEach(function (s, i) {
        var el;
        if (desk) {
          el = make('div', 'songSect sbCol' + tint(s.label) + (i === open ? ' on' : ''));
          el.style.width = barsIn(s) * BAR_PX + 'px';
          var head = make('div', 'sbColHead'), hb = headButton(i, 'sbHead'), ruler = make('div', 'sbRuler'), cv = make('canvas', 'sbPart');
          head.appendChild(hb); head.appendChild(playButton(i)); el.appendChild(head); grab(hb, { kind: 'section', s: i, of: el });
          el.appendChild(tilesOf(i, true));
          cv.setAttribute('aria-hidden', 'true'); el.appendChild(cv);
          for (var b = 1; b <= barsIn(s); b++) ruler.appendChild(make('span', '', String(b)));
          el.appendChild(ruler); el.appendChild(make('i', 'sbHeadline'));
        } else {
          el = key(button('songSect sbStop' + tint(s.label) + (i === open ? ' on' : ''), null, s.label + ', ' + sizeText(s)), 'stop' + i);
          el.appendChild(make('span', 'songSectName', s.label)); el.appendChild(make('small', '', sizeText(s)));
          el.setAttribute('aria-pressed', String(i === open));
          o.tap(el, function () { if (i === open) openSheet({ kind: 'section', section: secs()[i] }); else pick(i); });
          grab(el, { kind: 'section', s: i, of: el });
        }
        o.run.appendChild(el);
      });
    }
    function drawNames() {
      names.innerHTML = '';
      names.appendChild(make('span', 'sbN1', 'Part')); names.appendChild(make('span', 'sbN2', 'Chords'));
      var S = Score(), called = S ? S.laneNames(o.genre()) : {};
      (S ? S.LANES : []).forEach(function (l) {
        var on = heard(l), b = key(button('sbLane sbInk-' + l, called[l], called[l] + (on ? ', playing. Tap to mute' : ', muted. Tap to hear')), 'lane' + l);
        b.setAttribute('aria-pressed', String(on));
        o.tap(b, function () { o.mixer.mute(l); drawNames(); paint(); });
        names.appendChild(b);
      });
      names.appendChild(make('span', 'sbN3', 'Bar'));
    }
    function heard(l) { return !o.mixer || (o.mixer.solo() ? o.mixer.solo() === l : !o.mixer.muted(l)); }

    /* ---- what sits under them ---- */
    function drawPanel(desk) {
      var i = open, s = secs()[i];
      if (lanes) { lanes.dispose(); lanes = null; }
      panel.innerHTML = '';
      if (!desk) {
        var head = make('div', 'sbOpenHead' + tint(s.label)); head.appendChild(headButton(i, 'sbHead')); head.appendChild(playButton(i));
        panel.appendChild(head); panel.appendChild(tilesOf(i, false));
        var box = make('div', 'sbBand'); box.setAttribute('data-band', ''); panel.appendChild(box); mountLanes(box);
      }
      var last = s.seq[s.seq.length - 1], pal = make('div', 'sbFits');
      pal.appendChild(make('h3', '', desk ? 'Add to the ' + s.label.toLowerCase() + '. Goes well after ' + o.name(last) : 'Goes well after ' + o.name(last)));
      var line = make('div', 'sbFitRow');
      ranked(o.key(), last, null).forEach(function (x) {
        var b = key(pickCard(x.chord, x.w >= 4, 'Add ' + o.name(x.chord) + ' to ' + s.label), 'fit' + x.chord);
        o.tap(b, function () { addChord(i, x.chord); }); grab(b, { kind: 'new', chord: x.chord });
        line.appendChild(b);
      });
      pal.appendChild(line); panel.appendChild(pal);
    }
    function pickCard(chord, good, label) { var b = button('sbPick' + (good ? ' good' : ''), null, label); face(b, chord); return b; }
    // The player's own picture of the band. Stopped, or while another section is
    // heard, it shows how this one starts.
    function mountLanes(box) {
      var L = global.BandLanes, h; if (!browser || !L || !o.mixer) return;
      var t = lanesFor(); lanesOn = t; if (!t) return;
      h = L.html(); box.innerHTML = h.lanes + h.bars;
      lanes = L.mount(panel, { transport: t, names: function () { return Score().laneNames(o.genre()); }, muted: o.mixer.muted, solo: o.mixer.solo,
        onMute: function (l) { o.mixer.mute(l); lanes.refresh(); }, onSolo: function (l) { o.mixer.only(l); lanes.refresh(); } });
      lanes.refresh(); var p = t.position(); if (p) lanes.bar(p);
    }
    function lanesFor() {
      var l = o.live(), w = l && where(l);
      if (w && secs().indexOf(w.section) === open) return l.transport;
      var score = o.score(); if (!score) return null;
      if (idleFor !== score) {
        idle = global.BandEngine.transport({ score: score, mode: 'groove', onEvent: function () {}, sound: { feel: 1, energy: 1 },
          sink: { recorded: true, time: function () { return 0; }, latency: function () { return 0; }, ready: function () { return false; }, laneGain: function () {}, flush: function () {}, close: function () {}, want: function () {} } });
        idleFor = score;
      }
      idle.cue('#' + firstPlay(secs(), open));
      return idle;
    }
    function paint() {
      if (!browser || !o.desk()) return;
      var score = o.score(); if (!score) return;
      if (partsFor !== score) { parts = {}; partsFor = score; }
      Array.prototype.forEach.call(o.run.querySelectorAll('.sbPart'), function (cv, i) {
        var n = firstPlay(secs(), i); paintPart(cv, parts[n] = parts[n] || notesOf(score, n), heard);
      });
    }

    /* ---- following the band ---- */
    function playing() { var l = o.live(); return !!(l && l.playing); }
    function where(l) { return locate(l.plan, l.transport.position(), 480); }
    function say(chord, next, place, bar, beat) {
      bits.chord.textContent = chord ? o.name(chord) : ''; bits.roman.textContent = chord ? o.roman(chord) : '';
      bits.next.textContent = next ? o.name(next) : 'end'; bits.where.textContent = place; bits.bar.textContent = bar;
      bits.beats.forEach(function (x, i) { x.className = i <= beat ? 'on' : ''; });
    }
    // Once a beat: the words and the lit chord. Every frame: the line across the bars.
    function follow() {
      var l = o.live(), list = secs(); if (!list.length) return;
      var w = l ? where(l) : null, at = w ? list.indexOf(w.section) : -1, p = l && l.transport.position();
      if (!w || (!l.playing && at !== open)) {
        var s = list[open]; if (seen !== 'still' + open + s.seq[0]) { seen = 'still' + open + s.seq[0]; light(-1, -1, 0); say(s.seq[0], s.seq[1] || (list[open + 1] && list[open + 1].seq[0]), s.label, plural(barsIn(s)), -1); marks(-1); }
        line(null); heardAt = -1; return;
      }
      if (at >= 0 && at !== heardAt) {
        heardAt = at;
        if (at === open) pinned = false;
        if (!pinned && !sheet && !drag && at !== open) { open = at; draw(); }
        else if (!o.desk() && lanes && lanesFor() !== lanesOn) repanel();
      }
      var beat = Math.floor(w.beat), k = [at, w.round, beat, w.chord, l.playing, open].join();
      if (k !== seen) {
        seen = k; light(l.playing ? at : -1, w.chord, Math.floor(w.inChord) + 1); marks(l.playing ? at : -1);
        say(w.section.seq[w.chord], p.next && sharp(p.next.chord || p.next.name), w.section.label + (w.times > 1 ? ', round ' + (w.round + 1) + ' of ' + w.times : ''), 'bar ' + (p.bar + 1) + ' of ' + p.inst.bars, l.playing ? p.beat : -1);
        if (lanes && lanesOn === l.transport) lanes.bar(p);
      }
      line(l.playing ? { at: at, part: w.part } : null);
    }
    function light(s, c, beats) {
      tiles.forEach(function (t) {
        var on = t.s === s && t.c === c; t.el.classList.toggle('live', on);
        Array.prototype.forEach.call(t.ticks.children, function (x, i) { x.className = on && i < beats ? 'on' : ''; });
      });
    }
    function marks(at) { Array.prototype.forEach.call(o.run.children, function (x, i) { x.classList.toggle('here', i === at); }); }
    function line(w) {
      if (!o.desk()) return;
      Array.prototype.forEach.call(o.run.children, function (col, i) {
        var l = col.lastChild, mine = !!w && i === w.at; l.classList.toggle('on', mine); if (!mine) return;
        var x = w.part * col.offsetWidth; l.style.transform = 'translateX(' + x + 'px)';
        if (drag || Date.now() - touched < HANDS_OFF_MS) return;
        var here = col.offsetLeft + x, want = here - lane.clientWidth * 0.35, off = want - lane.scrollLeft;
        if (still()) { if (here < lane.scrollLeft || here > lane.scrollLeft + lane.clientWidth) lane.scrollLeft = want; } else if (Math.abs(off) > 1) lane.scrollLeft += off * (Math.abs(off) > 300 ? 0.2 : 0.12);
      });
    }
    function tick() { raf = 0; if (row.hidden || !o.run.isConnected) return; follow(); if (playing()) start(); }
    function start() { if (browser && !raf) raf = global.requestAnimationFrame(tick); }

    /* ---- opening a section ---- */
    function pick(i) { if (i === open) return; open = i; var l = o.live(); pinned = !!(l && l.playing && heardAt !== i); draw(); reveal(); }
    function reveal() {
      var el = o.run.children[open]; if (!browser || !el) return;
      var a = el.offsetLeft - 12, z = el.offsetLeft + el.offsetWidth + 12;
      if (a < lane.scrollLeft || z > lane.scrollLeft + lane.clientWidth) lane.scrollLeft = Math.max(0, z - a > lane.clientWidth ? a : a - (lane.clientWidth - (z - a)) / 2);
    }

    /* ---- changing it ---- */
    function edit(msg, fn) { o.edit(msg, fn); }
    function addChord(i, chord, at) {
      if (!playing()) o.strum(chord);
      edit(null, function () { put(secs()[i], at == null ? secs()[i].seq.length : at, chord); });
    }
    function twins(s) { var sig = s.seq.join(' '); return secs().filter(function (x) { return x.label === s.label && x.seq.join(' ') === sig; }); }
    function each(s, fn) { var list = every ? twins(s) : [s]; edit(null, function () { list.forEach(fn); }); }

    /* ---- sheets: rebuilt from the song on every change, so they never go stale ---- */
    var scrim = null, box = null, opener = null;
    function openSheet(next) {
      var fresh = !sheet; sheet = next;
      if (fresh) {
        opener = document.activeElement;
        scrim = make('div', 'sbScrim'); box = make('div', 'sbSheet'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.tabIndex = -1;
        scrim.onclick = closeSheet;
        box.addEventListener('keydown', function (e) {
          if (e.key === 'Escape') { e.stopPropagation(); closeSheet(); }
          if (e.key !== 'Tab') return;
          var all = Array.prototype.filter.call(box.querySelectorAll('button,select,input'), function (x) { return !x.disabled; }), a = all[0], z = all[all.length - 1];
          if (e.shiftKey && (document.activeElement === a || document.activeElement === box)) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
        });
        o.sheets.appendChild(scrim); o.sheets.appendChild(box);
        if (global.NavHistory) global.NavHistory.open('songSheet', shut);
      }
      draw();
      if (fresh && box.focus) box.focus({ preventScroll: true });
    }
    function shut() {
      if (!sheet) return;
      sheet = null; scrim.parentNode.removeChild(scrim); box.parentNode.removeChild(box); scrim = box = null;
      draw();
      var to = opener && opener.getAttribute ? opener.getAttribute('data-k') : null; opener = null;
      refocus(to);
    }
    function closeSheet() { if (!sheet) return; if (global.NavHistory) global.NavHistory.dismiss(); else shut(); }
    // The sheet goes first: redrawing it for a section the edit just removed would
    // close it a second time, and take the song view with it.
    function leaveFor(fn) { function go() { shut(); fn(); } if (global.NavHistory) global.NavHistory.settleAfter(null, go); else go(); }
    function group(title) { var g = make('div', 'sbGroup'); if (title) g.appendChild(make('h3', '', title)); var w = make('div', 'sbWrap'); g.appendChild(w); body.appendChild(g); return w; }
    function chips(title, list, on, text, fn, k) {
      var w = group(title);
      list.forEach(function (v) { var b = key(button('chip' + (v === on ? ' on' : ''), text(v)), k + v); b.setAttribute('aria-pressed', String(v === on)); o.tap(b, function () { fn(v); }); w.appendChild(b); });
      return w;
    }
    function act(w, text, fn, cls, off, label) { var b = key(button('btn ghost ' + (cls || ''), text, label), cls || text); b.disabled = !!off; o.tap(b, fn); w.appendChild(b); return b; }
    function choose(name, label, list, on, fn) {
      var sel = key(make('select', 'songSectSel'), name); sel.setAttribute('aria-label', label);
      list.forEach(function (v) { var op = make('option', '', v[1]); op.value = v[0]; if (v[0] === on) op.selected = true; sel.appendChild(op); });
      sel.value = on; sel.onchange = function () { fn(sel.value); };
      return sel;
    }
    var body = null;
    function drawSheet() {
      var s = sheet.section, i = secs().indexOf(s), had = box.querySelector ? box.querySelector('.sbSheetBody') : null, top = had ? had.scrollTop : 0;
      // Undo hands back copies: the same part of the song is still the one open.
      if (i < 0 && secs()[sheet.i] && secs()[sheet.i].label === s.label) { i = sheet.i; s = sheet.section = secs()[i]; }
      sheet.i = i;
      if (i < 0 || (sheet.kind === 'chord' && s.seq[sheet.c] == null)) { closeSheet(); return; }
      box.innerHTML = '';
      var head = make('div', 'sbSheetHead'), x = key(button('iconBtn', null, 'Close'), 'close'), title = sheet.kind === 'chord' ? s.label + ', chord ' + (sheet.c + 1) : s.label;
      x.innerHTML = o.icons.close; o.tap(x, closeSheet); head.appendChild(make('h2', '', title)); head.appendChild(x);
      box.setAttribute('aria-label', title); box.appendChild(head);
      body = make('div', 'sbSheetBody'); box.appendChild(body);
      if (sheet.kind === 'chord') chordSheet(s, i, sheet.c); else sectionSheet(s, i);
      body.scrollTop = top;
    }
    function chordSheet(s, i, c) {
      var list = secs(), chord = s.seq[c], lens = Recipes().lensOf(s), same = twins(s).length;
      var prev = c ? s.seq[c - 1] : i ? list[i - 1].seq[list[i - 1].seq.length - 1] : null, next = s.seq[c + 1] || null;
      function swap(v) { if (v === chord) return; if (!playing()) o.strum(v); each(s, function (t) { t.seq[c] = v; mine(t); }); }
      var w = group(prev ? 'Best after ' + o.name(prev) + ' first' : 'Chords in this key'); w.className += ' sbSwaps';
      var opts = ranked(o.key(), prev, next); if (!opts.some(function (x) { return x.chord === chord; })) opts.unshift({ chord: chord });
      opts.forEach(function (x) { var b = key(pickCard(x.chord, false, o.name(x.chord)), 'swap' + x.chord); if (x.chord === chord) b.className += ' on'; b.setAttribute('aria-pressed', String(x.chord === chord)); o.tap(b, function () { swap(x.chord); }); w.appendChild(b); });
      var m = /^([A-G]#?)(.*)$/.exec(chord), any = group('Any chord'), kinds = KINDS.slice();
      if (m && !KINDS.some(function (k) { return k[0] === m[2]; })) kinds.push([m[2], m[2]]);
      if (m) {
        any.appendChild(choose('root', 'Root', ROOTS.map(function (r) { return [r, o.name(r)]; }), m[1], function (v) { swap(v + m[2]); }));
        any.appendChild(choose('kind', 'Kind of chord', kinds, m[2], function (v) { swap(m[1] + v); }));
      }
      chips('How long', Recipes().BEATS, lens[c], function (b) { return LONG[b]; }, function (b) { each(s, function (t) { setLen(t, c, b); }); }, 'len');
      if (same > 1) {
        var lab = make('label', 'sbEvery'), cb = key(make('input'), 'every'); cb.type = 'checkbox'; cb.checked = every; cb.onchange = function () { every = cb.checked; };
        lab.appendChild(cb); lab.appendChild(make('span', '', 'Change all ' + same + ' matching ' + s.label.toLowerCase() + ' sections')); body.appendChild(lab);
      }
      var a = group();
      function shift(d) { sheet.c = c + d; each(s, function (t) { var x = take(t, c); put(t, c + d, x.chord, x.beats); }); }
      act(a, 'Move left', function () { shift(-1); }, 'sbLeft', !c); act(a, 'Move right', function () { shift(1); }, 'sbRight', c >= s.seq.length - 1);
      act(a, 'Remove', function () {
        if (s.seq.length === 1) { leaveFor(function () { edit('Removed the ' + s.label.toLowerCase() + '.', function () { secs().splice(secs().indexOf(s), 1); }); refocus('tile' + open + '.0'); }); return; }
        leaveFor(function () { each(s, function (t) { take(t, c); }); refocus('tile' + secs().indexOf(s) + '.' + Math.min(c, s.seq.length - 1)); });
      }, 'sbGone');
    }
    function sectionSheet(s, i) {
      var n = secs().length, labels = LABELS.indexOf(s.label) < 0 ? [s.label].concat(LABELS) : LABELS, lens = Recipes().lensOf(s), even = lens.every(function (x) { return x === lens[0]; }) ? lens[0] : 0;
      var a = group(); act(a, 'Play from here', function () { o.play(i); closeSheet(); }); act(a, 'Loop it', function () { o.loop(i); closeSheet(); });
      chips('Name', labels, s.label, String, function (v) { edit(null, function () { s.label = v; delete s.from; }); }, 'name');
      chips('Plays', Recipes().TIMES, Recipes().timesOf(s), function (v) { return PLAYS[v]; }, function (v) { edit(null, function () { s.times = v; s.timesSet = true; }); }, 'times').className += ' sbTimes';
      chips('Each chord lasts', Recipes().BEATS, even, function (v) { return LONG[v]; }, function (v) { edit(null, function () { twins(s).forEach(function (t) { setLens(t, t.seq.map(function () { return v; })); }); }); }, 'each').className += ' sbBeatsEach';
      var b = group('Chords'); act(b, 'Swap chords', function () { o.swap(secs().indexOf(s)); }, 'songSwapBtn'); act(b, 'Open in the chord builder', function () { leaveFor(function () { o.builder(secs().indexOf(s)); }); }, 'songSectEdit');
      var c = group('This section');
      act(c, 'Move earlier', function () { edit(null, function () { moveSection(secs(), i, i - 1); }); }, 'songSectMove up', !i);
      act(c, 'Move later', function () { edit(null, function () { moveSection(secs(), i, i + 2); }); }, 'songSectMove dn', i === n - 1);
      act(c, 'Copy', function () { edit('Copied the ' + s.label.toLowerCase() + '.', function () { secs().splice(i + 1, 0, Object.assign({}, s, { seq: s.seq.slice() })); }); }, 'songSectDup');
      var rm = act(c, 'Delete', function () {
        if (!o.arm(rm)) { rm.textContent = 'Tap again to delete'; return; }
        leaveFor(function () { edit('Deleted the ' + s.label.toLowerCase() + '.', function () { secs().splice(secs().indexOf(s), 1); }); refocus('tile' + open + '.0'); });
      }, 'rm', false, 'Remove ' + s.label + ' section');
    }

    /* ---- drag: hold on touch, pull with a mouse (the strip's own grammar) ---- */
    function grab(el, what) {
      el.addEventListener('pointerdown', function (e) {
        if (e.button > 0 || drag || (what.kind === 'section' && secs().length < 2)) return;
        var id = e.pointerId, x = e.clientX, y = e.clientY, px = x, py = y, touch = e.pointerType === 'touch', up = false, ghost = null, to = null, mark = null, slide = 0, src = what.of || el;
        var hold = touch ? setTimeout(lift, HOLD_MS) : null, box0;
        function stop(ev) { ev.preventDefault(); }
        function lift() {
          hold = null; up = true; drag = what; box0 = src.getBoundingClientRect();
          ghost = src.cloneNode(true); ghost.className += ' sbGhost'; ghost.style.width = Math.min(box0.width, 260) + 'px'; ghost.style.height = Math.min(box0.height, 120) + 'px';
          document.body.appendChild(ghost); src.classList.add('dragging');
          try { el.setPointerCapture(id); } catch (err) { /* gone already */ }
          document.addEventListener('touchmove', stop, { passive: false });
          slide = setInterval(nudge, 16); aim();
        }
        function unmark() { if (mark) mark.classList.remove('dropBefore', 'dropAfter'); mark = null; to = null; }
        function aim() {
          ghost.style.left = px - Math.min(x - box0.left, 200) + 'px'; ghost.style.top = py - Math.min(y - box0.top, 100) + 'px';
          unmark();
          var list = what.kind === 'section' ? Array.prototype.map.call(o.run.children, function (q, i) { return { el: q, s: i }; }) : tiles, best = null, near = 90;
          list.forEach(function (q) {
            var r = q.el.getBoundingClientRect(), d = Math.hypot(px - Math.max(r.left, Math.min(px, r.right)), (py - Math.max(r.top, Math.min(py, r.bottom))) * 1.4);
            if (d < near) { near = d; best = q; mark = q.el; to = { s: q.s, c: q.c, after: what.kind === 'section' && q.s !== what.s ? q.s > what.s : px > r.left + r.width / 2 }; } // a section trades places with the one it is dropped on
          });
          if (best) mark.classList.add(to.after ? 'dropAfter' : 'dropBefore');
        }
        function nudge() { // near an edge the strip moves under the finger
          if (what.kind !== 'section' && !o.desk()) return;
          var r = lane.getBoundingClientRect(), by = py < r.top - 40 || py > r.bottom + 40 ? 0 : px < r.left + 44 ? -12 : px > r.right - 44 ? 12 : 0;
          if (by) { lane.scrollLeft += by; aim(); }
        }
        function move(ev) {
          if (ev.pointerId !== id) return;
          px = ev.clientX; py = ev.clientY;
          if (up) { if (ev.cancelable) ev.preventDefault(); aim(); return; }
          var far = Math.abs(px - x) + Math.abs(py - y);
          if (touch) { if (far > 8) done(); } else if (far > 6) lift();
        }
        function done() {
          clearTimeout(hold); clearInterval(slide);
          if (ghost) ghost.parentNode.removeChild(ghost);
          var was = up, at = to; unmark(); src.classList.remove('dragging'); drag = null; up = false;
          document.removeEventListener('touchmove', stop);
          ['pointermove', 'pointerup', 'pointercancel'].forEach(function (n) { global.removeEventListener(n, handlers[n]); });
          return was ? at : null;
        }
        function release(ev) {
          if (ev.pointerId !== id) return;
          var was = up, at = done(); if (!was) return;
          swallow = Date.now(); touched = Date.now();
          if (at) drop(what, at); else draw();
        }
        var handlers = { pointermove: move, pointerup: release, pointercancel: function (ev) { if (ev.pointerId === id) { done(); } } };
        Object.keys(handlers).forEach(function (n) { global.addEventListener(n, handlers[n]); });
      });
      el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    }
    // The click a drop leaves behind must not also open what it landed on.
    var swallow = 0;
    [row, panel].forEach(function (x) { x.addEventListener('click', function (e) { if (Date.now() - swallow < 250) { e.stopPropagation(); e.preventDefault(); } }, true); });
    function drop(what, at) {
      var list = secs(), gap = at.c + (at.after ? 1 : 0);
      if (what.kind === 'section') { var to = at.s + (at.after ? 1 : 0); if (to !== what.s && to !== what.s + 1) edit(null, function () { moveSection(list, what.s, to); }); return; }
      if (what.kind === 'new') { addChord(at.s, what.chord, gap); return; }
      if (at.s === what.s && (gap === what.c || gap === what.c + 1)) return;
      if (at.s !== what.s && list[what.s].seq.length === 1) { o.say('That is its last chord. Delete the section instead.'); return; }
      edit(null, function () { moveChord(list, what.s, what.c, at.s, gap); });
    }

    /* ---- everything ---- */
    function focused() { var a = browser ? document.activeElement : null; return a && a.getAttribute ? a.getAttribute('data-k') : null; }
    function repanel() { var k = focused(); drawPanel(false); refocus(k); }
    function refocus(k) {
      if (!k || !browser) return;
      var all = [box, panel, row], i, el;
      for (i = 0; i < all.length; i++) { el = all[i] && all[i].querySelector('[data-k="' + k.replace(/["\\]/g, '') + '"]'); if (el && !el.disabled) { el.focus({ preventScroll: true }); return; } }
      if (box) box.focus({ preventScroll: true });
    }
    function draw() {
      var list = secs(), desk = !!o.desk(), on = list.length > 0 && !!o.shown(), k = focused(), left = lane.scrollLeft;
      row.hidden = now.hidden = panel.hidden = !on;
      row.className = 'sbRow' + (desk ? ' sbTimeline' : ''); names.hidden = !desk;
      o.run.innerHTML = ''; tiles = []; seen = '';
      if (!on) { if (lanes) { lanes.dispose(); lanes = null; } panel.innerHTML = ''; open = 0; pinned = false; return; }
      open = Math.max(0, Math.min(open, list.length - 1));
      drawSections(desk); if (desk) drawNames(); drawPanel(desk); lane.scrollLeft = left;
      if (sheet) drawSheet();
      paint(); follow(); start(); refocus(k);
    }
    // After a change the open section is the same one, wherever it went.
    var kept = null;
    function keep() { kept = secs()[open]; }
    function render() { var i = kept ? secs().indexOf(kept) : -1; if (i >= 0) open = i; kept = null; draw(); }
    ['pointerdown', 'wheel', 'touchmove'].forEach(function (n) { lane.addEventListener(n, function () { touched = Date.now(); }, { passive: true }); });
    if (browser && global.ResizeObserver) new ResizeObserver(function () { paint(); }).observe(lane);
    if (browser && global.MutationObserver) new MutationObserver(function () { paint(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
    return { now: now, row: row, panel: panel, render: render, keep: keep, wake: function () { seen = ''; if (!row.hidden) { if (!o.desk() && lanes && lanesFor() !== lanesOn) repanel(); follow(); start(); } },
      show: function (i) { open = i; pinned = playing(); draw(); reveal(); }, opened: function () { return open; }, close: closeSheet, busy: function () { return !!(sheet || drag); } };
  }

  var API = { LABELS: LABELS, plan: plan, firstPlay: firstPlay, locate: locate, barsIn: barsIn, setLen: setLen, put: put, take: take, moveChord: moveChord, moveSection: moveSection, ranked: ranked, mount: mount };
  global.SongBoard = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : this);
