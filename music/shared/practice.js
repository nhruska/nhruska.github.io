/* =====================================================================
 * practice.js  -  the Practice tab: six endless drills, no LLM.
 * ---------------------------------------------------------------------
 *   Find the note   the app names a note and a string, the player plays it,
 *                   the mic checks the note (note-listener.js).
 *   Find the chord  the app names a chord, the player picks its shape.
 *   Hear the mode   the app plays a scale from a clear root, the player
 *                   names it.
 *   Hear the change the app strums home, a chord, home. The player names
 *                   the one in the middle.
 *   Strum in time   the app strums a pattern for two bars, the player taps it
 *                   for two more and sees which taps were early or late.
 *   Build it        "a 12-bar blues in A": the player taps the chords, the
 *                   app checks them (practice-theory.js checkBuild).
 *
 * This file is only the screens and the wiring. What is asked, what counts
 * as right, when a missed item returns and what the mic may claim all live
 * in the pure modules it composes (practice-engine / practice-theory /
 * note-listener), each tested in Node.
 *
 * THE RULES THIS FILE KEEPS:
 *   - ONE MIC OWNER. Practice asks the Tune tab to let go before it takes
 *     the mic (Tuner.stop), and releases it on Stop, on leaving the tab, on
 *     Back, and when the app goes to the background.
 *   - NEVER CLAIM WHAT THE MIC CANNOT KNOW. It hears a note, not a string,
 *     and octaves are unreliable. The screen says so, and any octave counts.
 *   - NO MIC IS A REAL MODE, not an error page: the player checks themselves.
 *   - LEVELS CHANGE HOW MUCH HELP SHOWS. Nothing is locked at any level. The
 *     level is the app's one Guidance level: change it here or in Settings.
 *   - IT SOUNDS AND LOOKS LIKE THE REST OF THE APP: the chord pack's strum and
 *     tone, the Compose chord chips and strip, the Settings segmented control.
 *   - FEEDBACK IS WORDS (plus an icon), never color alone. A wrong answer
 *     teaches in one line and moves on.
 *   - Progress shown is only the round result and the pairs still being
 *     mixed up. No scores, no streaks, no bars.
 *
 *   Practice.mount({ el, profile, pack, diagram })   pack = the chord pack
 *                               (playChord, playFreq), diagram(frets, opts) -> Element
 *   Practice._sim                               test seam (see the bottom)
 *
 * Storage: music.practice.v1 (PracticeEngine.load/save). Additive, read
 * defensively, inside the backup's music. prefix.
 * ===================================================================== */
(function (root) {
  'use strict';

  var doc = root.document;
  var PE = root.PracticeEngine, PT = root.PracticeTheory, NL = root.NoteListener;

  var DRILLS = {
    find: { title: 'Find the note' },
    chord: { title: 'Find the chord' },
    mode: { title: 'Hear the mode' },
    change: { title: 'Hear the change' },
    strum: { title: 'Strum in time' },
    build: { title: 'Build it' }
  };
  var LEVEL_NAME = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' };
  var TAB = 'drill';                     // the tab's internal id ("practice" is the song view)
  var NAV_TAG = 'drill-session';

  var el = null, profile = null, pack = null, drawDiagram = null;
  var state = null;                      // persisted (PracticeEngine state)
  var view = 'home', drill = null;
  var eng = null, sess = null, cur = null;
  var itemsById = {}, chordPool = [];
  var timers = [];
  var play = null;                       // the phrase now sounding, if any
  var forced = null;                     // test seam: the next question's id
  var navOpen = false;                   // this session's Back-button layer is open
  var focusInTab = false;                // the player is driving the tab from a keyboard
  var rng = Math.random;
  var simClock = null;
  // the mic: want = the player's choice for this session, status = what is true now
  var mic = { want: false, status: 'off', stream: null, ctx: null, an: null, buf: null, raf: 0, last: 0, quietAt: 0, silent: false };
  var SILENT_AFTER_MS = 6000;   // this long with no signal at all and the player is told, not left waiting
  var listener = null;

  function now() { return simClock != null ? simClock : (root.performance && root.performance.now ? root.performance.now() : Date.now()); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(sel) { return el ? el.querySelector(sel) : null; }
  // Replace a region's markup without dropping keyboard focus on the floor.
  // If focus was inside, it lands on the same control again, else on the
  // region's main action, so a keyboard or switch user is never sent back to
  // the top of the page by a re-render.
  function repaint(box, html) {
    if (!box) return;
    var a = doc.activeElement, had = a && box.contains(a) ? (a.getAttribute('data-act') || '') + '|' + (a.getAttribute('data-mode') || a.getAttribute('data-slot') || a.getAttribute('data-roman') || a.getAttribute('data-ok') || a.getAttribute('data-pick') || '') : null;
    box.innerHTML = html;
    if (had == null) return;
    var want = had.split('|'), list = box.querySelectorAll('button:not([disabled])'), pick = null, i;
    for (i = 0; i < list.length && !pick; i++) {
      var b = list[i], key = b.getAttribute('data-mode') || b.getAttribute('data-slot') || b.getAttribute('data-roman') || b.getAttribute('data-ok') || b.getAttribute('data-pick') || '';
      if (b.getAttribute('data-act') === want[0] && key === want[1]) pick = b;
    }
    pick = pick || box.querySelector('.btn.red:not([disabled])') || box.querySelector('[data-act="show"]') || list[0];
    if (pick) pick.focus();
  }
  function later(fn, ms) { var t = root.setTimeout(function () { timers = timers.filter(function (x) { return x !== t; }); fn(); }, ms); timers.push(t); return t; }
  function clearTimers() { timers.forEach(function (t) { root.clearTimeout(t); }); timers = []; }
  // ONE level for the whole app (GuidanceLevel, the Settings > Guidance level
  // choice). Practice shows it, sets it and follows it, and keeps no copy.
  function level() {
    var g = root.GuidanceLevel ? root.GuidanceLevel.get() : null;
    return LEVEL_NAME[g] ? g : 'beginner';
  }
  function save() { PE.save(state); }
  function buzz() { try { if (root.navigator && root.navigator.vibrate) root.navigator.vibrate(30); } catch (e) { /* no haptics */ } }

  var ICON = {
    ok: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    no: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    hint: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5v.5"/></svg>',
    mic: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
    down: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v16M6 14l6 6 6-6"/></svg>',
    up: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20V4M6 10l6-6 6 6"/></svg>',
    play: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>'
  };

  /* =====================================================================
   * sound: the app's own voices, never one made up for a drill
   *   a chord   pack.playChord - the strum every chord in the app makes
   *   a note    pack.playFreq  - the app's single-note tone
   *   a scale   Sound          - the voice of the Studio and Compose scale button
   * ===================================================================== */
  var CHORD_GAP_MS = 650;    // chord to chord, as the song view plays a section
  var CHANGE_GAP_MS = 950;   // slower where the ear has to judge each chord
  var CHORD_RING_MS = 1600;  // how long a strum is clearly heard
  var ringUntil = 0;         // wall clock: a strum cannot be cut, so the next question waits for it
  var warm = false;          // this session's hold on the strum engine (instant first tap)
  function warmOn() { if (!warm && root.ChordAudio && root.ChordAudio.keepWarm) { root.ChordAudio.keepWarm(); warm = true; } }
  function warmOff() { if (warm) { warm = false; root.ChordAudio.releaseWarm(); } }
  function stopSound() { var p = play; play = null; if (p) { try { p.stop(); } catch (e) { /* already stopped */ } } }
  // the app is about to make sound: the listener must not hear it as an answer
  function holdMic(seconds) { if (listener && mic.status === 'on') listener.hold(now() + seconds * 1000 + 250); }
  function playNote(hz) {
    stopSound();
    if (!pack) return;
    holdMic(1.1);
    pack.playFreq(hz, 1.1);
  }
  function strum(token) {
    if (!pack || !token) return;
    ringUntil = Date.now() + CHORD_RING_MS;
    pack.playChord(token);
  }
  // chord tokens one after another. onChord(i) as each starts, onDone() once at the end or on stop.
  function playChords(tokens, onChord, onDone, gap) {
    stopSound();
    gap = gap || CHORD_GAP_MS;
    var ts = [], ended = false, mine = { stop: finish };
    function finish() {
      if (ended) return;
      ended = true; ts.forEach(function (t) { root.clearTimeout(t); });
      if (play === mine) play = null;
      if (onDone) onDone();
    }
    play = mine;
    tokens.forEach(function (tk, i) {
      function hit() { strum(tk); if (onChord) onChord(i); }
      if (i === 0) hit(); else ts.push(root.setTimeout(hit, i * gap));
    });
    ts.push(root.setTimeout(finish, tokens.length * gap));
  }
  // a scale phrase, then its home chord (a token) if there is one
  function playScale(events, homeToken, onDone) {
    stopSound();
    if (!root.Sound || !root.Sound.playPhrase || !events.length) { if (onDone) onDone(); return; }
    var mine = root.Sound.playPhrase(events, {
      onStop: function (finished) {
        if (play === mine) play = null;
        if (finished && homeToken) playChords([homeToken], null, onDone);
        else if (onDone) onDone();
      }
    });
    play = mine;
  }

  /* =====================================================================
   * keep the screen awake during a round
   * ---------------------------------------------------------------------
   * With the mic checking the answers a round is hands free: both hands
   * are on the instrument and nothing touches the screen, so the phone
   * would dim and lock, the page would go hidden, and the mic would be let
   * go mid-question. The lock is asked for per round and dropped on every
   * exit. A browser without it, or one that refuses (battery saver), just
   * carries on as before.
   * ===================================================================== */
  var wake = null, wakeAsking = false;
  function wakeOn() {
    try {
      var nav = root.navigator;
      if (wake || wakeAsking || !nav || !nav.wakeLock || !nav.wakeLock.request || doc.hidden) return;
      wakeAsking = true;
      nav.wakeLock.request('screen').then(function (w) {
        wakeAsking = false;
        if (!w) return;
        if (!inSession() || doc.hidden) { try { w.release(); } catch (e) { /* already gone */ } return; }
        wake = w;
        // the browser drops the lock itself when the page is hidden
        if (w.addEventListener) w.addEventListener('release', function () { if (wake === w) wake = null; });
      }, function () { wakeAsking = false; });
    } catch (e) { wakeAsking = false; }
  }
  function wakeOff() {
    var w = wake; wake = null;
    if (w) { try { w.release(); } catch (e) { /* already gone */ } }
  }

  /* =====================================================================
   * the microphone (one owner at a time)
   * ===================================================================== */
  function micSupported() { return !!(root.navigator && root.navigator.mediaDevices && root.navigator.mediaDevices.getUserMedia); }
  function micLive() { return !!mic.stream; }
  function micStop() {
    if (mic.raf) { root.cancelAnimationFrame(mic.raf); mic.raf = 0; }
    if (mic.stream) { try { mic.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { /* gone */ } }
    if (mic.ctx) { try { mic.ctx.close(); } catch (e) { /* closed */ } }
    mic.stream = null; mic.ctx = null; mic.an = null; mic.buf = null;
    mic.quietAt = 0; mic.silent = false;
  }
  function setMicStatus(s) { mic.status = s; paintMic(); }
  function micStart() {
    if (micLive() || mic.status === 'starting') return;
    if (!NL || !root.Tuner || !root.Tuner.dsp) { setMicStatus('none'); return; }
    if (!micSupported()) { setMicStatus(root.isSecureContext === false ? 'insecure' : 'none'); return; }
    // one mic owner: the Tune tab lets go first
    try { if (root.Tuner.micActive && root.Tuner.micActive()) root.Tuner.stop(); } catch (e) { /* tuner not running */ }
    setMicStatus('starting');
    var mySess = sess;
    root.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).then(function (stream) {
      // the player may have stopped, left, or turned the mic off while the prompt was up
      if (sess !== mySess || view !== 'find' || !mic.want || doc.hidden) { stream.getTracks().forEach(function (t) { t.stop(); }); if (mic.status === 'starting') setMicStatus('off'); return; }
      var AC = root.AudioContext || root.webkitAudioContext;
      mic.stream = stream;
      // The device can take the mic away (unplugged, a call, another app). Say so
      // and fall back to checking yourself, never a "Listening" that hears nothing.
      stream.getTracks().forEach(function (t) {
        t.addEventListener('ended', function () { if (mic.stream === stream) { micStop(); setMicStatus('lost'); } });
      });
      mic.ctx = new AC();
      var src = mic.ctx.createMediaStreamSource(stream);
      mic.an = mic.ctx.createAnalyser(); mic.an.fftSize = 4096;
      src.connect(mic.an);
      mic.buf = new Float32Array(mic.an.fftSize);
      if (mic.ctx.state === 'suspended' && mic.ctx.resume) mic.ctx.resume();
      mic.last = 0;
      setMicStatus('on');
      if (cur && listener) { listener.setTarget(cur.item.midi); listener.arm(now(), 250); }
      mic.raf = root.requestAnimationFrame(micLoop);
    }).catch(function (err) {
      micStop();
      var name = err && err.name;
      setMicStatus(name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError' ? 'blocked' : 'none');
    });
  }
  function micLoop(t) {
    if (!mic.an) return;
    mic.raf = root.requestAnimationFrame(micLoop);
    if (t - mic.last < 30) return;        // about 30 looks a second is plenty, and kind to a phone
    mic.last = t;
    mic.an.getFloatTimeDomainData(mic.buf);
    micQuiet(mic.buf, t);
    onAudio(mic.buf, mic.ctx.sampleRate, now());
  }
  // A working mic always carries some hiss. Flat zero for seconds means muted,
  // rerouted, or a stalled audio context: tell the player instead of waiting.
  function micQuiet(buf, t) {
    var live = false;
    for (var i = 0; i < buf.length; i += 8) { if (buf[i] > 1e-5 || buf[i] < -1e-5) { live = true; break; } }
    if (live) { mic.quietAt = 0; if (mic.silent) { mic.silent = false; paintMic(); } return; }
    if (!mic.quietAt) mic.quietAt = t;
    else if (!mic.silent && t - mic.quietAt > SILENT_AFTER_MS) { mic.silent = true; paintMic(); }
  }
  // Every frame of audio enters here: the live mic loop and the test seam alike.
  function onAudio(buf, sr, ms) {
    if (!listener || view !== 'find' || !cur) return;
    var e = listener.feedAudio(buf, sr, ms);
    var m = $('.dr-meter i');
    if (m) m.style.transform = 'scaleX(' + listener.level().toFixed(2) + ')';
    if (e) onHeard(e);
  }
  var MIC_TEXT = {
    starting: 'Starting the mic...',
    on: 'Listening. Play one note and let it ring.',
    off: 'Mic off. You check yourself.',
    paused: 'Mic paused.',
    blocked: 'The mic is blocked, so you check yourself. Allow the mic in your browser settings to have the app listen.',
    none: 'No mic found, so you check yourself.',
    lost: 'The mic stopped, so you check yourself. Tap Use the mic to try again.',
    silent: 'Nothing is reaching the mic yet. Play a note, or check that the mic is not muted.',
    insecure: 'The mic needs a secure (https) page, so you check yourself.'
  };
  function paintMic() {
    var box = $('.dr-mic'); if (!box) return;
    box.setAttribute('data-mic', mic.status);
    var quiet = mic.status === 'on' && mic.silent;
    if (quiet) box.setAttribute('data-silent', '1'); else box.removeAttribute('data-silent');
    var t = $('.dr-micTxt'); if (t) t.textContent = MIC_TEXT[quiet ? 'silent' : mic.status] || '';
    var b = $('.dr-micBtn');
    if (b) b.textContent = (mic.status === 'on' || mic.status === 'starting') ? 'Turn mic off' : 'Use the mic';
    var cap = $('.dr-cap'); if (cap) cap.hidden = mic.status !== 'on';
    paintFindActions();
  }
  function selfCheck() { return mic.status !== 'on'; }

  /* =====================================================================
   * home
   * ===================================================================== */
  function mixPhrase(d, m) {
    if (d === 'find') return m.asked + ' played as ' + m.given;
    if (d === 'chord') return m.asked + ' and ' + m.given;
    if (d === 'strum') return m.asked + ', ' + m.given;
    if (d === 'change') return m.asked + ' heard as ' + m.given;
    // Dorian and Mixolydian are names; major and minor are plain words mid-sentence
    if (d === 'mode') return m.asked + ' heard as ' + (m.given === 'Major' || m.given === 'Minor' ? m.given.toLowerCase() : m.given);
    return m.asked + ', not the ' + m.given;
  }
  function blurb(d, lv) {
    if (d === 'find') return 'The app names a note. You play it.';
    if (d === 'chord') return 'The app names a chord. You pick its shape.';
    if (d === 'change') return 'Hear three chords. Name the middle one.';
    if (d === 'strum') return 'Hear a strum pattern. Tap along in time.';
    if (d === 'mode') return lv === 'beginner' ? 'Hear a scale. Say if it is major or minor.' : 'Hear a scale. Name its mode.';
    return lv === 'beginner' ? 'Put the chords of a song in order.' : 'Tap out the chords of a progression.';
  }
  function renderHome() {
    view = 'home'; drill = null;
    var lv = level(), h = '';
    h += '<div class="dr-home">';
    h += '<div class="dr-lvl"><div class="setLbl" id="drLvlLbl">Guidance level</div>';
    h += '<div class="themeSeg dr-seg" role="radiogroup" aria-labelledby="drLvlLbl">';
    PT.LEVELS.forEach(function (k) {
      h += '<button type="button" role="radio" data-act="level" data-level="' + k + '" class="thSeg' + (k === lv ? ' on' : '') + '" aria-checked="' + (k === lv) + '">' + LEVEL_NAME[k] + '</button>';
    });
    h += '</div><p class="setHint">Changes how much help you get. Same as in Settings.</p></div>';
    Object.keys(DRILLS).forEach(function (d) {
      var m = PE.topMix(state.drills[d], d === 'find' || d === 'chord' ? profile.id + '|' : null);
      h += '<button type="button" class="dr-card" data-act="start" data-drill="' + d + '">'
        + '<span class="dr-cardT">' + DRILLS[d].title + '</span>'
        + '<span class="dr-cardS">' + esc(blurb(d, lv)) + '</span>'
        + (m ? '<span class="dr-cardM">' + (d === 'strum' ? 'Still slipping: ' : 'Still mixing up: ') + esc(mixPhrase(d, m)) + '</span>' : '')
        + '</button>';
    });
    h += '</div>';
    el.innerHTML = h;
  }

  /* =====================================================================
   * a session (shared by every drill)
   * ===================================================================== */
  function top(d) {
    return '<div class="dr-top"><h2 class="dr-title" tabindex="-1">' + DRILLS[d].title + '</h2>'
      + '<button type="button" class="btn dr-stop" data-act="stop">Stop</button></div>';
  }
  function say(kind, text) {
    var fb = $('.dr-fb'); if (!fb) return;
    fb.className = 'dr-fb' + (kind ? ' is-' + kind : '');
    fb.innerHTML = text ? (kind === 'good' ? ICON.ok : kind === 'bad' ? ICON.no : kind === 'nudge' ? ICON.hint : '') + '<span>' + esc(text) + '</span>' : '';
    // the screen-reader line: one polite region for questions and feedback alike
    var sr = $('.dr-sr'); if (sr) sr.textContent = text || '';
  }
  function announce(text) { var sr = $('.dr-sr'); if (sr) sr.textContent = text; }
  function mergeStats() {
    var st = eng.stats(), dst = state.drills[drill].items;
    Object.keys(st).forEach(function (id) { dst[id] = st[id]; });
  }
  // kind: 'right' | 'wrong' | 'helped'. mix: { key, asked, given } for a named wrong answer.
  function score(id, kind, mix) {
    eng.answer(id, kind);
    sess.record({ ok: kind === 'right', helped: kind === 'helped', asked: mix && mix.asked, given: mix && mix.given, key: mix && mix.key });
    mergeStats();
    if (kind === 'right') PE.noteMix(state.drills[drill], id + '>', null, null, true, Date.now());
    else if (kind === 'wrong' && mix) PE.noteMix(state.drills[drill], mix.key, mix.asked, mix.given, false, Date.now());
    save();
  }
  // What this round can ask, at the level now set.
  function fillPool(d) {
    var lv = level(), ids;
    itemsById = {};
    if (d === 'find') {
      var items = PT.findItems(profile, lv);
      items.forEach(function (it) { itemsById[it.id] = it; });
      ids = items.map(function (it) { return it.id; });
    } else if (d === 'chord') {
      chordPool = PT.chordItems(profile, lv);
      chordPool.forEach(function (it) { itemsById[it.id] = it; });
      ids = chordPool.map(function (it) { return it.id; });
    } else if (d === 'mode') ids = PT.modeItems(lv);
    else if (d === 'change') ids = PT.changeItems(lv);
    else if (d === 'strum') ids = PT.strumItems(lv);
    else ids = PT.buildItems(lv);
    eng = PE.create({
      items: ids, stats: state.drills[d].items, rng: function () { return rng(); }, now: function () { return Date.now(); },
      minGap: d === 'mode' || d === 'change' ? 0 : 1, maxRun: 2
    });
  }
  // The level changed, here or in Settings. Home shows it. A round under way
  // carries on at the new level with a fresh question, its score kept.
  function onLevel() {
    if (view === 'home') { renderHome(); return; }
    if (!inSession()) return;
    clearTimers(); stopSound();
    fillPool(view);
    if (view === 'find') findNext();
    else if (view === 'chord') chordNext();
    else if (view === 'mode') modeNext(true);     // silent: Settings is open on top
    else if (view === 'change') changeNext(true);
    else if (view === 'strum') strumNext(true);
    else buildNext();
  }
  function startSession(d) {
    clearTimers(); stopSound();
    drill = d; view = d; cur = null;
    sess = PE.session();
    fillPool(d);
    if (root.NavHistory && root.NavHistory.open) { root.NavHistory.open(NAV_TAG, rawEnd); navOpen = true; }
    if (d === 'find') {
      listener = (NL && root.Tuner && root.Tuner.dsp) ? NL.create({ dsp: root.Tuner.dsp, band: NL.bandFor(profile.strings, 12) }) : null;
      mic.want = state.mic !== 'off';
      mic.status = 'off';
      el.innerHTML = top(d) + findShell();
      findNext();
      if (mic.want) micStart(); else paintMic();
    } else {
      warmOn();
      var roots = PT.modeRoots(level());
      sess.root = roots[Math.floor(rng() * roots.length) % roots.length];   // where home stays, in the two ear drills
      el.innerHTML = top(d) + '<div class="dr-body" id="drBody"></div><p class="dr-sr" role="status" aria-live="polite"></p>';
      if (d === 'chord') chordNext();
      else if (d === 'mode') modeNext();
      else if (d === 'change') changeNext();
      else if (d === 'strum') strumNext();
      else buildNext();
    }
    wakeOn();
    var t = $('.dr-title'); if (t) t.focus();
  }
  // The one way a session ends. Safe to call twice (Back, Stop and leaving
  // the tab can all arrive for the same session).
  function rawEnd() {
    navOpen = false;
    wakeOff();
    if (view === 'home' || view === 'summary') return;
    clearTimers(); stopSound(); warmOff(); micStop(); mic.status = 'off'; listener = null;
    var sum = sess ? sess.summary() : null;
    cur = null;
    if (sum && sum.asked > 0) renderSummary(sum); else renderHome();
  }
  function stop() {
    // Stop and the Back button share one path, so the history entry opened
    // for the session is always consumed.
    if (navOpen && root.NavHistory && root.NavHistory.dismiss && root.NavHistory.depth && root.NavHistory.depth() > 0) root.NavHistory.dismiss();
    else rawEnd();
  }

  function renderSummary(sum) {
    var d = drill, h = '';
    view = 'summary';
    var parts = [sum.right + ' right', sum.wrong + ' missed'];
    if (sum.helped) parts.push(sum.helped + ' shown');
    h += '<div class="dr-sum"><h2 class="dr-title" tabindex="-1">Round over</h2>';
    h += '<p class="dr-sumLine">' + sum.asked + ' asked. ' + parts.join(', ') + '.</p>';
    if (sum.mixups.length) {
      h += '<div class="progLbl">' + (d === 'strum' ? 'Slipped this round' : 'Mixed up this round') + '</div><ul class="dr-mixList">';
      sum.mixups.slice(0, 5).forEach(function (m) {
        h += '<li>' + esc(mixPhrase(d, m)) + (m.n > 1 ? ' <span class="dr-times">' + m.n + ' times</span>' : '') + '</li>';
      });
      h += '</ul>';
    } else if (!sum.wrong && !sum.helped) h += '<p class="dr-note">Nothing missed this round.</p>';
    if (sum.wrong || sum.helped) h += '<p class="dr-note">The ones you missed will come up more often.</p>';
    h += '<div class="dr-acts"><button type="button" class="btn ghost" data-act="home">Done</button>'
      + '<button type="button" class="btn red" data-act="start" data-drill="' + d + '">Go again</button></div></div>';
    el.innerHTML = h;
    var t = $('.dr-title'); if (t) t.focus();
  }

  /* =====================================================================
   * FIND THE NOTE
   * ===================================================================== */
  function findShell() {
    return '<div class="dr-mic" data-mic="off">' + ICON.mic + '<span class="dr-micTxt"></span>'
      + '<span class="dr-meter" aria-hidden="true"><i></i></span>'
      + '<button type="button" class="btn ghost dr-micBtn" data-act="mic">Use the mic</button></div>'
      + '<div class="dr-ask" id="drAsk"></div>'
      // the buttons sit ABOVE the feedback and the diagram so they never move
      + '<div class="dr-acts" id="drActs"></div>'
      + '<p class="dr-fb"></p><p class="dr-sr" role="status" aria-live="polite"></p>'
      + '<p class="dr-cap" hidden>The mic hears the note, not the string. Any octave counts.</p>'
      + '<div class="dr-reveal" id="drReveal"></div>';
  }
  function findNext() {
    var id = forced && itemsById[forced] ? forced : eng.next(); forced = null;
    var it = itemsById[id];
    cur = { id: id, item: it, phase: 'ask', scored: false };
    var lv = level(), maxFret = PT.FIND_MAX_FRET[lv];
    var ask = $('#drAsk');
    ask.classList.remove('is-shown');
    ask.innerHTML = '<div class="dr-askK">Play</div><div class="dr-askNote">' + esc(it.label) + '</div>'
      + '<div class="dr-askStr">on the ' + esc(it.stringLabel) + '</div>'
      + (lv === 'advanced' ? '' : '<div class="dr-askHint">' + (PT.isDroneString(profile, it.string) ? 'This string is played open.' : 'Open string to fret ' + maxFret + '.') + '</div>');
    $('#drReveal').innerHTML = '';
    say('', '');
    announce('Play ' + it.label + ' on the ' + it.stringLabel + '.');
    if (listener) { listener.setTarget(it.midi); listener.arm(now(), 150); }
    var lost = doc.activeElement === doc.body || doc.activeElement == null;
    paintFindActions();
    if (lost && focusInTab) { var fb = $('#drActs button'); if (fb) fb.focus(); }
  }
  function paintFindActions() {
    var box = $('#drActs'); if (!box || view !== 'find' || !cur) return;
    var h = '<button type="button" class="btn ghost" data-act="hear">Hear it</button>';
    if (cur.phase === 'ask') h += '<button type="button" class="btn" data-act="show">Show me</button>';
    else if (cur.phase === 'shown' && selfCheck() && !cur.scored) {
      h += '<button type="button" class="btn" data-act="self" data-ok="0">Missed it</button><button type="button" class="btn red" data-act="self" data-ok="1">Got it</button>';
    } else if (cur.phase !== 'done') h += '<button type="button" class="btn red" data-act="next">Next</button>';
    repaint(box, h);
  }
  function findReveal() {
    var box = $('#drReveal'); if (!box || box.firstChild) return;
    var ask = $('#drAsk'); if (ask) ask.classList.add('is-shown');   // the range hint has done its job
    try { var d = drawDiagram(PT.findFrets(profile, cur.item), { size: 'big', name: cur.item.label }); if (d) box.appendChild(d); } catch (e) { /* the line of text still says where it is */ }
  }
  function findAdvance(ms) { cur.phase = 'done'; paintFindActions(); later(function () { if (view === 'find') findNext(); }, ms); }
  function onHeard(e) {
    if (!cur || cur.phase === 'done') return;
    if (e.type === 'unclear') { if (cur.phase === 'ask') say('nudge', 'Did not catch that. Mute the other strings and play it again.'); return; }
    var chk = PT.checkFind(cur.item, e.midi), it = cur.item;
    if (chk.ok) {
      buzz();
      if (!cur.scored) { cur.scored = true; score(cur.id, cur.phase === 'ask' ? 'right' : 'helped'); say('good', 'Yes. That is ' + it.label + '.'); }
      else say('good', 'There it is.');
      findAdvance(950);
      return;
    }
    if (cur.phase === 'ask') {
      var heard = PT.noteLabel(chk.heardPc);
      cur.scored = true; cur.phase = 'shown';
      score(cur.id, 'wrong', { key: cur.id + '>' + chk.heardPc, asked: it.label, given: heard });
      say('bad', 'That was ' + heard + '. ' + PT.findWhere(it));
      findReveal(); paintFindActions();
    }
    // a second wrong note changes nothing: the answer is already on screen
    if (listener) listener.arm(now(), 300);
  }
  function findShow() {
    if (!cur || cur.phase !== 'ask') return;
    cur.phase = 'shown';
    // with the mic on this is help (the note comes back sooner); checking
    // yourself, it is simply how the answer is seen, and they say how it went
    if (!selfCheck()) { cur.scored = true; score(cur.id, 'helped'); }
    say('', PT.findWhere(cur.item));
    findReveal(); paintFindActions();
    if (listener) listener.arm(now(), 300);
  }
  function findSelf(ok) {
    if (!cur || cur.scored) return;
    cur.scored = true;
    score(cur.id, ok ? 'right' : 'wrong');
    findNext();
  }
  function findHear() {
    if (!cur) return;
    playNote(cur.item.hz);
  }
  function micToggle() {
    if (mic.status === 'on' || mic.status === 'starting') { mic.want = false; state.mic = 'off'; save(); micStop(); setMicStatus('off'); }
    else { mic.want = true; state.mic = null; save(); micStart(); }
  }

  /* =====================================================================
   * HEAR THE MODE
   * ===================================================================== */
  // home for the next ear question: it stays put, except at advanced where it
  // moves every time
  function nextRoot(lv) {
    if (lv !== 'advanced') return sess.root;
    var roots = PT.modeRoots(lv), prev = cur && cur.root, r, guard = 0;
    do { r = roots[Math.floor(rng() * roots.length) % roots.length]; } while (r === prev && ++guard < 8);
    return r;
  }
  function modeNext(quiet) {
    var lv = level();
    var id = forced && PT.MODE_NAME[forced] ? forced : eng.next(); forced = null;
    cur = { id: id, root: nextRoot(lv), phase: 'ask', scored: false, picked: null };
    renderMode();
    announce(lv === 'beginner' ? 'Listen. Major or minor?' : 'Listen. Which mode is it?');
    if (!quiet) later(modePlay, Math.max(250, ringUntil - Date.now()));   // never over the last home chord
  }
  function modePlay() {
    if (view !== 'mode' || !cur) return;
    stopSound();   // first, so the phrase it ends cannot clear this one's marker
    var b = $('[data-act="again"]');
    if (b) b.classList.add('is-playing');
    playMode(cur.id, function () { var x = $('[data-act="again"]'); if (x) x.classList.remove('is-playing'); });
  }
  function playMode(mode, onDone) { playScale(PT.modePhrase(cur.root, mode, level()), PT.modeHome(cur.root, mode, level()), onDone); }
  function renderMode() {
    var lv = level(), opts = PT.modeItems(lv), h = '';
    // Before the answer, a root with two names shows both. Its key-correct
    // spelling depends on the mode (Db major, but C# minor), so showing it early
    // would give the answer away.
    var shownRoot = cur.phase === 'ask' ? PT.noteLabel(PT.pcOf(cur.root)) : PT.modeRootName(cur.root, cur.id);
    h += '<div class="dr-ask"><div class="dr-askK">' + (lv === 'beginner' ? 'Major or minor?' : 'Which mode is it?') + '</div>'
      + '<div class="dr-askStr">Starts and ends on ' + esc(shownRoot) + '</div></div>';
    h += '<div class="dr-acts dr-actsOne"><button type="button" class="btn dr-again" data-act="again">' + ICON.play + '<span>Play it again</span></button></div>';
    h += '<div class="dr-opts dr-opts' + opts.length + '">';
    opts.forEach(function (m) {
      var mk = choiceMark(m, cur.id, cur.picked, cur.phase);
      h += '<button type="button" class="dr-opt' + mk.cls + '" data-act="pick" data-mode="' + m + '"' + (cur.phase !== 'ask' ? ' disabled' : '') + '>'
        + '<span class="dr-optN">' + mk.icon + PT.MODE_NAME[m] + '</span>'
        + (lv === 'advanced' ? '' : '<span class="dr-optH">' + esc(PT.MODE_HINT[m]) + '</span>') + '</button>';
    });
    h += '</div><p class="dr-fb"></p>';
    h += '<div class="dr-acts" id="drActs"></div>';
    repaint($('#drBody'), h);
  }
  function modePick(m) {
    if (!cur || cur.phase !== 'ask' || !PT.MODE_NAME[m]) return;
    var ok = m === cur.id, lv = level();
    cur.picked = m; cur.scored = true;
    stopSound();
    if (ok) {
      cur.phase = 'done'; buzz();
      score(cur.id, 'right');
      renderMode();
      say('good', 'Yes. ' + PT.MODE_NAME[cur.id] + '.');
      later(function () { if (view === 'mode') modeNext(); }, 1100);
      return;
    }
    cur.phase = 'review';
    score(cur.id, 'wrong', { key: cur.id + '>' + m, asked: PT.MODE_NAME[cur.id], given: PT.MODE_NAME[m] });
    renderMode();
    say('bad', PT.modeTeach(cur.id, m, cur.root, lv));
    // hear the two side by side: the difference is the lesson
    compareActs(cur.id, PT.MODE_NAME[cur.id], m, PT.MODE_NAME[m]);
  }

  /* =====================================================================
   * shared by the drills that offer choices
   * ===================================================================== */
  // the class and icon a choice wears once the question is answered
  function choiceMark(v, id, picked, phase) {
    if (phase === 'ask') return { cls: '', icon: '' };
    if (v === id) return { cls: ' is-good', icon: ICON.ok };
    return v === picked ? { cls: ' is-bad', icon: ICON.no } : { cls: '', icon: '' };
  }
  // after a miss: hear the two side by side, then move on
  function compareActs(a, aName, b, bName) {
    $('#drActs').innerHTML = '<button type="button" class="btn" data-act="cmp" data-pick="' + esc(a) + '">Hear ' + esc(aName) + '</button>'
      + '<button type="button" class="btn" data-act="cmp" data-pick="' + esc(b) + '">Hear ' + esc(bName) + '</button>'
      + '<button type="button" class="btn red" data-act="next">Next</button>';
    // the answers are now locked, so keyboard focus moves to the way forward
    if (el.contains(doc.activeElement) || doc.activeElement === doc.body) { var nx = $('[data-act="next"]'); if (nx) nx.focus(); }
  }

  /* =====================================================================
   * FIND THE CHORD
   * ===================================================================== */
  function chordNext() {
    var id = forced && itemsById[forced] ? forced : eng.next(); forced = null;
    var it = itemsById[id];
    cur = { id: id, item: it, phase: 'ask', picked: null, opts: PT.chordChoices(chordPool, it, level(), function () { return rng(); }) };
    renderChord();
    announce('Find ' + it.label + '.');
  }
  function shapeWords(it) { return it.frets.map(function (f) { return f < 0 ? 'muted' : f === 0 ? 'open' : f; }).join(', '); }
  function renderChord() {
    var h = '<div class="dr-ask dr-askShape"><div class="dr-askK">Which shape is</div><div class="dr-askNote">' + esc(cur.item.label) + '</div></div>';
    h += '<div class="dr-opts dr-shapes">';
    cur.opts.forEach(function (o, i) {
      var m = choiceMark(o.id, cur.id, cur.picked, cur.phase), done = cur.phase !== 'ask';
      h += '<button type="button" class="dr-opt dr-shape' + m.cls + '" data-act="pick" data-pick="' + esc(o.id) + '"' + (done ? ' disabled' : '')
        + ' aria-label="' + esc((done ? o.label : 'Shape ' + (i + 1)) + ': ' + shapeWords(o)) + '"><span class="dr-optN">' + m.icon + (done ? esc(o.label) : '') + '</span></button>';
    });
    h += '</div><div class="dr-acts" id="drActs"><button type="button" class="btn ghost" data-act="hear">Hear it</button><button type="button" class="btn" data-act="show">Show me</button></div><p class="dr-fb"></p>';
    repaint($('#drBody'), h);
    var btns = el.querySelectorAll('.dr-shape');
    cur.opts.forEach(function (o, i) {
      try { btns[i].appendChild(drawDiagram(o.frets, { size: 'small' })); } catch (e) { /* the label still reads the frets */ }
    });
  }
  function chordPick(id) {
    if (!cur || cur.phase !== 'ask' || !itemsById[id]) return;
    var it = cur.item, given = itemsById[id];
    cur.picked = id;
    stopSound();
    if (id === cur.id) {
      cur.phase = 'done'; buzz();
      score(cur.id, 'right');
      renderChord(); $('#drActs').innerHTML = '<button type="button" class="btn red" data-act="next">Next</button>';
      say('good', 'Yes. That is ' + it.label + '.');
      strum(it.name);
      later(function () { if (view === 'chord') chordNext(); }, 1600);
      return;
    }
    cur.phase = 'review';
    score(cur.id, 'wrong', { key: cur.id + '>' + given.id, asked: it.label, given: given.label });
    renderChord();
    say('bad', PT.chordTeach(it, given));
    compareActs(it.id, it.label, given.id, given.label);
  }
  function chordShow() {
    if (!cur || cur.phase !== 'ask') return;
    cur.phase = 'review';
    score(cur.id, 'helped');
    renderChord();
    $('#drActs').innerHTML = '<button type="button" class="btn" data-act="hear">Hear it</button><button type="button" class="btn red" data-act="next">Next</button>';
    say('', 'The check mark is on ' + cur.item.label + '.');
    if (el.contains(doc.activeElement) || doc.activeElement === doc.body) { var nx = $('[data-act="next"]'); if (nx) nx.focus(); }
  }

  /* =====================================================================
   * HEAR THE CHANGE
   * ===================================================================== */
  function changeNext(quiet) {
    var lv = level(), id = forced && PT.changeItems('advanced').indexOf(forced) >= 0 ? forced : eng.next(); forced = null;
    cur = { id: id, root: nextRoot(lv), phase: 'ask', picked: null };
    renderChange();
    announce('Listen. Which chord is in the middle?');
    if (!quiet) later(function () { if (view === 'change') changePlay(cur.id); }, Math.max(250, ringUntil - Date.now()));
  }
  function changePlay(roman) {
    if (view !== 'change' || !cur) return;
    stopSound();
    var b = $('[data-act="again"]');
    if (b) b.classList.add('is-playing');
    playChords(PT.changePhrase(cur.root, roman), null, function () { var x = $('[data-act="again"]'); if (x) x.classList.remove('is-playing'); }, CHANGE_GAP_MS);
  }
  function renderChange() {
    var lv = level(), opts = PT.changeItems(lv), h = '';
    h += '<div class="dr-ask"><div class="dr-askK">Which chord is in the middle?</div>'
      + '<div class="dr-askStr">Starts and ends on ' + esc(PT.modeRootName(cur.root, 'major')) + '</div></div>';
    h += '<div class="dr-acts dr-actsOne"><button type="button" class="btn dr-again" data-act="again">' + ICON.play + '<span>Play it again</span></button></div>';
    h += '<div class="dr-opts dr-opts' + opts.length + '">';
    opts.forEach(function (r) {
      var m = choiceMark(r, cur.id, cur.picked, cur.phase), done = cur.phase !== 'ask', sub = '';
      if (lv !== 'advanced' || done) sub = PT.changeChord(cur.root, r) + (lv === 'beginner' ? ', ' + PT.CHANGE_HINT[r] : '');
      h += '<button type="button" class="dr-opt' + m.cls + '" data-act="pick" data-pick="' + r + '"' + (done ? ' disabled' : '') + '>'
        + '<span class="dr-optN dr-num">' + m.icon + r + '</span>' + (sub ? '<span class="dr-optH">' + esc(sub) + '</span>' : '') + '</button>';
    });
    h += '</div><p class="dr-fb"></p><div class="dr-acts" id="drActs"></div>';
    repaint($('#drBody'), h);
  }
  function changePick(r) {
    if (!cur || cur.phase !== 'ask' || PT.changeItems(level()).indexOf(r) < 0) return;
    cur.picked = r;
    stopSound();
    if (r === cur.id) {
      cur.phase = 'done'; buzz();
      score(cur.id, 'right');
      renderChange();
      say('good', 'Yes. The ' + r + ': ' + PT.changeChord(cur.root, r) + '.');
      later(function () { if (view === 'change') changeNext(); }, 1100);
      return;
    }
    cur.phase = 'review';
    score(cur.id, 'wrong', { key: cur.id + '>' + r, asked: cur.id, given: r });
    renderChange();
    say('bad', PT.changeTeach(cur.root, cur.id));
    compareActs(cur.id, cur.id, r, r);
  }

  /* =====================================================================
   * STRUM IN TIME
   * ---------------------------------------------------------------------
   * Two bars to hear, two bars to tap. Strums are placed on the audio clock a
   * little ahead (ChordAudio.strum's `at`), never on a JS timer, and a tap is
   * read from its own event time, so a busy phone does not make the player
   * look late. What counts as in time is PT.judgeStrum's business.
   * ===================================================================== */
  var STRUM_AHEAD_S = 0.15;    // how far ahead strums are handed to the audio clock
  var STRUM_SETTLE_MS = 600;   // buttons that appear as the taps end ignore a thumb still tapping
  var strumEndAt = -1e9;
  var STRUM_LEAD_S = 0.4;      // a breath before beat 1
  function perf() { return root.performance.now(); }
  // one chord per question, from the first chords every instrument has
  function strumChord() {
    var all = PT.chordItems(profile, 'beginner'), prev = cur && cur.chord, list = all.filter(function (c) { return !prev || c.name !== prev.name; });
    return list[Math.floor(rng() * list.length) % list.length] || all[0];
  }
  function strumNext(quiet) {
    var id = forced && PT.strumItem(forced) ? forced : eng.next(); forced = null;
    cur = { id: id, item: PT.strumItem(id), chord: strumChord(), phase: 'idle', scored: false, res: null, taps: [], run: null };
    renderStrum();
    if (!quiet) later(function () { if (view === 'strum') strumGo('ask'); }, Math.max(250, ringUntil - Date.now()));
  }
  // mode: 'ask' = hear it, then tap it. 'hear' = play it once, nothing asked.
  function strumGo(mode) {
    if (view !== 'strum' || !cur || !pack || !root.ChordAudio || !root.ChordAudio.ready) return;
    clearTimers(); stopSound();
    var q = cur, lv = level(), e = PT.strumEighthMs(lv) / 1000, cells = q.item.cells;
    var hear = PT.STRUM_BARS * 8, total = mode === 'ask' ? hear * 2 : 8, quietAfter = mode === 'ask' && lv === 'advanced' ? hear : total;
    var run = { mode: mode, t0: 0, heard0: 0, eighth: e * 1000, tapFrom: hear * e * 1000, timer: 0, next: 0, cell: -1 };
    var mine = { stop: function () { finish(false); } }, ended = false;
    function finish(done) {
      if (ended) return;
      ended = true; root.clearInterval(run.timer);
      if (play === mine) play = null;
      if (cur !== q || view !== 'strum') return;
      q.run = null; paintBeat(-1);
      if (mode === 'ask') { if (done) strumDone(run); else { q.phase = 'idle'; renderStrum(); } }
    }
    play = mine; q.run = run;
    if (mode === 'ask') { q.phase = 'ask'; q.taps = []; renderStrum(); announce('Listen for two bars, then tap along. ' + q.item.title + ': ' + PT.strumWords(q.item) + '.'); }
    root.ChordAudio.ready(function () {
      if (ended) return;
      var c = root.ChordAudio.clock();
      run.t0 = c.t + STRUM_LEAD_S;
      run.heard0 = perf() + (STRUM_LEAD_S + c.lag) * 1000;
      function gapAfter(i) { for (var k = 1; k <= 8; k++) if (cells.charAt((i + k) % 8) !== '.') return k; return 8; }
      function tick() {
        var t = root.ChordAudio.clock().t;
        while (run.next < total && run.t0 + run.next * e < t + STRUM_AHEAD_S) {
          var i = run.next++, at = run.t0 + i * e, ch = cells.charAt(i % 8);
          // the beat itself, so a pattern that skips a beat still has one to lean on
          if (i % 2 === 0) pack.playChord(q.chord.name, { at: at, bass: true, velocity: i % 8 === 0 ? 0.8 : 0.6, dur: e * 1.4 });
          if (ch !== '.' && i < quietAfter) pack.playChord(q.chord.name, { at: at, direction: ch === 'U' ? 'up' : 'down', velocity: i % 8 === 0 ? 0.85 : 0.7, dur: Math.max(0.3, gapAfter(i) * e) });
        }
        var n = Math.floor((perf() - run.heard0) / run.eighth);
        if (n >= 0 && n < total && n !== run.cell) { run.cell = n; paintBeat(n); }
        if (perf() > run.heard0 + total * run.eighth + (mode === 'ask' ? 150 : 0)) finish(true);
      }
      run.timer = root.setInterval(tick, 25);
      tick();
    });
  }
  // light the cell now sounding, and say what the player should be doing
  function paintBeat(n) {
    var all = el.querySelectorAll('.dr-cell'), pad = $('.dr-pad'), run = cur && cur.run;
    for (var i = 0; i < all.length; i++) all[i].classList.toggle('is-playing', n >= 0 && i === n % 8);
    if (!pad || !run || run.mode !== 'ask' || n < 0) return;
    var hear = PT.STRUM_BARS * 8, tapping = n >= hear;
    pad.classList.toggle('is-live', tapping);
    pad.querySelector('.dr-padT').textContent = tapping ? 'Tap' : n >= hear - 8 ? 'Get ready' : 'Listen';
    pad.querySelector('.dr-padN').textContent = String(Math.floor((n % 8) / 2) + 1);
  }
  function strumTap(at) {
    if (!cur || cur.phase !== 'ask' || !cur.run || !cur.run.heard0) return;
    var t = typeof at === 'number' && Math.abs(perf() - at) < 1000 ? at : perf();   // some browsers stamp events on another clock
    cur.taps.push(t - cur.run.heard0 - cur.run.tapFrom);
    var pad = $('.dr-pad');
    if (pad) { pad.classList.add('is-hit'); later(function () { pad.classList.remove('is-hit'); }, 90); }
  }
  function strumDone(run) {
    strumEndAt = perf();
    var lv = level(), res = PT.judgeStrum(cur.item, cur.taps, { eighthMs: run.eighth, windowMs: PT.STRUM_WINDOW[lv], lag: sess.lag || 0 });
    if (!res.tapped) {       // nobody tapped: that is not a wrong answer
      cur.phase = 'idle'; renderStrum();
      say('nudge', 'No taps yet. Tap the big button, or press the space bar.');
      return;
    }
    cur.res = res;
    if (res.ok) {
      cur.phase = 'done'; buzz(); sess.lag = res.lag;
      if (!cur.scored) { cur.scored = true; score(cur.id, 'right'); }
      renderStrum();
      say('good', res.bad ? 'Yes. In time, with one slip.' : 'Yes. Every strum in time.');
      later(function () { if (view === 'strum') strumNext(); }, 2200);
      return;
    }
    cur.phase = 'review';
    if (!cur.scored) {
      cur.scored = true;
      var s = PT.strumSlip(res);
      score(cur.id, 'wrong', { key: cur.id + '>' + s.cell + ':' + s.kind, asked: cur.item.title, given: PT.strumSlipWords(s) });
    }
    renderStrum();
    // most of it off is more often headphones or a lost count than bad timing
    var lost = res.bad * 2 > res.strokes.length;
    say('bad', PT.strumTeach(res) + (lost ? ' Wireless headphones can lag, so try the speaker.' : ''));
  }
  var STRUM_MARK = { early: 'early', late: 'late', missed: 'miss' };
  function strumRow(bar) {
    var h = '', res = cur.res;
    cur.item.cells.split('').forEach(function (c, i) {
      var st = res ? res.strokes.filter(function (s) { return s.bar === bar && s.cell === i; })[0] : null;
      var ex = res ? res.extras.some(function (x) { return x.bar === bar && x.cell === i; }) : false;
      var bad = (st && st.mark !== 'ok') || ex;
      h += '<span class="dr-cell' + (i % 2 ? ' is-and' : '') + (bad ? ' is-bad' : st ? ' is-good' : '') + '">'
        + '<span class="dr-cellA">' + (c === '.' ? '' : c === 'D' ? ICON.down : ICON.up) + '</span>'
        + '<span class="dr-cellN">' + (i % 2 ? '&amp;' : i / 2 + 1) + '</span>'
        + (res ? '<span class="dr-cellM">' + (st && st.mark !== 'ok' ? STRUM_MARK[st.mark] : ex ? 'extra' : st ? ICON.ok : '') + '</span>' : '') + '</span>';
    });
    return h;
  }
  function strumBarWords(bar) {
    return cur.res.strokes.filter(function (s) { return s.bar === bar; }).map(function (s) { return PT.strumPlace(s.cell) + ' ' + (s.mark === 'ok' ? 'in time' : s.mark); })
      .concat(cur.res.extras.filter(function (x) { return x.bar === bar; }).map(function (x) { return 'an extra tap on ' + PT.strumPlace(x.cell); })).join(', ');
  }
  function renderStrum() {
    var lv = level(), res = cur.res, h = '';
    h += '<div class="dr-ask dr-askStrum"><div class="dr-askStr">' + esc(cur.item.title) + '</div>';
    if (!res) h += '<div class="dr-strum" role="img" aria-label="' + esc(PT.strumWords(cur.item)) + '">' + strumRow(0) + '</div>';
    else { h += '<div class="dr-bars">'; for (var b = 0; b < PT.STRUM_BARS; b++) h += '<div class="dr-strum" role="img" aria-label="' + esc('Bar ' + (b + 1) + ': ' + strumBarWords(b)) + '">' + strumRow(b) + '</div>'; h += '</div>'; }
    if (!res) h += '<div class="dr-askHint">' + (lv === 'advanced' ? 'The strums stop after two bars. Keep tapping them.' : 'Hear it for two bars. Then tap once for every arrow.') + '</div>';
    h += '</div>';
    var busy = cur.phase === 'ask';
    h += '<button type="button" class="dr-pad" data-act="tap"' + (busy ? '' : ' disabled') + ' aria-label="Tap in time"><span class="dr-padT">' + (busy ? 'Listen' : cur.phase === 'idle' ? 'Tap here' : 'Done') + '</span><span class="dr-padN">' + (busy ? '1' : '') + '</span></button>';
    h += '<div class="dr-acts" id="drActs">';
    if (cur.phase === 'idle') h += '<button type="button" class="btn red" data-act="go">Play</button>';
    else if (cur.phase === 'review') h += '<button type="button" class="btn ghost" data-act="hear">Hear it</button><button type="button" class="btn" data-act="go">Try again</button><button type="button" class="btn red" data-act="next">Next</button>';
    else if (cur.phase === 'done') h += '<button type="button" class="btn red" data-act="next">Next</button>';
    h += '</div><p class="dr-fb"></p>';
    var had = el.contains(doc.activeElement) || doc.activeElement === doc.body;
    repaint($('#drBody'), h);
    // a keyboard player taps with the pad, then needs the way forward
    if (had && focusInTab) { var f = $(busy ? '.dr-pad' : '#drActs .btn.red'); if (f) f.focus(); }
  }

  /* =====================================================================
   * BUILD IT
   * ===================================================================== */
  function buildNext() {
    var lv = level();
    var id = forced && PT.buildItem(forced) ? forced : eng.next(); forced = null;
    var it = PT.buildItem(id), slots = [];
    for (var i = 0; i < it.bars; i++) slots.push(null);
    cur = { id: id, item: it, pal: PT.buildPalette(it, lv), slots: slots, sel: 0, hist: [], phase: 'build', scored: false, wrong: [] };
    renderBuild();
    announce('Build ' + it.form.ask + ' in ' + it.keyName + '. ' + it.bars + (it.bars > 4 ? ' bars.' : ' chords.'));
  }
  function slotWord(it) { return it.bars > 4 ? 'Bar' : 'Chord'; }
  function renderBuild() {
    var lv = level(), it = cur.item, h = '';
    h += '<div class="dr-ask dr-askBuild"><div class="dr-askK">Build</div>'
      + '<div class="dr-askForm">' + esc(it.form.ask) + ' in ' + esc(it.keyName) + '</div>';
    if (lv === 'beginner') {
      h += '<div class="dr-askHint">' + cur.pal.map(function (c) { return esc(c.roman) + ' = ' + esc(c.chord); }).join(', ') + '</div>';
      if (it.bars > 4) h += '<div class="dr-askHint dr-pattern">' + patternText(it) + '</div>';
    }
    h += '</div>';
    // the Compose strip and chips: what you built, then the chords on offer
    h += '<div class="prog dr-slots dr-cols' + (it.form.cols || it.bars) + '" id="drSlots"></div>';
    h += '<div class="ccChips dr-pal' + (cur.pal.length === 7 ? ' dr-pal7' : '') + '" id="drPal" role="group" aria-label="Chords">';
    cur.pal.forEach(function (c) {
      h += '<button type="button" class="suggChip dr-chord" data-act="chord" data-roman="' + esc(c.roman) + '" aria-label="' + esc(c.chord) + (lv === 'advanced' ? '' : ', the ' + esc(c.roman)) + '">'
        + '<span class="scName">' + esc(c.chord) + '</span>' + (lv === 'advanced' ? '' : '<span class="scRn">' + esc(c.roman) + '</span>') + '</button>';
    });
    h += '</div><div class="dr-acts" id="drActs"></div><p class="dr-fb"></p>';
    var hadFocus = el.contains(doc.activeElement);
    $('#drBody').innerHTML = h;
    paintSlots(); paintBuildActions();
    if (hadFocus) { var first = $('.dr-chord'); if (first) first.focus(); }
  }
  // the form as numbers, four bars to a line: "I I I I / IV IV I I / V IV I I"
  function patternText(it) {
    var c = PT.buildCanonical(it.form), rows = [];
    for (var i = 0; i < c.length; i += 4) rows.push(c.slice(i, i + 4).join(' '));
    return esc(rows.join(' / '));
  }
  function paintSlots() {
    var box = $('#drSlots'); if (!box) return;
    var it = cur.item, lv = level(), h = '';
    cur.slots.forEach(function (r, i) {
      var chord = r ? PT.chordForRoman(it, r) : '', bad = cur.wrong.indexOf(i) >= 0;
      var cls = 'suggChip dr-slot' + (i === cur.sel && cur.phase === 'build' ? ' is-sel' : '') + (bad ? ' is-bad' : '') + (r ? ' is-full' : '');
      var label = slotWord(it) + ' ' + (i + 1) + ': ' + (chord || 'empty') + (bad ? ', not right' : '');
      h += '<button type="button" class="' + cls + '" data-act="slot" data-slot="' + i + '" aria-label="' + esc(label) + '"' + (i === cur.sel && cur.phase === 'build' ? ' aria-current="true"' : '') + '>'
        + '<span class="dr-slotN">' + (i + 1) + '</span><span class="scName">' + (bad ? ICON.no : '') + esc(chord) + '</span>'
        + (r && lv !== 'advanced' ? '<span class="scRn">' + esc(r) + '</span>' : '') + '</button>';
    });
    repaint(box, h);
  }
  function buildFull() { return cur.slots.every(function (r) { return !!r; }); }
  function paintBuildActions() {
    var box = $('#drActs'); if (!box) return;
    var h = '';
    if (cur.phase === 'done') {
      h += '<button type="button" class="btn" data-act="bhear">Hear it</button><button type="button" class="btn red" data-act="next">Next</button>';
    } else {
      h += '<button type="button" class="btn ghost" data-act="undo"' + (cur.hist.length ? '' : ' disabled') + '>Undo</button>';
      if (cur.scored) h += '<button type="button" class="btn" data-act="answer">Show me</button>';
      else h += '<button type="button" class="btn" data-act="bhear"' + (cur.slots.some(function (r) { return !!r; }) ? '' : ' disabled') + '>Hear it</button>';
      h += '<button type="button" class="btn' + (buildFull() ? ' red' : '') + '" data-act="check"' + (buildFull() ? '' : ' disabled') + '>Check</button>';
    }
    repaint(box, h);
  }
  function buildChord(roman) {
    if (!cur || cur.phase !== 'build') return;
    if (cur.sel < 0 || cur.sel >= cur.slots.length) return;
    var i = cur.sel;
    cur.hist.push({ i: i, was: cur.slots[i] });
    cur.slots[i] = roman;
    cur.wrong = cur.wrong.filter(function (w) { return w !== i; });
    stopSound(); strum(PT.chordToken(PT.chordForRoman(cur.item, roman)));
    // move to the next slot that still needs a chord (a marked-wrong one first)
    var nextSel = -1, k;
    for (k = 0; k < cur.slots.length && nextSel < 0; k++) if (cur.wrong.indexOf(k) >= 0) nextSel = k;
    for (k = 1; k <= cur.slots.length && nextSel < 0; k++) { var j = (i + k) % cur.slots.length; if (!cur.slots[j]) nextSel = j; }
    cur.sel = nextSel < 0 ? i : nextSel;
    paintSlots(); paintBuildActions();
  }
  function buildUndo() {
    if (!cur || cur.phase !== 'build' || !cur.hist.length) return;
    var h = cur.hist.pop();
    cur.slots[h.i] = h.was; cur.sel = h.i;
    paintSlots(); paintBuildActions();
  }
  function buildCheck() {
    if (!cur || cur.phase !== 'build' || !buildFull()) return;
    var it = cur.item, res = PT.checkBuild(it, cur.slots);
    if (res.ok) {
      buzz();
      if (!cur.scored) { cur.scored = true; score(cur.id, 'right'); say('good', 'Yes. That is ' + it.form.ask + ' in ' + it.keyName + '.'); }
      else say('good', 'That is it now.');
      cur.phase = 'done'; cur.wrong = []; cur.sel = -1;
      paintSlots(); paintBuildActions();
      return;
    }
    cur.wrong = res.wrong.slice(); cur.sel = res.wrong[0];
    if (!cur.scored) {
      cur.scored = true;
      var f = res.first;
      score(cur.id, 'wrong', {
        key: cur.id + '>' + f.bar + ':' + (f.got || ''),   // "<askedId>>..." is how noteMix finds it again
        asked: it.form.title + ', ' + slotWord(it).toLowerCase() + ' ' + (f.bar + 1) + ' is the ' + f.want, given: f.got || 'nothing'
      });
    }
    say('bad', PT.buildTeach(it, res));
    paintSlots(); paintBuildActions();
  }
  function buildAnswer() {
    if (!cur || cur.phase !== 'build') return;
    var res = PT.checkBuild(cur.item, cur.slots);
    cur.slots = res.best.slice(); cur.wrong = []; cur.sel = -1; cur.phase = 'done';
    say('', 'Here is ' + cur.item.form.ask + ' in ' + cur.item.keyName + '.');
    paintSlots(); paintBuildActions();
  }
  function buildHear() {
    if (!cur) return;
    var idx = [], ev = [];
    cur.slots.forEach(function (r, i) { if (r) { idx.push(i); ev.push(PT.chordToken(PT.chordForRoman(cur.item, r))); } });
    function mark(n) {
      var all = el.querySelectorAll('.dr-slot');
      for (var i = 0; i < all.length; i++) all[i].classList.toggle('is-playing', n != null && i === idx[n]);
    }
    playChords(ev, mark, function () { mark(null); });
  }

  /* =====================================================================
   * events
   * ===================================================================== */
  function onClick(ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (!b || !el.contains(b) || b.disabled) return;
    var act = b.getAttribute('data-act');
    // a tap is the one moment a browser lets a stalled audio context start again
    if (mic.ctx && mic.ctx.state === 'suspended' && mic.ctx.resume) { try { mic.ctx.resume(); } catch (e) { /* stays stalled, the silent notice covers it */ } }
    if (act === 'level') { root.GuidanceLevel.set(b.getAttribute('data-level')); var on = $('.dr-seg .on'); if (on) on.focus(); return; }
    if (act === 'start') { startSession(b.getAttribute('data-drill')); return; }
    if (act === 'home') { renderHome(); var c = $('.dr-card'); if (c) c.focus(); return; }
    if (act === 'stop') { stop(); return; }
    if (view === 'find') {
      if (act === 'mic') micToggle();
      else if (act === 'hear') findHear();
      else if (act === 'show') findShow();
      else if (act === 'self') findSelf(b.getAttribute('data-ok') === '1');
      else if (act === 'next') { clearTimers(); findNext(); }
    } else if (view === 'mode') {
      if (act === 'again') modePlay();
      else if (act === 'pick') modePick(b.getAttribute('data-mode'));
      else if (act === 'cmp') playMode(b.getAttribute('data-pick'));
      else if (act === 'next') { clearTimers(); stopSound(); modeNext(); }
    } else if (view === 'chord') {
      var pk = itemsById[b.getAttribute('data-pick')];
      if (act === 'pick') chordPick(pk && pk.id);
      else if (act === 'hear') { stopSound(); strum(cur.item.name); }
      else if (act === 'cmp') { stopSound(); strum(pk && pk.name); }
      else if (act === 'show') chordShow();
      else if (act === 'next') { clearTimers(); stopSound(); chordNext(); }
    } else if (view === 'change') {
      if (act === 'again') changePlay(cur.id);
      else if (act === 'pick') changePick(b.getAttribute('data-pick'));
      else if (act === 'cmp') changePlay(b.getAttribute('data-pick'));
      else if (act === 'next') { clearTimers(); stopSound(); changeNext(); }
    } else if (view === 'strum') {
      // a finger lands on pointerdown and a key on keydown; a click with neither
      // behind it is a screen reader or a switch
      if (act !== 'tap' && perf() - strumEndAt < STRUM_SETTLE_MS) return;
      if (act === 'tap') { if (perf() - tapSeen > 700) strumTap(ev.timeStamp); }
      else if (act === 'go') { cur.res = null; strumGo('ask'); }
      else if (act === 'hear') strumGo('hear');
      else if (act === 'next') { clearTimers(); stopSound(); strumNext(); }
    } else if (view === 'build') {
      if (act === 'chord') buildChord(b.getAttribute('data-roman'));
      else if (act === 'slot') { if (cur.phase === 'build') { cur.sel = +b.getAttribute('data-slot'); paintSlots(); } }
      else if (act === 'undo') buildUndo();
      else if (act === 'check') buildCheck();
      else if (act === 'answer') buildAnswer();
      else if (act === 'bhear') buildHear();
      else if (act === 'next') { clearTimers(); stopSound(); buildNext(); }
    }
  }
  function inSession() { return !!DRILLS[view]; }
  var tapSeen = -1e9;                    // when a finger or key last tapped the pad
  function onDown(ev) {
    var b = view === 'strum' && ev.target && ev.target.closest ? ev.target.closest('.dr-pad') : null;
    if (!b || b.disabled) return;
    tapSeen = perf(); strumTap(ev.timeStamp);
  }
  function onKey(ev) {
    focusInTab = true;
    // while the pattern plays, the space bar and Enter tap from anywhere but another button
    if (view === 'strum' && cur && cur.phase === 'ask' && (ev.key === ' ' || ev.key === 'Enter')) {
      var on = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (!on || on.classList.contains('dr-pad')) { ev.preventDefault(); if (!ev.repeat) { tapSeen = perf(); strumTap(ev.timeStamp); } return; }
    }
    if (ev.key === 'Escape' && inSession() && el.contains(doc.activeElement)) { ev.preventDefault(); stop(); }
  }
  function onTab(ev) {
    var tab = ev && ev.detail && ev.detail.tab;
    if (tab !== TAB && inSession()) { navOpen = false; rawEnd(); }   // leaving the tab ends the round and frees the mic
  }
  function onVisibility() {
    if (!inSession()) return;
    if (doc.hidden) {
      stopSound(); wakeOff();
      if (micLive() || mic.status === 'starting') { micStop(); setMicStatus('paused'); }
    } else {
      wakeOn();
      if (view === 'find' && mic.want && !micLive()) micStart();
    }
  }

  function mount(opts) {
    opts = opts || {};
    if (!opts.el || !PE || !PT) return;
    el = opts.el; profile = opts.profile; pack = opts.pack || null;
    drawDiagram = opts.diagram || function (frets, o) { return root.Diagram.render(frets, o); };
    state = PE.load();
    renderHome();
    el.addEventListener('click', onClick);
    el.addEventListener('keydown', onKey);
    el.addEventListener('pointerdown', onDown);
    root.addEventListener('music:tab-shown', onTab);
    root.addEventListener('music:guidance-level', onLevel);
    // going to the background drops every hold on the strum engine
    if (root.ChordAudio && root.ChordAudio.onHardRelease) root.ChordAudio.onHardRelease(function () { warm = false; });
    doc.addEventListener('visibilitychange', onVisibility);
    root.addEventListener('pagehide', function () { stopSound(); micStop(); wakeOff(); });
  }

  var API = {
    mount: mount,
    // Test seam. feed() enters at the same point as the live mic loop, so a
    // scenario exercises the real listener and the real detectors.
    _sim: {
      feed: function (buf, sr, ms) { simClock = ms; onAudio(buf, sr, ms); },
      clock: function (ms) { simClock = ms; },
      ask: function (id) { forced = id; },
      rng: function (fn) { rng = typeof fn === 'function' ? fn : Math.random; },
      listening: function (on) {            // pretend the mic is live (no device needed)
        mic.status = on ? 'on' : 'off'; mic.want = !!on; paintMic();
        if (on && cur && listener) { listener.setTarget(cur.item.midi); listener.arm(now(), 0); }
      },
      // a tap on the pad, stamped at a performance.now() time (Strum in time)
      tapAt: function (ms) { strumTap(ms); },
      peek: function () {
        return {
          view: view, drill: drill, level: level(), id: cur && cur.id, phase: cur && cur.phase, root: cur && cur.root,
          midi: cur && cur.item && cur.item.midi, mic: mic.status, micLive: micLive(), wake: !!wake, listener: listener ? listener.state() : null,
          opts: cur && cur.opts ? cur.opts.map(function (o) { return o.id; }) : null,
          strum: cur && cur.taps ? { taps: cur.taps.length, chord: cur.chord.name, heard0: cur.run ? cur.run.heard0 : 0, eighth: cur.run ? cur.run.eighth : 0, tapFrom: cur.run ? cur.run.tapFrom : 0, res: cur.res, lag: sess && sess.lag } : null,
          slots: cur && cur.slots ? cur.slots.slice() : null, summary: sess ? sess.summary() : null
        };
      }
    }
  };
  if (root) root.Practice = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;

})(typeof window !== 'undefined' ? window : this);
