/* =====================================================================
 * song-recipes.js  -  a style in, a whole song out
 * ---------------------------------------------------------------------
 * Compose's starting points. A recipe is a style with everything a new song
 * needs already chosen: key, mode, tempo, which built-in band plays it, the
 * order of sections, and proven chords for every section. Nothing here is
 * required of the player: every value is a default they can change.
 *
 *   STYLES                       the recipes, in the order the chips show them
 *   byId(id) / forGenre(name)    look one up (unknown -> null)
 *   home(style)                  { root, mode, bpm } the style starts in
 *   options(style, key, label)   [{ seq, roman, times }] for one section, the
 *                                style's first choice leading
 *   lead(prev, next, root)       0-4: how strongly one chord moves into another
 *   rest(style, labels)          the sections still missing after these labels
 *   write(style, key, have)      the sections that finish the song, each picked
 *                                to follow the one before; a label already in
 *                                `have` comes back as the player wrote it
 *   rewrite(style, key, sections)  the same song in another style or mode
 *   bars(section)                whole bars a section lasts
 *
 * Chords below are scale steps, not letters: '6m' is the minor chord on step 6,
 * 'b7' the major chord a whole step under home, '57' a seventh chord on step 5.
 * Changes come from the built-in band's library (band-score.js HARMONY) and the
 * canon table in the songwriting-coach skill. Seqs are canonical-sharp tokens.
 *
 * Sections are { label, seq, beats, times }: beats each chord lasts (default 4,
 * one bar) and how often the section repeats (default 1). Absent = default, so
 * every section saved before this file existed still reads the same.
 *
 * Pure, no DOM. window.SongRecipes, require()-able in Node. Loads before
 * songbook.js. music/sw.js CORE must precache this file.
 * ===================================================================== */
(function (global) {
  'use strict';
  var ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var FLATS = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#', Cb: 'B', Fb: 'E' };
  var STEP = { 1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 11 };
  var ROMAN = ['I', 'bII', 'II', 'bIII', 'III', 'IV', 'bV', 'V', 'bVI', 'VI', 'bVII', 'VII'];
  function mod12(n) { return ((n % 12) + 12) % 12; }
  function pcOf(name) { return ROOTS.indexOf(FLATS[name] || name); }
  function rootOf(chord) { var m = /^([A-G][#b]?)/.exec(String(chord || '')); return m ? pcOf(m[1]) : -1; }

  /* ---- the songs' parts ---- */
  // Loops of four play twice unless the row says otherwise ('|1').
  var POP_MAJOR = {
    Intro: ['1 5 6m 4|1'], Verse: ['1 6m 4 5', '6m 4 1 5', '1 4 1 5'], 'Pre-Chorus': ['4 5', '2m 5'],
    Chorus: ['1 5 6m 4', '6m 4 1 5', '1 4 6m 5'], Bridge: ['6m 4 1 5|1', '4 4m 1 5|1', '4 5 6m 5|1'],
    Solo: ['1 5 6m 4'], Outro: ['4 5 1 1|1', '1 5 6m 4|1']
  };
  var POP_MINOR = {
    Intro: ['1m b6 b3 b7|1'], Verse: ['1m b7 b6 b7', '1m b7 b6 5', '1m 4m b6 5'], 'Pre-Chorus': ['b6 b7', '4m 5'],
    Chorus: ['1m b6 b3 b7', 'b6 b7 1m 1m', 'b6 b3 b7 1m'], Bridge: ['4m b7 b3 5|1', 'b6 b7 1m 5|1'],
    Solo: ['1m b6 b3 b7'], Outro: ['b6 b7 1m 1m|1', '1m b7 b6 5|1']
  };
  var ROCK_MAJOR = {
    Intro: ['1 b7 4 1|1'], Verse: ['1 4 1 5', '1 b7 4 1', '1 5 4 1'], 'Pre-Chorus': ['4 5', '2m 5'],
    Chorus: ['1 b7 4 1', '1 5 6m 4', '1 4 5 4'], Bridge: ['6m 4 1 5|1', 'b7 4 1 5|1'],
    Solo: ['1 b7 4 1', '1 5 6m 4'], Outro: ['1 b7 4 1|1', '4 5 1 1|1']
  };
  var FOLK_MAJOR = {
    Intro: ['1 4 1 5|1'], Verse: ['1 4 1 5', '1 5 4 1', '1 4 5 1'], 'Pre-Chorus': ['4 5', '2m 5'],
    Chorus: ['4 1 4 5', '4 1 5 1', '1 5 6m 4'], Bridge: ['5 4 1 5|1', '6m 4 1 5|1'],
    Solo: ['1 4 1 5', '4 1 4 5'], Outro: ['4 1 5 1|1', '1 4 1 1|1']
  };
  var FOLK_MINOR = {
    Intro: ['1m b7 b6 5|1'], Verse: ['1m b7 b6 5', '1m b7 1m 5', '1m 4m 1m 5'], 'Pre-Chorus': ['4m 5', 'b6 b7'],
    Chorus: ['b3 b7 1m 5', 'b6 b7 1m 1m'], Bridge: ['4m 1m b6 5|1', 'b6 b3 4m 5|1'],
    Solo: ['1m b7 b6 5'], Outro: ['b6 b7 1m 1m|1', '1m 5 1m 1m|1']
  };
  var TWELVE = '17 47 17 17 47 47 17 17 57 47 17 57|1', TWELVE_SLOW = '17 17 17 17 47 47 17 17 57 47 17 57|1';
  var TWELVE_MINOR = '1m7 4m7 1m7 1m7 4m7 4m7 1m7 1m7 b67 57 1m7 57|1';
  var BLUES_MAJOR = {
    Intro: ['57 47 17 57|1'], Verse: [TWELVE, TWELVE_SLOW], 'Pre-Chorus': ['47 57|1'], Chorus: [TWELVE_SLOW, TWELVE],
    Bridge: ['47 47 17 17 47 47 57 57|1'], Solo: [TWELVE, TWELVE_SLOW], Outro: ['57 47 17 17|1']
  };
  var BLUES_MINOR = {
    Intro: ['b67 57 1m7 57|1'], Verse: [TWELVE_MINOR], 'Pre-Chorus': ['4m7 57|1'], Chorus: [TWELVE_MINOR],
    Bridge: ['4m7 4m7 1m7 1m7 4m7 4m7 57 57|1'], Solo: [TWELVE_MINOR], Outro: ['b67 57 1m7 1m7|1']
  };
  var FUNK_DORIAN = {
    Intro: ['1m7 47|2'], Verse: ['1m7 1m7 47 47', '1m7 47 1m7 47', '1m7 1m7 1m7 1m7'], 'Pre-Chorus': ['5m7 47', '2m7 5m7'],
    Chorus: ['b3maj7 2m7 5m7 47', '5m7 47 1m7 1m7'], Bridge: ['b3maj7 2m7 b3maj7 47|1', '5m7 2m7 5m7 47|1'],
    Solo: ['1m7 47 1m7 47', '1m7 1m7 47 47'], Outro: ['1m7 47 1m7 1m7|1']
  };
  var FUNK_MAJOR = {
    Intro: ['17 47|2'], Verse: ['17 17 47 17', '17 47 17 47'], 'Pre-Chorus': ['47 57'],
    Chorus: ['47 47 17 17', '57 47 17 17'], Bridge: ['47 17 47 57|1', '47 47 17 57|1'],
    Solo: ['17 47 17 47'], Outro: ['57 47 17 17|1']
  };
  var FUNK_MINOR = {
    Intro: ['1m7 4m7|2'], Verse: ['1m7 1m7 4m7 4m7', '1m7 b77 1m7 b77'], 'Pre-Chorus': ['b6maj7 b77', '4m7 57'],
    Chorus: ['b6maj7 b77 1m7 1m7', '4m7 b77 b3maj7 b6maj7'], Bridge: ['b6maj7 b77 5m7 57|1', '4m7 b77 1m7 57|1'],
    Solo: ['1m7 4m7 1m7 4m7'], Outro: ['b6maj7 b77 1m7 1m7|1']
  };
  // Dorian keeps its natural sixth (a major 4, never a flat 6) and mixolydian its
  // flat seventh (a minor 5), so neither can borrow the minor or major tables.
  var DORIAN = {
    Intro: ['1m 4 1m 4|1'], Verse: ['1m 4 1m 4', '1m b7 4 1m', '1m 2m b3 4'], 'Pre-Chorus': ['b3 4', 'b7 4'],
    Chorus: ['b3 b7 4 1m', '1m b3 b7 4'], Bridge: ['b3 b7 5m 4|1', '5m 4 b3 b7|1'],
    Solo: ['1m 4 1m 4'], Outro: ['b7 4 1m 1m|1']
  };
  var MIXOLYDIAN = {
    Intro: ['1 b7 4 1|1'], Verse: ['1 b7 4 1', '1 4 b7 4', '1 5m 4 1'], 'Pre-Chorus': ['b7 4', '2m 4'],
    Chorus: ['4 b7 1 1', '1 5m b7 4'], Bridge: ['6m b7 4 1|1', '2m 5m b7 4|1'],
    Solo: ['1 b7 4 1'], Outro: ['b7 4 1 1|1']
  };
  var MIXOLYDIAN_7 = {
    Intro: ['17 b7maj7|2'], Verse: ['17 17 b7maj7 4maj7', '17 5m7 17 5m7'], 'Pre-Chorus': ['b7maj7 4maj7', '2m7 4maj7'],
    Chorus: ['4maj7 b7maj7 17 17', '6m7 2m7 5m7 17'], Bridge: ['2m7 5m7 b7maj7 4maj7|1', '6m7 b7maj7 2m7 5m7|1'],
    Solo: ['17 5m7 17 5m7'], Outro: ['b7maj7 4maj7 17 17|1']
  };
  var TWELVE_DORIAN = '1m7 47 1m7 1m7 47 47 1m7 1m7 5m7 47 1m7 5m7|1';
  var BLUES_DORIAN = {
    Intro: ['5m7 47 1m7 5m7|1'], Verse: [TWELVE_DORIAN], 'Pre-Chorus': ['47 5m7|1'], Chorus: [TWELVE_DORIAN],
    Bridge: ['47 47 1m7 1m7 47 47 5m7 5m7|1'], Solo: [TWELVE_DORIAN], Outro: ['5m7 47 1m7 1m7|1']
  };
  var JAZZ_MAJOR = {
    Intro: ['1maj7 6m7 2m7 57|1'], Verse: ['1maj7 6m7 2m7 57', '2m7 57 1maj7 1maj7', '1maj7 4maj7 2m7 57'], 'Pre-Chorus': ['2m7 57'],
    Chorus: ['6m7 4maj7 2m7 57', '2m7 57 1maj7 67'], Bridge: ['4maj7 4maj7 3m7 67 2m7 2m7 57 57|1', '4maj7 3m7 2m7 57'],
    Solo: ['1maj7 6m7 2m7 57', '2m7 57 1maj7 1maj7'], Outro: ['2m7 57 1maj7 1maj7|1']
  };
  var JAZZ_MINOR = {
    Intro: ['1m7 b6maj7 1m7 57|1'], Verse: ['1m7 1m7 b6maj7 57', '1m7 4m7 b6maj7 57'], 'Pre-Chorus': ['4m7 57', 'b6maj7 57'],
    Chorus: ['b6maj7 b77 1m7 57', '4m7 b77 b3maj7 b6maj7'], Bridge: ['4m7 b77 b3maj7 57', 'b6maj7 b77 1m7 57'],
    Solo: ['1m7 1m7 b6maj7 57'], Outro: ['b6maj7 57 1m7 1m7|1']
  };

  var VERSE_CHORUS = ['Intro', 'Verse', 'Chorus', 'Verse', 'Chorus', 'Bridge', 'Chorus', 'Outro'];
  var ROCK_FORM = ['Intro', 'Verse', 'Chorus', 'Verse', 'Chorus', 'Solo', 'Chorus', 'Outro'];
  var FOLK_FORM = ['Intro', 'Verse', 'Verse', 'Chorus', 'Verse', 'Chorus', 'Outro'];
  var REEL_FORM = ['Verse', 'Verse', 'Chorus', 'Chorus', 'Solo', 'Verse', 'Chorus', 'Outro'];
  var BLUES_FORM = ['Intro', 'Verse', 'Verse', 'Solo', 'Verse', 'Outro'];
  var HEAD_FORM = ['Intro', 'Verse', 'Verse', 'Bridge', 'Verse', 'Solo', 'Verse', 'Outro'];
  // [id, name, band, bpm, home mode, major tonic, minor tonic, minor mode, form, major, minor]
  var STYLES = [
    ['pop', 'Pop', 'Pop', 92, 'major', 'C', 'A', 'minor', VERSE_CHORUS, POP_MAJOR, POP_MINOR],
    ['rock', 'Rock', 'Rock', 112, 'major', 'A', 'E', 'minor', ROCK_FORM, ROCK_MAJOR, POP_MINOR],
    ['folk', 'Folk', 'Folk', 100, 'major', 'G', 'A', 'minor', FOLK_FORM, FOLK_MAJOR, FOLK_MINOR],
    ['blues', 'Blues', 'Blues', 96, 'blues', 'A', 'A', 'minor', BLUES_FORM, BLUES_MAJOR, BLUES_MINOR],
    ['funk', 'Funk', 'Funk', 104, 'dorian', 'E', 'E', 'dorian', VERSE_CHORUS, FUNK_MAJOR, FUNK_MINOR],
    ['reggae', 'Reggae', 'Reggae', 74, 'major', 'G', 'A', 'minor', VERSE_CHORUS, FOLK_MAJOR, POP_MINOR],
    ['jazz', 'Jazz', 'Jazz', 124, 'major', 'F', 'D', 'minor', HEAD_FORM, JAZZ_MAJOR, JAZZ_MINOR],
    ['bossa-nova', 'Bossa nova', 'Bossa nova', 122, 'major', 'F', 'A', 'minor', HEAD_FORM, JAZZ_MAJOR, JAZZ_MINOR],
    ['bluegrass', 'Bluegrass', 'Bluegrass', 140, 'major', 'G', 'A', 'minor', REEL_FORM, FOLK_MAJOR, FOLK_MINOR],
    ['smooth-jazz', 'Smooth jazz', 'Smooth jazz', 88, 'major', 'C', 'C', 'minor', VERSE_CHORUS, JAZZ_MAJOR, JAZZ_MINOR],
    ['jazz-funk', 'Jazz funk', 'Jazz funk', 94, 'dorian', 'D', 'D', 'dorian', VERSE_CHORUS, FUNK_MAJOR, FUNK_MINOR]
  ].map(function (r) {
    return { id: r[0], name: r[1], band: r[2], bpm: r[3], mode: r[4], tonic: { major: r[5], minor: r[6] }, minorMode: r[7], form: r[8], major: r[9], minor: r[10] };
  });
  function byId(id) { return STYLES.filter(function (s) { return s.id === id; })[0] || null; }
  function forGenre(name) {
    var n = String(name || '').trim().toLowerCase();
    n = { jam: 'rock', groove: 'pop' }[n] || n; // band styles a song may have been saved under
    return STYLES.filter(function (s) { return s.name.toLowerCase() === n || s.band.toLowerCase() === n; })[0] || null;
  }
  function minorish(mode) { return /^(minor|dorian|aeolian)$/i.test(String(mode || '')); }
  function home(style) {
    return { root: style.tonic[minorish(style.mode) ? 'minor' : 'major'], mode: style.mode, bpm: style.bpm };
  }

  /* ---- chords ---- */
  function realize(row, root) {
    var base = pcOf(root), parts = row.split('|');
    if (base < 0) return null;
    var seq = [], roman = [];
    parts[0].split(' ').forEach(function (t) {
      var m = /^(b?)([1-7])(maj7|m7|m|7|)$/.exec(t);
      var semis = mod12(STEP[m[2]] - (m[1] ? 1 : 0)), small = /^m(?!aj)/.test(m[3]);
      var r = ROMAN[semis];
      seq.push(ROOTS[mod12(base + semis)] + m[3]);
      roman.push((small ? r.replace(/[IV]+/, function (x) { return x.toLowerCase(); }) : r) + m[3].replace(/^m(?!aj)/, ''));
    });
    return { seq: seq, roman: roman, times: parts[1] ? +parts[1] : seq.length <= 4 ? 2 : 1 };
  }
  // The blues style is its own form: twelve bars of sevenths in any major mode.
  function table(style, mode) {
    var rich = style.major === JAZZ_MAJOR || style.major === FUNK_MAJOR, blues = style.major === BLUES_MAJOR;
    if (/^dorian$/i.test(mode)) return blues ? BLUES_DORIAN : rich ? FUNK_DORIAN : DORIAN;
    if (minorish(mode)) return style.minor;
    if (blues) return style.major;
    if (/^mixolydian$/i.test(mode)) return rich ? MIXOLYDIAN_7 : MIXOLYDIAN;
    return /^blues$/i.test(mode) ? FUNK_MAJOR : style.major;
  }
  // Is every chord built from the mode's own notes? Asked only of the two modes
  // that lose their sound when a chord is borrowed.
  var OWN = { dorian: [0, 2, 3, 5, 7, 9, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10] };
  function inMode(seq, key) {
    var scale = OWN[String(key.mode).toLowerCase()], home = pcOf(key.root);
    return !scale || seq.every(function (c) {
      var q = String(c).replace(/^[A-G][#b]?/, ''), r = rootOf(c) - home, dim = /^(dim|m7b5)/.test(q), small = /^m(?!aj)/.test(q);
      return [0, small || dim ? 3 : 4, dim ? 6 : 7].every(function (n) { return scale.indexOf(mod12(r + n)) >= 0; });
    });
  }
  function options(style, key, label) {
    var rows = style && key && table(style, String(key.mode))[label];
    return (rows || []).map(function (row) { return realize(row, key.root); }).filter(Boolean);
  }
  // How the last chord of one section hands over to the first chord of the next.
  // A fifth down is the strongest move there is, more so when it lands on home.
  function lead(prev, next, root) {
    var a = rootOf(prev), b = rootOf(next);
    if (a < 0 || b < 0) return 0;
    var atHome = b === pcOf(root), up = mod12(b - a);
    if (up === 0) return 1;
    if (up === 5) return atHome ? 4 : 3;
    if (up === 2 || up === 7) return atHome ? 3 : 2;
    if (up === 1 || up === 8 || up === 9) return 2;
    return up === 6 ? 0 : 1;
  }
  // The first of the best: the style's own order settles a tie.
  function follow(list, prev, root) {
    var best = null, score = -1;
    list.forEach(function (o) { var n = prev ? lead(prev, o.seq[0], root) : 0; if (n > score) { best = o; score = n; } });
    return best;
  }

  /* ---- a whole song ---- */
  function rest(style, labels) {
    var at = 0;
    (labels || []).forEach(function (l) { var i = style.form.indexOf(l, at); if (i >= 0) at = i + 1; });
    return style.form.slice(at);
  }
  function write(style, key, have, only) {
    var known = {}, prev = null, out = [], used = {};
    (have || []).forEach(function (s) { if (!known[s.label]) known[s.label] = s; used[s.seq.join(' ')] = 1; prev = s.seq[s.seq.length - 1]; });
    if (only) prev = null;
    (only || rest(style, (have || []).map(function (s) { return s.label; }))).forEach(function (label) {
      var k = known[label], s;
      if (k) { s = Object.assign({}, k, { seq: k.seq.slice() }); if (label !== 'Chorus') delete s.words; } // only a chorus comes back with its words
      else {
        // An ending resolves. Every other section is picked for how it follows.
        var list = options(style, key, label), fresh = list.filter(function (x) { return !used[x.seq.join(' ')]; });
        // A new part never repeats the chords of one that is there already.
        var o = label === 'Outro' ? list[0] : follow(fresh.length ? fresh : list, prev, key.root);
        if (!o) return;
        s = section(label, o, style);
        known[label] = s;
      }
      out.push(s);
      prev = s.seq[s.seq.length - 1];
    });
    return out;
  }
  // The whole song around what the player has: everything after it, and what comes
  // before it when the first section is their own. A short first part is its own
  // intro, played once, so the song opens on their idea.
  function finish(style, key, have) {
    // Four bars is half a verse: a lone loop goes round twice, as the written ones
    // do, unless the player chose how often. A song with more in it is left as it is.
    var lone = have.length === 1 && have[0];
    if (lone && !lone.from && !lone.timesSet && !lone.times && bars(lone) <= 4) have = [Object.assign({}, lone, { times: 2 })];
    var first = have[0], i = first && !first.from ? style.form.indexOf(first.label) : 0, all = have.concat(write(style, key, have));
    if (i < 1) return all;
    var before = write(style, key, all, style.form.slice(0, i));
    if (before[0] && before[0].label === 'Intro' && before[0].from && first.seq.length > 1 && first.seq.length <= 4) {
      before[0] = Object.assign({}, first, { label: 'Intro', seq: first.seq.slice(), times: 1 });
      delete before[0].words; // an intro is not sung
    }
    return before.concat(all);
  }
  // A new style or mode: fresh chords for every section the app picked, the
  // player's own sections untouched.
  function rewrite(style, key, sections) {
    var known = {}, prev = null;
    return sections.map(function (s) {
      var out = s, list = s.from ? options(style, key, s.label) : [];
      if (list.length) {
        var o = known[s.label] = known[s.label] || (s.label === 'Outro' ? list[0] : follow(list, prev, key.root));
        out = section(s.label, o, style);
        if (s.beats) out.beats = s.beats;
        if (s.lens && s.lens.length === out.seq.length) out.lens = s.lens.slice();
        if (s.timesSet) { out.times = s.times; out.timesSet = true; }
      }
      prev = out.seq[out.seq.length - 1];
      return out;
    });
  }
  // `from` marks chords the app chose, so a new style or mode may replace them.
  // Anything the player edits loses it.
  function section(label, option, style) {
    var s = { label: label, seq: option.seq.slice(), from: style.id };
    if (option.times > 1) s.times = option.times;
    return s;
  }
  var BEATS = [2, 4, 8], TIMES = [1, 2, 4];
  function beatsOf(s) { return BEATS.indexOf(s && s.beats) >= 0 ? s.beats : 4; }
  function timesOf(s) { return TIMES.indexOf(s && s.times) >= 0 ? s.times : 1; }
  // How long each chord lasts, one number a chord. `lens` is there only once
  // chords in a section differ, and only counts while it matches the chords.
  function lensOf(s) {
    var l = s && s.lens, n = s && s.seq ? s.seq.length : 0, b = beatsOf(s);
    if (Array.isArray(l) && l.length === n && l.every(function (x) { return BEATS.indexOf(x) >= 0; })) return l.slice();
    return s.seq.map(function () { return b; });
  }
  function bars(s) { return Math.ceil(lensOf(s).reduce(function (a, b) { return a + b; }, 0) / 4) * timesOf(s); }

  var API = {
    STYLES: STYLES, BEATS: BEATS, TIMES: TIMES, byId: byId, forGenre: forGenre, home: home, options: options, inMode: inMode,
    lead: lead, rest: rest, write: write, finish: finish, rewrite: rewrite, section: section, bars: bars, beatsOf: beatsOf, lensOf: lensOf, timesOf: timesOf, minorish: minorish
  };
  global.SongRecipes = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : this);
