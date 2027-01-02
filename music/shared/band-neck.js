/* =====================================================================
 * band-neck.js  -  the band's fretboard, the one you play
 * ---------------------------------------------------------------------
 * One neck, two places: on the band card (mount, called by band-ui.js) and over the
 * whole screen (open). Touch a string and it rings at once, with the band's own
 * recordings. Slide along a string, hold and pull to bend, rock for vibrato, touch
 * twice on one string to hammer on or pull off. A filled fret is a note of the chord
 * sounding now, a quiet one belongs to the scale, an outline is where to land next.
 *
 * It owns no song and no clock. o.now() is the song playing (BandUI.now), asked
 * again on every look, so the full screen neck carries on into the next song by
 * itself and closes when there is no band left to follow.
 *
 *   mount(root, { now, icons, profile, scaleBtn, changed })  ->  { show(on), options(), look(), reload(), dispose() }
 *       scaleBtn opens the options and carries the scale's name
 *   open({ now, icons, profile, closed })   isOpen()   close()
 *   strum(midi notes, part)   every other tap that plays a chord or a note while the band is
 *       on (chord-pack-adapter.js, sound.js), with the recordings of the neck's own sound
 *   whenReady(go, fail)   before a run of strums, so its first notes are not lost
 *   hush(part, true)      stops what strum() left ringing
 *
 * Pure, for the tests and for the DOM half below:
 *   LAYOUTS, SOUNDS, source(note, sound, layout) -> [recording, speed]
 *   keysFor(layout, sound)   every recording that neck can ask for
 *   evened(data, key)        a plucked recording with its ring evened out, for a tap
 *   views(score) -> { modes, shapes }   the seven relative modes, the three pairs
 *   view(p, score, choice)   what the neck shows now: scale, chord, landing, cue
 *   judge(goal, pc, at)      a landing in Practice changes: 'hit', 'miss' or ''
 *   chordLevel(n)            how loud each of n notes struck together is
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
  // First string on top, as in a tab. short: for a narrow screen. down: how far Palm bass drops this neck.
  var LAYOUTS = [
    { id: 'ukulele', name: 'Ukulele, GCEA', strings: [69, 64, 60, 67], down: 24 },
    { id: 'guitar', name: 'Guitar, EADGBE', strings: [64, 59, 55, 50, 45, 40], down: 12 },
    { id: 'bass', name: 'Bass, EADG', strings: [43, 38, 33, 28], down: 0 }
  ];
  // set: which recordings. ring: seconds a note may sound. gain: how loud.
  var SOUNDS = [
    { id: 'nylon', name: 'Nylon', set: 10, low: 44, high: 88, ring: 3.6, gain: 0.37 },
    { id: 'steel', name: 'Steel', set: 8, low: 44, high: 88, ring: 3.6, gain: 0.32 },
    { id: 'electric', name: 'Electric', set: 3, low: 52, high: 84, ring: 3.6, gain: 0.31 },
    { id: 'banjo', name: 'Banjo', set: 9, low: 44, high: 88, ring: 1.1, gain: 0.28 },
    { id: 'piano', name: 'Piano', ring: 3.6, gain: 0.44 },
    { id: 'palm', name: 'Palm bass', ring: 0.8, gain: 0.32 }
  ];
  // How each plucked recording should die away: dB to add at these seconds, one row every four notes up
  // from `first`. The free recordings fade sooner than the instrument this neck was voiced with. Taps
  // only: the band plays them as they are. test/band-neck.test.js
  var RING = {
    10: { first: 44, at: [0, 0.08, 0.2, 0.4, 0.7, 1.1], db: [[-3, -4, -1, 2, 5, 6], [-4, -4, -1, 3, 6, 7], [0, 2, 2, 0, -1, -2], [0, 0, -1, -1, 0, 3], [-2, -2, 0, 0, 3, 11], [-6, -4, 0, 3, 12, 12], [-2, -3, -1, 3, 6, 10], [-6, -2, 0, 6, 8, 4], [-2, -2, 1, 3, 10, 9], [-4, -2, 1, 6, 10, 7], [-5, -2, 1, 11, 12, 12], [-4, 0, 3, 11, 10, 10]] },
    8: { first: 44, at: [0, 0.08, 0.2, 0.4, 0.8, 1.27], db: [[2, 0, -2, -1, 2, 6], [0, -2, -1, 0, 5, 5], [4, 2, 2, 0, -3, -3], [-1, -2, 2, 1, 1, -1], [0, -2, -1, 2, 5, -2], [2, 0, 0, 0, -1, -1], [-3, -2, 0, 2, 5, 10], [-4, -2, -2, 8, 6, 12], [-5, -2, 0, 5, 12, 12], [-4, -2, 1, 6, 12, 12], [-6, -1, 1, 11, 12, 12], [-6, -1, 3, 11, 11, 12]] },
    3: { first: 52, at: [0, 0.05, 0.12, 0.3, 0.66], db: [[5, 3, 0, -2, -3], [4, 3, 0, -1, -3], [4, 3, -1, -3, -2], [1, 4, -1, -4, -1], [1, 4, -1, -3, -4], [6, 2, 0, -4, -4], [6, 2, 0, -4, -2], [2, 0, 0, -3, 1], [3, 1, 0, -4, -2]] },
    9: { first: 44, at: [0, 0.05, 0.12, 0.3, 0.58], db: [[-4, -2, 0, 2, 6], [-3, -2, 0, 2, 9], [-3, -2, 0, 4, 10], [-2, 0, -1, 1, 6], [-4, 0, -1, 2, 4], [2, -2, -2, 5, 10], [1, -4, 0, 7, 12], [-2, -2, 0, 10, 12], [-2, -3, 2, 12, 12], [-2, -4, 5, 12, 12], [-2, -4, 8, 12, 12], [-4, -2, 10, 12, 12]] }
  };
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
  // The same recording with its ring evened out. Others come back as they are.
  function evened(data, key) {
    var m = /^(\d+)_(\d+)$/.exec(key), r = m && RING[m[1]], db = r && r.db[(m[2] - r.first) / 4];
    if (!db) return data;
    var out = new Float32Array(data), rate = global.BandPlayers.RATE, i;
    db.forEach(function (from, k) {
      var start = Math.round(r.at[k] * rate), last = k === db.length - 1, end = last ? out.length : Math.round(r.at[k + 1] * rate);
      var g = Math.pow(10, from / 20), step = last ? 1 : Math.pow(10, (db[k + 1] - from) / 20 / (end - start));
      for (i = start; i < end && i < out.length; i++) { out[i] *= g; g *= step; }
    });
    return out;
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
    // o: { note, sound, layout, string, pressure, art: '' | 'hammer' | 'pull', delay, level (1) }
    function pluck(o) {
      var s = pick(SOUNDS, o.sound), got = source(o.note, o.sound, o.layout), buffer = sampleOf(got[0]);
      if (!buffer) return null;
      var src = ctx.createBufferSource(), gain = ctx.createGain(), at = ctx.currentTime + (o.delay || 0);
      var level = s.gain * (o.level || 1) * (o.pressure > 0 && o.pressure !== 0.5 ? 0.72 + Math.min(o.pressure, 1) * 0.52 : 1);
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
  // Together they peak about as loud as one string does alone.
  function chordLevel(n) { return 1 / Math.sqrt(Math.max(1, n)); }
  // A held string pulled up or down the screen: up to two frets' worth, still at rest.
  function bendCents(dy, height) {
    var c = Math.max(-200, Math.min(200, -dy * 240 / Math.max(22, height)));
    return Math.abs(c) < 7 ? 0 : c;
  }

  /* ---- what the person chose ---- */
  var KEY = 'music.neck.v1';
  var FRESH = { layout: '', sound: 'nylon', scale: 'auto', guided: true, target: true, express: true, snap: false, nutLeft: false };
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
  var shown = null, inline = null; // the full screen neck, and the one on the card
  function esc(s) { return dep('Esc', './esc.js').esc(s); }
  function chip(what, label) { return '<button class="chip" type="button" data-nk="' + what + '" aria-pressed="false">' + label + '</button>'; }
  function field(what, label) { return '<label class="filterField"><span class="filterFieldLbl">' + label + '</span><select class="filterSel" data-nksel="' + what + '"></select></label>'; }
  function key(cls, label) { return '<span class="nk-key"><i class="nk-pad ' + cls + '"></i>' + label + '</span>'; }
  function neckHtml() {
    return '<div class="nk-frets" data-nkfrets aria-hidden="true"></div>'
      + '<div class="nk-board" data-nkboard role="group"></div>'
      + '<div class="nk-bar" data-nkbar><select class="filterSel" data-nksel="sound" aria-label="Sound"></select>'
      + '<button class="chip" type="button" data-nk="range"></button>' + chip('guided', '') + chip('snap', '') + '</div>'
      + '<p class="bd-say" role="status" data-nksay></p>'
      + '<div class="nk-opts" data-nkopts hidden><div class="bd-picks">' + field('layout', 'Strings') + field('scale', 'Scale') + '</div>'
      + '<p class="bd-hint" data-nkhint></p>'
      + '<div class="nk-chips">' + chip('hear', 'Hear the scale') + chip('target', 'Show the next note') + chip('express', 'Slides and bends') + chip('drill', 'Practice changes') + chip('nutLeft', 'Nut on the left') + '</div>'
      + '<div class="bd-row"><p class="bd-hint" data-nktally></p><button class="chip" type="button" data-nk="export" hidden>Save practice notes</button></div>'
      + '<div class="nk-chips">' + key('nk-tone', 'In the chord') + key('nk-scale', 'In the scale') + key('nk-home nk-scale', 'Home note') + key('nk-tone nk-next', 'Land here next') + key('nk-scale nk-color', 'Colors the scale') + key('nk-ghost', 'In the chord, not the scale') + '</div>'
      + '<p class="bd-hint">Slide along a string. Hold, then pull up or down to bend, or rock for vibrato. Touch a second fret on the same string to hammer on. Lift it to pull off.</p></div>';
  }
  function fullHtml(icons) {
    return '<div class="nk-top">'
      + '<button class="iconBtn backArrowBtn" type="button" data-nk="back" aria-label="Back to the song"><span aria-hidden="true">\u2190</span></button>'
      + '<div class="nk-now"><p class="nk-chords"><b class="bd-rn" data-nkrn></b> <span class="bd-chord" data-nkchord></span>'
      + '<span class="nk-then"><span class="bd-lbl" data-nkin></span> <b class="bd-rn" data-nknextrn></b> <span class="bd-chord" data-nknext></span></span></p>'
      + '<p class="bd-cue" data-nkcue></p></div>'
      + '<div class="nk-tools"><button class="chip bd-scale" type="button" data-nk="options" aria-expanded="false"></button>'
      + '<button class="iconBtn" type="button" data-nk="play" aria-label="Play">' + icons.play + '</button>'
      + '<button class="iconBtn" type="button" data-nk="full" aria-label="Full screen, sideways" title="Full screen, sideways"><span aria-hidden="true">\u26F6</span></button></div>'
      + '</div>' + neckHtml();
  }

  /* One touch sound for the page, tuned for speed. The band's is tuned for not dropping out. */
  var touch = { ctx: null, strings: null, buffers: {}, turn: 0, failed: false, users: 0 };
  var chord = { buffers: {}, sound: '', parts: {} }; // the recordings a tapped chord uses
  function wakeSound() { var c = touch.ctx; if (c && !document.hidden && c.state !== 'running' && c.state !== 'closed') c.resume().catch(function () {}); }
  function useSound(on) {
    if (on && !touch.ctx) {
      touch.ctx = new (global.AudioContext || global.webkitAudioContext)({ latencyHint: 'interactive' });
      touch.strings = player(touch.ctx, function (k) { return touch.buffers[k]; });
      chord.strings = player(touch.ctx, function (k) { return chord.buffers[k]; }); // its own voices: a tapped chord never cuts a held fret
    }
    touch.users += on ? 1 : -1;
    clearTimeout(touch.rest);
    if (on) wakeSound();
    else if (!touch.users) touch.rest = setTimeout(function () { touch.ctx.suspend().catch(function () {}); }, 800); // after the last note
  }
  function toBuffer(raw, key) {
    var data = evened(raw, key);
    var b = touch.ctx.createBuffer(1, data.length, global.BandPlayers.RATE);
    if (b.copyToChannel) b.copyToChannel(data, 0); else b.getChannelData(0).set(data);
    return b;
  }
  /* Notes struck together, low string first as a pick meets them. With no recordings
     nothing sounds: the page is told why instead. */
  var STAGGER = 0.016;
  function tell(text, failed) { try { document.dispatchEvent(new CustomEvent('band:trouble', { detail: { text: text, failed: !!failed } })); } catch (e) {} }
  // go() once every recording a tapped chord can need is here: at once when it is. fail() when it will not come.
  function whenReady(go, fail) {
    var sound = load().sound, all = {};
    if (sound === 'palm') sound = 'nylon'; // a palm-muted bass has no chords
    if (chord.sound !== sound) { chord.sound = sound; chord.buffers = {}; }
    LAYOUTS.forEach(function (l) { keysFor(l.id, sound).forEach(function (k) { all[k] = true; }); });
    var need = Object.keys(all).filter(function (k) { return !chord.buffers[k]; });
    if (!need.length) { go(); return; }
    useSound(true); // inside the tap, where a browser lets sound start
    var slow = setTimeout(function () { tell('Getting the recordings ready.'); }, 600);
    global.BandRecorder.samples(need).then(function (got) {
      if (need.some(function (k) { return !got[k]; })) throw new Error('a recording is missing'); // half a chord is a wrong chord
      if (chord.sound === sound) Object.keys(got).forEach(function (k) { chord.buffers[k] = toBuffer(got[k], k); });
      return true;
    }).catch(function () {
      tell('The recordings did not load. Check your connection, then tap again.', true);
      return false;
    }).then(function (ok) { clearTimeout(slow); try { if (ok) go(); else if (fail) fail(); } finally { useSound(false); } });
  }
  // part: 'tap', or 'line' for a scale or a phrase. Each ends only its own notes, so a chord can ring over a scale.
  function partOf(name) { name = name || 'tap'; return chord.parts[name] = chord.parts[name] || { name: name, turn: 0, voices: [] }; }
  function strum(midis, name) {
    var part = partOf(name), turn = ++part.turn;
    whenReady(function () {
      if (turn !== part.turn) return; // a newer tap took over while this one waited
      useSound(true); hush(name);
      part.voices = midis.map(function (n, i) {
        return chord.strings.pluck({ note: n, sound: chord.sound, string: part.name + i, pressure: 0.5, delay: i * STAGGER, level: chordLevel(midis.length) });
      }).filter(Boolean);
      setTimeout(function () { useSound(false); }, 4000);
    });
  }
  // Ends what strum() left ringing, and forgets a strum still waiting for its recordings.
  function hush(name, release) { var part = partOf(name); if (release) part.turn++; part.voices.forEach(function (v) { v.damp(release); }); part.voices = []; }
  // A press may come before the browser counts it as a tap (iOS): the lift always does.
  if (global.document && global.addEventListener) ['pointerup', 'touchend'].forEach(function (t) { global.addEventListener(t, function () { if (touch.users > 0) wakeSound(); }, true); });
  // Out of sight, the phone's sound goes back to whoever wants it.
  if (global.document && global.document.addEventListener) document.addEventListener('visibilitychange', function () {
    if (!touch.ctx || !touch.users) return;
    if (document.hidden) touch.ctx.suspend().catch(function () {}); else wakeSound();
  });
  function fetchSound(choice, say) {
    var all = keysFor(choice.layout, choice.sound), need = all.filter(function (k) { return !touch.buffers[k]; }), turn = ++touch.turn;
    touch.failed = false;
    if (!need.length) { say(''); return; }
    var slow = setTimeout(function () { if (turn === touch.turn) say('Getting this instrument ready.'); }, 400);
    global.BandRecorder.samples(need).then(function (got) {
      clearTimeout(slow);
      if (turn !== touch.turn) return;
      var kept = {};
      all.forEach(function (k) { if (touch.buffers[k]) kept[k] = touch.buffers[k]; });
      Object.keys(got).forEach(function (k) {
        kept[k] = toBuffer(got[k], k);
      });
      touch.buffers = kept; say(''); // only the instrument in hand
    }, function () { clearTimeout(slow); if (turn === touch.turn) { touch.failed = true; say('The instrument did not load. Check your connection, then touch a fret to try again.'); } });
  }

  /* o.leave is set on the full screen neck only. */
  function mount(root, o) {
    var choice = load(o.profile), first = 0, song = null, v = null, seen = '', drawn = '', timer = null, on = false, usable = true;
    if (!o.leave) root.innerHTML = neckHtml();
    var $ = function (s) { return root.querySelector(s); }, board = $('[data-nkboard]'), act = function (n) { return $('[data-nk="' + n + '"]'); };
    var scaleBtn = o.scaleBtn || act('options');
    var drill = false, goal = null, landed = 0, tries = 0, open = false;
    function say(t) { var el = $('[data-nksay]'); if (el.textContent !== t) el.textContent = t; }

    /* The neck. On a phone held sideways, and full screen sideways anywhere, it lies as the instrument
       does when it is held: the string nearest the ceiling on top (G, C, E, A), the nut on the right,
       so higher frets run left. */
    var turned = global.matchMedia ? global.matchMedia('(orientation: landscape)' + (o.leave ? '' : ' and (max-height: 600px) and (pointer: coarse)')) : null;
    function inHand() { return !!(turned && turned.matches); }
    function build() {
      var l = pick(LAYOUTS, choice.layout), out = '', nums = '';
      liftAll();
      board.classList.toggle('many', l.strings.length > 4);
      var flat = inHand(), frets = [], rows = l.strings.map(function (open, row) { return row; });
      for (var i = first; i < first + SPAN; i++) frets.push(i);
      if (flat) { rows.reverse(); if (!choice.nutLeft) frets.reverse(); }
      board.classList.toggle('nutRight', flat && !choice.nutLeft);
      act('nutLeft').hidden = !flat;
      frets.forEach(function (f) { nums += '<span' + ([3, 5, 7, 9, 12, 15, 17, 19].indexOf(f) >= 0 ? ' class="on"' : '') + '>' + f + '</span>'; });
      rows.forEach(function (row) {
        frets.forEach(function (f) { out += '<button class="nk-pad" type="button" tabindex="-1" data-note="' + (l.strings[row] + f) + '" data-row="' + row + '" data-fret="' + f + '"></button>'; });
      });
      $('[data-nkfrets]').innerHTML = nums;
      board.innerHTML = out;
      board.setAttribute('aria-label', l.name + ', frets ' + first + ' to ' + (first + SPAN - 1));
      board.firstChild.tabIndex = 0;
      act('range').textContent = first + '-' + (first + SPAN - 1);
      act('range').setAttribute('aria-label', 'Frets ' + first + ' to ' + (first + SPAN - 1) + (first === LAST ? ', back to the nut' : ', move up'));
      drawn = ''; if (v) paintPads();
    }
    // The phone turned: the same neck, lying the other way, with the keyboard still on its note.
    function turn() {
      var at = document.activeElement, was = board.contains(at) ? '[data-row="' + at.getAttribute('data-row') + '"][data-fret="' + at.getAttribute('data-fret') + '"]' : '';
      var chip = at === act('nutLeft');
      build();
      if (chip && at.hidden && scaleBtn) scaleBtn.focus({ preventScroll: true }); // upright has no nut to place
      if (was) { at = board.querySelector(was); board.querySelector('[tabindex="0"]').tabIndex = -1; at.tabIndex = 0; at.focus({ preventScroll: true }); }
    }
    if (turned && turned.addEventListener) turned.addEventListener('change', turn);
    function paintPads() {
      var key = [v.scale.name, v.tones, v.next, choice.guided, choice.target].join();
      if (key === drawn) return;
      drawn = key;
      var at = document.activeElement, here = board.contains(at);
      Array.prototype.forEach.call(board.children, function (b) {
        var pc = +b.getAttribute('data-note') % 12, kind = v.kind(pc), name = v.name(pc);
        var next = choice.target && pc === v.next, was = b.classList.contains('ringing');
        // Filled: in the chord. The ring is the scale's own home note.
        b.className = 'nk-pad nk-' + (kind === 'root' || kind === 'chord' ? (v.tones.indexOf(pc) >= 0 ? 'tone' : 'scale') : kind) + (pc === v.scale.pc ? ' nk-home' : '') + (next ? ' nk-next' : '') + (choice.target && pc === v.color ? ' nk-color' : '') + (was ? ' ringing' : '');
        b.disabled = choice.guided && kind === 'off' && !next;
        b.textContent = name;
        b.setAttribute('aria-label', name + ', string ' + (+b.getAttribute('data-row') + 1) + ', fret ' + b.getAttribute('data-fret')
          + (kind === 'off' ? '' : ', ' + { root: 'root', chord: 'chord note', scale: 'scale note', ghost: 'chord note outside the scale' }[kind]) + (next ? ', next' : ''));
      });
      var stop = board.querySelector('[tabindex="0"]');
      if (!stop || stop.disabled) { if (stop) stop.tabIndex = -1; stop = board.querySelector('.nk-pad:not(:disabled)'); if (stop) stop.tabIndex = 0; }
      if (here && at.disabled && stop) stop.focus({ preventScroll: true }); // the note it was on left the scale
    }
    function text(sel, t) { var el = $(sel); if (el && el.textContent !== t) el.textContent = t; }
    function look() {
      var s = o.now();
      if (!s) { if (o.leave) { clearInterval(timer); o.leave(); } return; }
      if (!song || s.transport !== song.transport) { song = s; seen = ''; goal = null; fillOptions(); }
      var p = song.transport.position(), going = /^(playing|preparing)$/.test(song.transport.status());
      if (!p) return;
      if (!going) goal = null; // stopped: the change it was waiting for has moved
      var key = [p.inst.index, p.inst.chart, p.inst.role, p.chordIndex, p.next && p.next.chord, going].join();
      if (key !== seen) {
        seen = key;
        v = view(p, song.score, choice);
        text('[data-nkchord]', p.chord.name); text('[data-nkrn]', UI().roman(p.chord, song.score));
        text('[data-nknext]', p.next ? p.next.name : 'End'); text('[data-nknextrn]', UI().roman(p.next, song.score));
        if (!open) scaleBtn.textContent = v.scale.name;
        text('[data-nkcue]', v.cue);
        var b = act('play'); if (b) { b.innerHTML = going ? o.icons.pause : o.icons.play; b.setAttribute('aria-label', going ? 'Pause' : 'Play'); }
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
      return Math.max(0, (to - p.tick) * spt - (touch.ctx.outputLatency || touch.ctx.baseLatency || 0));
    }
    function strike(b, pressure, art) {
      var note = +b.getAttribute('data-note');
      var voice = touch.strings && touch.strings.pluck({ note: note, sound: choice.sound, layout: choice.layout, string: b.getAttribute('data-row'), pressure: pressure, art: art, delay: wait() });
      if (voice) { b.classList.add('ringing'); spring(b); touched(note); } // no recording yet: nothing was played
      else if (touch.failed) fetchSound(choice, say);
      return voice;
    }
    // The pad gives under the finger and springs back.
    function spring(b) {
      if (!b.animate || (global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
      b.animate([{ transform: 'scale(.86)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 260 });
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
    function liftAll() { Object.keys(held).forEach(function (id) { lift({ pointerId: id, type: 'cancel' }); }); if (touch.strings) touch.strings.hush(); }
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
    root.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    // A keyboard or a screen reader: a click with no pointer behind it.
    board.addEventListener('click', function (e) {
      var b = e.target.closest('.nk-pad');
      if (e.detail || !b) return;
      wakeSound();
      var voice = strike(b, 0.5, '');
      setTimeout(function () { b.classList.remove('ringing'); if (voice) voice.damp(true); }, 350);
    });
    root.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && (open || o.leave)) { // Options first, then the neck
        e.preventDefault(); e.stopPropagation();
        if (open) { toggleOptions(false); scaleBtn.focus(); } else o.leave();
        return;
      }
      if (e.key === 'Tab' && o.leave) { // the song behind is covered: stay in here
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
      ['guided', 'target', 'express', 'snap', 'drill', 'nutLeft'].forEach(function (k) {
        var is = k === 'drill' ? drill : choice[k], b = act(k);
        b.classList.toggle('on', is); b.setAttribute('aria-pressed', String(is));
      });
      act('guided').textContent = choice.guided ? 'Guided' : 'All notes';
      act('snap').textContent = choice.snap ? 'On the beat' : 'Free time';
      act('express').disabled = choice.sound === 'piano';
      if (v) text('[data-nkhint]', v.scale.name + '.' + (v.color != null ? ' The dotted note, ' + v.name(v.color) + ', gives it its sound.' : ''));
      text('[data-nktally]', drill || notes.length ? 'Play the first note of the line under the chord, then the second as the chord changes. Landed ' + landed + ' of ' + tries + '.' : '');
      act('export').hidden = !notes.length;
    }
    root.addEventListener('change', function (e) {
      var k = e.target.getAttribute('data-nksel');
      if (!k) return;
      choice[k] = e.target.value; save(choice); seen = '';
      if (k === 'layout') { first = 0; build(); }
      if (k !== 'scale') { liftAll(); wakeSound(); fetchSound(choice, say); }
      look(); paintOptions(); if (o.changed) o.changed();
    });
    function toggleOptions(show) {
      liftAll();
      open = show;
      $('[data-nkopts]').hidden = !show; board.hidden = $('[data-nkfrets]').hidden = $('[data-nkbar]').hidden = show;
      scaleBtn.textContent = show ? 'Done' : v ? v.scale.name : ''; scaleBtn.classList.toggle('on', show); scaleBtn.setAttribute('aria-expanded', String(show));
      paintOptions();
    }
    // Up one octave from the scale's home note, on the sound in hand.
    function hearScale() {
      var low = Math.min.apply(null, pick(LAYOUTS, choice.layout).strings), at = low + mod12(v.scale.pc - low), steps = v.scale.pcs.map(function (pc) { return mod12(pc - v.scale.pc); }).sort(function (a, b) { return a - b; }).concat(12);
      wakeSound(); touch.strings.hush();
      steps.forEach(function (s, i) { touch.strings.pluck({ note: at + s, sound: choice.sound, layout: choice.layout, string: 'hear', pressure: 0.5, art: '', delay: 0.03 + i * 0.3 }); });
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
    if (act('full')) act('full').hidden = !document.fullscreenEnabled;
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-nk]'), k = b && b.getAttribute('data-nk');
      if (!k) return;
      if (k === 'back') o.leave();
      else if (k === 'play') { wakeSound(); song.transport.toggle(); look(); }
      else if (k === 'full') full();
      else if (k === 'range') { first = first >= LAST ? 0 : first + 4; build(); }
      else if (k === 'options') toggleOptions(!open);
      else if (k === 'hear') hearScale();
      else if (k === 'export') exportNotes();
      else {
        if (k === 'drill') { drill = !drill; goal = null; if (drill) { landed = tries = 0; choice.target = true; } else say(''); }
        else choice[k] = !choice[k];
        save(choice); seen = ''; if (k === 'nutLeft') build(); look(); paintOptions(); if (o.changed) o.changed();
      }
    });
    function onHide() { if (document.visibilityState !== 'visible') liftAll(); }
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('blur', liftAll);

    function show(yes) { // only the neck on screen looks, listens and holds sound
      if (yes === on) return;
      on = yes;
      clearInterval(timer); timer = null;
      if (!yes) { liftAll(); if (open) toggleOptions(false); if (usable) useSound(false); return; }
      try { useSound(true); fetchSound(choice, say); } catch (e) { usable = false; say('This browser cannot play the fretboard.'); }
      act('hear').hidden = !usable;
      seen = ''; look(); timer = setInterval(look, 50);
    }
    build(); paintOptions();
    var me = {
      show: show, look: look, options: function () { toggleOptions(!open); }, full: full, focus: function () { act('back').focus({ preventScroll: true }); },
      // The other neck changed a choice: both are the same fretboard.
      reload: function () { choice = load(o.profile); song = null; build(); look(); paintOptions(); if (o.changed) o.changed(); },
      dispose: function () {
        show(false);
        document.removeEventListener('visibilitychange', onHide);
        window.removeEventListener('blur', liftAll);
        if (turned && turned.removeEventListener) turned.removeEventListener('change', turn);
        if (inline === me) inline = null;
      }
    };
    if (!o.leave) inline = me;
    return me;
  }

  function open(o) {
    if (shown || !o.now()) return false;
    var root = document.createElement('div'), from = document.activeElement, closed = false;
    root.className = 'nk'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Fretboard');
    root.innerHTML = fullHtml(o.icons);
    document.body.appendChild(root);
    function finish() { // the one way out: Back, the button and the end of the band all get here
      if (closed) return;
      closed = true; shown = null;
      neck.dispose();
      if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
      root.remove();
      if (inline) inline.reload();
      if (from && from.isConnected) from.focus({ preventScroll: true });
      if (o.closed) o.closed();
    }
    function leave() { if (global.NavHistory) global.NavHistory.dismiss(); else finish(); }
    var neck = mount(root, { now: o.now, icons: o.icons, profile: o.profile, leave: leave });
    shown = { leave: leave };
    if (global.NavHistory) global.NavHistory.open('band-neck', finish);
    neck.show(true); neck.focus();
    // A phone goes sideways at once, while the tap still counts as one.
    if (document.fullscreenEnabled && global.matchMedia && matchMedia('(pointer:coarse)').matches) neck.full();
    return true;
  }

  var API = {
    LAYOUTS: LAYOUTS, SOUNDS: SOUNDS, KEY: KEY, source: source, evened: evened, keysFor: keysFor, views: views, view: view, judge: judge, player: player, chordLevel: chordLevel, strum: strum, whenReady: whenReady, hush: hush, bendCents: bendCents, load: load,
    mount: mount, open: open, isOpen: function () { return !!shown; }, close: function () { if (shown) shown.leave(); }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (typeof window !== 'undefined') window.BandNeck = API;
})(typeof window !== 'undefined' ? window : global);
