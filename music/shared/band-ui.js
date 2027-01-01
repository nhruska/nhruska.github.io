/* =====================================================================
 * band-ui.js  -  the built-in band, as the rest of the app sees it
 * ---------------------------------------------------------------------
 * Joins the band modules (presets, score, guide, players, recorder, engine) to the
 * songbook and the Practice Studio. Three jobs:
 *
 *   the switch   on() / setOn(v)   music.band.v1 === '1' (Settings, default off).
 *                A ?band=1 link turns it on for that visit only, never stored.
 *                setOn and startVisit dispatch 'music:band' on document.
 *   the songs    songs() / song(id)   one record per preset, in songs.json shape
 *                plus `band: 'band:<slug>'`. song(id) answers with the switch off
 *                too, so a setlist that holds a band song never loses it.
 *   the player   panelHtml() + wire(root, track, hooks, opts)   the Studio's band
 *                panel and the now-playing bar's controls. tracks.js stays the one
 *                playback owner: it calls wire() once and dispose() before anything
 *                else may sound. hooks: state(playing), target(chordShape),
 *                scale(modeId), end().
 *
 *   own(spec)    a player's own song as a track the Studio can open, or null when a
 *                chord is one the band cannot play. It works with the switch off:
 *                the switch adds the library, this is the song on screen.
 *                spec: { id, title, key, mode, bpm, genre, sections: [{ label,
 *                seq, beats, times }] }. One section loops; a song plays once.
 *
 *   link(search) parses ?band=1[&station=][&preset=&section=&occurrence=&action=]
 *                against fixed lists; occurrence counts from 1. A link that also
 *                carries ?jam= or ?yt= is a jam link and is left to jam-link.js.
 *
 * Two sounds: the recorded players (band-recorder.js, the default) and the simple
 * band (band-voices.js), made from nothing. Mix picks one, kept in music.bandsound.v1
 * = 'simple'. When the recordings cannot be had, the simple band plays and says so.
 *
 * All sounds share one audio context for the page, so moving to the next song
 * needs no new tap. Loads after the band-* modules and esc.js, before songbook.js and
 * tracks.js. music/sw.js CORE must precache this file. Styles: band.css.
 * ===================================================================== */
(function (global) {
  'use strict';
  function dep(name, file) {
    if (global[name]) return global[name];
    if (typeof module !== 'undefined' && module.exports) { try { return require(file); } catch (e) {} }
    return null;
  }
  var Presets = function () { return dep('BandPresets', './band-presets.js'); };
  var Score = function () { return dep('BandScore', './band-score.js'); };
  var Guide = function () { return dep('BandGuide', './band-guide.js'); };
  var Engine = function () { return dep('BandEngine', './band-engine.js'); };
  function esc(s) { return dep('Esc', './esc.js').esc(s); }

  var Players = function () { return dep('BandPlayers', './band-players.js'); };
  var Recorder = function () { return dep('BandRecorder', './band-recorder.js'); };
  var FLAG = 'music.band.v1', SOUND_KEY = 'music.bandsound.v1', ARTIST = 'Nikolaus Hruska'; // every song that ships with the app
  var RECORD_MODE = { dorian: 'dorian', mixolydian: 'mixolydian', aeolian: 'minor', ionian: 'major' };
  var LENGTHS = [['groove', 'Short'], ['song', 'Song'], ['jam', 'Jam']];
  var LENGTH_HINT = {
    groove: 'Once through the form, then an ending.',
    song: 'Intro, two passes, a break, one more pass and an ending.',
    jam: 'Keeps going until you tap End.'
  };
  var OWN_LENGTHS = [['groove', 'Once'], ['jam', 'Loop']]; // a written song has no extra passes to add
  var TEMPO_STEP = 4;
  var SOUNDS = [['recorded', 'Recorded'], ['simple', 'Simple']];
  var FEELS = [[0, 'Tight'], [1, 'Relaxed'], [1.6, 'Loose']];
  var ENERGY = [[0.7, 'Easy'], [1, 'Normal'], [1.22, 'Big']];
  var TAKES = { space: 'Roomy', reply: 'Call and reply', answer: 'Answers back', drive: 'Driving', drop: 'Drops out' };

  /* ---- the switch ---- */
  var visit = false;
  function on() {
    if (visit) return true;
    try { return global.localStorage.getItem(FLAG) === '1'; } catch (e) { return false; }
  }
  function changed() { try { document.dispatchEvent(new CustomEvent('music:band', { detail: { on: on() } })); } catch (e) {} }
  function setOn(v) {
    if (!v && !on()) return; // already off: nothing to announce
    visit = false;
    try { if (v) global.localStorage.setItem(FLAG, '1'); else global.localStorage.removeItem(FLAG); } catch (e) { visit = !!v; }
    if (v && !simple()) fetchSounds();
    changed();
  }
  function simple() { try { return global.localStorage.getItem(SOUND_KEY) === 'simple'; } catch (e) { return false; } }
  // While there is a connection, so the band is there when it is gone.
  function fetchSounds() { if (Recorder()) Recorder().prefetch().catch(function () {}); }
  // Closed before the download finished: pick it up the next time the app opens.
  function finishDownload() {
    if (!global.caches || !on() || visit || simple()) return;
    if (!global.BandPack) return;
    // Only this version's recordings count, and index.json goes in last (band-pack.js).
    global.caches.open(global.BandPack.CACHE).then(function (c) { return c.keys(); }).then(function (kept) {
      if (!kept.some(function (r) { return /index\.json$/.test(r.url); })) fetchSounds();
    }).catch(function () {});
  }
  if (typeof document !== 'undefined' && global.addEventListener) global.addEventListener('load', function () { setTimeout(finishDownload, 2000); });
  function startVisit() { if (!on()) { visit = true; changed(); } }

  /* ---- the songs ---- */
  var records = null;
  function songs() {
    if (!records) {
      var S = Score();
      records = Presets().PRESETS.map(function (p) {
        var s = S.resolve(p);
        return { id: p.id, band: p.id, t: p.title, title: p.title, a: ARTIST, artist: ARTIST, genre: p.genre,
          key: s.tonic, mode: RECORD_MODE[s.mode], bpm: p.bpm, seq: S.seq(s), sheet: S.sheet(s) };
      });
    }
    return records;
  }
  function song(id) {
    if (!Presets() || !Presets().isBandId(id)) return null;
    return songs().filter(function (r) { return r.id === id; })[0] || null;
  }
  var BAND_MODE = { major: 'ionian', minor: 'aeolian', dorian: 'dorian', mixolydian: 'mixolydian', blues: 'mixolydian' };
  var FEEL = { Chorus: 'B', Solo: 'B', Bridge: 'C' };
  function own(spec) {
    try {
      var charts = [], order = [], made = {}, count = {};
      (spec.sections || []).forEach(function (s) {
        var beats = s.beats || 4, sig = s.label + '|' + beats + '|' + s.seq.join(' ');
        if (!made[sig]) {
          var chords = [], total = 0;
          s.seq.forEach(function (c) {
            var prev = chords[chords.length - 1];
            if (prev && prev.chord === c) prev.beats += beats; else chords.push({ chord: c, beats: beats });
            total += beats;
          });
          chords[chords.length - 1].beats += (4 - total % 4) % 4; // hold the last chord to the bar line
          count[s.label] = (count[s.label] || 0) + 1;
          made[sig] = s.label + (count[s.label] > 1 ? ' ' + count[s.label] : '');
          charts.push({ id: made[sig], name: made[sig], feel: FEEL[s.label] || 'A', chords: chords });
        }
        for (var i = 0; i < (s.times || 1); i++) order.push(made[sig]);
      });
      var score = Score().fromSections({ id: 'my:' + spec.id, title: spec.title, genre: spec.genre, tonic: spec.key,
        mode: BAND_MODE[spec.mode] || 'ionian', bpm: spec.bpm, seed: 1 + Score().hash(String(spec.id)) % 999999, written: true }, charts, order);
      // The id carries the notes, so an edited song is a new track and an unchanged one is not.
      var sig = Score().hash([score.tonic, score.mode, score.bpm, score.genre, JSON.stringify(charts), order.join()].join('|'));
      return { band: 'band:my:' + spec.id + ':' + sig, score: score, loop: (spec.sections || []).length === 1,
        title: spec.title, artist: '', genre: score.genre, key: score.tonic, mode: spec.mode || 'major', bpm: score.bpm, seq: Score().seq(score) };
    } catch (e) { return null; }
  }
  function inStation(rec, slug) {
    var P = Presets(), s = P.station(slug);
    return !s || P.inStation(P.byId(rec.band), s);
  }

  /* ---- links ---- */
  function link(search) {
    try {
      var q = new URLSearchParams(search || ''), P = Presets();
      if (q.get('band') !== '1' || q.has('jam') || q.has('yt')) return { ok: false };
      var out = { ok: true, preset: null, station: null, section: null, occurrence: 0, practice: false };
      var s = P.station(q.get('station')); if (s) out.station = s.slug;
      var p = P.byId(q.get('preset'));
      if (!p) return out;
      out.preset = p.id;
      var sec = q.get('section');
      if (sec && /^[A-C]$/.test(sec) && Score().resolve(p).charts[sec]) {
        out.section = sec;
        var n = q.get('occurrence');
        if (n && /^[1-9]\d?$/.test(n)) out.occurrence = +n - 1;
        out.practice = q.get('action') === 'practice';
      }
      return out;
    } catch (e) { return { ok: false }; }
  }

  /* ---- the station strip over the Band list ---- */
  function renderStations(host, current, onPick, onShuffle, icon) {
    var P = Presets();
    var strip = host.querySelector('.bd-stations');
    if (!strip) { // once: the chevrons stay wired to this strip and re-measure when its chips change
      host.innerHTML = '<div class="chipScrollWrap"><div class="chips bd-stations" role="group" aria-label="Stations"></div></div>'
        + '<button class="iconBtn" type="button" data-bdshuffle aria-label="Shuffle the band" title="Shuffle the band">' + (icon || 'Shuffle') + '</button>';
      if (global.ScrollHint) global.ScrollHint.autowire(host);
      strip = host.querySelector('.bd-stations');
    }
    strip.innerHTML = [{ slug: '', name: 'All' }].concat(P.STATIONS).map(function (s) {
        var is = (current || '') === s.slug;
        return '<button class="chip' + (is ? ' on' : '') + '" type="button" data-station="' + esc(s.slug) + '" aria-pressed="' + is + '">' + esc(s.name) + '</button>';
      }).join('');
    Array.prototype.forEach.call(host.querySelectorAll('[data-station]'), function (b) {
      b.onclick = function () { onPick(b.getAttribute('data-station') || null); };
    });
    reveal(strip, strip.querySelector('.chip.on')); // the strip keeps its scroll
    host.querySelector('[data-bdshuffle]').onclick = onShuffle;
  }

  // Scroll a chip strip only when the chip is out of view on either side.
  function reveal(strip, at) {
    if (at && (at.offsetLeft < strip.scrollLeft || at.offsetLeft + at.offsetWidth > strip.scrollLeft + strip.clientWidth)) strip.scrollLeft = at.offsetLeft - 16;
  }

  /* ---- the Studio panel ---- */
  function panelHtml() {
    return '<div class="bd" data-band>'
      + '<div class="bd-now">'
      + '<div class="bd-cell"><span class="bd-lbl"><span data-bdwhere></span> <span class="bd-rn" data-bdrn></span></span><b class="bd-chord" data-bdchord></b></div>'
      + '<div class="bd-beats" data-bdbeats aria-hidden="true"><i></i><i></i><i></i><i></i></div>'
      + '<div class="bd-cell bd-then"><span class="bd-lbl"><span data-bdin>Next</span> <span class="bd-rn" data-bdnextrn></span></span><b class="bd-chord" data-bdnext></b></div>'
      + '</div>'
      + '<p class="bd-cue" data-bdcue></p><span class="bd-heard" role="status" data-bdheard></span>'
      + '<div class="bd-row">'
      + '<div class="chipScrollWrap bd-secs"><div class="chips" data-bdsecs role="group" aria-label="Sections"></div></div>'
      + '<button class="chip" type="button" data-bdloop aria-pressed="false">Loop</button>'
      + '<button class="chip" type="button" data-bdmore aria-expanded="false">Mix</button>'
      + '</div>'
      + '<p class="bd-say" role="status" data-bdsay></p>'
      + '<div class="bd-more" data-bdpanel hidden>'
      + '<div class="chips bd-lanes" data-bdlanes role="group" aria-label="Players"></div>'
      + '<div class="bd-row"><div class="modeSwitch" data-bdlen role="radiogroup" aria-label="Length"></div>'
      + '<div class="transposeChip"><button type="button" data-bdslow aria-label="Slower">\u2212</button>'
      + '<span class="v" data-bdbpm aria-live="polite"></span>'
      + '<button type="button" data-bdfast aria-label="Faster">+</button></div></div>'
      + '<div class="bd-row"><p class="bd-hint" data-bdhint></p>'
      + '<button class="chip" type="button" data-bdbuild="Build" aria-pressed="false">Build</button>'
      + '<button class="chip" type="button" data-bdbuild="Break" aria-pressed="false">Break</button>'
      + '<button class="chip" type="button" data-bdend>End</button></div>'
      + '<div class="bd-row"><div class="modeSwitch" data-bdsound role="radiogroup" aria-label="Sound"></div>'
      + '<button class="chip" type="button" data-bdnew>New take</button></div>'
      + '<div class="bd-picks" data-bdpicks>' + [['genre', 'Style'], ['take', 'Arrangement'], ['bass', 'Bass'], ['keys', 'Keys'], ['feel', 'Timing'], ['energy', 'Energy']].map(function (x) {
        return '<label class="filterField"><span class="filterFieldLbl">' + x[1] + '</span><select class="filterSel" data-bdpick="' + x[0] + '"></select></label>';
      }).join('') + '</div>'
      + '</div></div>';
  }

  // What the line under the chords says: a note this chord borrows, then the
  // smallest move into the next chord. "C down to B, 3rd of G13. Hold F."
  function cueText(p, score, g) {
    var mode = Guide().sectionMode(p.inst.chords, score.tonic, score.mode);
    var b = Guide().borrowed(p.chord.chord, score.tonic, mode)[0];
    var out = b ? (b.not ? b.name + ' here, not ' + b.not + '.' : b.name + ' fits here.') : '';
    if (g && g.to != null) out += ' ' + Guide().moveText(g, p.next.name);
    if (g && g.keepName && g.keep !== g.to && (!b || g.to == null)) out += ' ' + (g.to == null ? g.keepName + ' fits both chords.' : 'Hold ' + g.keepName + '.');
    return out.trim();
  }
  // The chord's number in the key, beside its name: the same move works in any key.
  function roman(ev, score) { var C = global.Circle; return ev && C && C.romanFor ? C.romanFor(ev.chord, score.tonic) : ''; }
  function whereText(inst) {
    return inst.role === 'form' ? (/^[A-C]$/.test(inst.name) ? 'Section ' + inst.name : inst.name)
      : { intro: 'Intro', 'break': 'Break', ending: 'Ending' }[inst.role] || '';
  }
  function clock(s) { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + s % 60; }

  /* One speaker of each kind for the page. A finished song only hushes it. */
  var speakers = {}, onDownload = null, toldUnsaved = false;
  function sharedSink(kind) {
    var R = Recorder();
    if (!speakers[kind]) {
      speakers[kind] = kind === 'recorded'
        ? R.sink({ onProgress: function (got, total) { if (onDownload) onDownload(got, total); } })
        : Engine().sink(speakers.recorded ? speakers.recorded.context : null);
    }
    return Object.assign({}, speakers[kind], { close: speakers[kind].rest || speakers[kind].flush });
  }
  var session = { mode: 'song', muted: {}, feel: 1, energy: 1 }; // carried from song to song, not stored

  // The band song in the player bar, for the fretboard (band-neck.js). null: none.
  var current = null;
  function wire(root, track, hooks, o) {
    o = o || {};
    var mine = track.score, preset = mine ? null : Presets().byId(track.band);
    if (!mine && !preset) return null;
    var score = mine || Score().resolve(preset, { tonic: track.key || preset.tonic });
    var lengths = mine ? OWN_LENGTHS : LENGTHS;
    var $ = function (sel) { return root.querySelector(sel); };
    var gone = false, timer = null, wake = null, asleepSince = 0, cleanup = [];
    var ppBtn = $('[data-nppp]'), prog = $('[data-npprog]'), fill = $('[data-npfill]'), time = $('[data-nptime]');
    var sink = o.sink || sharedSink(simple() ? 'simple' : 'recorded'), saidNext = false;
    var band = Engine().transport({
      score: score, mode: mine ? (track.loop ? 'jam' : 'groove') : session.mode, sink: sink, onEvent: onEvent,
      sound: { feel: session.feel, energy: session.energy }
    });
    onDownload = function (got, total) { if (band.status() === 'preparing') say('Getting the band\'s instruments, ' + Math.round(100 * got / total) + '%. Once only.'); };
    var names = Score().laneNames(score.genre);

    // next: about the coming section, so it clears once that section starts.
    function say(text, next) { saidNext = !!next; var el = $('[data-bdsay]'); if (el && el.textContent !== text) el.textContent = text; }
    function live() { var s = band.status(); return s === 'playing' || s === 'preparing'; }
    function onEvent(type, p) {
      if (gone) return;
      if (type === 'state') paintState(p);
      else if (type === 'chord') { paintChord(p); paintSections(p); }
      else if (type === 'section') { if (saidNext && !p.cued) say(''); hooks.scale(Guide().sectionMode(p.inst.chords, score.tonic, score.mode)); paintSections(p); if (live()) $('[data-bdheard]').textContent = whereText(p.inst); }
      else if (type === 'bar') paintBar(p);
      else if (type === 'end') hooks.end();
    }
    function paintState(d) {
      var playing = live();
      if (ppBtn) { ppBtn.innerHTML = playing ? o.icons.pause : o.icons.play; ppBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play'); }
      if (d.status === 'error') say(d.tap || !band.recorded() ? 'The sound did not start. Tap Play to try again.' : 'The instruments did not load. Check your connection and tap Play, or open Mix and pick Simple.');
      else if (d.status === 'paused') say('');
      else if (d.status === 'playing') {
        say(band.recorded() && !toldUnsaved && Recorder().saved && !Recorder().saved() ? 'This phone could not keep the instruments, so the band needs a connection next time.' : '');
        if (band.recorded() && Recorder().saved && !Recorder().saved()) toldUnsaved = true;
      }
      if (playing && !timer) timer = setInterval(tick, 200);
      if (!playing && timer) { clearInterval(timer); timer = null; }
      if (d.status === 'playing') stayAwake(); else if (!playing) letSleep();
      if (d.status === 'ended') { paintAll(); }
      paintControls(); paintTime();
      hooks.state(playing);
    }
    function paintChord(p) {
      $('[data-bdchord]').textContent = p.chord.name;
      $('[data-bdnext]').textContent = p.next ? p.next.name : 'End';
      $('[data-bdrn]').textContent = roman(p.chord, score);
      $('[data-bdnextrn]').textContent = roman(p.next, score);
      var g = p.next ? Guide().landing(p.chord.chord, p.next.chord, score.tonic, score.mode) : null;
      $('[data-bdcue]').textContent = cueText(p, score, g);
      var names = Guide().toneNames(p.chord.shape, score.tonic, score.mode);
      if (g && g.to != null) names[g.to] = names[g.to] || g.toName;
      hooks.target(p.chord.shape, g ? g.to : null, names);
      paintBar(p);
    }
    function paintBar(p) {
      $('[data-bdwhere]').textContent = whereText(p.inst) + ' ' + (p.bar + 1) + '/' + p.inst.bars;
      var n = p.beatsLeft;
      $('[data-bdin]').textContent = n > 4 ? 'Next in ' + Math.ceil(n / 4) + ' bars' : 'Next in ' + n;
      Array.prototype.forEach.call($('[data-bdbeats]').children, function (i, k) { i.className = k === p.beat && band.status() === 'playing' ? 'on' : ''; });
    }
    function paintSections(p) {
      var box = $('[data-bdsecs]');
      if (!box.children.length) {
        box.innerHTML = score.chartIds.map(function (id) {
          var name = score.charts[id].name;
          return '<button class="chip" type="button" data-sec="' + esc(id) + '">' + esc(mine ? name : name.replace(/^Chorus /, '')) + '</button>';
        }).join('');
        if (global.ScrollHint) global.ScrollHint.autowire(root);
        Array.prototype.forEach.call(box.children, function (b) {
          b.onclick = function () {
            var id = b.getAttribute('data-sec');
            band.cue(id);
            var q = band.position();
            say(band.status() === 'playing' && q.cued ? whereText({ role: 'form', name: score.charts[id].name }) + ' plays next.' : '', true);
          };
        });
      }
      Array.prototype.forEach.call(box.children, function (b) {
        var id = b.getAttribute('data-sec'), here = p.inst.chart === id && p.inst.role === 'form', next = p.cued === id;
        // A longer song has more sections than fit: follow the one that just started.
        if (here && !b.classList.contains('on')) reveal(box, b);
        b.classList.toggle('on', here); b.classList.toggle('bd-cued', next);
        b.setAttribute('aria-label', whereText({ role: 'form', name: score.charts[id].name }) + (here ? ', playing now' : '') + (next ? ', up next' : ''));
      });
      var loop = $('[data-bdloop]');
      loop.classList.toggle('on', p.looping); loop.setAttribute('aria-pressed', String(!!p.looping));
      Array.prototype.forEach.call(root.querySelectorAll('[data-bdbuild]'), function (b) {
        var is = p.direction === b.getAttribute('data-bdbuild');
        b.classList.toggle('on', is); b.setAttribute('aria-pressed', String(is));
        b.hidden = !band.recorded(); b.disabled = p.finishing;
      });
      $('[data-bdend]').disabled = !live() || p.finishing || p.inst.role === 'ending';
    }
    function paintControls() {
      var lanes = $('[data-bdlanes]');
      lanes.innerHTML = Score().LANES.map(function (l) {
        var m = band.muted(l);
        return '<button class="chip' + (m ? '' : ' on') + '" type="button" data-lane="' + l + '" aria-pressed="' + !m + '">' + esc(names[l]) + '</button>';
      }).join('');
      Array.prototype.forEach.call(lanes.children, function (b) {
        b.onclick = function () {
          var l = b.getAttribute('data-lane'), m = !band.muted(l);
          band.setMute(l, m); session.muted[l] = m;
          b.classList.toggle('on', !m); b.setAttribute('aria-pressed', String(!m));
        };
      });
      segments('[data-bdlen]', lengths, band.mode(), function (m) {
        if (!mine) session.mode = m;
        band.setMode(m); paintAll();
      });
      segments('[data-bdsound]', SOUNDS, band.recorded() ? 'recorded' : 'simple', function (m) {
        try { if (m === 'simple') global.localStorage.setItem(SOUND_KEY, m); else global.localStorage.removeItem(SOUND_KEY); } catch (e) {}
        sink = sharedSink(m);
        names = Score().laneNames(m === 'simple' ? score.genre : band.sound().genre || score.genre);
        band.useSink(sink); Object.keys(session.muted).forEach(function (l) { band.setMute(l, session.muted[l]); });
        paintAll();
      });
      $('[data-bdpicks]').hidden = !band.recorded(); $('[data-bdnew]').hidden = !band.recorded();
      $('[data-bdhint]').textContent = mine && band.mode() === 'groove' ? 'Your song, top to bottom.' : LENGTH_HINT[band.mode()];
      $('[data-bdbpm]').textContent = band.bpm() + ' bpm';
    }
    function segments(sel, list, at, pick) {
      var box = $(sel);
      box.innerHTML = list.map(function (x) {
        var is = x[0] === at;
        return '<button' + (is ? ' class="on"' : '') + ' type="button" role="radio" data-len="' + x[0] + '" aria-checked="' + is + '">' + x[1] + '</button>';
      }).join('');
      Array.prototype.forEach.call(box.children, function (b) {
        b.onclick = function () {
          var m = b.getAttribute('data-len');
          if (m === at) return;
          pick(m);
          var now = box.querySelector('[data-len="' + m + '"]'); if (now) now.focus({ preventScroll: true });
        };
      });
    }
    // The recorded players' choices. Each song starts with the sounds of its style.
    function fillPicks() {
      var P = Players(), now = Object.assign({ genre: score.genre, take: score.take }, band.sound()), own = P && P.soundsFor(now.genre);
      if (!own) return;
      names = Score().laneNames(now.genre);
      function named(list) { return list.map(function (x) { return [x.id, x.name]; }); }
      var picks = {
        genre: [P.STYLES.map(function (s) { return [s, s]; }), now.genre],
        take: [Presets().TAKES.map(function (t) { return [t, TAKES[t]]; }), now.take],
        bass: [named(P.BASSES), now.bass == null ? own.bass : now.bass], keys: [named(P.KEYS), now.keys == null ? own.keys : now.keys],
        feel: [FEELS, now.feel], energy: [ENERGY, now.energy]
      };
      Array.prototype.forEach.call(root.querySelectorAll('[data-bdpick]'), function (sel) {
        var what = sel.getAttribute('data-bdpick'), list = picks[what][0];
        sel.innerHTML = list.map(function (x) { return '<option value="' + esc(String(x[0])) + '">' + esc(x[1]) + '</option>'; }).join('');
        sel.value = String(picks[what][1]);
        if (what === 'keys') sel.parentNode.hidden = !own.picksKeys;
        sel.onchange = function () {
          var v = what === 'take' || what === 'genre' ? sel.value : +sel.value, change = {};
          change[what] = v;
          if (what === 'genre') change.bass = change.keys = undefined; // each style brings its own
          band.setSound(change);
          if (what === 'feel' || what === 'energy') session[what] = v;
          if (what === 'genre') { fillPicks(); paintControls(); }
        };
      });
    }
    function paintTime(frac) {
      var p = band.position();
      if (!p || !fill) return;
      var f = frac != null ? frac : p.total ? Math.min(1, p.elapsed / p.total) : 0;
      if (band.status() === 'ended') f = 1;
      fill.style.width = (f * 100).toFixed(1) + '%';
      prog.setAttribute('aria-valuenow', Math.round(f * 100));
      time.textContent = p.total ? clock(f * p.total) + ' / ' + clock(p.total) : 'Jam';
    }
    function paintAll() { var p = band.position(); if (p) { paintSections(p); paintChord(p); } paintControls(); paintTime(); }
    function tick() {
      if (!dragging) paintTime();
      // The phone took the sound away (a call, another app): say so instead of freezing.
      var st = sink.stats ? sink.stats().state : 'running';
      if (band.status() === 'playing' && st !== 'running') { if (!asleepSince) asleepSince = Date.now(); else if (Date.now() - asleepSince > 1500) { asleepSince = 0; band.pause(); } }
      else asleepSince = 0;
    }

    /* keep the screen on while the chart is moving */
    function stayAwake() {
      var wl = global.navigator && navigator.wakeLock;
      if (!wl || wake || document.visibilityState !== 'visible') return;
      wake = 'asking';
      wl.request('screen').then(function (w) {
        if (gone || band.status() !== 'playing') { wake = null; w.release().catch(function () {}); return; }
        wake = w; w.addEventListener('release', function () { if (wake === w) wake = null; });
      }, function () { wake = null; });
    }
    function letSleep() { if (wake && wake.release) { var w = wake; wake = null; w.release().catch(function () {}); } }

    function listen(el, type, fn) { if (el) { el.addEventListener(type, fn); cleanup.push(function () { el.removeEventListener(type, fn); }); } }
    // A hidden page cannot keep time reliably, so the band stops with it.
    listen(document, 'visibilitychange', function () { if (document.visibilityState !== 'visible') band.pause(); });
    if (ppBtn) ppBtn.onclick = function (e) { e.stopPropagation(); band.toggle(); };
    var dragging = false;
    function fracAt(e) { var r = prog.getBoundingClientRect(); return r.width ? Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) : 0; }
    listen(prog, 'pointerdown', function (e) {
      if (band.mode() === 'jam') return;
      dragging = true; prog.classList.add('scrubbing');
      try { prog.setPointerCapture(e.pointerId); } catch (x) {}
      e.preventDefault(); paintTime(fracAt(e));
    });
    listen(prog, 'pointermove', function (e) { if (dragging) paintTime(fracAt(e)); });
    listen(prog, 'pointerup', function (e) { if (!dragging) return; dragging = false; prog.classList.remove('scrubbing'); band.seek(fracAt(e)); paintTime(); });
    listen(prog, 'pointercancel', function () { dragging = false; prog.classList.remove('scrubbing'); paintTime(); });
    listen(prog, 'click', function (e) { e.stopPropagation(); });
    $('[data-bdloop]').onclick = function () {
      var p = band.position(); band.loop(!p.looping); paintSections(band.position());
      say(!p.looping ? 'Looping ' + whereText(p.inst) + '.' : '');
    };
    $('[data-bdend]').onclick = function () { band.finish(); paintSections(band.position()); say('Ending after this section.', true); };
    Array.prototype.forEach.call(root.querySelectorAll('[data-bdbuild]'), function (b) {
      b.onclick = function () {
        var kind = b.getAttribute('data-bdbuild');
        band.direct(kind);
        var q = band.position(); paintSections(q);
        say(q.direction ? (kind === 'Build' ? 'The next section gets bigger.' : 'The next section strips back.') : '', true);
      };
    });
    $('[data-bdnew]').onclick = function () {
      band.setSound({ seed: 1 + Math.floor(Math.random() * 999999) });
      say(band.status() === 'playing' ? 'Same song, new take from the next bar.' : 'Same song, new take.');
    };
    $('[data-bdmore]').onclick = function () {
      var box = $('[data-bdpanel]'), open = box.hidden;
      box.hidden = !open;
      this.classList.toggle('on', open); this.setAttribute('aria-expanded', String(open));
    };
    $('[data-bdslow]').onclick = function () { band.setBpm(band.bpm() - TEMPO_STEP); paintControls(); paintTime(); };
    $('[data-bdfast]').onclick = function () { band.setBpm(band.bpm() + TEMPO_STEP); paintControls(); paintTime(); };

    Object.keys(session.muted).forEach(function (l) { band.setMute(l, session.muted[l]); });
    fillPicks(); paintAll();
    if (o.section) { band.goTo(o.section, o.occurrence || 0); if (o.practice) band.loop(true); paintAll(); }
    var first = band.position();
    hooks.scale(Guide().sectionMode(first.inst.chords, score.tonic, score.mode));
    paintChord(first);
    if (o.play) band.play(); else paintState({ status: band.status() }); // cued: the button says Play

    var mineNow = current = { transport: band, score: score, title: track.title || '' };
    return {
      transport: band,
      // The Studio drew a different key or scale: say again what this section wants.
      refresh: function () { var p = band.position(); hooks.scale(Guide().sectionMode(p.inst.chords, score.tonic, score.mode)); paintChord(p); },
      dispose: function () {
        if (gone) return;
        gone = true; onDownload = null;
        if (current === mineNow) current = null;
        if (timer) clearInterval(timer);
        cleanup.forEach(function (fn) { fn(); });
        letSleep();
        band.dispose();
      }
    };
  }

  var API = {
    FLAG: FLAG, on: on, setOn: setOn, startVisit: startVisit, songs: songs, song: song, own: own, inStation: inStation,
    link: link, renderStations: renderStations, panelHtml: panelHtml, cueText: cueText, wire: wire,
    now: function () { return current; },
    bag: function (r) { return Score().bag(r); }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (typeof window !== 'undefined') window.BandUI = API;
})(typeof window !== 'undefined' ? window : this);
