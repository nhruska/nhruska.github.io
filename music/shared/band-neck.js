/* =====================================================================
 * band-neck.js  -  a fretboard you play along on, over the built-in band
 * ---------------------------------------------------------------------
 * A full screen neck (.nk, styles in band.css). Touch a string and it rings at
 * once, with the band's own recordings. Slide along a string, hold and pull to
 * bend, rock for vibrato, touch twice on one string to hammer on or pull off.
 * The dots are the Studio's: same colours, same meaning (legend.js).
 *
 * It owns no song and no clock. o.now() is the song playing (BandUI.now), asked
 * again on every look, so the neck carries on into the next song by itself and
 * closes when there is no band left to follow.
 *
 *   open({ now, icons, profile })   isOpen()   close()
 *
 * Pure, for the tests and for the DOM half below:
 *   LAYOUTS, SOUNDS, source(note, sound, layout) -> [recording, speed]
 *   keysFor(layout, sound)   every recording that neck can ask for
 *   views(score) -> { modes, shapes }   the seven relative modes, the three pairs
 *   view(p, score, choice)   what the neck shows now: scale, chord, landing, cue
 *   judge(goal, pc, at)      a landing in Practice changes: 'hit', 'miss' or ''
 *   player(ctx, sampleOf)    the strings: pluck() -> { bend, glide, lift, damp }
 *
 * Storage: music.neck.v1, one object of choices, every read checked. Every touch
 * also leaves the page as a 'band:practice' event. Loads after band-ui.js.
 * music/sw.js CORE must precache this file.
 * ===================================================================== */
(function (global) {
  'use strict';
  function dep(name, file) {
    if (global[name]) return global[name];
    if (typeof module !== 'undefined' && module.exports) { try { return require(file); } catch (e) {} }
    return null;
  }
  function Guide() { return dep('BandGuide', './band-guide.js'); }
  function Score() { return dep('BandScore', './band-score.js'); }
  function UI() { return dep('BandUI', './band-ui.js'); }
  function mod12(n) { return ((n % 12) + 12) % 12; }

  /* ---- the instruments ---- */
  // First string on top, as in a tab. down: how far Palm bass drops this neck.
  var LAYOUTS = [
    { id: 'ukulele', name: 'Ukulele, GCEA', strings: [69, 64, 60, 67], down: 24 },
    { id: 'guitar', name: 'Guitar, EADGBE', strings: [64, 59, 55, 50, 45, 40], down: 12 },
    { id: 'bass', name: 'Bass, EADG', strings: [43, 38, 33, 28], down: 0 }
  ];
  // set: which recordings. ring: seconds a note may sound. gain: how loud.
  var SOUNDS = [
    { id: 'nylon', name: 'Nylon guitar', set: 10, low: 44, high: 88, ring: 3.6, gain: 0.37 },
    { id: 'steel', name: 'Steel guitar', set: 8, low: 44, high: 88, ring: 3.6, gain: 0.32 },
    { id: 'electric', name: 'Electric guitar', set: 3, low: 52, high: 84, ring: 3.6, gain: 0.31 },
    { id: 'banjo', name: 'Banjo', set: 9, low: 44, high: 88, ring: 1.1, gain: 0.28 },
    { id: 'piano', name: 'Piano', ring: 3.6, gain: 0.44 },
    { id: 'palm', name: 'Palm bass', ring: 0.8, gain: 0.32 }
  ];
  var PALM = [25, 26, 28, 31, 33, 36, 39, 42, 45, 51];
  var SPAN = 8, LAST = 12; // frets on screen, and the highest first fret
  function pick(list, id) { return list.filter(function (x) { return x.id === id; })[0] || list[0]; }
  // The recording nearest a note, and how much faster to play it.
  function source(note, sound, layout) {
    var s = pick(SOUNDS, sound), base;
    if (s.id === 'palm') {
      note -= pick(LAYOUTS, layout).down;
      base = PALM.reduce(function (p, q) { return Math.abs(q - note) < Math.abs(p - note) ? q : p; });
      return ['soft_' + base, Math.pow(2, (note - base) / 12)];
    }
    if (s.id === 'piano') {
      base = Math.min(81, Math.max(45, 3 * Math.round(note / 3)));
      return ['p' + base, Math.pow(2, (note - base) / 12)];
    }
    base = Math.max(s.low, Math.min(s.high, 4 * Math.round(note / 4)));
    return [s.set + '_' + base, Math.pow(2, (note - base) / 12)];
  }
  function keysFor(layout, sound) {
    var out = {};
    pick(LAYOUTS, layout).strings.forEach(function (open) {
      for (var f = 0; f < LAST + SPAN; f++) out[source(open + f, sound, layout)[0]] = true;
    });
    return Object.keys(out);
  }

  /* ---- what to show ---- */
  var MODES = ['ionian', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'aeolian', 'locrian'];
  var MAJOR = [0, 2, 4, 5, 7, 9, 11], MINOR5 = [0, 3, 5, 7, 10], MAJOR5 = [0, 2, 4, 7, 9];
  var COLOR = { ionian: 11, dorian: 9, phrygian: 1, lydian: 6, mixolydian: 10, aeolian: 8, locrian: 6 };
  var FOLLOW = [
    ['auto', 'Home scale, changes only if a section needs it'], ['home', 'Home scale all song'],
    ['section', 'Best scale for each section'], ['chord', 'New scale for every chord'], ['five', 'Five notes of the home key']
  ];
  function homeMode(score) { return { major: 'ionian', minor: 'aeolian' }[score.mode] || score.mode; }
  function tonicPc(score) { return Score().notePc(score.tonic); }
  function named(pc, score) { return Guide().noteName(pc, score.tonic, score.mode); }
  function title(m) { return m.charAt(0).toUpperCase() + m.slice(1); }
  function addTo(pc, steps) { return steps.map(function (s) { return mod12(pc + s); }); }
  function modePcs(pc, mode) { var i = MODES.indexOf(mode); return addTo(pc, MAJOR.map(function (s, k) { return mod12(MAJOR[(i + k) % 7] - MAJOR[i]); })); }
  function views(score) {
    var home = MODES.indexOf(homeMode(score)), parent = mod12(tonicPc(score) - MAJOR[home]);
    return {
      modes: MODES.map(function (m, i) { var pc = mod12(parent + MAJOR[i]); return { pc: pc, mode: m, name: named(pc, score) + ' ' + title(m) }; }),
      shapes: [9, 2, 4].map(function (d) { return mod12(parent + d); })
        .sort(function (a, b) { return mod12(a - tonicPc(score)) - mod12(b - tonicPc(score)); })
        .map(function (pc) { return { pc: pc, name: named(pc, score) + ' minor / ' + named(mod12(pc + 3), score) + ' major' }; })
    };
  }
  // -> { pc, mode, pcs, name, five }
  function scaleOf(p, score, scale) {
    var G = Guide(), at = tonicPc(score), home = homeMode(score), m = home, pick5 = /^shape(\d)$/.exec(scale), rel = /^mode(\d)$/.exec(scale);
    if (pick5) { var s = views(score).shapes[+pick5[1] % 3]; return { pc: s.pc, mode: '', pcs: addTo(s.pc, MINOR5), name: named(s.pc, score) + ' minor pentatonic', five: true }; }
    if (scale === 'five') return { pc: at, mode: '', pcs: addTo(at, home === 'ionian' ? MAJOR5 : MINOR5), name: named(at, score) + (home === 'ionian' ? ' major' : ' minor') + ' pentatonic', five: true };
    if (rel) { var v = views(score).modes[+rel[1] % 7]; at = v.pc; m = v.mode; }
    else if (scale === 'chord') {
      var c = Score().parseChord(p.chord.chord);
      at = c.pc;
      m = mod12(c.third - c.pc) === 3 ? 'dorian' : c.seventh != null && mod12(c.seventh - c.pc) === 10 ? 'mixolydian' : 'ionian';
    } else if (scale === 'section') m = G.bestMode(p.inst.chords, score.tonic, home).mode;
    else if (scale !== 'home') m = G.sectionMode(p.inst.chords, score.tonic, home);
    m = { major: 'ionian', minor: 'aeolian' }[m] || m;
    return { pc: at, mode: m, pcs: modePcs(at, m), name: named(at, score) + ' ' + title(m), five: false };
  }
  // choice: { scale, guided }
  function view(p, score, choice) {
    var G = Guide(), s = scaleOf(p, score, choice.scale), strict = s.five && choice.guided;
    var c = Score().parseChord(p.chord.shape) || Score().parseChord(p.chord.chord);
    var tones = [c.pc, c.third, c.fifth, c.seventh].filter(function (t) { return t != null; });
    var names = G.toneNames(p.chord.shape, score.tonic, score.mode);
    var g = p.next ? G.landing(p.chord.chord, p.next.chord, score.tonic, score.mode, strict ? s.pcs : null) : null;
    if (g && g.to != null) names[g.to] = names[g.to] || g.toName;
    return {
      scale: s, tones: tones, landing: g, next: g && g.to != null ? g.to : null,
      color: s.mode ? mod12(s.pc + COLOR[s.mode]) : null,
      cue: s.five ? (g && g.to != null ? G.moveText(g, p.next.name) : '') : UI().cueText(p, score, g),
      name: function (pc) { return names[pc] || named(pc, score); },
      // root (of the chord, or home), chord, scale, ghost (a chord note outside the scale), or off
      kind: function (pc) {
        var inside = s.pcs.indexOf(pc) >= 0, chord = tones.indexOf(pc) >= 0;
        if (!inside) return chord && !strict ? 'ghost' : 'off';
        return chord ? (pc === c.pc ? 'root' : 'chord') : pc === s.pc ? 'root' : 'scale'; // as the Studio's neck does
      }
    };
  }

  /* ---- practice changes ---- */
  // Play the first note of the cue, then the second within a beat of the change.
  var EARLY = 0.08; // a player leans into a change
  function judge(goal, pc, at) {
    if (!goal || at < goal.due - EARLY) return '';
    return at < goal.due + goal.beat ? (pc === goal.pc ? 'hit' : 'miss') : 'late';
  }

  /* ---- the strings ---- */
  var MOST = 12; // notes sounding at once
  function player(ctx, sampleOf) {
    var live = [], strings = {};
    // o: { note, sound, layout, string, pressure, art: '' | 'hammer' | 'pull', delay }
    function pluck(o) {
      var s = pick(SOUNDS, o.sound), got = source(o.note, o.sound, o.layout), buffer = sampleOf(got[0]);
      if (!buffer) return null;
      var src = ctx.createBufferSource(), gain = ctx.createGain(), at = ctx.currentTime + (o.delay || 0);
      var level = s.gain * (o.pressure > 0 && o.pressure !== 0.5 ? 0.72 + Math.min(o.pressure, 1) * 0.52 : 1);
      var ended = false, damped = false, anchor = o.note;
      src.buffer = buffer; src.playbackRate.value = got[1];
      gain.gain.setValueAtTime(o.art ? level * 0.36 : level, at);
      if (o.art) gain.gain.linearRampToValueAtTime(level * (o.art === 'pull' ? 0.67 : 0.81), at + 0.021);
      gain.gain.setTargetAtTime(0.0001, at + s.ring * 0.74, 0.11);
      src.connect(gain); gain.connect(ctx.destination);
      var voice = {
        bend: function (cents) { if (!ended && !damped) src.detune.setTargetAtTime((anchor - o.note) * 100 + cents, ctx.currentTime, 0.012); },
        glide: function (note) {
          if (ended || damped || Math.abs(note - o.note) > 7) return false;
          anchor = note; voice.bend(0); return true;
        },
        damp: function (release) {
          if (ended || damped) return;
          damped = true;
          var when = Math.max(ctx.currentTime, at + (release ? 0.095 : 0.015));
          gain.gain.cancelScheduledValues(when);
          gain.gain.setTargetAtTime(0.0001, when, release ? (s.id === 'piano' ? 0.11 : 0.058) : 0.014);
          src.stop(when + (release ? 0.62 : 0.09));
        },
        sounding: function () { return strings[o.string] === voice; }
      };
      while (live.length >= MOST) live.shift().damp();
      if (s.id !== 'piano' && strings[o.string]) strings[o.string].damp(); // one string, one note
      strings[o.string] = voice; live.push(voice);
      src.onended = function () {
        ended = true;
        var i = live.indexOf(voice); if (i >= 0) live.splice(i, 1);
        if (strings[o.string] === voice) delete strings[o.string];
        src.disconnect(); gain.disconnect();
      };
      src.start(at); src.stop(at + s.ring);
      return voice;
    }
    return { pluck: pluck, hush: function () { live.slice().forEach(function (v) { v.damp(); }); strings = {}; }, count: function () { return live.length; } };
  }
  // A held string pulled up or down the screen: up to two frets' worth, still at rest.
  function bendCents(dy, height) {
    var c = Math.max(-200, Math.min(200, -dy * 240 / Math.max(22, height)));
    return Math.abs(c) < 7 ? 0 : c;
  }

  /* ---- what the person chose ---- */
  var KEY = 'music.neck.v1';
  var FRESH = { layout: '', sound: 'nylon', scale: 'auto', guided: true, target: true, express: true, snap: false };
  function load(profile) {
    var out = Object.assign({}, FRESH), raw = null;
    try { raw = JSON.parse(global.localStorage.getItem(KEY)); } catch (e) {}
    if (raw && typeof raw === 'object') Object.keys(FRESH).forEach(function (k) { if (typeof raw[k] === typeof FRESH[k]) out[k] = raw[k]; });
    if (!LAYOUTS.some(function (l) { return l.id === out.layout; })) out.layout = /guitar/.test(profile || '') ? 'guitar' : 'ukulele';
    out.sound = pick(SOUNDS, out.sound).id;
    if (!/^(shape[0-2]|mode[0-6])$/.test(out.scale) && !FOLLOW.some(function (f) { return f[0] === out.scale; })) out.scale = 'auto';
    return out;
  }
  function save(c) { try { global.localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) {} }

  /* ---- the screen ---- */
  var notes = []; // what was played while practicing, kept until the page closes, so Back loses nothing
  var shown = null;
  function esc(s) { return dep('Esc', './esc.js').esc(s); }
  function chip(what, label) { return '<button class="chip" type="button" data-nk="' + what + '" aria-pressed="false">' + label + '</button>'; }
  function field(what, label) { return '<label class="filterField"><span class="filterFieldLbl">' + label + '</span><select class="filterSel" data-nksel="' + what + '"></select></label>'; }
  function html(icons) {
    return '<div class="nk-top">'
      + '<button class="iconBtn backArrowBtn" type="button" data-nk="back" aria-label="Back to the song"><span aria-hidden="true">\u2190</span></button>'
      + '<div class="nk-now"><p class="nk-chords"><b class="bd-chord" data-nkchord></b> <span class="bd-rn" data-nkrn></span>'
      + '<span class="nk-then"><span class="bd-lbl" data-nkin></span> <b data-nknext></b> <span class="bd-rn" data-nknextrn></span></span></p>'
      + '<p class="bd-cue" data-nkcue></p></div>'
      + '<button class="iconBtn" type="button" data-nk="play" aria-label="Play">' + icons.play + '</button>'
      + '<button class="iconBtn" type="button" data-nk="full" aria-label="Full screen, sideways" title="Full screen, sideways"><span aria-hidden="true">\u26F6</span></button>'
      + '<div class="nk-tools"><span class="bd-lbl nk-scale" data-nkscale></span>'
      + '<div class="transposeChip"><button type="button" data-nk="down" aria-label="Lower frets">\u2212</button><span class="v" data-nkrange></span>'
      + '<button type="button" data-nk="up" aria-label="Higher frets">+</button></div>'
      + '<button class="chip" type="button" data-nk="options" aria-expanded="false">Options</button></div>'
      + '</div>'
      + '<p class="bd-say" role="status" data-nksay></p>'
      + '<div class="nk-frets" data-nkfrets aria-hidden="true"></div>'
      + '<div class="nk-board" data-nkboard role="group"></div>'
      + '<div class="nk-opts" data-nkopts hidden><div class="bd-picks">' + field('layout', 'Strings') + field('sound', 'Sound') + field('scale', 'Scale') + '</div>'
      + '<div class="nk-chips">' + chip('guided', 'Only notes that fit') + chip('target', 'Show the next note') + chip('express', 'Slides and bends') + chip('snap', 'Snap to the beat') + chip('drill', 'Practice changes') + '</div>'
      + '<p class="bd-hint" data-nkhint></p><div data-nklegend></div>'
      + '<p class="bd-hint">Slide along a string. Hold, then pull up or down to bend, or rock for vibrato. Touch a second fret on the same string to hammer on. Lift it to pull off.</p>'
      + '<div class="bd-row"><p class="bd-hint" data-nktally></p><button class="chip" type="button" data-nk="export" hidden>Save practice notes</button></div></div>';
  }

  function open(o) {
    if (shown || !o.now()) return false;
    var choice = load(o.profile), first = 0, song = null, v = null, seen = '', drawn = '', timer = null, closed = false;
    var root = document.createElement('div'), from = document.activeElement;
    root.className = 'nk'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Play along');
    root.innerHTML = html(o.icons);
    document.body.appendChild(root);
    var $ = function (s) { return root.querySelector(s); }, board = $('[data-nkboard]'), act = function (n) { return $('[data-nk="' + n + '"]'); };
    var drill = false, goal = null, landed = 0, tries = 0;

    /* sound: its own context, tuned for touch. The band's is tuned for not dropping out. */
    var AC = global.AudioContext || global.webkitAudioContext, ctx = null, strings = null, buffers = {}, loading = 0, failed = false;
    function say(t) { var el = $('[data-nksay]'); if (el.textContent !== t) el.textContent = t; }
    function wakeSound() { if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(function () {}); }
    function fetchSound() {
      var need = keysFor(choice.layout, choice.sound).filter(function (k) { return !buffers[k]; }), turn = ++loading;
      failed = false;
      if (!need.length) { say(''); return; }
      var slow = setTimeout(function () { if (turn === loading && !closed) say('Getting this instrument ready.'); }, 400);
      global.BandRecorder.samples(need).then(function (got) {
        clearTimeout(slow);
        if (closed) return;
        Object.keys(got).forEach(function (k) {
          var b = ctx.createBuffer(1, got[k].length, global.BandPlayers.RATE);
          if (b.copyToChannel) b.copyToChannel(got[k], 0); else b.getChannelData(0).set(got[k]);
          buffers[k] = b;
        });
        if (turn === loading) say('');
      }, function () { clearTimeout(slow); if (!closed && turn === loading) { failed = true; say('The instrument did not load. Check your connection, then touch a fret to try again.'); } });
    }
    try {
      ctx = new AC({ latencyHint: 'interactive' });
      strings = player(ctx, function (k) { return buffers[k]; });
      wakeSound(); fetchSound();
    } catch (e) { say('This browser cannot play the fretboard.'); }

    /* the neck */
    function build() {
      var l = pick(LAYOUTS, choice.layout), out = '', nums = '';
      liftAll();
      for (var f = first; f < first + SPAN; f++) nums += '<span' + ([3, 5, 7, 9, 12, 15, 17, 19].indexOf(f) >= 0 ? ' class="on"' : '') + '>' + f + '</span>';
      l.strings.forEach(function (open, row) {
        for (var i = first; i < first + SPAN; i++) out += '<button class="nk-pad" type="button" tabindex="-1" data-note="' + (open + i) + '" data-row="' + row + '" data-fret="' + i + '"><i></i></button>';
      });
      $('[data-nkfrets]').innerHTML = nums;
      board.innerHTML = out;
      board.setAttribute('aria-label', l.name + ', frets ' + first + ' to ' + (first + SPAN - 1));
      board.firstChild.tabIndex = 0;
      $('[data-nkrange]').textContent = first + '-' + (first + SPAN - 1);
      act('down').disabled = first === 0; act('up').disabled = first === LAST;
      drawn = ''; if (v) paintPads();
    }
    function paintPads() {
      var key = [v.scale.name, v.tones, v.next, choice.guided, choice.target].join();
      if (key === drawn) return;
      drawn = key;
      var at = document.activeElement, here = board.contains(at);
      Array.prototype.forEach.call(board.children, function (b) {
        var pc = +b.getAttribute('data-note') % 12, kind = v.kind(pc), name = v.name(pc);
        var next = choice.target && pc === v.next, was = b.classList.contains('ringing');
        b.className = 'nk-pad nk-' + kind + (next ? ' nk-next' : '') + (choice.target && pc === v.color ? ' nk-color' : '') + (was ? ' ringing' : '');
        b.disabled = choice.guided && kind === 'off' && !next;
        b.firstChild.textContent = name;
        b.setAttribute('aria-label', name + ', string ' + (+b.getAttribute('data-row') + 1) + ', fret ' + b.getAttribute('data-fret')
          + (kind === 'off' ? '' : ', ' + { root: 'root', chord: 'chord note', scale: 'scale note', ghost: 'chord note outside the scale' }[kind]) + (next ? ', next' : ''));
      });
      var stop = board.querySelector('[tabindex="0"]');
      if (!stop || stop.disabled) { if (stop) stop.tabIndex = -1; stop = board.querySelector('.nk-pad:not(:disabled)'); if (stop) stop.tabIndex = 0; }
      if (here && at.disabled && stop) stop.focus({ preventScroll: true }); // the note it was on left the scale
    }
    function text(sel, t) { var el = $(sel); if (el.textContent !== t) el.textContent = t; }
    function roman(ev) { var C = global.Circle; return ev && C && C.romanFor ? C.romanFor(ev.chord, song.score.tonic) : ''; }
    function look() {
      var s = o.now();
      if (!s) { clearInterval(timer); leave(); return; }
      if (!song || s.transport !== song.transport) { song = s; seen = ''; goal = null; fillOptions(); }
      var p = song.transport.position(), on = /^(playing|preparing)$/.test(song.transport.status());
      if (!p) return;
      if (!on) goal = null; // stopped: the change it was waiting for has moved
      var key = [p.inst.index, p.inst.chart, p.inst.role, p.chordIndex, p.next && p.next.chord, on].join();
      if (key !== seen) {
        seen = key;
        v = view(p, song.score, choice);
        text('[data-nkchord]', p.chord.name); text('[data-nkrn]', roman(p.chord));
        text('[data-nknext]', p.next ? p.next.name : 'End'); text('[data-nknextrn]', roman(p.next));
        text('[data-nkscale]', v.scale.name);
        text('[data-nkcue]', v.cue);
        var b = act('play'); b.innerHTML = on ? o.icons.pause : o.icons.play; b.setAttribute('aria-label', on ? 'Pause' : 'Play');
        paintPads();
      }
      text('[data-nkin]', p.beatsLeft > 4 ? 'in ' + Math.ceil(p.beatsLeft / 4) + ' bars' : 'in ' + p.beatsLeft);
    }

    /* touch */
    var held = {};
    function touched(note) {
      var at = performance.now() / 1000, pc = note % 12, p = song.transport.position();
      if (song.transport.status() !== 'playing' || !p) return;
      var spt = Score().secondsPerTick(song.transport.bpm()), PPQ = Score().PPQ;
      if (drill) {
        var r = judge(goal, pc, at);
        if (r) { if (r !== 'late') { tries++; if (r === 'hit') landed++; say(r === 'hit' ? 'Landed. ' + landed + ' of ' + tries + '.' : 'Missed that one. ' + landed + ' of ' + tries + '.'); } goal = null; }
        if (v.landing && v.next != null && pc === v.landing.from) goal = { pc: v.next, beat: PPQ * spt, due: at + (p.chord.startTick + p.chord.durationTicks - p.tick) * spt };
      }
      var ev = { song: song.title, key: song.score.tonic, bpm: song.transport.bpm(), section: p.inst.name, occurrence: p.inst.occurrence, bar: p.bar + 1, beat: 1 + (p.tick % Score().BAR) / PPQ,
        note: note, chord: p.chord.name, scale: v.scale.name, strings: choice.layout, sound: choice.sound, guided: choice.guided, snap: choice.snap };
      if (drill) { notes.push(ev); if (notes.length > 512) notes.shift(); }
      try { document.dispatchEvent(new CustomEvent('band:practice', { detail: ev })); } catch (e) {}
    }
    // Seconds until the next sixteenth the person will hear, or now.
    function wait() {
      if (!choice.snap || song.transport.status() !== 'playing') return 0;
      var p = song.transport.position(), spt = Score().secondsPerTick(song.transport.bpm()), step = Score().PPQ / 4;
      var to = Math.ceil((p.tick - 0.024 / spt) / step) * step;
      return Math.max(0, (to - p.tick) * spt - (ctx.outputLatency || ctx.baseLatency || 0));
    }
    function strike(b, pressure, art) {
      var note = +b.getAttribute('data-note');
      var voice = strings && strings.pluck({ note: note, sound: choice.sound, layout: choice.layout, string: b.getAttribute('data-row'), pressure: pressure, art: art, delay: wait() });
      if (voice) { b.classList.add('ringing'); touched(note); } // no recording yet: nothing was played
      else if (failed) fetchSound();
      return voice;
    }
    function expressive() { return choice.express && choice.sound !== 'piano'; }
    function others(id, row, but) {
      return Object.keys(held).filter(function (k) { return k !== id && held[k] && held[k].row === row && held[k].pad !== but; }).map(function (k) { return held[k]; });
    }
    function lift(e) {
      var id = String(e.pointerId), h = held[id];
      delete held[id];
      if (!h) return;
      var mine = h.voice && h.voice.sounding();
      h.pad.classList.remove('ringing');
      if (h.voice) h.voice.damp(true);
      if (e.type !== 'pointerup' || !expressive() || choice.snap || !mine) return;
      var under = others(id, h.row, h.pad).pop(); // a finger still down on this string: pull off to it
      if (under && !under.pad.disabled) under.voice = strike(under.pad, 0.5, 'pull');
    }
    function liftAll() { Object.keys(held).forEach(function (id) { lift({ pointerId: id, type: 'cancel' }); }); if (strings) strings.hush(); }
    function move(e) {
      var id = String(e.pointerId), h = held[id], now = performance.now();
      if (h && h.voice && expressive()) {
        var dy = e.clientY - h.y;
        if (h.bending || (now - h.since > 145 && Math.abs(dy) > 3 && Math.abs(e.clientX - h.x) < h.w * 0.4)) { h.bending = true; h.voice.bend(bendCents(dy, h.h)); return; }
      }
      var at = document.elementFromPoint(e.clientX, e.clientY), b = at && at.closest('.nk-pad');
      if (!b || !board.contains(b) || b.disabled || (h && h.pad === b)) return;
      var row = b.getAttribute('data-row'), box = b.getBoundingClientRect();
      if (h && h.voice && expressive() && h.row === row && !choice.snap && h.voice.glide(+b.getAttribute('data-note'))) {
        h.pad.classList.remove('ringing'); b.classList.add('ringing');
        h.pad = b; h.x = e.clientX; h.y = e.clientY; h.since = now;
        touched(+b.getAttribute('data-note'));
        return;
      }
      lift(e);
      var hammer = expressive() && !choice.snap && others(id, row, b).length > 0;
      held[id] = { pad: b, row: row, x: e.clientX, y: e.clientY, w: box.width, h: box.height, since: now, voice: strike(b, e.pressure, hammer ? 'hammer' : '') };
    }
    board.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault(); wakeSound();
      try { board.setPointerCapture(e.pointerId); } catch (x) {}
      held[String(e.pointerId)] = null; move(e);
    });
    board.addEventListener('pointermove', function (e) { if (Object.prototype.hasOwnProperty.call(held, String(e.pointerId))) move(e); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (t) { board.addEventListener(t, lift); });
    board.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    // A keyboard or a screen reader: a click with no pointer behind it.
    board.addEventListener('click', function (e) {
      var b = e.target.closest('.nk-pad');
      if (e.detail || !b) return;
      wakeSound();
      var voice = strike(b, 0.5, '');
      setTimeout(function () { b.classList.remove('ringing'); if (voice) voice.damp(true); }, 350);
    });
    root.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { // Options first, then the neck
        e.preventDefault(); e.stopPropagation();
        if ($('[data-nkopts]').hidden) leave(); else { toggleOptions(false); act('options').focus(); }
        return;
      }
      if (e.key === 'Tab') { // the song behind is covered: stay in here
        var all = Array.prototype.filter.call(root.querySelectorAll('button,select'), function (x) { return !x.disabled && x.tabIndex >= 0 && x.getClientRects().length; });
        var end = e.shiftKey ? all[0] : all[all.length - 1];
        if (document.activeElement === end) { e.preventDefault(); (e.shiftKey ? all[all.length - 1] : all[0]).focus(); }
        return;
      }
      var b = e.target.closest('.nk-pad'), step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -SPAN, ArrowDown: SPAN }[e.key];
      if (!b || !step) return;
      e.preventDefault(); e.stopPropagation();
      var list = Array.prototype.slice.call(board.children), i = list.indexOf(b) + step;
      while (list[i] && list[i].disabled) i += step;
      if (list[i]) { b.tabIndex = -1; list[i].tabIndex = 0; list[i].focus(); }
    });

    /* options */
    function fillOptions() {
      var w = views(song.score);
      function opts(list, at) { return list.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === at ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join(''); }
      function pairs(l) { return l.map(function (x) { return [x.id, x.name]; }); }
      $('[data-nksel="layout"]').innerHTML = opts(pairs(LAYOUTS), choice.layout);
      $('[data-nksel="sound"]').innerHTML = opts(pairs(SOUNDS), choice.sound);
      $('[data-nksel="scale"]').innerHTML = '<optgroup label="Follow the song">' + opts(FOLLOW, choice.scale) + '</optgroup>'
        + '<optgroup label="Same seven notes, another home">' + opts(w.modes.map(function (m, i) { return ['mode' + i, m.name]; }), choice.scale) + '</optgroup>'
        + '<optgroup label="Five-note shapes">' + opts(w.shapes.map(function (s, i) { return ['shape' + i, s.name]; }), choice.scale) + '</optgroup>';
    }
    function paintOptions() {
      ['guided', 'target', 'express', 'snap', 'drill'].forEach(function (k) {
        var is = k === 'drill' ? drill : choice[k], b = act(k);
        b.classList.toggle('on', is); b.setAttribute('aria-pressed', String(is));
      });
      act('express').disabled = choice.sound === 'piano';
      if (v) text('[data-nkhint]', v.scale.name + '.' + (v.color != null ? ' The dotted note, ' + v.name(v.color) + ', gives it its sound.' : ''));
      var L = global.Legend && global.Legend.render(['root', 'chord', 'ghost'].concat(choice.target ? 'next' : [])), box = $('[data-nklegend]');
      box.innerHTML = ''; if (L) box.appendChild(L);
      text('[data-nktally]', drill || notes.length ? 'Play the first note of the line under the chord, then the second as the chord changes. Landed ' + landed + ' of ' + tries + '.' : '');
      act('export').hidden = !notes.length;
    }
    root.addEventListener('change', function (e) {
      var k = e.target.getAttribute('data-nksel');
      if (!k) return;
      choice[k] = e.target.value; save(choice); seen = '';
      if (k === 'layout') { first = 0; build(); }
      if (k !== 'scale') { liftAll(); wakeSound(); if (ctx) fetchSound(); }
      look(); paintOptions();
    });
    function toggleOptions(show) {
      var box = $('[data-nkopts]');
      liftAll();
      box.hidden = !show; board.hidden = show; $('[data-nkfrets]').hidden = show;
      act('options').textContent = show ? 'Done' : 'Options'; act('options').classList.toggle('on', show); act('options').setAttribute('aria-expanded', String(show));
      if (show) paintOptions();
    }
    function exportNotes() {
      var link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([JSON.stringify({ schema: 'band-practice/1', landed: landed, tries: tries, notes: notes }, null, 2)], { type: 'application/json' }));
      link.download = 'band-practice.json'; link.click();
      setTimeout(function () { URL.revokeObjectURL(link.href); }, 2000);
    }
    /* Android turns the page sideways only inside full screen. */
    function full() {
      if (document.fullscreenElement) { document.exitFullscreen().catch(function () {}); return; }
      root.requestFullscreen({ navigationUI: 'hide' }).then(function () {
        var so = global.screen && screen.orientation;
        if (so && so.lock) return so.lock('landscape');
      }).catch(function () {});
    }
    act('full').hidden = !document.fullscreenEnabled;
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-nk]'), k = b && b.getAttribute('data-nk');
      if (!k) return;
      if (k === 'back') leave();
      else if (k === 'play') { wakeSound(); song.transport.toggle(); look(); }
      else if (k === 'full') full();
      else if (k === 'up' || k === 'down') { first = Math.max(0, Math.min(LAST, first + (k === 'up' ? 4 : -4))); build(); }
      else if (k === 'options') toggleOptions($('[data-nkopts]').hidden);
      else if (k === 'export') exportNotes();
      else {
        if (k === 'drill') { drill = !drill; goal = null; if (drill) { landed = tries = 0; choice.target = true; } else say(''); }
        else choice[k] = !choice[k];
        save(choice); seen = ''; look(); paintOptions();
      }
    });
    function onHide() { if (document.visibilityState !== 'visible') liftAll(); }
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('blur', liftAll);

    function finish() { // the one way out: Back, the button and the end of the band all get here
      if (closed) return;
      closed = true; shown = null;
      clearInterval(timer); liftAll();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('blur', liftAll);
      if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
      var c = ctx; ctx = null; buffers = {};
      if (c) setTimeout(function () { c.close().catch(function () {}); }, 200);
      root.remove();
      if (from && from.isConnected) from.focus({ preventScroll: true });
      if (o.closed) o.closed();
    }
    function leave() { if (global.NavHistory) global.NavHistory.dismiss(); else finish(); }

    shown = { leave: leave, finish: finish };
    if (global.NavHistory) global.NavHistory.open('band-neck', finish);
    build(); look(); timer = setInterval(look, 50);
    act('back').focus({ preventScroll: true });
    return true;
  }

  var API = {
    LAYOUTS: LAYOUTS, SOUNDS: SOUNDS, KEY: KEY, source: source, keysFor: keysFor, views: views, view: view, judge: judge, player: player, bendCents: bendCents, load: load,
    open: open, isOpen: function () { return !!shown; }, close: function () { if (shown) shown.leave(); }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (typeof window !== 'undefined') window.BandNeck = API;
})(typeof window !== 'undefined' ? window : global);
