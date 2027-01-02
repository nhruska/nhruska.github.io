/* =====================================================================
 * band-score.js  -  the built-in band's arranger
 * ---------------------------------------------------------------------
 * Pure: no DOM, no audio, no clock.
 *   resolve(recipe, overrides) -> a frozen score: timed chord charts (A, B, C),
 *     the chords of the intro, break and ending, and the playing order. A preset's
 *     chords come from band-players.js.
 *   blocks(score, instance, nextChord, sound, bpm) -> what the recorded players
 *     need for one played section, in stretches of 12 bars at most.
 *   compile(score, instance, nextChord) -> the same section as single notes for
 *     the simple sound.
 *
 * Time is integer ticks: 480 a quarter note, 1,920 a 4/4 bar. Chords carry
 * startTick + durationTicks, so two identical bars in a row stay two bars.
 * NEVER derive rhythm from a song's deduplicated `seq`.
 *
 * Randomness is seeded by recipe + chart + occurrence + lane + role, so the same
 * recipe always plays the same notes, and muting a lane (a gain in
 * band-engine.js, unknown here) cannot change what the others play.
 * `nextChord` only decides pitches, never draws a random number: recompiling
 * a section for a changed cue keeps every note except the walk-up.
 *
 * Chord tokens are canonical-sharp ('A#m9') like the rest of the app; `name`
 * is the spelling for the key ('Bbm9'); `shape` is the plain 7th chord the
 * instrument packs can draw ('A#m7').
 *
 * Exposes window.BandScore and is require()-able in Node. Loads after
 * circle.js + band-players.js. music/sw.js CORE must precache this file.
 * ===================================================================== */
(function (global) {
  'use strict';
  var SCHEMA = 'band-score/1', ENGINE = 'band-1', PROFILE = 1;
  var PPQ = 480, BEATS = 4, BAR = PPQ * BEATS, STEP = PPQ / 4;
  var LANES = ['drums', 'bass', 'keys', 'guitar'];
  var MODES = ['groove', 'song', 'jam'];
  var MAX_SECTIONS = 48, MAX_SECTION_BARS = 64;
  var ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

  function circle() {
    if (global.Circle) return global.Circle;
    if (typeof module !== 'undefined' && module.exports) { try { return require('./circle.js'); } catch (e) {} }
    return null;
  }
  function players() {
    if (global.BandPlayers) return global.BandPlayers;
    return typeof module !== 'undefined' && module.exports ? require('./band-players.js') : null;
  }

  /* ---- chords ---- */
  // tones: what the chord is, as semitones over the root. comp: the rootless set
  // a keyboard or guitar plays over the bass. shape: the suffix the packs draw.
  var QUALITY = {
    '':     { tones: [0, 4, 7], comp: [0, 4, 7], shape: '' },
    'm':    { tones: [0, 3, 7], comp: [0, 3, 7], shape: 'm' },
    '7':    { tones: [0, 4, 7, 10], comp: [4, 7, 10], shape: '7' },
    'm7':   { tones: [0, 3, 7, 10], comp: [3, 7, 10, 12], shape: 'm7' },
    'maj7': { tones: [0, 4, 7, 11], comp: [4, 7, 11], shape: 'maj7' },
    '9':    { tones: [0, 4, 7, 10, 14], comp: [4, 7, 10, 14], shape: '7' },
    'm9':   { tones: [0, 3, 7, 10, 14], comp: [3, 7, 10, 14], shape: 'm7' },
    'maj9': { tones: [0, 4, 7, 11, 14], comp: [4, 7, 11, 14], shape: 'maj7' },
    '13':   { tones: [0, 4, 7, 10, 14, 21], comp: [4, 10, 14, 21], shape: '7' },
    // Chords a player can bring that no preset uses. A sus chord's 4th or 2nd sits
    // where the third would.
    'dim':  { tones: [0, 3, 6], comp: [0, 3, 6], shape: 'dim' },
    'dim7': { tones: [0, 3, 6, 9], comp: [3, 6, 9], shape: 'dim7' },
    'm7b5': { tones: [0, 3, 6, 10], comp: [3, 6, 10], shape: 'm7b5' },
    'aug':  { tones: [0, 4, 8], comp: [0, 4, 8], shape: 'aug' },
    'sus2': { tones: [0, 2, 7], comp: [0, 2, 7], shape: 'sus2' },
    'sus4': { tones: [0, 5, 7], comp: [0, 5, 7], shape: 'sus4' },
    '6':    { tones: [0, 4, 7, 9], comp: [4, 7, 9], shape: '6' },
    'm6':   { tones: [0, 3, 7, 9], comp: [3, 7, 9], shape: 'm6' },
    'add9': { tones: [0, 4, 7, 14], comp: [4, 7, 14], shape: 'add9' }
  };
  function mod12(n) { return ((n % 12) + 12) % 12; }
  function notePc(name) {
    var m = /^([A-Ga-g])([#b]?)$/.exec(String(name == null ? '' : name).trim());
    return m ? mod12(PC[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0)) : -1;
  }
  // -> { token, root, pc, suffix, tones (pcs), third, seventh, fifth, shape } | null
  function parseChord(token) {
    var m = /^([A-G][#b]?)(.*)$/.exec(String(token == null ? '' : token).trim());
    if (!m || !Object.prototype.hasOwnProperty.call(QUALITY, m[2])) return null;
    var pc = notePc(m[1]), q = QUALITY[m[2]];
    return {
      token: ROOTS[pc] + m[2], root: ROOTS[pc], pc: pc, suffix: m[2], quality: q,
      pcs: q.tones.map(function (t) { return mod12(pc + t); }),
      third: mod12(pc + q.tones[1]), fifth: mod12(pc + q.tones[2]),
      seventh: q.tones.length > 3 ? mod12(pc + q.tones[3]) : null,
      shape: ROOTS[pc] + q.shape
    };
  }

  /* ---- the presets' harmony: the scale each progression sits in ---- */
  var HOME_MODE = {
    'Dorian vamp': 'dorian', 'Minor pocket': 'aeolian', 'Major turnaround': 'ionian',
    'Three chords': 'ionian', 'One chord': 'dorian', '12-bar blues': 'mixolydian'
  };
  var SHAPE_ORDER = { AABA: ['A', 'A', 'B', 'A'], ABAB: ['A', 'B', 'A', 'B'], ABAC: ['A', 'B', 'A', 'C'], AABB: ['A', 'A', 'B', 'B'], Blues: ['A', 'A', 'B'] };

  function freeze(o) {
    Object.keys(o).forEach(function (k) { if (o[k] && typeof o[k] === 'object' && !Object.isFrozen(o[k])) freeze(o[k]); });
    return Object.freeze(o);
  }
  function spell(token, tonic, mode) {
    var C = circle(), m = /^([A-G]#?)(.*)$/.exec(token);
    return (C && C.noteInKey && m) ? C.noteInKey(tonic, mode, m[1]) + m[2] : token;
  }
  // feel: which of the groove's parts (A, B, C) this chart plays; its own id if absent.
  function makeChart(id, name, events, tonic, mode, feel) {
    var at = 0;
    var chords = events.map(function (e) {
      var p = parseChord(e.chord);
      var ticks = Math.round(e.ticks);
      if (!p) throw new Error('band-score: unknown chord ' + e.chord);
      if (!(ticks > 0)) throw new Error('band-score: a chord needs a positive length');
      var ev = { chord: p.token, name: spell(p.token, tonic, mode), shape: p.shape, startTick: at, durationTicks: ticks };
      at += ticks;
      return ev;
    });
    if (!at || at % BAR) throw new Error('band-score: section ' + id + ' does not fill whole bars');
    if (at / BAR > MAX_SECTION_BARS) throw new Error('band-score: section ' + id + ' is too long');
    return { id: id, name: name, feel: feel || id, bars: at / BAR, ticks: at, chords: chords };
  }
  function clampBpm(bpm) { var n = Math.round(Number(bpm)); return isFinite(n) && n > 0 ? Math.max(40, Math.min(220, n)) : 100; }
  function assemble(base, charts, order) {
    var byId = {};
    charts.forEach(function (c) { byId[c.id] = c; });
    return freeze({
      schema: SCHEMA, engine: ENGINE, profile: PROFILE, ppq: PPQ, meter: [BEATS, 4],
      id: base.id, title: base.title, genre: base.genre, take: base.take, seed: base.seed >>> 0,
      tonic: base.tonic, tonicName: base.tonicName, mode: base.mode, bpm: base.bpm, written: !!base.written,
      charts: byId, chartIds: charts.map(function (c) { return c.id; }), order: order, edges: base.edges || null
    });
  }
  function resolve(recipe, overrides) {
    var o = overrides || {}, mode = recipe && HOME_MODE[recipe.progression], order = recipe && SHAPE_ORDER[recipe.shape];
    if (!mode || !order || !GENRES[recipe.genre]) throw new Error('band-score: unknown recipe');
    var pc = notePc(o.tonic || recipe.tonic);
    if (pc < 0) throw new Error('band-score: unknown tonic');
    var tonic = ROOTS[pc], C = circle(), blues = recipe.shape === 'Blues';
    var used = ['A', 'B', 'C'].filter(function (l) { return order.indexOf(l) >= 0; });
    // One chord a bar; a chord that stays is one longer event.
    function chart(id, name, label) {
      var events = [];
      players().phrase(recipe.genre, recipe.progression, label).forEach(function (c) {
        var token = ROOTS[mod12(pc + c[0])] + c[1], prev = events[events.length - 1];
        if (prev && prev.chord === token) prev.ticks += BAR; else events.push({ chord: token, ticks: BAR });
      });
      return makeChart(id, name, events, tonic, mode);
    }
    return assemble({
      id: recipe.id, title: recipe.title, genre: recipe.genre, take: recipe.take,
      seed: o.seed != null ? o.seed : recipe.seed, tonic: tonic,
      tonicName: C && C.preferredTonicName ? C.preferredTonicName(tonic, mode) : tonic,
      mode: mode, bpm: clampBpm(o.bpm != null ? o.bpm : recipe.bpm),
      edges: { intro: chart('intro', 'Intro', 'In'), 'break': chart('break', 'Break', 'Drop'), ending: chart('ending', 'Ending', 'End') }
    }, used.map(function (l, i) { return chart(l, blues ? 'Chorus ' + (i + 1) : l, l); }), order.slice());
  }
  // A score from explicit timed sections: [{ id, name, chords: [{ chord, beats }] }].
  // The seam for a song that is not a preset; the same rules apply.
  // meta.written: the order is the whole arrangement, so the ending is one bar of home.
  function fromSections(meta, sections, order) {
    if (!Array.isArray(sections) || !sections.length || sections.length > MAX_SECTIONS) throw new Error('band-score: needs 1 to ' + MAX_SECTIONS + ' sections');
    var pc = notePc(meta.tonic), tonic = ROOTS[pc], C = circle();
    if (pc < 0) throw new Error('band-score: unknown tonic');
    var mode = meta.mode || 'ionian';
    var charts = sections.map(function (s) {
      return makeChart(String(s.id), String(s.name || s.id), s.chords.map(function (c) { return { chord: c.chord, ticks: c.beats * PPQ }; }), tonic, mode, s.feel);
    });
    return assemble({
      id: meta.id || 'band:custom', title: meta.title || '', genre: GENRES[meta.genre] ? meta.genre : 'Groove', take: meta.take || 'space',
      seed: meta.seed || 1, tonic: tonic, tonicName: C && C.preferredTonicName ? C.preferredTonicName(tonic, mode) : tonic,
      mode: mode, bpm: clampBpm(meta.bpm), written: meta.written
    }, charts, (order || charts.map(function (c) { return c.id; })).slice());
  }

  /* ---- the running order ----
   * An instance is one played section: { index, chart, role, occurrence, pass, bars,
   * chords }. `occurrence` counts how often this chart was played before in full.
   *   groove: one form + ending.  song: intro, form, form, breakdown, form, ending.
   *   jam: a preset comes in with its intro, then form, breakdown, form, round and
   *   round; a written loop has no intro. Never null.
   * `scene` is where the recorded players are in the song (band-players.js arrange):
   * at and salt choose the variation, the flags choose how full it is. */
  function slice(chart, fromBar, bars) {
    var a = fromBar * BAR, b = a + bars * BAR, out = [];
    chart.chords.forEach(function (c) {
      var s = Math.max(a, c.startTick), e = Math.min(b, c.startTick + c.durationTicks);
      if (e > s) out.push({ chord: c.chord, name: c.name, shape: c.shape, startTick: s - a, durationTicks: e - s });
    });
    return out;
  }
  function edgeBars(score) { return Math.min(4, score.charts[score.order[0]].bars); }
  // The song's own chord on the tonic, earliest part first, or the plain one when
  // it never plays it. A borrowed one (A major in an A minor song) is not home
  // while there is a better one.
  function homeChord(score) {
    var pc = notePc(score.tonic), minor = score.mode === 'dorian' || score.mode === 'aeolian', hit = null, other = null;
    score.order.some(function (id) {
      score.charts[id].chords.forEach(function (c) {
        var p = parseChord(c.chord);
        if (p.pc !== pc) return;
        if (p.third !== mod12(pc + (minor ? 4 : 3))) hit = c; else other = c;
      });
      return !!hit;
    });
    if (hit || other) return hit || other;
    var token = score.tonic + (minor ? 'm' : '');
    return { chord: token, name: spell(token, score.tonic, score.mode), shape: token };
  }
  function instance(score, index, chartId, role, occurrence, pass, scene) {
    var chart = score.charts[chartId], n = edgeBars(score), chords = chart.chords, bars = chart.bars, edge = score.edges && score.edges[role];
    if (edge) { bars = edge.bars; chords = edge.chords; }
    else if (role === 'intro' || role === 'break') { bars = n; chords = slice(chart, 0, n); }
    else if (role === 'ending') {
      // The last bars of the first section, then home.
      if (score.written) n = 1;
      bars = n;
      chords = n > 1 ? slice(chart, chart.bars - n + 1, n - 1) : [];
      var home = score.written ? homeChord(score) : chart.chords[0];
      chords.push({ chord: home.chord, name: home.name, shape: home.shape, startTick: (n - 1) * BAR, durationTicks: BAR });
    }
    return { index: index, chart: chartId, feel: chart.feel, name: chart.name, role: role, occurrence: occurrence, pass: pass, bars: bars, ticks: bars * BAR, chords: chords, scene: scene };
  }
  // where: the place in the written-out song. round: times through a jam.
  function sceneAt(role, feel, where, round, more) {
    return Object.assign({
      at: where + round, salt: 193 * where + 977 * round, intro: role === 'intro', closing: role === 'ending', drop: role === 'break',
      lift: false, bridge: role === 'form' && feel !== 'A', middle: false
    }, more);
  }
  // The same section once more: the players vary it.
  function again(inst) {
    var scene = inst.plain || inst.scene; // a Build or Break is for one time through
    return Object.assign({}, inst, { occurrence: inst.occurrence + 1, looped: true, plain: null, scene: Object.assign({}, scene, { at: scene.at + 1, salt: scene.salt + 73 }) });
  }
  // kind: 'Build' lifts the section, 'Break' strips it down.
  function directed(inst, kind) {
    if (!kind || inst.role === 'ending') return inst;
    return Object.assign({}, inst, { plain: inst.scene, scene: Object.assign({}, inst.scene, { direction: kind, drop: kind === 'Break', lift: kind === 'Build' }) });
  }
  function planAt(score, mode, index) {
    if (!(index >= 0)) return null;
    var L = score.order.length, first = score.order[0];
    function form(pos, pass, where, round, more) {
      var id = score.order[pos], per = score.order.filter(function (x) { return x === id; }).length;
      var before = score.order.slice(0, pos).filter(function (x) { return x === id; }).length;
      return instance(score, index, id, 'form', pass * per + before, pass, sceneAt('form', score.charts[id].feel, where, round, more));
    }
    if (mode === 'jam') {
      var lead = score.edges ? 1 : 0, cyc = 2 * L + 1;
      if (index < lead) return instance(score, 0, first, 'intro', 0, 0, sceneAt('intro', 'A', 0, 0));
      var round = Math.floor((index - lead) / cyc), p = (index - lead) % cyc, gap = score.edges ? L : 2 * L;
      if (p === gap) return instance(score, index, first, 'break', round, round * 2 + 1, sceneAt('break', 'A', p + 1, round));
      var late = p > gap ? 1 : 0;
      return form((p - late) % L, round * 2 + (p - late >= L ? 1 : 0), p + 1, round, { lift: !!late });
    }
    if (mode === 'groove') {
      if (index === L) return endingFor(score, index, mode);
      return index < L ? form(index, 0, index, 0, score.written ? written(index) : null) : null;
    }
    if (index === 0) return instance(score, 0, first, 'intro', 0, 0, sceneAt('intro', 'A', 0, 0));
    if (index <= 2 * L) return form((index - 1) % L, index > L ? 1 : 0, index, 0, { middle: index > L });
    if (index === 2 * L + 1) return instance(score, index, first, 'break', 0, 1, sceneAt('break', 'A', index, 0));
    if (index <= 3 * L + 1) return form(index - 2 * L - 2, 2, index, 0, { lift: true });
    return index === 3 * L + 2 ? endingFor(score, index, mode) : null;
    // A written song opens with its own intro, and its last chorus is the biggest.
    function written(pos) {
      var big = score.order.filter(function (id) { return score.charts[id].feel === 'B'; }).length > 1;
      var later = score.order.slice(pos + 1).some(function (id) { return score.charts[id].feel === 'B'; });
      return { intro: pos === 0 && /^Intro/.test(score.charts[score.order[0]].name), lift: big && !later && score.charts[score.order[pos]].feel === 'B' };
    }
  }
  function plan(score, mode) {
    var out = [], i = 0, x;
    if (mode === 'jam') return null; // open-ended
    while ((x = planAt(score, mode, i++))) out.push(x);
    return out;
  }
  function endingFor(score, index, mode) {
    var L = score.order.length, where = mode === 'jam' ? 2 * L + 2 : mode === 'song' ? 3 * L + 2 : L;
    return instance(score, index, score.order[0], 'ending', 0, mode === 'song' ? 2 : 0, sceneAt('ending', 'A', where, 0));
  }
  function totalTicks(score, mode) {
    var p = plan(score, mode);
    return p ? p.reduce(function (n, x) { return n + x.ticks; }, 0) : Infinity;
  }
  function secondsPerTick(bpm) { return 60 / bpm / PPQ; }
  function chordAt(chords, tick) {
    for (var i = chords.length - 1; i >= 0; i--) if (tick >= chords[i].startTick) return { event: chords[i], index: i };
    return chords.length ? { event: chords[0], index: 0 } : null;
  }

  /* ---- for the recorded players ---- */
  var BLOCK_BARS = 12; // a longer section is rendered in eights, so a phone holds less at once
  // sound: { genre, bass, keys, feel, energy, take, seed }, each one optional.
  // -> [{ bar, bars, spec }], spec as band-players.js reads it.
  function blocks(score, inst, nextChord, sound, bpm) {
    var o = sound || {}, out = [], from = 0, scene = inst.scene;
    var target = parseChord(nextChord || score.charts[score.order[0]].chords[0].chord).pc;
    function chordsOf(bar) {
      return slice(inst, bar, 1).map(function (c) { var p = parseChord(c.chord); return { step: Math.round(c.startTick / STEP), pc: p.pc, q: p.suffix }; });
    }
    while (from < inst.bars) {
      var left = inst.bars - from, n = left > BLOCK_BARS ? 8 : left, bars = [], k = out.length, end = from + n === inst.bars;
      for (var b = from; b < from + n; b++) bars.push(chordsOf(b));
      out.push({ bar: from, bars: n, spec: {
        genre: o.genre || score.genre, bpm: bpm || score.bpm, take: o.take || score.take, feel: o.feel == null ? 1 : o.feel,
        seed: o.seed == null ? score.seed : o.seed, bass: o.bass, keys: o.keys, energy: o.energy || 1,
        bars: bars, target: end ? target : parseChord(slice(inst, from + n, 1)[0].chord).pc,
        at: scene.at + k, salt: scene.salt + 389 * k, intro: scene.intro && !k, closing: scene.closing && end, drop: scene.drop,
        lift: scene.lift, bridge: scene.bridge, middle: scene.middle, direction: scene.direction || ''
      } });
      from += n;
    }
    return out;
  }

  /* ---- seeded randomness ---- */
  function hash(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---- genres ----
   * Every pattern is 16 sixteenths. A list of patterns alternates bar by bar.
   *   drums:  X accent, x normal, o soft, g ghost
   *   bass:   R root, r short root, O octave, 5, 3, 7 chord tones, m muted ghost
   *   comp:   X x o stabs, L held chord, c muted scratch, D U strums,
   *           0-5 one note of the voicing, p P the blues shuffle fifth / sixth
   * swing16 / swing8: where the offbeat falls inside its pair (0.5 = straight).
   * lag: ticks a lane sits behind the beat. walk: how the bass leaves a chord.
   * pulse: the lane that carries time, which a take never thins out. */
  var GENRES = {
    'Jazz funk': {
      swing16: 0.56, patch: { bass: 'bassMute', keys: 'ep', guitar: 'clean' }, names: { keys: 'Keys', guitar: 'Guitar' }, walk: 'chromatic',
      drums: {
        A: { kick: ['X..x..x...X..o..', 'X..x..x...X...x.'], snare: '....X..g.g..X..g', hat: 'x.o.x.o.x.o.x.o.' },
        B: { kick: 'X..x..x.x.X..o..', snare: '....X..g.g..X.gg', ride: 'x.o.x.ox.xo.x.o.', hat: '....o.......o...' }
      },
      bass: { A: ['R..r..O...R.5.7.', 'R..r..7.m.R...5.'], B: ['R..r..5...R.O.7.', 'R..R..O.m.5...7.'] }, bassHold: 2,
      keys: { A: ['...x..x.........', '...x......x..o..'], B: ['L.....x...x.....', '...x..x...x.....'] },
      guitar: { A: ['..........c.x.c.', '......c...x.....'], B: ['..c.x.c...c.x.c.', '..c.x.....c.x...'] }
    },
    'Jazz': {
      swing8: 0.64, patch: { bass: 'upright', keys: 'piano', guitar: 'clean' }, names: { keys: 'Piano', guitar: 'Guitar' }, walk: 'walking',
      drums: {
        A: { kick: 'o.......o.......', hat: '....x.......x...', ride: 'x...x.o.x...x.o.' },
        B: { kick: 'o.......o.....g.', hat: '....x.......x...', ride: 'x...x.o.x...x.o.', rim: ['............o...', '......g.....o...'] }
      },
      bass: { A: 'R...3...5...7...', B: 'R...5...7...3...' }, bassHold: 3.6,
      keys: { A: ['......x.........', 'x.............o.'], B: ['x.....x.........', '......o.....x...'] },
      guitar: { A: ['o...o...o...o...'], B: ['o...o...o...o...'] }
    },
    'Folk': {
      swing16: 0.5, patch: { bass: 'upright', keys: 'piano', guitar: 'steel' }, names: { keys: 'Piano', guitar: 'Guitar' }, walk: 'scale', pulse: 'guitar',
      drums: {
        A: { shaker: 'x.o.x.o.x.o.x.o.', kick: 'o.......o.......' },
        B: { shaker: 'x.o.x.o.x.o.x.o.', kick: 'x.......x.......', rim: '....o.......o...' }
      },
      bass: { A: 'R.......5.......', B: 'R.....r.5.......' }, bassHold: 6,
      keys: { A: ['................', 'L...............'], B: ['L...............', 'L.......o.......'] },
      guitar: { A: ['0.3.1.4.2.3.1.4.', '0.3.1.4.2.5.3.4.'], B: ['D...D.U...U.D.U.', 'D...D.U...U.D.U.'] }
    },
    'Funk': {
      swing16: 0.54, patch: { bass: 'bassPick', keys: 'ep', guitar: 'clean' }, names: { keys: 'Keys', guitar: 'Guitar' }, walk: 'chromatic',
      drums: {
        A: { kick: ['X.....x...x..x..', 'X.x...x...x.....'], snare: '....X..g.g..X..g', hat: 'xoxoxoxoxoxoxoxo' },
        B: { kick: 'X..x..x...x..x..', snare: '....X..g.g.gX...', hat: 'x.x.x.x.x.x.x.x.', open: '..............o.' }
      },
      bass: { A: ['R.m.m.O.m.R.m.7.', 'R.m...O.R.m.5.7.'], B: ['R..R..O.m.7.5.m.', 'R..R..O.m.R.5.7.'] }, bassHold: 1.5,
      keys: { A: ['................', '..x...x.........'], B: ['..x...x...x.....', '..x.......x...o.'] },
      guitar: { A: ['c.cxc.cxc.cxc.c.', 'c.cxc.c.........'], B: ['cxcxc.c.cxc.c.x.', 'cxcxc.c.c.x.....'] }
    },
    // For songs people write: plain time, and every chord on its beat.
    'Pop': {
      swing16: 0.5, patch: { bass: 'bassFinger', keys: 'piano', guitar: 'steel' }, names: { keys: 'Piano', guitar: 'Guitar' }, walk: 'scale', pulse: 'guitar',
      drums: {
        A: { kick: ['X.........x.....', 'X.....x...x.....'], snare: '....X.......X...', hat: 'x.o.x.o.x.o.x.o.' },
        B: { kick: 'X.....x.x.......', snare: '....X.......X..g', hat: 'x.x.x.x.x.x.x.x.', open: '..............o.' }
      },
      bass: { A: ['R.........5.....', 'R.......r.5.....'], B: ['R.....r.R...5...', 'R.....r.R...7...'] }, bassHold: 6,
      keys: { A: ['L.......x.......'], B: ['x...x...x...x...'] },
      guitar: { A: ['D.....U.D...D.U.'], B: ['D...D.U.D.U.D.U.'] }
    },
    'Rock': {
      swing16: 0.5, patch: { bass: 'bassPick', keys: 'organ', guitar: 'clean' }, names: { keys: 'Organ', guitar: 'Guitar' }, walk: 'scale', pulse: 'guitar',
      drums: {
        A: { kick: 'X.....x.x.......', snare: '....X.......X...', hat: 'x.o.x.o.x.o.x.o.' },
        B: { kick: 'X.....x.x.x.....', snare: '....X.......X..g', ride: 'x.o.x.o.x.o.x.o.' }
      },
      bass: { A: ['R.r.r.r.R.r.r.r.'], B: ['R...R...R...5...', 'R...R...R...7...'] }, bassHold: 3,
      keys: { A: ['L...............'], B: ['L.......L.......'] },
      guitar: { A: ['D.D.D.D.D.D.D.D.'], B: ['D...D.U.D...D.U.'] }
    },
    'Jam': {
      swing16: 0.52, patch: { bass: 'bassFinger', keys: 'organ', guitar: 'clean' }, names: { keys: 'Organ', guitar: 'Guitar' }, walk: 'scale',
      drums: {
        A: { kick: 'X.....x.x.......', snare: '....X.......X...', hat: 'x.o.x.o.x.o.x.o.' },
        B: { kick: 'X.....x.x.....o.', snare: '....X..g....X...', ride: 'x.o.x.o.x.o.x.o.' }
      },
      bass: { A: ['R.....r.5.......', 'R.....r.7...5...'], B: ['R...R...5...7...', 'R...R...O...7...'] }, bassHold: 4,
      keys: { A: ['L...............'], B: ['L.......L.......'] },
      guitar: { A: ['....x.......x...', '....x.......x.o.'], B: ['x..x..x...x.....', 'x..x..x.........'] }
    },
    'Groove': {
      swing16: 0.57, patch: { bass: 'bassFinger', keys: 'ep', guitar: 'clean' }, names: { keys: 'Keys', guitar: 'Guitar' }, walk: 'scale', lag: { snare: 10, keys: 18 },
      drums: {
        A: { kick: ['X.....x....o....', 'X.....x...x.....'], snare: '........X.......', hat: 'x.o.x.o.x.o.x.oo' },
        B: { kick: 'X..o..x....o....', snare: '........X......g', hat: 'x.o.x.oox.o.x.o.', open: '......o.........' }
      },
      bass: { A: ['R.......r...5...', 'R.......r.7.....'], B: ['R.....R.....5.7.', 'R.....R...O.....'] }, bassHold: 7,
      keys: { A: ['L.........x.....', 'L...............'], B: ['L.....x...x.....', 'L.........x.....'] },
      guitar: { A: ['................', '..........3.4.5.'], B: ['......3.5.4.....', '..........x.....'] }
    },
    'Reggae': {
      swing16: 0.55, patch: { bass: 'bassFinger', keys: 'organ', guitar: 'clean' }, names: { keys: 'Organ', guitar: 'Guitar' }, walk: 'none', lag: { bass: 14 }, pulse: 'guitar',
      drums: {
        A: { kick: '........X.......', rim: '........x.....g.', hat: 'x.x.x.x.x.x.x.x.' },
        B: { kick: 'o.......X.......', snare: '........x.......', hat: 'x.xox.x.x.xox.x.', open: '..............o.' }
      },
      bass: { A: ['..R.R...5...3...', '..R.R.....5.R...'], B: ['R...R.5...3.....', '..R.R...5.3.R...'] }, bassHold: 3,
      keys: { A: ['..o..oo...o..oo.'], B: ['..o..oo...o..oo.'] },
      guitar: { A: ['....s.......s...'], B: ['....s.......s.g.'] }
    },
    'Smooth jazz': {
      swing16: 0.55, patch: { bass: 'bassMute', keys: 'ep', guitar: 'nylon' }, names: { keys: 'Keys', guitar: 'Guitar' }, walk: 'chromatic',
      drums: {
        A: { kick: 'X.....o...x.....', rim: '....x.......x...', hat: 'x.o.x.o.x.o.x.o.' },
        B: { kick: 'X.....o...x..o..', snare: '....x.......x..g', ride: 'x.o.x.o.x.o.x.o.' }
      },
      bass: { A: ['R.....r.5.......', 'R.....r.7...5...'], B: ['R.....R.5...O...', 'R.....R.5...7...'] }, bassHold: 4,
      keys: { A: ['L...............', 'L.........o.....'], B: ['L.......o.......', 'L.....o.........'] },
      guitar: { A: ['................', '......3...5.4...'], B: ['....3...4...5...', '................'] }
    },
    'Bossa nova': {
      swing16: 0.5, patch: { bass: 'upright', keys: 'piano', guitar: 'nylon' }, names: { keys: 'Piano', guitar: 'Guitar' }, walk: 'none', pulse: 'guitar',
      drums: {
        A: { kick: 'x.....oxx.....ox', rim: ['x.....x.....x...', '....x.....x.....'], hat: 'o.o.o.o.o.o.o.o.' },
        B: { kick: 'x.....oxx.....ox', rim: ['x.....x.....x...', '....x.....x.....'], shaker: 'x.oxx.oxx.oxx.ox' }
      },
      bass: { A: 'R.....5.5.....R.', B: 'R.....5.5.....O.' }, bassHold: 5,
      keys: { A: ['................', '......o.......o.'], B: ['o.....o.........', '......o.......o.'] },
      guitar: { A: ['x.....x.....x...', '....x.....x.....'], B: ['x...x.....x.....', '..x.....x.....x.'] }
    },
    'Bluegrass': {
      swing16: 0.52, patch: { bass: 'upright', keys: 'banjo', guitar: 'chop' }, names: { keys: 'Banjo', guitar: 'Mandolin' }, walk: 'scale', pulse: 'guitar',
      drums: { A: { shaker: '....g.......g...' }, B: { shaker: '..g.o.g...g.o.g.' } },
      bass: { A: 'R.......5.......', B: 'R.......5.......' }, bassHold: 5,
      keys: { A: ['0.3.1.4.2.3.1.4.', '2.0.3.4.1.3.2.4.'], B: ['4.1.3.4.1.3.4.2.', '0.3.1.4.2.3.1.4.'] },
      guitar: { A: ['....X.......X...'], B: ['....X.......X.o.'] }
    },
    'Blues': {
      swing8: 0.66, patch: { bass: 'bassFinger', keys: 'piano', guitar: 'clean' }, names: { keys: 'Piano', guitar: 'Guitar' }, walk: 'chromatic', pulse: 'guitar',
      drums: {
        A: { kick: 'X.....o.x.....o.', snare: '....X.......X...', hat: 'x.o.x.o.x.o.x.o.' },
        B: { kick: 'X.....o.x.....o.', snare: '....X.......X.g.', ride: 'x.o.x.o.x.o.x.o.' }
      },
      bass: { A: 'R...3...5...6...', B: 'R...R.3.5...6.5.' }, bassHold: 3.4,
      keys: { A: ['................', '......x...x.....'], B: ['....x.....x.....', '......x.......o.'] },
      guitar: { A: 'p.p.P.P.p.p.P.P.', B: 'p.p.P.P.p.p.P.P.' }
    }
  };
  var VEL = { X: 0.96, x: 0.74, o: 0.52, g: 0.3, s: 0.72, L: 0.6, c: 0.42, D: 0.78, U: 0.56, p: 0.66, P: 0.74, R: 0.86, O: 0.8, r: 0.66, m: 0.36 };
  var ROLE_LEVEL = { intro: 0.84, form: 0.94, 'break': 0.8, ending: 0.94 };
  var DRUM_FILLS = ['............x.xX', '............xxoX', '..........x.x.X.', '............o.xX'];
  var DRUM_FILLS_TRIPLET = ['............x.X.', '........x...x.X.', '............X.x.'];

  function pick(part, chartId, bar, fallback) {
    if (!part) return null;
    var p = part[chartId] || part[chartId === 'C' ? 'B' : 'A'] || part[fallback || 'A'];
    return Array.isArray(p) ? p[bar % p.length] : p;
  }
  // Ticks from the bar line to sixteenth `s`, with the genre's swing.
  function stepTick(g, s) {
    var t = s * STEP;
    if (g.swing16 && s % 2 === 1) return Math.round((s - 1) * STEP + 2 * STEP * g.swing16);
    if (g.swing8 && s % 4 === 2) return Math.round((s - 2) * STEP + 4 * STEP * g.swing8);
    return t;
  }
  // The inversion whose middle sits closest to `center`, so hands move little.
  function voicing(pcs, center, count) {
    var best = null, uniq = pcs.filter(function (p, i) { return pcs.indexOf(p) === i; });
    uniq.forEach(function (start, k) {
      var order = uniq.slice(k).concat(uniq.slice(0, k));
      for (var oct = 2; oct <= 6; oct++) {
        var notes = [], last = start + 12 * oct;
        for (var n = 0; n < (count || order.length); n++) {
          var v = order[n % order.length];
          var m = n === 0 ? last : last + 1;
          while (mod12(m) !== v) m++;
          notes.push(m); last = m;
        }
        var mean = notes.reduce(function (a, b) { return a + b; }, 0) / notes.length;
        var cost = Math.abs(mean - center);
        if (!best || cost < best.cost) best = { cost: cost, notes: notes, mean: mean };
      }
    });
    return best.notes;
  }
  function near(pc, target) {
    var m = target - 6 + mod12(pc - (target - 6));
    return m;
  }
  function bassRoot(pc) { var m = 24 + pc; return m < 28 ? m + 12 : m > 39 ? m - 12 : m; }

  function compile(score, inst, nextChord) {
    var g = GENRES[score.genre], out = [];
    if (!g || !inst) return out;
    var key = [score.engine, score.id, score.seed, inst.chart, inst.role, inst.occurrence].join('|');
    function seeded(lane, role) { return rng(hash(key + '|' + lane + '|' + role)); }
    // A cymbal and a bass note on the same step push or drag together.
    var pairRng = seeded('pair', 'time'), pair = [];
    for (var i = 0; i < inst.bars * 16; i++) pair.push(Math.round((pairRng() - 0.5) * 9));
    var level = ROLE_LEVEL[inst.role] + (inst.pass >= 2 ? 0.05 : 0) + (inst.feel === 'B' ? 0.03 : 0);
    var last = inst.bars - 1, ends = inst.role === 'ending';
    var next = nextChord ? parseChord(nextChord) : null;
    var tonicPc = notePc(score.tonic);

    function add(lane, patch, midi, vel, tick, dur, art, phrase, lag) {
      var t = Math.max(0, Math.min(inst.ticks - 1, Math.round(tick + (lag || 0))));
      if (lane === 'bass' && midi < 26) midi += 12; // below a bass's own range
      out.push({
        lane: lane, patch: patch, art: art || 'open', midi: midi, vel: Math.max(0.05, Math.min(1, vel * level)),
        tick: t, dur: Math.max(20, Math.min(Math.round(dur), inst.ticks - t)), phraseId: inst.index + '.' + phrase
      });
    }
    function chordOn(tick) { return parseChord(chordAt(inst.chords, tick).event.chord); }
    // The chord after the one sounding at `tick`; the cued section's first chord at the end.
    function chordAfter(tick) {
      var at = chordAt(inst.chords, tick), n = inst.chords[at.index + 1];
      return n ? parseChord(n.chord) : next;
    }
    function endOf(tick) { var c = chordAt(inst.chords, tick).event; return c.startTick + c.durationTicks; }
    var silentBar = ends ? last : -1; // the final bar is one held hit

    /* one fill owner per phrase: a section change is the drums', mid-section answers
       belong to one comping lane */
    var ownerRng = seeded('phrase', 'owner'), answerLane = ownerRng() < 0.5 ? 'keys' : 'guitar';
    if (answerLane === g.pulse) answerLane = answerLane === 'keys' ? 'guitar' : 'keys';

    /* drums */
    (function () {
      var r = seeded('drums', 'feel'), f = seeded('drums', 'fill');
      var part = g.drums[inst.feel] || g.drums.B;
      if (inst.role === 'intro' || inst.role === 'break') part = g.drums.A;
      var fills = g.swing8 ? DRUM_FILLS_TRIPLET : DRUM_FILLS;
      for (var bar = 0; bar < inst.bars; bar++) {
        var pickFill = fills[Math.floor(f() * fills.length)];
        if (bar === silentBar) continue;
        var fill = bar === last && !ends && inst.role !== 'intro' && score.genre !== 'Bluegrass' ? pickFill : null;
        ['kick', 'snare', 'rim', 'hat', 'open', 'ride', 'shaker'].forEach(function (piece) {
          var pat = pick(part[piece] ? { A: part[piece] } : null, 'A', bar);
          for (var s = 0; s < 16; s++) {
            var jitter = r(), jv = r(), ch = pat ? pat[s] : '.';
            if (score.take === 'drive' && ch === '.' && (piece === 'hat' || piece === 'ride') && pat && s % 4 === 2) ch = 'g';
            if (ch === '.' || (fill && s >= 12 && piece !== 'kick' && piece !== 'hat')) continue;
            if (inst.role === 'intro' && bar < 2 && (piece === 'snare' || piece === 'ride')) continue;
            var v = VEL[ch] + (score.take === 'drive' && s % 4 === 2 ? 0.08 : 0) + (jv - 0.5) * 0.1;
            add('drums', piece, 0, v, bar * BAR + stepTick(g, s) + (piece === 'kick' ? pair[bar * 16 + s] : Math.round((jitter - 0.5) * 6)),
              piece === 'open' ? STEP * 2 : STEP, 'open', 'd' + bar, (g.lag && g.lag[piece]) || 0);
          }
        });
        if (fill) for (var k = 0; k < 16; k++) if (fill[k] !== '.') add('drums', g.drums.A.snare || g.drums.B.snare ? 'snare' : 'rim', 0, VEL[fill[k]] * 0.85, bar * BAR + stepTick(g, k), STEP, 'open', 'fill' + bar);
      }
      if (ends) {
        add('drums', 'kick', 0, 0.9, last * BAR, STEP, 'open', 'stop');
        add('drums', score.genre === 'Bluegrass' || score.genre === 'Folk' ? 'shaker' : 'crash', 0, 0.6, last * BAR, BAR, 'open', 'stop');
      }
    })();

    /* bass */
    (function () {
      var r = seeded('bass', 'feel'), patch = g.patch.bass, lag = (g.lag && g.lag.bass) || 0;
      for (var bar = 0; bar < inst.bars; bar++) {
        var pat = pick(g.bass, inst.role === 'form' ? inst.feel : 'A', bar), notes = [];
        for (var s = 0; s < 16; s++) {
          var jv = r();
          if (bar === silentBar || pat[s] === '.') continue;
          if (inst.role === 'intro' && bar < 2) continue;
          var tick = bar * BAR + s * STEP, c = chordOn(tick), root = bassRoot(c.pc), ch = pat[s], q = c.quality.tones;
          var midi = ch === '5' ? root + 7 : ch === '3' ? root + q[1] : ch === '7' ? root + (q.length > 3 ? q[3] : 7)
            : ch === '6' ? root + 9 : ch === 'O' ? root + 12 : root;
          if (midi > 46) midi -= 12;
          notes.push({ s: s, midi: midi, vel: (VEL[ch] || 0.74) + (jv - 0.5) * 0.08, art: ch === 'm' ? 'mute' : ch === 'r' ? 'short' : 'open' });
        }
        // Leaving this chord: the last beat leads to whatever really comes next.
        var barEnd = (bar + 1) * BAR, to = endOf(barEnd - 1) === barEnd ? chordAfter(barEnd - 1) : null;
        if (notes.length && to && g.walk !== 'none' && !(ends && bar === last)) {
          var from = chordOn(barEnd - 1), target = bassRoot(to.pc), here = notes[notes.length - 1].midi;
          if (from.pc !== to.pc) {
            var below = near(bassRoot(from.pc), target) <= target && target - 1 >= 27;
            var lead = g.walk === 'scale' ? target + (below ? -2 : 2) : target + (below ? -1 : 1);
            if (g.walk === 'scale' && !inScale(lead, tonicPc, score.mode)) lead += below ? 1 : -1;
            var at = g.walk === 'walking' ? 12 : 14;
            notes = notes.filter(function (n) { return n.s < 12; });
            if (at === 14) notes.push({ s: 12, midi: near(from.fifth, here), vel: 0.7, art: 'open' });
            notes.push({ s: at, midi: lead, vel: 0.76, art: 'open' });
          }
        }
        notes.forEach(function (n, i) {
          var start = bar * BAR + stepTick(g, n.s), stop = i + 1 < notes.length ? bar * BAR + stepTick(g, notes[i + 1].s) : barEnd;
          var hold = n.art === 'mute' ? 0.4 : n.art === 'short' ? 0.8 : g.bassHold;
          var v = n.vel + (score.take === 'drive' && n.s === 0 ? 0.08 : 0);
          add('bass', patch, n.midi, v, start + pair[bar * 16 + n.s], Math.min(stop - start - 8, hold * STEP), n.art, 'b' + bar, lag);
        });
      }
      if (ends) add('bass', patch, bassRoot(chordOn(last * BAR).pc), 0.85, last * BAR, BAR * 0.9, 'open', 'stop');
    })();

    /* keys + guitar */
    ['keys', 'guitar'].forEach(function (lane) {
      var r = seeded(lane, 'feel'), lick = seeded(lane, 'answer'), patch = g.patch[lane], lag = (g.lag && g.lag[lane]) || 0;
      var other = lane === 'keys' ? 'guitar' : 'keys', movable = lane !== g.pulse;
      var center = lane === 'keys' ? (patch === 'banjo' ? 65 : patch === 'organ' ? 62 : 61) : (patch === 'steel' || patch === 'nylon' ? 58 : 63);
      for (var bar = 0; bar < inst.bars; bar++) {
        var pat = pick(g[lane], inst.role === 'form' ? inst.feel : 'A', bar);
        var answering = answerLane === lane && inst.role === 'form' && bar % 8 === 3 && score.take !== 'space';
        var shift = 0, cut = null;
        // Takes: what one lane gives up so the soloist, or the other lane, is heard.
        if (score.take === 'space' && bar % 4 === 1 && (lane === 'keys' ? movable : g.pulse === 'keys')) cut = [8, 16];
        if (score.take === 'reply' && bar % 2 === 1 && lane === 'guitar' && movable) cut = [0, 16];
        if (score.take === 'reply' && bar % 2 === 1 && lane === 'keys' && g.pulse === 'guitar') cut = [0, 8];
        if (score.take === 'answer' && bar % 2 === 1 && lane === 'guitar') shift = movable ? 2 : 0;
        if (score.take === 'drop' && inst.role === 'form' && bar === last - 1) cut = [0, 16];
        if (inst.role === 'intro' && lane === 'guitar' && movable) cut = [0, 16];
        if (inst.role === 'break' && (bar < 2 ? true : lane === other && movable)) cut = bar < 2 && !movable ? null : [0, 16];
        for (var s = 0; s < 16; s++) {
          var j = r(), jv = r(), ch = pat[s];
          if (ch === '.' || bar === silentBar || (cut && s >= cut[0] && s < cut[1]) || (answering && s >= 8)) continue;
          var ss = s + shift;
          if (ss > 15) continue;
          var tick = bar * BAR + ss * STEP, c = chordOn(tick), start = bar * BAR + stepTick(g, ss) + Math.round((j - 0.5) * 8);
          var chordEnd = endOf(tick), vel = (VEL[ch] || 0.62) + (jv - 0.5) * 0.1, phrase = lane[0] + bar;
          var comp = c.quality.comp.map(function (t) { return mod12(c.pc + t); });
          if (/[0-5]/.test(ch)) { // one string of the shape, left to ring
            var strings = voicing(c.pcs.slice(0, 4), center, 6);
            add(lane, patch, strings[+ch], vel, start, Math.min(chordEnd - start, STEP * 5), 'open', phrase, lag);
          } else if (ch === 'p' || ch === 'P') { // the shuffle: root + fifth, root + sixth
            var low = near(c.pc, 47);
            add(lane, patch, low, vel, start, STEP * 1.5, 'short', phrase, lag);
            add(lane, patch, low + (ch === 'p' ? 7 : 9), vel * 0.9, start + 4, STEP * 1.5, 'short', phrase, lag);
          } else {
            var strum = ch === 'D' || ch === 'U';
            var notes = strum ? voicing(c.pcs.slice(0, 3), center, 5) : voicing(comp, center, lane === 'guitar' ? 3 : 0);
            if (ch === 'U') notes = notes.slice(2).reverse();
            var spread = strum ? 11 : lane === 'guitar' ? 5 : 2;
            var dur = ch === 'L' ? holdTo(pat, s, bar) : ch === 'c' ? STEP * 0.5 : strum ? STEP * 3 : ch === 's' || patch === 'chop' ? STEP * 0.7
              : patch === 'organ' ? STEP * 0.8 : STEP * (ch === 'X' ? 2 : 1.6);
            notes.forEach(function (m, i) {
              add(lane, patch, m, vel * (1 - i * 0.03), start + i * spread, Math.min(dur, chordEnd - start), ch === 'c' ? 'mute' : ch === 'L' || strum ? 'open' : 'short', phrase, lag);
            });
          }
        }
        if (answering) answer(bar, lane, patch, lick);
        function holdTo(p, s, b) {
          for (var k = s + 1; k < 16; k++) if (p[k] !== '.') return (k - s) * STEP - 20;
          return (16 - s) * STEP - 20;
        }
      }
      if (ends) voicing(chordOn(last * BAR).quality.comp.map(function (t) { return mod12(chordOn(last * BAR).pc + t); }), center, lane === 'guitar' ? 3 : 0)
        .forEach(function (m, i) { add(lane, patch, m, 0.66, last * BAR + i * (lane === 'guitar' ? 14 : 3), BAR * 0.9, 'open', 'stop'); });
    });

    // A four-note answer from the home pentatonic, ending on a tone of the chord.
    function answer(bar, lane, patch, r) {
      var minor = score.mode === 'dorian' || score.mode === 'aeolian';
      var scale = (minor ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9]).map(function (t) { return mod12(tonicPc + t); });
      var c = chordOn(bar * BAR + BAR - 1), goal = near(c.third, 69), line = [], m = goal + 1, up = r() < 0.5;
      while (line.length < 3) { m += up ? -1 : 1; if (scale.indexOf(mod12(m)) >= 0 && m !== goal) line.unshift(m); if (Math.abs(m - goal) > 16) break; }
      line.push(goal);
      var steps = r() < 0.5 ? [8, 10, 12, 14] : [9, 10, 12, 14];
      if (g.swing8) steps = [8, 10, 12, 14];
      line.forEach(function (n, i) { add(lane, patch, n, 0.56 + i * 0.05, bar * BAR + stepTick(g, steps[i]), STEP * (i === 3 ? 2 : 1.5), 'open', 'answer' + bar); });
    }
    return out.sort(function (a, b) { return a.tick - b.tick || LANES.indexOf(a.lane) - LANES.indexOf(b.lane) || a.midi - b.midi; });
  }
  function inScale(midi, tonicPc, mode) {
    var C = circle();
    return !C || C.scale(ROOTS[tonicPc], mode).some(function (n) { return notePc(n) === mod12(midi); });
  }

  /* ---- what the songbook needs from a score ---- */
  // Practice sheet rows in the songs.json shape: one chord a bar, four bars a line.
  function sheet(score) {
    var rows = [];
    score.chartIds.forEach(function (id) {
      var c = score.charts[id], bars = [];
      for (var b = 0; b < c.bars; b++) {
        bars.push(c.chords.filter(function (e) { return e.startTick < (b + 1) * BAR && e.startTick + e.durationTicks > b * BAR; })
          .map(function (e) { return '[' + e.shape + ']'; }).join(' '));
      }
      for (var i = 0; i < bars.length; i += 4) rows.push([c.name, bars.slice(i, i + 4).join(' ')]);
    });
    return rows;
  }
  function seq(score) {
    var out = [];
    score.chartIds.forEach(function (id) { score.charts[id].chords.forEach(function (e) { if (out.indexOf(e.shape) < 0) out.push(e.shape); }); });
    return out;
  }
  function laneNames(genre) { var g = GENRES[genre] || GENRES.Groove; return { drums: 'Drums', bass: 'Bass', keys: g.names.keys, guitar: g.names.guitar }; }

  // Every candidate once, in a seeded order, before any repeats; a refill never
  // opens with the one that just played. `random` is injected for tests.
  function bag(random) {
    var left = [], pool = '', last = null, rand = random || Math.random;
    return {
      next: function (ids) {
        ids = ids || [];
        if (!ids.length) return null;
        var sig = ids.slice().sort().join('|');
        if (sig !== pool) { pool = sig; left = []; }
        if (!left.length) {
          left = ids.slice();
          for (var i = left.length - 1; i > 0; i--) { var j = Math.floor(rand() * (i + 1)), x = left[i]; left[i] = left[j]; left[j] = x; }
          if (left.length > 1 && left[left.length - 1] === last) left.unshift(left.pop());
        }
        last = left.pop();
        return last;
      },
      // A track opened by hand counts as played.
      played: function (id) { last = id; left = left.filter(function (x) { return x !== id; }); }
    };
  }

  var API = {
    SCHEMA: SCHEMA, ENGINE: ENGINE, PPQ: PPQ, BAR: BAR, LANES: LANES, MODES: MODES, GENRES: Object.keys(GENRES),
    notePc: notePc, parseChord: parseChord, resolve: resolve, fromSections: fromSections,
    planAt: planAt, plan: plan, endingFor: endingFor, again: again, directed: directed, blocks: blocks, totalTicks: totalTicks, secondsPerTick: secondsPerTick,
    chordAt: chordAt, compile: compile, sheet: sheet, seq: seq, laneNames: laneNames, clampBpm: clampBpm, bag: bag, hash: hash, rng: rng
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (typeof window !== 'undefined') window.BandScore = API;
})(typeof window !== 'undefined' ? window : this);
