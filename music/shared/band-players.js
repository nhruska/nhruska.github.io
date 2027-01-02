/* =====================================================================
 * band-players.js  -  the band's recorded players: what they play, and the audio
 * ---------------------------------------------------------------------
 * The engine behind the recorded band. Pure: no DOM, no clock, no network, so
 * the same file runs in band-worker.js, in Node tests and on the page.
 *
 *   phrase(genre, progression, label)  the chords of a preset's section, one a
 *       bar: [[semitones over the tonic, quality], ...]. label: In A B C Drop End
 *   SONG_STYLES          two more styles, Pop and Rock, for songs people write:
 *       see songPart. Every other style is the source's own.
 *   arrange(spec)        -> { E, C, bars, seconds }: every note of one block.
 *       E rows are [instrument, seconds, midi, velocity, seconds held, lane,
 *       slide, humanize].
 *   create(bank).render(spec) -> { seconds, lanes: { drums: [L, R], bass: [M],
 *       keys: [L, R], guitar: [L, R] } }, Float32Array at RATE.
 *
 * bank(key) returns one decoded sample (band-pack.js) or undefined.
 *
 * spec is plain data, so it can be posted to a worker:
 *   { genre, bpm, take, feel, seed, bass, keys, energy,
 *     bars: [[{ step, pc, q }], ...]   the chords of each bar, by sixteenth
 *     target: pc                       the root of whatever plays next
 *     at, salt                         which turn of the song this is
 *     intro, closing, drop, lift, bridge, middle, direction }
 *
 * The order in which random numbers are drawn IS the performance. Moving a
 * draw, or adding one, changes every preset: test/band-players.test.js pins the
 * notes of all 50 songs and fails.
 *
 * Exposes BandPlayers and is require()-able in Node. music/sw.js CORE must
 * precache this file.
 * ===================================================================== */
(function (global) {
  'use strict';
  var RATE = 24000;
  var LANES = ['drums', 'bass', 'keys', 'guitar'];
  var STYLES = ['Jazz funk', 'Jazz', 'Folk', 'Funk', 'Jam', 'Groove', 'Reggae', 'Smooth jazz', 'Bossa nova', 'Bluegrass', 'Blues'];
  // Style numbers, so a pattern table below can be read next to its name.
  var JAZZ_FUNK = 0, JAZZ = 1, FOLK = 2, FUNK = 3, JAM = 4, GROOVE = 5, REGGAE = 6, SMOOTH = 7, BOSSA = 8, BLUEGRASS = 9, BLUES = 10;

  /* ---- the sounds a player can choose ---- */
  var BASSES = [
    { id: 0, name: 'Round' }, { id: 1, name: 'Bright' }, { id: 2, name: 'Upright' },
    { id: 3, name: 'Palm mute' }, { id: 6, name: 'Felt mute' }, { id: 4, name: 'Pick' }
  ];
  var KEYS = [
    { id: 6, name: 'Piano and soft keys' }, { id: 2, name: 'Piano' }, { id: 5, name: 'Felt piano' },
    { id: 0, name: 'Soft electric' }, { id: 1, name: 'Bright electric' }, { id: 3, name: 'Organ' }
  ];
  var BASS_FOR = [3, 2, 2, 1, 1, 3, 3, 3, 2, 2, 4];
  var KEYS_FOR = [6, 2, 6, 1, 3, 5, 3, 6, 2, 0, 2];
  function soundsFor(genre) {
    var s = STYLES.indexOf(genre), own = SONG_STYLES[genre];
    if (own) return { bass: own.bass, keys: own.keys, picksKeys: true };
    return s < 0 ? null : { bass: BASS_FOR[s], keys: KEYS_FOR[s], picksKeys: s !== BLUEGRASS }; // the banjo is the keys lane
  }

  /* ---- chords ---- */
  // Semitones over the root, before they are folded into the octave from F3.
  var VOICING = {
    'm9': [3, 7, 10, 14], 'm7': [3, 7, 10, 12], 'maj7': [4, 7, 11, 14], '7': [4, 7, 10, 12], '': [0, 4, 7, 12],
    // Qualities no preset uses. A written song can bring any of them.
    'm': [0, 3, 7, 12], '9': [4, 7, 10, 14], 'maj9': [4, 7, 11, 14], 'dim': [0, 3, 6, 12], 'dim7': [3, 6, 9, 12],
    'm7b5': [3, 6, 10, 12], 'aug': [0, 4, 8, 12], 'sus2': [0, 2, 7, 12], 'sus4': [0, 5, 7, 12], '6': [4, 7, 9, 12],
    'm6': [3, 7, 9, 12], 'add9': [4, 7, 12, 14]
  };
  var THIRD = { 'm9': 3, 'm7': 3, 'm': 3, 'dim': 3, 'dim7': 3, 'm7b5': 3, 'm6': 3, 'sus2': 2, 'sus4': 5 };
  var FIFTH = { 'dim': 6, 'dim7': 6, 'm7b5': 6, 'aug': 8 };
  function rootOf(pc) { return 29 + (pc + 7) % 12; } // F1 to E2
  function chordFor(pc, q) {
    var r = rootOf(pc), notes;
    if (q === '13') notes = [10, 16, 21, 26].map(function (v) { return v + 37 + (pc - 7 + 6 + 12) % 12; });
    else {
      if (!VOICING[q]) throw new Error('band-players: no voicing for ' + q);
      notes = VOICING[q].map(function (v) { return 53 + (r + v - 53 + 24) % 12; }).sort(function (a, b) { return a - b; });
      notes = notes.filter(function (n, i) { return notes.indexOf(n) === i; });
    }
    return { pc: pc, q: q, r: r, notes: notes, third: THIRD[q] || 4, fifth: FIFTH[q] || 7 };
  }
  function qualities() { return Object.keys(VOICING).concat('13'); }

  /* ---- the harmony of the presets ---- */
  var FORMS = {
    'Dorian vamp': '0:m9 5:13',
    'Minor pocket': '0:m9 0:m9 8:maj7 7:7',
    'Major turnaround': '0:maj7 9:m7 2:m7 7:13',
    'Three chords': '0 5 0 7',
    'One chord': '0:m9',
    '12-bar blues': '0:7 5:7 0:7 0:7 5:7 5:7 0:7 0:7 7:7 5:7 0:7 7:7'
  };
  function pattern(text) {
    return text.split(' ').map(function (v) { var p = v.split(':'); return [+p[0], p[1] || '']; });
  }
  function phraseText(s, form, label) {
    var home = FORMS[form], minor = /^0:m9/.test(home), plain = form === 'Three chords';
    var jazz = s === JAZZ_FUNK || s === JAZZ || s === SMOOTH || s === BOSSA;
    if (form === '12-bar blues') {
      if (label === 'In' || label === 'End') return '0:7 5:7 7:7 0:7';
      if (label === 'B') return '0:7 5:7 0:7 0:7 5:7 5:7 0:7 9:7 2:m7 7:7 0:7 7:7';
      if (label === 'C') return '5:7 5:7 0:7 0:7 5:7 5:7 0:7 0:7 7:7 5:7 0:7 0:7';
      return home;
    }
    if (label === 'End') return plain ? '5 0 7 0' : minor ? '5:13 0:m9 7:7 0:m9' : '2:m7 7:13 0:maj7 0:maj7';
    if (label === 'B') {
      if (plain) return s === BLUEGRASS ? '5 5 0 0 5 0 7 7' : '5 7 0 0 5 5 7 7';
      if (minor) return jazz ? '3:maj7 3:maj7 2:m7 5:13 8:maj7 5:m7 7:7 7:7' : '3:maj7 5:13 0:m7 0:m7 3:maj7 5:13 7:7 7:7';
      return jazz ? '4:m7 9:7 2:m7 7:13 4:m7 9:7 2:m7 7:7' : '5:maj7 5:maj7 4:m7 9:m7 2:m7 2:m7 7:7 7:7';
    }
    if (label === 'C') return plain ? '7 5 0 0 5 7 0 0' : minor ? '5:m7 3:maj7 0:m9 0:m9 8:maj7 7:7 0:m9 0:m9' : '9:m7 4:m7 5:maj7 0:maj7 2:m7 7:13 0:maj7 0:maj7';
    return home;
  }
  // One chord a bar, as long as the section is played: 4 bars at the edges, 8 or 12 inside.
  function phrase(genre, form, label) {
    var s = STYLES.indexOf(genre);
    if (s < 0 || !FORMS[form]) throw new Error('band-players: unknown genre or progression');
    var p = pattern(phraseText(s, form, label)), edge = label === 'In' || label === 'End' || label === 'Drop';
    var bars = edge ? 4 : p.length === 12 ? 12 : 8, out = [];
    for (var b = 0; b < bars; b++) out.push(p[b % p.length]);
    return out;
  }

  /* ---- the style players ----
   * Steps are sixteenths, 0 to 15. */
  var SWING = [0.09, 0, 0, 0.025, 0.06, 0.2, 0.04, 0.08, 0, 0.02, 0]; // how late an odd step sits
  var COMP_VOICE = [2, 11, 8, 12, 12, 2, 12, 2, 11, 9, 12];
  var TRADE = [ // who leads in, who answers, the added pulse, the fill
    { lanes: [0, 1], pulse: [2, 5, 11, 14], fill: [10, 12, 14, 15] },
    { lanes: [1, 0], pulse: [2, 6, 10, 14], fill: [10, 14] },
    { lanes: [2, 3], pulse: [0, 6, 8, 12], fill: [12, 14] },
    { lanes: [0, 1], pulse: [1, 3, 6, 9, 11, 14], fill: [7, 10, 13, 15] },
    { lanes: [1, 0], pulse: [0, 6, 10, 14], fill: [8, 10, 12, 14, 15] },
    { lanes: [1, 0], pulse: [1, 7, 11], fill: [11, 14] },
    { lanes: [1, 0], pulse: [2, 6, 10, 14], fill: [12, 14, 15] },
    { lanes: [2, 3], pulse: [0, 7, 12], fill: [12, 14] },
    { lanes: [3, 2], pulse: [0, 3, 6, 10, 13], fill: [10, 13, 15] },
    { lanes: [2, 3], pulse: [0, 4, 8, 12], fill: [10, 12, 14] },
    { lanes: [1, 3], pulse: [0, 4, 8, 12], fill: [10, 12, 14] }
  ];
  // Pop and Rock take their drums and bass from a style above (base), and have
  // their own keys and guitar: songPart. level: how loud the guitar lane is.
  var SONG_STYLES = {
    Pop: { base: SMOOTH, bass: 0, keys: 2, level: 0.049 },
    Rock: { base: JAM, bass: 1, keys: 3, level: 0.043 }
  };
  function styleOf(genre) { return SONG_STYLES[genre] ? SONG_STYLES[genre].base : STYLES.indexOf(genre); }
  var THINNED_LANE = [3, 2, 3, 2, 3, 2, 2, 3, 2, 2, 2]; // the lane that makes room for a soloist
  function patchOf(s) { return [6, 5, 5, 7, 6, 6, 6, 6, 5, 5, 7][s]; }

  // One pass over the block, with one chord a bar.
  function playBars(o, s, C, nextRoots) {
    var seed = o.seed + o.salt, feel = o.feel, step = 15 / o.bpm, E = [], bars = C.length;
    function rand() { seed = Math.imul(seed, 1664525) + 1013904223 >>> 0; return seed / 4294967296; }
    function pick(a) { return a[Math.floor(rand() * a.length)]; }
    for (var b = 0; b < bars; b++) bar(b);
    return E;

    function bar(b) {
      var c = C[b], r = c.r, notes = c.notes, next = nextRoots[b];
      var fill = b % 4 === 3, odd = b % 2, hot = o.lift && b >= bars / 2, turn = (b + o.at) % 4;
      var drift = (rand() - 0.5) * 0.006 * feel, sw = SWING[s] * feel;
      function hit(i, k, n, v, d, lag, lane, slide) {
        var timing = s === JAZZ || s === BLUES ? (k % 4 === 2 ? 0.66 : 0) : k % 2 ? sw : 0;
        var t = (b * 16 + k + timing) * step + drift + (lag || 0) + (rand() - 0.5) * 0.006 * feel;
        E.push([i, t, n, v * (0.945 + rand() * 0.11) * (hot ? 1.04 : 1), d, i === 0 ? 0 : lane, slide || 0, rand()]);
      }
      function drum(n, ks, v, d, lag) {
        for (var j = 0; j < ks.length; j++) hit(0, ks[j], n, v * (n === 42 && ks[j] % 4 ? 0.66 : 1), d == null ? 0.33 : d, lag);
      }

      /* drums */
      var kick = [[0, 6, 10], [0, 8], [], [0, 3, 6, 11], [0, 6, 8, 14], [0, 7, 11], [8], [0, 7, 10], [0, 6, 8, 14], [], [0, 8]][s];
      if (s === JAZZ_FUNK && odd) kick = [0, 3, 7, 10];
      if (s === FUNK) kick = odd ? [0, 5, 6, 10, 14] : [0, 3, 6, 11];
      if (s === JAM) kick = hot ? [0, 3, 6, 8, 10, 14] : [0, 6, 10];
      if (s === GROOVE) kick = odd ? [0, 6, 11] : [0, 7, 10];
      if (s === SMOOTH) kick = odd ? [0, 6, 11] : [0, 10];
      if (s === JAZZ_FUNK && b % 4 === 2) kick = [0, 5, 10];
      if (s === REGGAE && fill) drum(38, [14, 15], 0.16, 0.16);
      if (s === BLUEGRASS) drum(37, [4, 12], 0.16, 0.074);
      drum(36, kick, s === JAZZ ? 0.16 : s === BOSSA ? 0.39 : 0.72, 0.43);
      if (s === JAZZ) { drum(51, [0, 4, 6, 8, 12, 14], 0.224, 0.74); drum(44, [4, 12], 0.26); drum(38, [pick([2, 10, 14])], 0.17); }
      else if (s === BOSSA) { drum(37, odd ? [2, 5, 8, 12, 15] : [0, 3, 6, 10, 13], 0.38); drum(42, [0, 2, 4, 6, 8, 10, 12, 14], 0.115, 0.092); drum(70, [1, 5, 9, 13], 0.15); }
      else if (s === REGGAE) { drum(37, [8], 0.73); drum(42, [0, 4, 8, 12], 0.13); drum(46, [2, 10], 0.09, 0.2); }
      else if (s === FOLK) drum(70, [0, 2, 4, 6, 8, 10, 12, 14], 0.089);
      else if (s !== BLUEGRASS) {
        drum(38, s === GROOVE ? [8] : [4, 12], s === SMOOTH ? 0.41 : 0.56, 0.37, (s === GROOVE ? 0.026 : 0.012) * feel);
        if (s === JAZZ_FUNK || s === FUNK || s === JAM || s === GROOVE) drum(38, [pick([3, 7]), pick([9, 11])], 0.084, 0.13);
        for (var h = 0; h < 16; h += s === FUNK ? 1 : 2) drum(s === BLUES || s === JAM && hot ? 51 : 42, [h], h % 2 ? 0.062 : 0.172, s === BLUES ? 0.52 : 0.118);
        if (s === JAZZ_FUNK) drum(42, odd ? [1, 9, 11] : [5, 7, 13], 0.054, 0.057);
        if (odd && !fill) drum(46, [14], 0.089, 0.28);
        if (fill) { drum(38, [13], 0.126); drum(b % 8 === 7 ? 45 : 40, [14], 0.3); }
        if (b === 0 || b === 12) drum(49, [0], 0.129, 1.43);
      }

      /* bass: [step, note, sixteenths held]. A is the step into the next chord. */
      var F = r + c.fifth, O = r + 12, T = r + c.third, A = next > r ? next - 1 : next + 1, L = r >= 35 ? r - 12 + c.fifth : F;
      var walk = next > r ? next - 2 : next + 2;
      var line = bassLine();
      for (var j = 0; j < line.length; j++) {
        var k = line[j][0], n = line[j][1], d = line[j][2], ghost = d < 0.5;
        var slide = n === A && d > 1 && rand() < 0.65 ? Math.sign(next - A) * 0.82 : 0;
        hit(patchOf(s), k, n, ghost ? 0.121 : k === 0 ? 0.49 : n === O ? 0.318 : n === A ? 0.295 : 0.41, d * step * (0.955 + rand() * 0.048), (s === REGGAE ? 0.018 : 0.005) * feel, 1, slide);
      }

      /* keys */
      var comp = [
        [[0, 7, 10], [2, 6, 13], [0, 5, 11], [2, 8]],
        [[2, 10], [6, 12], [0, 10, 14], [4, 8]],
        [[], [], [], []],
        [[0, 10], [2, 9, 14], [3, 6, 11], [0, 7]],
        [[0], [2, 10], [0, 8], [0, 10]],
        [[1, 11], [0, 7, 13], [1, 10], [0, 6]],
        [[1, 3, 5, 7, 9, 11, 13, 15], [3, 5, 9, 11, 15], [1, 3, 7, 9, 11, 15], [3, 7, 11]],
        [[0, 10], [0, 7, 12], [0, 9], [0, 6, 11]],
        [[0, 6, 12], [2, 8, 14], [0, 6, 10], [2, 8]],
        [[], [], [], []],
        [[4, 12], [0, 10], [4, 10, 12], [0, 6]]
      ][s][turn];
      var stack = notes.slice();
      if (stack.length > 3 && stack[3] - stack[0] < 9 && stack[0] < 57) stack.push(stack.shift() + 12);
      comp.forEach(function (k) {
        if (fill && k > 12) return;
        var held = (s === JAM || s === GROOVE || s === SMOOTH) && k <= 2;
        var len = [k === 0 ? 4.6 : 1.43, k === 0 ? 3.5 : 1.64, 1, 0.87, held ? 9 : 4.7, held ? 5.4 : 2.25, 0.72, held ? 6.4 : 3, 2.21, 1, 3.6][s];
        var chord = k > 0 && stack.length > 3 ? stack.filter(function (n, h) { return h !== ((turn + k) % 2 ? 1 : 0); }) : stack;
        if (s === REGGAE) chord = k % 4 === 1 ? stack.slice(0, 2) : stack.slice(-2);
        var dyn = (k === 0 || s === REGGAE && k % 4 === 3 ? 1 : 0.77) * (held ? 1.04 : 1);
        chord.forEach(function (n, h) {
          hit(COMP_VOICE[s], k, n, 0.11 * dyn * (h === chord.length - 1 ? 1.1 : 0.89), Math.min(len, 16 - k) * step * (0.92 + 0.07 * rand()), (s === GROOVE ? 0.023 : 0.006) + h * (held ? 0.011 : 0.004), 2);
        });
      });

      /* guitar, and the banjo or picked guitar that plays the keys lane */
      var high = notes.slice(-3), tri = [r + 24, T + 24, F + 24];
      function strum(i, k, ns, v, d) {
        (k % 4 === 2 ? ns.slice().reverse() : ns).forEach(function (n, h) {
          hit(i, k, n, v * (0.88 + 0.1 * h), d * step, h * (s === FUNK ? 0.003 : 0.009) - 0.005, 3);
        });
      }
      if (s === BLUEGRASS || s === FOLK) {
        var roll = s === BLUEGRASS ? [[0, 1, 2, 0, 2, 1, 0, 2], [2, 1, 0, 2, 0, 1, 2, 1], [0, 2, 1, 0, 1, 2, 0, 1], [0, 1, 2, 1, 2, 0, 1, 2]][turn] : odd ? [2, 1, 0, 1] : [0, 2, 1, 2];
        var q = s === BLUEGRASS ? 2 : 4;
        roll.forEach(function (h, j) { hit(s === BLUEGRASS ? 9 : 8, j * q, tri[h] + (h === 0 && s === BLUEGRASS ? 12 : 0), s === BLUEGRASS ? 0.185 : 0.15, step * q * 1.45, 0.003, 2); });
        (s === BLUEGRASS ? [4, 12] : [0, 6, 8, 12, 14]).forEach(function (k) { strum(8, k, tri, s === BLUEGRASS ? 0.22 : 0.115, s === BLUEGRASS ? 1.7 : 3.65); });
      } else if (s === BLUES) {
        for (var g = 0; g < 16; g += 2) strum(13, g, [r + 12, F + 12 + (g % 8 >= 4 ? 2 : 0)], 0.115, g % 4 ? 0.98 : 2.35);
      } else {
        var chops = {
          0: odd ? [3, 10, 15] : [2, 5, 12, 14], 1: [0, 4, 8, 12], 3: odd ? [1, 2, 4, 7, 10, 13, 15] : [1, 3, 5, 7, 9, 11, 14],
          4: hot ? [2, 6, 9, 13] : [6, 14], 5: odd ? [4, 14] : [6, 13], 6: [2, 6, 10, 14], 7: odd ? [4, 11] : [6, 13],
          8: odd ? [2, 5, 8, 12, 15] : [0, 3, 6, 10, 13]
        }[s];
        chops.forEach(function (k) {
          if (fill && k > 12) return;
          var muted = s === FUNK && k % 4 !== 2 || s === JAZZ_FUNK && k % 2;
          strum(s === BOSSA ? 10 : muted ? 4 : 3, k, high, (s === REGGAE ? 0.245 : s === BOSSA ? 0.174 : 0.15) * (muted && k % 4 === 1 ? 0.57 : 1),
            s === REGGAE ? 0.73 : s === BOSSA ? 2.3 : muted ? 0.55 : s === SMOOTH ? 3 : 0.99);
        });
      }

      function bassLine() {
        var line;
        switch (s) {
          case JAZZ_FUNK:
            line = odd ? [[0, r, 2.6], [3, F, 1.36], [7, O, 0.76], [10, r, 3], [14, A, 1.75]]
              : [[0, r, 4.8], [6, F, 0.98], [7, O, 1.62], [10, r, 2.55], [13, T, 1.23], [15, A, 0.79]];
            if (turn === 1) line = [[0, r, 2.9], [3, F, 1.24], [6, r, 0.43], [7, O, 1.21], [10, r, 2.3], [14, A, 1.84]];
            if (b % 4 === 2) line = [[0, r, 3.5], [5, T, 0.85], [6, F, 1.46], [10, r, 3.25], [14, A, 1.65]];
            break;
          case JAZZ:
            line = [[0, r, 3.88], [4, odd ? F : T, 3.8], [8, odd ? T : F, 3.86], [12, A, 3.9]];
            if (turn === 2) line = [[0, r, 3.8], [4, r + 2, 3.76], [8, T, 3.84], [12, A, 3.92]];
            if (fill) line = [[0, r, 3.85], [4, F, 3.8], [8, walk, 3.75], [12, A, 3.94]];
            if (turn === 1) line = [[0, r, 3.9], [4, T, 3.86], [8, F, 3.9], [12, A, 3.94]];
            break;
          case FOLK:
            line = [[0, r, 5.4], [8, L, 5.3]];
            if (fill) line = [[0, r, 5.7], [8, L, 3.2], [12, walk, 1.77], [14, A, 1.83]];
            if (odd && !fill) line = [[0, r, 6.2], [8, L, 3.6], [12, T, 2.21]];
            break;
          case FUNK:
            line = odd ? [[0, r, 2.15], [3, O, 0.69], [5, r, 0.37], [6, F, 1.48], [10, r, 1.03], [11, O, 0.84], [13, T, 1.33]]
              : [[0, r, 1.83], [3, O, 0.82], [6, r, 1.2], [9, F, 0.77], [11, r, 1.7], [14, O, 0.85]];
            if (turn === 2) line = [[0, r, 1.3], [3, O, 0.87], [6, T, 1.52], [9, F, 1.28], [11, r, 2.4], [15, O, 0.7]];
            break;
          case JAM:
            line = [[0, r, 4.6], [6, F, 1.72], [8, O, 3.1], [14, A, 1.9]];
            if (hot) line = [[0, r, 3.8], [4, T, 1.61], [6, F, 1.68], [8, O, 3.4], [12, F, 1.62], [14, A, 1.78]];
            if (turn === 2 && !hot) line = [[0, r, 6.3], [8, T, 2], [10, F, 2.28], [14, A, 1.82]];
            break;
          case GROOVE:
            line = odd ? [[0, r, 5.35], [6, T, 1.31], [9, L, 2.5], [13, r, 2.75]] : [[0, r, 5.8], [7, L, 1.45], [10, r, 3.75]];
            break;
          case REGGAE:
            line = odd ? [[0, r, 4.2], [6, T, 1.55], [9, F, 1.65], [11, r, 4.35]] : [[2, r, 5.38], [9, L, 1.3], [11, r, 2.85]];
            if (fill) line = [[0, r, 6.1], [7, F, 1.65], [10, T, 1.58], [12, r, 1.63]];
            break;
          case SMOOTH:
            line = odd ? [[0, r, 7.6], [8, T, 2.41], [11, F, 2.19], [14, A, 1.73]] : [[0, r, 7.1], [10, F, 2.43], [14, A, 1.8]];
            break;
          case BOSSA:
            line = odd ? [[0, r, 5.83], [6, L, 1.6], [8, L, 4.97], [14, next, 1.8]] : [[0, r, 5.5], [6, L, 1.66], [8, L, 5.5], [14, r, 1.75]];
            if (fill) line = [[0, r, 5.8], [6, L, 1.62], [8, L, 4.83], [14, next, 1.85]];
            break;
          case BLUEGRASS:
            line = [[0, r, 5.4], [8, L, 5.3]];
            if (fill) line = [[0, r, 5.6], [8, L, 3.67], [12, walk, 1.7], [14, A, 1.68]];
            break;
          default: // Blues
            line = [[0, r, 3.7], [4, T, 3.7], [8, F, 3.7], [12, odd ? r + 10 : r + 9, 3.65]];
            if (b % 12 === 11) line = [[0, r, 3.62], [4, F, 3.55], [8, walk, 3.52], [12, A, 3.58]];
            if (turn === 2) line = [[0, r, 3.6], [4, r + 2, 3.5], [8, T, 3.8], [12, F, 3.58]];
        }
        if (fill && (s === JAZZ_FUNK || s === FUNK || s === JAM)) line = line.filter(function (x) { return x[0] < 12; });
        if (!odd && (s === JAZZ_FUNK || s === FUNK)) { if (s === JAZZ_FUNK) line[0][2] = 3.68; line.push([4, r, 0.38]); }
        if (o.bridge && odd && !fill) {
          if (s === JAZZ) line = [[0, r, 3.8], [4, F, 3.8], [8, walk, 3.8], [12, A, 3.8]];
          if (s === SMOOTH) line = [[0, r, 6.6], [7, F, 2.5], [10, T, 2.8], [14, A, 1.6]];
          if (s === REGGAE) line = [[2, r, 5.3], [8, F, 1.4], [11, O, 3.6]];
          if (s === FUNK) line = [[0, r, 2.4], [3, O, 0.72], [7, F, 0.9], [10, r, 1.5], [13, T, 0.96], [15, A, 0.82]];
          if (s === JAZZ_FUNK) line = [[0, r, 3.6], [5, F, 1.55], [8, O, 2.55], [11, T, 1.7], [14, A, 1.68]];
          if (s === JAM) line = [[0, r, 5.2], [6, T, 1.6], [8, F, 3.4], [12, O, 2.3]];
        }
        return line;
      }
    }
  }

  // Where a bar holds two or more chords, each chord's stretch is taken from a
  // pass that had that chord for the whole bar, so the groove never breaks.
  function splitBars(o, s, chords, nextRoots) {
    var most = chords.reduce(function (n, x) { return Math.max(n, x.length); }, 1);
    function pass(i) { return playBars(o, s, chords.map(function (x) { return x[Math.min(i, x.length - 1)].c; }), nextRoots); }
    var E = pass(0);
    if (most === 1) return E;
    var step = 15 / o.bpm, out = E.filter(function (e) { return e[5] === 0; }), sound = [];
    for (var i = 0; i < most; i++) {
      (i ? pass(i) : E).forEach(function (e) {
        if (e[5] === 0) return;
        var pos = e[1] / step + 0.3, b = Math.max(0, Math.min(chords.length - 1, Math.floor(pos / 16))), x = chords[b];
        if (i >= x.length) return;
        var from = x[i].step, to = i + 1 < x.length ? x[i + 1].step : 16, k = Math.floor(pos - b * 16);
        if (k < from && !(i === 0 && k < 0) || k >= to) return;
        // Nothing rings into the next chord.
        if (i + 1 < x.length) e[4] = Math.min(e[4], Math.max(0.03, (b * 16 + to) * step - e[1]));
        out.push(e); sound[b * 8 + i * 2 + (e[5] === 1 ? 0 : 1)] = true;
      });
    }
    // A chord nobody happened to play is still heard: its root, and its notes.
    chords.forEach(function (x, b) {
      if (x.length < 2) return;
      x.forEach(function (ch, i) {
        var t = (b * 16 + ch.step) * step, d = ((i + 1 < x.length ? x[i + 1].step : 16) - ch.step) * step * 0.9;
        if (!sound[b * 8 + i * 2]) out.push([patchOf(s), t, ch.c.r, 0.41, d, 1, 0, 0.5]);
        if (!sound[b * 8 + i * 2 + 1]) ch.c.notes.forEach(function (n, h) { out.push([COMP_VOICE[s], t + h * 0.006, n, 0.1, d, 2, 0, 0.5]); });
      });
    });
    return out;
  }

  // Thin and re-orchestrate what the style players did, for the place this block
  // has in the song. The pocket is left alone.
  function orchestrate(part, o, s) {
    var bar = 240 / o.bpm, step = bar / 16, last = part.bars - 1, cycle = o.at % 4, acoustic = s === BLUEGRASS || s === FOLK;
    var lead = TRADE[s].lanes[0], answer = TRADE[s].lanes[1], quiet = s === JAZZ || s === SMOOTH || s === BOSSA, pulse = THINNED_LANE[s];
    part.E = part.E.filter(function (e) {
      var lane = e[5], b = Math.max(0, Math.min(last, Math.floor((e[1] + 0.024) / bar))), k = Math.round((e[1] - b * bar) / step);
      e[1] = Math.max(0, e[1]);
      if (o.closing && b === last) return false;
      if (!o.intro && !o.closing && !o.drop) {
        if (o.take === 'space' && lane === pulse && b % 4 === 1 && k >= 6) return false;
        if (o.take === 'reply' && lane === 2 && b % 2 === 0 && k > 4) return false;
        if (o.take === 'answer' && lane === 3 && b % 2 === 1 && k < 8) return false;
        if (o.take === 'drop' && lane > 1 && b === last - 1) return false;
        if (o.take === 'drive' && lane === 0 && k % 4 !== 0) e[3] *= 1.16;
        if (o.take === 'drive' && lane === 1 && k === 0) e[3] *= 1.13;
      }
      if (o.middle && !o.bridge && lane === pulse && b % 4 < 2) return false;
      if (o.drop && lane === 0 && e[2] === 42 && k % 4 !== 0) return false;
      if (o.lift && s === BLUEGRASS && lane === 2 && b % 2 && k === 14) e[4] *= 0.56;
      if (o.bridge && s === REGGAE && lane === 2 && b % 2 === 0 && k % 4 === 1) return false;
      if (o.bridge && s === BOSSA && lane === 2 && b % 2 === 0 && k > 8) return false;
      if (o.bridge && s === JAZZ && lane === 3 && b % 2 === 0) return false;
      if (o.bridge && s === FUNK && lane === 3 && k % 4 === 3) return false;
      if (o.intro && b < 2 && lane !== lead && lane !== answer) return false;
      if (o.intro && b === 2 && lane === 3 && !acoustic) return false;
      if (o.drop) {
        if (s === REGGAE && lane > 1 && !(lane === 3 && b % 2 === 1 && k === 10)) return false;
        if (acoustic && lane === 2 && b < last) return false;
        if (!acoustic && lane > 1 && b < last) return false;
        if (lane === 0 && (e[2] === 45 || e[2] === 49 || e[2] === 46)) return false;
      }
      if (lane === 0 && e[2] === 49 && !o.lift && !o.bridge) return false;
      if (lane === 0 && b === last && k >= 12 && (e[2] === 38 || e[2] === 40 || e[2] === 45) && s !== REGGAE) return false;
      if (o.bridge && lane === 2 && b % 2 === 0 && !acoustic && e[2] < 57) e[2] += 12;
      if (!o.lift && !o.intro && !o.closing && !o.drop) {
        if (cycle === 1 && lane === 3 && b < 2 && !acoustic && s !== REGGAE && s !== BOSSA) return false;
        if (cycle === 2 && lane === 2 && b % 4 === 2 && !acoustic) return false;
        if (cycle === 3 && lane === 2 && s === BLUEGRASS && b % 4 === 3 && k >= 8) return false;
      }
      if (lane === 1 && b === last && k >= 13 && !o.closing) return false;
      if (lane === 0 && e[2] === 42 && o.lift && (s === JAZZ_FUNK || s === JAM || s === BLUES) && b >= 4 && k % 4 === 0) e[2] = 51;
      if (o.closing && b === last - 1 && k > 11) return false;
      return true;
    });
    function add(i, t, p, v, d, lane) { part.E.push([i, Math.max(0, t), p, v, d, lane, 0, 0.38]); }
    var c = part.C[last], at = last * bar;
    if (o.closing) {
      add(patchOf(s), at, c.r, 0.48, bar * 0.72, 1);
      if (!acoustic) { add(0, at, 36, 0.52, 0.32, 0); add(0, at, quiet ? 51 : 49, 0.17, Math.min(1.6, bar * 0.86), 0); }
      (acoustic ? [c.r + 24, c.r + 24 + c.third, c.r + 24 + c.fifth] : c.notes).forEach(function (p, j) {
        add(COMP_VOICE[s], at + j * 0.009, p, 0.11, bar * 0.72, 2);
        add(acoustic ? 8 : s === BOSSA ? 10 : 3, at + j * 0.013, p, 0.13, bar * 0.68, 3);
      });
    } else {
      if (!o.drop || acoustic) add(patchOf(s), at + step * 14, rootOf(o.target) + (s === BOSSA ? 0 : s === BLUEGRASS ? -2 : -1), 0.31, step * 1.78, 1);
      TRADE[s].fill.forEach(function (k) {
        if (acoustic) add(s === BLUEGRASS ? 9 : 8, at + k * step, c.r + 24 + (k === 14 ? 2 : 0), 0.14, step * 1.3, 2);
        else add(0, at + (k + ((s === JAZZ || s === BLUES) && k % 4 === 2 ? 0.65 : 0)) * step, s === BOSSA || s === REGGAE ? 37 : k >= 14 && !quiet ? 45 : 38, quiet ? 0.13 : 0.21, 0.115, 0);
      });
      if (o.bridge || o.lift) for (var b = 1; b < last; b += 2) {
        var k = TRADE[s].pulse[(cycle + b) % TRADE[s].pulse.length];
        if (acoustic) continue;
        if (quiet) add(0, b * bar + k * step, s === BOSSA ? 70 : 51, 0.095, 0.25, 0);
        else if (s !== REGGAE) add(0, b * bar + k * step, s === FUNK ? 42 : 36, 0.24, 0.15, 0);
      }
    }
    part.E.forEach(function (e) { e[4] = Math.min(e[4], Math.max(0.001, part.seconds - e[1] - 0.003)); });
  }

  /* ---- Pop and Rock ----
   * The source's players answer a slow vamp from behind the beat, which hides the
   * changes of a plain four-chord song. Here every chord is struck on its own
   * beat by both hands, and the guitar plays whole chords. */
  var OPEN = [40, 45, 50, 55, 59, 64]; // the open strings, low to high
  var shapes = {};
  // A chord as a hand holds it in the first five frets: root at the bottom, one note
  // a string. Of every way to hold it, the one that says most of
  // the chord: third, then sixth or seventh, then the color it is named for, then the
  // fifth, which counts for more when it is not a perfect one.
  function guitarShape(c) {
    var key = c.pc + ' ' + c.q, best = null;
    if (shapes[key]) return shapes[key];
    var worth = {};
    worth[c.pc] = 0; worth[(c.pc + c.fifth) % 12] = c.fifth === 7 ? 16 : 70; worth[(c.pc + c.third) % 12] = 200;
    c.notes.forEach(function (n) {
      var up = (n - c.pc + 120) % 12;
      if (c.q === '13' && up === 9 || up === 2 && /9/.test(c.q)) worth[n % 12] = 80;
      else if (up > 8) worth[n % 12] = 120;
    });
    function hold(string, shape, score) {
      if (string === OPEN.length) {
        if (!best || score > best.score) best = { score: score, shape: shape };
        return;
      }
      hold(string + 1, shape, score - (shape.length ? 15 : 0)); // a string left out
      for (var f = 0; f < 6; f++) {
        var n = OPEN[string] + f, pc = n % 12;
        if (worth[pc] == null || (shape.length ? n <= shape[shape.length - 1] : pc !== c.pc)) continue;
        var twice = shape.some(function (x) { return x % 12 === pc; });
        var open = shape.length === 1 && (pc === c.pc || pc === (c.pc + c.fifth) % 12) ? 12 : 0;
        hold(string + 1, shape.concat(n), score + 10 + open + (twice ? (pc === c.pc ? 0 : -4) : worth[pc]) - (f === 5 ? 14 : f * 0.1)); // the fifth fret only when it earns its reach
      }
    }
    hold(0, [], 0);
    return shapes[key] = best.shape;
  }
  // Steps and how hard: a whole number of eighths apart, so the strumming hand never stops.
  var STRUMS = {
    Pop: { soft: [[0, 1], [6, 0.56], [8, 0.82], [12, 0.66], [14, 0.5]], full: [[0, 1], [4, 0.74], [6, 0.56], [8, 0.9], [10, 0.56], [12, 0.78], [14, 0.56]] },
    Rock: { soft: [[0, 1], [2, 0.62], [4, 0.76], [6, 0.62], [8, 0.9], [10, 0.62], [12, 0.76], [14, 0.62]], full: [[0, 1], [4, 0.8], [6, 0.66], [8, 0.95], [12, 0.84], [14, 0.66]] }
  };
  function songPart(part, o, chords) {
    var rock = o.genre === 'Rock', step = 15 / o.bpm, last = chords.length - 1, big = o.lift || o.bridge;
    var seed = (o.seed + o.salt) >>> 0;
    function rand() { seed = Math.imul(seed, 1664525) + 1013904223 >>> 0; return seed / 4294967296; }
    part.E = part.E.filter(function (e) { return e[5] < 2; });
    function play(i, lane, t, n, v, d) {
      t = Math.max(0, t + (rand() - 0.5) * 0.006 * o.feel);
      part.E.push([i, t, n, v * (0.95 + rand() * 0.1), Math.max(0.03, Math.min(d, part.seconds - t - 0.003)), lane, 0, rand()]);
    }
    // Where each arrangement leaves room, as orchestrate() does for the other styles.
    function rests(lane, b, k) {
      if (o.intro || o.closing || o.drop) return false;
      return o.take === 'space' && lane === 3 && b % 4 === 1 && k >= 6 || o.take === 'reply' && lane === 2 && b % 2 === 0
        || o.take === 'answer' && lane === 3 && b % 2 === 1 && k < 8 || o.take === 'drop' && b === last - 1;
    }
    chords.forEach(function (bar, b) {
      var end = o.closing && b === last, starts = bar.map(function (x) { return x.step; });
      function chordAt(k) { return bar.filter(function (x) { return x.step <= k; }).pop() || bar[0]; }
      function until(k) { return starts.filter(function (x) { return x > k; })[0] || 16; }
      // A chord that comes in where nothing was going to be played is played there.
      function strokes(list, lane) {
        var out = end || o.drop ? [] : list.filter(function (x) { return !rests(lane, b, x[0]); });
        starts.forEach(function (k) { var at = out.filter(function (x) { return x[0] === k; })[0]; if (at) at = out.splice(out.indexOf(at), 1)[0]; out.push([k, at ? Math.max(0.9, at[1]) : 0.9]); });
        return out.sort(function (x, y) { return x[0] - y[0]; });
      }

      var hits = strokes(STRUMS[o.genre][big ? 'full' : 'soft'], 3);
      hits.forEach(function (x, j) {
        var k = x[0], c = chordAt(k).c, next = j + 1 < hits.length ? hits[j + 1][0] : 16, up = k % 4 === 2, t = (b * 16 + k) * step;
        // Verse eighths in Rock are short: root and fifth, driven. Everything else rings to the next stroke.
        var short = rock && !big && !end && !o.drop && starts.indexOf(k) < 0;
        var shape = rock ? [c.r + 12, c.r + 12 + c.fifth, c.r + 24] : guitarShape(c), d = (next - k) * step * (short ? 0.55 : 1) + 0.02;
        if (up && !rock) shape = shape.slice(-4).reverse();
        shape.forEach(function (n, h) { // each string starts a touch later, and all stop together
          var late = h * (rock ? 0.004 : up ? 0.007 : 0.011) - 0.006;
          play(rock ? 13 : 8, 3, t + late, n, 0.15 * x[1] * (up ? 0.9 : 1), d - late);
        });
      });

      if (o.intro && b < 2 && chords.length > 2) return; // the guitar opens alone
      var comp = rock ? (big || o.take === 'reply' && b % 2 ? [[0, 1], [8, 0.9]] : [[0, 1]]) : big ? [[0, 1], [4, 0.72], [8, 0.86], [12, 0.72]] : [[0, 1], [8, 0.76]];
      var list = strokes(comp, 2);
      list.forEach(function (x, j) {
        var k = x[0], c = chordAt(k).c, next = Math.min(until(k), j + 1 < list.length ? list[j + 1][0] : 16), notes = c.notes.slice(-4);
        if (!rock && k % 8 === 0) notes = [c.r + 12].concat(notes); // the left hand
        notes.forEach(function (n, h) { play(rock ? 12 : 2, 2, (b * 16 + k) * step + h * 0.003, n, 0.12 * x[1], (next - k) * step * 0.96); });
      });
    });
  }

  // In a bar with two or more chords the style's own accents can miss a change, or
  // a take can thin it out. Each chord is then struck where it starts. Reggae keeps
  // its skank: the bass says where the chord is.
  function landChords(part, o, s, chords) {
    var step = 15 / o.bpm;
    chords.forEach(function (bar, b) {
      if (bar.length < 2 || o.intro && b < 2) return;
      bar.forEach(function (x, i) {
        var t = (b * 16 + x.step) * step, to = (b * 16 + (i + 1 < bar.length ? bar[i + 1].step : 16)) * step;
        function heard(lanes) { return part.E.some(function (e) { return lanes.indexOf(e[5]) >= 0 && e[1] > t - 0.045 && e[1] < t + 0.06; }); }
        function free(lane) { return part.E.reduce(function (m, e) { return e[5] === lane && e[1] >= t + 0.06 ? Math.min(m, e[1]) : m; }, to) - t; }
        function trim(lane) { part.E.forEach(function (e) { if (e[5] === lane && e[1] < t && e[1] + e[4] > t) e[4] = Math.max(0.03, t - e[1]); }); }
        if (!heard([1])) { var room = free(1); trim(1); part.E.push([patchOf(s), t, x.c.r, 0.41, room * 0.95, 1, 0, 0.5]); }
        if (s === REGGAE || o.drop || heard([2, 3])) return;
        var lane = s === BLUEGRASS || s === BLUES ? 3 : 2, d = free(lane) * 0.95;
        if (lane === 3) [x.c.r + 24, x.c.r + 24 + x.c.third, x.c.r + 24 + x.c.fifth].forEach(function (n, h) { part.E.push([s === BLUES ? 13 : 8, t + h * 0.006, n, 0.16, d, 3, 0, 0.5]); });
        else x.c.notes.forEach(function (n, h) { part.E.push([COMP_VOICE[s], t + h * 0.004, n, 0.1, d, 2, 0, 0.5]); });
      });
    });
  }

  function arrange(o) {
    var s = styleOf(o.genre);
    if (s < 0) throw new Error('band-players: unknown genre ' + o.genre);
    if (!o.bars.length) throw new Error('band-players: an empty block');
    var chords = o.bars.map(function (bar) { return bar.map(function (c) { return { step: c.step || 0, c: chordFor(c.pc, c.q) }; }); });
    var nextRoots = chords.map(function (x, b) { return b + 1 < chords.length ? chords[b + 1][0].c.r : rootOf(o.target); });
    var part = { E: splitBars(o, s, chords, nextRoots), bars: chords.length, C: chords.map(function (x) { return x[x.length - 1].c; }), seconds: chords.length * 16 * (15 / o.bpm) };
    orchestrate(part, o, s);
    if (SONG_STYLES[o.genre]) songPart(part, o, chords);
    if (chords.some(function (x) { return x.length > 1; })) landChords(part, o, s, chords);
    return part;
  }

  /* ---- the audio ---- */
  function create(sample) {
    var waves = {}, waveOrder = [];
    function need(key) { var x = sample(key); if (!x) throw new Error('band-players: no sample ' + key); return x; }

    // The recording nearest a note, and how much faster to play it.
    function source(i, n) {
      var base = i === 0 ? n : i === 7 ? 24 : 44, span = i === 7 ? 2 : 4;
      var ref = base + span * Math.round((n - base) / span);
      if (i >= 8) ref = Math.max(44, ref);
      // A note outside the recorded range borrows the closest one that was recorded.
      for (var k = 0; i && k <= 12; k++) {
        if (sample(i + '_' + (ref + k * span))) { ref += k * span; break; }
        if (sample(i + '_' + (ref - k * span))) { ref -= k * span; break; }
      }
      return [i + '_' + ref, Math.pow(2, (n - ref) / 12)];
    }
    var DRUM_LEVEL = [0.94, 1.25, 2, 0.74, 0.72, 0.93, 1.14, 0.81, 0.91, 1, 1];

    // Every lane but the bass, one sample a note. A tail past the end of the block
    // comes round to its start.
    function tracks(a, s, wantKeys) {
      var N = Math.round(a.seconds * RATE), out = [new Float32Array(N), null, wantKeys ? new Float32Array(N) : null, new Float32Array(N)];
      a.E.forEach(function (e) {
        var i = e[0], t = e[1], n = e[2], v = e[3], d = e[4], lane = e[5], u = e[7], key, rate, base, j;
        if (!out[lane]) return;
        if (lane === 0) {
          var id = { 36: 'kick', 38: v < 0.23 ? 'ghost' : 'snare', 40: 'snare', 42: 'hat', 46: 'open' }[n];
          if (id) { key = id + (u < 0.5 ? 1 : 2); rate = 1 + (u - 0.5) * 0.024; v *= n === 42 ? 1.2 : n === 36 ? 0.94 : 1.05; }
        }
        if (i === 8) { base = Math.min(72, Math.max(48, 6 * Math.round(n / 6))); key = 'a' + base; rate = Math.pow(2, (n - base) / 12); }
        if (lane === 3 && (i === 3 || i === 4 || i === 13)) {
          base = Math.min(75, Math.max(42, 3 * Math.round(n / 3)));
          key = 'g' + base; rate = Math.pow(2, (n - base) / 12);
          if (i === 4) d = Math.min(0.083, d);
          if (i === 3 && s === JAZZ) d = Math.min(0.139, d);
          // The sound of the fingers coming off the strings.
          var tail = need(n < 59 ? 'cuta3' : n < 64 ? 'cutc4' : 'cutgb4'), end = N + Math.round((t + d) * RATE);
          for (j = 0; j < tail.length; j++) out[3][(end + j) % N] += tail[j] * v * 0.074;
        }
        if (!key) { var z0 = source(i, n); key = z0[0]; rate = z0[1]; }
        var x = need(key), y = out[lane], st = Math.round(t * RATE) + N;
        var len = Math.min(Math.floor((x.length - 2) / rate), Math.floor(d * RATE)), fade = Math.min(len * 0.43, (i === 0 ? 0.018 : 0.034) * RATE), f = 0;
        var level = lane === 0 ? DRUM_LEVEL[s] : lane === 2 ? 1 : s === BOSSA ? 0.71 : 1.2;
        for (j = 0; j < len; j++) {
          var h = f | 0;
          if (h >= x.length - 1) break;
          var z = x[h] + (x[h + 1] - x[h]) * (f - h), env = Math.min(1, (len - j) / fade);
          f += rate;
          if (lane === 3) {
            if (i === 13) z = Math.tanh(z * 3.6) * 0.55;
            if (i === 4) z *= 0.92 / (1 + j * 0.0027);
            if (i === 8 || i === 10) z *= 1 + 0.085 * Math.sin(j * 0.00071 + u * 6);
          }
          y[(st + j) % N] += z * v * env * level;
        }
      });
      return out;
    }

    function bassSample(id, n, v, index) {
      if (id === 4) return source(7, n);
      var rub = id === 2, ghost = v < 0.18 && !rub;
      var kind = ghost ? 'dead' : rub ? 'rubma' : id === 1 ? 'blue' : id === 3 || v < 0.35 || index % 3 === 2 ? 'soft' : 'blk';
      var nodes = ghost ? [25, 31] : rub ? [24, 27, 31, 34, 38, 41, 45, 48, 52] : [id === 1 ? 23 : 25, 26, 28, 31, 33, 36, 39, 42, 45, 51];
      var base = nodes.reduce(function (p, q) { return Math.abs(q - n) < Math.abs(p - n) ? q : p; });
      if (rub) { if (base === 34) kind = 'rubpb'; else if (index % 2) kind = sample('rubmb_' + base) ? 'rubmb' : 'rubpb'; }
      return [kind + '_' + base, Math.pow(2, ((ghost ? base : n) - base) / 12)];
    }
    function bass(a, id) {
      if (id === 6) return soften(bass(a, 3), 0.072);
      var N = Math.round(a.seconds * RATE), y = new Float32Array(N), j;
      var seq = a.E.filter(function (e) { return e[5] === 1; }).sort(function (x, z) { return x[1] - z[1]; });
      var rub = id === 2, mute = id === 3, tone = { 0: 0.32, 1: 0.68, 2: 0.48, 3: 0.105, 4: 0.53 }[id];
      seq.forEach(function (e, idx) {
        var t = e[1], n = e[2], v = e[3], d = e[4], slide = e[6], u = e[7], after = seq[idx + 1];
        var until = (after ? after[1] : seq[0][1] + a.seconds) - t, got = bassSample(id, n, v, idx), key = got[0], rate = got[1];
        var x = (idx % 2 && /^soft_/.test(key) && sample('alt' + key.slice(5))) || need(key), st = N + Math.round(t * RATE), ghost = v < 0.18;
        if (!ghost && idx % 4 === 2 && Math.abs(n - (after ? after[2] : n)) === 1) slide = Math.sign(after[2] - n) * 0.78;
        var hold = Math.min(until + 0.012, d * (mute ? 0.72 : rub ? 1.06 : 1));
        var len = Math.min(Math.floor((x.length - 2) / rate), Math.floor(hold * RATE)), fade = Math.min(len * 0.47, (rub ? 0.11 : mute ? 0.06 : 0.042) * RATE);
        if (!rub && !ghost) {
          var rel = need('rel' + (n < 29 ? 26 : n < 34 ? 31 : n < 40 ? 36 : 42));
          for (j = 0; j < rel.length; j++) y[(st + len - 110 + j) % N] += rel[j] * v * (mute ? 0.042 : 0.074);
        }
        var f = 0, low = 0, body = 0, bright = tone * (0.85 + u * 0.25);
        for (j = 0; j < len; j++) {
          var h = f | 0;
          if (h >= x.length - 1) break;
          var z = x[h] + (x[h + 1] - x[h]) * (f - h), pluck = Math.max(0, 1 - j / 1150), bend = Math.max(0, 1 - (len - j) / Math.min(1250, len * 0.47));
          f += rate * (1 + (u - 0.5) * 0.001 + slide * 0.05946 * bend * bend + (id >= 4 ? 0.009 : 0) * pluck * pluck);
          low += (z - low) * (bright + 0.09 * pluck); body += (low - body) * 0.059;
          var env = Math.min(1, j / 24, (len - j) / fade) * (mute ? 1 / (1 + j * 0.00032) : 1);
          y[(st + j) % N] += Math.tanh(1.17 * low + 0.18 * body) * env * v * (ghost ? 1.55 : 1);
        }
      });
      return leveled(y, 0.089, 0.93);
    }

    function leveled(y, target, ceiling) {
      var sum = 0, pk = 0, j;
      for (j = 0; j < y.length; j++) { sum += y[j] * y[j]; pk = Math.max(pk, Math.abs(y[j])); }
      if (!pk) return y;
      var gain = Math.min(target / Math.sqrt(sum / y.length), (ceiling || 0.91) / pk);
      for (j = 0; j < y.length; j++) y[j] *= gain;
      return y;
    }
    function soften(y, cut) {
      for (var j = 0, v = 0; j < y.length; j++) { v += cut * (y[j] - v); y[j] = Math.tanh(v * 1.35); }
      return y;
    }

    // The electric keys and the organ are computed, one three-second wave a note.
    function keyWave(id, n, v) {
      var k = id + '_' + n + '_' + v;
      if (waves[k]) return waves[k];
      var y = new Float32Array(RATE * 3), omega = 2 * Math.PI * (440 * Math.pow(2, (n - 69) / 12)) / RATE;
      for (var j = 0; j < y.length; j++) {
        var t = j / RATE, x = j * omega, sig;
        if (id === 3) sig = 0.12 * Math.sin(0.5 * x) + 0.43 * Math.sin(x) + 0.28 * Math.sin(2 * x) + 0.14 * Math.sin(3 * x) + 0.063 * Math.sin(4 * x) + 0.047 * Math.sin(6 * x) + 0.18 * Math.exp(-13 * t) * Math.sin(3 * x);
        else {
          var hard = id === 1, thump = Math.exp(-t * 23), bite = (hard ? 1.9 : 0.53) * v;
          var m = bite * (0.55 * Math.exp(-5.3 * t) + 0.39 * thump + 0.06) * Math.sin(x * 2.002);
          var bell = Math.sin(4.013 * x + 0.3) * Math.exp(-t * 6.1) * (0.045 + bite * 0.077);
          var body = 0.67 * Math.sin(x + m) + 0.19 * Math.sin(1.0016 * x + 0.09) + 0.091 * Math.sin(2.001 * x) * Math.exp(-t * 4);
          sig = (body + bell + 0.08 * thump * Math.sin(x * 6.04)) * Math.exp(-t * (hard ? 1.94 : 1.16));
          if (hard) sig = 0.73 * Math.tanh(sig * 1.87);
        }
        y[j] = sig * Math.min(1, j / 91);
      }
      waves[k] = y; waveOrder.push(k);
      if (waveOrder.length > 48) delete waves[waveOrder.shift()];
      return y;
    }
    function keys(a, picked, id, s, E) {
      E = E || a.E;
      var j;
      if (id === 6) { // the piano answers chosen strokes over a soft bed
        var bed = keys(a, picked, s === FOLK ? 4 : 0, s), hits = E.filter(function (e) { return e[5] === 2; }).sort(function (x, z) { return x[1] - z[1]; });
        var last = -1, group = 0, index = 0, chosen = [];
        hits.forEach(function (e) {
          if (e[1] - last > 0.055) { last = e[1]; group++; index = 0; }
          var voice = index++;
          if (s === FOLK ? group % 4 === 2 || group % 4 === 0 : voice === 0 && group % 3 === 0) return;
          var x = e.slice();
          x[1] += s === FOLK ? 0.018 : 0.009;
          x[3] *= (group % 4 === 1 ? 1 : 0.79) * (voice === 1 ? 1.08 : 0.94);
          x[4] = Math.min(1.7, x[4] * (s === FOLK ? 1.45 : 1.12));
          chosen.push(x);
        });
        var grand = keys(a, picked, 2, s, chosen);
        for (j = 0; j < grand.length; j++) grand[j] = grand[j] * 0.88 + bed[j] * (s === FOLK ? 0.56 : 0.28);
        return leveled(grand, s === FOLK ? 0.041 : 0.048);
      }
      if (id === 5) return soften(keys(a, picked, 2, s, E), 0.115);
      if (id === 4) return leveled(picked.slice(), 0.042); // the picked guitar or banjo itself
      var N = Math.round(a.seconds * RATE), y = new Float32Array(N), piano = id === 2;
      E.forEach(function (e) {
        if (e[5] !== 2) return;
        var n = e[2], v = e[3], p = Math.min(81, Math.max(45, 3 * Math.round(n / 3))), rate = piano ? Math.pow(2, (n - p) / 12) : 1;
        var x = piano ? need('p' + p) : keyWave(id, n, v > 0.095 ? 1 : 0.65), st = N + Math.round(e[1] * RATE);
        var release = (id === 3 ? 0.035 : piano ? 0.18 : 0.114) * RATE, len = Math.floor(Math.min((x.length - 2) / rate, e[4] * RATE * 0.9 + release)), prev = 0;
        for (var j = 0; j < len; j++) {
          var f = j * rate, h = f | 0, raw = x[h] + (x[h + 1] - x[h]) * (f - h), env = Math.min(1, (len - j) / release);
          prev += (raw - prev) * (piano ? 0.32 + v * 2.8 : 1);
          y[(st + j) % N] += prev * v * env * env;
        }
      });
      if (id === 3 || id === 0) { // a slow turning speaker
        var organ = id === 3, phase = 2 * Math.PI * Math.round((organ ? 4.4 : 1.53) * a.seconds) / N, dry = y.slice();
        for (j = 0; j < N; j++) {
          var mod = Math.sin(j * phase);
          y[j] = dry[j] * (1 + 0.085 * mod) + dry[(N + j - (organ ? 28 : 287) - Math.round(mod * (organ ? 3 : 10))) % N] * (organ ? 0.15 : 0.22);
        }
      }
      return leveled(y, s === REGGAE ? 0.038 : 0.049);
    }

    // Left and right, with a small room of four early echoes.
    function stereo(x, i) {
      var N = x.length, pan = [0, 0, -0.32, 0.41][i], room = [0.049, 0, 0.085, 0.067][i];
      return [-1, 1].map(function (side) {
        var y = new Float32Array(N), gain = Math.sqrt(1 + pan * side), turns = Math.round(N / RATE * 3.7);
        // A block shorter than the longest echo still wraps: N is never that short in practice, but guard it.
        var a = ((-650 - side * 114) % N + N) % N, b = ((-1211 + side * 177) % N + N) % N, c = ((-2123 - side * 297) % N + N) % N, d = ((-3480 + side * 519) % N + N) % N;
        for (var j = 0; j < N; j++) {
          var mod = i === 2 ? 1 + 0.115 * side * Math.sin(2 * Math.PI * j * turns / N) : 1;
          y[j] = gain * x[j] * mod + room * (x[(j + a) % N] + 0.71 * x[(j + b) % N] + 0.5 * x[(j + c) % N] + 0.34 * x[(j + d) % N]);
        }
        return y;
      });
    }

    function render(o) {
      var s = styleOf(o.genre), a = arrange(o), mine = soundsFor(o.genre), own = SONG_STYLES[o.genre];
      var bassId = o.bass == null ? mine.bass : o.bass, keysId = s === BLUEGRASS ? 4 : o.keys == null ? mine.keys : o.keys;
      var raw = tracks(a, s, keysId === 4 || keysId === 6 && s === FOLK);
      var dry = [
        leveled(raw[0], s === FOLK ? 0.015 : s === BLUEGRASS ? 0.012 : s === JAZZ ? 0.056 : s === REGGAE ? 0.065 : 0.091),
        bass(a, bassId),
        keys(a, raw[2], keysId, s),
        leveled(raw[3], own ? own.level : s === FOLK || s === BOSSA || s === BLUEGRASS ? 0.049 : 0.034)
      ];
      // How loud this place in the song is, and whether it grows.
      var level = (o.intro ? 0.78 : o.closing ? 0.94 : o.drop ? 0.73 : o.lift ? 1.06 : o.bridge ? 0.98 : 0.91) * (o.energy || 1);
      var slope = o.direction === 'Build' ? 0.48 : o.intro ? 0.35 : o.lift ? 0.15 : 0, lanes = {};
      dry.forEach(function (y, i) {
        var len = y.length, tail = o.closing ? Math.floor(len * 0.20) : Math.round(RATE * 0.009);
        for (var j = 0; j < len; j++) y[j] *= level * (1 - slope * (1 - j / len)) * Math.min(1, j / 48, (len - j) / tail);
        lanes[LANES[i]] = i === 1 ? [y] : stereo(y, i);
      });
      return { seconds: a.seconds, bars: a.bars, lanes: lanes };
    }
    return { render: render };
  }

  // The soft clip the mix goes through.
  function masterCurve() {
    var c = new Float32Array(4097);
    for (var i = 0; i < c.length; i++) c[i] = 0.92 * Math.tanh(1.48 * (i / 2048 - 1));
    return c;
  }

  var API = { RATE: RATE, LANES: LANES, STYLES: STYLES, SONG_STYLES: Object.keys(SONG_STYLES), BASSES: BASSES, KEYS: KEYS, soundsFor: soundsFor, guitarShape: function (pc, q) { return guitarShape(chordFor(pc, q)); }, qualities: qualities, phrase: phrase, arrange: arrange, create: create, masterCurve: masterCurve };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else global.BandPlayers = API;
})(typeof self !== 'undefined' ? self : this);
