/* =====================================================================
 * songbook.js  -  instrument-agnostic songbook engine
 * ---------------------------------------------------------------------
 * Lifted out of the original ukulele app so any instrument tool (guitar,
 * mandolin, ...) can reuse the exact same songbook with zero duplication.
 *
 * The engine knows NOTHING about an instrument. It renders chord NAMES
 * (C, G, Am, F#m7, ...) which are identical across instruments. When an
 * OPTIONAL "chord pack" is supplied it delegates instrument-specific work
 * (fingering diagrams, audio, the Tune tab) to that pack. With no pack the
 * songbook still fully works  -  it just shows chord names with no diagrams
 * and no sound.
 *
 * Public API (see music/shared/README.md for the full contract):
 *   Songbook.mount(opts) -> controller
 *
 * No build step. Classic script. Exposes a single global: `Songbook`.
 * ===================================================================== */
(function (global) {
  'use strict';

  /* ---------- music theory ----------
   * The note / key / mode / diatonic / roman-numeral primitives live in theory.js
   * (loaded before this file). Rebind them as locals here so every call site inside
   * the engine is unchanged. Node/UMD: fall back to require when the global is unset.
   * ------------------------------------------------------------------- */
  var T = global.SongbookTheory || (typeof require === 'function' ? require('./theory.js') : null);
  var ROOTS = T.ROOTS;
  var F2S = T.F2S;
  var LETTER_PC = T.LETTER_PC;
  var CIRCLE_MODE = T.CIRCLE_MODE;
  var MODES = T.MODES;
  var MODE_HINT = T.MODE_HINT;
  var MODE_CANON = T.MODE_CANON;
  var RN_UP = T.RN_UP;
  var splitChord = T.splitChord;
  var noteToPc = T.noteToPc;
  var tpose = T.tpose;
  var tposeLine = T.tposeLine;
  var chordRootFreq = T.chordRootFreq;
  var rootPc = T.rootPc;
  var diatonicChords = T.diatonicChords;
  var dimChords = T.dimChords;
  var canonMode = T.canonMode;
  var chordInKey = T.chordInKey;
  var romanInKey = T.romanInKey;
  var mergeSuggestionRow = T.mergeSuggestionRow;
  var chordsFromDegrees = T.chordsFromDegrees;
  var romanChordSuffix = T.romanChordSuffix;
  var realizeRoman = T.realizeRoman;
  var realizeSection = T.realizeSection;
  var dispChordNameInKey = T.dispChordNameInKey;
  var chordNotesInKey = T.chordNotesInKey;
  /* ---------- suggestion / progression / key-inference model ----------
   * Extracted to suggest-model.js (loaded before this file). Rebind as locals
   * so call sites + the Songbook.* re-exports are unchanged.
   * ------------------------------------------------------------------- */
  var S = global.SongbookSuggest || (typeof require === 'function' ? require('./suggest-model.js') : null);
  var suggestionComplexity = S.suggestionComplexity;
  var prefWords = S.prefWords;
  var matchedPreference = S.matchedPreference;
  var personalizeSuggestions = S.personalizeSuggestions;
  var convertProgressionQualities = S.convertProgressionQualities;
  var progStripMode = S.progStripMode;
  var degreeOf = S.degreeOf;
  var completions = S.completions;
  var baseTriad = S.baseTriad;
  var inferKey = S.inferKey;
  var COMPLEXITY_SIMPLE_MAX = S.COMPLEXITY_SIMPLE_MAX;
  var COMPLEXITY_VARIED_MIN = S.COMPLEXITY_VARIED_MIN;
  var PREF_STOPWORDS = S.PREF_STOPWORDS;
  var PROGRESSIONS = S.PROGRESSIONS;
  var COMPOSE_MAX = S.COMPOSE_MAX;
  var TOKEN_MIN_W = S.TOKEN_MIN_W;
  var MAJOR_STEPS = S.MAJOR_STEPS;

  /* ---------- sheet rendering ----------
   * Extracted to sheet-render.js (loaded before this file). Rebind as locals
   * so call sites are unchanged.
   * ------------------------------------------------------------------- */
  var SR = global.SongbookSheet || (typeof require === 'function' ? require('./sheet-render.js') : null);
  var escHTML = SR.escHTML;
  // U2 icon-density standard: icon-only buttons carry inline SVG (renders its stated
  // size; text glyphs under-render). tracks.js (Studio) carries the identical strings.
  var PLAY_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M7 5v14l12-7z"/></svg>';
  var STOP_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5"/></svg>';
  var CLOSE_SVG = '<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  var DOTS_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
  var chordSpeller = SR.chordSpeller;
  var renderLyricLine = SR.renderLyricLine;
  var deleteBtnClass = SR.deleteBtnClass;
  var renderChordOnly = SR.renderChordOnly;
  var renderLyricsOnly = SR.renderLyricsOnly;
  var renderSheet = SR.renderSheet;

  /* ---------- Perform sheet sizing v3: AUTO-FIT-THEN-WRAP (operator-refined 2026-07-24) ----------
   * CORE INVARIANT: NO horizontal scroll on the Perform sheet, EVER. Every
   * rendered row fits the sheet's content width at every size and viewport;
   * .pSheet overflow-x is hidden. Width is absorbed by shrink-font-then-wrap,
   * never a sideways scrollbar.
   * The model: by default the font AUTO-FITS the viewport width - it EXPANDS
   * to fill a wide viewport and SHRINKS on a narrow one, clamped to
   * [FONT_MIN legibility floor (~13.3px effective at the 1.04rem base),
   * FONT_MAX]. While the fitted size sits ABOVE the floor nothing wraps;
   * only at the floor, when a line still overflows, does that line WRAP.
   * A-/A+ and pinch step from the CURRENT EFFECTIVE applied scale into a
   * MANUAL size (persisted); a manual size is respected - overflow at that
   * size wraps - and any viewport change still re-fits + re-wraps.
   * This supersedes both the v1 shrink-to-0.5x model (unreadably tiny "but
   * fitting") and the same-day v2 wrap-first model (fixed user size, wrap
   * everything) - the shrink-vs-wrap behavior regressed 4 times; see
   * test/perform-sizing.test.js, the never-regress gate for this model. */
  var FONT_MIN = 0.8, FONT_MAX = 2.2;
  function clampFontScale(v) {
    if (typeof v !== 'number' || !isFinite(v)) return 1;
    return Math.max(FONT_MIN, Math.min(FONT_MAX, v));
  }
  // A-/A+ step math, pure + exported for the goalpost tests. Steps from the
  // EFFECTIVE applied scale (what is actually on screen), never a stored
  // value: stepping from a stale stored scale while auto-fit had applied a
  // smaller one made A- render BIGGER than what the user was looking at (the
  // A- bug this fixes). Monotonic by construction: from any effective scale,
  // d<0 never yields a larger clamp result and d>0 never a smaller one.
  function stepScaleFrom(eff, d) {
    var base = (typeof eff === 'number' && isFinite(eff)) ? clampFontScale(eff) : 1;
    return clampFontScale(+(base + d).toFixed(2));
  }

  /* ---------- song / track / setlist data model ----------
   * Extracted to song-model.js (loaded before this file). Rebind as locals
   * so call sites + the Songbook.* re-exports are unchanged.
   * ------------------------------------------------------------------- */
  var RECIPES = global.SongRecipes || (typeof require === 'function' ? require('./song-recipes.js') : null);
  var BOARD = global.SongBoard || (typeof require === 'function' ? require('./song-board.js') : null);
  var PAUSE_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1"/><rect x="13.5" y="5" width="4" height="14" rx="1"/></svg>';
  var M = global.SongbookModel || (typeof require === 'function' ? require('./song-model.js') : null);
  var soloKeyFor = M.soloKeyFor;
  var isMine = M.isMine;
  var hasChordSheet = M.hasChordSheet;
  var keySeedToken = M.keySeedToken;
  var addAffordance = M.addAffordance;
  var shadowedCatalogIds = M.shadowedCatalogIds;
  var buildSheetFromSeq = M.buildSheetFromSeq;
  var buildSongFromSections = M.buildSongFromSections;
  var buildAllSongs = M.buildAllSongs;
  var shadowedTrackKeys = M.shadowedTrackKeys;
  var remapSetlist = M.remapSetlist;
  var pruneDanglingSetlist = M.pruneDanglingSetlist;
  // A calm, static inline notice for the queue-nav position readout (Practice
  // AND Stage) when defensive nav (S-SET-INTEGRITY, UAT U22) had to step past
  // one or more dangling setlist entries via QUEUE.stepResolvable(). Pure +
  // Node-testable.
  function skipNoticeText(n) {
    return n + ' removed song' + (n === 1 ? '' : 's') + ' skipped';
  }
  // Which record the Studio (video + solo HUD) should open for a Repertoire row.
  // A custom item (incl. a FORK) owns its OWN video + id, so it opens as ITSELF -
  // never as a merged backing SEED track (rec._track), which would drop the user's
  // curated video / fork id. BUT custom SONGS store the name as t/a while the Studio
  // (Tracks.openStudio) reads title/artist - so normalize to the Studio shape (t->title,
  // a->artist) or the fork opens with a blank title. Mirrors the explicit descriptors
  // the other openStudioCb call sites build. A non-custom merged song opens the seed
  // track (its curated key/video is the intent there). Pure + Node-testable.
  function studioTarget(rec) {
    if (!rec) return rec;
    if (rec.custom) {
      // Preserve ALL of the custom/fork's fields (yt AND video, key, mode, id...) and
      // only ADD the title/artist the Studio reads (custom songs store them as t/a).
      // Hand-picking fields dropped rec.video, which the playability gate accepts.
      return Object.assign({}, rec, {
        title: rec.t != null ? rec.t : rec.title,
        artist: rec.a != null ? rec.a : rec.artist
      });
    }
    return rec._track || rec;
  }
  // Library filter = Repertoire.filter + the ownership ("Mine") facet. Ownership
  // is a SEPARATE flag (sel.mine), never a genre value, so a user/catalog genre
  // literally named "mine" filters as a genre and does NOT hijack the ownership
  // facet (matches isMine's "a genre named mine is not ownership" contract). Rep
  // is dependency-injected (same pattern as soloKeyFor) so Node tests pass the
  // real module.
  function libraryFilter(Rep, list, sel) {
    sel = sel || {};
    var mine = !!sel.mine;
    var base = Rep.filter(list, { q: sel.q, genre: sel.genre, key: sel.key });
    return mine ? base.filter(isMine) : base;
  }
  // Zero-results empty state for the Library list. When a key facet is active it
  // NAMES the key - the key chips can sit scrolled out of view, so "why is my
  // list empty" must be readable from the message itself - and clearKey tells
  // the DOM layer to offer the one-tap Any-key clearing link. Pure + Node-testable.
  function libraryEmptyState(sel) {
    var key = sel && sel.key && sel.key !== 'all' ? sel.key : null;
    return {
      message: key ? 'Nothing matches in ' + key + '.' : 'Nothing matches.',
      clearKey: !!key
    };
  }

  // M-GUIDANCE: guarded-reference to guidance-level.js (music.guidanceLevel.v1),
  // same pattern as tracks.js's circleRef()/soloGuideRef()/notablesRef() - a
  // browser global first, a Node require() fallback so songbook-firstrun.test.js
  // and any new guidance-consumer test share the SAME require-cache module
  // instance test/guidance-level.test.js exercises directly (not a duplicate).
  function guidanceLevelRef() {
    if (global.GuidanceLevel) return global.GuidanceLevel;
    if (typeof module !== 'undefined' && typeof require === 'function') {
      try { return require('./guidance-level.js'); } catch (e) { return null; }
    }
    return null;
  }

  // M-GUIDANCE trigger hook: same guarded-dispatch shape as diagram.js's
  // notifyRendered() (S-DIAGRAM-PREF step 1) - fires a lightweight, generic
  // signal so play/index.html can mount its own one-time JIT prompts
  // (tunefirst/composeintro/transposetip) without this generic engine
  // knowing anything about Notables, localStorage, or guidance levels.
  // Guarded: the Node test harness never stubs `window.dispatchEvent`/
  // `CustomEvent`, so this is a safe no-op there.
  function notifyGuidanceEvent(name, detail) {
    if (typeof global.dispatchEvent !== 'function' || typeof global.CustomEvent !== 'function') return;
    try { global.dispatchEvent(new global.CustomEvent(name, detail ? { detail: detail } : undefined)); } catch (e) { /* ignore */ }
  }

  // S-FIRSTRUN (sprint-1 item 4, F4): the fresh-profile Library guidance cue,
  // built on the one-shot Notables infra (music/shared/notables.js). Pure
  // decision fn, Node-testable without a DOM: given a Notables module (real or
  // stub), decide whether the 'firstrun' consumer should render on THIS call -
  // dependency-injected (Notables param) same pattern as libraryFilter's
  // injected Rep, so tests drive a real Notables instance directly. Returns
  // false without claiming if already dismissed (show-once); otherwise
  // attempts Notables.claim('firstrun') and returns whatever it grants.
  // M-GUIDANCE (retro-tagged 'beginner' in notables.js's LEVELS table): the
  // current guidance level is read internally via guidanceLevelRef() - never
  // added as a new argument here, so this stays a drop-in signature for the
  // one existing call site (renderFirstrunNotable, below).
  function firstrunShouldRender(Notables) {
    if (!Notables) return false;
    if (Notables.isDismissed('firstrun')) return false;
    var GL = guidanceLevelRef();
    var level = GL ? GL.get() : null;
    return Notables.claim('firstrun', undefined, level);
  }

  // M-GUIDANCE (beginner tier): "save/set basics after first song open" - a
  // one-shot JIT cue in the practice/song screen, teaching the setlist +
  // save mechanic. Pure decision fn, same dependency-injected shape as
  // firstrunShouldRender above (tests drive a real Notables instance).
  function savebasicsShouldRender(Notables) {
    if (!Notables) return false;
    if (Notables.isDismissed('savebasics')) return false;
    var GL = guidanceLevelRef();
    var level = GL ? GL.get() : null;
    return Notables.claim('savebasics', undefined, level);
  }

  // S-CHORDCHIP-A11Y (P3 UAT, PR #300): one-shot "tap a chord to hear it"
  // cue, replacing the old persistent .chordHint row (see the chip-render
  // comment in renderPractice). Deliberately NOT in notables.js's LEVELS
  // table - unlike firstrun/savebasics (beginner-only), tap-to-hear
  // discoverability is useful at every guidance level, and it must still
  // work before a level is ever chosen (level arg is null pre-onboarding;
  // an unregistered consumerId skips the level gate entirely - see
  // notables.js claim()). Pure decision fn, same dependency-injected shape
  // as firstrunShouldRender/savebasicsShouldRender above.
  function chordtapShouldRender(Notables) {
    if (!Notables) return false;
    if (Notables.isDismissed('chordtap')) return false;
    return Notables.claim('chordtap');
  }

  // Transpose stepping WRAPS at the range ends instead of stopping (UAT item 9):
  // from +6 another + lands on -5 and keeps cycling, so repeated taps walk all
  // 12 keys forever. Values normalize into (-6, +6] (a value only matters mod 12
  // - tpose and the key readout are pitch-class based). Tries up to the 11 other
  // pitch classes in tap direction, skipping unplayable ones; null when nothing
  // else is playable (caller no-ops, matching the old stuck-at-end behavior).
  // Pure + Node-testable; `playable` is the caller's seqPlayable predicate.
  function nextTranspose(cur, dir, playable) {
    for (var n = 1; n <= 11; n++) {
      var cand = cur + dir * n;
      while (cand > 6) cand -= 12;
      while (cand <= -6) cand += 12;
      if (playable(cand)) return cand;
    }
    return null;
  }

  // YouTube search URL for a repertoire/song record - the query the ytSearch
  // action opens. Pure + Node-testable; shared by the list-item action ladder
  // and the song-view "Hear it on YouTube" link.
  function ytSearchURL(s) {
    // the 'search' placeholder is a data sentinel, never a real artist - keep it
    // out of the QUERY too, not just the display (codex #91: displayRec masked
    // it for rendering while the action ladder still passed the raw record).
    var artist = s.a || s.artist;
    if (artist === 'search') artist = '';
    // S-UI-RECONCILE (Lane A): the key part of the query reads the PREFERRED tonic
    // name (Bb key, not A# key) so the search matches how charts name the key.
    // The seq tokens further down stay canonical-sharp (identity for the search).
    var keyName = s.key;
    if (keyName && global.Circle && global.Circle.preferredTonicName) {
      keyName = global.Circle.preferredTonicName(s.key, s.mode || 'major');
    }
    var parts = [s.t || s.title, artist, keyName ? keyName + ' key' : ''];
    // custom songs (Compose saves) have no recording to find - fold genre +
    // chords so the search lands on something playable instead of title-only.
    if (s.custom && Array.isArray(s.seq)) {
      var toks = s.seq.map(function (c) { return String(c == null ? '' : c).trim(); }).filter(Boolean);
      if (s.genre) parts.push(s.genre);
      if (toks.length) parts.push(toks.join(' '));
    }
    var q = parts.filter(Boolean).join(' ');
    return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q);
  }

  // Movement-cancelled tap guard: fires fn only if a touch on `el` did NOT move
  // past the threshold (a tap, not a scroll-grab dragging over this button while
  // the thumb scrolls the setlist rail). Mouse clicks (no touch events) are
  // unaffected.
  // S-HARDEN (analysis-refactor-enhance-20260704 A4): this used to be a LOCAL
  // COPY of music/shared/list-item.js's wireTap() (the "future pass" this
  // comment used to defer). Now a thin delegate - the ONE implementation lives
  // in list-item.js, loaded before this file everywhere it's consumed
  // (play/index.html script order; test/songbook.test.js requires it first).
  // Name + export kept (wireTapCancel) so callers and the existing regression
  // suite (test/songbook.test.js) are untouched. Pure + Node-testable
  // (exported below).
  function wireTapCancel(el, fn) { return global.ListItem.wireTap(el, fn); }
  // S-CLEARGUARD (sprint-1 #1, A3 binding contract): pure snapshot build/apply
  // for the Compose Clear undo banner - extracted so the undo correctness
  // property (a snapshot is a fully INDEPENDENT copy, never aliased to the
  // live progression/songKey) is Node-testable without touching the DOM.
  // buildClearSnapshot captures progression + cTpose + songKey + the linked
  // saved-song id at the moment Clear is tapped; applyClearSnapshot hands
  // back an equally independent copy so a restore can never leak a live
  // reference back into the stored snapshot (which would let a later
  // mutation corrupt an already-consumed undo).
  function buildClearSnapshot(progression, cTpose, songKey, savedComposeId) {
    return {
      progression: progression.slice(),
      cTpose: cTpose,
      songKey: { root: songKey.root, mode: songKey.mode, explicit: songKey.explicit, defaulted: !!songKey.defaulted },
      savedComposeId: savedComposeId
    };
  }
  function applyClearSnapshot(snapshot) {
    return {
      progression: snapshot.progression.slice(),
      cTpose: snapshot.cTpose,
      songKey: { root: snapshot.songKey.root, mode: snapshot.songKey.mode, explicit: snapshot.songKey.explicit, defaulted: !!snapshot.songKey.defaulted },
      savedComposeId: snapshot.savedComposeId
    };
  }

  /* =====================================================================
   * Songbook.mount(opts)
   *
   * opts = {
   *   songs:        Array  -- the catalog (songs.json shape). Required.
   *   chordPack:    Object|null -- optional instrument pack (see README). Default null.
   *   storagePrefix: String -- localStorage namespace. Default "songbook".
   *   decades:      Array  -- decade filter chips. Default ["All","70s",...,"10s"].
   *   composeCats:  Object -- chord categories for the compose grid.
   *                          Default a chromatic Major/Minor/7th/Maj7/Min7 map.
   *   suggestions:  Object -- chord-progression suggestion map (chord -> [next...]).
   *   el: {  -- DOM element references (any subset; missing ones disable that feature)
   *     // library
   *     songsList, genreChips, keyChips, search, searchClear, libCount, addBtn,
   *     // practice
   *     practiceEmpty, practiceBody,
   *     // setlist
   *     setBody, setBar, setCount, setClear, performBtn,
   *     // perform
   *     perform, pSheet, pPos, pTitle, pArtist, pKeyLine, pCapo,
   *     pPrev, pNext, pClose, pUp, pDown, pDimBtn,
   *     pSpeed, pCtrls,
   *     pFontDown, pFontAuto, pFontUp, pViewLyrics, pViewChords, pViewBoth,
   *     // compose (optional; needs a chord pack for diagrams/audio)
   *     prog, suggest, catChips, buildGrid, cClear, cSave, cMax, cTup, cTdown, keyChipSlot,
   *     // maximize overlay (chord pack diagrams)
   *     maxOv, maxGrid, maxClose,
   *     // context line (optional)
   *     ctxLine
   *   },
   *   contexts:     Object -- map tab name -> context line text (optional)
   * }
   *
   * Returns a controller: { switchTab, openSong, getState, getSongs, rebuild }
   * ===================================================================== */
  // M-GUIDE W3b (m-guide-ia-20260704.md section 3, "Compose solo chips"): the
  // Compose key-view solo-scale PREVIEW (wired inside mount()'s renderKeyView,
  // below) is a decoupled, non-persisted layer - chip taps re-derive ONLY that
  // block, never songKey/progression/palette/grid. Circle-only derivation
  // (Songbook stays Tracks-agnostic), so it works whether or not tracks.js/
  // solo-guide.js are loaded at all. Hoisted to module scope (rather than
  // nested inside mount()) so these pure helpers are directly Node-testable
  // and exportable on the public surface below, matching every other pure
  // helper in this file (chordInKey, romanInKey, convertProgressionQualities, ...).
  function keyViewCircle() {
    if (global.Circle) return global.Circle;
    if (typeof module !== 'undefined' && typeof require === 'function') {
      try { return require('./circle.js'); } catch (e) { return null; }
    }
    return null;
  }
  // SoloGuide (W3a, shared/solo-guide.js) is optional - it ships in a sibling
  // wave whose merge order is free relative to this one. Absent module (not
  // yet merged, or the browser didn't load the script) -> no caption, chips
  // still work fully (locked seam guard, m-guide-ia-20260704.md section 3).
  function keyViewSoloGuide() {
    if (global.SoloGuide) return global.SoloGuide;
    if (typeof module !== 'undefined' && typeof require === 'function') {
      try { return require('./solo-guide.js'); } catch (e) { return null; }
    }
    return null;
  }
  // A song that states no key takes its first chord as home. Pure + exported for
  // tests: do the other chords back that up well enough to SAY so? Two thirds
  // must fit the key, and a minor start is withheld when the song also holds
  // its relative major's I and V (Em C G D is as likely to be in G), unless a
  // major V settles it (the E7 in Am).
  function firstChordIsHome(chords, root, mode) {
    var g = inferKey(chords), mk = canonMode(mode);
    if (!g || rootPc(g.root) !== rootPc(root) || g.mode !== mk) return false;
    var fits = chords.filter(function (c) { return chordInKey(c, root, mk); }).length;
    if (fits * 3 < chords.length * 2) return false;
    if (mk !== 'Minor') return true;
    var has = function (st) { // a major chord st semitones above home
      return chords.some(function (c) { var p = splitChord(c); return p && !/^(m(?!aj)|dim)/.test(p.qual) && rootPc(p.root) === (rootPc(root) + st) % 12; });
    };
    return has(7) || !(has(3) && has(10));
  }
  // Pure + exported for tests: the note names for one chip. scaleId is one of
  // 'mode' | 'pentMajor' | 'pentMinor' | 'blues' | 'mixolydian'. 'mode' resolves
  // to the KEY's own scale - the 6-note blues scale when keyMode is Blues
  // (which is exactly why the Blues-key row dedupes the standalone Blues chip:
  // it would show the same notes under a second button), else the mode's
  // 7-note Circle scale via CIRCLE_MODE. 'mixolydian' (S-CHIPS-PLUS, P5 W3
  // verdict) is the chip that fills the freed 4th slot on a Blues key - the
  // dominant-scale option a player actually reaches for over I7-IV7-V7 - and
  // resolves via Circle.spellScale directly, independent of keyMode, so it's
  // callable the same way regardless of which key row a caller is testing.
  // Unresolvable root/Circle/mode -> null (caller keeps whatever was on-screen
  // rather than clearing it, matching soloScale's own contract).
  function soloChipScale(root, keyMode, scaleId) {
    var C = keyViewCircle();
    if (!C) return null;
    // FORK-4 removal: every note list is KEY-AWARE (letter-per-degree from the
    // preferred tonic name) with the legacy sharp fns as fallback - display
    // strings only; no token changes.
    var kmArg = canonMode(keyMode) === 'Minor' ? 'minor' : 'major';
    if (scaleId === 'pentMajor' || scaleId === 'pentMinor' || scaleId === 'blues') {
      var notes = C.soloScaleInKey ? C.soloScaleInKey(root, scaleId, kmArg) : C.soloScale(root, scaleId);
      return notes.length ? notes : null;
    }
    if (scaleId === 'mixolydian') {
      if (typeof C.spellScale !== 'function' && typeof C.scaleInKey !== 'function') return null;
      var mixNotes = C.scaleInKey ? C.scaleInKey(root, 'mixolydian') : C.spellScale(root, 'mixolydian');
      return mixNotes.length ? mixNotes : null;
    }
    var mk = canonMode(keyMode);
    if (mk === 'Blues') {
      var bluesNotes = C.soloScaleInKey ? C.soloScaleInKey(root, 'blues', 'major') : C.soloScale(root, 'blues');
      return bluesNotes.length ? bluesNotes : null;
    }
    var circleMode = CIRCLE_MODE[mk];
    if (!circleMode || (typeof C.spellScale !== 'function' && typeof C.scaleInKey !== 'function')) return null;
    var scaleNotes = C.scaleInKey ? C.scaleInKey(root, circleMode) : C.spellScale(root, circleMode);
    return scaleNotes.length ? scaleNotes : null;
  }
  // Pure + exported for tests (S-CHIPS-PLUS): the scale-degree glyphs for a
  // chip (e.g. ['1','2','3','4','5','6','♭7']), root-independent (degree
  // formulas don't depend on a root) - mirrors soloChipScale's own scaleId
  // routing exactly so a chip's notes and its degrees always describe the
  // SAME scale. Renders as the muted degrees line under the notes line (P5 W3
  // verdict: "how do these notes function", not just their names). Circle
  // absence, or an id neither this fn nor Circle recognizes -> null (caller
  // hides the degrees line rather than showing a stale one).
  function soloChipDegrees(keyMode, scaleId) {
    var C = keyViewCircle();
    if (!C) return null;
    if (scaleId === 'pentMajor' || scaleId === 'pentMinor' || scaleId === 'blues') {
      var d = (typeof C.soloScaleDegrees === 'function') ? C.soloScaleDegrees(scaleId) : [];
      return d.length ? d : null;
    }
    if (scaleId === 'mixolydian') {
      if (typeof C.scaleDegrees !== 'function') return null;
      var mixDeg = C.scaleDegrees('mixolydian');
      return mixDeg.length ? mixDeg : null;
    }
    var mk = canonMode(keyMode);
    if (mk === 'Blues') {
      var bluesDeg = (typeof C.soloScaleDegrees === 'function') ? C.soloScaleDegrees('blues') : [];
      return bluesDeg.length ? bluesDeg : null;
    }
    var circleMode = CIRCLE_MODE[mk];
    if (!circleMode || typeof C.scaleDegrees !== 'function') return null;
    var modeDeg = C.scaleDegrees(circleMode);
    return modeDeg.length ? modeDeg : null;
  }
  // Pure + exported for tests: the one-line teaching caption for a chip, or
  // null. 'mode' never captions (mirrors the Practice Studio, which never
  // captions its default/mode chip even when that scale happens to be Blues -
  // tracks.js wireScaleChips: `info = scaleId !== 'mode' ? ... : null`).
  // SoloGuide absence -> null, never throws (guarded contract above). `root`
  // (S-REL-NAMES, U23, optional 2nd arg) is the key-view's own key root -
  // names any {relMinor}/{relMajor} token in the framing text (e.g.
  // pentMajor's "same shape as {relMinor} pent"); absent root degrades to the
  // pre-S-REL-NAMES relationship-only wording, same as every existing caller.
  function soloChipCaption(scaleId, root) {
    if (scaleId === 'mode') return null;
    var SG = keyViewSoloGuide();
    if (!SG) return null;
    // S-CHIPS-PLUS: SoloGuide.framing() has no mixolydian branch (that table
    // is curated per-scaleId prose from the S-BLUES era) - its card()'s
    // chooseWhen already covers mixolydian and needs no {i} note
    // interpolation for that block, so it's "trivially reachable" per the P5
    // W3 verdict; guarded the same never-throws way as the framing() path.
    if (scaleId === 'mixolydian') {
      if (typeof SG.card !== 'function') return null;
      var mixCard = SG.card('mixolydian');
      return (mixCard && mixCard.chooseWhen) || null;
    }
    var C = keyViewCircle();
    if (!C || typeof SG.framing !== 'function') return null;
    var info = (typeof C.soloScaleInfo === 'function') ? C.soloScaleInfo(scaleId) : null;
    return SG.framing(scaleId, info && info.family, root) || null;
  }
  function mount(opts) {
    opts = opts || {};
    var el = opts.el || {};
    var pack = opts.chordPack || null;
    var prefix = opts.storagePrefix || "songbook";
    var PROFILE_ID = opts.profileId || null; // instrument profile id, carried onto the inversions deep-link
    // ---- M-COMPETENCY LZ (2026-07-11): evidence hooks. GUARDED - a no-op
    // until competency.js is wired into play/index.html + sw.js CORE (the
    // coupled parent merge step). The engine records what the musician DOES
    // (assembling a song, saving a progression, adding a section) against the
    // per-skill competency profile; nothing personal is stored in this repo -
    // the levels live only in the user's localStorage (music.competency.v1).
    function competencyRef() {
      if (global.Competency) return global.Competency;
      if (typeof module !== 'undefined' && module.exports) { try { return require('./competency.js'); } catch (e) {} }
      return null;
    }
    function recordComp(compId) {
      var C = competencyRef(); if (!C || !C.recordEvidence) return;
      try { C.recordEvidence('music-composition', compId); } catch (e) {}
    }
    // M-13 g3: the REAL stored profile for a skill, or null - never a
    // fabricated blank. getProfile() would hand back blankProfile (level 0
    // everywhere) even when the user has never touched competency at all, and
    // that would fabricate a "beginner" signal out of true absence. Reading
    // the raw stored map keeps "no profile" and "profile at level 0" distinct,
    // which is exactly what personalizeSuggestions' graceful-absence contract needs.
    function competencyProfile(skillId) {
      var C = competencyRef(); if (!C || typeof C.load !== 'function') return null;
      try { var map = C.load(); return (map && map[skillId]) || null; } catch (e) { return null; }
    }
    // Map the ACTIVE instrument profile to its repertoire competency; degrade
    // to the shared stringed-instrument chord-shapes when it isn't uke/guitar.
    function recordRepertoire() {
      var C = competencyRef(); if (!C || !C.recordEvidence) return;
      var p = String(PROFILE_ID || '').toLowerCase(), skill = 'stringed-instrument', comp = 'chord-shapes';
      if (p.indexOf('ukulele') === 0) { skill = 'ukulele'; comp = 'uke-repertoire'; }
      else if (p.indexOf('guitar') === 0) { skill = 'guitar'; comp = 'gtr-repertoire'; }
      try { C.recordEvidence(skill, comp); } catch (e) {}
    }
    // P3: seed the backing-track finder with the built key+mode (no-op if not wired).
    var seedBackingKey = opts.seedBackingKey || function () {};
    // M3: the repertoire merges songs.json with the backing-track catalog. getTracks()
    // supplies the (seed + URL overlay + custom) track list; openStudioCb(track) opens
    // the Practice Studio (solo scale + chords + circle) for a track or a composed key.
    var getTracks = opts.getTracks || function () { return []; };
    var openStudioCb = opts.openStudio || null;
    // PLAYER-FEEL: now-playing state + transport from the tracks controller.
    // getNowPlayingCb() -> {key: songKey, take, track, paused} | null; togglePlayCb() routes
    // through the Studio strip's real pp button. Both optional - rows render
    // exactly as before when the host doesn't wire them.
    var getNowPlayingCb = opts.getNowPlaying || null;
    var togglePlayCb = opts.togglePlay || null;
    // PLAYER-FEEL v3: the tabbar stays visible + live under the expanded Studio
    // sheet. These two let a tab tap collapse the sheet first (see the tabbar
    // wiring) - getStudioExpanded() -> bool, collapseStudioRaw() = the raw
    // dismiss (minimize yt-backed / close videoless), NavHistory-free.
    var getStudioExpandedCb = opts.getStudioExpanded || null;
    var collapseStudioRawCb = opts.collapseStudioRaw || null;
    var setShuffleCb = opts.setShuffle || null;
    // The stable identity a row shares with the Studio's now-playing track:
    // trackKey of the row's OWN studio target. Null for rows that can't be the
    // player's content (no video), so they never light up.
    function npKeyFor(rec) {
      if (!global.Tracks || !global.Tracks.songKey) return null;
      var t = playTarget(rec);
      if (!t || !(t.yt || t.video || t.band)) return null;
      return global.Tracks.songKey(t);
    }
    // The row's song is in the player, as it is written now: a tap is play and pause.
    function isNow(rec, t) {
      var np = getNowPlayingCb ? getNowPlayingCb() : null;
      return !!np && np.key === npKeyFor(rec) && np.take === global.Tracks.trackKey(t);
    }
    // What a tap on a row plays: the Studio's record, and with the Band switch on, for a
    // song the player wrote (chords, no video), the built-in band playing it. Kept per song until its words,
    // chords or key change: every render asks for every row.
    var ownPlays = {};
    function playTarget(rec) {
      var t = studioTarget(rec);
      if (!t || !bandOn() || !rec.custom || rec.id == null || t.yt || t.video || t.band) return t;
      var s = songById(rec.id);
      if (!s || !s.custom || s.forkOf || !s.sheet || !s.sheet.length) return t;
      var sig = JSON.stringify([s.t, s.seq, s.sheet, s.parts, s.key, s.mode, s.bpm, s.genre]), kept = ownPlays[s.id];
      if (!kept || kept.sig !== sig) kept = ownPlays[s.id] = { sig: sig, play: ownSong(s, 0) };
      return kept.play || t;
    }
    // The player's own song, as a track the band can play, or null. src: the song as
    // written, so moved to another key it is still the same row (isNow).
    function ownSong(s, transpose) {
      var k = soloKeyFor(s, s.seq || [], transpose), written = transpose ? ownSong(s, 0) : null;
      var t = ownBand({ id: s.id, title: s.t, key: k.key, mode: k.mode, bpm: s.bpm, genre: s.genre,
        sections: songParts(s).map(function (x) { return Object.assign({}, x, { seq: x.seq.map(function (c) { return tpose(c, transpose); }) }); }) });
      if (t && written) t.src = written.band;
      return t;
    }
    // M2: the unified Add/Edit form (repertoire-form.js) - one mounted overlay reused
    // for create + edit of custom ("Mine") songs/tracks. Absent (no-op guarded below)
    // if the script didn't load, so the rest of the app still works.
    var repForm = (global.RepertoireForm && global.RepertoireForm.mount) ? global.RepertoireForm.mount() : null;
    // ONE shared running-order queue — Studio, Campfire and Stage all read it,
    // so prev/next means the same song everywhere (Phase B: "queue works everywhere").
    var QUEUE = global.Queue.createQueue();
    var CONTEXTS = opts.contexts || {};
    // The all-chords build palette covers ALL 12 chromatic roots (the old default only
    // had the 7 naturals - no sharps/flats). For each category we map every ROOTS entry
    // to its chord, then make each one renderable: if a chord pack is present and lacks
    // the sharp shape, fall back to the enharmonic flat spelling, and omit only if
    // neither spelling is voiceable (no crash). With no pack, names always render so all
    // 12 stay. ROOTS uses sharp spelling (C# D# F# G# A#); S2F is the flat fallback.
    var S2F = { "C#": "Db", "D#": "Eb", "F#": "Gb", "G#": "Ab", "A#": "Bb" };
    var CATS = opts.composeCats || (function () {
      var packHas = function (name) { return opts.chordPack && typeof opts.chordPack.hasChord === 'function' ? opts.chordPack.hasChord(name) : false; };
      var havePack = !!opts.chordPack;
      // pick a spelling the pack can voice: prefer the sharp ROOTS spelling, fall back to
      // the enharmonic flat, return null if neither is voiceable (then the chord is omitted).
      function spell(root, suffix) {
        var sharp = root + suffix;
        if (!havePack) return sharp;          // no pack -> names always render
        if (packHas(sharp)) return sharp;
        var flat = S2F[root] ? (S2F[root] + suffix) : null;
        if (flat && packHas(flat)) return flat;
        return null;                          // neither spelling voiceable -> omit
      }
      function cat(suffix) {
        var out = [];
        ROOTS.forEach(function (root) { var s = spell(root, suffix); if (s) out.push(s); });
        return out;
      }
      return { "Major": cat(""), "Minor": cat("m"), "7th": cat("7"), "Maj7": cat("maj7"), "Min7": cat("m7") };
    })();
    var SUGG = opts.suggestions || {};

    var CATALOG = (opts.songs || []).slice();

    /* ---- chord-pack capability helpers (graceful no-op if absent) ---- */
    function packHasChord(name) { return pack && typeof pack.hasChord === 'function' ? pack.hasChord(name) : false; }
    function packPlayChord(name) { if (pack && typeof pack.playChord === 'function') pack.playChord(name); }
    // ONE tap-to-hear wiring for EVERY chord chip in the app (Element Consistency:
    // the small .chordChips .c row and the large sheet .chordOnly .bar chips are
    // the same control at two sizes, so they must not grow two handlers that
    // drift). Extracted from renderPractice - the immediacy contract below is
    // load-bearing and was previously reachable from one call site only.
    //
    // S-CHORDCHIP-LAG (P3 UAT regression, PR #300): a plain click listener on a
    // real <button> is subject to the mobile browser's ~300ms tap-to-click delay,
    // so the chord did not sound the instant a finger landed. pointerdown fires
    // on contact, before any click is synthesized; click stays wired so keyboard
    // Enter/Space (which fires click with NO preceding pointerdown) still plays.
    // The lastPtr guard suppresses only the browser's follow-up click for the
    // SAME tap, never a keyboard-only click.
    //
    // Volley-1 (medium): pointerdown fires on ANY press, so a right-click or a
    // second multitouch finger would sound the chord - constrain to the PRIMARY
    // pointer's primary button. Deliberate residual: a press that turns into a
    // scroll drag still plays, because deferring to pointerup to detect the drag
    // is exactly the latency this fixed.
    function wireChordTaps(root, selector) {
      if (!root) return;
      root.querySelectorAll(selector).forEach(function (elc) {
        if (!elc.dataset.c) return; // a chip with no canonical token has nothing to play
        var lastPtr = 0;
        elc.addEventListener('pointerdown', function (e) {
          if (e && (e.button > 0 || e.isPrimary === false)) return;
          lastPtr = Date.now(); packPlayChord(elc.dataset.c);
        });
        elc.onclick = function (e) {
          if (e && e.stopPropagation) e.stopPropagation();
          if (Date.now() - lastPtr < 600) return; // echo of the pointerdown that already played
          packPlayChord(elc.dataset.c);
        };
      });
    }
    function packPlayNote(name) {
      if (pack && typeof pack.playNote === 'function') { pack.playNote(name); return; }
      if (pack && typeof pack.playFreq === 'function') { pack.playFreq(chordRootFreq(name), 1.1); }
    }
    // A transposition is "playable" if there is no chord pack (names always render),
    // OR the chord pack knows every chord at that transposition.
    function seqPlayable(seq, st) {
      if (!pack) return true;
      return (seq || []).every(function (c) { return packHasChord(tpose(c, st)); });
    }

    // The single write seam every save* function routes through (A1, completed
    // by NH-12). commitWrites() writes one or more keys ALL-OR-NOTHING, the
    // backup.js applyAtomic pattern: on a throw (quota exceeded, blocked
    // storage) every key this batch already wrote is put back in REVERSE order,
    // so storage is never left half-written. Returns true on a real write.
    var _safeSetWarned = {}; // one console.warn per key per mount - a blocked
    // device would otherwise spam the console on every slider tick.
    function warnWriteFail(key, e) {
      if (_safeSetWarned[key]) return;
      _safeSetWarned[key] = true;
      var quota = e && /quota|exceed/i.test(String(e.name) + String(e.message));
      console.warn('[songbook] storage write failed for ' + key + (quota ? ' (quota exceeded)' : '') + ' - further failures for this key are suppressed this session:', e);
    }
    function commitWrites(pairs) {
      var prior = [], written = [], i = 0;
      try {
        for (; i < pairs.length; i++) {
          prior[i] = localStorage.getItem(pairs[i][0]);
          localStorage.setItem(pairs[i][0], pairs[i][1]);
          written.push(i);
        }
        return true;
      } catch (e) {
        for (var j = written.length - 1; j >= 0; j--) {
          var w = written[j];
          try { if (prior[w] === null || prior[w] === undefined) localStorage.removeItem(pairs[w][0]); else localStorage.setItem(pairs[w][0], prior[w]); } catch (e2) { /* best effort - nothing else can be done */ }
        }
        warnWriteFail(pairs[Math.min(i, pairs.length - 1)][0], e);
        return false;
      }
    }
    function safeSet(key, value) { return commitWrites([[key, value]]); }
    // The truthful "didn't actually save" message for a USER-INITIATED save
    // (create, edit, delete, setlist edits). One string so wording can't drift.
    var SAVE_FAIL_MSG = "Couldn't save - storage is full or blocked. Export a backup from Settings.";
    // Background saves (last-opened song, Stage prefs, song view) never claimed
    // success, so they tell the user ONCE per session - a slider drag must not
    // repeat it - and only if no save failure was already shown.
    var PASSIVE_SAVE_FAIL_MSG = "Couldn't save your settings - storage is full or blocked. Export a backup from Settings.";
    var saveFailShown = false;
    function savePassive(key, value) {
      var ok = safeSet(key, value);
      if (!ok && !saveFailShown) { saveFailShown = true; showToast(PASSIVE_SAVE_FAIL_MSG, true); }
      return ok;
    }

    /* ---------- custom (composed) progressions ---------- */
    var CUSTOM_KEY = prefix + ".custom.v1";
    function loadCustom() { try { var r = localStorage.getItem(CUSTOM_KEY); r = r ? JSON.parse(r) : []; return Array.isArray(r) ? r.filter(function (s) { return s && typeof s === 'object'; }) : []; } catch (e) { return []; } }
    function saveCustom(opts) { return persistData([CUSTOM_KEY], opts); }
    var customSongs = loadCustom();
    // Fork-to-custom SHADOW + composed-custom append: the pure fold lives in the
    // module-scope buildAllSongs(catalog, customs) (exported + unit-tested). Deleting
    // a fork drops it from customs, so its catalog original reappears (revert).
    function rebuildAll() {
      ALLSONGS = buildAllSongs(CATALOG, customSongs);
      if (bandOn()) ALLSONGS = ALLSONGS.concat(global.BandUI.songs());
    }
    function bandOn() { return !!(global.BandUI && global.BandUI.on()); }
    var ALLSONGS = [];

    /* ---------- state + persistence ---------- */
    var STORE_KEY = prefix + ".setlist.v1";
    function loadSet() { try { var r = localStorage.getItem(STORE_KEY); r = r ? JSON.parse(r) : []; return Array.isArray(r) ? r : []; } catch (e) { return []; } }
    function saveSet(opts) { return persistData([STORE_KEY], opts); }
    // last-opened song, so the app can greet you already holding a song to play.
    var LAST_KEY = prefix + ".last.v1";
    function loadLast() { try { return localStorage.getItem(LAST_KEY) || null; } catch (e) { return null; } }
    // Passive (no success message anywhere it's called) - a failure is told
    // once per session via savePassive (NH-12).
    function saveLast(id) { return savePassive(LAST_KEY, id); }
    // perform-screen prefs (scroll speed + view + fontScale + fontMode),
    // remembered per device. Sizing model v3 (operator-refined 2026-07-24):
    // fontMode 'auto' (the default - fit the viewport width) vs 'manual' (a
    // user-stepped/pinched size). A manual fontScale persists across songs,
    // stage opens, and reloads; auto stays auto. Both are ADDITIVE fields on
    // the v2 shape - old readers ignore them, old stored prefs simply lack
    // them (fontScale falls back to 1, fontMode to 'auto').
    // v2: view is the tri-state 'lyrics'|'chords'|'both'. v1's 'lyrics' rendered
    // chords-over-lyrics, which is now called 'both' - migrate it as such.
    var PERF_KEY = prefix + ".perfprefs.v2";
    var PERF_KEY_V1 = prefix + ".perfprefs.v1";
    function loadPerfPrefs() {
      try {
        var r = localStorage.getItem(PERF_KEY);
        if (r) return JSON.parse(r);
        var v1 = localStorage.getItem(PERF_KEY_V1);
        if (v1) { var p = JSON.parse(v1); if (p.view === 'lyrics') p.view = 'both'; return p; }
        return {};
      } catch (e) { return {}; }
    }
    // stageDefaultView = the PERSISTED Stage view preference. STATE.performView is
    // the CURRENT view, which a per-launch seed (song-view Stage) may transiently
    // override without changing the saved default - only an in-Stage view tap
    // (setPerformView) updates the default. Persisting STATE.performView instead
    // would let staging one custom song (forced 'chords') leak into every later
    // setlist Perform. (Assigned just after STATE is built, below.)
    var stageDefaultView;
    // Passive - see savePassive (told once per session, never per slider drag).
    // idx: the last position reached in a SETLIST-anchored Stage session (see
    // lastSetSessionIdx below) - lets "Start" resume where the performer left
    // off instead of always reopening on song 1 (P1-4).
    // VOLLEY-1 (high): the resume index is a position in a SPECIFIC setlist, so
    // it is persisted with a fingerprint of that setlist. Add, remove, reorder
    // or clear, and the stored index now points at a different song - Start
    // would silently open the wrong one. On load the index is honoured only
    // when the fingerprint still matches; otherwise it resets to the top.
    // fontScale/fontMode come from the v3 sizing model (#302, landed): the
    // persisted user size and whether it was auto-fitted or set by hand. All
    // four fields are independent - the merge keeps every one of them.
    function setFingerprint(ids) { return (ids || []).join('|'); }
    function savePerfPrefs() { return savePassive(PERF_KEY, JSON.stringify({ speed: STATE.scrollSpeed, view: stageDefaultView, idx: lastSetSessionIdx, setfp: setFingerprint(STATE.setlist), fontScale: STATE.fontScale, fontMode: STATE.fontMode })); }
    var _pp = loadPerfPrefs();
    var STATE = {
      search: "", genre: "all", mineOnly: false, key: "all", current: null, transpose: 0, view: "lyrics",
      setEditMode: false, lastRemoved: null, // set-edit mode gates reorder/remove; lastRemoved enables undo
      setlist: [], performDim: false, performTpose: 0,
      performView: (_pp.view === 'chords' || _pp.view === 'lyrics' || _pp.view === 'both') ? _pp.view : 'both',
      fontScale: clampFontScale(typeof _pp.fontScale === 'number' ? _pp.fontScale : 1), ctrlsOpen: false,
      // v3 sizing: fontMode 'auto' (fit the viewport width - the default) vs
      // 'manual' (the persisted user size above). effScale mirrors the scale
      // actually APPLIED to --pscale right now - the baseline A-/A+/pinch
      // step from (never a stored value; see stepScaleFrom's header).
      fontMode: (_pp.fontMode === 'manual') ? 'manual' : 'auto', effScale: 1,
      scrolling: false, scrollSpeed: (typeof _pp.speed === 'number' ? _pp.speed : 28), scrollRAF: null, wakeLock: null,
      // S-SET-INTEGRITY (UAT U22): one-shot "N removed song(s) skipped" line,
      // set by navQueue()/pPrev/pNext right before a re-render whenever
      // QUEUE.stepResolvable() had to step past a dangling setlist ref; a nav
      // with nothing to skip clears it back to null. Never persisted.
      queueSkipNotice: null
    };
    STATE.setlist = loadSet();
    // NH-12: the DATA slots (custom songs + setlist) persist through
    // persistData(), which rolls memory back to the last value known to be on
    // disk when a write fails - so the screen never shows a song or setlist
    // edit that a reload would lose. lastGood is that on-disk value.
    var DATA_SLOTS = {};
    DATA_SLOTS[CUSTOM_KEY] = {
      get: function () { return JSON.stringify(customSongs); },
      set: function (raw) { customSongs = JSON.parse(raw); }
    };
    DATA_SLOTS[STORE_KEY] = {
      get: function () { return JSON.stringify(STATE.setlist); },
      set: function (raw) { STATE.setlist = JSON.parse(raw); }
    };
    var lastGood = {};
    lastGood[CUSTOM_KEY] = DATA_SLOTS[CUSTOM_KEY].get();
    lastGood[STORE_KEY] = DATA_SLOTS[STORE_KEY].get();
    // keys: the slots this one user action changed - written all-or-nothing.
    // opts.quiet: the caller shows its own failure message (Compose toasts).
    // opts.passive: housekeeping - keep memory, tell the user once (savePassive rules).
    function persistData(keys, opts) {
      opts = opts || {};
      var pairs = keys.map(function (k) { return [k, DATA_SLOTS[k].get()]; });
      if (commitWrites(pairs)) {
        pairs.forEach(function (p) { lastGood[p[0]] = p[1]; });
        return true;
      }
      if (opts.passive) {
        if (!saveFailShown) { saveFailShown = true; showToast(PASSIVE_SAVE_FAIL_MSG, true); }
        return false;
      }
      keys.forEach(function (k) { DATA_SLOTS[k].set(lastGood[k]); });
      if (keys.indexOf(CUSTOM_KEY) >= 0) {
        rebuildAll();
        // STATE.current may point at an object the rollback just replaced.
        if (STATE.current && STATE.current.custom) STATE.current = songById(STATE.current.id);
      }
      saveFailShown = true;
      if (!opts.quiet) showToast(SAVE_FAIL_MSG, true);
      return false;
    }
    stageDefaultView = STATE.performView; // persisted Stage-view default (see savePerfPrefs above)
    // Last index reached in a setlist-anchored Stage session (P1-4) - persisted
    // alongside the other perf prefs so the setlist's Start button resumes there
    // instead of hardcoding song 1. Only ever moved by pPrev/pNext WHILE the
    // active queue is anchored to STATE.setlist (see perfIsSetSession below) - a
    // single-song Stage launch (song-screen "Stage" button) never touches it, so
    // it can't leak an unrelated position into the next setlist Start.
    var lastSetSessionIdx = (typeof _pp.idx === 'number' && _pp.idx >= 0) ? _pp.idx : 0;
    // The fingerprint the stored index belongs to (see savePerfPrefs). Checked
    // at Start, not here: STATE.setlist is still empty at this point in boot.
    // An older pref with no fingerprint is treated as not matching - resuming
    // at the top once is the safe direction to be wrong in.
    var savedSetFp = (typeof _pp.setfp === 'string') ? _pp.setfp : null;
    function songById(id) { for (var i = 0; i < ALLSONGS.length; i++) if (ALLSONGS[i].id === id) return ALLSONGS[i];
      // Switched off, band songs leave the lists but a setlist keeps the ones it holds.
      return global.BandUI ? global.BandUI.song(id) : null; }

    /* ===================== LIBRARY (unified Repertoire; Set lives on the Jam tab) =====
     * The old Songs|Tracks split is dissolved: a song and its curated backing track
     * are ONE item in a single Repertoire (repertoire.js merges + dedups). The old
     * Repertoire|Set top toggle (#typeToggle) is retired too - the Set / Perform
     * surface is a SEGMENT of the Songs screen now (SONGS-MERGE phase 1), so the screen is
     * ALWAYS the repertoire: search + the Genre/Key facet chips over the merged
     * list. The finder tab is retired; its Practice Studio (solo scale + chords +
     * circle) stays reachable by tapping a playable item (openStudioCb), and
     * curation moves to +Add / per-item edit (M2). */

    /* ---- merged repertoire (songs.json + backing tracks, deduped) ---- */
    var REPERTOIRE = [];
    // getTracks() (from tracks.js) already applies the URL overlay + custom tracks.
    function buildRepertoire() {
      // Suppress the backing tracks of any catalog song a fork shadows, so a fork
      // REPLACES its original completely (no leftover generic track, and no orphaned
      // standalone track row once the fork is renamed).
      var suppress = shadowedTrackKeys(CATALOG, customSongs, global.Repertoire.matchKey);
      var tracks = getTracks();
      if (Object.keys(suppress).length) {
        // Suppress only the SEED/catalog backing track a fork shadows - NEVER a user's
        // own custom track that happens to share the title (that's their data, keep it).
        tracks = tracks.filter(function (t) { return t.custom || !suppress[global.Repertoire.matchKey(t)]; });
      }
      var built = global.Repertoire.build(ALLSONGS, tracks);
      // Band songs go last, so they never push your own songs or jams down.
      REPERTOIRE = built.filter(function (r) { return !r.band; }).concat(built.filter(function (r) { return r.band; }));
      return REPERTOIRE;
    }
    function chipBtn(label, on, fn) {
      var b = document.createElement('button');
      b.className = 'chip' + (on ? ' on' : '');
      b.textContent = label;
      b.onclick = fn;
      return b;
    }
    // Unified facet bar: Genre + Key chips derived from the current repertoire.
    // (Search is the text input; these replace the old decade chips.)
    // Populate the two filter dropdowns + the collapsed bar's readout.
    // Named renderFilterChips still because every caller says that; it now
    // renders SELECTS (operator UAT 2026-07-26: the two chip strips cost 177px
    // of vertical space that the song list needed back).
    function renderFilterChips() {
      buildRepertoire();
      // Heal a dead-end facet: deleting the last custom item while filtered to
      // Mine would drop the option but leave the (now-invisible) filter active,
      // showing an empty list with nothing selected.
      if (STATE.mineOnly && !REPERTOIRE.some(isMine)) STATE.mineOnly = false;

      if (el.genreSel) {
        var gsel = el.genreSel;
        gsel.innerHTML = '';
        gsel.appendChild(new Option('All genres', 'all'));
        // Mine is an OWNERSHIP facet, not a genre - it sits first, and only when
        // the user actually has something of their own (the options reflect what
        // is in the repertoire, same contract the chips had).
        if (REPERTOIRE.some(isMine)) gsel.appendChild(new Option('Mine', '__mine'));
        global.Repertoire.genres(REPERTOIRE).forEach(function (g) {
          gsel.appendChild(new Option(g, g));
        });
        gsel.value = STATE.mineOnly ? '__mine' : STATE.genre;
      }
      if (el.keySel) {
        var ksel = el.keySel;
        ksel.innerHTML = '';
        ksel.appendChild(new Option('Any key', 'all'));
        global.Repertoire.keys(REPERTOIRE).forEach(function (k) { ksel.appendChild(new Option(k, k)); });
        ksel.value = STATE.key;
      }
      renderFilterSummary();
    }

    // The collapsed control has to SAY what is filtering, or collapsing it would
    // hide state - which is worse than the space it costs. Reads as the active
    // facets, or the resting invitation when nothing is on.
    function filterIsActive() {
      return !!(STATE.search || STATE.mineOnly || (STATE.genre && STATE.genre !== 'all') || (STATE.key && STATE.key !== 'all'));
    }
    function renderFilterSummary() {
      if (!el.filterLabel) return;
      var bits = [];
      if (STATE.mineOnly) bits.push('Mine');
      else if (STATE.genre && STATE.genre !== 'all') bits.push(STATE.genre);
      if (STATE.key && STATE.key !== 'all') bits.push('Key ' + STATE.key);
      if (STATE.search) bits.push('"' + STATE.search + '"');
      var on = bits.length > 0;
      el.filterLabel.textContent = on ? bits.join(' · ') : 'Search & filter';
      if (el.filterBtn) el.filterBtn.classList.toggle('on', on);
      if (el.filterClear) el.filterClear.hidden = !on;
    }
    function clearAllFilters() {
      STATE.search = ''; STATE.genre = 'all'; STATE.key = 'all'; STATE.mineOnly = false;
      if (el.search) el.search.value = '';
      if (el.searchClear) el.searchClear.hidden = true;
      renderFilterChips(); renderSongs();
    }
    function openFilterSheet(open) {
      if (!el.filterSheet) return;
      el.filterSheet.hidden = !open;
      if (el.filterBtn) el.filterBtn.setAttribute('aria-expanded', String(!!open));
      if (open && el.search) { try { el.search.focus({ preventScroll: true }); } catch (e) { el.search.focus(); } }
    }

    // Action-ladder fallback for an item with no curated video: find one on YouTube.
    function ytSearch(s) {
      window.open(ytSearchURL(s), '_blank', 'noopener');
    }
    // Where a repertoire tap lands (approach A): a chord sheet opens the song screen
    // (openPractice); a pure backing track opens the Practice Studio (solo scale +
    // chords + circle); otherwise a YouTube search.
    function openRepertoireItem(rec) {
      var p = global.Repertoire.playability(rec);
      // Round 8 (operator UAT: "clicking the I icon... goes directly to the
      // solo view. I don't see how I get to the song edit view"): the details
      // chip is the EDIT + CHORD door, never the Solo view. ANY real song
      // routes to its practice detail - a saved compose progression has seq
      // but no lyric sheet, and the old p.sheet gate bounced its details tap
      // into the Studio with no path to Edit. Solo stays one tap away INSIDE
      // the detail (the Solo row) and a body tap still plays. A chordless
      // CUSTOM song has nothing to view yet - its detail IS the Add/Edit
      // form. Catalog TRACKS (no song record) keep the Studio as their
      // detail: the key/scale HUD is their content.
      if (rec.id != null && songById(rec.id)) {
        var s = songById(rec.id);
        if (s.custom && (!s.seq || !s.seq.length)) { openEditForm(rec.id); return; }
        openPractice(rec.id);
        return;
      }
      if (openStudioCb && (p.studio || rec._track)) { openStudioCb(studioTarget(rec)); return; }
      ytSearch(rec);
    }
    // The ▶/↗ action button - play-from-row (PLAYER-FEEL): if this row IS the
    // track in the player, the tap is transport (toggle play/pause in place);
    // otherwise it starts the track with the Studio auto-minimized to the
    // bottom bar (startMini), so play feels like a music player - the list
    // stays put. A body tap still opens the full Studio/practice view
    // (openRepertoireItem, unchanged). No video -> YouTube search, as before.
    function repertoireAction(rec) {
      if (deskOn()) { deskOpen(rec); return; }
      // Guard on the STUDIO TARGET (not rec.yt directly) so "can play" here is
      // the exact npKeyFor predicate that lights the row - a song whose video
      // lives on its linked track plays like any other playable row (batch 4:
      // the setlist path hands raw song records straight in).
      var t = playTarget(rec);
      if (t && (t.yt || t.video || t.band) && openStudioCb) {
        if (togglePlayCb && isNow(rec, t)) { togglePlayCb(); return; }
        openStudioCb(t, { startMini: true });
        return;
      }
      ytSearch(rec);
    }
    // PLAYER-FEEL v6 (UAT batch 6, "keep playing to the next song in the
    // currently selected list filter"): the player's QUEUE is the current
    // view's playable pool, re-derived from STATE at advance time (not a
    // snapshot) - All holds every playable row, Jams all but the band's, and the
    // Setlist segment walks the set in its hand order. A band song still playing
    // under the Jams list keeps the band's queue while the switch is on.
    // Search/genre/key filters apply exactly as rendered.
    // Jams are videos to play along with. What the band plays has its own segment.
    function inJams(rec) { var t = playTarget(rec); return !!t && !t.band; }
    function nowKey() { var np = getNowPlayingCb ? getNowPlayingCb() : null; return np ? np.key : null; }
    function bandQueue() { return songsSeg === 'band' || (songsSeg === 'jams' && bandOn() && !!global.BandUI.song(nowKey())); }
    function playablePool() {
      var recs;
      if (songsSeg === 'set') {
        recs = STATE.setlist.map(songById).filter(Boolean);
      } else {
        buildRepertoire();
        recs = songsSeg === 'band' ? REPERTOIRE.slice() : libraryFilter(global.Repertoire, REPERTOIRE, { q: STATE.search, genre: STATE.genre, key: STATE.key, mine: STATE.mineOnly });
        if (bandQueue()) recs = recs.filter(inBandView);
        else if (songsSeg === 'jams') recs = recs.filter(inJams);
        // Playing one of your own from Home, Next stays with your own.
        var mine = songsSeg === 'band' ? mySongs() : [], now = nowKey();
        if (now != null && mine.some(function (r) { return npKeyFor(r) === now; })) recs = mine;
      }
      return recs.filter(function (r) { return npKeyFor(r) != null; });
    }
    // dir 'next'|'prev'; shuffle picks a random OTHER pool member. Returns
    // true if it started something (the player uses false to fall back to an
    // honest end-state). Keeps the caller's surface: expanded stays expanded,
    // mini stays the bar. listed: only when what plays now is in this list (a song
    // being written in Compose is not, and must not start somebody else's).
    function playNeighbor(dir, shuffle, currentKey, listed) {
      if (!openStudioCb) return false;
      var pool = playablePool();
      if (!pool.length) return false;
      var idx = -1;
      for (var i = 0; i < pool.length; i++) { if (npKeyFor(pool[i]) === currentKey) { idx = i; break; } }
      if (listed && idx < 0) return false;
      var rec;
      if (shuffle && bandQueue() && pool.length > 1) {
        // Every song in the station once before any comes round again.
        if (!bandBag) bandBag = global.BandUI.bag();
        if (idx >= 0) bandBag.played(pool[idx].id);
        var pick = bandBag.next(pool.map(function (r) { return r.id; }));
        rec = pool.filter(function (r) { return r.id === pick; })[0];
      } else if (shuffle && pool.length > 1) {
        do { rec = pool[Math.floor(Math.random() * pool.length)]; } while (npKeyFor(rec) === currentKey);
      } else if (pool.length === 1 && idx === 0) {
        return false; // the only playable IS the current one - nothing to advance to
      } else {
        rec = pool[((idx < 0 ? 0 : idx + (dir === 'prev' ? -1 : 1)) + pool.length) % pool.length];
      }
      var keepExpanded = !!(getStudioExpandedCb && getStudioExpandedCb());
      openStudioCb(playTarget(rec), { startMini: !keepExpanded });
      deskFollow(rec);
      return true;
    }
    // PLAYER-FEEL: live now-playing row state as a CLASS SWEEP over the rows
    // already in the DOM (rows carry data-npkey; list-item.js renders both the
    // ▶ glyph and the equalizer, classes flip which shows). Deliberately not a
    // re-render: rebuilding the list on every play/pause would jump the scroll
    // under the user's thumb.
    function refreshNowPlaying(detail) {
      var key = detail && detail.key;
      var paused = !!(detail && detail.paused);
      [el.songsList, el.setBody, el.homeTop].forEach(function (host) {
        if (!host) return;
        host.querySelectorAll('[data-npkey]').forEach(function (row) {
          var on = !!key && row.getAttribute('data-npkey') === key;
          row.classList.toggle('isPlaying', on);
          row.classList.toggle('isPaused', on && paused);
          // Round 5: no per-row play control - the state is announced on the
          // row itself; the leading chip's equalizer is the visual (CSS swap).
          if (on) row.setAttribute('aria-current', 'true'); else row.removeAttribute('aria-current');
        });
      });
    }
    document.addEventListener('music:nowplaying', function (e) { refreshNowPlaying(e.detail || {}); paintHero(); });
    // Display-only record override shared by EVERY ListItem render site (library
    // + setlist - codex #91 caught the setlist rendering raw records):
    // - artist sentinel 'search' (tracks.json placeholder = "resolve via search")
    //   reads as a band literally named "search" -> show 'Unknown'.
    // - an artist-less Compose save would pair a blank artist with the year,
    //   printing a bare "· 2026" -> drop the year so no meta line renders.
    // The real record (navigation/actions/queries) is never mutated.
    function displayRecFor(rec) {
      var artistVal = rec.artist != null ? rec.artist : rec.a;
      // A groove is picked by tempo and style, and the two fit one line.
      if (rec.band) return Object.assign({}, rec, { seq: null });
      if (artistVal === 'search') return Object.assign({}, rec, { artist: 'Unknown', a: 'Unknown' });
      if (!artistVal) return Object.assign({}, rec, { y: null, year: null });
      return rec;
    }
    // S-FIRSTRUN (F4): the fresh-profile Library cue - teaches BOTH "tap a song
    // to open it" and "the chord-count badge tells you the easy ones" in one
    // compact banner, above the song list (never on the search/chip filter
    // chrome renderFilterChips owns, so it survives the future M3 filter-bar
    // rework). renderSongs() calls this on every render; firstrunBannerEl
    // guards against re-inserting a duplicate node on re-renders (search
    // typing, chip taps, tab switches) once it's already showing. Once the x
    // dismisses it, Notables persists that forever and this stays a no-op.
    var firstrunBannerEl = null;
    function renderFirstrunNotable() {
      if (firstrunBannerEl) firstrunBannerEl.hidden = songsSeg === 'band';
      if (songsSeg === 'band') return; // Home says what to do by itself
      if (firstrunBannerEl || !el.libSongs || !el.songsList || !global.Notables) return;
      if (!firstrunShouldRender(global.Notables)) return; // dismissed, or slot held elsewhere - skip silently
      var banner = global.Notables.renderBanner({
        consumerId: 'firstrun',
        text: 'Your Library - pick songs here to build your setlist. A song with just a few chords (like 3) is the easiest place to start.',
        onDismiss: function () {
          if (firstrunBannerEl && firstrunBannerEl.parentNode) firstrunBannerEl.parentNode.removeChild(firstrunBannerEl);
          firstrunBannerEl = null;
        }
      });
      if (!banner) return; // no `document` available (Node without a DOM stub)
      firstrunBannerEl = banner;
      el.libSongs.insertBefore(banner, el.songsList);
    }
    /* ---- SONGS-MERGE phase 1: the All | Setlist segment ------------------
     * Library and Setlist were two tabs listing the same records, so nothing
     * said which one was the truth about a song. They are ONE surface now and
     * the setlist is a VIEW of it.
     *
     * The segment is NOT persisted (operator ruling): Songs always opens on
     * All, so the app never changes shape depending on state - which is the
     * class of surprise the merge exists to remove.
     */
    // UAT 2026-08-09: Jams is the DEFAULT view - the app opens on what you can
    // PLAY (the music-player identity), All is one tap away. Pairs with the
    // Jams-first segment order in play/index.html.
    // With the band on, Songs opens on Home instead: play an original, write your
    // own, your songs, then a YouTube playlist. In code its segment is 'band'.
    var songsSeg = bandOn() ? 'band' : 'jams';
    var bandStation = null, bandBag = null;
    function inBandView(rec) { return !!rec.band && global.BandUI.inStation(rec, bandStation); }
    function renderBandBar() {
      if (!el.bandBar) return;
      el.bandBar.hidden = songsSeg !== 'band';
      if (!el.bandBar.hidden) global.BandUI.renderStations(el.bandBar, bandStation, setBandStation, function () {
        if (setShuffleCb) setShuffleCb(true);
        playNeighbor('next', true, nowKey()); // never the one already playing
      }, global.Tracks && global.Tracks.ICON_SHUFFLE);
    }
    /* ---- Home: what leads the band's view (wiki systems/songs-home.md) ---- */
    var HOME_MINE = 3;
    // Songs the player wrote, newest first. A copy of a catalog song is not one.
    function mySongs() {
      return customSongs.filter(function (c) { return !c.forkOf && hasChordSheet(songById(c.id)); }).reverse()
        .map(function (c) { return REPERTOIRE.filter(function (r) { return r.id === c.id; })[0]; }).filter(Boolean);
    }
    function homeBtn(id, cls, text, fn) {
      var b = document.createElement('button');
      b.type = 'button'; b.id = id; b.className = cls; b.textContent = text; b.onclick = fn;
      return b;
    }
    function homeLabel(text) {
      var h = document.createElement('h2'); h.className = 'setLbl homeLbl'; h.textContent = text;
      return h;
    }
    function renderHome() {
      if (!el.homeTop) return;
      el.homeTop.hidden = songsSeg !== 'band';
      el.homeTop.innerHTML = '';
      if (el.homeTop.hidden) return;
      var mine = mySongs();
      if (mine.length) {
        var own = document.createElement('div'), head = document.createElement('div');
        own.className = 'homeMine'; head.className = 'homeRow';
        head.appendChild(homeLabel('Your songs'));
        if (mine.length > HOME_MINE) head.appendChild(homeBtn('homeAllMine', 'chip', 'See all', function () {
          clearAllFilters(); STATE.mineOnly = true; renderFilterChips(); setSongsSeg('all');
        }));
        own.appendChild(head);
        mine.slice(0, HOME_MINE).forEach(function (rec) { own.appendChild(songRow(rec)); });
        el.homeTop.appendChild(own);
      } else {
        var first = songById(global.BandUI.songs()[0].id), hero = document.createElement('button');
        hero.type = 'button'; hero.id = 'homeHero'; hero.className = 'homeHero';
        hero.setAttribute('data-npkey', npKeyFor(first));
        hero.innerHTML = '<span class="homeDisc" aria-hidden="true"></span><span class="homeWords"><b></b><span></span></span>';
        hero.querySelector('b').textContent = first.t;
        hero.querySelector('.homeWords span').textContent = first.genre + ', ' + first.bpm + ' bpm. A full band, one tap.';
        hero.onclick = function () { repertoireAction(first); };
        el.homeTop.appendChild(hero);
      }
      var acts = document.createElement('div'); acts.className = 'homeRow homeActs';
      acts.appendChild(homeBtn('homeWrite', 'btn red', songSections.length ? 'Back to your song' : 'Write your own song', function () {
        switchTab('compose'); setComposeMode('song');
      }));
      acts.appendChild(homeBtn('homeImport', 'btn ghost', 'YouTube playlist', function () { openAddForm({ playlist: true }); }));
      acts.lastChild.setAttribute('aria-label', 'Import a YouTube playlist');
      el.homeTop.appendChild(acts);
      el.homeTop.appendChild(homeLabel('Originals'));
      paintHero();
      var np = getNowPlayingCb ? getNowPlayingCb() : null;
      refreshNowPlaying(np ? { key: np.key, paused: np.paused } : {});
    }
    // The big button says what a tap does now: play, or pause what it started.
    function paintHero() {
      var hero = el.homeTop && el.homeTop.querySelector('.homeHero');
      if (!hero) return;
      var np = getNowPlayingCb ? getNowPlayingCb() : null, on = !!np && np.key === hero.getAttribute('data-npkey') && !np.paused;
      hero.querySelector('.homeDisc').innerHTML = global.Tracks ? (on ? global.Tracks.ICON_PAUSE : global.Tracks.ICON_PLAY) : '';
      hero.setAttribute('aria-label', (on ? 'Pause ' : 'Play ') + hero.querySelector('b').textContent);
    }
    function setBandStation(slug) { bandStation = slug; renderBandBar(); renderSongs(); }
    // A tapped chord whose recordings are still on the way, or did not come (band-neck.js).
    document.addEventListener('band:trouble', function (e) { showToast(e.detail.text, e.detail.failed ? 'err' : ''); });
    var bandWas = bandOn();
    document.addEventListener('music:band', function () {
      rebuildAll(); buildRepertoire();
      // A genre or key only the band had must not keep filtering once it is gone.
      if (!bandOn() && global.Repertoire.genres(REPERTOIRE).indexOf(STATE.genre) < 0) STATE.genre = 'all';
      if (!bandOn() && global.Repertoire.keys(REPERTOIRE).indexOf(STATE.key) < 0) STATE.key = 'all';
      renderFilterChips();
      if (!bandOn() && songsSeg === 'band') songsSeg = 'jams';
      if (bandOn() && !bandWas && songsSeg === 'jams') songsSeg = 'band'; // they turned it on to see it
      bandWas = bandOn();
      applySongsSeg();
      if (songsSeg === 'set') renderSetlist(); else renderSongs();
    });
    function paintContext(name) {
      var text = name === 'library' && songsSeg === 'band' && CONTEXTS.home || CONTEXTS[name];
      if (el.ctxLine && text != null) el.ctxLine.textContent = text;
    }
    function applySongsSeg() {
      if (!currentTab || currentTab === 'library') paintContext('library');
      var isSet = songsSeg === 'set';
      // UAT 2026-08-08: Jams = the playable subset ("they can be played! it's
      // like the ones that can't are broken"). A VIEW of the All list (same
      // search/filter chrome), not a new surface - only the setlist swaps chrome.
      var isJams = songsSeg === 'jams';
      if (el.segAll) { el.segAll.classList.toggle('on', songsSeg === 'all'); el.segAll.setAttribute('aria-selected', String(songsSeg === 'all')); }
      if (el.segJams) { el.segJams.classList.toggle('on', isJams); el.segJams.setAttribute('aria-selected', String(isJams)); }
      if (el.segBand) { el.segBand.hidden = !bandOn(); el.segBand.classList.toggle('on', songsSeg === 'band'); el.segBand.setAttribute('aria-selected', String(songsSeg === 'band')); }
      renderBandBar();
      if (el.segSet) { el.segSet.classList.toggle('on', isSet); el.segSet.setAttribute('aria-selected', String(isSet)); }
      // Chrome swaps wholesale: a setlist is hand-ordered, not searched.
      if (el.segAllChrome) el.segAllChrome.hidden = isSet || songsSeg === 'band'; // Home has no search: All holds every song
      if (songsSeg === 'band' && el.filterSheet && !el.filterSheet.hidden) openFilterSheet(false);
      if (el.libSongs) el.libSongs.hidden = isSet;
      if (el.libSet) el.libSet.hidden = !isSet;
      // The setlist head row (count + Clear + Start) belongs to the Setlist
      // view only; renderSetlist decides whether its buttons show at all.
      if (el.setHead) el.setHead.hidden = !isSet;
      // The count badge answers "is there anything in there?" without switching.
      if (el.segSetCount) {
        var n = STATE.setlist.length;
        el.segSetCount.textContent = n ? String(n) : '';
        el.segSetCount.hidden = !n;
      }
    }
    function setSongsSeg(seg) {
      if (seg !== 'all' && seg !== 'jams' && seg !== 'set' && !(seg === 'band' && bandOn())) return;
      if (seg === songsSeg) { applySongsSeg(); return; }
      songsSeg = seg;
      applySongsSeg();
      if (seg === 'set') renderSetlist(); else renderSongs();
    }

    // One song as a row of the library, with everything a tap on it does.
    function songRow(rec) {
      var sid = rec.id;
      // only chord-sheet items can join a setlist; a pure/video-only track (no
      // seq) can't - it would later crash s.seq.map in Perform. songById alone
      // is insufficient: a seq-less custom track has an id too.
      var hasSheet = sid != null && hasChordSheet(songById(sid));
      // S-SETADD-KEYSEED: a row with no sheet but a known key gets a LIVE + that
      // seeds one chord (below) instead of the S-SETADD-EVIDENT ghost - the
      // ghost is reserved for rows with NEITHER (addAffordance decides).
      var state = sid == null ? 'blocked' : addAffordance(rec, hasSheet);
      var canAdd = state !== 'blocked';
      var inSet = state === 'add' && STATE.setlist.indexOf(sid) >= 0;
      // SSOT: one shared renderer for every Repertoire / Set item (shared/list-item.js).
      // SONGS-MERGE phase 1, the rule that removes the confusion: a row's
      // affordances derive from what is TRUE of the song (is it in the set,
      // and where), NOT from which view you happen to be standing in. So an
      // in-setlist song shows its POSITION and its remove handle here in the
      // All view too - "is this in my set, and where?" stops requiring a
      // trip to another screen.
      //
      // Deliberately NOT the grip: reorder is only meaningful where the
      // order is the content. In a searched/filtered list a drag handle
      // would reorder against an order that isn't on screen - an affordance
      // that lies. #songsList hides it in CSS; the Setlist view keeps it.
      var setIdx = sid == null ? -1 : STATE.setlist.indexOf(sid);
      var npNow = getNowPlayingCb ? getNowPlayingCb() : null;
      var npKey = npKeyFor(rec);
      var node = global.ListItem.render(displayRecFor(rec), {
        // Stays segment:'library' deliberately. An earlier cut rendered in-set
        // rows here as 'set' rows - which gave them the setlist's red remove
        // handle. In a list of ALL songs that reads as "delete this song",
        // not "take it out of tonight's set": the same glyph means something
        // different depending on what the list IS. The existing check-mark
        // toggle already says "in set, tap to take it out" unambiguously, so
        // only the POSITION is borrowed from the set view.
        segment: 'library',
        position: setIdx >= 0 ? setIdx + 1 : null,
        inSet: inSet,
        // UAT 2026-08-08 (batch 4, "make row tap anywhere play"): a body tap
        // PLAYS a playable row (same transport/startMini routing as the ▶
        // glyph); the leading chip is the details door. Videoless rows keep
        // body = details (there is nothing to play).
        onActivate: npKey != null
          ? function () { repertoireAction(rec); }
          : function () { openRepertoireItem(rec); },
        onLead: function () { openRepertoireItem(rec); },
        onAdd: state === 'add' ? function () { toggleSet(sid); }
          : state === 'seed' ? function () { seedKeyChordAndAdd(rec); }
          : null,
        // Operator UAT 2026-07-12: a silently missing + reads as broken ("feels
        // like something is broken"). The ghost + names the limitation at the
        // primitive; tapping teaches the fix path (add chords via edit). Only
        // rows with neither a sheet nor a key still get it (S-SETADD-EVIDENT #249).
        addBlockedReason: canAdd ? null : 'No chords yet - can\'t join a setlist',
        onAddBlocked: canAdd ? null : function () {
          showToast('No chords on this track yet - edit it and add a progression to use it in a setlist.');
        },
        nowPlaying: npNow != null && npKey != null && npNow.key === npKey,
        nowPaused: !!(npNow && npNow.paused)
      });
      if (npKey) node.setAttribute('data-npkey', npKey);
      if (sid != null) node.setAttribute('data-sid', sid);
      if (sid != null && String(sid) === deskOpenId()) node.classList.add('isOpen');
      return node;
    }
    function renderSongs() {
      if (!el.songsList) return;
      // Compose calling this right after a save happens while the Library
      // SCREEN is still hidden (display:none - the Compose tab is the one on
      // screen) - offsetParent goes null under a hidden ancestor (the same
      // visibility heuristic self-serve-execution's render-verify rule uses).
      // Only consume pendingHighlightId once the Library is ACTUALLY the
      // screen the user is looking at, or the highlight would fire-and-fade
      // invisibly and never be seen. Until then it just keeps waiting.
      var visible = !!el.songsList.offsetParent;
      renderFirstrunNotable();
      buildRepertoire();
      renderHome();
      var filtered = songsSeg === 'band' ? REPERTOIRE.slice() : libraryFilter(global.Repertoire, REPERTOIRE, { q: STATE.search, genre: STATE.genre, key: STATE.key, mine: STATE.mineOnly });
      // UAT 2026-08-08: the Jams segment keeps ONLY playable rows - npKeyFor is
      // the same predicate that decides whether a row can light up as
      // now-playing (studio target with a video), so "in Jams" and "can play"
      // can never drift apart.
      if (songsSeg === 'jams') {
        filtered = filtered.filter(function (rec) { return npKeyFor(rec) != null && inJams(rec); });
        // UAT 2026-08-09 (round 5): the 'welcome' jam (the tour's landing
        // track - the ad-free reggae original) leads the list, then
        // 'featured' rows (Harry Hood), then the rest. Data-driven stable
        // 3-bucket partition - move the tags in tracks.json to re-rank.
        var lead = [], feat = [], rest = [];
        filtered.forEach(function (rec) {
          var t = studioTarget(rec);
          var tags = (t && t.tags) || [];
          (tags.indexOf('welcome') >= 0 ? lead : tags.indexOf('featured') >= 0 ? feat : rest).push(rec);
        });
        filtered = lead.concat(feat, rest);
      } else if (songsSeg === 'band') filtered = filtered.filter(inBandView);
      if (filtered.length === 0) {
        var es = libraryEmptyState({ key: STATE.key });
        var box = document.createElement('div');
        box.className = 'empty';
        box.appendChild(document.createTextNode(
          songsSeg === 'jams'
            ? 'No playable tracks match. Add a YouTube video to a song and it joins Jams.'
            : es.message));
        if (es.clearKey) {
          var clr = document.createElement('button');
          clr.type = 'button';
          clr.className = 'emptyClear';
          clr.textContent = 'Search Any key';
          clr.onclick = function () { STATE.key = 'all'; renderFilterChips(); renderSongs(); };
          box.appendChild(clr);
        }
        el.songsList.innerHTML = '';
        el.songsList.appendChild(box);
        if (el.libCount) el.libCount.textContent = '';
        // do NOT consume here: a filtered/empty render never showed the row -
        // the highlight stays pending until the row actually appears (codex #91).
        return;
      }
      el.songsList.innerHTML = '';
      var justSavedEl = null;
      filtered.forEach(function (rec) { el.songsList.appendChild(songRow(rec)); });
      if (pendingHighlightId != null) justSavedEl = el.libSongs.querySelector('[data-sid="' + CSS.escape(String(pendingHighlightId)) + '"]');
      pendingHighlightExtra.forEach(function (id) {
        var row = el.libSongs.querySelector('[data-sid="' + CSS.escape(String(id)) + '"]');
        if (row) row.classList.add('justSaved');
      });
      if (el.libCount) el.libCount.textContent = songsSeg === 'band' ? '' : filtered.length + ' of ' + REPERTOIRE.length;
      // Post-save discoverability (B3 pilot UAT: "after saving, it's hidden near
      // the bottom of the library's song list") - scroll the new row into view
      // and give it a brief accent pulse (CSS handles the ~2s fade) so it's
      // findable without hunting a long list. Consumed ONLY when the row was
      // actually found and highlighted - a filtered/empty visible render keeps
      // the highlight pending for the render that really shows it (codex #91).
      if (visible && pendingHighlightId != null && justSavedEl) {
        // 'auto' (instant), not 'smooth': on Android a long smooth scroll can be
        // interrupted by re-layout (toast mount) and strand the viewport mid-list
        // - the follow contract needs a GUARANTEED landing on the row.
        if (typeof justSavedEl.scrollIntoView === 'function') justSavedEl.scrollIntoView({ block: 'center' });
        justSavedEl.classList.add('justSaved');
        pendingHighlightId = null;
        pendingHighlightExtra = [];
      }
    }
    function syncSearchClear() { if (el.searchClear) el.searchClear.hidden = !el.search.value.length; }
    if (el.search) el.search.oninput = function () { STATE.search = el.search.value; syncSearchClear(); renderSongs(); renderFilterSummary(); };
    // The collapsed control + its sheet (operator UAT 2026-07-26).
    if (el.filterBtn) el.filterBtn.onclick = function () { openFilterSheet(el.filterSheet && el.filterSheet.hidden); };
    if (el.filterDone) el.filterDone.onclick = function () { openFilterSheet(false); };
    if (el.filterClear) el.filterClear.onclick = function () { clearAllFilters(); openFilterSheet(false); };
    if (el.genreSel) el.genreSel.onchange = function () {
      var v = el.genreSel.value;
      // Mine and a genre are mutually exclusive - the same contract the chips had.
      if (v === '__mine') { STATE.mineOnly = true; STATE.genre = 'all'; }
      else { STATE.mineOnly = false; STATE.genre = v; }
      renderFilterChips(); renderSongs();
    };
    if (el.keySel) el.keySel.onchange = function () { STATE.key = el.keySel.value; renderFilterChips(); renderSongs(); };
    if (el.searchClear) el.searchClear.onclick = function () {
      el.search.value = ''; STATE.search = ''; syncSearchClear(); renderSongs(); el.search.focus();
    };

    /* ===================== SONG (views: Lyrics / Chords / Both + Stage) ===================== */
    // A song opens in one of three sheet views - Lyrics (sing-along), Chords
    // (campfire bars) or Both (chords over lyrics, the default) - picked via the
    // segmented control. Stage is a one-shot action - it launches the fullscreen
    // perform overlay over whichever view you're on, but is never persisted as the
    // default-open mode (otherwise every song-tap would trap you in fullscreen with
    // no way back to the chords).
    var SONGVIEW_KEY = prefix + ".songview.v1";
    var CHORDVIEW_KEY = prefix + ".chordsonly.v1"; // legacy 2-way toggle - migration source only
    function loadSongView() {
      try {
        var v = localStorage.getItem(SONGVIEW_KEY);
        if (v === 'lyrics' || v === 'chords' || v === 'both') return v;
        // legacy: chords-only '1' maps to Chords; the old Practice view was chords-over-lyrics = Both
        return localStorage.getItem(CHORDVIEW_KEY) === '1' ? 'chords' : 'both';
      } catch (e) { return 'both'; }
    }
    // Passive - see savePassive (told once per session).
    function saveSongView(v) { return savePassive(SONGVIEW_KEY, v); }
    STATE.songView = loadSongView();

    // open a song in the song screen. queueIds (optional) sets the running order:
    // opening from the Setlist passes the whole set so prev/next walks it; opening
    // a lone song from Songs passes nothing → a one-song (inactive) queue.
    // Where the open song detail returns to on Back. SONGS-MERGE phase 1: the
    // origin is now a SEGMENT of one surface ('all' | 'set'), not a tab. Back
    // must land you where you actually were - returning a setlist-opened song
    // to the All view would lose your place in the set, and labelling the
    // button "Songs" when it lands on the setlist would be a small lie on a
    // control whose whole job is telling you where you are going.
    var practiceOrigin = 'all';
    function openPractice(id, queueIds) {
      // Operator UAT 2026-07-17: back from the song detail returns WHERE YOU
      // CAME FROM - setlist entries go back to the Setlist, library entries to
      // the Library (it always went to Library before). Capture the origin tab
      // at open time; queue-nav re-renders (openCurrent) never overwrite it.
      practiceOrigin = (currentTab === 'library' && songsSeg !== 'all') ? songsSeg : 'all';
      if (queueIds && queueIds.length > 1 && queueIds.indexOf(id) >= 0) QUEUE.set(queueIds, queueIds.indexOf(id));
      else QUEUE.set([id]);
      STATE.queueSkipNotice = null; // fresh open - any stale notice from a prior practice session doesn't carry over
      openCurrent();
    }
    /* ---- WIDE SCREENS (desk.js): list, song, scale and tuner on one screen ----
     * Songs and the open song are ONE surface there: opening a song fills the
     * middle and the list stays put, so it is not a screen change and adds no
     * Back step. All of it is inert on a phone (deskOn() is false). */
    function deskOn() { return !!(global.Desk && global.Desk.on()); }
    function studioPayload(s, seq) {
      var csv = customById(s.id), mr = null;
      for (var i = 0; i < REPERTOIRE.length; i++) { if (REPERTOIRE[i].id === s.id) { mr = REPERTOIRE[i]; break; } }
      var sk = soloKeyFor((mr && mr.key && mr.mode) ? mr : s, seq, STATE.transpose);
      var payload = { id: s.id, title: s.t, artist: s.a, key: sk.key, mode: sk.mode, yt: (csv && csv.yt) || s.yt || null };
      if (s.custom) payload.custom = true;
      // The player's own song: the band can play it, in the key it is showing.
      if (s.custom && !s.forkOf && s.sheet) payload.ownBand = ownSong(s, STATE.transpose);
      if (s.band) Object.assign(payload, { band: s.band, bpm: s.bpm, genre: s.genre, seq: seq });
      return payload;
    }
    // The open song's scale and chords, silently, unless something is playing
    // (then the side column belongs to the track you hear).
    var deskTheorySig = null;
    function deskTheory() {
      if (!deskOn() || !openStudioCb || !STATE.current || !hasChordSheet(STATE.current)) return;
      if (getNowPlayingCb && getNowPlayingCb()) { deskTheorySig = null; return; }
      var s = STATE.current;
      var p = studioPayload(s, s.seq.map(function (c) { return tpose(c, STATE.transpose); }));
      if (!p.key || !p.mode) return;
      var sig = [p.id, p.key, p.mode, p.yt, REPERTOIRE.length].join('|');
      if (sig === deskTheorySig && document.querySelector('.bt-player.studio.on')) return;
      deskTheorySig = sig;
      openStudioCb(p, { quiet: true });
    }
    function deskShowSong(s) {
      global.Desk.mid('song');
      if (STATE.current !== s) { STATE.current = s; STATE.transpose = 0; }
      renderPractice();
    }
    // The middle follows the music: its chord sheet, or its scale when it has none.
    function deskFollow(rec) {
      if (!deskOn()) return;
      var s = rec.id != null ? songById(rec.id) : null;
      if (hasChordSheet(s)) deskShowSong(s); else { global.Desk.mid('jam'); deskMarkOpen(); }
    }
    // One tap on a row: play it if it can play, and show what there is to read.
    function deskOpen(rec) {
      var t = playTarget(rec), nk = npKeyFor(rec);
      var s = rec.id != null ? songById(rec.id) : null;
      var showing = hasChordSheet(s) ? (global.Desk.mid() === 'song' && STATE.current && STATE.current.id === s.id) : global.Desk.mid() === 'jam';
      if (nk && isNow(rec, t)) {
        if (showing && togglePlayCb) togglePlayCb(); else deskFollow(rec);
        return;
      }
      if (hasChordSheet(s)) saveLast(s.id);
      if (nk != null && openStudioCb) { openStudioCb(t, { startMini: true }); deskFollow(rec); return; }
      openRepertoireItem(rec);
    }
    // Something to read from the first second: the last song, else the first one
    // in the list with chords.
    function deskFill() {
      if (!deskOn()) return;
      if (currentTab === 'practice') { switchTab('library'); }
      var np = getNowPlayingCb ? getNowPlayingCb() : null;
      if (np) {
        var rec = playablePool().filter(function (r) { return npKeyFor(r) === np.key; })[0];
        if (rec) { deskFollow(rec); return; }
      }
      if (!STATE.current || !songById(STATE.current.id)) {
        var last = songById(loadLast());
        var lead = songsSeg === 'band' ? songById(global.BandUI.songs()[0].id) : null;
        STATE.current = hasChordSheet(last) ? last : lead || ALLSONGS.filter(hasChordSheet)[0] || null;
        STATE.transpose = 0;
      }
      if (STATE.current) { QUEUE.set([STATE.current.id]); deskShowSong(STATE.current); }
    }
    function deskOpenId() { return deskOn() && global.Desk.mid() === 'song' && STATE.current ? String(STATE.current.id) : null; }
    function deskMarkOpen() {
      var id = deskOpenId();
      [el.songsList, el.setBody, el.homeTop].forEach(function (host) {
        if (!host || !host.querySelectorAll) return;
        host.querySelectorAll('[data-sid]').forEach(function (r) { r.classList.toggle('isOpen', id != null && r.getAttribute('data-sid') === id); });
      });
    }
    // Left / Right: the player's own next and previous while something plays,
    // otherwise the next song down the list you are looking at.
    function deskStep(dir) {
      var np = getNowPlayingCb ? getNowPlayingCb() : null;
      var btn = np && document.querySelector(dir > 0 ? '.bt-player [data-npnext]' : '.bt-player [data-npprev]');
      if (btn) { btn.click(); return; }
      var host = songsSeg === 'set' ? el.setBody : el.libSongs || el.songsList; // Home's own rows too
      var rows = host ? [].slice.call(host.querySelectorAll('.listItem')) : [];
      if (!rows.length) return;
      var at = -1;
      rows.forEach(function (r, i) { if (r.classList.contains('isOpen')) at = i; });
      var row = rows[at < 0 ? (dir > 0 ? 0 : rows.length - 1) : (at + dir + rows.length) % rows.length];
      (row.querySelector('.li-body') || row).click();
      if (row.isConnected && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
    }
    if (typeof document !== 'undefined' && global.Desk) {
      document.addEventListener('music:desk', function () { deskFill(); deskMarkOpen(); });
      // Stopping the player hands the side column back to the open song.
      document.addEventListener('music:nowplaying', function (e) {
        if (!deskOn() || (e.detail && e.detail.key) || document.querySelector('.bt-player.studio.on')) return;
        deskTheorySig = null;
        setTimeout(function () { if (!document.querySelector('.bt-player.on')) deskFill(); }, 0);
      });
      document.addEventListener('keydown', function (e) {
        if (!deskOn()) return;
        // Sheets and dialogs with their own Escape close themselves. Asked on the
        // way DOWN (capture), while they are still open, so one press closes one.
        var layer = document.querySelector('.perform.on,.maxOv.on,.setOv:not([hidden]),.welcomeOv:not([hidden]),.rf-ov.on,.invModal.on,.bt-qpanel.on,.nk');
        var selfClosing = layer && layer.matches('.setOv,.welcomeOv,.rf-ov,.nk');
        var a = document.activeElement, field = global.Desk.typing(a);
        var act = global.Desk.action({
          key: e.key, mod: e.ctrlKey || e.metaKey || e.altKey, typing: field,
          // A mouse click leaves focus on what it hit. Only a control reached by
          // keyboard keeps Space for itself.
          control: !!(a && a !== document.body && a.matches(':focus-visible')),
          layer: !!layer,
          playArea: currentTab === 'library'
        });
        if (!act) return;
        if (act === 'back') {
          if (el.filterSheet && !el.filterSheet.hidden) openFilterSheet(false);
          else if (!selfClosing && currentTab !== 'drill' && global.NavHistory && global.NavHistory.depth() > 0) global.NavHistory.dismiss();
          return;
        }
        if (act === 'leaveField') {
          if (a === el.search) { openFilterSheet(false); a.blur(); }
          return;
        }
        e.preventDefault();
        if (act === 'playPause') { if (getNowPlayingCb && getNowPlayingCb() && togglePlayCb) togglePlayCb(); }
        else if (act === 'search') { if (songsSeg === 'set' || songsSeg === 'band') setSongsSeg('all'); openFilterSheet(true); if (el.search) { el.search.focus(); el.search.select(); } }
        else deskStep(act === 'next' ? 1 : -1);
      }, true);
    }
    // render whatever the queue cursor points at
    function openCurrent() {
      var id = QUEUE.current();
      STATE.current = id ? songById(id) : null;
      STATE.transpose = 0;
      if (!STATE.current) return;
      saveLast(STATE.current.id);
      if (deskOn()) {
        if (currentTab !== 'library') switchTab('library');
        deskShowSong(STATE.current);
        return;
      }
      switchTab('practice');
      renderPractice();
    }
    // S-SET-INTEGRITY (UAT U22): queue-nav step that defends against a
    // dangling setlist ref (a set member deleted elsewhere) - steps past any
    // unresolvable entry via QUEUE.stepResolvable(songById) instead of
    // landing on it (which used to null out STATE.current and fall to the
    // "Choose a song" empty state - the U22 repro). Sets a
    // one-shot notice for renderPractice's queue-nav counter when anything
    // was actually skipped; clears it on a normal skip-free move.
    function navQueue(dir) {
      var r = QUEUE.stepResolvable(dir, songById);
      STATE.queueSkipNotice = r.skipped > 0 ? skipNoticeText(r.skipped) : null;
      openCurrent();
    }
    // After the setlist is edited (reorder/remove) keep the live queue tracking it,
    // so the queue is the running order rather than a snapshot taken at open time.
    // Only when an active queue is the setlist (the open song is still in the set).
    function syncQueueToSetlist() {
      if (!QUEUE.isActive() || !STATE.current) return;
      var at = STATE.setlist.indexOf(STATE.current.id);
      if (at < 0) return;
      QUEUE.set(STATE.setlist, at);
      renderPractice(); // refresh the queue-nav position (n / N) for the new order
    }
    function setMode(m) {
      // Stage performs the live queue from the current position (one-shot; not sticky).
      // Seed the overlay with the song view's transpose AND its Lyrics/Chords/Both
      // selection so Stage opens in the key AND view you were just practicing in,
      // not the original / a stale stage pref (UAT item 8 + the "over whichever
      // view you're on" contract above).
      // Seed the EFFECTIVE view: a chord-only custom is forced to chords, so seed
      // 'chords' rather than a raw Lyrics/Both songView that would (a) mislabel
      // this Stage and (b) persist the wrong performView for a later non-custom
      // Stage / setlist Perform. A FORK keeps the original's lyrics, so it is NOT
      // forced - it seeds the practiced Lyrics/Chords/Both view like a catalog song.
      if (m === 'stage') {
        if (!STATE.current) return;
        var seedView = (STATE.current.custom && !STATE.current.forkOf) ? 'chords' : STATE.songView;
        startPerform(QUEUE.isActive() ? QUEUE.ids() : [STATE.current.id], QUEUE.isActive() ? QUEUE.index() : 0, STATE.transpose, seedView);
        return;
      }
    }

    // M-GUIDANCE (beginner tier): one-shot "save/set basics" cue, prepended
    // above the song detail card - built via the shared Notables banner (same
    // accent-card + dismiss wiring firstrun/whynote reuse). Called at the end
    // of every renderPractice() (below): el.practiceBody's innerHTML is fully
    // rebuilt on every call (no incremental DOM patch to defend), so this just
    // re-attempts the claim each time - a no-op once dismissed, per the
    // notables.js contract. `bannerEl` is captured by the onDismiss closure so
    // the tap can remove the exact element it built, without a module-level
    // tracking variable (unlike firstrunBannerEl - practiceBody's whole
    // subtree is disposable on the next render anyway).
    function renderSaveBasicsNotable() {
      if (!el.practiceBody || !global.Notables) return;
      // UAT 2026-07-16 (operator: "guidance is misleading - I already have it
      // added to setlist"): don't nudge "save this to your setlist" for a song
      // that IS already in the setlist. The nudge teaches an action already taken.
      if (STATE.current && STATE.setlist.indexOf(STATE.current.id) >= 0) return;
      if (!savebasicsShouldRender(global.Notables)) return; // dismissed, wrong level, or slot held elsewhere - skip silently
      var bannerEl = global.Notables.renderBanner({
        consumerId: 'savebasics',
        text: 'Tap the + to save this song to your setlist, so it is easy to find again.',
        onDismiss: function () { if (bannerEl && bannerEl.parentNode) bannerEl.parentNode.removeChild(bannerEl); }
      });
      if (!bannerEl) return; // no `document` available (Node without a DOM stub)
      var detail = el.practiceBody.querySelector('.detail');
      if (detail) detail.insertBefore(bannerEl, detail.firstChild);
    }

    // S-CHORDCHIP-A11Y (P3 UAT, PR #300): one-shot "tap a chord to hear it"
    // cue, inserted directly under the chip row it explains (not at the top
    // of the card like savebasics - this one is spatially tied to the chips).
    // Same disposable-subtree reasoning as renderSaveBasicsNotable: called at
    // the end of every renderPractice(), re-attempts the claim each time,
    // no-ops once dismissed or once the session slot went to something else.
    function renderChordTapNotable() {
      if (!el.practiceBody || !global.Notables) return;
      if (!chordtapShouldRender(global.Notables)) return; // dismissed, or slot held elsewhere - skip silently
      var bannerEl = global.Notables.renderBanner({
        consumerId: 'chordtap',
        text: 'Tap a chord to hear it.',
        className: 'chordTip', // one plain line, no x: the first chord tap retires it
        onDismiss: function () { if (bannerEl && bannerEl.parentNode) bannerEl.parentNode.removeChild(bannerEl); }
      });
      if (!bannerEl) return; // no `document` available (Node without a DOM stub)
      var chipsEl = el.practiceBody.querySelector('.chordChips');
      if (chipsEl && chipsEl.parentNode) chipsEl.parentNode.insertBefore(bannerEl, chipsEl.nextSibling);
      var retire = function (e) {
        if (!e.target.closest || !e.target.closest('[data-c]')) return;
        global.Notables.dismiss('chordtap');
        bannerEl.style.visibility = 'hidden'; // keeps its line until the next open, so the words don't jump
        detail.removeEventListener('click', retire, true);
      };
      var detail = chipsEl && chipsEl.parentNode;
      if (detail && detail.addEventListener) detail.addEventListener('click', retire, true); // capture: the chips stop the bubble
    }

    // The song's own hint (context-hints.js), under the words so it never moves
    // them. `known` = the record states its key; otherwise the key came from the
    // first chord, and the hint only calls it home when the other chords agree.
    var songHintState = { id: null, open: false };
    function renderSongHint(s, seq, k, known, disp) {
      var CH = global.ContextHints, host = el.practiceBody.querySelector('#songHint');
      if (!CH || !host) return;
      if (songHintState.id !== s.id) songHintState = { id: s.id, open: false };
      var chords = seq.filter(function (c, i) { return seq.indexOf(c) === i; });
      // Playing order comes from the sheet's own [chord] marks; `seq` only lists them.
      var played = [];
      (s.sheet || []).forEach(function (row) {
        String((row && row[1]) || '').replace(/\[([^\]]+)\]/g, function (m, c) { played.push(tpose(c, STATE.transpose)); });
      });
      if (played.length < 2) played = seq;
      var GL = guidanceLevelRef();
      var d = { level: GL ? GL.get() : null, chords: chords.map(disp), change: CH.topChange(played.map(disp)) };
      var mk = k.mode && canonMode(k.mode), home = k.key && MODES[mk] ? chordsFromDegrees(k.key, mk, [0])[0] : null;
      if (home && (known || firstChordIsHome(chords, k.key, mk))
        && chords.some(function (c) { return rootPc((splitChord(c) || {}).root) === rootPc(k.key) && chordInKey(c, k.key, mk); })) {
        var ST = global.StudioTheory, C = global.Circle;
        var tonic = C && C.preferredTonicName ? C.preferredTonicName(k.key, k.mode) : k.key;
        var id = ST ? ST.inferSoloDefault(k.key, k.mode, seq) : 'mode';
        var modal = id === 'mixolydian' || id === 'dorian';
        d.home = disp(home);
        d.key = tonic + ' ' + mk.toLowerCase();
        d.romans = chords.map(function (c) { return romanInKey(c, k.key, mk, romanStyle()); });
        d.outside = chords.filter(function (c) { return !chordInKey(c, k.key, mk); }).map(disp);
        d.notes = soloChipScale(k.key, modal ? canonMode(id) : mk, modal ? 'mode' : id) || [];
        d.scale = d.notes.length ? tonic + ' ' + (id === 'pentMajor' ? 'major pentatonic' : id === 'pentMinor' ? 'minor pentatonic'
          : (modal ? canonMode(id) : mk).toLowerCase()) : null;
      }
      CH.paint(host, CH.song(d), songHintState);
    }

    // U5 (ui-ux-polish-20261008): the song view's practice sheet wraps its
    // chord-over-lyric rows at the MEASURED character budget, exactly like the
    // Stage - one measurement (sheetWrapMaxChars, below) serves both. Before
    // this the sheet rendered unwrapped white-space:pre rows (renderSheet got no
    // budget because the element was not in the DOM yet to measure), so on a
    // phone a long line ran ~700px wide inside a ~329px overflow-x:auto box
    // (Mr. Jones 742, Refugee 723, Roxanne 704 at Pixel 5) with no sign that it
    // scrolled. The box is mounted EMPTY, measured, then filled once with the
    // budget. The 'chords' view wraps via flex and never comes through here.
    // A bold chord label can render a touch wider than the plain-weight probe,
    // so the render is re-measured and the budget shrunk proportionally (bounded
    // retries, floor 1 char) - same convergence as fitStageSheet. The sheet keeps
    // its overflow-x:auto in CSS as a last-resort safety net.
    var songSheetCtx = null; // {box, s, view, map, w} for the mounted song-view sheet, re-fit on resize
    function fillSongSheet(ctx) {
      var box = ctx.box;
      var chars = sheetWrapMaxChars(box); // null only when the DOM is unmeasurable (hidden / no layout)
      ctx.measured = chars; // the probe's answer at this font + width - the font-refit guard compares against it
      for (var attempts = 0; attempts < 4; attempts++) {
        box.innerHTML = renderSheet(ctx.s, STATE.transpose, ctx.view, ctx.map, chars || undefined);
        if (!chars || box.scrollWidth <= box.clientWidth) break;
        var next = Math.floor(chars * (box.clientWidth / box.scrollWidth) * 0.97);
        if (next >= chars) next = chars - 1; // forward progress on a 1-2px rounding overshoot
        if (next < 1) break;
        chars = next;
      }
      ctx.w = box.clientWidth;
    }
    function renderPractice() {
      if (!el.practiceBody) return;
      if (!STATE.current) {
        if (el.practiceEmpty) el.practiceEmpty.style.display = 'block';
        el.practiceBody.style.display = 'none';
        return;
      }
      var s = STATE.current;
      // A chord-less item (a pure custom track, or a song whose chords were cleared
      // via the Add/Edit form) is not a song-screen item - show the empty state
      // rather than throwing on s.seq.map.
      if (!s.seq || !s.seq.length) {
        if (el.practiceEmpty) el.practiceEmpty.style.display = 'block';
        el.practiceBody.style.display = 'none';
        return;
      }
      if (el.practiceEmpty) el.practiceEmpty.style.display = 'none';
      el.practiceBody.style.display = 'block';
      var seq = s.seq.map(function (c) { return tpose(c, STATE.transpose); });
      var inSet = STATE.setlist.indexOf(s.id) >= 0;
      // Composed customs are chord calls with no lyric text - Lyrics/Both would
      // render empty, so the view is pinned to Chords. A FORK of a catalog song
      // DOES carry lyrics (preserved sheet), so it respects the view choice like
      // a catalog song.
      var forcedChords = (s.custom && !s.forkOf) || !!s.band; // no lyrics to show
      var view = forcedChords ? 'chords' : STATE.songView;
      // Resolve the Solo entry + the key-aware chord speller BEFORE the header is
      // built, so Stage + Solo can live in the header actions (operator UAT: they
      // were crowding the Lyrics/Chords/Both view row and truncating its labels).
      // "Solo over it" bridges any song whose key we can determine; prefer the
      // MERGED repertoire record (a matched backing track's authoritative key/mode
      // beats re-deriving from a possibly non-tonic first chord), else the raw
      // record - soloKeyFor still derives from the transposed seq when neither
      // carries an explicit key, so soloing always matches what's on screen.
      var mergedRec = null;
      for (var ri = 0; ri < REPERTOIRE.length; ri++) { if (REPERTOIRE[ri].id === s.id) { mergedRec = REPERTOIRE[ri]; break; } }
      var soloKey = soloKeyFor((mergedRec && mergedRec.key && mergedRec.mode) ? mergedRec : s, seq, STATE.transpose);
      var canSolo = typeof openStudioCb === 'function' && !!(soloKey.key && soloKey.mode);
      // Key-aware display speller for every chord NAME on this screen (chip row,
      // transpose readout, sheet). Chord TOKENS stay canonical-sharp (data-c,
      // play/audio, storage) - only labels respell (an F song at +2 spells in G);
      // falls back to the raw token when the progression is keyless.
      var dispMap = chordSpeller(soloKey.key, soloKey.mode);
      // Stage (fullscreen) + Solo are KEY actions - kept VISIBLE in their own
      // controls row under the view toggle (operator UAT: don't hide them in the
      // overflow). Stage always; Solo only when soloable.
      var stageBtnHtml = '<button class="btn ghost songActBtn" id="stageBtn" type="button" title="Perform fullscreen"><span aria-hidden="true">⛶</span> Full screen</button>';
      var soloRowBtn = canSolo ? '<button class="btn ghost songActBtn soloRowBtn" id="soloOverBtn" type="button" title="Solo over it - open the Practice Studio">Solo</button>' : '';
      // Rarely-used actions live in the OVERFLOW (⋯) instead: Hear-on-YouTube,
      // Full-lyrics, and (custom songs) Delete - tucked away so the header stays
      // clean and the key controls stay in reach (operator UAT).
      var ytURL = ytSearchURL(mergedRec || s);
      var geniusURL = 'https://genius.com/search?q=' + encodeURIComponent(s.t + ' ' + s.a);
      var overflowItems = s.band ? '' : '<a class="moreItem" href="' + ytURL + '" target="_blank" rel="noopener">Hear on YouTube ↗</a>'
        + '<a class="moreItem" href="' + geniusURL + '" target="_blank" rel="noopener">Full lyrics on Genius ↗</a>'
        + (s.custom ? '<button class="moreItem moreItemDanger" id="delSongBtn" type="button">' + (s.forkOf ? 'Revert to original' : 'Delete this song') + '</button>' : '');
      // Header: a prominent ARROW-ONLY Back (top-left) - the likeliest next tap, so
      // it wears the accent; a labeled "Back" was squashing the title into 2-3
      // wrapped lines (operator UAT). Then the setlist toggle + the overflow (⋯).
      var backLabel = practiceOrigin === 'set' ? 'Setlist' : 'Songs';
      var head = '<div class="detailHead">'
        + '<button class="iconBtn backArrowBtn" id="backLib" title="Back to ' + backLabel + '" aria-label="Back to ' + backLabel + '"><span aria-hidden="true">←</span></button>'
        // Artist-mirrors-title fix (S5): a Compose-saved song stores an empty
        // artist (no hardcoded placeholder to duplicate the title) - omit the
        // ' · ' separator entirely rather than showing a leading, artist-less dot.
        + '<div class="ti"><h2>' + escHTML(s.t) + '</h2><p>' + (s.a ? escHTML(s.a) + ' · ' : '') + escHTML(s.band ? s.genre : s.y) + '</p></div>'
        + '<div class="headActions">'
        + '<button class="iconBtn setBtn' + (inSet ? ' on' : '') + '" id="setToggle" title="' + (inSet ? 'Remove from setlist' : 'Add to setlist') + '">' + (inSet ? '✓' : '+') + '</button>'
        + '<div class="moreWrap"' + (overflowItems ? '' : ' hidden') + '><button class="iconBtn moreBtn" id="moreBtn" type="button" title="More actions" aria-label="More actions" aria-haspopup="true" aria-expanded="false">' + DOTS_SVG + '</button>'
        + '<div class="moreMenu" id="moreMenu" hidden>' + overflowItems + '</div></div>'
        + '</div></div>';
      // View row: just Lyrics / Chords / Both + the transpose chip now (Stage +
      // Solo moved to the header), so the segmented toggle gets full width and no
      // longer truncates its labels.
      function segBtn(v, lbl) {
        var dis = forcedChords && v !== 'chords';
        return '<button data-v="' + v + '" class="' + (view === v ? 'on' : '') + '"'
          + (dis ? ' disabled' : '') + ' aria-pressed="' + (view === v ? 'true' : 'false') + '">' + lbl + '</button>';
      }
      var switcher = '<div class="practiceRow">'
        + '<div class="modeSwitch">' + segBtn('lyrics', 'Lyrics') + segBtn('chords', 'Chords') + segBtn('both', 'Both') + '</div>'
        + '<div class="transposeChip"><button id="tDown" title="Transpose down">−</button><span class="v" id="keyV">' + escHTML(dispMap(seq[0])) + '</span><button id="tUp" title="Transpose up">+</button></div>'
        + '</div>';
      // Key actions row: Full-screen (Stage) + Solo kept VISIBLE right under the
      // toggle (operator UAT: not buried in the overflow). Full width buttons so
      // they read as primary reach targets.
      var bandTrack = s.custom && !s.forkOf ? studioPayload(s, seq).ownBand : null;
      var bandBtnHtml = bandTrack ? '<button class="btn red songActBtn" id="songBandBtn" type="button">Play</button>' : '';
      var songActRow = '<div class="songActRow">' + bandBtnHtml + stageBtnHtml + soloRowBtn + '</div>';
      // queue nav — only when a real running order (the setlist) is loaded.
      // S-SET-INTEGRITY (UAT U22): the position readout appends the one-shot
      // skip notice (see navQueue()) so a defended-against dangling ref is
      // visible, not silent - "N / M" always reflects LIVE (resolvable)
      // entries because load-heal + delete-heal keep QUEUE's own list clean.
      var queueNav = QUEUE.isActive() ? '<div class="queueNav">'
        + '<button id="qPrev" ' + (QUEUE.atStart() ? 'disabled' : '') + '>‹ Prev</button>'
        + '<span class="qPos">' + (QUEUE.index() + 1) + ' / ' + QUEUE.size()
        + (STATE.queueSkipNotice ? ' - ' + escHTML(STATE.queueSkipNotice) : '') + '</span>'
        + '<button id="qNext" ' + (QUEUE.atEnd() ? 'disabled' : '') + '>Next ›</button></div>' : '';
      // S-CHORDCHIP-A11Y (P3-2/P3-5, P0): the chips are already tap-to-hear
      // (packPlayChord wiring below) but shipped as bare <span data-c> - no
      // button semantics, no accessible name, and nothing on-screen said "tap
      // this". A real <button> gives native keyboard focus + Enter/Space
      // activation for free (no separate keydown handler needed); the
      // existing querySelectorAll('.chordChips .c') wiring below is
      // tag-agnostic, so it keeps working unchanged. aria-label mirrors the
      // "Play " + label convention already used elsewhere in this file (the
      // section play button) and is the GUARANTEED, dependency-free a11y
      // affordance - it does not depend on guidance-level / session
      // arbitration state.
      //
      // P3 UAT (operator, PR #300): the sighted discoverability caption was
      // originally a PERSISTENT "<p class=\"note chordHint\">" row, spending a
      // whole line of vertical space forever. Operator: "can't use a whole
      // row and use vertical space." Swapped for the app's one-shot Notable
      // infra (renderChordTapNotable, below - same claim/dismiss/renderBanner
      // pattern as firstrun/savebasics) so the cue teaches once, then gives
      // the row back. This DOES reintroduce the session-arbitration
      // dependency an earlier pass deliberately avoided (a higher-priority
      // notable can win the slot and this one never shows this session) -
      // accepted trade-off because the aria-label above already carries the
      // affordance unconditionally; the banner is a bonus for sighted
      // first-timers, not the only teach.
      var chips = '<div class="chordChips">' + seq.map(function (c) {
        var label = escHTML(dispMap(c));
        return '<button type="button" class="c" data-c="' + escHTML(c) + '" aria-label="Play ' + label + '">' + label + '</button>';
      }).join('') + '</div>';
      // F28: the Solo button now lives in the practiceRow controls row above (the
      // canSolo gate is unchanged) - .actions stays as the Edit/Delete/fork-revert
      // action-ladder host appended further down for custom/catalog songs.
      var actions = '<div class="actions"></div>';
      // Hear-on-YouTube + Full-lyrics moved to the header OVERFLOW (⋯) - rarely
      // used, tucked away so the sheet gets the space (operator UAT). No longer
      // duplicated on a below-sheet link row.
      var body;
      if (view === 'chords') {
        body = chips
          + '<div class="sheet campfireSheet" id="sheetBox">' + renderSheet(s, STATE.transpose, 'chords', dispMap) + '</div>'
          + '<div class="ctxHintHost" id="songHint"></div>'
          + actions;
      } else {
        body = chips
          + '<div class="sheet" id="sheetBox"></div>'
          + '<div class="ctxHintHost" id="songHint"></div>'
          + actions
          + '<p class="note">Sheet shows a short representative snippet. Full lyrics open on a licensed site.</p>';
      }
      el.practiceBody.innerHTML = '<div class="detail">' + head + switcher + songActRow + queueNav + body + '</div>';
      // U5: fill the sheet now that #sheetBox is in the DOM and measurable (Lyrics/Both views).
      var sheetBoxEl = view === 'chords' ? null : el.practiceBody.querySelector('#sheetBox');
      songSheetCtx = sheetBoxEl ? { box: sheetBoxEl, s: s, view: view, map: dispMap, w: 0 } : null;
      if (songSheetCtx) fillSongSheet(songSheetCtx);
      renderSongHint(s, seq, soloKey, !!(mergedRec && mergedRec.key && mergedRec.mode), dispMap);
      renderSaveBasicsNotable(); // M-GUIDANCE: one-shot beginner cue, prepended above the card
      renderChordTapNotable(); // S-CHORDCHIP-A11Y: one-shot tap-to-hear cue, under the chip row
      var qPrev = el.practiceBody.querySelector('#qPrev'); if (qPrev) qPrev.onclick = function () { navQueue(-1); };
      var qNext = el.practiceBody.querySelector('#qNext'); if (qNext) qNext.onclick = function () { navQueue(1); };
      el.practiceBody.querySelectorAll('.modeSwitch button').forEach(function (b) {
        b.onclick = function () { if (b.disabled) return; STATE.songView = b.dataset.v; saveSongView(STATE.songView); renderPractice(); };
      });
      var bandBtn = el.practiceBody.querySelector('#songBandBtn'); if (bandBtn) bandBtn.onclick = function () { playOwn(bandTrack); };
      var stageBtn = el.practiceBody.querySelector('#stageBtn'); if (stageBtn) stageBtn.onclick = function () { setMode('stage'); };
      el.practiceBody.querySelector('#tDown').onclick = function () { shiftKey(-1); };
      el.practiceBody.querySelector('#tUp').onclick = function () { shiftKey(1); };
      // Tap-to-hear for BOTH chip sizes through the one shared wiring (see
      // wireChordTaps): the compact row, and the large sheet chips in the
      // Chords/Both views (UAT batch 3 item 6 - they used to be inert <span>s).
      wireChordTaps(el.practiceBody, '.chordChips .c');
      wireChordTaps(el.practiceBody, '.sheet .chordOnly .bar');
      el.practiceBody.querySelector('#setToggle').onclick = function () { toggleSet(s.id); renderPractice(); renderSongs(); renderSetlist(); };
      el.practiceBody.querySelector('#backLib').onclick = function () {
        // Restore the SEGMENT as well as the surface - see practiceOrigin.
        songsSeg = (practiceOrigin === 'band' && !bandOn()) ? 'all' : practiceOrigin;
        switchTab('library');
      };
      // Overflow (Stage/Solo) menu: toggle open, dismiss on an outside tap. The
      // dismiss listener is attached only WHILE open and removes itself, so no
      // per-render leak (renderPractice runs on every open / view change). Stage
      // and Solo both navigate away, so their own taps tear the menu down.
      var moreBtn = el.practiceBody.querySelector('#moreBtn');
      var moreMenu = el.practiceBody.querySelector('#moreMenu');
      if (moreBtn && moreMenu) moreBtn.onclick = function (e) {
        e.stopPropagation();
        if (!moreMenu.hidden) { moreMenu.hidden = true; moreBtn.setAttribute('aria-expanded', 'false'); if (typeof disarmDel === 'function') disarmDel(); return; }
        moreMenu.hidden = false; moreBtn.setAttribute('aria-expanded', 'true');
        var closer = function (ev) {
          if (moreMenu.contains(ev.target) || ev.target === moreBtn) return;
          moreMenu.hidden = true; moreBtn.setAttribute('aria-expanded', 'false');
          // Dismissing the menu is a CANCEL gesture: a still-armed Delete/Revert
          // must not survive it, or reopening within the 1.6s window presents a
          // one-tap destructive action the user never armed on purpose.
          // (disarmDel is a hoisted var, assigned below only when the item exists.)
          if (typeof disarmDel === 'function') disarmDel();
          document.removeEventListener('pointerdown', closer, true);
        };
        setTimeout(function () { document.addEventListener('pointerdown', closer, true); }, 0);
      };
      // Overflow Delete / Revert (custom songs only) - a fork REVERTS to the
      // catalog original, a real custom song is DELETED. S-DELCONFIRM-ARM:
      // retires the LAST native confirm() in this file (operator directive -
      // no native dialogs) by reusing the arm-to-delete grammar already proven
      // for the setlist Clear button (setClear above) and the per-chord/section
      // remove handles: first tap ARMS the item (red fill + relabel to "Tap
      // again to delete/revert", auto-disarms after 1.6s); a second tap while
      // armed performs the action. wireTapCancel so a scroll/drag through the
      // open menu never arms it. The menu item stays mounted between the two
      // taps (neither tap re-renders Practice), so the armed state survives.
      var delSong = el.practiceBody.querySelector('#delSongBtn');
      if (delSong) {
        var isFork = !!s.forkOf;
        var delIdleLabel = delSong.textContent;
        var delArmLabel = isFork ? 'Tap again to revert' : 'Tap again to delete';
        var delArmed = false, delArmTimer = null;
        var disarmDel = function () {
          delArmed = false;
          if (delArmTimer) { clearTimeout(delArmTimer); delArmTimer = null; }
          delSong.classList.remove('armed');
          delSong.textContent = delIdleLabel;
        };
        wireTapCancel(delSong, function () {
          if (!delArmed) {
            delArmed = true;
            delSong.classList.add('armed');
            delSong.textContent = delArmLabel;
            delArmTimer = setTimeout(disarmDel, 1600);
            return;
          }
          disarmDel();
          deleteCustomItem(s.id); switchTab('library');
        });
      }
      var soloOver = el.practiceBody.querySelector('#soloOverBtn');
      if (soloOver) soloOver.onclick = function () {
        // Re-resolve at CLICK time (studioPayload reads the merged record fresh): the
        // tracks catalog loads async, so the merged key/mode and curated video may not
        // have existed when this view rendered.
        // Deliberately NO merged-record yt in the payload: openStudio rehydrates
        // url-less payloads by trackKey and sets ytSource alongside yt - passing it
        // directly would skip that and lose the overlay Clear button.
        openStudioCb(studioPayload(s, seq));
      };
      var act = el.practiceBody.querySelector('.actions');
      if (act && s.custom) {
        // S-SONG-MODE Phase B: back into the builder - the sheet parses to
        // sections, the Song canvas reopens, and Save updates THIS song in
        // place. Only offered when the sheet actually yields sections (a
        // track-only custom has nothing to build from).
        if (sectionsFromSheet(s.sheet).length) {
          var cb = document.createElement('button');
          cb.className = 'btn'; cb.textContent = 'Continue building';
          cb.onclick = function () { continueBuilding(s); };
          act.appendChild(cb);
        }
        var eb = document.createElement('button');
        eb.className = 'btn'; eb.textContent = 'Edit';
        eb.onclick = function () { openEditForm(s.id); };
        act.appendChild(eb);
        // Delete / Revert moved to the header OVERFLOW (#delSongBtn) - a
        // rarely-used, destructive action tucked out of the primary ladder
        // (operator UAT). Wired below alongside the overflow menu.
      } else if (act && !s.custom && !s.band) { // a copy of a band song would lose its band
        // Catalog song: fork it into an editable, user-owned copy that SHADOWS
        // the original (add a video, rename, re-key). Chords + lyrics preserved.
        var mb = document.createElement('button');
        // F24 (operator UAT 2026-07-05): "make it mine" -> "Edit" - the user
        // doesn't need to know a fork/copy happens under the hood; behavior
        // (openForkForm below) is unchanged.
        mb.className = 'btn'; mb.textContent = 'Edit';
        // Fork from the MERGED record so a matched backing track's authoritative
        // video/key/mode carry onto the fork (mirrors soloKeyFor/ytSearchURL above);
        // the raw s (from ALLSONGS) lacks those merged fields. mergeRec never copies
        // _track into a saved custom, so forkOf/sheet/seq preservation is unaffected.
        mb.onclick = function () { openForkForm(mergedRec || s); };
        act.appendChild(mb);
      }
      if (deskOn()) { deskTheory(); deskMarkOpen(); }
    }
    function shiftKey(dir) {
      var cand = nextTranspose(STATE.transpose, dir, function (st) { return seqPlayable(STATE.current.seq, st); });
      if (cand !== null) { STATE.transpose = cand; renderPractice(); }
    }

    /* ===================== MAXIMIZE (chord pack diagrams) ===================== */
    // Raw DOM close for the inversions overlay - idempotent, must NOT call
    // NavHistory.dismiss (that's the button/back-button path, not this).
    function rawCloseMax() { if (el.maxOv) el.maxOv.classList.remove('on'); }
    function openMaxWith(chords) {
      if (!el.maxOv || !el.maxGrid || !pack) return;
      el.maxGrid.innerHTML = '';
      chords.forEach(function (c) {
        // S-UI-RECONCILE (Lane A): the big overlay diagrams are Compose-scoped
        // (opened from the current progression), so relabel via the Compose
        // dispChordName through packDiagram - which resolves the voicing by the
        // canonical token and shows the key-aware name (Bb, not A#), fallback
        // branch included. Was `pack.diagram(c,'big')` with a raw `c` label.
        var bd = packDiagram(c, 'big', dispChordName(c));
        // G3 S-TONES: the chord's notes, spelled in the active key (Bb D F in F,
        // E# G# B for the vii of F#). textContent only - names are never HTML.
        var tones = chordNotesInKey(c, songKey.root, songKey.mode);
        if (tones.length) {
          var tl = document.createElement('div');
          tl.className = 'bigNotes';
          tl.textContent = 'Notes: ' + tones.join(' ');
          bd.appendChild(tl);
        }
        bd.onclick = function () { packPlayChord(c); };
        el.maxGrid.appendChild(bd);
      });
      el.maxOv.classList.add('on');
      if (window.NavHistory) NavHistory.open('inversions', rawCloseMax);
    }
    if (el.maxClose) el.maxClose.onclick = function () { if (window.NavHistory) NavHistory.dismiss(); else rawCloseMax(); };

    /* ===================== SETLIST ===================== */
    // Subtle transient toast - a lightweight "it happened" cue (UAT: Nik).
    // Adds get a toast (removes already have the persistent Undo affordance).
    // isErr (S-HARDEN H4) mirrors showComposeToast's err flag: toggles the same
    // 'err' class name for forward-compat with a future .toast.err rule -
    // songbook.css is out of this mission's grant, so there is no red styling
    // yet, but the message itself is always truthful (see toggleSet below).
    // S-TOAST (UAT U9): delegates to the shared toast.js primitive, which owns
    // ITS OWN per-host timer - the fix for the "Added to setlist" toast that
    // used to get its auto-hide silently cancelled by showComposeToast below
    // (both used to share ONE `var toastTimer` in this closure - see toast.js
    // header comment for the full root-cause trace).
    var toastEl;
    // kind (2nd arg):
    //   falsy        -> neutral confirmation (e.g. "Added to setlist"), quick 1600ms.
    //   true / 'err' -> ERROR (red): something failed. Back-compat: every legacy
    //                   caller passing a boolean still lands here.
    //   'warn'       -> CAUTION (amber): a heads-up, not a failure (e.g. "you've
    //                   already got a song in progress"). Distinct colour so a
    //                   caution never reads as an error.
    // Error AND caution toasts carry REAL text a user must actually read, so
    // their auto-hide scales with message length (min 3.2s, cap 6s) instead of
    // the quick 1.6s confirm floor - operator UAT: the "save or clear it first"
    // caution vanished before it could be read. Neutral confirms stay quick.
    // UAT r5 F6: `action` = optional { label, fn } rendered as a tappable button
    // riding the toast. Action-toast contract: a toast carrying an action earns
    // a LONGER hold (you can't tap what's already gone); plain confirmations
    // keep the quick 1600ms.
    function showToast(msg, kind, action) {
      if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'toast';
        // A screen-reader user gets no announcement without this - the gap
        // ui-primitives.md flagged at S-TOAST and nothing enforced until
        // scripts/a11y-check.py A2s. polite, not assertive: a toast is an
        // outcome cue, it must not interrupt what is being read.
        toastEl.setAttribute('role', 'status');
        toastEl.setAttribute('aria-live', 'polite');
        // A screen-reader user gets no announcement without this - the gap
        // ui-primitives.md flagged at S-TOAST and nothing enforced until
        // scripts/a11y-check.py A2s. polite, not assertive: a toast is an
        // outcome cue, it must not interrupt what is being read.
        document.body.appendChild(toastEl); }
      var isErr = (kind === true || kind === 'err');
      var isWarn = (kind === 'warn');
      // An error (e.g. a save that did not happen, NH-12) is announced right
      // away; every other toast stays polite so it never interrupts reading.
      toastEl.setAttribute('role', isErr ? 'alert' : 'status');
      toastEl.setAttribute('aria-live', isErr ? 'assertive' : 'polite');
      var dur = (isErr || isWarn) ? Math.min(6000, Math.max(3200, String(msg).length * 55)) : (action ? 5200 : 1600);
      // Tap-outside-to-dismiss (operator UAT: "the add-to-setlist confirm needs
      // to be dismissed by tapping outside"). A tap anywhere off the toast clears
      // it early instead of waiting out the timer; the listener is armed AFTER
      // this tap (setTimeout 0) so the opening gesture can't instantly close it,
      // and it tears itself down on any hide (outside tap, action tap, or timer).
      var outsideCloser = null;
      function teardownCloser() {
        if (outsideCloser && typeof document !== 'undefined' && document.removeEventListener) {
          document.removeEventListener('pointerdown', outsideCloser, true);
        }
        outsideCloser = null;
      }
      function paintHide(host) {
        host.classList.remove('on'); host.classList.remove('err'); host.classList.remove('warn'); host.classList.remove('withAct');
        teardownCloser();
      }
      global.Toast.show(msg, {
        host: toastEl,
        error: isErr,
        duration: dur,
        onShow: function (host, m) {
          // Direct textContent write FIRST (replaces any prior children; also
          // what the stub-DOM tests read), then the action button appends after.
          host.textContent = m;
          if (action) {
            var b = document.createElement('button');
            b.type = 'button'; b.className = 'toastGo'; b.textContent = action.label;
            // Route through Toast.hide so the action tap also clears the timer +
            // the outside-tap listener (not just the visual 'on' class).
            b.onclick = function () { global.Toast.hide(host, { onHide: paintHide }); action.fn(); };
            host.appendChild(b);
          }
          host.classList.toggle('withAct', !!action);
          host.classList.toggle('err', isErr);
          host.classList.toggle('warn', isWarn);
          host.classList.add('on');
          // Arm the outside-tap dismissal (guarded for the stub DOM in tests).
          if (typeof document !== 'undefined' && document.addEventListener && typeof host.contains === 'function') {
            teardownCloser();
            outsideCloser = function (ev) {
              if (host.contains(ev.target)) return; // taps on the toast / its action button keep it
              global.Toast.hide(host, { onHide: paintHide });
            };
            setTimeout(function () { if (outsideCloser) document.addEventListener('pointerdown', outsideCloser, true); }, 0);
          }
        },
        onHide: paintHide
      });
    }
    // toTop (UAT 2026-07-16, operator "should we add new songs/progressions to
    // #1 slot in setlist?"): a JUST-CREATED song from Compose goes to the TOP -
    // recency is intent, the thing you just wrote is the thing you're about to
    // play. A Library "add to setlist" tap keeps appending (browsing the library
    // IS set-building, in the order you want to play). Same two moments, two
    // rules. Only the create paths pass toTop; every existing caller is unchanged.
    function toggleSet(id, toTop) {
      var pos = STATE.setlist.indexOf(id);
      var adding = pos < 0;
      if (pos >= 0) STATE.setlist.splice(pos, 1);
      else if (toTop) STATE.setlist.unshift(id);
      else STATE.setlist.push(id);
      // S-HARDEN H4 + NH-12: a failed write rolls the setlist back and the
      // toast below says so, for an add AND a remove (D-SAVE-TRUTH).
      var ok = saveSet({ quiet: true });
      // Operator spec 2026-07-17 (verbatim): "the list should not be
      // reordered. it should not scroll....just set item selected." An add
      // NEVER scrolls - and it CANCELS any stale post-save highlight so a
      // leftover save-flag can't fire a scroll on this render either. The
      // row order is stable by construction (in-place shadowing + track-slot
      // merges), so the tapped row simply gains its check where it stands.
      pendingHighlightId = null;
      renderSongs(); renderSetlist();
      if (STATE.current && STATE.current.id === id) renderPractice();
      // UAT r5 F6: the add-confirmation carries a Go to setlist action (and the
      // longer action-toast hold) so "where did it go?" is one tap, not a hunt.
      if (!ok) showToast(SAVE_FAIL_MSG, true);
      else if (adding) showToast('Added to setlist', false, { label: 'Go to setlist', fn: function () { switchTab('jam'); } });
    }
    // S-SETADD-KEYSEED: the 'seed' Library "+" action (addAffordance()==='seed') -
    // a row with a known key but no chords. Persists through the SAME two paths
    // every other library edit uses, so the row updates consistently instead of
    // duplicating: a CUSTOM track-only item (already in customSongs, e.g. a saved
    // backing track) gets its seq updated in place via updateCustomItem; a
    // STANDALONE catalog track (tracks.json, no customSongs entry) is promoted
    // via createCustomItem with no forkOf - the same shape openEditOrAdd already
    // saves for track edits - and Repertoire.build's title+artist matchKey then
    // merges the new custom SONG over the standalone track on the next
    // rebuildAll, so the row updates in place rather than duplicating.
    function seedKeyChordAndAdd(rec) {
      if (!rec || rec.id == null) return;
      var k = (global.Repertoire && typeof global.Repertoire.deriveKey === 'function')
        ? global.Repertoire.deriveKey(rec) : { key: null, mode: null };
      if (!k.key) return; // defensive - addAffordance() already gated this row into 'seed'
      var token = keySeedToken(k.key, k.mode);
      var cs = customById(rec.id);
      var saved = cs
        ? updateCustomItem(rec.id, { seq: [token] })
        : createCustomItem({
          title: rec.title != null ? rec.title : rec.t,
          artist: rec.artist != null ? rec.artist : rec.a,
          genre: rec.genre || '', yt: rec.yt || null,
          key: k.key, mode: k.mode || 'major', seq: [token]
        });
      if (!saved) { showToast(SAVE_FAIL_MSG, true); return; }
      if (STATE.setlist.indexOf(saved.id) < 0) STATE.setlist.push(saved.id);
      var ok = saveSet({ quiet: true });
      // Operator spec 2026-07-17: adds never scroll and never reorder - the
      // seeded copy takes the TRACK's own slot in the merge (Repertoire.build
      // track-slot rule), so the row stays exactly where the user tapped it.
      // Cancel any stale post-save highlight so nothing scrolls this render.
      pendingHighlightId = null;
      renderSongs(); renderSetlist();
      // Display spelling via the SAME facet label the Key filter chip shows
      // (Repertoire.keyLabel - canonical-sharp identity + Circle.preferredTonicName
      // + minor suffix) - the seeded chord IS the row's key tonic, so its display
      // name and the key label are the same value. Falls back to the raw token
      // if Repertoire is somehow unavailable (defensive, matches other call sites).
      var disp = (global.Repertoire && global.Repertoire.keyLabel && global.Repertoire.keyLabel(rec)) || token;
      showToast(ok
        ? ('Added - seeded with its key chord (' + disp + '). Edit it to add more.')
        : SAVE_FAIL_MSG, !ok);
    }
    // ---- S-TOAST+ACTION (M-DESIGN-ENFORCE wave 2, UAT U19): the setlist
    // item-remove undo panel, migrated off the old untimed "persistent undo
    // banner" (interaction-safety.md guard #3 as it read before this wave)
    // onto the shared toast.js Toast.showAction() primitive - see
    // decisions.md D-ENFORCE-2. A STABLE sibling element (inserted once,
    // before #setBody), NOT rebuilt inside renderSetlist()'s body.innerHTML
    // wipe-and-repaint - the whole point of the migration is a live 6s
    // countdown + pause-on-touch, which a full DOM rebuild on every
    // unrelated re-render (reorder, add) would silently restart or leak.
    var setUndoBanner = null, setUndoHandle = null, setUndoTeardown = null;
    function ensureSetUndoBanner() {
      if (!el.setBody || !el.setBody.parentNode) return false;
      if (!setUndoBanner) {
        setUndoBanner = document.createElement('div');
        setUndoBanner.className = 'setUndo toastAction';
        setUndoBanner.hidden = true;
        el.setBody.parentNode.insertBefore(setUndoBanner, el.setBody);
      }
      return true;
    }
    function paintSetUndoHidden() {
      if (setUndoTeardown) { setUndoTeardown(); setUndoTeardown = null; }
      setUndoHandle = null;
      if (setUndoBanner) { setUndoBanner.hidden = true; setUndoBanner.innerHTML = ''; }
    }
    // Cancel any pending remove-undo - leaving edit mode, clearing the whole
    // setlist, or a second removal while one is already showing all call this.
    // Safe to call even when nothing is pending (finish() is itself a no-op
    // once resolved).
    function dismissSetUndo() { if (setUndoHandle) setUndoHandle.finish(); }
    function showSetUndoBanner(sid, index) {
      if (!ensureSetUndoBanner()) return;
      dismissSetUndo(); // tear down a stale prior instance first (re-removal mid-window)
      setUndoBanner.hidden = false;
      setUndoBanner.innerHTML = '';
      var rs = songById(sid);
      var msg = document.createElement('span'); msg.textContent = 'Removed ' + (rs ? rs.t : 'song');
      var undoBtn = document.createElement('button');
      undoBtn.type = 'button'; undoBtn.className = 'btn ghost'; undoBtn.textContent = 'Undo';
      undoBtn.onclick = function () {
        var at = Math.min(index, STATE.setlist.length);
        STATE.setlist.splice(at, 0, sid); STATE.lastRemoved = null;
        if (setUndoHandle) setUndoHandle.finish();
        saveSet(); syncQueueToSetlist(); renderSetlist(); renderSongs();
      };
      setUndoBanner.appendChild(msg); setUndoBanner.appendChild(undoBtn);
      setUndoHandle = global.Toast.showAction('Removed ' + (rs ? rs.t : 'song'), {
        host: setUndoBanner,
        onShow: function (host, m, bar) { if (bar) host.appendChild(bar); },
        onHide: function () { STATE.lastRemoved = null; paintSetUndoHidden(); }
      });
      setUndoTeardown = global.Toast.wirePauseOnTouch(setUndoBanner, setUndoHandle);
    }
    // Timed undo for the whole-setlist Clear (operator UAT). Same banner + toast
    // infra as the per-row remove undo, but restores the ENTIRE prior list on
    // Undo - Clear is the most destructive setlist action, so it earns the same
    // pause-on-touch, auto-dismissing safety net.
    function showSetClearUndoBanner(prevList) {
      if (!ensureSetUndoBanner() || !prevList || !prevList.length) return;
      dismissSetUndo(); // tear down any stale prior instance first
      setUndoBanner.hidden = false;
      setUndoBanner.innerHTML = '';
      var n = prevList.length, label = 'Cleared ' + n + ' song' + (n > 1 ? 's' : '');
      var msg = document.createElement('span'); msg.textContent = label;
      var undoBtn = document.createElement('button');
      undoBtn.type = 'button'; undoBtn.className = 'btn ghost'; undoBtn.textContent = 'Undo';
      undoBtn.onclick = function () {
        STATE.setlist = prevList.slice(); STATE.lastRemoved = null;
        if (setUndoHandle) setUndoHandle.finish();
        saveSet(); syncQueueToSetlist(); renderSetlist(); renderSongs();
      };
      setUndoBanner.appendChild(msg); setUndoBanner.appendChild(undoBtn);
      setUndoHandle = global.Toast.showAction(label, {
        host: setUndoBanner,
        onShow: function (host, m, bar) { if (bar) host.appendChild(bar); },
        onHide: function () { STATE.lastRemoved = null; paintSetUndoHidden(); }
      });
      setUndoTeardown = global.Toast.wirePauseOnTouch(setUndoBanner, setUndoHandle);
    }
    // S-SETLIST-GESTURES (operator UAT 2026-09-03: "change drag to press and
    // hold on song on setlist" + "change setlist delete to slide swipe...
    // like outlook and Gmail mobile. both directions are delete"). Replaces
    // the 2026-07-19 dedicated-grip drag AND the two-tap arm-x remove: the
    // ROW ITSELF is now the gesture surface, mirroring wireSectionDrag's
    // lift grammar (300ms long-press on touch, slop-based lift on mouse) for
    // reorder, with a directional lock deciding reorder-hold vs swipe-delete
    // vs "just a scroll" from the first few px of movement - a body tap with
    // no meaningful movement falls through untouched to .li-body's own
    // wireTap (tap-to-play is unchanged). Gestures alone fail WCAG 2.5.1, so
    // list-item.js still renders the up/dn/remove controls (a11y-coach +
    // ux-coach consulted - see its S-SETLIST-GESTURES comment); this
    // function only ever adds classes/inline the swipe TRANSLATE needs (a
    // continuous drag value no static class can express - same pattern as
    // the accent-theme custom properties, not a violation of the app's
    // "all CSS external" rule, which targets STATIC style rules).
    var setlistDragSwallowClick = false, setlistSwallowWired = false;
    function wireSetlistDrag(row, index) {
      var HOLD_MS = 300, MOVE_CANCEL_PX = 8, LIFT_SLOP_PX = 6, SWIPE_COMMIT_FRAC = 0.25;
      row.addEventListener('pointerdown', function (e) {
        // .li-lead (song details) and the a11y up/dn/rm controls own their
        // own tap/click - a gesture never starts on a <button>.
        if (e.target && e.target.closest && e.target.closest('button')) return;
        var id = e.pointerId, startX = e.clientX, startY = e.clientY;
        var isTouch = e.pointerType === 'touch';
        var mode = null; // null -> 'reorder' | 'swipe' - decided once, never reverts
        var holdTimer = null, dropAt = null, marked = null, scrollRAF = null;
        var lastY = startY, rowW = 0;
        // Edge-auto-scroll (UAT 2026-07-20 "can't drag setlist from 10 to
        // anything less than 7"): a lifted drag blocks native scroll and only
        // sees rows in the DOM viewport, so a long setlist's off-screen rows
        // were unreachable. While the finger holds near #setBody's top/bottom
        // we scroll the rail and re-paint the marker as rows slide in.
        var EDGE = 48, MAX_SPEED = 16; // px trigger zone / max px per frame
        function rowsNow() { return Array.prototype.slice.call(el.setBody.children); }
        function clearMark() { if (marked) { marked.classList.remove('dropBefore'); marked.classList.remove('dropAfter'); marked = null; } }
        function blockScroll(ev) { ev.preventDefault(); }
        function swallowClick() {
          // The drop/swipe-settle never ALSO fires the row's onActivate / up
          // / dn / rm wireTap (reused for both gestures - S-SETLIST-GESTURES).
          setlistDragSwallowClick = true;
          setTimeout(function () { setlistDragSwallowClick = false; }, 150);
        }
        // ---- reorder half (unchanged grammar, now targeting the whole row) ----
        function beginReorder() {
          mode = 'reorder';
          if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
          row.classList.add('dragging');
          try { row.setPointerCapture(id); } catch (err) {}
          document.addEventListener('touchmove', blockScroll, { passive: false });
        }
        // Nearest row to lastY; the insertion edge is top/bottom. Split out so
        // the auto-scroll loop can refresh the marker after each scroll step.
        function paintDrop() {
          clearMark();
          var list = rowsNow(), best = -1, bestD = Infinity, bestCy = 0;
          for (var s = 0; s < list.length; s++) {
            var r = list[s].getBoundingClientRect();
            var cy = r.top + r.height / 2;
            var d = Math.abs(lastY - cy);
            if (d < bestD) { bestD = d; best = s; bestCy = cy; }
          }
          if (best < 0) { dropAt = null; return; }
          var after = lastY > bestCy;
          dropAt = best + (after ? 1 : 0);
          marked = list[best];
          marked.classList.add(after ? 'dropAfter' : 'dropBefore');
        }
        function autoScrollStep() {
          scrollRAF = null;
          if (mode !== 'reorder') return;
          var box = el.setBody.getBoundingClientRect(), dy = 0;
          if (lastY < box.top + EDGE) dy = -Math.ceil(MAX_SPEED * Math.min(1, (box.top + EDGE - lastY) / EDGE));
          else if (lastY > box.bottom - EDGE) dy = Math.ceil(MAX_SPEED * Math.min(1, (lastY - (box.bottom - EDGE)) / EDGE));
          if (dy === 0) return; // finger left the zone - stop the loop
          var before = el.setBody.scrollTop;
          el.setBody.scrollTop = before + dy;
          if (el.setBody.scrollTop !== before) paintDrop(); // rows moved under the finger - refresh
          scrollRAF = requestAnimationFrame(autoScrollStep);
        }
        function maybeAutoScroll() {
          if (scrollRAF != null) return;
          var box = el.setBody.getBoundingClientRect();
          if (lastY < box.top + EDGE || lastY > box.bottom - EDGE) scrollRAF = requestAnimationFrame(autoScrollStep);
        }
        // ---- swipe-delete half (new) ----
        function beginSwipe() {
          mode = 'swipe';
          if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
          rowW = row.getBoundingClientRect().width || 1;
          row.classList.add('swiping');
          try { row.setPointerCapture(id); } catch (err) {}
          document.addEventListener('touchmove', blockScroll, { passive: false });
        }
        // The live 1:1 finger-follow value: a CSS custom property is the one
        // continuous number a static class can't express (same channel the
        // accent theme already uses); the actual transform:translateX(...)
        // RULE lives in songbook.css, not here.
        function paintSwipe(dx) {
          var clamped = Math.max(-rowW, Math.min(rowW, dx));
          row.style.setProperty('--swipe-x', clamped + 'px');
          row.classList.toggle('swipe-commit', Math.abs(dx) >= rowW * SWIPE_COMMIT_FRAC);
        }
        // Past the 25% threshold: animate fully off-screen, then remove
        // through the SAME arm-then-confirm entry point (removeFromSet)
        // every other .li-rm uses, so the undo banner still offers. Under
        // threshold: spring back to rest. Neither path re-derives its own
        // remove logic (point 4 of the mission: one remove path, period).
        function settleSwipe(commit, dx) {
          row.classList.add('swipe-anim');
          if (commit) row.style.setProperty('--swipe-x', ((dx < 0 ? -1 : 1) * (rowW + 40)) + 'px');
          else row.style.setProperty('--swipe-x', '0px');
          setTimeout(function () {
            if (commit) {
              var sid = STATE.setlist[index];
              if (sid != null) removeFromSet(sid);
            } else {
              row.classList.remove('swiping', 'swipe-anim', 'swipe-commit');
              row.style.removeProperty('--swipe-x');
            }
          }, 190);
        }
        // ---- shared dispatch: decide the axis, then hand off to whichever
        // half already claimed `mode` ----
        function onMove(ev) {
          if (ev.pointerId !== id) return;
          var dx = ev.clientX - startX, dy = ev.clientY - startY;
          if (mode === null) {
            if (isTouch) {
              if (Math.abs(dx) <= MOVE_CANCEL_PX && Math.abs(dy) <= MOVE_CANCEL_PX) return; // still holding still - the hold timer decides
              // Directional lock: horizontal movement before the hold fires
              // becomes a swipe; vertical movement is a genuine scroll and
              // the row must never move for it (cancel outright).
              if (Math.abs(dx) > Math.abs(dy)) beginSwipe(); else { cleanup(); return; }
            } else {
              if (Math.abs(dx) <= LIFT_SLOP_PX && Math.abs(dy) <= LIFT_SLOP_PX) return;
              if (Math.abs(dx) > Math.abs(dy)) beginSwipe();
              else if (STATE.setlist.length >= 2) beginReorder();
              else return; // one song - nothing to reorder, and this wasn't horizontal
            }
          }
          if (mode === 'reorder') {
            if (ev.cancelable) ev.preventDefault();
            lastY = ev.clientY;
            paintDrop();
            maybeAutoScroll();
          } else if (mode === 'swipe') {
            if (ev.cancelable) ev.preventDefault();
            paintSwipe(dx);
          }
        }
        function onUp(ev) {
          if (ev.pointerId !== id) return;
          if (mode === 'reorder') {
            var commit = dropAt != null;
            var to = dropAt;
            cleanup();
            if (!commit) return;
            swallowClick();
            var insert = to > index ? to - 1 : to;
            if (insert === index) return;
            var movedSong = STATE.setlist.splice(index, 1)[0];
            STATE.setlist.splice(insert, 0, movedSong);
            saveSet(); syncQueueToSetlist(); renderSetlist();
          } else if (mode === 'swipe') {
            // Never commit a delete from an interrupted gesture (pointercancel) -
            // a destructive action only fires from a deliberate release.
            var dx = ev.clientX - startX;
            var commitDel = ev.type !== 'pointercancel' && Math.abs(dx) >= rowW * SWIPE_COMMIT_FRAC;
            cleanup();
            swallowClick();
            settleSwipe(commitDel, dx);
          } else {
            cleanup();
          }
        }
        function cleanup() {
          if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
          if (scrollRAF != null) { cancelAnimationFrame(scrollRAF); scrollRAF = null; }
          clearMark();
          row.classList.remove('dragging');
          try { row.releasePointerCapture(id); } catch (err) {}
          document.removeEventListener('touchmove', blockScroll);
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
        }
        if (isTouch && STATE.setlist.length >= 2) holdTimer = setTimeout(beginReorder, HOLD_MS);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });
    }
    // ONE removal path for both views (SONGS-MERGE phase 1). It used to live
    // inline in renderSetlist's onRemove; the All view can now remove a song
    // from the set too, and two copies of "splice, re-queue, re-render, offer
    // undo" is exactly how the two surfaces drifted apart in the first place.
    // Takes the id, not the index, because the All view's row order is the
    // FILTERED order - an index from there would remove the wrong song.
    function removeFromSet(sid) {
      var i = STATE.setlist.indexOf(sid);
      if (i < 0) return;
      var wasOpen = STATE.current && STATE.current.id === sid;
      STATE.setlist.splice(i, 1);
      // NH-12: a failed write rolls the setlist back - nothing to undo, no banner.
      if (!saveSet()) { renderSetlist(); renderSongs(); return; }
      STATE.lastRemoved = { sid: sid, index: i }; // enable undo
      QUEUE.remove(sid);
      // keep the live queue + the (maybe hidden) song screen in step with the edit
      if (wasOpen) { var nid = QUEUE.current(); STATE.current = nid ? songById(nid) : null; STATE.transpose = 0; renderPractice(); }
      else syncQueueToSetlist();
      renderSetlist(); renderSongs();
      showSetUndoBanner(sid, i); // S-TOAST+ACTION: after the repaint, so the stable banner sits above the fresh list
    }

    function renderSetlist() {
      if (!el.setBody) return;
      var body = el.setBody, bar = el.setBar, count = el.setCount;
      // One-shot click swallow for setlist-row drops (capture phase, mirrors
      // songSectionsEl's listener) - attached ONCE to the persistent #setBody.
      if (!setlistSwallowWired) {
        body.addEventListener('click', function (e) {
          if (setlistDragSwallowClick) { e.stopPropagation(); e.preventDefault(); }
        }, true);
        setlistSwallowWired = true;
      }
      // No Edit round-trip (operator UAT): a set row is always reorderable (grip
      // drag) and removable (arm-red x), so the slim header just carries Clear +
      // Start, both shown whenever the set is non-empty. The Clear x is itself
      // arm-to-delete (wired below), NOT a one-tap wipe, so it is safe resting.
      closeSetMenu();
      if (el.setMore) el.setMore.style.display = STATE.setlist.length ? '' : 'none';
      if (el.performBtn) el.performBtn.style.display = STATE.setlist.length ? '' : 'none';
      // The count badge on the segment tracks the set from wherever it changes.
      if (el.segSetCount) {
        el.segSetCount.textContent = STATE.setlist.length ? String(STATE.setlist.length) : '';
        el.segSetCount.hidden = !STATE.setlist.length;
      }
      if (STATE.setlist.length === 0) {
        body.innerHTML = '<div class="setEmpty">Your setlist is empty.<br>Add songs from All with the + button.<button class="btn red" id="setFind" type="button">Find songs</button></div>';
        var findBtn = body.querySelector && body.querySelector('#setFind');
        if (findBtn) findBtn.onclick = function () { setSongsSeg('all'); };
        if (bar) bar.style.display = 'none';
        if (count) count.textContent = 'No songs yet';
        dismissSetUndo(); STATE.lastRemoved = null;
        return;
      }
      if (count) count.textContent = STATE.setlist.length + ' song' + (STATE.setlist.length > 1 ? 's' : '') + ' · ready to play';
      body.innerHTML = '';
      STATE.setlist.forEach(function (sid, i) {
        var s = songById(sid); if (!s) return;
        // SSOT: same renderer as Songs/Tracks, in 'set' mode - always reorderable
        // (grip) + removable (arm-red x); a body tap always plays.
        var npNowS = getNowPlayingCb ? getNowPlayingCb() : null;
        var npKeyS = npKeyFor(s);
        var setRow = global.ListItem.render(displayRecFor(s), {
          segment: 'set',
          position: i + 1,
          first: i === 0,
          last: i === STATE.setlist.length - 1,
          nowPlaying: npNowS != null && npKeyS != null && npNowS.key === npKeyS,
          nowPaused: !!(npNowS && npNowS.paused),
          // UAT 2026-08-08 (batch 4): a body tap PLAYS a playable row (music-
          // player behavior); the leading # chip opens the song into the
          // setlist queue (details). Videoless rows keep body = details.
          // Reorder (grip) and remove (arm-red x) stay their own handles.
          onActivate: npKeyS != null
            ? function () { repertoireAction(s); }
            : function () { openPractice(sid, STATE.setlist); },
          onLead: function () { openPractice(sid, STATE.setlist); }, // open into the setlist queue
          onUp: function () { if (i > 0) { var a = STATE.setlist[i - 1]; STATE.setlist[i - 1] = STATE.setlist[i]; STATE.setlist[i] = a; saveSet(); syncQueueToSetlist(); renderSetlist(); } },
          onDn: function () { if (i < STATE.setlist.length - 1) { var a = STATE.setlist[i + 1]; STATE.setlist[i + 1] = STATE.setlist[i]; STATE.setlist[i] = a; saveSet(); syncQueueToSetlist(); renderSetlist(); } },
          onRemove: function () { removeFromSet(sid); }
        });
        if (npKeyS) setRow.setAttribute('data-npkey', npKeyS);
        setRow.setAttribute('data-sid', sid);
        if (String(sid) === deskOpenId()) setRow.classList.add('isOpen');
        body.appendChild(setRow);
        // Drag-to-reorder is always available now, initiated from the row's grip.
        wireSetlistDrag(setRow, i);
      });
      // (The old full-width Start-performance bar was retired 2026-07-16 - Start
      // now lives compact in the header, toggled above.)
    }
    // Clear the whole setlist: arm-to-delete, matching the per-row remove handle
    // (operator UAT - "tap to turn red is a confirmation without a popup"). First
    // tap ARMS the x red (auto-disarms after RM_ARM_MS); a second tap while armed
    // wipes the set. Replaces the old native confirm() dialog. Movement-cancelled
    // via wireTapCancel so a scroll-grab on the header rail never arms it.
    var setClearArmed = false, setClearTimer = null;
    function disarmSetClear() {
      setClearArmed = false;
      if (setClearTimer) { clearTimeout(setClearTimer); setClearTimer = null; }
      if (el.setClear) { el.setClear.classList.remove('armed'); el.setClear.textContent = 'Clear setlist'; }
    }
    // The menu around Clear. Closing it is a cancel, so it always disarms.
    function closeSetMenu() {
      disarmSetClear();
      if (!el.setMenu || el.setMenu.hidden) return;
      el.setMenu.hidden = true;
      if (el.setMore) el.setMore.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', setMenuOutside, true);
    }
    function setMenuOutside(ev) {
      if (el.setMenu.contains(ev.target) || el.setMore.contains(ev.target)) return;
      closeSetMenu();
    }
    if (el.setMore && el.setMenu) {
      el.setMore.innerHTML = DOTS_SVG;
      el.setMore.onclick = function () {
        if (!el.setMenu.hidden) { closeSetMenu(); return; }
        el.setMenu.hidden = false; el.setMore.setAttribute('aria-expanded', 'true');
        document.addEventListener('pointerdown', setMenuOutside, true);
      };
    }
    if (el.setClear) wireTapCancel(el.setClear, function () {
      if (STATE.setlist.length === 0) { disarmSetClear(); return; }
      if (!setClearArmed) {
        setClearArmed = true;
        el.setClear.classList.add('armed');
        el.setClear.textContent = 'Tap again to clear';
        setClearTimer = setTimeout(disarmSetClear, 1600);
        return;
      }
      disarmSetClear();
      var prevList = STATE.setlist.slice(); // snapshot BEFORE wiping, for the timed undo
      dismissSetUndo(); STATE.setlist = []; STATE.lastRemoved = null;
      var cleared = saveSet(); // NH-12: false = rolled back, nothing was cleared
      renderSetlist(); renderSongs();
      if (cleared) showSetClearUndoBanner(prevList); // after the repaint, so the banner sits above the now-empty list
    });

    // Short mode labels - ONE copy, used by the narrow Compose ctrlBar readout
    // (where a full label overflows the Save button) and by the Stage key line
    // (where the header competes with capo + transpose + resume index).
    // Operator ruling 2026-07-25: the Stage key line spells the mode, in the
    // FEWEST characters that stay unambiguous - "Key A Min", not a bare
    // "Key A" (which reads identically for A major and A minor) and not the
    // full word. Church modes keep their own short form rather than collapsing
    // to maj/min: a mixolydian song is not "major", and the list view is
    // already mode-honest.
    var MODE_SHORT = {
      Major: 'Maj', Minor: 'Min', Mixolydian: 'Mixo', Dorian: 'Dor', Blues: 'Blues',
      ionian: 'Maj', aeolian: 'Min', lydian: 'Lyd', phrygian: 'Phr', locrian: 'Loc'
    };
    // canonMode normalizes case + aliases; an unknown/blank mode returns '' so
    // the caller renders the key alone rather than inventing a mode.
    function shortMode(mode) {
      if (!mode) return '';
      var c = canonMode(mode) || String(mode);
      return MODE_SHORT[c] || MODE_SHORT[String(c).toLowerCase()] || String(c).slice(0, 4);
    }

    /* ===================== PERFORM ===================== */
    var performEl = el.perform, pSheet = el.pSheet;
    // Stage renders through the SAME sheet renderer as the song view, so its
    // chord chips arrive as real <button>s (UAT batch 3 item 6). Stage is a
    // PERFORM surface though - pinched, scrolled and read at arm's length, never
    // tapped for audio - and its sheet re-renders up to 6 times inside the
    // fit-to-width loop, so a per-render tap wiring would be both wrong and
    // wasteful. `disabled` is the honest signal: not clickable, out of the tab
    // order, no lying affordance - and the look is untouched because
    // .chordOnly .bar sets its own color/background explicitly.
    function inertStageChords() {
      if (!pSheet) return;
      pSheet.querySelectorAll('.chordOnly .bar').forEach(function (b) { b.disabled = true; });
    }
    // P1-4: true only while the active Stage queue IS STATE.setlist itself (a
    // reference check - the setlist "Start" button passes STATE.setlist
    // directly). A single-song Stage launch (song-screen "Stage" button) passes
    // its own one-item array, so pPrev/pNext there never touch
    // lastSetSessionIdx - the resume position is scoped to setlist performances.
    var perfIsSetSession = false;
    // The request is async: Stage can close (or a second request can land)
    // between the call and its resolution, so the sentinel is only KEPT if
    // Stage is still the live overlay - otherwise it is released on arrival.
    // Without that recheck, relWake() runs while STATE.wakeLock is still null
    // and the late sentinel holds the screen awake after Stage is gone.
    function reqWake() { try { if ('wakeLock' in navigator) { navigator.wakeLock.request('screen').then(function (w) { if (!w) return; if (!performEl || !performEl.classList.contains('on')) { try { w.release(); } catch (e) { } return; } if (STATE.wakeLock && STATE.wakeLock !== w) { try { STATE.wakeLock.release(); } catch (e) { } } STATE.wakeLock = w; }, function () { }); } } catch (e) { } }
    function relWake() { try { if (STATE.wakeLock) { STATE.wakeLock.release(); STATE.wakeLock = null; } } catch (e) { } }
    // P1-1 (P0): the Wake Lock API auto-releases on ANY backgrounding
    // (notification, incoming call, app-switch) - the browser does this on its
    // own, silently. Without re-acquiring on return-to-foreground, the screen
    // can sleep mid-song with no warning. Re-request only while Stage is still
    // the active overlay (never on a stray visibilitychange after Stage closed).
    function onStageVisibility() { if (document.visibilityState === 'visible' && performEl && performEl.classList.contains('on')) reqWake(); }
    // Raw DOM close for the Stage overlay - idempotent, must NOT call
    // NavHistory.dismiss (that's the button/back-button path, not this).
    function rawCloseStage() { relWake(); stageReleaseWarm(); document.removeEventListener('visibilitychange', onStageVisibility); if (performEl) performEl.classList.remove('on');
      // Review fix (high pass): a rotation while the Stage was open took the
      // resize handler's Stage branch, so the song-view sheet under it kept the
      // old orientation's wrap budget. Re-fit it now that it is visible again.
      var sc = songSheetCtx;
      if (sc && sc.box.isConnected && sc.box.clientWidth > 0 && sc.box.clientWidth !== sc.w) fillSongSheet(sc);
    }
    // Launch fullscreen perform mode for any list of song ids (the setlist, or a
    // single song straight from Practice / the "Play now" hero). seedTpose carries
    // the song view's transpose into the opening song (absent = original key);
    // prev/next still reset to 0 per song, as before.
    function startPerform(ids, startIdx, seedTpose, seedView) {
      if (!ids || !ids.length) return;
      perfIsSetSession = (ids === STATE.setlist);
      QUEUE.set(ids, startIdx || 0);
      STATE.queueSkipNotice = null; // fresh launch - any stale notice from a prior Stage session doesn't carry over
      // Seed the CURRENT view for this launch only - never persisted here (that
      // would leak a custom song's forced 'chords' into later performances). The
      // setlist Perform button seeds stageDefaultView so it always opens in the
      // saved preference regardless of a prior song-view Stage seed.
      if (seedView === 'lyrics' || seedView === 'chords' || seedView === 'both') {
        STATE.performView = seedView;
      }
      // Wrap-first model: the size is the user's persisted preference - a
      // Stage open deliberately does NOT reset it (that reset is exactly what
      // made every open forget the size; operator interview 2026-07-24).
      STATE.performDim = false; STATE.performTpose = seedTpose || 0;
      // show the overlay BEFORE rendering so the sizing pass can MEASURE: it
      // fits to the sheet's content WIDTH (and probes the wrap budget at the
      // applied scale), which a display:none overlay reports as 0.
      if (performEl) { performEl.classList.remove('dim'); performEl.classList.add('on'); }
      STATE.ctrlsOpen = false; if (el.pSpeed) el.pSpeed.classList.remove('on');
      if (el.pSpeedR) { el.pSpeedR.value = STATE.scrollSpeed; if (el.pSpeedV) el.pSpeedV.textContent = STATE.scrollSpeed; }
      showPerform();
      reqWake();
      // Stage is a chord-interactive surface that never routes through
      // applyTab(), so it takes its own keep-warm lease - otherwise the first
      // chord tap in Stage pays the ~0.5s resume lag the rest of this PR
      // exists to remove (volley-1 high).
      stageKeepWarm();
      // Guard against duplicate listeners: remove-then-add is idempotent no
      // matter how many times startPerform() re-enters while Stage is open.
      document.removeEventListener('visibilitychange', onStageVisibility);
      document.addEventListener('visibilitychange', onStageVisibility);
      if (window.NavHistory) NavHistory.open('stage', rawCloseStage);
    }
    // P1-4: resume the last position reached in a setlist Stage session
    // instead of always reopening on song 1 (lastSetSessionIdx defaults to 0
    // for a device that has never performed the set - same as before).
    if (el.performBtn) el.performBtn.onclick = function () {
      // Resume only into the SAME setlist the index was recorded against, and
      // only at a position that still exists. Any edit (add / remove / reorder
      // / clear) changes the fingerprint, so the index is dropped rather than
      // silently opening a different song (volley-1 high).
      var sameSet = savedSetFp !== null && savedSetFp === setFingerprint(STATE.setlist);
      var startAt = (sameSet && lastSetSessionIdx < STATE.setlist.length) ? lastSetSessionIdx : 0;
      if (startAt !== lastSetSessionIdx) { lastSetSessionIdx = startAt; savePerfPrefs(); savedSetFp = setFingerprint(STATE.setlist); }
      startPerform(STATE.setlist, startAt, 0, stageDefaultView);
    };
    if (el.pClose) el.pClose.onclick = function () { if (window.NavHistory) NavHistory.dismiss(); else rawCloseStage(); };
    // S-SET-INTEGRITY (UAT U22): same defensive-nav step as the Practice
    // screen's navQueue() - stepResolvable(songById) walks past a dangling
    // setlist ref instead of landing on it (showPerform's own `if (!s)
    // return` guard would otherwise leave the stage frozen on the prior song
    // with no way forward). See navQueue() above for the full contract.
    if (el.pPrev) el.pPrev.onclick = function () {
      if (QUEUE.atStart()) return;
      var r = QUEUE.stepResolvable(-1, songById);
      STATE.queueSkipNotice = r.skipped > 0 ? skipNoticeText(r.skipped) : null;
      STATE.performTpose = 0; showPerform();
      // P1-4: only a setlist-anchored session persists its position (see
      // perfIsSetSession above).
      if (perfIsSetSession) { lastSetSessionIdx = QUEUE.index(); savedSetFp = setFingerprint(STATE.setlist); savePerfPrefs(); }
    };
    if (el.pNext) el.pNext.onclick = function () {
      if (QUEUE.atEnd()) {
        // VOLLEY-1 (high): finishing the set left lastSetSessionIdx pointing at
        // the LAST song, so the next Start reopened on the final song of a set
        // the performer had already completed. A completed set resumes at the
        // top; only an interrupted one resumes where it stopped.
        if (perfIsSetSession) { lastSetSessionIdx = 0; savedSetFp = setFingerprint(STATE.setlist); savePerfPrefs(); }
        if (window.NavHistory) NavHistory.dismiss(); else rawCloseStage(); return;
      }
      var r = QUEUE.stepResolvable(1, songById);
      STATE.queueSkipNotice = r.skipped > 0 ? skipNoticeText(r.skipped) : null;
      STATE.performTpose = 0; showPerform();
      if (perfIsSetSession) { lastSetSessionIdx = QUEUE.index(); savedSetFp = setFingerprint(STATE.setlist); savePerfPrefs(); }
    };
    if (el.pDown) el.pDown.onclick = function () { perfShift(-1); };
    if (el.pUp) el.pUp.onclick = function () { perfShift(1); };
    if (el.pDimBtn) el.pDimBtn.onclick = function () { STATE.performDim = !STATE.performDim; if (performEl) performEl.classList.toggle('dim', STATE.performDim); };
    // stage controls panel (font size + lyrics/chords/both view; no scroll-speed slider in the current markup)
    if (el.pCtrls) el.pCtrls.onclick = function () { STATE.ctrlsOpen = !STATE.ctrlsOpen; if (el.pSpeed) el.pSpeed.classList.toggle('on', STATE.ctrlsOpen || STATE.scrolling); };
    if (el.pViewLyrics) el.pViewLyrics.onclick = function () { setPerformView('lyrics'); };
    if (el.pViewChords) el.pViewChords.onclick = function () { setPerformView('chords'); };
    if (el.pViewBoth) el.pViewBoth.onclick = function () { setPerformView('both'); };
    if (el.pFontDown) el.pFontDown.onclick = function () { stepFont(-0.1); };
    if (el.pFontUp) el.pFontUp.onclick = function () { stepFont(0.1); };
    // v3: the middle button returns to AUTO-FIT mode (markup label "Auto") -
    // the mode, not a fixed 1.0 size, is the default worth restoring.
    if (el.pFontAuto) el.pFontAuto.onclick = function () { STATE.fontMode = 'auto'; refitStage(true); updateStageBtns(); savePerfPrefs(); };
    function setPerformView(v) { STATE.performView = v; stageDefaultView = v; showPerform(); savePerfPrefs(); }
    // A-/A+ (v3): step from the EFFECTIVE applied scale (stepScaleFrom's
    // header carries the A- bug this kills) into MANUAL mode. A font step
    // changes the character budget (bigger glyphs = fewer chars per row), so
    // it MUST re-wrap via the shared refit path - a bare rescale of the
    // stale wrap is the clipped-rows bug the v2 model retired.
    function stepFont(d) {
      STATE.fontScale = stepScaleFrom(STATE.effScale, d);
      STATE.fontMode = 'manual';
      refitStage(true);
      updateStageBtns(); savePerfPrefs();
    }
    // The one write path for --pscale: whatever scale fitStageSheet resolves
    // (auto-fitted or manual) is applied here AND mirrored into
    // STATE.effScale so A-/A+/pinch always step from what is on screen.
    function applyScale(v) {
      if (!pSheet) return;
      STATE.effScale = v;
      pSheet.style.setProperty('--pscale', v);
    }
    // Re-render the CURRENT stage song through the same fit+wrap path a song
    // change uses. Every width-affecting change (font step, pinch end,
    // resize/rotate, reset) routes here so wrap recomputation can never be
    // skipped by one of the callers drifting.
    function refitStage(preserveScroll) {
      var ctx = stageRenderContext();
      if (ctx) fitStageSheet(ctx, preserveScroll);
      else applyScale(STATE.fontMode === 'manual' ? clampFontScale(STATE.fontScale) : clampFontScale(STATE.effScale));
    }
    // Char-width probe for the stage sheet - the WRAP BUDGET (wrap-first
    // model): how many characters fit one row at the CURRENT user-chosen
    // size. Renders a known-length sample with the SAME class (".lyrLine", so
    // the ".pSheet .lyrLine" font-size rule applies) at the CURRENT --pscale
    // (applyPerfFont runs before this) so the measured px/char matches what's
    // actually on screen; monospace (Space Mono) guarantees every character
    // shares that width, which is what lets wrapChordLyricPair's
    // character-index cuts land in the same pixel column for the chord row
    // and the lyric row.
    // U5 (ui-ux-polish-20261008): this is THE one wrap-budget measurement. The
    // song view's practice sheet (#sheetBox, renderPractice) calls the same
    // helper, so the two surfaces can never wrap at different widths. Pass any
    // element carrying the sheet's padding and font (the probe is appended to it
    // and removed again, so it can be empty).
    // CW-1 operator-UAT fix (defect 1): clientWidth INCLUDES the sheet's own
    // horizontal padding, and that padding is NOT symmetric across
    // orientations - portrait is ~4px total, but the landscape media query
    // sets padding-right:120px to clear the absolutely-positioned nav-button
    // column (see .pSheet rules in songbook.css). The USABLE content width -
    // what a rendered row must fit inside to actually stay clear of the nav
    // column, since a wide-enough `.pInner{width:max-content}` simply grows
    // into the padding rather than being clipped by it - is clientWidth minus
    // the REAL computed padding, not a flat guess. Shared by both the wrap
    // BUDGET (sheetWrapMaxChars, chars-based) and the fit CHECK (fitStageSheet,
    // pixels-based) so the two can never drift into checking two different
    // widths (that mismatch was itself a second bug: sheetWrapMaxChars alone
    // computing the right budget didn't help while fitStageSheet still judged
    // "fits" against the full clientWidth, which the padding-right region is
    // part of).
    function stageContentWidth(sheetEl) {
      var cs = getComputedStyle(sheetEl);
      var hPad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      return sheetEl.clientWidth - hPad;
    }
    function sheetWrapMaxChars(sheetEl) {
      var probe = document.createElement('div');
      probe.className = 'lyrLine';
      probe.style.cssText = 'position:absolute;visibility:hidden;left:-9999px;top:-9999px;white-space:pre;';
      probe.textContent = '0123456789';
      sheetEl.appendChild(probe);
      var charW = probe.getBoundingClientRect().width / 10;
      sheetEl.removeChild(probe);
      if (!charW) return null; // unmeasurable DOM (no layout) - nothing can be fitted at all
      var chars = Math.floor((stageContentWidth(sheetEl) - 2) / charW); // 2px safety margin off the edge
      // CORE INVARIANT (v3): the budget ALWAYS exists - the old "below 12
      // chars return null" bail rendered UNWRAPPED rows that overflowed
      // sideways, exactly the horizontal scroll the model forbids. A tiny
      // budget on a pathological viewport is ugly but never scrolls.
      return Math.max(1, chars);
    }
    // CW-1 operator-UAT fix: "what song/view/speller is on stage right now" -
    // showPerform's header-building needs it, and so does a resize/rotation
    // re-fit (which has no song-navigation event to hand it the answer). One
    // lookup, used by both, so a rotation re-wraps against the CURRENT song
    // and view rather than duplicating (and risking drifting from) the same
    // seq/key/speller derivation twice. Returns null when there's nothing
    // performable on stage (no song, or a seq-less placeholder song).
    function stageRenderContext() {
      var s = songById(QUEUE.current());
      if (!s || !hasChordSheet(s)) return null;
      var seq = s.seq.map(function (c) { return tpose(c, STATE.performTpose); });
      var mrStage = null;
      for (var psi = 0; psi < REPERTOIRE.length; psi++) { if (REPERTOIRE[psi].id === s.id) { mrStage = REPERTOIRE[psi]; break; } }
      var stageKey = soloKeyFor((mrStage && mrStage.key && mrStage.mode) ? mrStage : s, seq, STATE.performTpose);
      var stageDisp = chordSpeller(stageKey.key, stageKey.mode);
      var view = (s.custom && !s.forkOf) ? 'chords' : STATE.performView;
      // stageKey rides along so the header can NAME the key (and its mode)
      // from the same derivation the speller used - deriving it twice is how
      // the label and the spelling drift apart.
      return { s: s, seq: seq, stageDisp: stageDisp, view: view, stageKey: stageKey };
    }
    // The one stage render path (v3: AUTO-FIT-THEN-WRAP). Resolve the scale
    // by MODE first:
    //   manual - the user's stepped/pinched size, applied as chosen.
    //   auto   - PROBE: render once unwrapped at 1.0, measure the widest
    //            unwrappable row (.lyrLine is white-space:pre; chords-view
    //            .bar spans are the unbreakable unit), and scale it to fill
    //            the padding-aware content width - EXPAND on a wide
    //            viewport, SHRINK on a narrow one - clamped to
    //            [FONT_MIN, FONT_MAX]. Monospace glyph advance scales
    //            linearly with font-size, so one probe at 1.0 predicts every
    //            scale; the 0.99 factor absorbs sub-pixel rounding so a
    //            fitted line never wraps off a 1px overshoot (above the
    //            floor NOTHING should wrap - wrap is the floor's last
    //            resort, not a fitted render's rounding artifact).
    // Then WRAP to the applied scale: the character budget
    // (sheetWrapMaxChars, padding-aware, at the applied --pscale) is computed
    // BEFORE the wrapped render. The render is re-MEASURED and the budget
    // shrunk proportionally if a row still lands over (a bold chord label,
    // .crd{font-weight:700}, renders a touch wider per character than the
    // plain-weight probe). Bounded retries so a pathological line can't spin
    // forever - and the budget floors at 1 char, never an unwrapped render:
    // .pSheet overflow-x is HIDDEN (the core invariant), there is no scroll
    // fallback to fall back to.
    // `preserveScroll`: a resize/rotation/size-change re-fit must NOT jump
    // the reader back to the top of the sheet the way a song-change
    // legitimately does - capture scrollTop before the re-render and restore
    // it after. Shared by song changes, font steps, pinch ends, and
    // resize/rotate (via refitStage) so every path fits + wraps identically.
    function fitStageSheet(ctx, preserveScroll) {
      if (!pSheet || !ctx) return;
      var savedTop = preserveScroll ? pSheet.scrollTop : 0;
      var avail = stageContentWidth(pSheet); // padding-aware - see stageContentWidth's header comment
      // chords-view rows (.chordOnly) wrap via inline flow at the sheet's
      // content width - the CSS caps them at var(--pavail) so the
      // width:max-content pInner can't stretch them into one long
      // overflowing line (see .pSheet .chordOnly in songbook.css).
      pSheet.style.setProperty('--pavail', avail + 'px');
      var scale;
      if (STATE.fontMode === 'manual') {
        scale = clampFontScale(STATE.fontScale);
      } else {
        applyScale(1);
        pSheet.innerHTML = '<div class="pInner">' + renderSheet(ctx.s, STATE.performTpose, ctx.view, ctx.stageDisp) + '</div>';
        inertStageChords();
        var probeInner = pSheet.firstElementChild;
        var w1 = 0, i;
        var pre = probeInner ? probeInner.querySelectorAll('.lyrLine') : [];
        for (i = 0; i < pre.length; i++) w1 = Math.max(w1, pre[i].scrollWidth);
        if (!w1 && probeInner) { // chords view: the widest single bar is the unbreakable unit
          var bars = probeInner.querySelectorAll('.chordOnly .bar');
          for (i = 0; i < bars.length; i++) w1 = Math.max(w1, bars[i].getBoundingClientRect().width);
        }
        scale = clampFontScale(w1 > 0 ? ((avail - 2) / w1) * 0.99 : 1);
      }
      applyScale(scale); // size FIRST - the budget probe below measures at this --pscale
      var wrapChars = sheetWrapMaxChars(pSheet); // null only when the DOM is unmeasurable (no layout at all)
      for (var attempts = 0; attempts < 6; attempts++) {
        pSheet.innerHTML = '<div class="pInner">' + renderSheet(ctx.s, STATE.performTpose, ctx.view, ctx.stageDisp, wrapChars || undefined) + '</div>';
        inertStageChords();
        pSheet.scrollLeft = 0; // belt-and-braces: overflow-x is hidden, but never leave a stale offset clipping the left edge
        pSheet.scrollTop = preserveScroll ? savedTop : 0;
        var stageInner = pSheet.firstElementChild;
        if (!stageInner || stageInner.scrollWidth <= avail) return; // fits - the common case, done after one render
        if (!wrapChars) return; // unmeasurable DOM - nothing to converge on
        // Still over. Correct by MODE, honoring rule 2 (fit-by-font first):
        // in AUTO above the floor the browser's font-size quantization can
        // render a couple % wider than the linear probe predicted - the
        // right correction is SHRINKING THE SCALE (stay unwrapped), never
        // wrapping a fitted line off a rendering artifact. At the floor, or
        // at a MANUAL size (which is respected, not shrunk), the correction
        // is the char budget - wrap tighter until the rows fit.
        if (STATE.fontMode !== 'manual' && scale > FONT_MIN + 0.001) {
          scale = clampFontScale(scale * (avail / stageInner.scrollWidth) * 0.99);
          applyScale(scale);
          wrapChars = sheetWrapMaxChars(pSheet); // budget moves with the size
          continue;
        }
        var next = Math.floor(wrapChars * (avail / stageInner.scrollWidth) * 0.97);
        if (next >= wrapChars) next = wrapChars - 1; // guarantee forward progress even on a 1-2px rounding overflow
        if (next < 1) return; // absolute floor - a 1-char budget cannot shrink further
        wrapChars = next;
      }
    }
    // Pinch-to-zoom on the sheet (v3): two fingers drive the SAME size the
    // A-/A+ buttons step, baselined off the EFFECTIVE applied scale (same
    // stale-baseline bug class as A- - the gesture must grow/shrink what is
    // actually on screen, including an auto-fitted size), clamped to the
    // legibility floor / max. While the fingers move only the cheap --pscale
    // updates (live feedback); the manual-mode flip, re-wrap + persist land
    // once at gesture end - wrapping mid-gesture would re-render the DOM
    // dozens of times per second. preventDefault on the 2-finger move keeps
    // the browser from panning/zooming the page while the gesture is in
    // flight.
    if (pSheet && typeof pSheet.addEventListener === 'function') {
      var pinchOn = false, pinchD0 = 0, pinchS0 = 1;
      var touchDist = function (t) {
        var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY;
        return Math.sqrt(dx * dx + dy * dy);
      };
      // Round 6 ("allow default gestures to zoom on the stage view"): the
      // familiar map-app zoom grammar, one-handed. The viewport pins native
      // zoom on this screen (.perform touch-action), so the stage supplies it: a DOUBLE-TAP steps
      // the text a comfortable notch up (and from the top wraps back to
      // auto-fit - the "overview"); a double-tap-HOLD-DRAG zooms continuously
      // (drag DOWN grows, UP shrinks - the Google Maps convention). Single
      // taps stay inert on the sheet (no 300ms tax on anything), and a second
      // finger cancels straight into the pinch path.
      var dtLastT = 0, dtLastX = 0, dtLastY = 0;      // previous tap-up, for the double detect
      var dtArmed = false, dtDrag = false, dtY0 = 0, dtS0 = 1, dtMoved = false;
      var DT_MS = 350, DT_SLOP = 48;                  // tap pairing window / distance
      pSheet.addEventListener('touchstart', function (e) {
        if (e.touches.length === 2) {
          dtArmed = false; dtDrag = false; // two fingers = pinch, never dtap
          pinchOn = true; pinchD0 = touchDist(e.touches); pinchS0 = clampFontScale(STATE.effScale);
          return;
        }
        if (e.touches.length !== 1) return;
        var t = e.touches[0];
        // Second tap landing close (in time and space) to the last tap-up arms
        // the gesture; buttons keep their own taps (never zoom from a control).
        if (e.target && e.target.closest && e.target.closest('button')) { dtArmed = false; return; }
        dtArmed = (Date.now() - dtLastT) < DT_MS
          && Math.abs(t.clientX - dtLastX) < DT_SLOP && Math.abs(t.clientY - dtLastY) < DT_SLOP;
        if (dtArmed) { dtY0 = t.clientY; dtS0 = clampFontScale(STATE.effScale); dtDrag = false; dtMoved = false; }
      }, { passive: true });
      pSheet.addEventListener('touchmove', function (e) {
        if (pinchOn && e.touches.length === 2 && pinchD0) {
          e.preventDefault();
          applyScale(clampFontScale(pinchS0 * (touchDist(e.touches) / pinchD0)));
          return;
        }
        if (!dtArmed || e.touches.length !== 1) return;
        var dy = e.touches[0].clientY - dtY0;
        if (!dtDrag && Math.abs(dy) < 8) return;      // ignore jitter until a real drag
        dtDrag = true; dtMoved = true;
        e.preventDefault();                            // the drag zooms; it must not scroll
        // Exponential feel: ~170px of drag doubles/halves - matches map apps.
        applyScale(clampFontScale(dtS0 * Math.pow(2, dy / 170)));
      }, { passive: false });
      var pinchEnd = function (e) {
        if (dtArmed && e.touches.length === 0) {
          if (dtDrag) {
            // tap-tap-drag: land the dragged size exactly like a pinch end.
            STATE.fontScale = clampFontScale(+(STATE.effScale).toFixed(2));
            STATE.fontMode = 'manual';
            refitStage(true); updateStageBtns(); savePerfPrefs();
          } else {
            // clean double-tap: step up a notch; from the ceiling, back to auto-fit.
            var cur = clampFontScale(STATE.effScale);
            if (cur >= FONT_MAX - 0.05) {
              STATE.fontMode = 'auto';
              refitStage(true); updateStageBtns(); savePerfPrefs();
            } else {
              STATE.fontScale = clampFontScale(+(cur + 0.35).toFixed(2));
              STATE.fontMode = 'manual';
              refitStage(true); updateStageBtns(); savePerfPrefs();
            }
          }
          dtArmed = false; dtDrag = false;
          dtLastT = 0; // a completed gesture never seeds the NEXT double-tap
          return;
        }
        if (e.touches.length === 0 && e.changedTouches && e.changedTouches.length === 1 && !pinchOn) {
          // a plain single tap-up seeds the double-tap detector
          var ct = e.changedTouches[0];
          dtLastT = Date.now(); dtLastX = ct.clientX; dtLastY = ct.clientY;
        }
        if (!pinchOn || e.touches.length >= 2) return;
        pinchOn = false; pinchD0 = 0;
        STATE.fontScale = clampFontScale(+(STATE.effScale).toFixed(2));
        STATE.fontMode = 'manual';
        refitStage(true); updateStageBtns(); savePerfPrefs();
      };
      pSheet.addEventListener('touchend', pinchEnd);
      pSheet.addEventListener('touchcancel', pinchEnd);
    }
    // Re-wrap the stage sheet on orientation change / resize: a rotation
    // changes the content width, and a wrap computed for one orientation's
    // width (and its reserved padding, see sheetWrapMaxChars) must never
    // silently carry into the other. Routes through the SAME
    // fitStageSheet() a song-change uses (via refitStage), preserving scroll
    // position (a rotation shouldn't jump the reader back to the top). Runs
    // whenever the stage is open - the wrap-first model has no mode gate:
    // the user's size is kept as-is, only the WRAP is recomputed for the new
    // width. Debounced (~150ms) because 'resize' fires repeatedly through a
    // rotation animation and this does a real DOM re-render (rebuild
    // pInner). Guarded because the unit test mount-harness supplies a
    // minimal window without addEventListener/setTimeout wired the same way.
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      var stageResizeTimer = null;
      window.addEventListener('resize', function () {
        if (stageResizeTimer) clearTimeout(stageResizeTimer);
        stageResizeTimer = setTimeout(function () {
          if (!(performEl && performEl.classList.contains('on'))) {
            // U5: the song view's sheet re-wraps on the same debounced resize, but only
            // while it is mounted, visible, and its width actually changed (a rotation).
            var sc = songSheetCtx;
            if (sc && sc.box.isConnected && sc.box.clientWidth > 0 && sc.box.clientWidth !== sc.w) fillSongSheet(sc);
            return;
          }
          refitStage(true);
        }, 150);
      });
    }
    // Webfont-swap re-fit: the stage measures REAL glyph metrics, so a fit
    // computed while the fallback monospace was still rendering goes stale
    // the moment Space Mono swaps in (~2% wider here - enough to push an
    // edge-fitted line past the content width, the exact hair-overflow the
    // core invariant forbids). Whenever font loading settles, re-run the one
    // shared refit path if the stage is open. Guarded: the unit-test mount
    // harness has no document.fonts.
    if (typeof document !== 'undefined' && document.fonts) {
      var stageFontRefit = function () {
        if (performEl && performEl.classList.contains('on')) { refitStage(true); return; }
        // U5 review fix: the song view's sheet measured its budget before Space
        // Mono swapped in on a cold load - re-fill at the real font like the Stage.
        // Guarded: any later font load fires 'loadingdone' too, so re-render only
        // when the probe's budget actually moved (review fix, high pass).
        var sc = songSheetCtx;
        if (sc && sc.box.isConnected && sc.box.clientWidth > 0 && sheetWrapMaxChars(sc.box) !== sc.measured) fillSongSheet(sc);
      };
      if (document.fonts.ready && typeof document.fonts.ready.then === 'function') document.fonts.ready.then(stageFontRefit);
      if (typeof document.fonts.addEventListener === 'function') document.fonts.addEventListener('loadingdone', stageFontRefit);
    }
    function updateStageBtns() {
      // The middle size button highlights while auto-fit is driving the size.
      if (el.pFontAuto) el.pFontAuto.classList.toggle('on', STATE.fontMode === 'auto');
      // Custom sheets force the chords renderer (showPerform); the segmented
      // control must SAY so - highlight Chords and disable the other views
      // instead of showing a Lyrics/Both highlight over a chords-only sheet.
      var cur = songById(QUEUE.current());
      var forced = !!(cur && cur.custom && !cur.forkOf); // a fork carries lyrics -> not forced
      var v = forced ? 'chords' : STATE.performView;
      if (el.pViewLyrics) { el.pViewLyrics.classList.toggle('on', v === 'lyrics'); el.pViewLyrics.disabled = forced; }
      if (el.pViewChords) el.pViewChords.classList.toggle('on', v === 'chords');
      if (el.pViewBoth) { el.pViewBoth.classList.toggle('on', v === 'both'); el.pViewBoth.disabled = forced; }
    }
    function perfShift(dir) {
      var s = songById(QUEUE.current());
      // A seq-less item (placeholder-rendered in showPerform for a stale setlist)
      // has nothing to transpose - no-op rather than crash in seqPlayable(s.seq).
      if (!hasChordSheet(s)) return;
      var cand = nextTranspose(STATE.performTpose, dir, function (st) { return seqPlayable(s.seq, st); });
      if (cand !== null) { STATE.performTpose = cand; showPerform(); }
    }
    function showPerform() {
      var s = songById(QUEUE.current());
      if (!s) return;
      // S-SET-INTEGRITY (UAT U22): same one-shot skip notice as the Practice
      // queue-nav counter (see navQueue()) - appended to the position readout,
      // not a separate toast (a "calm inline notice", per the spec).
      if (el.pPos) el.pPos.textContent = (QUEUE.index() + 1) + ' / ' + QUEUE.size() + (STATE.queueSkipNotice ? ' - ' + STATE.queueSkipNotice : '');
      if (el.pTitle) el.pTitle.textContent = s.t;
      // Same empty-artist guard as the song-screen header (artist-mirrors-title fix).
      if (el.pArtist) el.pArtist.textContent = (s.a ? s.a + ' · ' : '') + s.y;
      // Merged repertoire record - looked up BEFORE the no-chart early return so
      // the capo indicator (P1-5) still shows for a seq-less track. Same lookup
      // the key-aware speller below reuses (S-UI-RECONCILE Lane A).
      var mrStage = null;
      for (var psi = 0; psi < REPERTOIRE.length; psi++) { if (REPERTOIRE[psi].id === s.id) { mrStage = REPERTOIRE[psi]; break; } }
      // P1-5: the Library shows a track's capo as a badge (.li-capo) but Stage
      // never did - a performer capo'd up got no reminder while actually
      // playing. Mirror that badge here; hidden when there's no capo (0/null).
      if (el.pCapo) {
        var capoN = mrStage && mrStage.capo;
        el.pCapo.hidden = !capoN;
        el.pCapo.textContent = capoN ? ('Capo ' + capoN) : '';
      }
      // Defensive: canAdd blocks seq-less tracks from the setlist, but a setlist
      // persisted before that guard could still hold one - render a gentle
      // placeholder instead of crashing on s.seq.map.
      if (!hasChordSheet(s)) {
        if (el.pKeyLine) el.pKeyLine.textContent = '';
        if (pSheet) pSheet.innerHTML = '<div class="pInner"><div class="sect">No chord chart for this track</div></div>';
        updateStageBtns();
        if (el.pNext) { el.pNext.innerHTML = QUEUE.atEnd() ? '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 5l7 7-7 7"/></svg>'; el.pNext.setAttribute('aria-label', QUEUE.atEnd() ? 'Finish' : 'Next'); }
        return;
      }
      // S-UI-RECONCILE (Lane A): key-aware display speller for the Stage surface,
      // built the SAME way as the song screen - prefer the merged record's key,
      // else derive from the transposed seq (soloKeyFor is transpose-aware). Names
      // respell (Bb, not A#); tokens/audio/storage stay canonical-sharp.
      // stageRenderContext() derives seq/stageDisp/view/stageKey once - the SAME
      // lookup a resize/rotation re-fit uses (fitStageSheet), so a song-change
      // and an orientation-change render through one path instead of two that
      // could drift apart. That path is #302's v3 sizing model and is kept
      // wholesale here; only the KEY LINE below is this PR's.
      var ctx = stageRenderContext();
      // P0 (operator UAT): show the key by default, not only when transposed -
      // the performer wants it at a glance whether or not they have shifted it.
      // VOLLEY-1 (high): the label used to render `stageDisp(seq[0])` - the
      // FIRST CHORD, not the key. They coincide only when a song opens on its
      // tonic, which every fixture happened to do, so an Am song opening on F
      // read "Key F".
      // Operator ruling 2026-07-25: spell the mode, minimum characters
      // ("Key A Min") - a bare "Key A" reads identically for A major and A
      // minor, on the one line a performer glances at fastest.
      if (el.pKeyLine) {
        if (!ctx) { el.pKeyLine.textContent = ''; }
        else {
          var stageModeTxt = shortMode(ctx.stageKey && ctx.stageKey.mode);
          el.pKeyLine.textContent = 'Key ' + ctx.stageDisp(ctx.stageKey.key)
            + (stageModeTxt ? ' ' + stageModeTxt : '')
            + '  ·  ' + ctx.seq.map(ctx.stageDisp).join('  ');
        }
      }
      // Wrap-first: a chord-over-lyric line never CSS-wraps (white-space:pre),
      // so fitStageSheet renders it at the user's size WRAPPED to the measured
      // character budget. A song-change always scrolls to the top.
      fitStageSheet(ctx, false);
      updateStageBtns();
      if (el.pNext) { el.pNext.innerHTML = QUEUE.atEnd() ? '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 5l7 7-7 7"/></svg>'; el.pNext.setAttribute('aria-label', QUEUE.atEnd() ? 'Finish' : 'Next'); }
    }
    /* auto-scroll */
    if (el.pSpeedR) el.pSpeedR.oninput = function () { STATE.scrollSpeed = +el.pSpeedR.value; if (el.pSpeedV) el.pSpeedV.textContent = el.pSpeedR.value; savePerfPrefs(); };

    /* ===================== COMPOSE (needs chord pack for diagrams/audio) ===================== */
    var progression = [], cTpose = 0; // cTpose = net semitones shifted from where you started (interval-learning readout)
    // The saved custom-song id the current Compose buffer is linked to (null = an
    // unsaved/fresh progression). Set on save; re-save UPDATES that song in place
    // (no duplicate); "Solo over" opens its Studio directly (no re-prompt). Detached
    // on Clear or when a starter pattern replaces the buffer wholesale.
    var savedComposeId = null;
    // S-SLOTX (sprint-1 #1, F2): movement-cancelled tap for the progression
    // slot remover - fires fn only if the touch did NOT move (a tap, not a
    // scroll-grab on the horizontal .prog filmstrip). Mouse clicks (no touch
    // events) are unaffected.
    // S-HARDEN (analysis-refactor-enhance-20260704 A4): thin delegate to
    // list-item.js's wireTap (the SSOT - see wireTapCancel above for the same
    // move). Name kept - test/songbook.test.js asserts this call site is wired
    // through composeWireTap by name, not a raw onclick.
    function composeWireTap(el, fn) { return global.ListItem.wireTap(el, fn); }
    // S-COMPOSE-HEAR (operator decision 2026-09-17: audition lives IN Compose):
    // a palette chord has TWO targets. Its body only SOUNDS the chord, so
    // trying one costs nothing; the + on it is the separate act that puts it in
    // the progression. Every chooser (In key, All, Suggested, diagram or compact
    // chip) goes through these two helpers, so the verbs cannot drift apart.
    function flashPick(node) {
      node.classList.add('sel');
      setTimeout(function () { node.classList.remove('sel'); }, 220);
    }
    function wireHear(node, c) {
      node.onclick = function () { packPlayChord(c); flashPick(node); };
      return node;
    }
    // composeWireTap (movement-cancelled), not a raw onclick: a scroll that starts
    // on the + must not add.
    function chordAddBtn(c, tile) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chordAdd';
      b.textContent = '+';
      b.setAttribute('aria-label', 'Add ' + dispChordName(c));
      composeWireTap(b, function () { addChord(c); packPlayChord(c); flashPick(tile); });
      return b;
    }
    // The + is a SIBLING of the chord, never its child. Android Chrome snaps a
    // finger tap to the innermost clickable thing near it, so with the + nested
    // in the tile a tap on the MIDDLE of a guitar tile landed on the + and added.
    function chordPair(node, c, cls) {
      var pair = document.createElement('div');
      pair.className = cls;
      pair.appendChild(wireHear(node, c));
      pair.appendChild(chordAddBtn(c, node));
      return pair;
    }
    // Diagram tile: the + floats over its top-right corner.
    function chooserTile(c) {
      var d = packDiagram(c, 'small', dispChordName(c));
      return d ? chordPair(d, c, 'chordTile') : d;
    }
    // Compact chip: chip and + side by side, one split control.
    function chooserChip(chip, c) { return chordPair(chip, c, 'chordPair'); }
    function packDiagram(name, size, displayName) {
      // FORK-4 removal: `name` is ALWAYS the canonical-sharp TOKEN (keys the
      // voicing pack, audio, storage); `displayName` is the key-aware label to
      // SHOW (Bb for the bVII of C). Relabel after the pack renders - packs
      // stay untouched and keep resolving by token.
      if (pack && typeof pack.diagram === 'function') {
        var el = pack.diagram(name, size);
        if (el && displayName && displayName !== name) {
          var lbl = el.querySelector && el.querySelector('.chord-name, .nm');
          if (lbl) lbl.textContent = displayName;
        }
        return el;
      }
      var wrap = document.createElement('div');
      wrap.className = (size === 'big') ? 'bigC' : 'chord';
      // name is a freeform custom-song token here (no real pack to resolve it),
      // so escape before innerHTML - same XSS class as the sheet renderer.
      wrap.innerHTML = '<span class="' + (size === 'big' ? 'nm' : 'chord-name') + '">' + escHTML(displayName || name) + '</span>';
      return wrap;
    }
    // FORK-4 removal: the key-aware DISPLAY name for a chord token inside the
    // current songKey (bVII of C shows Bb) - tokens stay canonical-sharp for
    // packs/audio/storage/suggestions; keyless contexts (no songKey.root, the
    // All browse) return the token unchanged per the music-theory-coach verdict.
    // Delegates to the pure, key-parameterized dispChordNameInKey (module scope)
    // bound to the live songKey - ONE display-naming path shared with the M-13
    // template-suggestion chips (which pass their own realization key).
    function dispChordName(c) { return dispChordNameInKey(c, songKey.root, songKey.mode); }
    // SSOT preview for the Settings diagram/chart toggles (UAT 2026-07-20 "use
    // the same single source of truth to render the previews... so that changing
    // the rendering in the app will also be updated in the preview"). Renders
    // through the SAME primitives the app uses - pack.diagramForMode (real
    // Diagram.render), packDiagram (real chart), ChordCollapse.chip (real compact
    // token) - so there is no separate hand-drawn copy to drift. Uses a real
    // in-key voicing for the CURRENT instrument.
    function previewChord() {
      var cands = ['C', 'G', 'Am', 'D', 'Em', 'A', 'E'];
      for (var i = 0; i < cands.length; i++) if (pack && pack.hasChord && pack.hasChord(cands[i])) return cands[i];
      return (progression && progression[0]) || 'C';
    }
    global.MusicPreview = {
      diagram: function (mode) {
        var c = previewChord();
        // SMALL preview cells; the dots-vs-patterns difference (the shape-name
        // caption 'patterns' adds) is now drawn at any size by diagramForMode, so
        // the small cell shows the real difference - a clean grid (dots) vs a grid
        // + shape caption (patterns) - without the 300px-tall big card. Fixes the
        // "both previews look identical" UAT while keeping the panel compact.
        return (pack && pack.diagramForMode) ? pack.diagramForMode(c, 'small', mode) : null;
      },
      chart: function (mode) {
        var c = previewChord();
        if (mode === 'chips') return global.ChordCollapse ? global.ChordCollapse.chip({ chord: c, display: dispChordName(c) }) : null;
        return packDiagram(c, 'small', dispChordName(c));
      }
    };
    // S-PROG-WRAP (UAT U8): real measurements feeding progStripMode's decision -
    // the DOM-caller half of the fitScale-style contract (pure fn takes plain
    // numbers; the caller measures the real page and passes them in).
    //
    // Card width: a diagram's SVG size is fixed per chord PACK + size, content-
    // independent (drawDiagram's W/H opts never vary by chord - chords-guitar.js/
    // chords-ukulele.js), so ONE off-screen probe per pack gives an accurate width
    // for every future check - including the very first render of a 12-chord
    // starter loaded straight into an EMPTY progression, where no prior full-mode
    // slot exists yet to measure from. Probes the actual first chord in the
    // progression (guaranteed renderable by this pack) rather than a guessed name
    // like "C" (which may not exist in every custom/exotic pack).
    var _progCardW = null, _progCardWPack = null;
    function progCardW() {
      if (!progression.length) return 0; // nothing to measure/degrade yet
      if (_progCardW != null && _progCardWPack === pack) return _progCardW;
      var probe = packDiagram(progression[0], 'small');
      if (probe.style) { probe.style.position = 'absolute'; probe.style.visibility = 'hidden'; probe.style.left = '-9999px'; probe.style.top = '-9999px'; }
      document.body.appendChild(probe);
      var w = probe.offsetWidth;
      document.body.removeChild(probe);
      // 84 ~= the guitar small-diagram box (70px SVG + 6px x2 padding + 1px x2
      // border - chords-guitar.js smallDiagram + songbook.css .chord) - only hit
      // when offsetWidth is unavailable (a headless/no-layout DOM, e.g. tests).
      _progCardW = (w > 0) ? w : 84;
      _progCardWPack = pack;
      return _progCardW;
    }
    function progGapW() {
      if (!el.prog || typeof global.getComputedStyle !== 'function') return 8; // matches .prog{gap:8px} in songbook.css
      var cs = global.getComputedStyle(el.prog);
      var g = parseFloat(cs.columnGap || cs.gap);
      return (g > 0) ? g : 8;
    }
    function progAvailW() {
      if (!el.prog) return 0;
      var w = el.prog.clientWidth || 0;
      if (typeof global.getComputedStyle === 'function') {
        var cs = global.getComputedStyle(el.prog);
        w -= (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      }
      return w;
    }
    // What tonic do we measure intervals against? The chosen key when one is set
    // (so an Axis progression starting on vi still reads vi-IV-I-V, not I-…), else
    // the first chord as a sensible default for free-built progressions.
    // ONE source of truth for "the key": songKey. `root` is the key center (null
    // until the user explicitly picks, then it stays explicit through transposes);
    // until then we fall back to progression[0] so a free-built progression still
    // reads sensible intervals. `mode` is always set (Major default). See the
    // unified-key refactor (PLAN-key-subsystem-redesign.md): the picker and the
    // transposer used to be two independent key notions and drifted; now a transpose
    // moves songKey.root so the readout, palette and solo scale all follow.
    function labelTonic() { return songKey.root || progression[0]; }
    // The Settings numeral style; lazy optional lookup, like ChordCollapse.
    function romanStyle() {
      return (global.RomanStyle && typeof global.RomanStyle.get === 'function') ? global.RomanStyle.get() : 'classical';
    }
    // ONE roman-label path for every Compose surface (progression slots, in-key
    // palette, suggestion chips): mode-aware in a known key so labels match the
    // Studio's diatonic numerals; chromatic romanFor vs the first chord otherwise.
    function labelRoman(c) {
      if (songKey.root) return romanInKey(c, songKey.root, songKey.mode, romanStyle());
      var t = labelTonic();
      return (t && global.Circle && global.Circle.romanFor) ? global.Circle.romanFor(c, t) : '';
    }
    var lastProgSig = null;
    function renderProg() {
      if (!el.prog) return;
      // Only offer Clear when there's a progression to clear (UAT: Nik).
      if (el.cClear) el.cClear.hidden = progression.length === 0;
      // Gray out the choosers' + once the COMPOSE_MAX cap (addChord, D-CAP12) is
      // reached - hearing a chord still works at the cap, only adding stops.
      // The .maxed class sits on .composeWrap so it covers BOTH regions: the fixed top
      // (controls + key chip; starters render in the scrolling #suggest now) AND the
      // scrolling chord list (in-key cells + all-chords tiles).
      var maxed = progression.length >= COMPOSE_MAX;
      var wrap = document.querySelector('.composeWrap');
      if (wrap) {
        wrap.classList.toggle('maxed', maxed);
        // Save is never the primary with nothing to save. On an empty
        // canvas it demotes to an outline so it does not out-shout the chord cards - the
        // real "obvious next move" (visual-language.md emphasis ladder).
        wrap.classList.toggle('progEmpty', progression.length === 0);
      }
      // UAT 2026-07-20 ("disable Save when there is no progression to save"):
      // after Save-then-Clear the empty canvas used to still open the intent
      // modal (cSave fell through every guard to openSaveIntentRow). Disable
      // Save when there's genuinely nothing to save - no progression AND no
      // parked song draft. A song draft with an empty strip keeps Save live (it
      // opens the canvas). renderProg runs on every add/clear, so the state
      // tracks the strip.
      if (el.cSave) el.cSave.disabled = (progression.length === 0 && songSections.length === 0);
      if (el.maxNote) el.maxNote.hidden = !maxed;
      var tonic = labelTonic();
      // S-PROG-WRAP-2 (UAT U8b): count-driven staged density ladder - full
      // diagram cards (1-4) -> one-row compact tokens (5-6) -> a fixed
      // 6-column compact grid (7-12, so 12 = two clean rows of 6).
      // progStripMode measures real widths only as a narrow-viewport GUARD
      // (early demotion); it never promotes back up past the count-driven
      // candidate stage.
      var mode = progStripMode(progression.length, progCardW(), progGapW(), progAvailW(),
        // S-CHORD-COLLAPSE: lazy optional lookup (same pattern as window.DiagramPref
        // in chord-pack-adapter.js) - a page/test without the module reads false;
        // method-level typeof guard per the buildGrid call site (Volley 2 Medium #1).
        // chartsPref (UAT r5 F5, was composeShapesOn / Volley 2 High #1): the
        // Settings chord-charts choice governs the filmstrip too, not just the
        // palettes. Deliberately that and no more (Volley 3 High #2): at 5+
        // chords the pre-existing S-PROG-WRAP-2 count ladder renders compact
        // tokens for EVERY level - the pref must not override the density
        // ladder that exists for fit reasons; it only governs the level collapse.
        chipsEffective(!!(global.ChordCollapse && typeof global.ChordCollapse.active === 'function'
          && global.ChordCollapse.active())),
        // the landscape rail shell's own gate (songbook.css)
        !!(typeof global.matchMedia === 'function'
          && global.matchMedia('(orientation:landscape) and (max-height:560px) and (min-height:280px)').matches));
      el.prog.classList.toggle('full', mode === 'full');
      el.prog.classList.toggle('fill-row', mode === 'fill-row');
      el.prog.classList.toggle('grid6', mode === 'grid6');
      // 'fill-row' is the only stage whose column count varies with the
      // progression length - grid6 is a FIXED 6 columns (CSS-only) and full
      // is a flexbox row (no column count needed), so only fill-row needs an
      // inline grid-template-columns per render.
      el.prog.style.gridTemplateColumns = (mode === 'fill-row') ? 'repeat(' + progression.length + ', 1fr)' : '';
      // Only repaint the strip when something VISIBLE changed - the chords, their
      // key-relative romans, the maxed cap, or the stage. labelRoman is
      // MODE-aware (a mode toggle flips bVII <-> VII on the same chord), so the
      // mode is part of the visible signature - omitting it left stale romans
      // after a mode change (codex V2 high). Same reasoning for the strip stage:
      // a resize that flips between stages must force a repaint even though the
      // chords/tonic/songKey.mode/maxed didn't change.
      var sig = progression.join(',') + '|' + tonic + '|' + songKey.mode + '|' + maxed + '|' + mode + '|' + romanStyle();
      if (sig !== lastProgSig) {
        lastProgSig = sig;
        el.prog.innerHTML = '';
        progression.forEach(function (c, i) {
          var slot = document.createElement('div'); slot.className = 'slot';
          var rn = labelRoman(c);
          if (mode !== 'full') {
            // S-PROG-WRAP: the SAME compact token the "Next chord" suggestion
            // row already uses (suggChip/scName/scRn classes) - reused
            // verbatim, not a 4th chip variant. Built via createElement +
            // textContent (not innerHTML, unlike suggChip() itself) so the
            // remove button below stays a plain sibling and content is
            // trivially inspectable. At the cap .composeWrap.maxed dims only
            // the choosers' + (.chordAdd), which these slots never carry.
            var tok = document.createElement('button'); tok.type = 'button'; tok.className = 'suggChip';
            var nameSpan = document.createElement('span'); nameSpan.className = 'scName'; nameSpan.textContent = dispChordName(c);
            tok.appendChild(nameSpan);
            if (rn) { var rnSpan = document.createElement('span'); rnSpan.className = 'scRn'; rnSpan.textContent = rn; tok.appendChild(rnSpan); }
            tok.onclick = function () { packPlayChord(c); };
            slot.appendChild(tok);
          } else {
            var d = packDiagram(c, 'small', dispChordName(c)); d.onclick = function () { packPlayChord(c); };
            slot.appendChild(d);
            // interval relative to the key — think I IV V, not shapes
            if (rn) { var lbl = document.createElement('span'); lbl.className = 'rn'; lbl.textContent = rn; slot.appendChild(lbl); }
          }
          // S-PROG-REORDER (prototype, operator directive 2026-07-10): the slot
          // is draggable to reorder - see wireSlotDrag below the render loop.
          wireSlotDrag(slot, i);
          var rm = document.createElement('button'); rm.className = 'rm'; rm.textContent = '×';
          // S-SLOTX: movement-cancelled (composeWireTap, not a raw onclick) so a
          // scroll-grab on this horizontal filmstrip can't remove a chord.
          // Unchanged by S-PROG-WRAP - the remover works identically in both
          // full and compact mode.
          composeWireTap(rm, function () {
            // S-DELETE-UNDO (operator UAT 2026-07-10): the first tap ARMS the
            // remover (red, 1.6s auto-disarm) - protection against accidental
            // deletes while tapping through chords to hear them; the second
            // tap deletes and pushes onto the bounded remove-undo stack.
            if (armedRm !== rm) { armRm(rm); return; }
            disarmRm();
            // A3: Clear-undo + stale toast invalidate as before; the remove-undo
            // stack deliberately SURVIVES a remove - it IS the remove trail.
            invalidateClearUndo(true);
            pushRemoveUndo(progression[i], i);
            progression.splice(i, 1);
            var kc = reinferKey();
            renderProg(); renderSuggest(); renderKey();
            if (kc && el.keyRoots) { renderKeyView(); buildGrid(); }
          });
          slot.appendChild(rm);
          el.prog.appendChild(slot);
        });
      }
      renderSuggest();
      renderSongTray(); // M-13: the tray's visibility + add-control track the progression
    }

    // ---- M-13 SONG BUILDER: assemble progressions into a multi-section song ----
    // M-13 g2: the section buffer now SURVIVES a reload. Additive namespaced key
    // (songbook.builderBuffer.v1) - already covered by backup.js's OWNED_PREFIXES
    // ('songbook.' prefix), so no SCHEMA_VERSION bump. Defensive load (bad/foreign
    // JSON -> empty buffer, never a boot crash); buildSongFromSections already
    // tolerates a malformed {label, seq} shape per-section, so a half-corrupt
    // buffer degrades gracefully instead of losing the whole thing. The tray
    // (renderSongTray) shows only when a progression exists OR the buffer is
    // non-empty - never dead chrome on an empty canvas.
    var BUILDER_BUFFER_KEY = prefix + ".builderBuffer.v1";
    function loadSongSections() {
      try {
        var r = localStorage.getItem(BUILDER_BUFFER_KEY);
        if (!r) return [];
        var arr = JSON.parse(r);
        if (!Array.isArray(arr)) return [];
        // Keep only well-shaped entries - a hand-edited or partially-corrupt
        // key degrades to dropping the bad rows, not the whole buffer.
        // Operator UAT 2026-07-17 ("don't name things Progression - it poisons
        // the well"): normalize the legacy pre-fix buffer label at load, same
        // mapping sectionsFromSheet applies to saved sheets - the song context
        // only ever speaks the standard section vocabulary.
        return arr.filter(function (s) {
          return s && typeof s.label === 'string' && Array.isArray(s.seq);
        }).map(function (s) {
          return s.label === 'Progression' ? Object.assign({}, s, { label: 'Verse' }) : s;
        });
      } catch (e) { return []; }
    }
    function saveSongSections() { return safeSet(BUILDER_BUFFER_KEY, JSON.stringify(songSections)); }
    var songSections = loadSongSections();
    // What a song needs besides its sections: style, key and tempo. Nothing here
    // is ever required - a null means "not chosen", and the default fills in.
    // `keyed` = the player picked the key, so a new style must not move it.
    var BUILDER_RECIPE_KEY = prefix + ".builderRecipe.v1";
    function blankRecipe() { return { style: null, root: null, mode: null, bpm: null, keyed: false }; }
    function loadRecipe() {
      var o = blankRecipe();
      try {
        var v = JSON.parse(localStorage.getItem(BUILDER_RECIPE_KEY) || 'null') || {};
        if (RECIPES.byId(v.style)) o.style = v.style;
        if (ROOTS.indexOf(v.root) >= 0 && MODES[canonMode(v.mode)]) { o.root = v.root; o.mode = v.mode; o.keyed = !!v.keyed; }
        if (v.bpm >= 40 && v.bpm <= 220) o.bpm = Math.round(v.bpm);
      } catch (e) { /* defaults */ }
      return o;
    }
    var songRecipe = loadRecipe();
    function saveRecipe() { return safeSet(BUILDER_RECIPE_KEY, JSON.stringify(songRecipe)); }
    // Saving a song ends its draft: sections, link to the saved song, and recipe.
    function clearDraft() {
      songSections = []; disarmRm(); saveSongSections();
      builderSourceId = null; saveBuilderSource();
      songRecipe = blankRecipe(); saveRecipe();
      forgetPast();
    }
    // Undo, a waiting chord change and the band's place all belong to one song.
    function forgetPast() { songPast = []; stripBack = null; songTurn = null; clearTimeout(songRetune); }
    // S-SECTION-EDIT (operator UAT 2026-07-17): which buffered section is being
    // refined in the builder right now (index into songSections), or null. Set
    // by editSection() when its ✎ is tapped; consumed by addSongSection() to
    // UPDATE that section in place instead of appending a duplicate; cleared on
    // any Clear (clearProgression) so an abandoned edit never silently
    // overwrites a section later. Session-local (not persisted) - a refine is a
    // live intent, not saved state.
    var editingSectionIdx = null;
    // S-SONG-MODE (docs/SONG-MODE-DESIGN.md): Compose is two full-screen views
    // behind one top-level toggle - 'chords' (the progression editor: strip +
    // picker) and 'song' (the arrangement canvas: section cards + proven
    // templates + Save song). The M-13 tray used to squeeze the whole builder
    // into the FIXED composeTop; every added section starved the chord picker's
    // scroll area (the "two sections and I'm stuck" operator report). One
    // altitude on screen at a time. Additive key; invalid stored values fall
    // back to 'chords' (the muscle-memory default).
    // S-COMPOSE-CALM (operator interview 2026-07-19, B+ shape): Compose ALWAYS
    // lands in Chords - the Song canvas is a transient on-demand editor
    // (entered via Save > grow/add, Library > continue building), never a
    // persisted landing. The old <prefix>.composeMode.v1 key is abandoned
    // (readers were defensive; additive removal, no schema bump).
    var composeMode = 'chords';
    // The guided loop: a Song-mode template fill (or "Build the chords") drops
    // into Chords mode to edit; the next "Add to song" returns to the canvas.
    // Manual toggle taps clear the flag - the user taking the wheel wins.
    var returnToSong = false;
    // S-SONG-MODE Phase B: when a draft was loaded FROM a saved song
    // ("Continue building"), Save song UPDATES that song in place instead of
    // creating a copy (the saveProgression update-in-place precedent: no new
    // record, no name prompt). Persisted alongside the buffer so a reload
    // keeps the link; ignored (nulled) when the buffer itself is empty - a
    // stale link must never make a brand-new draft overwrite an old song.
    var BUILDER_SOURCE_KEY = prefix + ".builderSource.v1";
    var builderSourceId = null;
    try { builderSourceId = songSections.length ? (localStorage.getItem(BUILDER_SOURCE_KEY) || null) : null; } catch (e) { /* fresh */ }
    function saveBuilderSource() {
      return builderSourceId ? safeSet(BUILDER_SOURCE_KEY, builderSourceId)
        : (function () { try { localStorage.removeItem(BUILDER_SOURCE_KEY); } catch (e) {} return true; })();
    }
    var navSongOpen = false;
    function rawSetMode(m) {
      composeMode = m;
      stopSectPlay(); // a section preview must not keep sounding under the other view
      renderSongTray();
    }
    function setComposeMode(m) {
      if (m !== 'chords' && m !== 'song') return; // unknown values never wedge the screen
      if (m === composeMode) return;
      // S-COMPOSE-CALM: the canvas is a history layer. Entering registers it so
      // hardware/gesture Back leaves the canvas; ANY programmatic exit routes
      // through NavHistory.dismiss() so the layer unwinds in step (the
      // openSaveNameRow overlay contract). No NavHistory (Node stubs) = raw.
      if (m === 'song') {
        rawSetMode('song');
        pinKeyToDraft(); // UAT 2026-07-20: entering the canvas pins the home key so the chip + new-section building agree with the suggestions
        if (window.NavHistory && !navSongOpen) {
          navSongOpen = true;
          window.NavHistory.open('songCanvas', function () { navSongOpen = false; rawSetMode('chords'); });
        }
        return;
      }
      if (navSongOpen && window.NavHistory) {
        // Programmatic exit (post-save flows, the canvas X mid-chain): switch
        // the view NOW and leave our history entry in place. Popping it here
        // is unsafe both ways - a synchronous dismiss can be swallowed by
        // NavHistory's in-flight guard (canvas stuck open), and a deferred one
        // can pop a layer that opened in between (observed: it closed the
        // practice screen the save had just navigated to). The stale entry
        // costs at most one visually-empty Back press; its closeFn is
        // idempotent so that press is harmless.
        rawSetMode('chords');
        return;
      }
      rawSetMode('chords');
    }
    // Section preview: strum the section's chords in sequence through the SAME
    // pack path a chord tap uses (packs/voicings resolve identically). A fixed
    // comfortable gap beats silence; the tempo-aware full-song play-through is
    // Phase B (SONG-MODE-DESIGN.md).
    var sectPlayTimers = [];
    var sectTurn = 0;
    function stopSectPlay() { sectTurn++; sectPlayTimers.forEach(clearTimeout); sectPlayTimers = []; }
    function playSection(seq) {
      stopSectPlay();
      var turn = sectTurn;
      function run() {
        if (turn !== sectTurn) return; // stopped, or another section took over
        (seq || []).forEach(function (c, i) {
          sectPlayTimers.push(setTimeout(function () { packPlayChord(c); }, i * 650));
        });
      }
      if (pack && pack.whenReady) pack.whenReady(run); else run();
    }
    // The tray is SELF-INJECTED into the progression box (like composeToast /
    // composeRow / the clear-undo banner) - not authored in play/index.html - so
    // the whole feature lives in this file. Built once, into el.prog.parentNode,
    // after the strip. Standard song-form vocabulary (matches catalog `sect`).
    // M-13 g1 section labels - the ONE vocabulary shared by the add-row <select>
    // and the template-suggestion label switcher below.
    // S-PROG-GUIDANCE: Pre-Chorus joins the section set - it's a first-class
    // section in the songwriting canon (the departure+build before the chorus),
    // and it gives the Pre-chorus lift (IV-V) template family a home surface.
    // Solo (operator UAT 2026-07-17): the home for lead/solo-line work built in
    // the Tracks Studio - conventionally sits after the bridge.
    var SONG_SECTIONS = ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Solo', 'Outro'];
    var songTrayEl = null, songTrayCueEl = null, songSectSelEl = null, songAddRowEl = null, songMapEl = null,
        songSectionsEl = null, songAssembleBtnEl = null,
        draftChipEl = null, draftRowEl = null, songNewBtnEl = null, progDraftChipEl = null, songCanvasDivEl = null,
        songSuggestEl = null, songSuggestLabelsEl = null, songSuggestChipsEl = null,
        // S-SONG-MODE chrome: the wrap (mode class host), the top-level toggle,
        // and the full-screen Song canvas the tray's builder pieces moved into.
        composeWrapEl = null,
        songSetupEl = null, songStyleSelEl = null, songKeySelEl = null, songTempoSelEl = null,
        songWriteBtnEl = null, songPlayBtnEl = null, songDockEl = null, songBoard = null,
        songMetaBtnEl = null, songMetaEl = null, songUndoBtnEl = null, songSoloBtnEl = null,
        composeSongEl = null, songCueEl = null, songBuildBtnEl = null, songCanvasTitleEl = null;
    // Which section the template chips seed (tappable switcher). Defaults to Verse
    // (the add-row default) - the musician switches to the section they need next.
    var suggestLabel = 'Verse';
    // S-PROG-GUIDANCE: romanText of the suggestion whose FEEL/WHEN/PROVEN
    // guidance panel is open (one at a time; null = all closed). Session-local
    // UI state - a reveal is a moment, not a preference.
    var suggestWhyOpen = null;
    function ensureSongTray() {
      if (songTrayEl) return true;
      if (!el.prog || !el.prog.parentNode) return false;
      // S-SONG-MODE: three pieces of chrome, built once.
      //   1. The mode toggle (Chords | Song) at the very top of .composeWrap.
      //   2. The slim Chords-mode tray (cue + capture row) inside the progBox.
      //   3. The full-screen Song canvas (cards + templates + Save song),
      //      appended to .composeWrap so it can own the whole viewport.
      // closest() is browser-only (the Node test stub has no traversal) - fall
      // back to el.prog.parentNode there; every piece still builds + wires, the
      // stub just hosts them flat.
      composeWrapEl = (el.prog.closest ? el.prog.closest('.composeWrap') : null) || el.prog.parentNode;
      songTrayEl = document.createElement('div'); songTrayEl.id = 'songTray'; songTrayEl.className = 'songTray'; songTrayEl.hidden = true;
      // UAT: ONE chrome-tier cue line (the quiet S-POSTPROG-CUE grammar, never a
      // modal) that names the next move contextually - drives assembly confidence.
      songTrayCueEl = document.createElement('p'); songTrayCueEl.id = 'songTrayCue'; songTrayCueEl.className = 'songTrayCue'; songTrayCueEl.hidden = true;
      songAddRowEl = document.createElement('div'); songAddRowEl.id = 'songAdd'; songAddRowEl.className = 'songAdd';
      songSectSelEl = document.createElement('select'); songSectSelEl.id = 'songSectSel'; songSectSelEl.className = 'songSectSel';
      songSectSelEl.setAttribute('aria-label', 'Section label');
      SONG_SECTIONS.forEach(function (lbl) {
        var o = document.createElement('option'); o.value = lbl; o.textContent = lbl;
        if (lbl === 'Verse') o.selected = true; // the most common opening section
        songSectSelEl.appendChild(o);
      });
      var addBtn = document.createElement('button');
      // copy-coach: the button names the OUTCOME (it goes into your song), not
      // the mechanism ("Add section" said what the code does).
      addBtn.type = 'button'; addBtn.id = 'songAddBtn'; addBtn.className = 'btn ghost songAddBtn'; addBtn.textContent = 'Add to song';
      addBtn.onclick = function () { addSongSection(); };
      songAddRowEl.appendChild(songSectSelEl); songAddRowEl.appendChild(addBtn);
      // #262 (operator UAT): the SONG MAP - the draft's section list, tappable,
      // living on the CHORDS surface. The friction was the Song<->Chords
      // round-trip just to see the structure or jump into a section's chords;
      // each chip routes through editSection (the #261 in-place-edit path), so
      // "design a chord and place it into a section" never leaves this screen.
      songMapEl = document.createElement('div'); songMapEl.id = 'songMap'; songMapEl.className = 'songMap';
      songMapEl.setAttribute('role', 'group'); songMapEl.setAttribute('aria-label', 'Song sections - tap to edit');
      songMapEl.hidden = true;
      songTrayEl.appendChild(songTrayCueEl); songTrayEl.appendChild(songMapEl); songTrayEl.appendChild(songAddRowEl);
      el.prog.parentNode.appendChild(songTrayEl); // end of the progression box, below the strip + cue slot
      // UAT r6 (operator 2026-07-19, post-F8: "if there's active song being
      // edited, show name linked to open"): a parked draft was INVISIBLE from
      // the jam surface until a Save-sheet door. The chip is STATUS + LINK
      // only (names the song, one tap to the canvas) - the one deliberate,
      // operator-directed exception to the B+ zero-ambient-chrome contract.
      draftChipEl = document.createElement('button');
      draftChipEl.type = 'button'; draftChipEl.id = 'draftChip'; draftChipEl.className = 'draftChip'; draftChipEl.hidden = true;
      composeWireTap(draftChipEl, function () { setComposeMode('song'); });
      draftRowEl = document.createElement('div'); draftRowEl.className = 'draftRow'; draftRowEl.hidden = true;
      draftRowEl.appendChild(draftChipEl); draftRowEl.appendChild(newSongBtn('draftNewBtn', 'New song'));
      el.prog.parentNode.appendChild(draftRowEl);
      // Operator UAT 2026-07-20 ("also show draft message for progressions...
      // immediately after save"): the progression-side counterpart to the song
      // draft chip. A saved progression had NO persistent "which draft am I on"
      // indicator - only a transient Saved/Updated toast - so the sense that
      // work was saved appeared to arrive one save late. This chip shows the
      // saved name the moment savedComposeId is set (first save) and stays while
      // that saved progression is being edited. STATUS + LINK only (tap opens it
      // in the Library), same B+ exception the song draft chip is.
      progDraftChipEl = document.createElement('button');
      progDraftChipEl.type = 'button'; progDraftChipEl.id = 'progDraftChip'; progDraftChipEl.className = 'draftChip'; progDraftChipEl.hidden = true;
      composeWireTap(progDraftChipEl, function () {
        if (savedComposeId == null || typeof customById !== 'function' || !customById(savedComposeId)) return;
        pendingHighlightId = savedComposeId; // scroll-to + flash the row, same as post-save
        switchTab('library'); renderSongs();
      });
      el.prog.parentNode.appendChild(progDraftChipEl);
      // --- the mode toggle: screen-level chrome, always visible, top of the wrap.
      // Distinct from the chord list's .chordSeg by SCALE and POSITION (bigger,
      // full-width, above everything) - and the two are never on screen together
      // anyway (Song mode hides the chord list wholesale).
      // S-COMPOSE-CALM: the ambient Chords|Song toggle is RETIRED - the jam
      // surface carries zero song chrome. The canvas is entered on demand
      // (Save sheet / Library) and closed via its own X or hardware Back.
      // --- the Song canvas: the arrangement altitude, full screen when active.
      composeSongEl = document.createElement('div'); composeSongEl.id = 'composeSong'; composeSongEl.className = 'composeSong';
      // S-COMPOSE-CALM slice 2: the P5 pull-cue slot sits at the canvas top -
      // rendered by renderPulljamCue (one-shot notable, session-gated).
      var pulljamSlotEl = document.createElement('div');
      pulljamSlotEl.className = 'notableSlot'; pulljamSlotEl.id = 'pulljamSlot';
      composeSongEl.appendChild(pulljamSlotEl);
      // S-COMPOSE-CALM: the canvas's own dismiss - top-right X, 44px floor.
      var songCloseEl = document.createElement('button');
      songCloseEl.type = 'button'; songCloseEl.id = 'songCanvasClose'; songCloseEl.className = 'songCanvasClose';
      songCloseEl.setAttribute('aria-label', 'Close the song canvas');
      songCloseEl.innerHTML = CLOSE_SVG;
      composeWireTap(songCloseEl, function () { returnToSong = false; setComposeMode('chords'); });
      // Which song this is, and its style, key and tempo. Tap to change those.
      songMetaBtnEl = document.createElement('button'); songMetaBtnEl.type = 'button'; songMetaBtnEl.id = 'songMetaBtn'; songMetaBtnEl.className = 'songMetaBtn';
      songCanvasTitleEl = document.createElement('span');
      songCanvasTitleEl.id = 'songCanvasTitle'; songCanvasTitleEl.className = 'songCanvasTitle'; songCanvasTitleEl.hidden = true;
      songMetaEl = document.createElement('span'); songMetaEl.className = 'songMeta';
      songMetaBtnEl.appendChild(songCanvasTitleEl); songMetaBtnEl.appendChild(songMetaEl);
      composeWireTap(songMetaBtnEl, function () { songSetupOpen = !songSetupOpen; paintSongHead(); });
      var songHeadEl = document.createElement('div'); songHeadEl.className = 'songHead';
      songCueEl = document.createElement('p'); songCueEl.className = 'songTrayCue songCue';
      songSectionsEl = document.createElement('div'); songSectionsEl.id = 'songSections'; songSectionsEl.className = 'songSections';
      songBoard = BOARD.mount({
        run: songSectionsEl, sheets: composeWrapEl,
        sections: function () { return songSections; }, shown: function () { return composeMode === 'song'; },
        edit: changeSong, key: suggestKey, genre: function () { return songStyle().band; }, score: songScore,
        desk: function () { return !!(global.Desk && global.Desk.on()); },
        name: function (c) { var k = suggestKey(); return dispChordNameInKey(c, k.root, k.mode); },
        roman: songRoman, picture: songPicture, strum: packPlayChord, live: songLive,
        play: playFrom, loop: loopSection, swap: swapSection, builder: editSection, add: showSuggest,
        mixer: global.BandUI ? global.BandUI.mixer : null, tap: composeWireTap, say: function (t) { showToast(t, 'warn'); },
        arm: function (b) { if (armedRm === b) { disarmRm(); return true; } armRm(b); return false; },
        icons: { play: PLAY_SVG, close: CLOSE_SVG }
      });
      // M-13 g1: template-suggestion panel (shells built once, filled per render
      // by renderSongSuggest). In Song mode it is the "add the next section"
      // surface, so it renders whenever the canvas does - proven options with
      // room to breathe instead of squeezing above the chord picker.
      songSuggestEl = document.createElement('div'); songSuggestEl.id = 'songSuggest'; songSuggestEl.className = 'songSuggest'; songSuggestEl.hidden = true;
      songSuggestLabelsEl = document.createElement('div'); songSuggestLabelsEl.className = 'chordSeg songSuggestLabels';
      songSuggestChipsEl = document.createElement('div'); songSuggestChipsEl.className = 'songSuggestChips';
      songSuggestEl.appendChild(songSuggestLabelsEl); songSuggestEl.appendChild(songSuggestChipsEl);
      // The guided loop's empty-handed entry: build the next section's chords
      // yourself. Same round trip as a template fill, minus the fill.
      songBuildBtnEl = document.createElement('button');
      songBuildBtnEl.type = 'button'; songBuildBtnEl.id = 'songBuildBtn'; songBuildBtnEl.className = 'btn ghost songBuildBtn'; songBuildBtnEl.textContent = 'Build the chords';
      composeWireTap(songBuildBtnEl, function () {
        setComposeMode('chords');
        // UAT-2 (2026-07-16): this path's intent is unambiguous - a NEW section -
        // so it starts from a clean strip instead of appending onto the last
        // section's leftover chords. Routed through clearProgression (the same
        // guarded snapshot -> Undo-banner path as the Clear button), so it is
        // reversible; a Chords-mode capture still keeps the progression (A3 -
        // the chorus is usually the verse, edited).
        clearProgression();
        pinKeyToDraft(); // UAT r5 F2: the next section builds in the SONG's key
        returnToSong = true; // programmatic switch keeps the loop; toggle taps clear it
      });
      songAssembleBtnEl = document.createElement('button');
      // copy-coach: "Assemble" was builder jargon; the outcome is a saved song.
      songAssembleBtnEl.type = 'button'; songAssembleBtnEl.id = 'songAssembleBtn'; songAssembleBtnEl.className = 'btn ghost songAssembleBtn';
      songAssembleBtnEl.textContent = 'Save'; songAssembleBtnEl.hidden = true;
      songAssembleBtnEl.onclick = function () { assembleSong(); };
      songSetupEl = document.createElement('div'); songSetupEl.className = 'songSetup';
      songStyleSelEl = styleSelect('songStyleSel');
      songKeySelEl = songSelect('songKeySel', 'Key', function (v) { var k = v.split('|'); setSongKey(k[0], k[1]); });
      SONG_KEY_MODES.forEach(function (m) {
        var g = document.createElement('optgroup'); g.label = m;
        ROOTS.forEach(function (rt) {
          var o = document.createElement('option'); o.value = rt + '|' + m.toLowerCase();
          o.textContent = tonicName(rt, m) + ' ' + m.toLowerCase();
          g.appendChild(o);
        });
        songKeySelEl.appendChild(g);
      });
      songTempoSelEl = songSelect('songTempoSel', 'Tempo', function (v) { changeSong('Now at ' + v + ' bpm.', function () { songRecipe.bpm = +v; }); });
      songSetupEl.appendChild(songStyleSelEl); songSetupEl.appendChild(songKeySelEl); songSetupEl.appendChild(songTempoSelEl);
      songWriteBtnEl = document.createElement('button');
      songWriteBtnEl.type = 'button'; songWriteBtnEl.id = 'songWriteBtn';
      composeWireTap(songWriteBtnEl, writeSong);
      songPlayBtnEl = document.createElement('button');
      songPlayBtnEl.type = 'button'; songPlayBtnEl.id = 'songPlayBtn'; songPlayBtnEl.className = 'btn red songAssembleBtn';
      songPlayBtnEl.textContent = 'Play song';
      composeWireTap(songPlayBtnEl, playSong);
      songDockEl = document.createElement('div'); songDockEl.className = 'songDock'; songDockEl.hidden = true;
      songUndoBtnEl = document.createElement('button');
      songUndoBtnEl.type = 'button'; songUndoBtnEl.id = 'songUndoBtn'; songUndoBtnEl.className = 'btn ghost'; songUndoBtnEl.textContent = 'Undo';
      composeWireTap(songUndoBtnEl, undoSong);
      songSoloBtnEl = document.createElement('button');
      songSoloBtnEl.type = 'button'; songSoloBtnEl.id = 'songSoloBtn'; songSoloBtnEl.className = 'btn ghost'; songSoloBtnEl.textContent = 'Solo';
      songSoloBtnEl.setAttribute('aria-label', 'Solo over this song on the fretboard');
      composeWireTap(songSoloBtnEl, soloSong);
      songDockEl.appendChild(songUndoBtnEl); songDockEl.appendChild(songPlayBtnEl); songDockEl.appendChild(songSoloBtnEl);
      songHeadEl.appendChild(songCloseEl); songHeadEl.appendChild(songMetaBtnEl); songHeadEl.appendChild(songNewBtnEl = newSongBtn('songNewBtn', 'New')); songHeadEl.appendChild(songAssembleBtnEl);
      var songTopEl = document.createElement('div'); songTopEl.className = 'songTop';
      songTopEl.appendChild(songHeadEl); songTopEl.appendChild(songSetupEl); songTopEl.appendChild(songBoard.now);
      composeSongEl.appendChild(songTopEl);
      composeSongEl.appendChild(songCueEl);
      // Above the board: below it, a phone shows it only after a scroll.
      composeSongEl.appendChild(songWriteBtnEl);
      composeSongEl.appendChild(songBoard.row);
      composeSongEl.appendChild(songBoard.panel);
      // Operator UAT 2026-07-20 ("horiz divider needed"): the section cards
      // ran straight into the add-a-section templates below with no break. A
      // labeled hairline splits "your song so far" from "add the next section"
      // - the app's own group-boundary grammar (cf. the in-key barrier). Shown
      // only when sections exist above it (renderSongTray toggles `hidden`).
      songCanvasDivEl = document.createElement('div');
      songCanvasDivEl.id = 'songCanvasDiv'; songCanvasDivEl.className = 'songCanvasDiv'; songCanvasDivEl.hidden = true;
      var songCanvasDivLbl = document.createElement('span');
      songCanvasDivLbl.className = 'songCanvasDivLbl'; songCanvasDivLbl.textContent = 'Add a section';
      songCanvasDivEl.appendChild(songCanvasDivLbl);
      composeSongEl.appendChild(songCanvasDivEl);
      composeSongEl.appendChild(songSuggestEl);
      composeSongEl.appendChild(songBuildBtnEl);
      composeSongEl.appendChild(songDockEl);
      composeWrapEl.appendChild(composeSongEl);
      return true;
    }
    // The realization key for template chips: the live Compose songKey when one is
    // set, else the key the buffered sections establish (deriveProgressionKey does
    // exactly this fallback). Post-Clear the inferred key is nulled, so the SONG's
    // own key (the verse the musician already wrote) is what the chips realize in.
    function suggestKey() {
      // The draft's own key leads once the player or "Write a song" has set it.
      if (songRecipe.root) return { root: songRecipe.root, mode: songRecipe.mode };
      // A key the user actually PINNED (explicit pick, or pinKeyToDraft on canvas
      // entry) wins. Otherwise the HOME key (first section) anchors it - NOT the
      // whole-song concat that averaged mixed-key sections into a muddy key
      // (operator UAT 2026-07-20, see songHomeKey). An empty canvas takes the
      // style's own key, so a proven starter is always one tap away.
      if (songKey.root && !songKey.defaulted) return { root: songKey.root, mode: songKey.mode.toLowerCase() };
      var home = songHomeKey();
      if (home) return { root: home.root, mode: home.mode };
      return RECIPES.home(songStyle());
    }
    /* ---- the song's recipe: style, key, tempo, and a whole song in one tap ---- */
    var SONG_KEY_MODES = ['Major', 'Minor', 'Dorian', 'Mixolydian', 'Blues'];
    function songStyle() { return RECIPES.byId(songRecipe.style) || RECIPES.STYLES[0]; }
    function songBpm() { return songRecipe.bpm || songStyle().bpm; }
    function tonicName(root, mode) { var C = global.Circle; return C && C.preferredTonicName ? C.preferredTonicName(root, mode.toLowerCase()) : root; }
    function songSelect(id, name, onPick) {
      var sel = document.createElement('select'); sel.id = id; sel.className = 'songSectSel';
      sel.setAttribute('aria-label', name);
      sel.onchange = function () { onPick(sel.value); };
      return sel;
    }
    function fillSelect(sel, values, text, now) {
      sel.innerHTML = '';
      values.forEach(function (v) {
        var o = document.createElement('option'); o.value = String(v); o.textContent = text(v);
        if (v === now) o.selected = true;
        sel.appendChild(o);
      });
      sel.value = String(now);
    }
    function styleSelect(id) {
      var sel = songSelect(id, 'Style', setSongStyle);
      fillSelect(sel, RECIPES.STYLES.map(function (x) { return x.id; }), function (v) { return RECIPES.byId(v).name; }, songStyle().id);
      return sel;
    }
    // Every change to the song goes through here, so Undo always knows the way
    // back. `msg` is said with an Undo beside it, null for a change you can see.
    var songPast = [], stripBack = null, songSetupOpen = false;
    function songShot() { return JSON.stringify([songSections, songRecipe, builderSourceId]); }
    function changeSong(msg, fn) {
      var was = songShot(), had = songSections.length, depth = songPast.length;
      rememberPlace(); songBoard.keep();
      fn();
      if (songShot() === was) { renderSongTray(); return; }
      songPast.push(was); if (songPast.length > 40) songPast.shift();
      settleSong();
      if (msg && (had || songSections.length)) showToast(msg, false, { label: 'Undo', fn: function () { songPast.length = Math.min(depth, songPast.length); backTo(was); } });
    }
    function backTo(shot) {
      var old = JSON.parse(shot);
      rememberPlace();
      songSections = old[0]; songRecipe = old[1]; builderSourceId = old[2]; saveBuilderSource();
      settleSong();
      // Back before the wand took the chords in the strip: they go back in it.
      if (stripBack && stripBack.was === shot && !progression.length) {
        restoreStrip(stripBack.snap);
        if (!songSections.length) setComposeMode('chords');
      }
    }
    // Put this song away and start the next one, in one tap. Nothing is lost: a song
    // not saved yet is saved under a plain name, and one that would not come back
    // from its sheet as it was is kept as a second song.
    function newSong() {
      if (!songSections.length) return;
      var inSong = composeMode === 'song', e = editingSectionIdx, loose = !inSong && progression.length && e == null;
      stopSectPlay();
      if (e != null && songSections[e] && progression.length) { // chords changed in the strip belong to their section
        var was = songSections[e], same = was.seq.join(' ') === progression.join(' ');
        songSections[e] = Object.assign({}, was, { label: (songSectSelEl && songSectSelEl.value) || was.label, seq: progression.slice() });
        if (!same) { delete songSections[e].lens; delete songSections[e].from; delete songSections[e].was; }
      }
      var src = builderSourceId != null ? customById(builderSourceId) : null, made = songRecord(), kept = src;
      var sig = function (list) { return JSON.stringify(list.map(function (x) { return [x.label, x.seq, x.words, RECIPES.beatsOf(x), RECIPES.timesOf(x), RECIPES.lensOf(x)]; })); };
      if (src && savesItself()) kept = updateCustomItem(src.id, made, { quiet: true });
      else if (!src || sig(songParts(src)) !== sig(songSections) || (made.bpm && src.bpm && made.bpm !== src.bpm)) {
        var base = src ? src.t : made.key ? 'Song in ' + made.key : 'My song', name = base, n = 2;
        var taken = function (t) { return customSongs.some(function (c) { return c.t === t; }); };
        while (taken(name)) name = base + ' ' + n++;
        kept = createCustomItem(Object.assign({ title: name }, made), { quiet: true });
        if (kept) { recordComp('comp-song-form'); recordComp('comp-progressions'); recordRepertoire(); }
      }
      if (!kept) { showToast(SAVE_FAIL_MSG, 'warn'); return; }
      var back = JSON.stringify([songSections, songRecipe, kept.id]), np = nowTrack(), msg = 'Saved ' + kept.t + ' in Songs.';
      if (np && !np.paused && togglePlayCb) togglePlayCb();
      clearDraft();
      returnToSong = false; wandOn = false;
      if (loose) clearProgression(msg + ' Strip cleared - Undo to get those chords back.');
      else if (e != null) { clearProgression(); hideClearUndoBanner(); }
      settleSong();
      if (!loose) showToast(msg, false, { label: 'Undo', fn: function () { if (!songSections.length) { backTo(back); setComposeMode('song'); } } });
    }
    function undoSong() { if (songPast.length) backTo(songPast.pop()); }
    function settleSong() {
      stopSectPlay(); disarmRm(); saveSongSections(); saveRecipe();
      editingSectionIdx = null;
      // With no sections left there are no controls for the band here, so it pauses.
      var np = songSections.length ? null : nowTrack();
      if (np && !np.paused && togglePlayCb) togglePlayCb();
      // A song emptied of its sections lets go of the one it came from.
      if (!songSections.length && builderSourceId) { builderSourceId = null; saveBuilderSource(); }
      keepSaved(); pinKeyToDraft(); renderSongTray(); renderSuggest();
      clearTimeout(songRetune); songRetune = setTimeout(retune, 350);
    }
    // A saved song saves itself as it changes, its words with it. One whose sheet
    // does not come back exactly as it was waits until someone taps Save.
    function savesItself() {
      var s = builderSourceId != null ? customById(builderSourceId) : null;
      return !!s && JSON.stringify(buildSongFromSections(songParts(s)).sheet) === JSON.stringify(s.sheet);
    }
    function keepSaved() {
      if (songSections.length && savesItself() && updateCustomItem(builderSourceId, songRecord(), { quiet: true }) === false) showToast(SAVE_FAIL_MSG, 'warn');
    }
    // A section brought in from the chord strip: saved, and the band follows.
    function sectionsChanged() {
      if (songPast.length > 40) songPast.shift();
      saveSongSections(); keepSaved();
      clearTimeout(songRetune); songRetune = setTimeout(retune, 350);
    }
    function setSongStyle(id) {
      var style = RECIPES.byId(id);
      if (!style) return;
      var kept = songSections.some(function (s) { return !s.from; });
      changeSong('Now in a ' + style.name + ' style.' + (kept ? ' The chords you picked stay.' : ''), function () {
        songRecipe.style = id;
        // A song the app wrote moves to the new style's home key. One the player
        // wrote any of, or chose the key for, stays put.
        if (songRecipe.root && !songRecipe.keyed && songSections.every(function (s) { return s.from; })) {
          var h = RECIPES.home(style); songRecipe.root = h.root; songRecipe.mode = h.mode;
        }
        songSections = RECIPES.rewrite(style, suggestKey(), songSections);
      });
    }
    function setSongKey(root, mode) {
      var was = suggestKey(), up = (ROOTS.indexOf(root) - ROOTS.indexOf(was.root) + 12) % 12;
      changeSong('Now in ' + tonicName(root, mode) + ' ' + mode + '.', function () {
        songRecipe.root = root; songRecipe.mode = mode; songRecipe.keyed = true;
        songSections = songSections.map(function (s) {
          if (s.from) return Object.assign({}, s, { seq: s.seq.map(function (c) { return tpose(c, up); }) });
          // Always worked out from the chords as the player wrote them (`was`), so
          // major to minor and back is the same song.
          var src = s.was && Array.isArray(s.was.seq) ? s.was : { seq: s.seq, root: was.root, mode: was.mode };
          var by = (ROOTS.indexOf(root) - ROOTS.indexOf(src.root) + 12) % 12, seq = src.seq.map(function (c) { return tpose(c, by); });
          var out = Object.assign({}, s, { seq: seq });
          delete out.was;
          if (mode === src.mode) return out;
          // Major to minor moves the plain chords to the same degree. A chord with
          // more to it (sus4, add9, 6) was a choice, so it only changes key.
          var moved = convertProgressionQualities(seq, mode, root, src.mode);
          out.seq = seq.map(function (c, i) { return /^[A-G]#?(m|7|m7|maj7)?$/.test(c) ? moved[i] : c; });
          out.was = src;
          return out;
        });
        if (mode !== was.mode) songSections = RECIPES.rewrite(songStyle(), { root: root, mode: mode }, songSections);
      });
    }
    // Every section the style's song form still lacks, in the song's key. What
    // the player already wrote stays, and comes back where the form repeats it.
    function writeSong() {
      var fresh = !songSections.length, style = songStyle(), key = suggestKey();
      changeSong(fresh ? 'Wrote a ' + style.name + ' song. Tap any chords to change them.' : 'Finished your song.', function () {
        songRecipe.style = style.id; songRecipe.root = key.root; songRecipe.mode = key.mode;
        songSections = RECIPES.finish(style, key, songSections);
      });
    }
    // The wand on the Chords screen: the chords in the strip become a section, the
    // app writes every other one around it, and the song opens. Undo takes back
    // what was written and keeps the player's own.
    var WAND = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3.5 20.5 14 10M17 3v5M14.5 5.5h5M20 12v3M18.5 13.5h3M8.5 3.5v3M7 5h3"/></svg>';
    var wandOn = false;
    function newSongBtn(id, text) {
      var b = document.createElement('button');
      b.type = 'button'; b.id = id; b.className = 'btn ghost songNewBtn'; b.textContent = text;
      b.setAttribute('aria-label', 'New song. This one stays in Songs');
      composeWireTap(b, newSong);
      return b;
    }
    function songLeft() { return RECIPES.rest(songStyle(), songSections.map(function (x) { return x.label; })); }
    function wandSong() {
      if (!progression.length) { wandOn = true; wandWrite(); return; }
      if (editingSectionIdx == null && !returnToSong && songSectSelEl) {
        var have = songSections.map(function (x) { return x.label; });
        songSectSelEl.value = have.length ? songLeft().filter(function (l) { return have.indexOf(l) < 0; })[0] || 'Verse' : 'Verse';
      }
      wandOn = true;
      addSongSection();
    }
    function wandWrite() {
      if (!wandOn) return;
      wandOn = false;
      // One Undo, the song's own. It keeps the strip for the way back.
      if (clearUndoSnapshot) { stripBack = { was: songPast[songPast.length - 1], snap: clearUndoSnapshot }; hideClearUndoBanner(); }
      setComposeMode('song');
      writeSong();
    }
    // The player's own song as a track the built-in band can play, or null.
    function ownBand(f) {
      if (!global.BandUI || !global.BandUI.own || !f.key) return null;
      var style = RECIPES.forGenre(f.genre) || RECIPES.STYLES[0];
      var t = global.BandUI.own({ id: f.id, title: f.title, key: f.key, mode: String(f.mode || 'major').toLowerCase(), bpm: f.bpm || style.bpm, genre: style.band,
        sections: f.sections.map(function (s) { return { label: s.label, seq: s.seq, lens: RECIPES.lensOf(s), times: RECIPES.timesOf(s) }; }) });
      if (t) t.genre = style.name;
      return t;
    }
    function loopBand(id, title, key, mode, seq) {
      return ownBand({ id: id, title: title, key: key, mode: mode, bpm: songBpm(), genre: songStyle().name, sections: [{ label: 'Verse', seq: seq }] });
    }
    function playOwn(t) {
      if (!t || !openStudioCb) return false;
      // Already up: the same button pauses and resumes it.
      if (getNowPlayingCb && (getNowPlayingCb() || {}).track === t.band && togglePlayCb) togglePlayCb();
      else openStudioCb(t, { startMini: true });
      return true;
    }
    function draftTrack() {
      var key = suggestKey(), src = builderSourceId != null ? customById(builderSourceId) : null;
      return ownBand({ id: builderSourceId || 'draft', title: src ? src.t : 'New song', key: key.root, mode: key.mode, bpm: songBpm(), genre: songStyle().name, sections: songSections });
    }
    // The song as the band has it: kept with the track, so an edit made while it
    // plays never moves the place in the song.
    var songPlan = { track: null, list: [] }, songTurn = null, songRetune = 0, songMade = { sig: '', track: null };
    function bandTrack() {
      var sig = songShot();
      if (songMade.sig !== sig) songMade = { sig: sig, track: songSections.length ? draftTrack() : null };
      return songMade.track;
    }
    function songScore() { var t = bandTrack(); return t ? t.score : null; }
    function nowTrack() {
      var np = getNowPlayingCb ? getNowPlayingCb() : null, t = np && np.track;
      return typeof t === 'string' && t.indexOf('band:my:' + (builderSourceId || 'draft') + ':') === 0 ? np : null;
    }
    function songLive() {
      var np = nowTrack(), band = np && global.BandUI && global.BandUI.now ? global.BandUI.now() : null;
      if (!band) return null;
      if (songPlan.track !== np.track) {
        var t = bandTrack();
        if (!t || t.band !== np.track) return null;
        songPlan = { track: np.track, list: BOARD.plan(songSections) };
      }
      return { transport: band.transport, plan: songPlan.list, playing: !np.paused };
    }
    function rememberPlace() {
      var l = songLive(), p = l && l.transport.position();
      if (!p || songTurn) return;
      var at = l.plan[p.inst.index % l.plan.length];
      songTurn = { section: at.section, i: songSections.indexOf(at.section), looping: !!p.looping };
    }
    function openSong(t, i, looping) {
      songTurn = null;
      songPlan = { track: t.band, list: BOARD.plan(songSections) };
      openStudioCb(t, { startMini: true, at: i ? BOARD.firstPlay(songSections, i) : 0, looping: !!looping });
    }
    // The band picks up a change a moment later, in the section it was playing.
    function retune() {
      var np = nowTrack(), t = bandTrack();
      if (np && !np.paused && t && t.band !== np.track) openSong(t, turnAt(), songTurn && songTurn.looping && !t.loop);
      else if (np && !np.paused) songTurn = null;
      if (songBoard) songBoard.wake();
    }
    function turnAt() {
      if (!songTurn) return 0;
      var i = songSections.indexOf(songTurn.section);
      return Math.max(0, Math.min(i >= 0 ? i : songTurn.i, songSections.length - 1));
    }
    function playSong() {
      stopSectPlay();
      var t = bandTrack(), np = nowTrack();
      if (t && openStudioCb) { if (np && np.track === t.band && togglePlayCb) togglePlayCb(); else openSong(t, np ? turnAt() : 0); return true; }
      showToast('The band cannot play this one yet, so here are the chords.', 'warn');
      playSection(songSections.reduce(function (all, s) { return all.concat(s.seq); }, []));
      return false;
    }
    function playFrom(i) {
      var t = bandTrack(), np = nowTrack(), l = songLive();
      stopSectPlay();
      if (!t || !openStudioCb) { playSection(songSections[i].seq); return; }
      if (!np || np.track !== t.band || !l) { openSong(t, i); return; }
      l.transport.cue('#' + BOARD.firstPlay(songSections, i));
      if (np.paused) togglePlayCb(); else showToast(songSections[i].label + ' plays next.');
    }
    function loopSection(i) {
      var t = bandTrack(), np = nowTrack(), l = songLive();
      if (!t || !openStudioCb) return;
      if (!np || np.track !== t.band || !l) { openSong(t, i, !t.loop); return; }
      l.transport.cue('#' + BOARD.firstPlay(songSections, i)); l.transport.loop(true);
      if (np.paused) togglePlayCb();
    }
    function soloSong() {
      var np = nowTrack(), N = global.BandNeck, tries = 0;
      if (!N) return;
      if ((!np || np.paused) && !playSong()) return;
      (function show() {
        if (global.BandUI.now()) N.open({ now: global.BandUI.now, icons: { play: PLAY_SVG, pause: PAUSE_ICON }, profile: pack && pack.id, closed: function () { if (songBoard) songBoard.wake(); } });
        else if (++tries < 40) setTimeout(show, 50);
      })();
    }
    // The chord's picture in this tuning. One with no shape of its own shows the
    // closest plain one, named.
    var SIMPLER = [[/^(maj9|maj13|maj7#11)$/, ['maj7', '']], [/^(m9|m11|m13|m6)$/, ['m7', 'm']], [/^(9|11|13|7b9|7#9|7sus4|9sus4|7b13|7#5)$/, ['7', '']], [/^(6|69|add9|sus2|sus4|maj7|7)$/, ['']], [/^(m7b5|dim7)$/, ['dim', 'm']], [/^m7$/, ['m']]];
    function songPicture(c) {
      if (packHasChord(c)) return { el: packDiagram(c, 'small') };
      var m = /^([A-G]#?)(.*)$/.exec(c), plain = m && SIMPLER.filter(function (x) { return x[0].test(m[2]); })[0];
      var as = plain ? plain[1].map(function (q) { return m[1] + q; }).filter(packHasChord)[0] : null;
      return as ? { el: packDiagram(as, 'small'), as: as } : null;
    }
    function songRoman(c) {
      var k = suggestKey(), name = dispChordNameInKey(c, k.root, k.mode);
      return global.BandUI && global.BandUI.roman ? global.BandUI.roman({ chord: c, name: name }, { tonic: k.root }) : '';
    }
    function showSuggest() {
      if (!songCanvasDivEl.scrollIntoView) return;
      songCanvasDivEl.scrollIntoView({ block: 'start', behavior: 'smooth' });
      var b = songSuggestChipsEl.querySelector('.songSuggestChip'); if (b) b.focus({ preventScroll: true });
    }
    function paintSongHead() {
      var has = songSections.length > 0, km = suggestKey();
      songMetaEl.textContent = songStyle().name + ', ' + tonicName(km.root, km.mode) + ' ' + km.mode + ', ' + songBpm() + ' bpm';
      songSetupEl.hidden = has && !songSetupOpen;
      songMetaBtnEl.disabled = !has;
      songMetaBtnEl.setAttribute('aria-expanded', String(!songSetupEl.hidden));
      songUndoBtnEl.disabled = !songPast.length;
      songSoloBtnEl.disabled = !songScore();
      songAssembleBtnEl.textContent = savesItself() ? 'Done' : 'Save';
      paintOwnPlayer();
    }
    // While the song on screen is the one playing, this screen is its player.
    function paintOwnPlayer(tab) {
      if (document.body && document.body.classList) document.body.classList.toggle('songview', composeMode === 'song' && songSections.length > 0 && (tab || currentTab) === 'compose' && !!nowTrack());
    }
    function paintPlayBtn() {
      paintOwnPlayer();
      if (!songPlayBtnEl || composeMode !== 'song' || !songSections.length) return;
      var np = nowTrack();
      songPlayBtnEl.textContent = np && !np.paused ? 'Pause' : 'Play song';
      if (songBoard) songBoard.wake();
    }
    document.addEventListener('music:nowplaying', paintPlayBtn);
    document.addEventListener('music:desk', function () { if (composeMode === 'song') renderSongTray(); });
    // Sections that are the same part (every Chorus alike) change together.
    function twinsOf(i) {
      var a = songSections[i], sig = a.seq.join(' ');
      return songSections.filter(function (s) { return s.label === a.label && s.seq.join(' ') === sig; });
    }
    function swapSection(i) {
      var sec = songSections[i], prev = i ? songSections[i - 1].seq : null;
      var list = templateSuggestions(sec.label, suggestKey(), prev ? prev[prev.length - 1] : null);
      if (!list.length) return;
      var at = list.map(function (o) { return o.tokens.join(' '); }).indexOf(sec.seq.join(' '));
      var next = list[(at + 1) % list.length], twins = twinsOf(i);
      changeSong('New chords for the ' + sec.label.toLowerCase() + '.', function () {
        twins.forEach(function (s) { s.seq = next.tokens.slice(); delete s.from; delete s.was; delete s.lens; });
      });
      if (!nowTrack() || nowTrack().paused) playSection(next.tokens);
    }
    // Provenance line for a chip: a mined pattern cites its first real song; a
    // canonical family names itself (minus the roman parenthetical the chip's own
    // roman line already shows).
    function suggestProv(s) {
      if (s.source === 'mined') {
        var c = (s.citations && s.citations[0]) || null;
        return c ? ('from ' + c) : 'from the catalog';
      }
      return s.name ? s.name.replace(/\s*\(.*\)\s*$/, '') : 'proven';
    }
    // M-13 g3: the text a recorded PREFERENCE can match against - a mined
    // suggestion's real-song citations (the musician's own catalog), a
    // family's own name (minus the roman parenthetical, matching suggestProv).
    function suggestMatchText(s) {
      if (s.source === 'mined') return (s.citations || []).join(' ');
      return s.name ? s.name.replace(/\s*\(.*\)\s*$/, '') : '';
    }
    // Realized template suggestions for a section, in the current song key. Reads
    // SongTemplates.forSection (the M-12 SSOT - CATALOG-mined patterns first by
    // count, then proven families; CATALOG is songs.json, the proven library, NOT
    // the user's own customs, per the UAT "proven songs, not mine" ask), realizes
    // each roman pattern into canonical-sharp tokens, SKIPS any with an unrealizable
    // roman (no approximation), adds the chosen style's own loops ahead of them, then
    // RE-RANKS by how well each follows the previous section (SongRecipes.lead on
    // `prevChord`, default: the last chord in the song) FIRST, then by
    // the musician's OWN competency profile (M-13 g3: personalizeSuggestions - a
    // re-rank + a one-line why-cue on `_tag`, never a filter), keeping forSection's
    // proven order as the final stable tiebreak. Caps at 4.
    function templateSuggestions(label, km, prevChord) {
      var ST = global.SongTemplates;
      if (!ST || typeof ST.forSection !== 'function' || !km || !km.root) return [];
      var raw = ST.forSection(label, CATALOG) || [];
      // The families are written against a tonic. In a minor key a minor-homed one
      // (i-bVI-bIII-bVII) realizes on the song's own tonic, and a major-homed one
      // (I-V-vi-IV) on its RELATIVE MAJOR (D minor -> F), so every chord lands in
      // the key's own pitch set. Realizing both on the relative major put D minor
      // songs' minor loops in F minor. A major-homed family that borrows a flat
      // degree has no such home in a minor key, so it is not offered there.
      var minorKey = RECIPES.minorish(km.mode);
      // Dorian shares its notes with the major key a whole step down.
      var relative = ROOTS[(ROOTS.indexOf(km.root) + (canonMode(km.mode) === 'Dorian' ? 10 : 3)) % 12];
      if (prevChord === undefined) {
        var lastSec = songSections[songSections.length - 1];
        prevChord = lastSec ? lastSec.seq[lastSec.seq.length - 1] : null;
      }
      var out = [], seen = {}, style = songStyle();
      var loops = RECIPES.options(style, km, label);
      function fits(tokens) {
        // A bridge is the part that leaves home, so chords starting there come last.
        if (label === 'Bridge' && RECIPES.lead(km.root, tokens[0], km.root) === 1) return 0;
        return RECIPES.lead(prevChord, tokens[0], km.root);
      }
      function repeats(tokens) { return tokens.length <= 4 && !/^(Intro|Bridge|Outro)$/.test(label) ? 2 : 1; }
      function chordLine(tokens) { return tokens.map(function (t) { return dispChordNameInKey(t, km.root, km.mode); }).join(' '); }
      raw.forEach(function (s, i) {
        var majorHomed = s.roman.some(function (x) { return /^I(?![IV])/.test(x); }) || !s.roman.some(function (x) { return /^(i|iv|v)(?![iv])/.test(x); });
        if (minorKey && majorHomed && s.roman.some(function (x) { return x.charAt(0) === 'b'; })) return;
        var tokens = realizeSection(s.roman, minorKey && majorHomed ? relative : km.root);
        if (!tokens || !RECIPES.inMode(tokens, km)) return; // unrealizable roman -> skip, never approximate
        seen[tokens.join(' ')] = true;
        out.push({
          tokens: tokens,
          romanText: s.roman.join('-'),
          times: repeats(tokens),
          chordText: chordLine(tokens),
          prov: suggestProv(s),
          // S-PROG-GUIDANCE: the chooser's revealable guidance (feel/when from
          // the family - present on mined entries too when the pattern IS a
          // known family, via forSection's sig->family attach). provenText is
          // the PROVEN row: real-song citations for mined, the canon note for
          // pure families.
          feel: s.feel || null,
          when: s.when || null,
          provenText: (s.source === 'mined' && s.citations && s.citations.length)
            ? s.citations.slice(0, 3).join(', ')
            : (s.note || null),
          _order: i,                                                  // forSection's proven rank (mined-first) - stable tiebreak
          _connect: fits(tokens),                                     // arrival from the previous section
          _complexity: suggestionComplexity(s.roman),                 // M-13 g3: skill-nudge input
          _matchText: suggestMatchText(s)                             // M-13 g3: preference-match input
        });
      });
      loops.forEach(function (o, i) {
        var k = o.seq.join(' ');
        if (seen[k]) { // the library has it too, with its guidance: lead with that one
          out.forEach(function (x) { if (x.tokens.join(' ') === k) { x._order = i - loops.length; x.times = o.times; } });
          return;
        }
        out.push({ tokens: o.seq, times: o.times, romanText: o.roman.join('-'), chordText: chordLine(o.seq),
          prov: style.name + ' ' + label.toLowerCase(), feel: null, when: null, provenText: null,
          _order: i - loops.length, _connect: fits(o.seq), _complexity: suggestionComplexity(o.roman), _matchText: style.name });
      });
      personalizeSuggestions(out, competencyProfile('music-composition'));
      out.sort(function (a, b) { return (b._connect - a._connect) || (b._boost - a._boost) || (a._order - b._order); });
      return out.slice(0, 4);
    }
    // UAT assembly cue: ONE contextual line naming the next move (quiet chrome, not
    // a modal). copy-coach: short, sentence case, jargon-honest. S-SONG-MODE split
    // the cue per view: the tray line teaches capture, the canvas line teaches
    // arrangement (empty state doubles as the one-line "what is a song" lesson,
    // in the beginner vocabulary budget).
    function songTrayCue(hasProg, hasSections) {
      if (hasProg && !hasSections) return 'Add this as a section to start a song.';
      // #262: the song-map's one-shot lesson (dismissible, own key - see the
      // renderSongTray call site picking 'songmap' vs 'capture').
      if (hasSections) return 'Your song so far - tap a section to edit its chords.';
      return '';
    }
    function songCanvasCue(hasSections) {
      return hasSections
        ? 'Tap play to hear a section. Add more, or save when it feels done.'
        : 'A song is chords arranged in sections - verse, chorus, bridge. Start with a proven one, or build your own.';
    }
    // UAT r2 (2026-07-16): "the text guidance should be dismissal messages" -
    // teaching lines are one-shot DISMISSIBLE tips (the notables grammar:
    // teach at the moment of relevance, once; a dismissed lesson never burns
    // the row again - pedagogy earned-silence). Dismissals persist per lesson
    // key (additive storage), so each cue teaches exactly once per device.
    var CUE_DISMISS_KEY = prefix + ".cueDismissed.v1";
    var cueDismissed = {};
    try { cueDismissed = JSON.parse(localStorage.getItem(CUE_DISMISS_KEY) || '{}') || {}; } catch (e) { cueDismissed = {}; }
    function renderCue(host, key, text) {
      if (!host) return;
      host.innerHTML = '';
      if (!text || cueDismissed[key]) { host.hidden = true; return; }
      host.hidden = false;
      var t = document.createElement('span'); t.className = 'cueText'; t.textContent = text;
      var x = document.createElement('button');
      x.type = 'button'; x.className = 'cueDismiss'; x.textContent = '×';
      x.setAttribute('aria-label', 'Dismiss this tip');
      composeWireTap(x, function () {
        cueDismissed[key] = true;
        safeSet(CUE_DISMISS_KEY, JSON.stringify(cueDismissed));
        renderSongTray();
      });
      host.appendChild(t); host.appendChild(x);
    }
    // A tapped suggestion IS the next section: it joins the song, sounds, and the
    // label moves on to the next part of the song form. Every chord stays editable
    // from the card's pencil.
    function addSuggested(s, label) {
      var sec = { label: label, seq: s.tokens.slice() }, key = suggestKey();
      if (s.times > 1) sec.times = s.times;
      // The song stays in the key this was offered in. Guessing it again from the
      // first chord would send Am F C G, tapped in C, off to A minor.
      var view = composeSongEl, top = songSuggestEl.getBoundingClientRect ? songSuggestEl.getBoundingClientRect().top : 0;
      changeSong('Added ' + label + '.', function () { songRecipe.root = key.root; songRecipe.mode = key.mode; songSections.push(sec); });
      var next = RECIPES.rest(songStyle(), songSections.map(function (x) { return x.label; }))[0];
      if (next) suggestLabel = next;
      invalidateClearUndo(); // an older Undo must not reach past this
      recordComp('comp-progressions'); recordComp('comp-song-form');
      // The new section lands above the suggestions: hold them where the thumb is,
      // so the next pick is another tap in the same place.
      songBoard.show(songSections.length - 1); renderSongTray();
      if (view && view.scrollTo && top) view.scrollTo({ top: view.scrollTop + songSuggestEl.getBoundingClientRect().top - top, behavior: 'instant' });
      if (!nowTrack() || nowTrack().paused) playSection(sec.seq);
    }
    // Returns the number of chips rendered so the tray cue (below) knows whether
    // proven options actually surfaced - avoids a querySelector the lightweight
    // test DOM does not implement.
    function renderSongSuggest(show) {
      if (!songSuggestEl) return 0;
      songSuggestEl.hidden = !show;
      if (!show) { songSuggestChipsEl.innerHTML = ''; return 0; }
      // Tappable section-label switcher (reuses the .chordSeg segmented primitive).
      songSuggestLabelsEl.innerHTML = '';
      SONG_SECTIONS.forEach(function (lbl) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'chordSegBtn' + (lbl === suggestLabel ? ' on' : '');
        b.textContent = lbl;
        b.setAttribute('data-label', lbl);
        b.setAttribute('aria-pressed', lbl === suggestLabel ? 'true' : 'false');
        composeWireTap(b, function () { if (suggestLabel !== lbl) { suggestLabel = lbl; renderSongTray(); } });
        songSuggestLabelsEl.appendChild(b);
      });
      // Realized chips for the selected label.
      songSuggestChipsEl.innerHTML = '';
      var km = suggestKey();
      var suggestions = templateSuggestions(suggestLabel, km);
      if (!suggestions.length) {
        var none = document.createElement('p'); none.className = 'songSuggestNone';
        none.textContent = 'No proven ' + suggestLabel.toLowerCase() + ' template in this key yet.';
        songSuggestChipsEl.appendChild(none);
        return 0;
      }
      suggestions.forEach(function (s) {
        // S-PROG-GUIDANCE (operator UAT 2026-07-17): each suggestion is now a
        // ROW - the fill chip plus a "?" reveal (the Studio solo view's "?"
        // convention) that opens a FEEL / WHEN / PROVEN guidance ladder. The
        // "?" is a SIBLING, never nested (a button can't contain a button);
        // one panel open at a time so the list stays scannable (pedagogy:
        // reveal on demand, never push prose).
        var item = document.createElement('div'); item.className = 'songSuggestItem';
        var chip = document.createElement('button'); chip.type = 'button'; chip.className = 'songSuggestChip';
        // M-13 g3: the why-cue rides the SAME provenance line (one visible line,
        // no new element/style - Element Consistency Law) - '<prov> · <tag>' when
        // the profile produced a tag, else the provenance line unchanged.
        var provText = s.prov + (s._tag ? ' · ' + s._tag : '');
        chip.setAttribute('aria-label', 'Add ' + suggestLabel + ': ' + s.chordText + (s._tag ? ', ' + s._tag : ''));
        var rn = document.createElement('span'); rn.className = 'ssRoman'; rn.textContent = s.romanText;
        var ch = document.createElement('span'); ch.className = 'ssChords'; ch.textContent = s.chordText;
        var pv = document.createElement('span'); pv.className = 'ssProv'; pv.textContent = provText;
        chip.appendChild(rn); chip.appendChild(ch); chip.appendChild(pv);
        composeWireTap(chip, function () { addSuggested(s, suggestLabel); });
        item.appendChild(chip);
        var hasGuidance = !!(s.feel || s.when || s.provenText);
        if (hasGuidance) {
          var open = (suggestWhyOpen === s.romanText);
          var why = document.createElement('button'); why.type = 'button';
          why.className = 'ssWhy' + (open ? ' on' : '');
          why.textContent = '?';
          why.setAttribute('aria-expanded', open ? 'true' : 'false');
          why.setAttribute('aria-label', (open ? 'Hide' : 'Show') + ' guidance for ' + s.romanText);
          composeWireTap(why, function () {
            suggestWhyOpen = open ? null : s.romanText;
            renderSongTray();
          });
          item.appendChild(why);
          if (open) {
            var panel = document.createElement('div'); panel.className = 'ssWhyPanel';
            var addRow = function (label, text) {
              if (!text) return;
              var r = document.createElement('div'); r.className = 'ssWhyRow';
              var l = document.createElement('span'); l.className = 'ssWhyLbl'; l.textContent = label;
              var t = document.createElement('span'); t.className = 'ssWhyTxt'; t.textContent = text;
              r.appendChild(l); r.appendChild(t); panel.appendChild(r);
            };
            addRow('Feel', s.feel);
            addRow('When', s.when);
            addRow('Proven', s.provenText);
            item.appendChild(panel);
          }
        }
        songSuggestChipsEl.appendChild(item);
      });
      return suggestions.length;
    }
    function renderSongTray() {
      if (!ensureSongTray()) return;
      var hasProg = progression.length >= 1;
      var hasSections = songSections.length >= 1;
      var inSong = composeMode === 'song';
      // Screen chrome: the wrap class is what actually swaps the two full-screen
      // views (CSS: .composeWrap.songMode hides the editor + picker, shows the
      // canvas); the toggle's active state + the Song count badge track every
      // render so parked work stays visible from Chords mode.
      if (composeWrapEl && composeWrapEl.classList) composeWrapEl.classList.toggle('songMode', inSong);
      // --- S-COMPOSE-CALM: the tray (capture row + map) is TRANSACTION
      // chrome, not ambient chrome. It shows only while a canvas-initiated
      // edit is in flight (a template fill / "Build the chords" hop, or an
      // in-place section edit) - a plain jam session never sees it. Jam-side
      // adds go through the Save sheet's "Add to your song" instead.
      var inFlight = returnToSong || (editingSectionIdx != null);
      songTrayEl.hidden = inSong || !inFlight || (!hasProg && !hasSections);
      // UAT r6 draft chip: parked-draft status on the CHORDS surface only -
      // never on the canvas, never during a transaction hop (the tray already
      // carries that context), never without sections. Named when the draft
      // came from a saved song (Continue building), generic otherwise.
      if (draftChipEl) {
        var showChip = !inSong && !inFlight && hasSections;
        draftChipEl.hidden = draftRowEl.hidden = !showChip;
        if (showChip) {
          var chipSrc = (builderSourceId != null && typeof songById === 'function') ? songById(builderSourceId) : null;
          var chipName = chipSrc && chipSrc.t ? chipSrc.t : null;
          draftChipEl.textContent = (chipName
            ? 'Editing ' + chipName
            : 'Editing your song · ' + songSections.length + (songSections.length === 1 ? ' section' : ' sections')) + ' ›';
          draftChipEl.setAttribute('aria-label', 'Open the song you are building' + (chipName ? ': ' + chipName : ''));
        }
      }
      // Progression draft chip (UAT 2026-07-20): the progression-side twin of the
      // song draft chip above. Shows on the Chords surface while editing a SAVED
      // progression (savedComposeId resolves) with chords but no sections - so a
      // just-saved progression names itself immediately and persistently. Mutually
      // exclusive with the song chip (that one needs sections, this one needs none).
      if (progDraftChipEl) {
        var savedProg = (savedComposeId != null && typeof customById === 'function') ? customById(savedComposeId) : null;
        var showProgChip = !inSong && !inFlight && !hasSections && hasProg && !!savedProg;
        progDraftChipEl.hidden = !showProgChip;
        if (showProgChip) {
          var pName = savedProg.t || 'your progression';
          progDraftChipEl.textContent = 'Editing ' + pName + ' ›';
          progDraftChipEl.setAttribute('aria-label', 'Open the saved progression: ' + pName);
        }
      }
      songAddRowEl.hidden = !hasProg;
      if (el.songWandBtn) {
        if (!el.songWandBtn.firstChild) { el.songWandBtn.innerHTML = WAND + '<span>Song</span>'; composeWireTap(el.songWandBtn, wandSong); }
        el.songWandBtn.hidden = !(hasProg || hasSections) || !songLeft().length;
        el.songWandBtn.setAttribute('aria-label', hasSections ? 'Write the rest of the song' : 'Write a song around these chords');
      }
      // #262: the tappable song map - one chip per section, in song order,
      // duplicates numbered ("Verse 2") so every chip names a distinct target.
      // Tap = editSection (the #261 path): chords load into the strip in
      // edit-in-place mode, no Song-tab round-trip. The chip being edited
      // carries the active state.
      if (songMapEl) {
        songMapEl.hidden = inSong || !inFlight || !hasSections;
        songMapEl.innerHTML = '';
        if (!songMapEl.hidden) {
          var seen = {};
          songSections.forEach(function (sec, i) {
            seen[sec.label] = (seen[sec.label] || 0) + 1;
            var nth = seen[sec.label];
            var disp = nth > 1 ? sec.label + ' ' + nth : sec.label;
            var chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'songMapChip' + (editingSectionIdx === i ? ' on' : '');
            chip.textContent = disp;
            chip.setAttribute('aria-label', 'Edit ' + disp);
            chip.setAttribute('aria-pressed', editingSectionIdx === i ? 'true' : 'false');
            composeWireTap(chip, function () { editSection(i); });
            songMapEl.appendChild(chip);
          });
          songMapEl.appendChild(newSongBtn('mapNewBtn', 'New song'));
        }
      }
      // UAT r2: cues render as dismissible one-shot tips (see renderCue). The
      // map lesson gets its OWN dismissal key so dismissing the capture cue
      // never mutes it (and vice versa).
      renderCue(songTrayCueEl, hasSections ? 'songmap' : 'capture', inSong ? '' : songTrayCue(hasProg, hasSections));
      // --- Song-mode canvas: cue + cards + templates + actions.
      // Templates render whenever the canvas does - in Song mode they ARE the
      // "add the next section" surface (and the empty state's proven starters).
      renderSongSuggest(inSong);
      // The "Add a section" divider shows only on the canvas WITH cards above
      // it (an empty canvas has nothing to divide - the templates ARE the
      // primary content there).
      if (songCanvasDivEl) songCanvasDivEl.hidden = !(inSong && hasSections);
      renderPulljamCue(inSong);
      renderCue(songCueEl, hasSections ? 'canvas-live' : 'canvas-empty', inSong ? songCanvasCue(hasSections) : '');
      // Name the song being built at the top of the canvas (operator UAT). The
      // song being continued (builderSourceId), else "New song" for a fresh draft.
      // Canvas-only; the Chords surface has the draft chip.
      if (songCanvasTitleEl) {
        if (inSong) {
          var srcSong = (builderSourceId != null && typeof songById === 'function') ? songById(builderSourceId) : null;
          songCanvasTitleEl.textContent = (srcSong && srcSong.t) ? srcSong.t : 'New song';
          songCanvasTitleEl.hidden = false;
        } else {
          songCanvasTitleEl.hidden = true;
        }
      }
      songAssembleBtnEl.hidden = songNewBtnEl.hidden = !hasSections;
      songDockEl.hidden = !hasSections;
      var km = suggestKey();
      if (inSong) {
        var bpm = songBpm(), steps = [bpm];
        for (var b = 60; b <= 200; b += 4) if (b !== bpm) steps.push(b);
        steps.sort(function (x, y) { return x - y; });
        songStyleSelEl.value = songStyle().id;
        songKeySelEl.value = km.root + '|' + km.mode;
        fillSelect(songTempoSelEl, steps, function (v) { return v + ' bpm'; }, bpm);
        songWriteBtnEl.hidden = !songLeft().length;
        songWriteBtnEl.innerHTML = WAND + '<span>' + (hasSections ? 'Finish the song' : 'Write a whole song') + '</span>';
        songWriteBtnEl.className = 'btn songWriteBtn ' + (hasSections ? 'ghost' : 'red');
        paintSongHead();
      }
      songBoard.render(); // before the paint below, which reads the section the board has open
      if (inSong) paintPlayBtn(); else paintOwnPlayer();
    }
    // Snapshot the CURRENT progression (canonical-sharp tokens) as a labeled
    // section. A3: additive - does NOT mutate the progression, so it does NOT
    // invalidate the Clear-undo snapshot. Does NOT clear the progression (the
    // musician often builds the chorus by editing the verse).
    // S-SECTION-EDIT: pull a buffered section's chords back INTO the builder to
    // refine it. Loads its seq into the progression, marks it as the section
    // being edited, points the label selector at it, and drops into the Chords
    // builder so the chords are right there to tweak. "Add to song" then routes
    // through the editingSectionIdx update path below (replace, not append).
    function editSection(i) {
      if (i < 0 || i >= songSections.length) return;
      var sec = songSections[i];
      stopSectPlay(); disarmRm();
      progression = sec.seq.slice(); cTpose = 0;
      editingSectionIdx = i;
      // Operator UAT 2026-07-17 round 2: NEVER append a foreign label as an
      // option ("don't name things Progression") - the dropdown speaks only the
      // standard section set. Labels are normalized at every load boundary
      // (loadSongSections, sectionsFromSheet), so a mismatch here is a truly
      // custom label: default the select to the FIRST standard option and let
      // the user pick - never a blank control, never a poisoned vocabulary.
      if (songSectSelEl) {
        var has = Array.prototype.some.call(songSectSelEl.options || [], function (o) { return o.value === sec.label; });
        songSectSelEl.value = has ? sec.label
          : (songSectSelEl.options && songSectSelEl.options.length ? songSectSelEl.options[0].value : '');
      }
      chordView = null;
      reinferKey();
      renderProg(); renderSuggest(); renderKey();
      if (el.keyRoots) { renderKeyView(); buildGrid(); }
      setComposeMode('chords');
      // #262: setComposeMode no-ops when already in Chords (the song-map tap
      // case) - re-render the tray explicitly so the tapped chip takes the
      // active state and the add-row reappears for the loaded strip.
      renderSongTray();
      showComposeToast('Editing ' + sec.label + ' - tweak it, then Add to song to update.');
    }
    function addSongSection() {
      if (!progression.length) { showComposeToast('Build a progression first.', true); return; }
      var label = (songSectSelEl && songSectSelEl.value) || 'Verse';
      // S-SECTION-EDIT: refining an existing section UPDATES it in place (same
      // slot, new label + chords) instead of appending a duplicate. Read the
      // index first - clearProgression() below nulls editingSectionIdx.
      var editing = editingSectionIdx;
      if (editing != null && editing >= 0 && editing < songSections.length) {
        var same = songSections[editing].seq.join(' ') === progression.join(' ');
        rememberPlace(); songPast.push(songShot());
        songSections[editing] = Object.assign({}, songSections[editing], { label: label, seq: progression.slice() });
        if (!same) delete songSections[editing].lens;
        delete songSections[editing].from; // the player's own chords now
        delete songSections[editing].was;
        disarmRm();
        sectionsChanged();
        recordComp('comp-song-form');
        clearProgression('Updated ' + label + ' in your song. Strip cleared - Undo to keep editing.');
        renderSongTray();
        wandWrite();
        return;
      }
      // S-COMPOSE-CALM slice 2 (songwriting-coach: key consistency): a pull
      // from a differently-keyed jam OFFERS transpose-on-pull. Compare the
      // strip's key against the DRAFT's own inferred key (plain inferKey on
      // the sections' chords - suggestKey would echo the live strip key back).
      var pulled = progression.slice();
      if (songSections.length) {
        var draftIk = inferKey(buildSongFromSections(songSections).seq);
        // The strip's OWN key, inferred from its chords - NOT songKey.root,
        // which the canvas hop deliberately pins to the SONG's key (so an
        // A-D-E part built under a pinned C would read as "C" there).
        var stripIk = inferKey(pulled);
        // Relative major/minor share one pitch set (songwriting-coach): a
        // vi-IV part inferred as "A minor" under a C-major draft is NOT a key
        // departure - never ask there. Compare relative-MAJOR roots.
        function relMajorRoot(ik) {
          if (!ik || !ik.root) return null;
          var i = ROOTS.indexOf(ik.root);
          if (i < 0) return ik.root;
          return String(ik.mode || '').toLowerCase() === 'minor' ? ROOTS[(i + 3) % 12] : ik.root;
        }
        if (draftIk && draftIk.root && stripIk && stripIk.root && relMajorRoot(draftIk) !== relMajorRoot(stripIk)) {
          openTransposeAskRow(stripIk.root, draftIk, label, pulled);
          return; // the ask's deliver() re-enters commitSongSection
        }
      }
      commitSongSection(label, pulled);
    }
    // The actual section commit - shared by the direct path and the
    // transpose-on-pull ask (which may hand over a transposed copy).
    function commitSongSection(label, seq) {
      rememberPlace(); songPast.push(songShot());
      // The first chords brought in set the song's key, unless the player chose one.
      if (!songSections.length && !songRecipe.keyed) {
        var k = S.keyOfChords(seq, songKey.root && songKey.explicit && !songKey.defaulted ? songKey : null);
        songRecipe.root = k ? k.root : null; songRecipe.mode = k ? k.mode : null; saveRecipe();
      }
      songSections.push({ label: label, seq: seq });
      disarmRm(); // a fresh add clears any armed chip remover
      sectionsChanged();
      recordComp('comp-song-form'); // M-COMPETENCY: shaping a section = song-form practice (small)
      // S-SONG-MODE guided loop: a capture that started from the Song canvas (a
      // template fill or "Build the chords") returns there; a plain Chords-mode
      // capture stays put so a musician mid-noodle never loses their editor.
      if (returnToSong) {
        showComposeToast('Added ' + label + ' to the song.');
        // S-COMPOSE-CALM: the capture semantics are ONE contract everywhere
        // (UAT r2): a captured strip clears so the next idea starts fresh -
        // the hop path previously kept it, leaving a stale strip behind the
        // canvas. Clear BEFORE the switch; the undo banner lands on the jam
        // surface for when the user returns there.
        returnToSong = false;
        clearProgression('Added ' + label + ' to the song. Strip cleared - Undo to keep editing.');
        setComposeMode('song'); wandWrite(); return;
      }
      // UAT r2 (2026-07-16): a captured section now CLEARS the strip so the next
      // section starts FRESH. The operator hit "new-section chords append to the
      // old" twice - the A3 keep-the-progression default (2026-07: "the chorus
      // is usually the verse, edited") lost to lived evidence. The edit-the-verse
      // workflow is fully preserved: the Clear-undo banner's Undo restores these
      // exact chords to edit. And the persistent, pausable banner replaces the
      // too-fast "Added X" toast the operator couldn't read (finding 2). The
      // clear snapshots for undo, so nothing is ever lost.
      clearProgression('Added ' + label + ' to your song. Strip cleared for your next section - Undo to edit these chords.');
      renderSongTray();
      wandWrite();
    }
    // S-COMPOSE-CALM slice 2 (P5 pedagogy, design doc): a songwriter with a
    // SAVED progression learns, once, that it can become a section. Fires on
    // a canvas render when a progression-only custom exists; one-shot +
    // level-gated (intermediate) + session-gated like every notable.
    function renderPulljamCue(inSong) {
      var slot = document.getElementById('pulljamSlot');
      if (!slot) return;
      slot.innerHTML = '';
      if (!inSong || !global.Notables) return;
      var hasProgCustom = customSongs.some(function (c) { return c && c.seq && c.seq.length && !c.sheet; });
      if (!hasProgCustom) return;
      var GL = guidanceLevelRef();
      if (!global.Notables.claim('pulljam', undefined, GL && GL.get ? GL.get() : null)) return;
      var banner = global.Notables.renderBanner({
        consumerId: 'pulljam',
        text: 'A saved progression can become a section - open it from Songs, then Add to song.',
        onDismiss: function () { slot.innerHTML = ''; }
      });
      if (banner) slot.appendChild(banner);
    }
        // S-COMPOSE-CALM slice 2: the transpose-on-pull ask. Strip key differs
    // from the draft's own key - offer to shift the pulled copy into the
    // song's key (songwriting-coach: sections share the song key) or keep it
    // as a deliberate departure. Cancel aborts the add; the strip survives.
    function openTransposeAskRow(stripRoot, draftIk, label, pulled) {
      var delta = (ROOTS.indexOf(draftIk.root) - ROOTS.indexOf(stripRoot) + 12) % 12;
      if (!ensureComposeUI() || delta === 0) { commitSongSection(label, pulled); return; }
      hideComposeRow();
      composeRow.hidden = false;
      composeRow.classList.add('asModal');
      var myGen = ++composeRowGen; // supersedes any prior composeRow render
      if (composeModalBackdrop) composeModalBackdrop.hidden = false;
      var msg = document.createElement('p');
      msg.className = 'composeRowMsg';
      msg.textContent = 'This part is in ' + stripRoot + ' - your song is in ' + draftIk.root + ' ' + (draftIk.mode || 'major') + '.';
      var shiftBtn = document.createElement('button');
      shiftBtn.type = 'button'; shiftBtn.className = 'btn red ctrlBtn';
      shiftBtn.textContent = 'Shift it to ' + draftIk.root;
      var keepBtn = document.createElement('button');
      keepBtn.type = 'button'; keepBtn.className = 'btn ghost ctrlBtn';
      keepBtn.textContent = 'Keep it in ' + stripRoot;
      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button'; cancelBtn.className = 'btn ghost ctrlBtn'; cancelBtn.textContent = 'Keep building';
      var delivered = false;
      function rawClose() { if (composeRowGen !== myGen) return; hideComposeRow(); }
      function deliver(choice) {
        if (delivered) return; delivered = true;
        if (choice === 'shift') commitSongSection(label, pulled.map(function (c) { return tpose(c, delta); }));
        else if (choice === 'keep') commitSongSection(label, pulled);
        else wandOn = false;
        // 'cancel': the add aborts; the strip is untouched (returnToSong, if
        // armed by the sheet, stays armed for the next attempt - harmless).
      }
      var pendingDismiss = 'cancel';
      function choose(choice) {
        pendingDismiss = choice;
        if (window.NavHistory) window.NavHistory.settleAfter(function () { rawClose(); }, function () { deliver(choice); });
        else { rawClose(); deliver(choice); }
      }
      shiftBtn.onclick = function () { choose('shift'); };
      keepBtn.onclick = function () { choose('keep'); };
      cancelBtn.onclick = function () { choose('cancel'); };
      composeRow.onkeydown = function (e) { if (e.key === 'Escape') choose('cancel'); };
      if (composeModalBackdrop) composeModalBackdrop.onclick = function () { choose('cancel'); };
      if (window.NavHistory) window.NavHistory.open('composeModal', function () {
        rawClose();
        setTimeout(function () { deliver(pendingDismiss); }, 0);
      });
      var btnRow = document.createElement('div');
      btnRow.className = 'composeRowBtns';
      btnRow.appendChild(shiftBtn); btnRow.appendChild(keepBtn); btnRow.appendChild(cancelBtn);
      composeRow.appendChild(msg); composeRow.appendChild(btnRow);
      composeRow.focus();
    }
    // The song as it is stored. Beside the sheet go the things it cannot say: how
    // long chords last, how often sections repeat, and the tempo and style once
    // someone has chosen them.
    function songRecord() {
      var built = buildSongFromSections(songSections);
      var km = songRecipe.root ? { key: songRecipe.root, mode: songRecipe.mode } : deriveProgressionKey(built.seq);
      var made = { seq: built.seq, sheet: built.sheet, key: km.key, mode: km.mode,
        parts: songSections.map(function (s) { var p = { beats: RECIPES.beatsOf(s), times: RECIPES.timesOf(s) }; if (s.lens) p.lens = RECIPES.lensOf(s); return p; }) };
      if (songRecipe.style) { made.genre = songStyle().name; made.bpm = songBpm(); }
      else if (songRecipe.bpm) made.bpm = songRecipe.bpm;
      return made;
    }
    // Assemble the buffer into ONE custom song via the existing createCustomItem
    // save path, then open it in the song view. A3: buffer-only op - leaves the
    // progression (and its Clear-undo) intact.
    function assembleSong() {
      if (!songSections.length) { showComposeToast('Add a section first.', true); return; }
      stopSectPlay();
      // Snapshot NOW: the name row waits on a user tap while the canvas stays
      // live behind it (same discipline as saveProgression's snapSeq).
      var made = songRecord(), km = made;
      // Phase B: a draft loaded from a saved song ("Continue building") UPDATES
      // that song in place - no new copy, no name prompt (the saveProgression
      // update-in-place precedent). The truthful-signal saveCustom() repeat
      // mirrors that branch exactly (see its comment).
      if (builderSourceId && customById(builderSourceId)) {
        var upd = updateCustomItem(builderSourceId, made, { quiet: true });
        // NH-12: false = rolled back - the draft stays on the canvas.
        if (upd === false) { showComposeToast(SAVE_FAIL_MSG, true); return; }
        if (upd) {
          clearDraft();
          setComposeMode('chords');
          recordComp('comp-song-form'); recordComp('comp-progressions'); recordRepertoire();
          showComposeToast('Updated ' + upd.t + ' – opening it now.');
          openPractice(upd.id);
          return;
        }
        builderSourceId = null; saveBuilderSource(); // the source vanished - fall through to a fresh save
      }
      // S-SONG-MODE: the naming moment. A song the user wrote deserves a name -
      // the old flow shipped every song as "My song" (placeholder text left
      // behind, the S6 finding all over again). Same inline name row + setlist
      // opt-in the progression save uses; cancel keeps the draft intact.
      var defName = km.key ? 'Song in ' + km.key : 'My song';
      openSaveNameRow(defName, function (name, addToSetlist) {
        if (name === null) return; // cancelled - the draft stays on the canvas
        var cs = createCustomItem(Object.assign({ title: name || defName }, made), { quiet: true });
        // NH-12: rolled back - keep the draft so nothing the user wrote is lost.
        if (!cs) { showComposeToast(SAVE_FAIL_MSG, true); return; }
        clearDraft();
        if (addToSetlist) toggleSet(cs.id, true); // G4/FORK-1: one tap from performance-ready; toTop - a song you just wrote is next up
        // The draft is done - the next Compose visit starts back at the editor.
        setComposeMode('chords');
        // M-COMPETENCY: assembling a whole song is the strongest observable
        // composition evidence - song-form + progressions, plus repertoire on
        // the active instrument (a playable song was produced).
        recordComp('comp-song-form'); recordComp('comp-progressions'); recordRepertoire();
        showComposeToast('Saved ' + cs.t + ' – opening it now.');
        openPractice(cs.id);
      });
    }
    // S-SONG-MODE Phase B ("open songs back up to continue building, not just
    // edit metadata" - operator UAT 2026-07-16): parse a saved song's sheet back
    // into sections, seed the builder, and reopen the Song canvas. Save then
    // updates THIS song in place (builderSourceId above). Guards:
    //   - same song already loaded -> just switch to the canvas (tap-twice safe)
    //   - a DIFFERENT unsaved draft exists -> refuse with an honest toast, never
    //     clobber unsaved work (a merge/replace choice is future polish)
    // UAT r5 F2 (operator 2026-07-19): entering the canvas for a REAL song must
    // land the builder in that song's key - "when I continue building I expect
    // the key I'm working in". Derives from the draft's own chords; a song whose
    // key can't be derived leaves the builder key untouched. The pin is a real
    // pick (explicit, not defaulted) so later strip work stays in the song's key.
    // The song's ESTABLISHED (home) key comes from the FIRST section - the one
    // that sets the tonic (songwriting-coach: the verse anchors home; the first
    // section establishes the key). Operator UAT 2026-07-20 ("suggested are
    // incompatible key, new sections too suggests wrong key"): the old
    // whole-song concat averaged mixed-key sections into a muddy key (a
    // C-major-ish verse + a chorus in another key derived to a confident "E
    // minor" that fit no section). The first section is the stable anchor every
    // section's suggestions share. Falls back to the whole song, then null.
    function songHomeKey() {
      if (songRecipe.root) return { root: songRecipe.root, mode: songRecipe.mode };
      if (!global.Repertoire || !global.Repertoire.deriveKey) return null;
      var first = songSections[0];
      var d = (first && first.seq && first.seq.length) ? global.Repertoire.deriveKey({ seq: first.seq }) : null;
      if (!d || !d.key) { // first section keyless/empty - fall back to the whole song
        var whole = buildSongFromSections(songSections).seq;
        d = whole.length ? global.Repertoire.deriveKey({ seq: whole }) : null;
      }
      return (d && d.key) ? { root: d.key, mode: String(d.mode || 'major').toLowerCase() } : null;
    }
    function pinKeyToDraft() {
      var d = songHomeKey();
      if (!d || !d.root) return;
      var mode = MODES[canonMode(d.mode)] ? canonMode(d.mode) : 'Major';
      if (songKey.root === d.root && songKey.mode === mode && songKey.explicit && !songKey.defaulted) return;
      songKey.root = d.root; songKey.mode = mode; songKey.explicit = true; songKey.defaulted = false;
      renderProg(); renderKey();
      if (el.keyRoots) { buildKeyPicker(); renderKeyView(); buildGrid(); }
    }
    // A saved song's sections, with the bar counts saved beside the sheet. A sheet
    // edited since then no longer lines up, so it falls back to the defaults.
    function songParts(s) {
      var secs = sectionsFromSheet(s.sheet);
      if (Array.isArray(s.parts) && s.parts.length === secs.length) secs.forEach(function (x, i) {
        var p = s.parts[i] || {};
        if (p.beats && p.beats !== 4) x.beats = p.beats;
        if (p.times > 0) x.times = p.times;
        if (Array.isArray(p.lens) && p.lens.length === x.seq.length) x.lens = p.lens.slice();
      });
      return M.keepWords(s.sheet, secs);
    }
    function continueBuilding(s) {
      if (!s) return;
      var secs = songParts(s);
      if (!secs.length) { showToast('No chords to build from on this song yet.', true); return; }
      if (songSections.length && builderSourceId !== s.id && savesItself()) clearDraft(); // already saved: nothing to lose
      if (songSections.length && builderSourceId !== s.id) {
        // UAT r5 F8 ("I'm stuck with a song in progress"): the guard is right,
        // but a dead-end warn left no path TO the draft it protects - ride the
        // action-toast primitive with a door to the canvas (save/clear live there).
        showToast('You already have a song in progress (' + songSections.length + (songSections.length === 1 ? ' section' : ' sections') + '). Save or clear it before opening another.', 'warn',
          { label: 'Open your draft', fn: function () { switchTab('compose'); setComposeMode('song'); } });
        return;
      }
      if (!songSections.length) { // fresh load; a same-song re-entry keeps the live draft
        forgetPast();
        songSections = secs;
        saveSongSections();
        builderSourceId = s.id;
        saveBuilderSource();
        songRecipe = blankRecipe();
        var style = RECIPES.forGenre(s.genre);
        if (style) songRecipe.style = style.id;
        if (s.bpm) songRecipe.bpm = s.bpm;
        if (s.key && MODES[canonMode(s.mode)]) { songRecipe.root = s.key; songRecipe.mode = String(s.mode).toLowerCase(); songRecipe.keyed = true; }
        saveRecipe();
      }
      pinKeyToDraft(); // F2: the builder follows the song being continued
      switchTab('compose');
      if (composeMode === 'song') renderSongTray(); // already there, showing the last song
      else setComposeMode('song'); // nav-aware: hardware Back leaves the canvas, then the tab
    }
    function addChord(c) {
      if (progression.length >= COMPOSE_MAX) return; // D-CAP12
      invalidateClearUndo(); // A3: adding a chord invalidates any pending Clear-undo
      progression.push(c);
      // AUTO-INFER the key once 2+ chords exist and the user never explicitly picked
      // one, so the key chip + in-key palette light up without a key-panel trip. The
      // inferred key stays NON-explicit: it keeps tracking further adds until the user
      // pins a key themselves (root pick / mode pick / named pattern all set explicit).
      var prevRoot = songKey.root, prevMode = songKey.mode;
      // Re-infer through the SAME helper the remove/Clear paths use, so a later
      // chord that makes inference fail CLEARS a stale non-explicit key instead
      // of leaving the old chip/palette (the inline infer only ever set a key,
      // never cleared one - the asymmetry codex flagged).
      reinferKey();
      renderProg(); renderKey();
      // Key changed under an auto-infer: refresh the fly-out content + the chord list
      // (renderKey/buildKeyPicker already refreshed the chip + roots). Skipped when
      // nothing moved so a plain add never rebuilds the grid mid-tap.
      if ((songKey.root !== prevRoot || songKey.mode !== prevMode) && el.keyRoots) {
        renderKeyView(); buildGrid();
      }
    }
    // Symmetric UN-infer for the remove/Clear paths: an auto-inferred
    // (non-explicit) key must keep tracking the progression the same way
    // addChord's infer does - re-infer at 2+ chords, clear entirely below 2.
    // Otherwise a deleted progression leaves a stale key chip + palette.
    // Returns true when the key actually changed (caller refreshes the
    // fly-out + grid, mirroring addChord's conditional rebuild).
    function reinferKey() {
      // A DEFAULTED key re-infers exactly like a keyless one (UAT r5 F1: the
      // landing C must follow the music, not outrank it) - but on inference
      // failure it falls back to the C landing default instead of clearing,
      // so the "get to work immediately" In-key view never dies under it.
      if (songKey.explicit && !songKey.defaulted) return false;
      var prevRoot = songKey.root, prevMode = songKey.mode;
      if (progression.length >= 2) {
        var ik = inferKey(progression);
        if (ik) { songKey.root = ik.root; songKey.mode = ik.mode; }
        else if (songKey.defaulted) { songKey.root = 'C'; songKey.mode = 'Major'; }
        else { songKey.root = null; }
      } else if (songKey.defaulted) {
        songKey.root = 'C'; songKey.mode = 'Major';
      } else {
        songKey.root = null;
      }
      return songKey.root !== prevRoot || songKey.mode !== prevMode;
    }
    // Fill the progression from a named pattern entry, in the user's key (default C
    // Major). Most patterns are major-diatonic, so we anchor to a Major key by
    // default; a W2 Blues starter carries its own `p.mode` (Blues), overriding that
    // default - keep the picked root if there is one, and sync the key picker so the
    // chord palette + solo scale below match what just got filled in.
    function loadProgression(p) {
      invalidateClearUndo(); // A3: a starter pattern replaces the buffer wholesale
      var root = songKey.root || "C";
      // a named pattern sets an explicit key; mode follows the entry (Major default)
      songKey.root = root; songKey.mode = p.mode || "Major"; songKey.explicit = true; songKey.defaulted = false;
      keyPopoverOpen = false; // a key is set now - the root popover stays closed
      progression = chordsFromDegrees(root, songKey.mode, p.degrees);
      cTpose = 0;
      savedComposeId = null; // a starter is a NEW progression - detach from any saved song
      renderProg(); renderKey();
      if (el.keyRoots) { buildKeyPicker(); renderKeyView(); buildGrid(); }
    }
    function renderProgPicks() {
      // Common progressions now live inside renderSuggest's empty state (the "Next chord"
      // disclosure). The standalone "Common progressions" disclosure (#discPatterns / #progPicks)
      // was removed from the HTML, so el.progPicks is absent. Kept as a guarded no-op.
      if (!el.progPicks) return;
      el.progPicks.innerHTML = '';
    }
    // transpose the whole progression together — the shape moves, the intervals stay (that's the lesson)
    function renderKey() {
      // The song key/mode is now shown by the button-bar chip (#keyPickerCompact), which
      // both displays the current key (root + abbreviated mode - it tracks songKey, which
      // moves on every transpose, so it doubles as the transpose readout) and opens the
      // key/mode fly-out. buildKeyPicker() is the single source of truth for the chip's
      // text + 'shifted' state, so renderKey just refreshes it. (Light: buildKeyPicker is
      // idempotent and already runs on every key/mode/transpose action.)
      buildKeyPicker();
      // P3: the "Solo over a backing track" CTA appears once a key + progression
      // are established (the roadmap precondition for backing-track soloing).
      if (el.soloBackingBtn) {
        var showSolo = !!(songKey.root && progression.length);
        el.soloBackingBtn.hidden = !showSolo;
        // C1 (pilot UAT) - HISTORICAL, kept as defense: songbook.css used to set
        // `.soloBackingBtn{display:block}` unconditionally, with no paired
        // `[hidden]{display:none}` rule (unlike .chips/.keyFlyout/.composeRow). F28/F29
        // renamed the class to `.soloRowBtn` (no display rule), so [hidden] alone now
        // suffices and the inline style.display below is belt-and-suspenders. Back then
        // the author stylesheet's
        // display:block cascades over the UA [hidden] rule and the button stayed
        // visible (and tappable) even with 0 or 1 chords and no key. That falsely
        // "live" button is what read as a one-chord "dead tap" (C3): nothing
        // happens because songKey.root is still null, not because the click
        // handler has a >=2-chord gate (grepped - it doesn't; the >=2 threshold
        // that DOES exist is inferKey's, and it's deliberate - one chord can't
        // establish a key). Pin display inline (wins over any external
        // stylesheet rule short of !important) so hidden actually hides it.
        el.soloBackingBtn.style.display = showSolo ? '' : 'none';
        // S-POSTPROG-FLOW: practicing leads once chords are built. While Solo is on
        // offer it takes the accent fill and Save steps down to an outline.
        var composeWrap = document.querySelector('.composeWrap');
        if (composeWrap) composeWrap.classList.toggle('soloReady', showSolo);
        // G2 S-POSTPROG-CUE: tell the guidance layer whether the progression is
        // Solo-ready - the postprog notable renders/clears off this event (same
        // notifyGuidanceEvent seam as music:compose-transposed).
        notifyGuidanceEvent('music:compose-progression', { soloReady: showSolo, length: progression.length });
      }
    }
    function composeTpose(st) {
      if (!progression.length) return;
      invalidateClearUndo(); // A3: a transpose invalidates any pending Clear-undo
      progression = progression.map(function (c) { return tpose(c, st); });
      cTpose += st;
      // Move the song key with the chords so the readout, diatonic palette and solo
      // scale never drift from what's actually sounding. If a key center exists
      // (explicit pick, or one derived earlier) shift its root by the same delta.
      // D-KEYLESS (m-guide-ia-20260704.md section 4.3): keyless STAYS keyless on
      // transpose - supersedes codex #90 V1's first-chord-fallback per operator
      // input I4. Accepted consequence: the Solo CTA no longer lights from a
      // keyless transpose alone; the pick-a-key CTA carries that path instead.
      if (songKey.root) {
        songKey.root = tpose(songKey.root, st);
      }
      renderProg(); renderKey();
      if (el.keyRoots) { buildKeyPicker(); renderKeyView(); buildGrid(); }
      // M-GUIDANCE (intermediate tier): "transpose moves the key with it" JIT
      // cue - play/index.html's renderTransposeTipNotable() listens for this.
      notifyGuidanceEvent('music:compose-transposed');
    }
    // MODAL INTERCHANGE (Phase 2). Re-harmonize the whole built progression to a
    // PARALLEL mode: same tonic, same chord ROOTS, but each chord re-QUALIFIED to the
    // target mode's degree quality. C Major I-IV-V (C F G) -> C Minor i-iv-v (Cm Fm Gm).
    // Distinct from transpose (composeTpose): transpose moves roots and keeps qualities;
    // this keeps roots and flips qualities. Called by the one key/mode filter (#keyModes)
    // whenever the mode changes with a progression present AND a key is explicitly set -
    // the keyless case (no root yet) is handled directly by the mode-chip handler via
    // the same pure fn, without resurrecting a root (D-KEYLESS, m-guide-ia-20260704.md
    // section 4). The mapping itself (best-effort: a chromatic/borrowed root is left
    // unchanged; a 7th extension re-bases onto the new triad quality) lives in the pure,
    // exported convertProgressionQualities() above (section 4.5) so both paths share it.
    function convertToMode(targetMode) {
      if (!progression.length || !MODES[targetMode]) return;
      invalidateClearUndo(); // A3: a mode change invalidates any pending Clear-undo
      // Parallel = same tonic. Use the explicit/derived song key root; else the first
      // chord's root. rootPc handles flat spellings; if it can't resolve, bail safely.
      var tonicRoot = songKey.root || (splitChord(progression[0]) || {}).root || null;
      if (tonicRoot == null || rootPc(tonicRoot) == null) return;
      progression = convertProgressionQualities(progression, targetMode, tonicRoot, songKey.mode);
      // Parallel interchange keeps the tonic fixed; only the mode changes. Roots do not
      // move, so cTpose (the transpose-from-origin readout) is intentionally untouched.
      songKey.root = tonicRoot;
      songKey.mode = targetMode;
      songKey.explicit = true;
      songKey.defaulted = false;
      keyPopoverOpen = false;
      renderProg(); renderKey(); buildKeyPicker(); renderKeyView(); buildGrid(); renderSuggest();
    }
    // ADAPTIVE chord surface (Phase 1, consolidated). ONE chord list with an "In key | All"
    // segmented toggle at the top that swaps the list's CONTENT (not two stacked sections):
    //   - "In key": the diatonic chords for the current song key (root + mode), labeled
    //     with Roman numerals. Default when a key is set.
    //   - "All": the full chromatic grid plus the chord-TYPE tabs (Major/Minor/7th/Maj7/
    //     Min7) as a sub-filter. Default when no key is set (and the In-key segment then
    //     prompts to pick a key).
    // The in-key palette lives ONLY here now (renderKeyView is title + the
    // Triads & Inversions link only - the solo scale + HSR chain moved to the
    // Studio), so the diatonic chords are never duplicated.
    // 'chordView' is the segmented-toggle state ('inkey' | 'all'); null = "follow the key"
    // (auto: in-key when a key is set, all otherwise). An explicit user tap pins it.
    var chordView = null;
    // 'allChordsActiveCat' persists which chromatic category tab (Major/Minor/7th/...)
    // is selected across re-renders, so switching tab doesn't reset to the first category.
    var allChordsActiveCat = Object.keys(CATS)[0] || "Major";
    // S-CHORD-COLLAPSE x UAT r5 F5 (operator 2026-07-19): chart visibility is a
    // SETTINGS choice now - the transient in-surface Shapes toggle is retired
    // ("once I'm clear what the chords are, I don't need the charts"). GLOBAL
    // key (person trait, crosses profiles), absent = follow the guidance level
    // (advanced collapses to chips, everyone else sees charts). Distinct from
    // music.diagram.pref.v1 (Dots|Patterns), which styles the diagrams that DO
    // render - this key decides whether they render at all.
    var CHARTS_KEY = 'music.chordCharts.v1'; // 'charts' | 'chips' | absent
    function chartsPref() { try { return localStorage.getItem(CHARTS_KEY); } catch (e) { return null; } }
    // The one effective-visibility rule both the palettes and the filmstrip key
    // off: an explicit pref wins outright; otherwise the level collapse decides.
    function chipsEffective(collapseActive) {
      var p = chartsPref();
      if (p === 'charts') return false;
      if (p === 'chips') return true;
      return !!collapseActive;
    }
    // Resolve the effective view: an explicit pin wins; otherwise follow the key.
    function effectiveChordView() {
      if (chordView === 'inkey' || chordView === 'all') return chordView;
      return songKey.root ? 'inkey' : 'all';
    }
    function buildGrid(opts) {
      opts = opts || {};
      if (!el.catChips || !el.buildGrid) return;
      var chips = el.catChips, grid = el.buildGrid;
      // FLATTENED layout split:
      //   #catChips  = the FIXED In-key|All toggle (stays in .composeTop, never scrolls).
      //   the scroll area (#composeChords) holds the LIST content: in-key lead, the
      //   All-chords type-tab row, and #buildGrid tiles - so only the list scrolls.
      // Redundant headers ("Chords in <key>", "All chords") are dropped: the key/mode chip
      // already shows the key, and the toggle already says which list you're in.
      chips.className = 'chips';
      chips.innerHTML = ''; grid.innerHTML = '';
      // Remove any list-content nodes a prior render appended to the scroll area,
      // keeping #buildGrid (the tiles container) and #suggest (the suggestion surface -
      // renderSuggest owns its content; it leads the scroll area per the UAT fold-in)
      // in place.
      var scroller = el.composeChords;
      if (scroller) {
        Array.prototype.slice.call(scroller.children).forEach(function (n) {
          if (n !== grid && n !== el.suggest && n !== el.composeHint) scroller.removeChild(n);
        });
      }
      var view = effectiveChordView();
      // Segmented control: In key | All. One tap pins the view (chordView), then re-render.
      // Stays in the FIXED #catChips.
      var seg = document.createElement('div'); seg.className = 'chordSeg';
      [['inkey', 'In key'], ['all', 'All']].forEach(function (pair) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'chordSegBtn' + (view === pair[0] ? ' on' : '');
        b.textContent = pair[1];
        b.setAttribute('aria-pressed', view === pair[0] ? 'true' : 'false');
        b.onclick = function () { chordView = pair[0]; buildGrid(); };
        seg.appendChild(b);
      });
      chips.appendChild(seg);

      // S-CHORD-COLLAPSE (operator friction 2026-07-16): at the ADVANCED
      // guidance level both palette grids render the compact suggChip token
      // (letter + roman) instead of full diagram tiles - the diagrams were
      // pushing the palette well below the fold. The two verbs are the SAME as
      // the diagram tiles' (tap = hear, + = add; S-COMPOSE-HEAR); the
      // Shapes toggle below flips the whole grid back to diagram tiles on
      // demand, so a shape is one tap away, never a scroll away.
      // Method-level guard (Volley 2 Medium #1): mirror reserveLabelSlot's
      // `typeof === 'function'` discipline so a partially-stubbed
      // window.ChordCollapse degrades to full diagrams instead of throwing.
      var collapse = !!(global.ChordCollapse && typeof global.ChordCollapse.active === 'function'
        && typeof global.ChordCollapse.chip === 'function' // chipTile calls it (Volley 3 Medium #2)
        && global.ChordCollapse.active());
      // UAT r5 F5: no in-surface Shapes chip - the chord-charts Settings pref
      // (chipsEffective above) owns visibility; play/index.html repaints the
      // grid via songbookRefreshCompose when the pref changes.
      var useChips = chipsEffective(collapse);
      // Always toggled (not only when useChips) so a level change or a Shapes
      // flip can never leave a stale chip-sizing class on the persistent grid.
      grid.classList.toggle('ccMode', useChips);
      // Compact chip for one palette chord: the shared ChordCollapse primitive
      // + the SAME hear/add pair every diagram tile gets. Roman is
      // gated on an ACTUAL key (explicit or inferred - the key chip displays
      // it either way): labelRoman's own no-key fallback labels vs
      // progression[0] (labelTonic), which on a cleared-key All view would be
      // a GUESSED roman - the goal spec's honest-omission rule forbids that
      // (Volley 2 High #2; the suggest row / progression slots keep their
      // pre-existing fallback semantics - out of this feature's scope).
      function chipTile(c) {
        return chooserChip(global.ChordCollapse.chip({
          chord: c, roman: songKey.root ? labelRoman(c) : '', display: dispChordName(c)
        }), c);
      }

      if (view === 'inkey') {
        if (!songKey.root) {
          // In-key view with no key set: a PROMINENT pick-a-key CTA (replaces the old
          // hint prose) - one tap opens the key panel right above. A short secondary
          // line keeps the All escape hatch discoverable.
          var cta = document.createElement('button');
          cta.type = 'button';
          cta.className = 'btn red pickKeyCta';
          cta.textContent = 'Pick a key';
          cta.onclick = function () { keyPopoverOpen = true; buildKeyPicker(); };
          var hint = document.createElement('p');
          hint.className = 'keyHint chordsHint';
          hint.textContent = 'Its chords will lead this list - or switch to All to browse every chord.';
          if (scroller) { scroller.insertBefore(cta, grid); scroller.insertBefore(hint, grid); }
          return;
        }
        var keyRoot = songKey.root, keyMode = songKey.mode;
        var leadWrap = document.createElement('div'); leadWrap.className = 'inKeyLead';
        // Operator UAT 2026-07-17 ("needs some barrier between suggested and
        // chords in key"): the suggested row flowed straight into the in-key
        // palette with nothing splitting the two groups (the All view gets its
        // split for free from the quality-chip row). A labeled section boundary
        // - the SAME .suggLbl primitive the suggested row uses, plus a top
        // hairline - makes the two zones read as two groups. This supersedes
        // the older "the key chip already names the key, so no list header"
        // rationale (KeyExplorer call below): the header's job here is group
        // separation, naming the key is the bonus. The key ROOT renders inside
        // an uppercase-transform opt-out span (.lblNote) so a flat accidental
        // survives ("Bb", never "BB" - note-spelling.md / a11y rule).
        var ikLbl = document.createElement('div'); ikLbl.className = 'suggLbl inKeyLbl';
        ikLbl.appendChild(document.createTextNode('Chords in '));
        var ikRoot = document.createElement('span'); ikRoot.className = 'lblNote';
        ikRoot.textContent = (global.Circle && global.Circle.preferredTonicName)
          ? global.Circle.preferredTonicName(keyRoot, keyMode) : keyRoot;
        ikLbl.appendChild(ikRoot);
        ikLbl.appendChild(document.createTextNode(' ' + String(keyMode || '')));
        leadWrap.appendChild(ikLbl);
        // The key's diminished chord closes the palette, marked quiet: it belongs to
        // the key (the Studio lists it too) but is rarely strummed, so it never
        // leads and suggestions still leave it out.
        var inKey = diatonicChords(keyRoot, keyMode).concat(dimChords(keyRoot, keyMode).filter(function (c) {
          return !pack || packHasChord(c);
        }));
        var quietDim = function (c, tile) {
          if (tile && tile.classList && /dim$/.test(c)) tile.classList.add('quietDim');
          return tile;
        };
        if (useChips) {
          // S-CHORD-COLLAPSE: compact chip palette - needs no KeyExplorer (the
          // chip is name + roman, both derived right here), so this branch
          // also covers the no-KeyExplorer degraded path.
          var ccWrap = document.createElement('div'); ccWrap.className = 'ccChips';
          inKey.forEach(function (c) {
            ccWrap.appendChild(quietDim(c, chipTile(c)));
          });
          leadWrap.appendChild(ccWrap);
        } else if (global.KeyExplorer) {
          var keItems = inKey.map(function (c) {
            return { chord: c, roman: labelRoman(c) };
          });
          // No 'label' opt: the key/mode chip already names the key, so no list header.
          global.KeyExplorer.renderChords(leadWrap, keItems, {
            diagram: function (c) { return quietDim(c, chooserTile(c)); } // wires its own hear + add, so no onTap here
          });
        } else {
          // Fallback when KeyExplorer isn't loaded: render the diatonic palette as plain
          // chord tiles into #buildGrid (mirrors the All view's tile render) so In-key is
          // never blank and degrades gracefully.
          inKey.forEach(function (c) {
            grid.appendChild(quietDim(c, chooserTile(c)));
          });
        }
        if (scroller) scroller.insertBefore(leadWrap, grid);
        return;
      }

      // "All" view: the scrollable chord-TYPE tab row (the sub-filter), then the matching
      // chromatic chord tiles in #buildGrid. No "All chords" header (redundant w/ toggle).
      var tabRow = document.createElement('div'); tabRow.className = 'catTabRow';
      Object.keys(CATS).forEach(function (cat) {
        var b = document.createElement('button');
        b.className = 'chip' + (cat === allChordsActiveCat ? ' on' : '');
        b.textContent = cat;
        // UAT U6 (2026-07-04): tapping a quality chip flags this rebuild as a
        // filter tap so the anchor below only fires here - never on the FIRST
        // render of the All view (which should stay at its natural scroll spot).
        b.onclick = function () { allChordsActiveCat = cat; buildGrid({ anchorFilterRow: true }); };
        tabRow.appendChild(b);
      });
      if (scroller) scroller.insertBefore(tabRow, grid);
      (CATS[allChordsActiveCat] || []).forEach(function (c) {
        // S-CHORD-COLLAPSE: same chip-vs-tile fork as the in-key palette;
        // chipTile itself gates the roman on songKey.root, so an un-keyed
        // All view honestly shows letter-only chips - never a roman guessed
        // vs progression[0] via labelRoman's labelTonic fallback (Volley 2
        // High #2; the goal spec's honest-omission rule).
        // P2-1 (2026-07-23): the diagram-tile (non-chip) branch was missing the
        // displayName arg chipTile's `display: dispChordName(c)` already passes -
        // a keyed All view showed the raw canonical-sharp TOKEN (A#) while the
        // chip branch and the In-key view showed the key-aware Bb on the same
        // screen. dispChordName no-ops (returns c unchanged) when no key is set,
        // so this is safe for the keyless All-browse case too.
        grid.appendChild(useChips ? chipTile(c) : chooserTile(c));
      });
      // UAT U6 (2026-07-04, operator Pixel walkthrough): tapping a quality filter
      // (Major/Minor/7th/Maj7/Min7) rebuilds #catTabRow + #buildGrid in place, but
      // the scroll area (#composeChords) was snapping back near the top afterward -
      // re-surfacing the #suggest starter strip and hiding the just-tapped filter
      // row + its results below the fold. Anchor the filter row to the top of the
      // visible scroll area instead, so results are immediately visible and the
      // suggestion strip scrolls above. Instant jump (behavior:'auto') - a smooth
      // animation here read as jank on the actual tap, not "the filter I tapped".
      if (opts.anchorFilterRow && tabRow) tabRow.scrollIntoView({ block: 'start', behavior: 'auto' });
    }

    /* ---- Key: pick a key -> its diatonic chord palette (the solo scale/HSR
     * moved to the Studio; the fly-out links out via Triads & Inversions) ----
     * Persistent compact key bar (replaces the old collapse): the current-key chip and
     * the maj/min mode toggle are ALWAYS visible - one tap changes major<->minor, never
     * hidden. The 12-root grid is an on-demand popover, opened by tapping the key chip
     * and closed on selection; tapping the already-selected mode re-confirms and
     * closes it (a no-op re-harmonize guard, not a toggle). */
    // Default to C major so Compose opens in the In-key view with real, tappable
    // chords - "get to work immediately" (operator override of D-KEYLESS, 2026-07-10,
    // made knowingly: the key stays fully changeable / clearable / transposable, so the
    // keyless capability is preserved - only the DEFAULT changed). compose-key-system.md D-DEFAULT-C.
    // `defaulted` (UAT r5 F1, 2026-07-19): the landing default is NOT a user
    // decision. A defaulted key FOLLOWS the music (auto-infer on add, song-derived
    // on the canvas / Continue building); any deliberate key act (root pick, mode,
    // pattern, clear) drops the flag and pins the key for real. Without it the
    // untouched C outranked the music everywhere - templates realized in C while
    // the operator was building in A.
    var songKey = { root: "C", mode: "Major", explicit: true, defaulted: true };
    var keyPopoverOpen = false; // the 12-root grid popover - opens on chip tap, closes on pick
    function buildKeyPicker() {
      if (!el.keyRoots || !el.keyModes) return;
      // Fixed-width key/mode chip: injected once into the button bar (#keyChipSlot). It
      // does double duty - shows the current key (root + abbreviated mode, so it reads as
      // the transpose readout: songKey.root moves with every transpose) AND toggles the
      // fly-out (#keyFlyout: the 12 roots + the mode toggle + the Triads & Inversions link).
      // Abbreviated mode (Maj/Min/Mixo/Dor) keeps it short for the fixed width; the fixed
      // width (.keyPickerCompact in CSS) means "C Maj" and "G# Mixo" render the same size,
      // so the button bar never jumps as the key name changes.
      var chip = document.getElementById('keyPickerCompact');
      if (!chip) {
        var anchor = el.keyChipSlot;
        if (anchor) {
          chip = document.createElement('button');
          chip.type = 'button';
          chip.id = 'keyPickerCompact';
          chip.className = 'keyPickerCompact';
          anchor.appendChild(chip);
        }
      }
      if (chip) {
        chip.hidden = false;
        chip.setAttribute('aria-expanded', keyPopoverOpen ? 'true' : 'false');
        chip.setAttribute('aria-controls', 'keyFlyout');
        chip.setAttribute('aria-haspopup', 'true');
        chip.title = 'Key / mode - tap to change';
        // 'shifted' lights the chip when you've transposed off the key you built in
        // (net shift mod an octave), mirroring the old #cKey readout indicator.
        var chipShift = (((cTpose % 12) + 12) % 12) !== 0;
        chip.classList.toggle('shifted', chipShift);
        // Guarded lookup: a bad persisted/imported mode must degrade to the
        // raw string, never hard-crash the key picker on `.label` of undefined.
        var chipMode = MODE_SHORT[songKey.mode] || (MODES[songKey.mode] && MODES[songKey.mode].label) || escHTML(String(songKey.mode || ''));
        // Placeholder is short ("Key") so it fits the fixed-width chip without clipping;
        // the title attr carries the full "Key / mode - tap to change" affordance.
        // FORK-4 removal: the chip shows the preferred enharmonic key name
        // (A# major displays as Bb); songKey.root stays the canonical token.
        var chipRoot = (global.Circle && global.Circle.preferredTonicName)
          ? global.Circle.preferredTonicName(songKey.root, songKey.mode) : songKey.root;
        chip.innerHTML = songKey.root
          ? (chipRoot + ' <span class="kpcMode">' + chipMode + '</span> <span class="kpcCaret" aria-hidden="true">▾</span>')
          : ('Key <span class="kpcCaret" aria-hidden="true">▾</span>');
        chip.onclick = function () { keyPopoverOpen = !keyPopoverOpen; buildKeyPicker(); };
      }
      // The fly-out (roots + mode toggle + Triads & Inversions link) opens/closes with the chip.
      if (el.keyFlyout) el.keyFlyout.hidden = !keyPopoverOpen;
      // Picking a key and picking chords are mutually exclusive - hide the chord
      // picker (In-key/All toggle + chord list + solo-backing CTA) while the
      // key/mode fly-out is open, so the fly-out uses that freed height and the
      // Compose tab fits with no vertical scroll.
      var cwrap = el.keyFlyout && el.keyFlyout.closest ? el.keyFlyout.closest('.composeWrap') : null;
      if (cwrap) cwrap.classList.toggle('keyOpen', keyPopoverOpen);
      // Root grid is always visible INSIDE the fly-out now (no separate popover).
      el.keyRoots.hidden = false;
      el.keyRoots.innerHTML = '';
      ROOTS.forEach(function (r) {
        var b = document.createElement('button');
        b.className = 'chip rootChip' + (r === songKey.root ? ' on' : '');
        // S-KEYPICKER-PREFERRED (operator UAT 2026-07-10: "key selector drift -
        // shows sharps only. SSOT"): a root chip in the KEY picker names a KEY,
        // so it displays the preferred tonic name from the ONE provider
        // (Circle.preferredTonicName - the same call the compact chip below
        // already makes). Mode-aware: the current mode picks the name (A# major
        // -> Bb, but D# minor stays D#m-territory). r stays the canonical token
        // for identity/storage/transpose. Resolves IV-2 (the flat-keys mock).
        b.textContent = (global.Circle && global.Circle.preferredTonicName)
          ? global.Circle.preferredTonicName(r, songKey.mode || 'Major') : r;
        b.setAttribute('aria-pressed', r === songKey.root ? 'true' : 'false');
        b.onclick = function () {
          invalidateClearUndo(); // A3: a key (root) change invalidates any pending Clear-undo
          // Picking a root sets the explicit key and KEEPS the panel open so the mode
          // can be chosen in the same visit (root -> mode is one gesture; the old
          // close-on-root-pick forced a reopen to get minor). A mode tap - or re-tapping
          // the current mode as a "confirm" - closes it. Tapping the currently-selected
          // root clears the key (and stays open for a fresh pick).
          if (songKey.root === r) {
            // Clear the key (context only) - NEVER transpose on clear; the chords stay put.
            songKey.root = null; songKey.explicit = false; songKey.defaulted = false;
            keyPopoverOpen = true;
          } else {
            // Pick a NEW root. If a progression exists, transpose it by the semitone
            // delta between the OLD song-key tonic and the new root. The old tonic is the
            // explicit song key if one was picked; otherwise (a freely-built progression
            // with no key yet) derive it from the first chord's root so picking a key
            // TRANSPOSES the chords into that key instead of just relabeling them. Take
            // the shorter direction around the circle so the shapes move minimally.
            var oldRoot = songKey.root ||
              (progression.length ? ((splitChord(progression[0]) || {}).root || null) : null);
            if (progression.length && oldRoot) {
              var op = rootPc(oldRoot), np = rootPc(r);
              if (op != null && np != null) {
                var delta = ((np - op) % 12 + 12) % 12;
                if (delta > 6) delta -= 12; // shift the short way
                if (delta !== 0) {
                  progression = progression.map(function (c) { return tpose(c, delta); });
                  cTpose += delta; // keep the transpose readout's net-shift accounting consistent
                }
              }
            }
            songKey.root = r; songKey.explicit = true; songKey.defaulted = false;
            // stays open (keyPopoverOpen untouched) - the mode tap completes the gesture
          }
          // Picking/clearing a key resets the chord-list view to "follow the key": a set
          // key -> In key, a cleared key -> All. (An explicit segment tap re-pins it.)
          chordView = null;
          renderProg(); renderKey(); buildKeyPicker(); renderKeyView(); buildGrid();
        };
        el.keyRoots.appendChild(b);
      });
      // maj/min (and the wider mode set) toggle - ALWAYS visible, one tap.
      el.keyModes.hidden = false;
      el.keyModes.innerHTML = '';
      Object.keys(MODES).forEach(function (mk) {
        var b = document.createElement('button');
        b.className = 'chip' + (mk === songKey.mode ? ' on' : '');
        b.textContent = MODES[mk].label;
        b.setAttribute('aria-pressed', mk === songKey.mode ? 'true' : 'false');
        b.onclick = function () {
          // Re-tapping the CURRENT mode is a no-op confirm: change nothing. With a
          // root set the gesture is complete - close the panel. With NO root yet
          // (F12 dead-chip fix, m-guide-ia-20260704.md section 4.1) the chip is
          // already the selected one; still re-render so it stays visibly live/on
          // and the panel stays open for a real pick, instead of doing nothing.
          if (mk === songKey.mode) {
            if (songKey.root) { keyPopoverOpen = false; buildKeyPicker(); }
            else { buildKeyPicker(); }
            return;
          }
          // A real mode change re-harmonizes the built progression (solo-practice
          // scope): the one key/mode filter keeps the chords in sync - a root change
          // transposes, a mode change re-qualifies.
          if (songKey.root) {
            // Explicit key: convertToMode owns convert + set root/mode/explicit +
            // close + full re-render (unchanged path). If the progression is empty
            // there's nothing to harmonize, so just set the mode and close (root +
            // mode both chosen = the gesture is done).
            if (progression.length) {
              convertToMode(mk); // invalidates internally
            } else {
              invalidateClearUndo(); // A3: a mode change invalidates any pending Clear-undo
              // A mode tap is a deliberate key act like a root tap: it pins the key,
              // or the landing C major outranks it on the next added chord.
              songKey.mode = mk; songKey.explicit = true; songKey.defaulted = false;
              keyPopoverOpen = false;
              renderKey(); buildKeyPicker(); renderKeyView(); renderProg(); buildGrid();
            }
          } else {
            // D-KEYLESS mode-change (m-guide-ia-20260704.md section 4.2): no root yet,
            // so re-qualify the progression around the FIRST CHORD's root (the tonic
            // labelRoman already measures against) via the shared pure fn - but the
            // root itself STAYS null (no resurrection, unlike the old unconditional
            // convertToMode call) and the panel stays OPEN so mode taps keep landing.
            invalidateClearUndo(); // A3: a mode change invalidates any pending Clear-undo
            if (progression.length) {
              var firstChordRoot = (splitChord(progression[0]) || {}).root || null;
              if (firstChordRoot) {
                progression = convertProgressionQualities(progression, mk, firstChordRoot, songKey.mode);
              }
              songKey.mode = mk;
              renderProg(); renderKey(); buildKeyPicker(); renderKeyView(); buildGrid(); renderSuggest();
            } else {
              songKey.mode = mk;
              renderKey(); buildKeyPicker(); renderKeyView(); renderProg(); buildGrid();
            }
          }
        };
        el.keyModes.appendChild(b);
      });
      if (el.keyClear) el.keyClear.hidden = !songKey.root;
    }
    // M-EAR wave 1: the Compose key-preview's active scale-audition handle -
    // declared immediately outside renderKeyView (mirrors tracks.js's
    // studioSound var, same reasoning) so a NEW renderKeyView() call (a
    // key/mode change) can silence a playback a PREVIOUS call started,
    // before the DOM subtree it was marking gets wiped below.
    var composeSound = null;
    function renderKeyView() {
      if (composeSound) { composeSound.stop(); composeSound = null; }
      if (!el.keyView) return;
      el.keyView.innerHTML = '';
      if (el.keyClear) el.keyClear.hidden = !songKey.root;
      // #keyView lives INSIDE the key/mode fly-out (below the roots + mode toggle).
      // The fly-out is a pure key/mode PICKER (locked decision: the Studio owns the
      // fretboard + guidance cards + chord-tone targeting) - the I-IV-V HSR chain
      // stays out entirely. What it DOES carry (M-GUIDE W3b): a lightweight, purely
      // decoupled solo-scale PREVIEW (chip row + notes + one-line caption) so you
      // can preview what you'd solo with before ever opening the Studio - plus the
      // key readout line and the "Triads & Inversions" deep-dive link.
      if (!songKey.root) return; // the 12-root grid above IS the empty-state CTA
      var keyRoot = songKey.root, keyMode = songKey.mode; // local aliases for this render
      var title = document.createElement('div'); title.className = 'keyTitle';
      // S-KEYPICKER-PREFERRED: the key readout displays the preferred key name
      // (the same provider the compact chip + root grid use) - picking Bb must
      // never read back as "A# Major" one line below.
      var dispKeyRootName = (global.Circle && global.Circle.preferredTonicName)
        ? global.Circle.preferredTonicName(keyRoot, keyMode) : keyRoot;
      title.innerHTML = '<strong>' + dispKeyRootName + ' ' + ((MODES[keyMode] && MODES[keyMode].label) || escHTML(keyMode)) + '</strong> <span>' + (MODE_HINT[keyMode] || '') + '</span>';
      el.keyView.appendChild(title);
      // M-GUIDE W3b: solo-scale PREVIEW row - DECOUPLED (isolation-tested below).
      // A chip tap here re-renders ONLY this block; it never touches songKey,
      // progression, the In-key palette, or the grid, and nothing persists across
      // renders (every renderKeyView() call defaults back to the mode's own
      // scale). See engineering-wiki/systems/compose-key-system.md.
      (function renderSoloChips() {
        var wrap = document.createElement('div');
        var chipsRow = document.createElement('div'); chipsRow.className = 'keySoloScale';
        var notesLine = document.createElement('div'); notesLine.className = 'keySoloNotes';
        // S-CHIPS-PLUS: a degrees line under the notes line (P5 W3 verdict -
        // "how do these notes function", not just their names). Same styling
        // family as the Practice Studio's degree glyphs (tracks.js
        // studioTheory/soloBundle -> Circle.scaleDegrees/soloScaleDegrees).
        var degreesLine = document.createElement('div'); degreesLine.className = 'keySoloDegrees'; degreesLine.hidden = true;
        var frameLine = document.createElement('div'); frameLine.className = 'keySoloFrame'; frameLine.hidden = true;
        // M-EAR wave 1: per-note tokens (data-i) on notesLine/degreesLine so
        // onNote(i) can bounce a .sounding marker across them, plus the
        // play/stop toggle - composes the SAME .iconBtn.soundToggle primitive
        // the Studio scale panel uses (tracks.js), not a one-off look
        // (Element Consistency Law). notesRow puts the toggle beside the
        // notes line without an extra vertical row (one-screen-above-the-fold).
        var notesRow = document.createElement('div'); notesRow.className = 'keySoloNotesRow';
        var soundToggle = document.createElement('button');
        soundToggle.type = 'button'; soundToggle.className = 'iconBtn soundToggle keySoloSoundToggle';
        soundToggle.setAttribute('aria-label', 'Hear this scale'); soundToggle.setAttribute('aria-pressed', 'false');
        soundToggle.innerHTML = PLAY_SVG;
        var curNotes = null; // the currently-selected chip's note names (for the toggle to derive pcs from)
        function renderNoteTokens(notes) {
          return notes.map(function (n, i) { return '<span class="soundNote" data-i="' + i + '">' + escHTML(n) + '</span>'; }).join(' ');
        }
        function renderDegreeTokens(degrees) {
          return (degrees || []).map(function (d, i) { return '<span class="soundNote" data-i="' + i + '">' + escHTML(d) + '</span>'; }).join(' ');
        }
        function clearSoundMarks() {
          [notesLine, degreesLine].forEach(function (c) {
            Array.prototype.forEach.call(c.querySelectorAll('.sounding'), function (m) { m.classList.remove('sounding'); });
          });
        }
        function markSoundingNote(i) {
          [notesLine, degreesLine].forEach(function (c) {
            var m = c.querySelector('[data-i="' + i + '"]');
            if (m) m.classList.add('sounding');
          });
        }
        function setSoundToggle(on) {
          soundToggle.classList.toggle('on', on);
          soundToggle.setAttribute('aria-pressed', on ? 'true' : 'false');
          soundToggle.setAttribute('aria-label', on ? 'Stop' : 'Hear this scale');
          soundToggle.innerHTML = on ? STOP_SVG : PLAY_SVG;
        }
        // Chip switch and any renderKeyView() re-render (key/mode change, the
        // popover closing - see the MutationObserver below) all stop playback
        // (implementation note #3, M-EAR wave 1 spec) - this is the ONE place
        // that does it for the Compose preview.
        function stopComposeSound() {
          if (composeSound) { composeSound.stop(); composeSound = null; }
          setSoundToggle(false);
          clearSoundMarks();
        }
        soundToggle.onclick = function () {
          if (composeSound) { stopComposeSound(); return; }
          if (!global.Sound || !curNotes) return;
          // noteToPc (module scope, above) - the same generic note-name ->
          // pitch-class parser chord transposition already uses.
          var pcs = curNotes.map(noteToPc).filter(function (p) { return p !== null; });
          if (!pcs.length) return;
          setSoundToggle(true);
          composeSound = global.Sound.playScale(pcs, {
            onNote: function (i) { clearSoundMarks(); markSoundingNote(i % pcs.length); },
            onStop: function () { composeSound = null; setSoundToggle(false); clearSoundMarks(); }
          });
        };
        var scaleLabel = (MODES[keyMode] && MODES[keyMode].label) || escHTML(String(keyMode));
        var CHIPS = [
          { id: 'mode', label: scaleLabel },
          { id: 'pentMajor', label: 'Pent major' },
          { id: 'pentMinor', label: 'Pent minor' },
          { id: 'blues', label: 'Blues' }
        ];
        // Blues-key dedup: when the KEY's own mode is already Blues, the standalone
        // Blues chip would just re-select the identical 6-note scale under a second
        // button - drop it (mirrors the Practice Studio's th.scaleMode === 'blues' fold).
        // S-CHIPS-PLUS (P5 W3 verdict): the freed 4th slot becomes Mixolydian - the
        // dominant-scale option a player actually reaches for over I7-IV7-V7 (Blues'
        // own harmonizing palette is I7/IV7/V7, Circle.BLUES_KEY). Non-Blues keys
        // keep their 4th chip as Blues, unchanged.
        if (canonMode(keyMode) === 'Blues') {
          CHIPS = CHIPS.filter(function (c) { return c.id !== 'blues'; });
          CHIPS.push({ id: 'mixolydian', label: 'Mixolydian' });
        }
        var curChipId = 'mode';
        function renderChips() {
          chipsRow.innerHTML = CHIPS.map(function (c) {
            return '<button type="button" class="chip' + (curChipId === c.id ? ' on' : '') + '" data-soloscale="' + escHTML(c.id) + '">' + escHTML(c.label) + '</button>';
          }).join('');
          Array.prototype.forEach.call(chipsRow.querySelectorAll('.chip'), function (b) {
            b.onclick = function () { selectChip(b.getAttribute('data-soloscale')); };
          });
        }
        function selectChip(scaleId) {
          var notes = soloChipScale(keyRoot, keyMode, scaleId);
          if (!notes) return; // unresolvable -> keep whatever was already on-screen
          // M-EAR wave 1 (implementation note #3): a scale-chip switch always
          // stops any in-progress audition - the sounding scale is about to
          // change out from under the marker.
          stopComposeSound();
          curChipId = scaleId;
          curNotes = notes;
          renderChips();
          notesLine.innerHTML = 'Solo over it - <strong>' + renderNoteTokens(notes) + '</strong>';
          // Degrees are best-effort labeling only - notes already resolved above,
          // so a null/empty degrees result just hides the line, never blocks the chip.
          var degrees = soloChipDegrees(keyMode, scaleId);
          if (degrees && degrees.length) { degreesLine.innerHTML = renderDegreeTokens(degrees); degreesLine.hidden = false; }
          else { degreesLine.textContent = ''; degreesLine.hidden = true; }
          // S-REL-NAMES (U23): keyRoot (this render's own key) names any
          // {relMinor}/{relMajor} token in the caption text.
          var caption = soloChipCaption(scaleId, keyRoot);
          if (caption) { frameLine.textContent = caption; frameLine.hidden = false; }
          else { frameLine.textContent = ''; frameLine.hidden = true; }
        }
        renderChips();
        selectChip('mode'); // default every render: the key's own scale, never persisted
        notesRow.appendChild(notesLine); notesRow.appendChild(soundToggle);
        wrap.appendChild(chipsRow); wrap.appendChild(notesRow); wrap.appendChild(degreesLine); wrap.appendChild(frameLine);
        el.keyView.appendChild(wrap);
        // Closing the key/mode flyout popover (buildKeyPicker toggles
        // el.keyFlyout.hidden - out of this function's grant, so observed
        // rather than hooked directly) also silences an in-progress preview -
        // "tab/surface change" (implementation note #3) for the one teardown
        // path that doesn't re-run renderKeyView() itself. One-shot: the next
        // renderKeyView() call rebuilds this whole block and re-observes.
        try {
          if (typeof MutationObserver !== 'undefined' && el.keyFlyout) {
            var mo = new MutationObserver(function () {
              if (el.keyFlyout.hidden) { stopComposeSound(); mo.disconnect(); }
            });
            mo.observe(el.keyFlyout, { attributes: true, attributeFilter: ['hidden'] });
          }
        } catch (e) {}
      })();
      // Carry the current instrument AND key so the inversions page opens in context -
      // same instrument profile, pre-selected to this key. mode rides along too so a
      // future minor-cycle variant can read it; the page ignores params it doesn't use.
      var more = document.createElement('a');
      more.className = 'hsrMore';
      var invParams = [];
      if (PROFILE_ID) invParams.push('p=' + encodeURIComponent(PROFILE_ID));
      invParams.push('key=' + encodeURIComponent(keyRoot));
      invParams.push('mode=' + encodeURIComponent(keyMode));
      more.href = 'triad-inversions.html?' + invParams.join('&');
      more.textContent = 'Triads & Inversions →';
      // Open the deep-dive as a full-screen in-app modal (iframe) instead of
      // navigating away - mirrors the curate-videos overlay. The href stays as a
      // no-JS / direct-open fallback; the iframed page self-themes off
      // music.theme.v1, so it matches Light/Dark. Registers with NavHistory so
      // Android back closes the modal, not the app.
      more.onclick = function (e) {
        e.preventDefault();
        var url = more.getAttribute('href');
        var ov = document.getElementById('invModal');
        if (!ov) {
          ov = document.createElement('div');
          ov.id = 'invModal';
          ov.className = 'invModal';
          ov.innerHTML = '<div class="invModal-box" role="dialog" aria-modal="true" aria-label="Triads & Inversions">'
            + '<button class="invModal-x" type="button" aria-label="Close">' + CLOSE_SVG + '</button>'
            + '<iframe class="invModal-frame" title="Triads & Inversions"></iframe></div>';
          document.body.appendChild(ov);
          var close = function () { ov.classList.remove('on'); var f = ov.querySelector('.invModal-frame'); if (f) f.removeAttribute('src'); };
          ov._close = close;
          ov.querySelector('.invModal-x').onclick = function () { if (window.NavHistory) window.NavHistory.dismiss(); else close(); };
          ov.onclick = function (ev) { if (ev.target === ov) { if (window.NavHistory) window.NavHistory.dismiss(); else close(); } };
        }
        ov.querySelector('.invModal-frame').src = url;
        ov.classList.add('on');
        if (window.NavHistory) window.NavHistory.open('inversions', ov._close);
      };
      el.keyView.appendChild(more);
    }

    function suggestFor(ch) {
      var known = S.followersOf(SUGG, ch);
      return known.length ? known : ["C", "G", "Am", "F"];
    }
    function suggestNext(seq) {
      if (!seq.length) return [];
      var last = seq[seq.length - 1], score = {};
      suggestFor(last).forEach(function (c, i) { score[c] = (score[c] || 0) + (10 - i); });
      seq.forEach(function (ch) { suggestFor(ch).forEach(function (c, i) { score[c] = (score[c] || 0) + (4 - Math.min(i, 3)); }); });
      return Object.keys(score).filter(function (c) {
        // only suggest chords the pack can render; if no pack, allow all named chords
        return (pack ? packHasChord(c) : true) && c !== last;
      }).sort(function (a, b) { return score[b] - score[a]; }).slice(0, 5);
    }
    // a COMPACT tappable suggestion chip: chord name + its interval (Roman) label, no
    // fretboard diagram - so "Next chord" stays a few short rows instead of eating the
    // viewport. (The full shapes live in "All chords" / the key palette.) `completes`
    // accent-highlights the chip that finishes a famous progression. The progression
    // NAME itself is deliberately not rendered - the caption blew the chip width and
    // wrapped the row; the glow alone carries the nudge.
    function suggChip(c, tonic, completes) {
      var chip = document.createElement('button');
      chip.type = 'button';
      // S-SUGG-DIFFERENTIATE: sugg-reco marks this as one of the app's
      // theory-ranked "Suggested Chords" - the ONLY caller of suggChip() is
      // renderSuggest's picks loop below, so every chip built here is a
      // ranked recommendation, never a browse-palette tile. CSS (songbook.css)
      // gives it a small marker dot on the existing accent tint and tones the
      // browse palette (.ccChip, chord-collapse.js) neutral instead - emphasis
      // on the recommendation, never a new hue. Display only: ranking/order
      // stay whatever suggestNext/mergeSuggestionRow computed.
      chip.className = 'suggChip sugg-reco' + (completes ? ' complete' : '');
      var rn = labelRoman(c);
      var html = '<span class="scName">' + escHTML(dispChordName(c)) + '</span>';
      if (rn) html += '<span class="scRn">' + escHTML(rn) + '</span>';
      chip.innerHTML = html;
      return chooserChip(chip, c);
    }
    // Compose's own hint (context-hints.js), under the suggestions: what the
    // chords so far are doing, or how to begin.
    var composeHintState = { open: false };
    function renderComposeHint() {
      var CH = global.ContextHints, host = el.composeHint;
      if (!CH || !host) return;
      var GL = guidanceLevelRef(), root = songKey.root, mk = canonMode(songKey.mode);
      var d = { level: GL ? GL.get() : null, chords: progression.map(dispChordName) };
      if (root && MODES[mk]) {
        var deg = function (list) { return chordsFromDegrees(root, mk, list).map(dispChordName); };
        // Only a pattern the next chord really finishes, not one it merely continues.
        var fin = completions(progression, root, mk).filter(function (c) {
          return PROGRESSIONS.some(function (p) { return p.name === c.name && p.degrees.length === progression.length + 1; });
        })[0], lastRoot = progression.length && splitChord(progression[progression.length - 1]);
        d.home = deg([0])[0];
        d.endsHome = !!lastRoot && rootPc(lastRoot.root) === rootPc(root) && chordInKey(progression[progression.length - 1], root, mk);
        d.key = (global.Circle && global.Circle.preferredTonicName ? global.Circle.preferredTonicName(root, String(songKey.mode).toLowerCase()) : root) + ' ' + MODES[mk].label.toLowerCase();
        d.romans = progression.map(labelRoman);
        d.outside = progression.filter(function (c, i) { return progression.indexOf(c) === i && !chordInKey(c, root, mk); }).map(dispChordName);
        // What pulls home: V in major, V7 in blues, the flat 7 chord in the rest.
        d.lead = deg([mk === 'Major' ? 4 : mk === 'Blues' ? 2 : 6])[0];
        d.starter = mk === 'Major' ? deg([0, 4, 5, 3]) : mk === 'Minor' ? deg([0, 5, 2, 6]) : null;
        // Borrowed from the parallel key: bVII and iv in major, IV in minor.
        d.borrow = mk === 'Major' ? [tpose(root, 10), tpose(root, 5) + 'm'].map(dispChordName)
          : mk === 'Minor' ? [dispChordName(tpose(root, 5))] : null;
        d.finish = fin && { chord: dispChordName(fin.chord), name: fin.name };
      }
      CH.paint(host, CH.compose(d), composeHintState);
    }
    if (global.addEventListener) global.addEventListener('music:guidance-level', function () {
      renderComposeHint();
      if (STATE.current && currentTab === 'practice') renderPractice();
    });
    function loopKey() {
      return songKey.root && !songKey.defaulted ? { root: songKey.root, mode: songKey.mode.toLowerCase() } : RECIPES.home(songStyle());
    }
    function styleLoops() {
      var seen = {}, out = [];
      ['Verse', 'Chorus'].forEach(function (l) {
        RECIPES.options(songStyle(), loopKey(), l).forEach(function (o) {
          var k = o.seq.join(' ');
          if (!seen[k] && o.seq.length <= COMPOSE_MAX) { seen[k] = true; out.push(Object.assign({ label: l.toLowerCase() }, o)); }
        });
      });
      return out.slice(0, 4);
    }
    function loadLoop(o) {
      var k = loopKey();
      invalidateClearUndo();
      songKey.root = k.root; songKey.mode = canonMode(k.mode); songKey.explicit = true; songKey.defaulted = false;
      keyPopoverOpen = false;
      progression = o.seq.slice(); cTpose = 0; savedComposeId = null;
      renderProg(); renderKey();
      if (el.keyRoots) { buildKeyPicker(); renderKeyView(); buildGrid(); }
    }
    // The empty strip's way into a whole song: pick a style, or just tap. A parked
    // draft already has its own way back (the draft chip), so it shows one door.
    function renderWriteRow() {
      if (songSections.length) return;
      var row = document.createElement('div'); row.className = 'songAdd composeWrite';
      var btn = document.createElement('button'); btn.type = 'button'; btn.id = 'composeWriteBtn'; btn.className = 'btn ghost songAddBtn';
      btn.textContent = 'Write a song';
      composeWireTap(btn, function () { setComposeMode('song'); });
      row.appendChild(styleSelect('composeStyleSel')); row.appendChild(btn);
      el.suggest.appendChild(row);
    }
    function renderSuggest() {
      if (!el.suggest) return;
      renderComposeHint();
      el.suggest.innerHTML = '';
      if (progression.length === 0) {
        // S-COMPOSE-CALM adaptive default (operator interview 2026-07-19): an
        // ADVANCED player lands on the dense chord palette - the starter cards
        // are beginner/intermediate scaffolding, noise at the top of a
        // maestro's screen. Level gates EMPHASIS here, not access: starters
        // are one In-key browse away regardless.
        var GLs = guidanceLevelRef();
        if (GLs && GLs.get && GLs.get() === 'advanced') { renderWriteRow(); return; }
        // Empty state: show common progressions so the user has
        // actionable one-tap starters. #suggest leads the SCROLLING chord list (folded
        // in with the In key / All content) so the fixed top region stays short.
        var lbl = document.createElement('div'); lbl.className = 'suggLbl';
        lbl.textContent = 'Start with a common progression';
        el.suggest.appendChild(lbl);
        var row = document.createElement('div'); row.className = 'progPickRow';
        // A style the player chose puts its own loops first, in that style's key.
        if (songRecipe.style) styleLoops().forEach(function (o) {
          var b = document.createElement('button'); b.className = 'progPick'; b.type = 'button';
          b.innerHTML = '<span class="ppRoman">' + o.roman.join(' ') + '</span><span class="ppName">' + songStyle().name + ' ' + o.label + '</span>';
          b.onclick = function () { loadLoop(o); };
          row.appendChild(b);
        });
        PROGRESSIONS.forEach(function (p) {
          var b = document.createElement('button'); b.className = 'progPick'; b.type = 'button';
          // A Blues starter carries its own short p.preview ('I7 IV7 V7') - the
          // generic per-slot derivation below is Major-diatonic-only and would
          // mislabel a 12-bar/quick-change fill (12 slots collapsing to 3 romans).
          var roman = p.preview || chordsFromDegrees('C', 'Major', p.degrees)
            .map(function (c) { return global.Circle && global.Circle.romanFor ? global.Circle.romanFor(c, 'C') : c; })
            .join(' ');
          b.innerHTML = '<span class="ppRoman">' + roman + '</span><span class="ppName">' + p.name + '</span>';
          b.onclick = function () { loadProgression(p); };
          row.appendChild(b);
        });
        // Same horizontal-scroll affordance as the Library filter strips: wrap
        // the starter row so its off-screen progressions get the edge fade +
        // tappable snap-to-end chevron (scroll-hint.js). Tight variant keeps
        // #suggest's own spacing (no added wrapper margin).
        var progWrap = document.createElement('div');
        progWrap.className = 'chipScrollWrap chipScrollWrap--tight';
        progWrap.appendChild(row);
        el.suggest.appendChild(progWrap);
        renderWriteRow();
        if (global.ScrollHint) global.ScrollHint.autowire(el.suggest);
        return;
      }
      var tonic = labelTonic();
      // PROGRESSION-AWARE highlight: a chord that COMPLETES a famous progression is
      // flagged right inside the normal "add a chord" list with an accent glow -
      // no separate rows, no forced vertical, no caption. De-duped per chord.
      var comps = completions(progression, tonic, songKey.root ? songKey.mode : "Major");
      var completeBy = {};
      comps.forEach(function (cmp) {
        (completeBy[cmp.chord] = completeBy[cmp.chord] || []).push(cmp.name);
      });

      // C4 (pilot UAT): the Markov map is key-AGNOSTIC; when a key is set the row
      // filters to it, completions float first, capped at 5 - the whole merge is
      // the pure mergeSuggestionRow (unit-tested; codex V3 wanted chip-row-level
      // coverage the closure could not give).
      var picks = mergeSuggestionRow(suggestNext(progression), Object.keys(completeBy),
        songKey.root, songKey.mode);
      if (!picks.length) {
        var hint = document.createElement('p');
        hint.className = 'keyHint suggEmpty';
        hint.textContent = 'No suggestions for this progression yet.';
        el.suggest.appendChild(hint);
        return;
      }
      var n = progression.length;
      // Ordinal guidance for the first few; past that, F30 (UAT): a label must
      // ALWAYS sit directly above the suggested chords - the old "the panel's
      // own summary already says it" rationale didn't hold (no other on-screen
      // text names this row past the 4th chord), so it read as an unlabeled row
      // of chips. Reuse the SAME .suggLbl primitive both branches already share
      // (component-conventions.md section-label convention).
      // Issue #264 (operator UAT 2026-07-17): lead with "Suggested" so the row
      // names its INTENT - the app is proposing coherent next chords, not
      // demanding one. PR #274 (community, emre155): one constant label at
      // every progression length - the ordinal variants read as three
      // different rows for one meaning.
      var lbl = document.createElement('div'); lbl.className = 'suggLbl';
      lbl.textContent = "Suggested Chords";
      el.suggest.appendChild(lbl);
      var row = document.createElement('div'); row.className = 'suggRow';
      // Interval label shows the ROLE (V, vi…); a completing chord gets the accent
      // glow (no name caption - see suggChip).
      picks.forEach(function (c) {
        row.appendChild(suggChip(c, tonic, !!completeBy[c]));
      });
      el.suggest.appendChild(row);
    }
    /* ---- inline save UI (replaces native prompt()/alert()/confirm() in the
     * save + solo-backing flows). Built on demand, above the progression box,
     * so it costs zero vertical space until it's actually used (per the "one
     * screen, above the fold" rule) - and torn down again the moment it's
     * dismissed, rather than reserving a permanent row. ---- */
    var composeRow = null, composeToast = null, composeModalBackdrop = null;
    // One-shot id for the post-save discoverability scroll+highlight (B3 pilot
    // UAT) - set by saveProgression right before the renderSongs() call that
    // will actually paint the new row, consumed (cleared) on the next
    // renderSongs() regardless of whether a matching row was found.
    var pendingHighlightId = null;
    // Batch sibling (M-PLAYLIST-IMPORT, UAT "it wasn't clear where they
    // went"): the ANCHOR row (pendingHighlightId) gets the scroll; every id
    // in here gets the same .justSaved pulse so the whole imported set reads
    // as "these just arrived". Consumed alongside the anchor.
    var pendingHighlightExtra = [];
    function ensureComposeUI() {
      if (!el.prog || !el.prog.parentNode) return false;
      if (!composeModalBackdrop) {
        // Real full-viewport dim layer, a SIBLING of composeRow - not a ::before
        // pseudo-element on the card (F9 root cause: a negative z-index child
        // paints ABOVE the stacking-context root's own background per CSS2.1
        // painting order, so the old `.asModal::before{z-index:-1}` washed OUT
        // the card's background/text instead of sitting behind it). A separate
        // lower z-index element can never repaint over its own card.
        composeModalBackdrop = document.createElement('div');
        composeModalBackdrop.className = 'composeModalBackdrop';
        composeModalBackdrop.hidden = true;
        el.prog.parentNode.insertBefore(composeModalBackdrop, el.prog);
      }
      if (!composeRow) {
        composeRow = document.createElement('div');
        composeRow.className = 'composeRow';
        composeRow.hidden = true;
        // UAT U7 (2026-07-04): every composeRow-as-modal consumer (save-name
        // entry, solo-CTA choice) presents as a dialog when .asModal is on -
        // set the a11y contract + a focus target here ONCE rather than per
        // opener. tabIndex lets a button-less modal (the solo-choice row) call
        // composeRow.focus() directly (a plain div isn't focusable otherwise);
        // harmless for the save-name row, which focuses its own input instead.
        composeRow.setAttribute('role', 'dialog');
        composeRow.setAttribute('aria-modal', 'true');
        composeRow.tabIndex = -1;
        el.prog.parentNode.insertBefore(composeRow, el.prog);
      }
      if (!composeToast) {
        composeToast = document.createElement('div');
        composeToast.className = 'composeToast';
        // Same reason as the Library toast above: without a live region a
        // screen-reader user is never told the Compose action landed.
        composeToast.setAttribute('role', 'status');
        composeToast.setAttribute('aria-live', 'polite');
        composeToast.hidden = true;
        el.prog.parentNode.insertBefore(composeToast, el.prog);
      }
      return true;
    }
    // UAT r5 F8 (operator: "add to song button doesn't work"): every composeRow
    // modal shares ONE container, and settleAfter closes the OLD layer AFTER the
    // new one renders (runNext-first contract) - so a chained modal (choice row ->
    // transpose ask) was being wiped by its predecessor's rawClose. The per-site
    // carve-outs ('prog'/'save' skips) only covered the chains known at authoring
    // time. Generation counter = the general fix at the primitive: each populator
    // bumps it; a rawClose from a SUPERSEDED render is a no-op.
    var composeRowGen = 0;
    function hideComposeRow() {
      if (composeRow) { composeRow.hidden = true; composeRow.innerHTML = ''; composeRow.classList.remove('asModal'); }
      if (composeModalBackdrop) composeModalBackdrop.hidden = true;
    }

    // ---- S-CLEARGUARD (sprint-1 #1), migrated to S-TOAST+ACTION (M-DESIGN-
    // ENFORCE wave 2, UAT U19): Compose Clear undo banner ----
    // F1: Clear used to wipe the built progression with NO guard (native
    // confirm() elsewhere in this file, nothing here). A3 (binding): the
    // fix is an undo banner, not a confirm() dialog - snapshot the full
    // pre-Clear state (progression + cTpose + songKey + the linked
    // saved-song id), and let ANY subsequent mutating action (add/remove
    // chord, transpose, mode change, key change, Save) invalidate it. It is
    // route-local, in-memory, session-only - no backup.js surface, dies on
    // tab-switch/reload. It is a SEPARATE element/variable from composeRow/
    // composeToast above (deliberately - so an unrelated save/solo-choice
    // flow that calls hideComposeRow() can never silently clobber this
    // banner's own DOM out from under its tracked snapshot), but reuses the
    // .composeRow/.composeRowMsg/.composeRowBtns classes for the visual
    // look (F7: "reuse this pattern for Clear-undo messaging").
    //
    // U19 amendment (decisions.md D-ENFORCE-2): the banner used to be
    // untimed (interaction-safety.md guard #3 as it read before this wave) -
    // ANY mutation was the only thing that ever invalidated it. It now ALSO
    // times out via the shared toast.js Toast.showAction() primitive (6s
    // window, visible countdown bar, pause-on-touch) - mutation-invalidation
    // (invalidateClearUndo(), unchanged below) and the timer both end the
    // pending undo; whichever fires first wins.
    // #265-C: post-save confirmation with a NEXT STEP. A bare "Saved" toast on
    // the same editing screen left the user without the saved name or a way
    // out (operator UAT). This banner names the asset and offers ONE tap to
    // where it went (Setlist when the opt-in was checked, Library otherwise);
    // doing nothing auto-dismisses = "keep editing" stays the zero-tap default.
    // Same composeRow/toastAction primitive as the Clear-undo banner.
    var saveDoneBanner = null, saveDoneHandle = null, saveDoneTeardown = null;
    function paintSaveDoneHidden() {
      if (saveDoneTeardown) { saveDoneTeardown(); saveDoneTeardown = null; }
      saveDoneHandle = null;
      if (saveDoneBanner) { saveDoneBanner.hidden = true; saveDoneBanner.innerHTML = ''; }
    }
    function hideSaveDoneBanner() {
      if (saveDoneHandle) saveDoneHandle.finish(); else paintSaveDoneHidden();
    }
    function showSaveDoneBanner(cs, addedToSet) {
      if (!el.prog || !el.prog.parentNode || !global.Toast) { showComposeToast('Saved ' + cs.t); return; }
      if (!saveDoneBanner) {
        saveDoneBanner = document.createElement('div');
        saveDoneBanner.className = 'composeRow toastAction saveDone';
        saveDoneBanner.hidden = true;
        el.prog.parentNode.insertBefore(saveDoneBanner, el.prog);
      }
      hideSaveDoneBanner();
      saveDoneBanner.hidden = false;
      saveDoneBanner.innerHTML = '';
      var msg = document.createElement('p');
      msg.className = 'composeRowMsg';
      msg.textContent = 'Saved ' + cs.t + '.';
      var goBtn = document.createElement('button');
      goBtn.type = 'button'; goBtn.className = 'btn ghost';
      goBtn.textContent = addedToSet ? 'Show setlist' : 'Show all songs';
      goBtn.onclick = function () {
        hideSaveDoneBanner();
        switchTab(addedToSet ? 'jam' : 'library');
      };
      saveDoneBanner.appendChild(msg); saveDoneBanner.appendChild(goBtn);
      saveDoneHandle = global.Toast.showAction('Saved ' + cs.t, {
        host: saveDoneBanner,
        onShow: function (host, m, bar) { if (bar) host.appendChild(bar); },
        onHide: function () { paintSaveDoneHidden(); }
      });
      saveDoneTeardown = global.Toast.wirePauseOnTouch(saveDoneBanner, saveDoneHandle);
    }
    var clearUndoBanner = null, clearUndoSnapshot = null, clearUndoHandle = null, clearUndoTeardown = null;
    function ensureClearUndoBanner() {
      if (!el.prog || !el.prog.parentNode) return false;
      if (!clearUndoBanner) {
        clearUndoBanner = document.createElement('div');
        clearUndoBanner.className = 'composeRow toastAction';
        clearUndoBanner.hidden = true;
        el.prog.parentNode.insertBefore(clearUndoBanner, el.prog);
      }
      return true;
    }
    function paintClearUndoHidden() {
      if (clearUndoTeardown) { clearUndoTeardown(); clearUndoTeardown = null; }
      clearUndoHandle = null;
      if (clearUndoBanner) { clearUndoBanner.hidden = true; clearUndoBanner.innerHTML = ''; }
    }
    // Dismiss the banner AND drop the pending snapshot together - the two
    // must never go out of sync (a visible banner with no snapshot, or a
    // snapshot with no way to reach it, are both bugs). Safe to call even
    // when nothing is pending.
    function hideClearUndoBanner() {
      clearUndoSnapshot = null;
      if (clearUndoHandle) clearUndoHandle.finish(); else paintClearUndoHidden();
    }
    // Call at the top of every progression/songKey mutator (add/remove
    // chord, transpose, mode change, key change, Save) - the A3 invalidation
    // contract. A no-op when nothing is pending, so every call site can call
    // it unconditionally with no extra guard.
    // F31 (UAT): piggybacks hideComposeToast() onto the SAME choke point every
    // mutating action already calls (add/remove chord, transpose, mode/key
    // change, a starter load, Save itself) - a stale save-confirmation toast
    // must not survive any of them, the identical "ANY mutating action
    // invalidates prior transient state" contract A3 already applies to the
    // Clear-undo banner below.
    // S-DELETE-UNDO: keepRemoveUndo=true is passed ONLY by the chord-remove
    // path (a remove must not wipe its own undo trail); every other mutating
    // call site passes nothing, so add/transpose/mode/key/starter/Save all
    // invalidate the remove-undo stack too - the same A3 contract.
    function invalidateClearUndo(keepRemoveUndo) {
      if (clearUndoSnapshot) hideClearUndoBanner();
      hideComposeToast();
      hideSaveDoneBanner(); // #265-C: a stale "Saved X" banner must not outlive the next edit
      if (!keepRemoveUndo) invalidateRemoveUndo();
    }
    function restoreStrip(snap) {
      var restored = applyClearSnapshot(snap);
      progression = restored.progression; cTpose = restored.cTpose;
      songKey.root = restored.songKey.root; songKey.mode = restored.songKey.mode; songKey.explicit = restored.songKey.explicit; songKey.defaulted = !!restored.songKey.defaulted;
      savedComposeId = restored.savedComposeId;
      hideClearUndoBanner();
      renderProg(); renderKey();
      if (el.keyRoots) { buildKeyPicker(); renderKeyView(); buildGrid(); }
    }
    function showClearUndoBanner(bannerMsg) {
      if (!ensureClearUndoBanner() || !clearUndoSnapshot) return;
      clearUndoBanner.hidden = false;
      clearUndoBanner.innerHTML = '';
      var msg = document.createElement('p');
      msg.className = 'composeRowMsg';
      // UAT r2: the capture path passes its own message (the too-fast "Added X"
      // toast is replaced by this persistent, pausable, actionable banner).
      msg.textContent = bannerMsg || 'Progression cleared.';
      var btnRow = document.createElement('div');
      btnRow.className = 'composeRowBtns';
      var undoBtn = document.createElement('button');
      undoBtn.type = 'button'; undoBtn.className = 'btn ghost ctrlBtn'; undoBtn.textContent = 'Undo';
      undoBtn.onclick = function () {
        if (clearUndoSnapshot) restoreStrip(clearUndoSnapshot);
      };
      btnRow.appendChild(undoBtn);
      clearUndoBanner.appendChild(msg); clearUndoBanner.appendChild(btnRow);
      clearUndoHandle = global.Toast.showAction(bannerMsg || 'Progression cleared.', {
        host: clearUndoBanner,
        onShow: function (host, m, bar) { if (bar) host.appendChild(bar); },
        onHide: function () { clearUndoSnapshot = null; paintClearUndoHidden(); }
      });
      clearUndoTeardown = global.Toast.wirePauseOnTouch(clearUndoBanner, clearUndoHandle);
    }

    // S-PROG-REORDER (PROTOTYPE, operator directive 2026-07-10: "prototype drag
    // and drop to reorder chosen chords in my progression"). Pointer-events
    // drag on every progression slot, all three strip stages (full cards,
    // fill-row, grid6 - nearest-center targeting is 2D so the grid6 second
    // row just works):
    //   touch: LONG-PRESS (300ms still) lifts - early movement is a scroll
    //     and cancels the hold, so the filmstrip's pan gesture is untouched;
    //     once lifted, a non-passive touchmove blocker owns the gesture.
    //   mouse/pen: movement past a small slop lifts immediately.
    // While lifted: source slot dims (.dragging), the nearest slot carries an
    // accent insertion edge (.dropBefore/.dropAfter by pointer side). Release
    // splices the progression (a mutation - full A3 invalidation) and
    // re-renders; the click that trails pointerup is swallowed once so a drop
    // never also strums the chord it landed on.
    var dragSwallowClick = false;
    function wireSlotDrag(slot, index) {
      slot.addEventListener('pointerdown', function (e) {
        if (progression.length < 2) return;
        // NOTE: drags may START on the rm button - its 44px hit area covers a
        // compact chip's center (probed live: elementFromPoint at slot center
        // hits .rm), so excluding it made compact chips undraggable. The two
        // gestures stay separable: the rm tap is movement-cancelled
        // (composeWireTap), and this drag only commits after movement.
        var id = e.pointerId, startX = e.clientX, startY = e.clientY;
        var isTouch = e.pointerType === 'touch';
        var lifted = false, dropAt = null, marked = null, holdTimer = null;
        function slotsNow() { return Array.prototype.slice.call(el.prog.children); }
        function clearMark() { if (marked) { marked.classList.remove('dropBefore'); marked.classList.remove('dropAfter'); marked = null; } }
        function blockScroll(ev) { ev.preventDefault(); }
        function lift() {
          holdTimer = null;
          lifted = true;
          slot.classList.add('dragging');
          try { slot.setPointerCapture(id); } catch (err) {}
          document.addEventListener('touchmove', blockScroll, { passive: false });
        }
        function onMove(ev) {
          if (ev.pointerId !== id) return;
          if (!lifted) {
            var moved = Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY);
            // touch: early movement = the user is scrolling the strip - stand down.
            if (isTouch) { if (moved > 8) cleanup(); }
            else if (moved > 6) lift();
            return;
          }
          if (ev.cancelable) ev.preventDefault();
          clearMark();
          var list = slotsNow(), best = -1, bestD = Infinity, bestCx = 0;
          for (var s = 0; s < list.length; s++) {
            var r = list[s].getBoundingClientRect();
            var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
            var d = Math.abs(ev.clientX - cx) + Math.abs(ev.clientY - cy);
            if (d < bestD) { bestD = d; best = s; bestCx = cx; }
          }
          if (best < 0) { dropAt = null; return; }
          var after = ev.clientX > bestCx;
          dropAt = best + (after ? 1 : 0);
          marked = list[best];
          marked.classList.add(after ? 'dropAfter' : 'dropBefore');
        }
        function onUp(ev) {
          if (ev.pointerId !== id) return;
          var commit = lifted && dropAt != null;
          var to = dropAt;
          cleanup();
          if (!commit) return;
          // swallow the click that trails this pointerup so the drop never
          // ALSO plays/strums the chord it landed on (capture listener below).
          dragSwallowClick = true;
          setTimeout(function () { dragSwallowClick = false; }, 150);
          var insert = to > index ? to - 1 : to;
          if (insert === index) return;
          invalidateClearUndo(); // A3: a reorder is a mutation like any other
          var movedChord = progression.splice(index, 1)[0];
          progression.splice(insert, 0, movedChord);
          reinferKey();
          renderProg(); renderSuggest(); renderKey();
        }
        function cleanup() {
          if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
          clearMark();
          slot.classList.remove('dragging');
          try { slot.releasePointerCapture(id); } catch (err) {}
          document.removeEventListener('touchmove', blockScroll);
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
        }
        if (isTouch) holdTimer = setTimeout(lift, 300);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });
    }
    // The one-shot click swallow for drops (capture phase so it beats the
    // token/diagram onclick that would otherwise strum the landing chord).
    if (el.prog && el.prog.addEventListener) {
      el.prog.addEventListener('click', function (e) {
        if (dragSwallowClick) { e.stopPropagation(); e.preventDefault(); }
      }, true);
    }

    // S-DELETE-UNDO (operator UAT 2026-07-10: "too easy to delete a chord.
    // protect from simple delete. and offer 1 (or 2?) levels of undo using
    // simple mechanism tracking previous actions"). Two halves:
    //   ARM - the slot remover x never deletes on a single tap: the first tap
    //   arms it (red, 1.6s auto-disarm; arming one x disarms any other), the
    //   second tap deletes. Protection WITHOUT a confirm() dialog (the
    //   feedback-debt direction is removing those).
    //   UNDO - deletes push onto a bounded TWO-level stack surfaced through
    //   the same composeRow + Toast.showAction pattern as the Clear-undo
    //   banner above. Subsequent deletes KEEP the stack (that is the two
    //   levels); every other mutation invalidates it via the A3 choke point
    //   (invalidateClearUndo above). A re-render orphans any armed x - the
    //   arm state simply resets, never deletes.
    var removeUndoStack = [], removeUndoBanner = null, removeUndoHandle = null, removeUndoTeardown = null;
    var armedRm = null, armedRmTimer = null;
    function disarmRm() {
      if (armedRmTimer) { clearTimeout(armedRmTimer); armedRmTimer = null; }
      if (armedRm) { armedRm.classList.remove('armed'); armedRm = null; }
    }
    function armRm(btn) {
      disarmRm();
      armedRm = btn; btn.classList.add('armed');
      armedRmTimer = setTimeout(disarmRm, 1600);
    }
    function ensureRemoveUndoBanner() {
      if (!el.prog || !el.prog.parentNode) return false;
      if (!removeUndoBanner) {
        removeUndoBanner = document.createElement('div');
        removeUndoBanner.className = 'composeRow toastAction';
        removeUndoBanner.hidden = true;
        el.prog.parentNode.insertBefore(removeUndoBanner, el.prog);
      }
      return true;
    }
    function paintRemoveUndoHidden() {
      if (removeUndoTeardown) { removeUndoTeardown(); removeUndoTeardown = null; }
      removeUndoHandle = null;
      if (removeUndoBanner) { removeUndoBanner.hidden = true; removeUndoBanner.innerHTML = ''; }
    }
    function dismissRemoveUndo() { if (removeUndoHandle) removeUndoHandle.finish(); else paintRemoveUndoHidden(); }
    function invalidateRemoveUndo() {
      if (!removeUndoStack.length && !armedRm && !removeUndoHandle) return; // cheap no-op on the common path
      removeUndoStack.length = 0;
      disarmRm();
      dismissRemoveUndo();
    }
    function pushRemoveUndo(chord, index) {
      removeUndoStack.push({ chord: chord, index: index });
      if (removeUndoStack.length > 2) removeUndoStack.shift(); // bounded: 2 levels (operator: "1 (or 2?)")
      showRemoveUndoBanner();
    }
    function showRemoveUndoBanner() {
      if (!ensureRemoveUndoBanner() || !removeUndoStack.length) return;
      // Retime for the newest removal: tear down the prior toast instance but
      // keep the stack (its onHide wipes the stack, so snapshot around it).
      var keep = removeUndoStack.slice();
      dismissRemoveUndo();
      removeUndoStack = keep;
      removeUndoBanner.hidden = false;
      removeUndoBanner.innerHTML = '';
      var last = removeUndoStack[removeUndoStack.length - 1];
      var msg = document.createElement('p');
      msg.className = 'composeRowMsg';
      msg.textContent = 'Removed ' + dispChordName(last.chord) + (removeUndoStack.length > 1 ? ' - 2 undos available' : '');
      var btnRow = document.createElement('div');
      btnRow.className = 'composeRowBtns';
      var undoBtn = document.createElement('button');
      undoBtn.type = 'button'; undoBtn.className = 'btn ghost ctrlBtn'; undoBtn.textContent = 'Undo';
      undoBtn.onclick = function () {
        var entry = removeUndoStack.pop();
        if (!entry) { dismissRemoveUndo(); return; }
        progression.splice(Math.min(entry.index, progression.length), 0, entry.chord);
        var kc = reinferKey();
        renderProg(); renderSuggest(); renderKey();
        if (kc && el.keyRoots) { renderKeyView(); buildGrid(); }
        if (removeUndoStack.length) showRemoveUndoBanner(); else dismissRemoveUndo();
      };
      btnRow.appendChild(undoBtn);
      removeUndoBanner.appendChild(msg); removeUndoBanner.appendChild(btnRow);
      removeUndoHandle = global.Toast.showAction('Removed ' + dispChordName(last.chord), {
        host: removeUndoBanner,
        onShow: function (host, m, bar) { if (bar) host.appendChild(bar); },
        onHide: function () { removeUndoStack.length = 0; paintRemoveUndoHidden(); }
      });
      removeUndoTeardown = global.Toast.wirePauseOnTouch(removeUndoBanner, removeUndoHandle);
    }

    // Small non-blocking confirmation/error line (replaces alert()). Auto-hides
    // itself after ~3s so it never permanently claims screen space.
    // F31 (UAT): the Save-confirmation call sites used to pass persist=true
    // ("don't hide the [saved] name after a few seconds", B3 pilot UAT) - that
    // reads as a lingering confirmation panel once a NEW progression starts
    // before the user taps it away (operator repro: saved, built a new
    // progression, the PREVIOUS save's confirmation was still on screen).
    // Reversed: every current caller always auto-dismisses. `persist` stays
    // available on this primitive (and the underlying toast.js `Toast.show`) for
    // a future caller that genuinely needs a tap-to-dismiss toast, but nothing
    // passes true today - see hideComposeToast() below for the explicit-clear
    // half of the F31 fix (any subsequent mutating action ends a still-showing
    // toast immediately, same "ANY mutating action invalidates" contract as A3).
    // S-TOAST (UAT U9): delegates to the shared toast.js primitive - see its
    // header comment and showToast() above for the shared-`toastTimer` root
    // cause this replaces. Every call still goes through its OWN host
    // (composeToast), so this toast's timer can never be clobbered by, nor
    // clobber, the unrelated Library toast above.
    function showComposeToast(msg, isErr, persist) {
      if (!ensureComposeUI()) return;
      global.Toast.show(msg, {
        host: composeToast,
        error: isErr,
        persist: persist,
        duration: 3000,
        onShow: function (host, m, isErrFlag) {
          host.textContent = m;
          host.className = 'composeToast' + (isErrFlag ? ' err' : '') + (persist ? ' tap' : '');
          host.hidden = false;
          // a persistent toast must still be dismissable (codex #91: no clear path
          // could strand stale text indefinitely) - one tap hides it.
          host.onclick = function () { host.hidden = true; };
        },
        onHide: function (host) { host.hidden = true; }
      });
    }
    // F31 (UAT): explicit-clear half of the fix, paired with dropping persist
    // from the Save-confirmation calls above. Ends composeToast NOW (and cancels
    // its pending auto-hide timer via Toast.hide()) rather than leaving a
    // confirmation visible under whatever the user does next. Called from
    // invalidateClearUndo() (the SAME choke point every mutating action already
    // calls - add/remove chord, transpose, mode/key change, a starter load, Save
    // itself) and from Clear directly (Clear does not route through
    // invalidateClearUndo - it's what CREATES the undo snapshot, not what
    // invalidates one).
    function hideComposeToast() {
      if (!composeToast) return;
      global.Toast.hide(composeToast, { onHide: function (host) { host.hidden = true; } });
    }
    // Inline name-entry row (replaces prompt()). done(name|null, addToSetlist)
    // fires once - the trimmed name on Save/Enter (plus whether the "Add to
    // setlist" checkbox was checked), or null on Cancel/Escape (same contract
    // prompt() had: null == the user backed out; addToSetlist is meaningless then).
    function openSaveNameRow(defaultName, done) {
      if (!ensureComposeUI()) { done(defaultName, true); return; }
      hideComposeRow();
      composeRow.hidden = false;
      var myGen = ++composeRowGen; // supersedes any prior composeRow render
      // Present the save name-entry as a MODAL (backdrop + top-anchored card) so
      // the user can't hit Clear / add more chords / other controls mid-save
      // (UAT: Nik), and the card stays clear of a soft keyboard (F10 - see the
      // top-anchor position in .composeRow.asModal, not vertical-center).
      composeRow.classList.add('asModal');
      if (composeModalBackdrop) composeModalBackdrop.hidden = false;
      var input = document.createElement('input');
      input.type = 'text'; input.className = 'composeRowInput';
      input.placeholder = defaultName; input.value = defaultName;
      input.setAttribute('aria-label', 'Progression name');
      // G4/FORK-1 (B3 pilot UAT): a saved custom song is one tap from
      // performance-ready without a second trip to the Library row's own
      // setToggle - checked by default, same "add to setlist" mechanism as
      // the practice-view setToggle (toggleSet), wired by the caller.
      var setLabel = document.createElement('label');
      setLabel.className = 'composeRowSetToggle';
      var setCheck = document.createElement('input');
      setCheck.type = 'checkbox'; setCheck.checked = true;
      setCheck.setAttribute('aria-label', 'Add to setlist');
      setLabel.appendChild(setCheck);
      setLabel.appendChild(document.createTextNode('Add to setlist'));
      var saveBtn = document.createElement('button');
      saveBtn.type = 'button'; saveBtn.className = 'btn red ctrlBtn'; saveBtn.textContent = 'Save';
      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button'; cancelBtn.className = 'btn ghost ctrlBtn'; cancelBtn.textContent = 'Cancel';
      // S-NAVHIST (2026-07-04, PR #144 finding): rawClose (DOM-only) and
      // deliver (the done() callback, which MAY open a new NavHistory layer -
      // the solo-flow's Save chains straight into openStudioCb) are kept as
      // SEPARATE functions so Save/Enter can route through NavHistory.settleAfter
      // directly instead of NavHistory.dismiss(). `delivered` guards done() from
      // firing twice (settleAfter's own trailing history.back(), when nothing
      // opened a new layer, replays through the registered closeFn below).
      var rawSettled = false;
      function rawClose() { if (rawSettled) return; rawSettled = true; if (composeRowGen !== myGen) return; hideComposeRow(); }
      var delivered = false;
      function deliver(name) { if (delivered) return; delivered = true; done(name, setCheck.checked); }
      // UAT U7 (2026-07-04): backdrop tap / Escape / hardware-gesture Back all
      // dismiss like Cancel. Cancel/backdrop/Escape never open a new layer, so
      // they stay on NavHistory.dismiss() (the pushed history layer unwinds in
      // step with the modal, per the WIRING CONTRACT). Defaults to null (Cancel)
      // so a hardware Back press - which fires popstate DIRECTLY, bypassing the
      // settleAfter/dismiss calls below - resolves to Cancel rather than
      // silently confirming whatever pendingDismiss last held.
      //
      // Save/Enter is DIFFERENT (S-NAVHIST, PR #144 finding): its outcome MAY
      // open a new NavHistory layer, so it routes directly through settleAfter
      // instead, bypassing dismiss()'s history.back()+popstate path entirely.
      // The prior dismiss()-based wiring let that NavHistory.open() run from
      // INSIDE nav-history.js's popstate `while` loop (see its own settleAfter()
      // doc comment - exactly the "closing one layer opens another" case that
      // function exists to handle safely), double-popping the just-opened layer
      // shut immediately (the name row would flash open then close, one step
      // before the "Studio flashes open then closes" symptom the PR reported).
      var pendingDismiss = null;
      function choose(name) {
        pendingDismiss = name;
        if (window.NavHistory) window.NavHistory.settleAfter(rawClose, function () { deliver(name); });
        else { rawClose(); deliver(name); }
      }
      function cancel() {
        pendingDismiss = null;
        if (window.NavHistory) window.NavHistory.dismiss(); else { rawClose(); deliver(null); }
      }
      saveBtn.onclick = function () { choose(input.value.trim() || defaultName); };
      cancelBtn.onclick = cancel;
      input.onkeydown = function (e) {
        if (e.key === 'Enter') { e.preventDefault(); choose(input.value.trim() || defaultName); }
        else if (e.key === 'Escape') { cancel(); }
      };
      if (composeModalBackdrop) composeModalBackdrop.onclick = cancel;
      // Hardware/gesture Back bypasses all of the above (a real popstate fires
      // directly - no JS interposition point exists before it). This registered
      // closeFn is the only thing that then runs, from INSIDE nav-history.js's
      // popstate `while` loop - deferring `deliver` one tick lets the loop
      // finish unwinding before any nested NavHistory.open() the delivered
      // choice might trigger (pendingDismiss defaults to null/Cancel here, which
      // never opens anything, but the defer is cheap, uniform insurance).
      if (window.NavHistory) window.NavHistory.open('composeModal', function () {
        rawClose();
        setTimeout(function () { deliver(pendingDismiss); }, 0);
      });
      composeRow.appendChild(input); composeRow.appendChild(setLabel);
      composeRow.appendChild(saveBtn); composeRow.appendChild(cancelBtn);
      input.focus();
    }
    // Inline two-choice row (replaces confirm()). onPick('save'|'skip') fires once.
    //
    // UAT U7 (2026-07-04, operator Pixel walkthrough): this used to render as a
    // plain inline composeRow - no backdrop, no dim, nothing stopping the rest
    // of the page from reading as still-interactive - so the confirmation got
    // lost among the surrounding controls ("hidden in the page"). It now
    // presents through the SAME composeModalBackdrop pattern openSaveNameRow
    // already uses (sprint-1 S-MODAL): dimmed backdrop, centered/top-anchored
    // card, page behind inert. Dismiss paths (backdrop tap / Escape / hardware
    // Back) all resolve to 'skip' - the same "did nothing destructive, just
    // didn't confirm" semantics Cancel has on the save-name modal, and the
    // conservative choice here too (Skip never persists anything; Save does).
    // S-SONG-MODE UAT-1 (2026-07-16): with a song draft in the buffer, the
    // Chords-mode "Save" button is genuinely ambiguous - the operator tapped it
    // expecting his SONG and got a progression-only save ("was in wrong toggle
    // but wasn't clear... felt like right thing"). When both things exist, ask
    // - the ONE sanctioned ask-shape (copy-coach): outcome-named options, never
    // a silent guess. Mirrors openSoloChoiceRow's modal + NavHistory wiring
    // (see its comments for the settleAfter/double-pop rationale). Wired at the
    // cSave BUTTON only - the solo flow's internal saveProgression() calls must
    // never grow a nested second modal.
    function openSaveChoiceRow() {
      if (!ensureComposeUI()) { saveProgression(); return; } // no modal surface - old behavior
      hideComposeRow();
      composeRow.hidden = false;
      composeRow.classList.add('asModal');
      var myGen = ++composeRowGen; // supersedes any prior composeRow render
      if (composeModalBackdrop) composeModalBackdrop.hidden = false;
      var n = songSections.length;
      var msg = document.createElement('p');
      msg.className = 'composeRowMsg';
      // S-COMPOSE-CALM (progression-first, operator interview 2026-07-19):
      // quick capture is the zero-thought primary even with a draft in
      // flight; adding to the draft is the explicit second intent, and the
      // SONG's own save lives on the canvas (one home per action).
      msg.textContent = 'Save this progression, or add it to your song?';
      var progBtn = document.createElement('button');
      progBtn.type = 'button'; progBtn.className = 'btn red ctrlBtn';
      progBtn.textContent = 'Save progression';
      var songBtn = document.createElement('button');
      songBtn.type = 'button'; songBtn.className = 'btn ghost ctrlBtn';
      songBtn.textContent = 'Add to your song (' + n + (n === 1 ? ' section)' : ' sections)');
      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button'; cancelBtn.className = 'btn ghost ctrlBtn'; cancelBtn.textContent = 'Keep building';
      var delivered = false;
      // 'prog' re-renders this SAME composeRow into the name row
      // (openSaveNameRow clears + repopulates it as its own first step), so
      // 'song' and 'cancel' need this row's DOM cleared here.
      function rawClose(choice) { if (choice === 'prog' || composeRowGen !== myGen) return; hideComposeRow(); }
      function deliver(choice) {
        if (delivered) return; delivered = true;
        if (choice === 'song') { returnToSong = true; addSongSection(); } // strip -> section -> canvas (the grow hop)
        else if (choice === 'prog') saveProgression();
      }
      var pendingDismiss = 'cancel'; // hardware Back = dismiss, never a save
      function choose(choice) {
        pendingDismiss = choice;
        if (window.NavHistory) window.NavHistory.settleAfter(function () { rawClose(choice); }, function () { deliver(choice); });
        else { rawClose(choice); deliver(choice); }
      }
      songBtn.onclick = function () { choose('song'); };
      progBtn.onclick = function () { choose('prog'); };
      cancelBtn.onclick = function () { choose('cancel'); };
      composeRow.onkeydown = function (e) { if (e.key === 'Escape') choose('cancel'); };
      if (composeModalBackdrop) composeModalBackdrop.onclick = function () { choose('cancel'); };
      if (window.NavHistory) window.NavHistory.open('composeModal', function () {
        rawClose(pendingDismiss);
        setTimeout(function () { deliver(pendingDismiss); }, 0);
      });
      var btnRow = document.createElement('div');
      btnRow.className = 'composeRowBtns';
      btnRow.appendChild(progBtn); btnRow.appendChild(songBtn); btnRow.appendChild(cancelBtn);
      composeRow.appendChild(msg); composeRow.appendChild(btnRow);
      composeRow.focus();
    }
    // #265-A: intent clarification for a FRESH progression save (no song
    // structure touched). The Chords tab's Save sits next to the "Add to song"
    // machinery, and the operator's UAT found that ambiguous: someone saving a
    // quick idea shouldn't wonder if they just committed to writing a song.
    // Same modal shell + NavHistory wiring as openSaveChoiceRow (its sibling -
    // that one asks the INVERSE question when a song draft DOES exist).
    // "Build a song with it" routes through the existing addSongSection
    // returnToSong path: current strip becomes the dropdown's section and the
    // Song canvas opens with the strip intact (the edit-the-verse workflow).
    function openSaveIntentRow() {
      if (!ensureComposeUI()) { saveProgression(); return; } // no modal surface - old behavior
      hideComposeRow();
      composeRow.hidden = false;
      composeRow.classList.add('asModal');
      var myGen = ++composeRowGen; // supersedes any prior composeRow render
      if (composeModalBackdrop) composeModalBackdrop.hidden = false;
      var msg = document.createElement('p');
      msg.className = 'composeRowMsg';
      msg.textContent = 'Save this progression, or build it into a song?';
      var progBtn = document.createElement('button');
      progBtn.type = 'button'; progBtn.className = 'btn red ctrlBtn';
      progBtn.textContent = 'Save progression';
      var songBtn = document.createElement('button');
      songBtn.type = 'button'; songBtn.className = 'btn ghost ctrlBtn';
      songBtn.textContent = 'Grow it into a song';
      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button'; cancelBtn.className = 'btn ghost ctrlBtn'; cancelBtn.textContent = 'Keep building';
      var delivered = false;
      // 'prog' re-renders this SAME composeRow into the name row; 'song' and
      // 'cancel' need the row's DOM cleared here (same contract as the sibling).
      function rawClose(choice) { if (choice === 'prog' || composeRowGen !== myGen) return; hideComposeRow(); }
      function deliver(choice) {
        if (delivered) return; delivered = true;
        if (choice === 'prog') saveProgression();
        else if (choice === 'song') { returnToSong = true; addSongSection(); }
      }
      var pendingDismiss = 'cancel'; // hardware Back = dismiss, never a save
      function choose(choice) {
        pendingDismiss = choice;
        if (window.NavHistory) window.NavHistory.settleAfter(function () { rawClose(choice); }, function () { deliver(choice); });
        else { rawClose(choice); deliver(choice); }
      }
      progBtn.onclick = function () { choose('prog'); };
      songBtn.onclick = function () { choose('song'); };
      cancelBtn.onclick = function () { choose('cancel'); };
      composeRow.onkeydown = function (e) { if (e.key === 'Escape') choose('cancel'); };
      if (composeModalBackdrop) composeModalBackdrop.onclick = function () { choose('cancel'); };
      if (window.NavHistory) window.NavHistory.open('composeModal', function () {
        rawClose(pendingDismiss);
        setTimeout(function () { deliver(pendingDismiss); }, 0);
      });
      var btnRow = document.createElement('div');
      btnRow.className = 'composeRowBtns';
      btnRow.appendChild(progBtn); btnRow.appendChild(songBtn); btnRow.appendChild(cancelBtn);
      composeRow.appendChild(msg); composeRow.appendChild(btnRow);
      composeRow.focus();
    }
    function openSoloChoiceRow(onPick) {
      if (!ensureComposeUI()) { onPick('skip'); return; }
      hideComposeRow();
      composeRow.hidden = false;
      composeRow.classList.add('asModal');
      var myGen = ++composeRowGen; // supersedes any prior composeRow render
      if (composeModalBackdrop) composeModalBackdrop.hidden = false;
      var msg = document.createElement('p');
      msg.className = 'composeRowMsg';
      // S-PERSONA-COPY (copy-coach, 2026-07-10): outcome-named buttons inside the
      // BEGINNER vocabulary budget - no internal jargon ("Studio"), no mechanism
      // names ("Save", "Skip"). Universal copy (better for every level), choice
      // semantics unchanged ('save'/'skip'/'cancel' below).
      // S-POSTPROG-FLOW: practicing is the primary, keeping is second - the message
      // names the two in the same order as the buttons.
      msg.textContent = 'Practice over these chords now, or keep them first?';
      var saveBtn = document.createElement('button');
      saveBtn.type = 'button'; saveBtn.className = 'btn ghost ctrlBtn'; saveBtn.textContent = 'Keep + practice';
      var skipBtn = document.createElement('button');
      skipBtn.type = 'button'; skipBtn.className = 'btn red ctrlBtn'; skipBtn.textContent = 'Just practice';
      var delivered = false;
      // S-NAVHIST (2026-07-04, PR #144 finding): 'save' hands this SAME
      // composeRow container off to openSaveNameRow (it re-renders in place -
      // not a separate DOM layer, and openSaveNameRow already clears+repopulates
      // it as its own first step) - hiding it here too would wipe the name row
      // it just rendered. 'skip' opens the Studio (a fully separate surface),
      // so THIS row's own DOM genuinely needs clearing.
      function rawClose(choice) { if (choice === 'save' || composeRowGen !== myGen) return; hideComposeRow(); }
      function deliver(choice) { if (delivered) return; delivered = true; onPick(choice); }
      // pendingDismiss defaults to 'cancel' so a hardware Back press (which
      // bypasses the settleAfter path below entirely - see below) DISMISSES the
      // modal and stays on Compose, matching backdrop/Escape. A dismiss gesture must
      // never navigate: only an explicit Save/Skip button press opens the Studio.
      // (S-POSTPROG-FLOW "can't cancel out of Solo" fix, 2026-07-10.)
      var pendingDismiss = 'cancel';
      // Both outcomes MAY open a new NavHistory layer (Save -> the name-entry
      // row, reusing this modal slot; Skip -> the Studio) - route directly
      // through settleAfter, NOT NavHistory.dismiss(). dismiss() closes via
      // history.back() -> popstate -> nav-history.js's popstate `while` loop,
      // and a NavHistory.open() call made from a closeFn running INSIDE that
      // loop re-triggers its stack.length recheck, double-popping the
      // just-opened layer immediately shut (PR #144's "Studio flashes open
      // then closes" finding). settleAfter runs outside that loop entirely -
      // no double-pop possible.
      function choose(choice) {
        pendingDismiss = choice;
        if (window.NavHistory) window.NavHistory.settleAfter(function () { rawClose(choice); }, function () { deliver(choice); });
        else { rawClose(choice); deliver(choice); }
      }
      saveBtn.onclick = function () { choose('save'); };
      skipBtn.onclick = function () { choose('skip'); };
      composeRow.onkeydown = function (e) { if (e.key === 'Escape') choose('cancel'); };
      if (composeModalBackdrop) composeModalBackdrop.onclick = function () { choose('cancel'); };
      // Hardware/gesture Back bypasses all of the above (a real popstate fires
      // directly - no JS interposition point exists before it). This registered
      // closeFn is the only thing that then runs, from INSIDE nav-history.js's
      // popstate `while` loop - deferring `deliver` one tick lets the loop
      // finish unwinding before any nested NavHistory.open() the delivered
      // choice triggers (the 'skip' default opens the Studio), avoiding the
      // same double-pop.
      if (window.NavHistory) window.NavHistory.open('composeModal', function () {
        rawClose(pendingDismiss);
        setTimeout(function () { deliver(pendingDismiss); }, 0);
      });
      // Cancel: a VISIBLE dismiss so "take me back to my progression" is discoverable,
      // not just a backdrop tap (the operator UAT gap - a new user saw no way out).
      var cancelBtn = document.createElement('button');
      // S-PERSONA-COPY: outcome-named dismiss - closing the modal = back to composing.
      cancelBtn.type = 'button'; cancelBtn.className = 'btn ghost ctrlBtn'; cancelBtn.textContent = 'Keep building';
      cancelBtn.onclick = function () { choose('cancel'); };
      var btnRow = document.createElement('div');
      btnRow.className = 'composeRowBtns';
      btnRow.appendChild(skipBtn); btnRow.appendChild(saveBtn); btnRow.appendChild(cancelBtn);
      composeRow.appendChild(msg); composeRow.appendChild(btnRow);
      composeRow.focus();
    }
    // Derive key/mode for a saved progression the same way repertoire.js's
    // deriveKey() does (first-chord regex) - reuse it directly (pure, node-tested)
    // rather than duplicating the regex. Falls back to the explicit songKey when
    // one was picked in Compose (more reliable than re-parsing chord #1, e.g. a
    // vi-IV-I-V progression built from a picked key starts on the relative chord).
    function deriveProgressionKey(seq) {
      // songKey.mode is one of the 4 Compose mode names (Major/Minor/Mixolydian/
      // Dorian); lowercase is the exact locked-interface vocabulary. The old
      // `=== 'Minor' ? 'minor' : 'major'` ternary silently relabeled Dorian (a
      // minor-family mode) as major and discarded Mixolydian entirely - a
      // progression built in Dorian would solo over the wrong scale.
      // UAT r5 F1: a DEFAULTED key never outranks the music - prefer the
      // content-derived key and fall back to the default only when the content
      // itself doesn't resolve (so an empty canvas still realizes C starters).
      if (songKey.root && !songKey.defaulted) return { key: songKey.root, mode: songKey.mode.toLowerCase() };
      var d = global.Repertoire && global.Repertoire.deriveKey ? global.Repertoire.deriveKey({ seq: seq }) : { key: null, mode: null };
      if (d.key) return { key: d.key, mode: d.mode || 'major' };
      if (songKey.root) return { key: songKey.root, mode: songKey.mode.toLowerCase() };
      return { key: null, mode: 'major' };
    }
    // #265-B: context-aware default names collide on repeat quick-saves -
    // suffix a count so every saved asset keeps a distinct, scannable title.
    function uniqueCustomName(base) {
      function taken(nm) {
        for (var i = 0; i < customSongs.length; i++) if (customSongs[i].t === nm) return true;
        return false;
      }
      var name = base, n = 2;
      while (taken(name)) name = base + ' ' + (n++);
      return name;
    }
    // Save the in-progress Compose progression as a stable custom song (cs.id).
    // Populates key/mode (Task 2 requirement 1, locked-interface contract) so the
    // saved song is immediately eligible for "Solo over it" + the Studio.
    //
    // Async by necessity: the inline name row (openSaveNameRow) needs a user tap
    // before a name is known, so this can no longer return synchronously the way
    // the old prompt()-based version did. done(record|null) fires once - the
    // saved record on Save, or null if there was nothing to save / the user
    // cancelled the name row. `done` is optional (the plain Save button doesn't
    // need the result - the inline toast already gives feedback).
    function saveProgression(done) {
      done = done || function () {};
      invalidateClearUndo(); // S-CLEARGUARD/A3: Save invalidates any pending Clear-undo
      if (progression.length === 0) { showComposeToast('Build a progression first.', true); done(null); return; }
      // A1 (analysis-refactor-enhance-20260704): one truthful failure message shared
      // by both branches below (update-in-place + fresh save) - a quota/blocked-storage
      // write must never tell the user it saved (the app's #1 named fatal-dismissal
      // trigger is exactly this: a saved song silently vanishing after being told it saved).
      // SAVE_FAIL_MSG is hoisted to mount()'s top scope (near safeSet) as of
      // S-HARDEN H4 so toggleSet's setlist-add branch can reuse the exact same
      // wording instead of drifting its own copy.
      // Snapshot seq AND key/mode NOW: the name row waits on a user tap while
      // the progression and key panel stay live behind it. What gets saved is
      // what the user asked to save - not whatever the session mutated into
      // (or cleared to) while the row was open.
      var snapSeq = progression.slice();
      var km = deriveProgressionKey(snapSeq);
      // Editing a progression already saved this session -> UPDATE that same song in
      // place (no new copy, no name prompt), per the operator's "update the same
      // saved song" choice. The chord edits + any re-key flow straight onto cs.
      if (savedComposeId && customById(savedComposeId)) {
        var upd = updateCustomItem(savedComposeId, { seq: snapSeq, key: km.key, mode: km.mode }, { quiet: true });
        // false = the write failed and was rolled back (NH-12) - the saved song
        // keeps its old chords, the draft stays on screen, and the user is told.
        if (upd === false) { showComposeToast(SAVE_FAIL_MSG, true); done(null); return; }
        if (upd) {
          // F31 (UAT): no persist - the confirmation always auto-dismisses now (see
          // showComposeToast's header comment + hideComposeToast() below).
          recordComp('comp-progressions'); // M-COMPETENCY: a real save is progression evidence
          showComposeToast('Updated ' + upd.t);
          renderProg(); // keep the progression draft chip current with the saved name
          done(upd); return;
        }
        savedComposeId = null; // the saved song vanished - fall through to a fresh save
      }
      // S6 (B3 pilot UAT handoff): a real-title default, not placeholder text.
      // #265-B: the default names the ASSET TYPE - a 4-chord loop saved from
      // the Chords tab is a PROGRESSION, not a "track" (the old 'Original
      // track' default read mismatched in the Library). The song path keeps
      // its own asset-aware default ('Song in C', assembleSong). Uniquified
      // ('Original progression 2', 3...) so repeat quick-saves don't stack
      // identical titles. The ARTIST stays empty (S5 finding: a mirrored
      // artist duplicated the title in the Studio's YouTube query).
      openSaveNameRow(uniqueCustomName('Original progression'), function (name, addToSetlist) {
        if (name === null) { done(null); return; } // cancelled
        var cs = {
          id: 'm' + Date.now(), t: name, a: '', y: new Date().getFullYear(), d: 'Mine',
          seq: snapSeq, custom: true, key: km.key, mode: km.mode, yt: null
        };
        if (songRecipe.style) { cs.genre = songStyle().name; cs.bpm = songBpm(); }
        customSongs.push(cs);
        // NH-12: a failed write rolls cs back out of customSongs, so nothing
        // below links or highlights a song that a reload would lose.
        if (!saveCustom({ quiet: true })) {
          renderFilterChips(); renderSongs();
          showComposeToast(SAVE_FAIL_MSG, true);
          done(null); return;
        }
        rebuildAll(); renderFilterChips();
        // Post-save discoverability (B3): flag the new row for renderSongs() to
        // scroll-to + highlight - whichever call actually paints it (below, or
        // toggleSet's own renderSongs() when the checkbox added it to the set).
        pendingHighlightId = cs.id;
        if (addToSetlist) toggleSet(cs.id, true); else renderSongs(); // toTop - a just-saved progression is next up
        savedComposeId = cs.id; // link the buffer to the saved song for re-save / re-solo
        recordComp('comp-progressions'); // M-COMPETENCY: a real save is progression evidence
        // F31 (UAT): no persist - see showComposeToast's header comment.
        // #265-C: success gets the named-asset banner with a one-tap next step.
        showSaveDoneBanner(cs, addToSetlist);
        renderProg(); // paint the progression draft chip NOW (fixes the "shows one save late") - savedComposeId is set above
        done(cs);
      });
    }
    // Create a brand-new custom item from the Add/Edit form (Requirement 3, Task 2).
    // No seq -> a standalone custom TRACK (no chord sheet; playable straight from
    // the Studio per repertoire.js's existing playability() logic). A seq -> a
    // custom SONG (same shape saveProgression() produces).
    function createCustomItem(f, opts) {
      var cs = {
        id: 'm' + Date.now(), t: f.title || 'Untitled', a: f.artist || '', y: new Date().getFullYear(),
        d: 'Mine', genre: f.genre || '', custom: true, key: f.key || null, mode: f.mode || 'major', yt: f.yt || null
      };
      if (f.seq && f.seq.length) cs.seq = f.seq.slice();
      // Fork of a catalog song: record which song it shadows + preserve the
      // original chords+lyrics sheet verbatim (rebuildAll keeps cs.sheet over a
      // chord-only rebuild). The year carries over so the shadow reads identically.
      if (f.forkOf) cs.forkOf = f.forkOf;
      // Clone the preserved sheet so the fork OWNS its rows - a shared reference to the
      // catalog song's sheet array could be mutated in place from either side.
      if (f.sheet && f.sheet.length) cs.sheet = f.sheet.map(function (r) { return Array.isArray(r) ? r.slice() : r; });
      if (f.y != null) cs.y = f.y;
      if (f.bpm) cs.bpm = f.bpm;
      if (f.parts) cs.parts = f.parts;
      // Forking a SETLISTED catalog song: rebuildAll shadows the catalog kN id, so
      // the setlist slot pointing at it would go dangling (the song vanishes from
      // the set). Remap kN -> the new fork id so the entry is REPLACED, not lost.
      var remapped = !!(cs.forkOf && remapSetlist(STATE.setlist, cs.forkOf, cs.id));
      customSongs.push(cs);
      // NH-12: the fork's setlist remap and the song itself land together or not at all.
      var ok = persistData(remapped ? [CUSTOM_KEY, STORE_KEY] : [CUSTOM_KEY], opts);
      rebuildAll(); renderFilterChips(); renderSongs();
      if (remapped) renderSetlist();
      return ok ? cs : null;
    }
    // Batch create for the playlist import: createCustomItem in a loop would
    // (a) collide ids ('m'+Date.now() is per-MILLISECOND - a 17-track import
    // lands in one tick) and (b) re-save + full-rebuild + re-render per track.
    // One suffix-unique id batch, one persist, one rebuild. Entries carry the
    // import shape { title, artist, key, mode, genre, yt }.
    function createCustomItems(list) {
      var base = Date.now(), created = [];
      (list || []).forEach(function (f, i) {
        created.push({
          id: 'm' + base + '-' + i, t: f.title || 'Untitled', a: f.artist || '',
          y: new Date().getFullYear(), d: 'Mine', genre: f.genre || '', custom: true,
          key: f.key || null, mode: f.mode || 'major', yt: f.yt || null
        });
      });
      if (!created.length) return created;
      created.forEach(function (cs) { customSongs.push(cs); });
      var ok = saveCustom(); // NH-12: false = rolled back + the user was told
      rebuildAll(); renderFilterChips(); renderSongs();
      return ok ? created : null;
    }
    // Apply an edit (title/artist/genre/key/mode/seq/yt) to an EXISTING custom item.
    // Returns the item, null if it no longer exists, or false if the write
    // failed and was rolled back (NH-12).
    function updateCustomItem(id, f, opts) {
      var cs = null;
      for (var i = 0; i < customSongs.length; i++) if (customSongs[i].id === id) { cs = customSongs[i]; break; }
      if (!cs) return null;
      cs.t = f.title || cs.t; cs.a = f.artist != null ? f.artist : cs.a; cs.genre = f.genre != null ? f.genre : cs.genre;
      cs.key = f.key != null ? f.key : cs.key; cs.mode = f.mode || cs.mode; cs.yt = f.yt != null ? f.yt : cs.yt;
      if (f.seq && f.seq.length) cs.seq = f.seq.slice(); else if (f.seq) delete cs.seq;
      // Phase B (additive - no pre-existing caller passes sheet): Continue
      // building's update-in-place save carries the rebuilt section sheet.
      if (f.sheet && f.sheet.length) cs.sheet = f.sheet;
      if (f.bpm) cs.bpm = f.bpm;
      if (f.parts) cs.parts = f.parts;
      if (!saveCustom(opts)) { renderFilterChips(); renderSongs(); renderPractice(); return false; }
      rebuildAll(); renderFilterChips(); renderSongs();
      if (STATE.current && STATE.current.id === id) {
        if (!cs.seq || !cs.seq.length) switchTab('library'); else renderPractice();
      }
      return cs;
    }
    // S-SET-INTEGRITY (UAT U22, delete-heal): TOAST+ACTION undo for a custom
    // item delete/fork-revert - the interaction-safety.md guard #3 primitive
    // the setlist's own item-remove already has (showSetUndoBanner below),
    // now on the ONE other place a library item can vanish out from under a
    // setlist. Lives in the Library screen (delete/revert always
    // switchTab('library') right after deleteCustomItem returns - see the
    // D3s note there), mirroring showSetUndoBanner's stable-sibling-element
    // pattern (never rebuilt inside renderSongs()'s innerHTML wipe).
    var delUndoBanner = null, delUndoHandle = null, delUndoTeardown = null;
    function ensureDelUndoBanner() {
      if (!el.libSongs || !el.songsList) return false;
      if (!delUndoBanner) {
        delUndoBanner = document.createElement('div');
        delUndoBanner.className = 'setUndo toastAction'; // same primitive skin as the setlist remove-undo
        delUndoBanner.hidden = true;
        el.libSongs.insertBefore(delUndoBanner, el.songsList);
      }
      return true;
    }
    function paintDelUndoHidden() {
      if (delUndoTeardown) { delUndoTeardown(); delUndoTeardown = null; }
      delUndoHandle = null;
      if (delUndoBanner) { delUndoBanner.hidden = true; delUndoBanner.innerHTML = ''; }
    }
    // Only one pending delete-undo at a time - mirrors dismissSetUndo()'s
    // "tear down a stale prior instance first" discipline below.
    function dismissDelUndo() { if (delUndoHandle) delUndoHandle.finish(); }
    // victim: the removed customSongs record (still a live object reference -
    // deleteCustomItem only spliced it OUT of the array, never destroyed it).
    // customIdx/setlistIdx: captured BEFORE the mutation, so Undo can restore
    // both original positions - a plain delete removed a setlist slot
    // outright (setlistIdx>=0, revertToId==null); a fork-revert REPLACED the
    // slot in place with the catalog original (setlistIdx>=0, revertToId is
    // that catalog id) rather than removing it, so the outcome message and
    // the undo restore path both branch on isFork.
    function showDeleteUndoBanner(victim, customIdx, setlistIdx, revertToId) {
      if (!ensureDelUndoBanner()) return;
      dismissDelUndo();
      delUndoBanner.hidden = false;
      delUndoBanner.innerHTML = '';
      var isFork = !!(victim && victim.forkOf);
      var title = (victim && victim.t) || 'song';
      // Singular "your setlist" (this app has exactly ONE Jam setlist per
      // profile, per data-model.md - never plural "N setlists").
      var msg = isFork ? ('Reverted ' + title + ' to the original') : ('Deleted ' + title);
      if (!isFork && setlistIdx >= 0) msg += ' - also removed from your setlist';
      var msgEl = document.createElement('span'); msgEl.textContent = msg;
      var undoBtn = document.createElement('button');
      undoBtn.type = 'button'; undoBtn.className = 'btn ghost'; undoBtn.textContent = 'Undo';
      undoBtn.onclick = function () {
        if (delUndoHandle) delUndoHandle.finish();
        var atC = Math.min(customIdx < 0 ? customSongs.length : customIdx, customSongs.length);
        customSongs.splice(atC, 0, victim);
        if (setlistIdx >= 0) {
          if (revertToId != null) {
            // fork-revert: put the fork id back wherever the catalog id (that
            // remapSetlist substituted in) now sits - re-resolved at undo
            // time in case another setlist edit happened during the window.
            var at = STATE.setlist.indexOf(revertToId);
            if (at >= 0) STATE.setlist[at] = victim.id;
          } else {
            var atS = Math.min(setlistIdx, STATE.setlist.length); // clamp - a mutation mid-window may have shifted this
            STATE.setlist.splice(atS, 0, victim.id);
          }
        }
        // NH-12: song + setlist slot restore together or not at all.
        var undoOk = persistData(setlistIdx >= 0 ? [CUSTOM_KEY, STORE_KEY] : [CUSTOM_KEY], { quiet: true });
        rebuildAll(); renderFilterChips(); renderSongs(); renderSetlist(); syncQueueToSetlist();
        // D-SAVE-TRUTH: a restore that silently failed to persist is worse
        // than one that says so - same truthful-on-failure discipline as
        // saveProgression/toggleSet (SAVE_FAIL_MSG), on the Library toast host
        // (a different host than delUndoBanner, so no collision with its
        // own just-finished toast).
        if (!undoOk) showToast(SAVE_FAIL_MSG, true);
      };
      delUndoBanner.appendChild(msgEl); delUndoBanner.appendChild(undoBtn);
      delUndoHandle = global.Toast.showAction(msg, {
        host: delUndoBanner,
        onShow: function (host, m, bar) { if (bar) host.appendChild(bar); },
        onHide: function () { paintDelUndoHidden(); }
      });
      delUndoTeardown = global.Toast.wirePauseOnTouch(delUndoBanner, delUndoHandle);
    }
    function deleteCustomItem(id) {
      var victim = customById(id);
      var customIdx = customSongs.indexOf(victim); // -1 if already gone (defensive; capture BEFORE the filter below)
      customSongs = customSongs.filter(function (cs) { return cs.id !== id; });
      // Capture setlist membership BEFORE remapSetlist mutates it (S-SET-INTEGRITY,
      // UAT U22 delete-heal) - undo needs the ORIGINAL slot to restore into.
      var setlistIdx = STATE.setlist.indexOf(id);
      var revertToId = (victim && victim.forkOf) ? victim.forkOf : null;
      // Reverting a FORK: rebuildAll un-shadows the catalog original, so restore the
      // catalog id into every slot that held the fork (keep the song setlisted). A
      // plain custom delete has no original to fall back to, so drop those slots (null).
      var remapped = remapSetlist(STATE.setlist, id, revertToId);
      // NH-12: the song and its setlist slots go together or not at all - a
      // failed write rolls both back, so there is nothing to undo.
      if (!persistData(remapped ? [CUSTOM_KEY, STORE_KEY] : [CUSTOM_KEY])) {
        renderFilterChips(); renderSongs(); renderSetlist();
        return false;
      }
      // D3s (pilot UAT): a deleted song must not stay reachable via the active
      // running-order queue or a stale STATE.current. Both delete call sites
      // already switchTab('library') right after this returns, but switchTab
      // pushes a NavHistory entry whose Back-button close callback replays
      // applyTab('practice') -> renderPractice() - which would otherwise render
      // the just-deleted song as a still-fully-formed ghost object (its own
      // setToggle could even re-add the dead id back into the setlist). Purging
      // the queue + clearing STATE.current here makes renderPractice's existing
      // "!STATE.current -> empty state" guard the one that actually fires.
      QUEUE.remove(id);
      if (STATE.current && STATE.current.id === id) STATE.current = null;
      rebuildAll(); renderFilterChips(); renderSongs(); renderSetlist();
      if (victim) showDeleteUndoBanner(victim, customIdx, setlistIdx, revertToId);
      return true;
    }
    function customById(id) { for (var i = 0; i < customSongs.length; i++) if (customSongs[i].id === id) return customSongs[i]; return null; }
    // A draft begun before sections carried their words gets them from its song.
    (function () {
      var src = builderSourceId ? customById(builderSourceId) : null, from = src ? songParts(src).filter(function (x) { return x.words; }) : [];
      if (!from.length || songSections.some(function (x) { return x.words; })) return;
      songSections.forEach(function (x) {
        var i = from.map(function (y) { return y.label; }).indexOf(x.label);
        if (i >= 0) x.words = from.splice(i, 1)[0].words;
      });
      saveSongSections();
    })();
    // ---- M2 Add/Edit form entry points ----
    function openAddForm(o) {
      if (!repForm) return;
      repForm.open({
        mode: 'create', playlist: !!(o && o.playlist),
        onSave: function (f) { createCustomItem(f); },
        // Playlist import (M-PLAYLIST-IMPORT): the form's import panel hands
        // back { entries, skipped, total }; entries batch-save through ONE
        // persist+rebuild, and the toast reports the honest split - skipped
        // tracks (duplicate / unreadable / no key in the title) are named as a
        // count, never silently dropped.
        onImport: function (result) {
          var made = createCustomItems(result.entries);
          if (!made) return; // NH-12: rolled back, and saveCustom already told the user
          var msg;
          if (!made.length) {
            msg = result.total
              ? 'Nothing imported - ' + summarizeSkips(result.skipped)
              : 'That playlist has no videos to import.';
          } else {
            msg = 'Imported ' + made.length + (made.length === 1 ? ' track' : ' tracks')
              + (result.skipped.length ? ' - ' + summarizeSkips(result.skipped) : '');
            // UAT ("it wasn't clear where they went and I had to search"):
            // the import LANDS the user on its results - scroll-to + pulse the
            // first imported row (the existing post-save B3 primitive), pulse
            // the rest, and escape anything that would hide them: the Setlist
            // segment doesn't contain them, and an active search/filter can
            // exclude them entirely (the silent keeps-waiting behavior is
            // right for a single save, wrong after a bulk import).
            pendingHighlightId = made[0].id;
            pendingHighlightExtra = made.slice(1).map(function (cs) { return cs.id; });
            if (songsSeg === 'set') setSongsSeg('all');
            else if (songsSeg === 'band') setSongsSeg('jams'); // videos live there, not on Home
            if (STATE.search || STATE.genre !== 'all' || STATE.key !== 'all' || STATE.mineOnly) clearAllFilters();
            else renderSongs();
          }
          showToast(msg, made.length ? '' : 'warn');
        },
        // Dedupe set: every yt id already reachable in the library (catalog,
        // merged tracks, customs) via the canonical studioTarget resolver.
        existingYt: function () {
          var ids = [];
          ALLSONGS.forEach(function (rec) {
            var t = studioTarget(rec);
            if (t && t.yt) ids.push(t.yt);
          });
          return ids;
        }
      });
    }
    // "3 skipped: 2 had no key in the title, 1 already in your library"
    function summarizeSkips(skipped) {
      var n = skipped.length;
      if (!n) return '';
      var byReason = { 'no-key': 0, 'duplicate': 0, 'no-title': 0 };
      skipped.forEach(function (s) { if (byReason[s.reason] != null) byReason[s.reason]++; });
      var parts = [];
      if (byReason['no-key']) parts.push(byReason['no-key'] + ' had no key in the title (add them with Edit)');
      if (byReason['duplicate']) parts.push(byReason['duplicate'] + ' already in your library');
      if (byReason['no-title']) parts.push(byReason['no-title'] + ' could not be read');
      return n + ' skipped: ' + parts.join(', ');
    }
    // Attach/replace a custom song's video inline from the Studio's "add the video you
    // found" paste box: write cs.yt via updateCustomItem and return the studio-shaped
    // record so the Studio re-renders with the embed. null if the song vanished.
    function setCustomVideo(id, yt) {
      var updated = updateCustomItem(id, { yt: yt });
      if (!updated) return null;
      return { id: updated.id, title: updated.t, artist: updated.a, key: updated.key, mode: updated.mode, custom: true, yt: updated.yt };
    }
    function openEditForm(id) {
      if (!repForm) return;
      var cs = customById(id);
      if (!cs) return;
      // A song with sections plays from its sheet: chords, key and mode edited here
      // would never be heard. Continue building changes all of it together.
      var sections = !cs.forkOf && sectionsFromSheet(cs.sheet).length > 0;
      // Chords once cleared here leave the old sections behind: that song keeps its
      // Chords box, and chords typed into it replace those sections.
      var built = sections && !!(cs.seq && cs.seq.length);
      repForm.open({
        // A fork edits in FORK mode too (chords hidden, its sheet preserved) -
        // the generic form would expose Chords, but rebuildAll keeps the fork's
        // sheet, so a chord edit would be silently ignored. Chord/lyric editing
        // is slice 2. Its destructive action is "Revert to original".
        mode: 'edit', item: cs, fork: !!cs.forkOf, built: built,
        onSave: function (f) {
          if (built) { f.key = cs.key; f.mode = cs.mode; delete f.seq; }
          else if (sections && f.seq && f.seq.length) { f.sheet = buildSheetFromSeq(f.seq); f.parts = []; }
          var was = cs.genre, updated = updateCustomItem(id, f);
          // Open in the song view too: a new genre is its style there, or the next change puts the old one back.
          if (updated && id === builderSourceId && updated.genre !== was) {
            var st = RECIPES.forGenre(updated.genre);
            if (st) songRecipe.style = st.id; else songRecipe.style = null;
            saveRecipe(); if (composeMode === 'song') renderSongTray();
          }
          // Reopening the Studio here is the actual regression test for the
          // video-persistence bug (Task 2 success criteria): the video now lives
          // on the SAVED item (cs.yt), so a fresh openStudioCb call for the same
          // id shows the same video without any in-memory re-render trick.
          if (updated && updated.yt && openStudioCb) {
            openStudioCb({ id: updated.id, title: updated.t, artist: updated.a, key: updated.key, mode: updated.mode, custom: true, yt: updated.yt });
          }
        },
        onDelete: function () { deleteCustomItem(id); switchTab('library'); }
      });
    }
    // Studio "Edit this track to add a video" entry point. If the studio item maps
    // to a saved custom song/track, edit it; otherwise (an ephemeral or unmatched
    // item) open a prefilled CREATE form so the user can save + curate it. Never a
    // silent close.
    function openEditOrAdd(t) {
      if (!repForm) return;
      var cs = (t && t.id != null) ? customById(t.id) : null;
      if (cs) { openEditForm(cs.id); return; }
      repForm.open({
        mode: 'create',
        item: {
          t: (t && (t.title || t.t)) || '', a: (t && (t.artist || t.a)) || '',
          key: (t && t.key) || '', mode: (t && t.mode) || 'major', yt: (t && t.yt) || null,
          // D-TRACKLIB-1 seam completion: the jam-discovery panel passes genre;
          // forward it so the create form (and saved item) carry it.
          genre: (t && t.genre) || ''
        },
        onSave: function (f) { createCustomItem(f); }
      });
    }
    // Fork a CATALOG song into an editable, user-owned copy that SHADOWS the
    // original (add a video / rename / re-key). Chords + lyrics are preserved
    // verbatim (passed through as sheet + seq); the form hides the Chords field
    // in fork mode. On save, open the new copy so the user lands on their version.
    function openForkForm(song) {
      if (!repForm || !song) return;
      var sk = soloKeyFor(song, (song.seq || []), 0); // derive a key if the record lacks one
      repForm.open({
        mode: 'create', fork: true,
        item: {
          // fall back to title/artist so the form prefills regardless of record shape
          // (a merged/track-shaped record carries title/artist, a song carries t/a)
          t: song.t != null ? song.t : song.title, a: song.a != null ? song.a : song.artist,
          key: song.key || (sk && sk.key) || '', mode: song.mode || (sk && sk.mode) || 'major',
          genre: song.genre || '', yt: song.yt || null
        },
        onSave: function (f) {
          f.forkOf = song.id;                       // shadow this catalog id
          if (song.sheet && song.sheet.length) f.sheet = song.sheet; // preserve chords+lyrics
          if (song.seq && song.seq.length) f.seq = song.seq.slice(); // preserve chord chips / solo key
          if (song.y != null) f.y = song.y;
          var cs = createCustomItem(f);
          if (cs) { STATE.transpose = 0; openPractice(cs.id); }
        }
      });
    }
    if (el.addBtn) el.addBtn.onclick = function () { openAddForm(); };
    // S-SONG-MODE UAT-2: extracted from the cClear handler verbatim so the Song
    // canvas's "Build the chords" can start a genuinely FRESH section through
    // the exact same guarded path (snapshot -> clear -> re-render -> Undo
    // banner). Behavior of the Clear button itself is unchanged.
    function clearProgression(bannerMsg) {
      if (!progression.length) return; // button is hidden then too - defensive no-op
      // S-CLEARGUARD (F1/A3): snapshot the full pre-Clear state BEFORE wiping
      // it, so the persistent Undo banner (shown below) can restore it
      // exactly. Never a native confirm() - see the banner functions above.
      clearUndoSnapshot = buildClearSnapshot(progression, cTpose, songKey, savedComposeId);
      progression = []; cTpose = 0;
      editingSectionIdx = null; // S-SECTION-EDIT: a Clear cancels an in-flight section edit
      savedComposeId = null;   // fresh canvas - detach from any saved song
      hideComposeRow();        // dismiss an open save/solo dialog (don't strand it over an empty canvas)
      hideComposeToast();      // F31: a stale save-confirmation toast must not survive a Clear (Clear doesn't route through invalidateClearUndo)
      hideSaveDoneBanner();    // #265-C: same F31 contract for the saved-with-next-step banner
      invalidateRemoveUndo();  // N5 (operator UAT): Clear wipes everything, so a pending "Removed <chord>" undo banner is moot - tear it down so the user never sees TWO stacked undo banners (remove + clear) at once. Clear bypasses invalidateClearUndo (above), which is where this normally happens.
      // S-CLEAR-INKEY (UAT 2026-07-10): a fresh canvas returns to the follow-the-key
      // view (In-key on the default key), not a stale 'All' pin from before the Clear -
      // matching the initial default (D-DEFAULT-C). Reset the pin, then always rebuild
      // the palette so the view reflects it even when the key itself didn't change.
      chordView = null;
      var kc = reinferKey();
      renderProg(); renderKey();
      if (el.keyRoots) renderKeyView();
      buildGrid();
      showClearUndoBanner(bannerMsg);
    }
    if (el.cClear) el.cClear.onclick = function () { clearProgression(); };
    // Chords tapped by ear in the Studio arrive here as a new progression. Any
    // progression already on the canvas is replaced, so it gets the same Undo
    // Clear gives - sending a sketch over must never cost earlier work.
    function receiveChords(chords, root, mode) {
      if (!chords || !chords.length) return;
      var land = function () {
        switchTab('compose');
        setComposeMode('chords');
        var prior = progression.length ? buildClearSnapshot(progression, cTpose, songKey, savedComposeId) : null;
        invalidateClearUndo();
        hideComposeRow();
        editingSectionIdx = null;
        savedComposeId = null; // a new progression - never overwrite the saved song that was open
        progression = chords.slice(0, COMPOSE_MAX);
        cTpose = 0;
        chordView = null;
        var m = canonMode(mode);
        songKey.defaulted = false;
        songKey.explicit = !!(rootPc(root) != null && MODES[m]);
        if (songKey.explicit) { songKey.root = root; songKey.mode = m; } else reinferKey();
        keyPopoverOpen = false;
        renderProg(); renderKey();
        if (el.keyRoots) { buildKeyPicker(); renderKeyView(); }
        buildGrid();
        if (prior) { clearUndoSnapshot = prior; showClearUndoBanner('Your tapped chords replaced the ones here.'); }
      };
      // Same exit as a tab tap: the Studio folds to the mini player and the
      // backing track keeps playing under the chords.
      if (getStudioExpandedCb && getStudioExpandedCb() && collapseStudioRawCb && window.NavHistory) {
        NavHistory.settleAfter(collapseStudioRawCb, land);
      } else land();
    }
    // S-SONG-MODE UAT-1: with a song draft buffered, "Save" must ASK, not guess
    // (see openSaveChoiceRow). Draft + no progression -> the song is the only
    // thing to save, go straight there. No draft -> the original flow untouched
    // (and the solo flow's internal saveProgression() calls never see any of
    // this - the gate lives only on the button).
    if (el.cSave) el.cSave.onclick = function () {
      // Nothing to save (empty strip + no song draft): no-op, never a modal.
      // Belt-and-suspenders with the disabled attr set in renderProg (UAT 2026-07-20).
      if (!progression.length && !songSections.length) return;
      // S-COMPOSE-CALM: with only a draft, the saveable thing IS the song -
      // open its editor (the canvas owns the Save-song action), never a
      // surprise name-row from the jam surface.
      if (songSections.length && !progression.length) { setComposeMode('song'); return; }
      if (songSections.length && progression.length) { openSaveChoiceRow(); return; }
      // #265-A (operator UAT): a FRESH save with no song structure asks intent
      // first - "save a quick progression idea, or build a song with it?" - via
      // openSaveIntentRow. A session-linked re-save (update-in-place) skips the
      // ask: it's a quick update of a thing whose intent was already decided.
      if (savedComposeId && customById(savedComposeId)) { saveProgression(); return; }
      openSaveIntentRow();
    };
    if (el.cMax) el.cMax.onclick = function () { if (progression.length) openMaxWith(progression.slice()); };
    if (el.cTup) el.cTup.onclick = function () { composeTpose(1); };
    if (el.cTdown) el.cTdown.onclick = function () { composeTpose(-1); };
    // P3 (M3): "Solo over a backing track" opens the Practice Studio directly for the
    // composed key+mode - solo scale + chords + circle, plus a curated video or a
    // YouTube search for one. The finder tab is retired, so this goes straight to the
    // studio instead of seeding a finder view. seedBackingKey stays wired as a no-op
    // fallback when no studio callback is present.
    //
    // Bug fix (video-persistence): the ephemeral path passes a THROWAWAY object
    // ({title:'Solo practice', ...}) with no stable id, so any video pasted into
    // that Studio session has nothing to attach to and vanishes on close. Gate
    // video curation behind a SAVED progression via the inline choice row
    // (replaces the old confirm()/prompt()/alert() chain - no native dialogs):
    // "Save & open Studio" saves first (cs.id is what a video attaches to, via
    // the Add/Edit form's updateCustomItem) then opens the Studio for that saved
    // song, matching the locked-interface shape exactly (id/title/artist/key/
    // mode/custom); "Skip" opens the ephemeral Studio unchanged.
    if (el.soloBackingBtn) el.soloBackingBtn.onclick = function () {
      // G2 S-POSTPROG-CUE: tapping Solo is the cue's goal - retire it (listener
      // in play/index.html dismisses 'postprog' + clears the slot).
      notifyGuidanceEvent('music:compose-solo');
      if (!songKey.root || !progression.length) return;
      if (openStudioCb) {
        // Already saved this session: no re-prompt. Save-in-place (updates the linked
        // song if the chords changed, no-op-ish if not) then open its Studio directly
        // - with the Edit button, since it's a real saved song. No duplicate.
        if (savedComposeId && customById(savedComposeId)) {
          saveProgression(function (saved) {
            // S5 handoff: seq + genre widen the payload so the Studio's custom
            // search query (tracks.js) can enrich "Watch on YouTube" with the
            // actual chords/genre instead of the bare title. Additive fields
            // only - saved.genre is normally undefined for a Compose-saved
            // progression (saveProgression sets no genre), which is fine: the
            // consumer treats a falsy genre as "omit it".
            if (saved) openStudioCb({ id: saved.id, title: saved.t, artist: saved.a, key: saved.key, mode: saved.mode, custom: true, seq: saved.seq, genre: saved.genre, ownBand: loopBand(saved.id, saved.t, saved.key, saved.mode, saved.seq) });
          });
          return;
        }
        // Never saved -> the save/skip choice (Save & open Studio links it going forward).
        openSoloChoiceRow(function (choice) {
          if (choice === 'save') {
            saveProgression(function (saved) {
              if (!saved) return; // user cancelled the inline name row
              openStudioCb({ id: saved.id, title: saved.t, artist: saved.a, key: saved.key, mode: saved.mode, custom: true, seq: saved.seq, genre: saved.genre, ownBand: loopBand(saved.id, saved.t, saved.key, saved.mode, saved.seq) });
            });
            return;
          }
          if (choice === 'cancel') return; // dismiss - stay on Compose, keep the progression
          // Skip: open the ephemeral Studio without saving (locked vocabulary is
          // lowercase - songKey.mode is one of the capitalized Compose names).
          // S-SOLO-SCALE-DEFAULT (2026-07-10): carry the live progression as `seq` so the
          // Studio's progression-aware default (inferSoloDefault) can read the ACTUAL
          // chords - the Save path already passes saved.seq; Skip dropped it, so a bVII-
          // laden progression could never infer Mixolydian on the (default) Skip path.
          openStudioCb({ title: 'Solo practice', artist: '', key: songKey.root, mode: songKey.mode.toLowerCase(), seq: progression.slice(),
            ownBand: loopBand('draft', 'Solo practice', songKey.root, songKey.mode, progression) });
        });
      } else {
        switchTab('library');
        seedBackingKey(songKey.root, songKey.mode);
      }
    };
    // The key/mode chip (#keyPickerCompact) is injected + wired by buildKeyPicker; it
    // opens the fly-out on tap (the old #cKey "snap back to key" readout is retired -
    // the chip is the unified key surface now).
    if (el.keyClear) el.keyClear.onclick = function () { invalidateClearUndo(); songKey.root = null; songKey.explicit = false; songKey.defaulted = false; keyPopoverOpen = false; buildKeyPicker(); renderKeyView(); renderProg(); renderKey(); buildGrid(); };

    /* ===================== TABS ===================== */
    var ACTIVE_TAB_KEY = prefix + ".activeTab.v1";
    // Tracks the screen actually on-screen (post legacy-name normalization).
    // Set once INIT resolves the first-shown screen (see below); drives the
    // screen/tab back-history wiring in switchTab.
    var currentTab = null;
    // Audio-focus keep-warm (immediate chord taps): true while the CURRENTLY
    // showing screen is chord-interactive (Practice/Stage or Compose) and we
    // therefore hold ChordAudio warm for it. Tracked separately from
    // currentTab so a same-screen re-entry (applyTab called again with the
    // SAME chord-interactive name) never double-counts the keepWarm() call -
    // ChordAudio.keepWarm()/releaseWarm() are reference-counted, so getting
    // this edge-triggered right here is what keeps that count correct.
    var chordScreenWarm = false;
    // Stage is NOT in this map on purpose: it is an overlay opened by
    // startPerform(), which does not route through applyTab(), so it holds
    // its own keep-warm lease (see stageWarm below). The comment above used
    // to claim Practice/Stage/Compose while the map covered only two of them
    // and Stage got no lease at all (volley-1 high).
    var CHORD_INTERACTIVE_SCREENS = { practice: true, compose: true };
    // Stage's own edge-triggered lease. ChordAudio's count is a refcount, so
    // Stage-over-Practice nests correctly; the flag is what keeps this
    // edge-triggered (a re-entrant startPerform must not double-count).
    var stageWarm = false;
    function stageKeepWarm() {
      if (stageWarm || !window.ChordAudio) return;
      window.ChordAudio.keepWarm(); stageWarm = true;
    }
    function stageReleaseWarm() {
      if (!stageWarm || !window.ChordAudio) return;
      window.ChordAudio.releaseWarm(); stageWarm = false;
    }
    // Backgrounding zeroes ChordAudio's refcount; both local flags have to
    // follow or the surfaces believe they still hold a lease they lost.
    if (window.ChordAudio && window.ChordAudio.onHardRelease) {
      window.ChordAudio.onHardRelease(function () { chordScreenWarm = false; stageWarm = false; });
    }
    // Eagerly resumes the WebAudio context the instant a finger LANDS
    // anywhere on a chord-interactive screen (pointerdown), rather than
    // waiting for the click that actually schedules the note - see
    // ChordAudio.primeNow()'s header comment. Delegated once per screen
    // root (not per chord chip - chips are re-created on every render), so
    // it keeps working across renderPractice()/renderProg() re-renders
    // without needing to be re-wired at every chip. Idempotent + cheap
    // (primeNow no-ops once already running), so no harm in firing on every
    // tap anywhere in the screen, not just directly on a chord control.
    var chordScreenPrimeWired = { practice: false, compose: false };
    function wireChordScreenPrime(name) {
      if (chordScreenPrimeWired[name] || !window.ChordAudio) return;
      var root = document.getElementById('s-' + name);
      if (!root) return;
      root.addEventListener('pointerdown', function () { window.ChordAudio.primeNow(); }, { passive: true });
      chordScreenPrimeWired[name] = true;
    }
    // Renders the tab/screen switch WITHOUT touching the back-history stack.
    // Used by: the CLOSE side of a screen back-history entry (returning to the
    // previous screen - calling switchTab there would push a second entry),
    // and any future same-name refresh. `name` must already be normalized
    // (the legacy-name remap lives in switchTab, below).
    function applyTab(name) {
      try { localStorage.setItem(ACTIVE_TAB_KEY, name); } catch (e) {} // reopen where you left off
      document.querySelectorAll('.tabbar button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === name); });
      document.querySelectorAll('.screen').forEach(function (p) { p.classList.toggle('on', p.id === 's-' + name); });
      // Keep the audio engine warm for the WHOLE time a chord-interactive
      // screen is open (immediate taps - see audio.js keepWarm()); release
      // the instant we leave it. applyTab is the single funnel every screen
      // change runs through (tab-bar taps, opening Practice, hardware/gesture
      // Back), so hooking it here covers all of them without touching each
      // individual chord-tap call site.
      var isChordScreen = !!CHORD_INTERACTIVE_SCREENS[name];
      if (window.ChordAudio) {
        // wireChordScreenPrime is idempotent PER SCREEN, so it must run on
        // every chord-screen entry - not only the cold->chord edge. Gating it
        // behind !chordScreenWarm meant practice->compose (warm on both sides)
        // never wired Compose's pointerdown priming at all (volley-1 medium).
        if (isChordScreen) wireChordScreenPrime(name);
        if (isChordScreen && !chordScreenWarm) window.ChordAudio.keepWarm();
        else if (!isChordScreen && chordScreenWarm) window.ChordAudio.releaseWarm();
      }
      chordScreenWarm = isChordScreen;
      if (document.documentElement && document.documentElement.setAttribute) document.documentElement.setAttribute('data-tab', name);
      paintOwnPlayer(name);
      if (name === 'compose' && songBoard) songBoard.wake();
      if (name === 'practice') renderPractice();
      if (name === 'library' && deskOn()) { wireChordScreenPrime('practice'); setTimeout(deskFill, 0); }
      if (name === 'library') {
        renderFilterChips();
        applySongsSeg();
        // Render whichever view the segment is on - a legacy 'jam' entry lands
        // here with songsSeg already set to 'set'.
        if (songsSeg === 'set') renderSetlist(); else renderSongs();
      }
      // leaving the Tune tab: let the chord pack stop any tuner audio
      if (name !== 'tune' && pack && typeof pack.onLeaveTuner === 'function') pack.onLeaveTuner();
      // S-CLEARGUARD (A3): the Clear-undo banner is route-local - leaving Compose
      // (for any other tab) dies the pending undo, same as a reload would.
      if (name !== 'compose') invalidateClearUndo();
      var viewEl = document.getElementById('view');
      if (viewEl) viewEl.scrollTop = 0;
      paintContext(name);
      if (name === 'library') renderHome(); // a song written in Compose since, or a draft to go back to
      if (pack && typeof pack.onSwitchTab === 'function') pack.onSwitchTab(name);
      // M-GUIDANCE: fires on EVERY tab render, including the initial tab
      // restore at boot (not just button-click switches) - play/index.html's
      // renderTuneFirstNotable()/renderComposeIntroNotable() listen for this
      // to mount their one-time JIT cues at "the tab's first visit."
      notifyGuidanceEvent('music:tab-shown', { tab: name });
    }
    // USER-facing tab/screen switch (tab-bar taps, opening Practice, etc).
    // Pushes ONE back-history layer per actual screen change so hardware/gesture
    // Back returns to the PREVIOUS screen instead of leaving the app straight
    // away; its close fn calls applyTab (never switchTab, which would push a
    // second entry) to restore the prior screen.
    function switchTab(name) {
      // Legacy tab names resolve to the new surfaces: setlist/set -> the Jam tab
      // (the Set / Perform surface), tracks/repertoire -> the unified Library, so
      // old internal callers + deep links still land in the right place. Runs
      // BEFORE computing `from` / calling applyTab so both compare the
      // normalized name.
      // SONGS-MERGE phase 1: 'jam' stopped being a tab. Every legacy name that
      // meant "the set/perform surface" now resolves to the Songs TAB with its
      // Setlist SEGMENT selected, so old internal callers and deep links land
      // where the user expects instead of falling through to a dead tab.
      if (name === 'jam' || name === 'setlist' || name === 'set') { name = 'library'; songsSeg = 'set'; }
      else if (name === 'tracks' || name === 'repertoire') name = 'library';
      var from = currentTab;
      applyTab(name);
      if (from && from !== name && window.NavHistory) {
        NavHistory.open('screen:' + name, function () { applyTab(from); currentTab = from; });
      }
      currentTab = name;
    }
    // PLAYER-FEEL v3: tabs stay live under the expanded Studio sheet - a tab
    // tap collapses the sheet to the bar first (real-player behavior), THEN
    // navigates. NavHistory.settleAfter pairs the sheet's raw close with the
    // tab's own layer swap synchronously (replaceState, no back/push race);
    // with no sheet open (or no NavHistory) it is a plain switch.
    document.querySelectorAll('.tabbar button').forEach(function (b) {
      b.onclick = function () {
        if (getStudioExpandedCb && getStudioExpandedCb() && collapseStudioRawCb && window.NavHistory) {
          NavHistory.settleAfter(collapseStudioRawCb, function () { switchTab(b.dataset.tab); });
        } else {
          switchTab(b.dataset.tab);
        }
      };
    });
    // The All | Setlist segment. A view switch inside a surface, so it pushes
    // no back-history layer - unlike a tab change, which does.
    if (el.songsSeg) {
      el.songsSeg.querySelectorAll('button[data-seg]').forEach(function (b) {
        b.onclick = function () { setSongsSeg(b.dataset.seg); };
      });
    }

    /* ===================== INIT ===================== */
    rebuildAll();
    // S-SET-INTEGRITY (UAT U22, load-heal): right after ALLSONGS exists,
    // silently prune any setlist entry that no longer resolves to a real
    // song - defensive like every other reader in this app (no toast; this
    // is housekeeping, not a user action - see safeSet's header comment on
    // passive vs user-initiated feedback). Must run before the first
    // renderSongs()/renderSetlist() so the very first paint never has to
    // defend against a dangling ref either.
    if (pruneDanglingSetlist(STATE.setlist, function (id) { return !!songById(id); })) saveSet({ passive: true });
    renderFilterChips();
    renderSongs();
    renderSetlist();
    // Library is the default-shown screen; set its context line (the tab-restore
    // below overwrites it when a saved non-library tab is reopened).
    paintContext('library');
    buildGrid();
    buildKeyPicker();
    renderKeyView();
    renderProgPicks();
    renderProg();
    // S-PROG-WRAP (UAT U8): re-evaluate the strip's full/compact threshold on
    // resize/orientation-change too, not just on add/remove - a phone rotated to
    // landscape (wider strip) or a device with a narrower composeWrap needs the
    // same degrade-or-restore check renderProg already runs on every mutation.
    // window.addEventListener is a browser-only API (undefined under Node's
    // test-stub `window`, matching the window.NavHistory guard pattern below) -
    // guarded so this is a no-op outside a real browser. Max 12 slots means a
    // plain re-render per resize tick is cheap enough to skip debouncing.
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', function () { renderProg(); });
    }
    // C1: renderKey() is what actually gates #soloBackingBtn's hidden state +
    // inline display (see renderKey above) - nothing else in INIT calls it, so
    // without this the button's very first paint relies on the CSS cascade bug
    // this fix works around, showing it before any key/chord exists.
    renderKey();

    // Give the chord pack a chance to wire its own UI (e.g. the Tune tab).
    if (pack && typeof pack.init === 'function') {
      pack.init({
        switchTab: switchTab,
        chordRootFreq: chordRootFreq,
        tpose: tpose
      });
    }

    // Reopen where you left off: restore the last active tab (Library is the default-shown,
    // so only switch when the saved tab is something else and its button actually exists).
    try {
      var savedTab = localStorage.getItem(ACTIVE_TAB_KEY), tabExists = false;
      var migratedToSetSegment = false;
      // Normalize a legacy saved tab through the SAME mapping switchTab applies,
      // so an old activeTab.v1 written before the Jam rename ('setlist'/'set' ->
      // Jam, 'tracks'/'repertoire' -> Library) restores to the right modern tab
      // instead of failing the tabExists check and falling back to Library.
      // SONGS-MERGE phase 1: 'jam' stopped being a tab - the setlist is a SEGMENT
      // of Songs now. A saved 'jam' restores to Songs with the Setlist segment
      // selected, and the key is REWRITTEN so the migration fires exactly once.
      //
      // Rewriting is not tidiness, it is the bug fix. The libType.v1 migration
      // below is the scar: it kept re-deriving on every load, so a migrated user
      // who later chose Library was forced back to Jam forever. A migration that
      // is not consumed is a sticky marker.
      if (savedTab === 'jam' || savedTab === 'setlist' || savedTab === 'set') {
        savedTab = 'library';
        migratedToSetSegment = true;
        try { localStorage.setItem(ACTIVE_TAB_KEY, 'library'); } catch (e) {}
      }
      else if (savedTab === 'tracks' || savedTab === 'repertoire') savedTab = 'library';
      // Pre-Jam versions kept Set/Perform as a Library SUBVIEW under libType.v1
      // (never written by this version). Consume it ONCE: migrate to Jam and
      // REMOVE the legacy key - otherwise a migrated user who later chooses
      // Library would be forced back to Jam on every reload (the sticky-marker
      // bug), since libType.v1 would keep overriding the real saved tab.
      if (localStorage.getItem(prefix + '.libType.v1') === 'set') {
        try { localStorage.removeItem(prefix + '.libType.v1'); } catch (e) {}
        if (!savedTab || savedTab === 'library') { savedTab = 'library'; migratedToSetSegment = true; }
      }
      // match by iterating buttons (not a built selector) so a malformed stored value can't
      // throw a selector SyntaxError and abort the restore.
      document.querySelectorAll('.tabbar button').forEach(function (b) { if (b.dataset.tab === savedTab) tabExists = true; });
      // A migrated setlist user lands on Songs with the Setlist segment showing.
      // The segment itself is never persisted (Songs always opens on All), so
      // this is a one-time courtesy for the tab they used to have, not state.
      if (migratedToSetSegment) songsSeg = 'set';
      if (savedTab && savedTab !== 'library' && tabExists) {
        switchTab(savedTab); // from=null (currentTab unset yet) -> no history push, just sets currentTab
      }
    } catch (e) {}
    // No restore above set currentTab (savedTab was library, missing, or its
    // button didn't exist) -> the markup's default-shown screen (Library) is
    // what's on screen. Seed currentTab to match so the FIRST real user
    // navigation correctly pushes a back-history layer.
    if (!currentTab) currentTab = 'library';
    if (bandOn()) applySongsSeg(); // the Band segment is in the markup, hidden
    if (document.documentElement && document.documentElement.setAttribute) document.documentElement.setAttribute('data-tab', currentTab);
    if (deskOn()) { wireChordScreenPrime('practice'); deskFill(); }

    /* ---- M-COMPETENCY LZ: the Skills panel, self-injected into the Settings
     * sheet body (#settingsBody). The Settings sheet markup lives in
     * play/index.html (a coupled parent merge surface this engine does not
     * edit), so - matching the songTray / composeToast self-injection pattern -
     * the panel APPENDS itself into the existing #settingsBody DOM node rather
     * than editing that file. It uses the shared .accSec/.accBtn/.accBody look
     * (Element Consistency Law) and drives its own single-section Accordion so
     * its open/close feel matches the other Settings sections. Guarded: if
     * competency.js is not wired (no window.Competency), nothing injects. */
    function mountSkillsPanel() {
      var C = competencyRef();
      if (!C || !C.FRAMEWORKS) return;                 // not wired yet -> no panel
      var body = document.getElementById('settingsBody');
      if (!body || document.getElementById('accSecSkills')) return; // no host, or already mounted

      var sec = document.createElement('section');
      sec.className = 'accSec'; sec.id = 'accSecSkills'; sec.setAttribute('data-acc', 'skills');
      var btn = document.createElement('button');
      btn.className = 'accBtn'; btn.id = 'accBtnSkills'; btn.type = 'button';
      btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', 'accBodySkills');
      // M-MUSICIAN-PROFILE-VNEXT: the user-facing abstraction is the musician
      // profile, not a list of "Skills" - the ids stay (every scenario + the
      // accordion registry key on them), only the word changes.
      btn.textContent = 'Musician profile';
      var pane = document.createElement('div');
      pane.className = 'accBody skillsPanel'; pane.id = 'accBodySkills';
      pane.setAttribute('role', 'region'); pane.setAttribute('aria-labelledby', 'accBtnSkills');
      pane.hidden = true;
      sec.appendChild(btn); sec.appendChild(pane);
      // S-WELCOME (operator 2026-07-18): About stays the LAST Settings section
      // - rarely-needed content sinks to the bottom. Round 16: anchor on the
      // AI Agent section first so the agent family reads together (Skills
      // right above the section that explains the agent surface), About last.
      var anchorSec = body.querySelector('.accSec[data-acc="about"]');
      if (anchorSec) body.insertBefore(sec, anchorSec); else body.appendChild(sec);

      // Hidden file input for import (shared by the first-start lead + the row).
      // S-SKILLS-PORTABLE (operator UAT 2026-07-16): accepts BOTH the v1 JSON
      // document AND a SKILL.md rendered by skill-md.js - a .md file's
      // embedded ```json block is the same document (lossless round-trip),
      // so competency.js's importProfile stays the ONE validator for both.
      // S17 (agent-interaction spec 4b, A8): the SAME picker also accepts a
      // `music-setup/v1` batch doc - a sibling JSON schema, disambiguated by
      // peeking `.schema` BEFORE dispatching (never by file extension - both
      // transports are plain .json). A non-setup .json falls through to the
      // existing profile-import path unchanged.
      var fileInput = document.createElement('input');
      fileInput.type = 'file'; fileInput.id = 'skillsImportFile';
      fileInput.accept = 'application/json,.json,text/markdown,.md'; fileInput.hidden = true;
      sec.appendChild(fileInput);
      // ONE schema peek for the whole picker - never throws; returns the
      // parsed object (or null on malformed JSON / a non-object) so the
      // dispatch below reads `.schema` once instead of re-parsing per shape.
      function peekJson(text) {
        try {
          var obj = JSON.parse(text);
          return (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : null;
        } catch (e) { return null; }
      }
      // Canonical-sharp the tonic for the Key <select> (its option VALUES are
      // canonical-sharp tokens - see repertoire-form.js rootOptionsHtml). A
      // jam entry's key.tonic is deliberately un-respelled by jam-link's
      // grammar (display flavor, not identity), so this is the one call site
      // that needs the raw value - same fix play/index.html's openJamSaveForm
      // applies to the `?jam=` deep link, via the same splitChord (theory.js).
      function normalizeKeyTonic(tonic) {
        if (!tonic) return '';
        var sp = splitChord ? splitChord(tonic) : null;
        return (sp && sp.root) || tonic;
      }
      // Prefill the add form from ONE validated setup-doc entry. A jam entry
      // seeds Chords (item.seq - repertoire-form.js already renders it as
      // prefill text, no DOM hack needed) + Key/Mode/Video; a track entry
      // seeds Title/Key/Mode/Video only (no chords - it's a video-only save,
      // same shape songbook.js's own openEditOrAdd produces). Nothing writes
      // storage here - Save is the user's own action, through the existing
      // createCustomItem validator (S17's "proposal, not a write" invariant).
      function openSetupEntry(entry) {
        if (!repForm || !entry) return;
        if (entry.type === 'jam') {
          repForm.open({
            mode: 'create',
            item: {
              t: entry.name || '', key: normalizeKeyTonic(entry.key && entry.key.tonic),
              mode: (entry.key && entry.key.minor) ? 'minor' : 'major',
              yt: entry.yt || null, seq: entry.chords || []
            },
            onSave: function (f) { createCustomItem(f); }
          });
        } else if (entry.type === 'track') {
          repForm.open({
            mode: 'create',
            item: { t: entry.name || '', key: normalizeKeyTonic(entry.key), mode: entry.mode || 'major', yt: entry.yt || null },
            onSave: function (f) { createCustomItem(f); }
          });
        }
      }
      // A batch doc can carry many entries; the minimal, user-driven UX is:
      // toast the count (+ how many were skipped, if any), then open the
      // FIRST entry's form for the user to review and Save - one entry at a
      // time, same as any other add. The rest stay in the file to re-import
      // after the first is handled (no queue/carousel - simplest correct).
      function applySetupDocFile(text) {
        var res;
        try { res = global.SetupDoc.parse(text); } catch (e) { res = { ok: false, reason: 'could not read file' }; }
        if (!res || !res.ok) {
          showToast((res && res.reason) ? ("Couldn't import - " + res.reason) : "Couldn't import that file", true);
          return;
        }
        var entries = res.doc.entries, first = entries[0], extra = entries.length - 1;
        var bits = [entries.length + (entries.length === 1 ? ' setup' : ' setups') + ' found'];
        if (extra) bits.push('opening the first - ' + (first.name || (first.type === 'jam' ? 'a jam' : 'a track')));
        if (res.skipped) bits.push(res.skipped + ' skipped');
        showToast(bits.join(' - '));
        openSetupEntry(first);
      }
      // M-MUSICIAN-PROFILE: the same picker also accepts a profile.json
      // (`musician-profile/v1`, the person-owned document the bundle now
      // ships). Same schema dispatch as the setup doc - never by file name.
      // Import MERGES under the participation contract (known sections by
      // id, unknown keys preserved). It deliberately does NOT feed the app's
      // own progression counters back from the profile: those records are
      // readable by every participant and their numbers are plain data, so
      // re-ingesting them would let an edited hand-back move the Skills bars
      // for competencies nothing observed. Counters travel between devices
      // in the backup envelope (byte-faithful restore), never through here.
      function applyProfileDoc(obj) {
        var MP = global.MusicianProfile, res;
        try { res = MP.importJson(obj); } catch (e) { res = { ok: false, reason: 'could not read file' }; }
        if (!res || !res.ok) {
          showToast((res && res.reason) ? ("Couldn't import - " + res.reason) : "Couldn't import that file", true);
          return;
        }
        var a = res.added || {}, parts = [];
        if (a.assessments) parts.push(a.assessments + ' assessment' + (a.assessments === 1 ? '' : 's'));
        if (a.goals) parts.push(a.goals + ' goal' + (a.goals === 1 ? '' : 's'));
        if (a.evidence) parts.push(a.evidence + ' evidence record' + (a.evidence === 1 ? '' : 's'));
        showToast('Imported your musician profile' + (parts.length ? ' - ' + parts.join(', ') : ''));
      }
      fileInput.onchange = function () {
        var f = fileInput.files && fileInput.files[0];
        if (!f) return;
        var rdr = new FileReader();
        rdr.onload = function () {
          var text = String(rdr.result);
          var isMd = /\.md$/i.test(f.name || '');
          var peeked = isMd ? null : peekJson(text);
          var schema = peeked ? peeked.schema : null;
          if (schema && global.MusicianProfile && schema === global.MusicianProfile.SCHEMA) {
            applyProfileDoc(peeked);
            fileInput.value = '';
            renderSkillsPanel();
            return;
          }
          if (schema && global.SetupDoc && schema === global.SetupDoc.SCHEMA) {
            applySetupDocFile(text);
            fileInput.value = '';
            return;
          }
          var res;
          try {
            if (isMd && global.SkillMd && typeof global.SkillMd.parse === 'function') {
              var md = global.SkillMd.parse(text);
              res = md.ok ? C.importProfile(md.doc) : { ok: false, reason: md.reason };
            } else {
              res = C.importProfile(text);
            }
          } catch (e) { res = { ok: false, reason: 'could not read file' }; }
          if (res && res.ok) { showToast('Imported your ' + skillName(res.skill) + ' profile'); }
          else { showToast((res && res.reason) ? ("Couldn't import - " + res.reason) : "Couldn't import that file", true); }
          fileInput.value = ''; // allow re-picking the same file
          renderSkillsPanel();
        };
        rdr.onerror = function () { showToast("Couldn't read that file", true); fileInput.value = ''; };
        rdr.readAsText(f);
      };

      function skillName(id) {
        for (var i = 0; i < C.FRAMEWORKS.length; i++) if (C.FRAMEWORKS[i].id === id) return C.FRAMEWORKS[i].name;
        return id;
      }
      function fmtDate(iso) {
        if (!iso) return '';
        try { var d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); } catch (e) { return ''; }
      }
      function downloadBlob(blob, filename, doneMsg) {
        try {
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url; a.download = filename;
          document.body.appendChild(a); a.click(); document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(url); }, 0);
          if (doneMsg) showToast(doneMsg);
        } catch (e) { showToast("Couldn't export on this device", true); }
      }
      // S-SKILLS-PORTABLE: per-skill export is a SKILL.md (open skills format;
      // the v1 JSON travels INSIDE it as the embedded data block - see
      // skill-md.js), named <skill-id>-SKILL.md as a bare download. The
      // whole-bundle export below zips every skill as <skill-id>/SKILL.md
      // (the folder convention) via the dependency-free zip-store.js.
      function downloadProfile(skillId) {
        var json = C.exportProfile(skillId);
        var md = (json && global.SkillMd && typeof global.SkillMd.render === 'function')
          ? global.SkillMd.render(json) : null;
        if (!md) { showToast("Nothing to export yet", true); return; }
        downloadBlob(new Blob([md], { type: 'text/markdown' }), skillId + '-SKILL.md', 'Exported ' + skillName(skillId));
      }
      function downloadBundle() {
        if (!global.SkillMd || !global.ZipStore) { showToast("Couldn't export on this device", true); return; }
        var files = [];
        C.FRAMEWORKS.forEach(function (fw) {
          var json = C.exportProfile(fw.id);
          var md = json ? global.SkillMd.render(json) : null;
          if (md) files.push({ path: global.SkillMd.bundlePath(fw.id), text: md });
        });
        var skillCount = files.length; // SKILL.md files only; profile.json + docs come next
        // AGENTS.md: self-describing agent instructions bundled at the zip root
        // (S13 A1) so a user-side coding agent handed only this folder can
        // orient with zero app code. Guarded (agent-readme.js not wired yet on
        // an older cached build) - the skills bundle still exports without it.
        if (global.AgentReadme && typeof global.AgentReadme.text === 'function') {
          files.push({ path: 'AGENTS.md', text: global.AgentReadme.text() });
        }
        // README.md: the zip's front door (UAT batch 6, "should describe itself
        // without any additional prompting just by uploading the zip file").
        // AGENTS.md already carried the whole contract, but nothing was NAMED the
        // file a person or an agent opens first in an unfamiliar folder - so the
        // bundle was self-describing to anyone who already knew where to look.
        // Guarded like the rest: an older cached agent-readme.js has no readme().
        if (global.AgentReadme && typeof global.AgentReadme.readme === 'function') {
          files.push({ path: 'README.md', text: global.AgentReadme.readme() });
        }
        // capabilities.json: the app capability manifest at the zip root, so
        // the bundle alone tells an agent what the app can do (surfaces, data
        // keys, interchange contracts) - zero network, per AGENTS.md's own
        // "no app code, network, or account required" promise. Guarded like
        // AGENTS.md (capabilities.js not wired yet on an older cached build).
        if (global.Capabilities && typeof global.Capabilities.json === 'function') {
          files.push({ path: 'capabilities.json', text: global.Capabilities.json() });
        }
        // profile.json (M-MUSICIAN-PROFILE): the PERSON-owned musician-profile/v1
        // document - the taxonomy, the app's progression as EVIDENCE (modality
        // compose, never a level claim), the one self-report the app holds,
        // goals + plan a coach stewards, and every record other participants
        // wrote (preserved verbatim). Self-describing: it carries the
        // participation contract inside, so AGENTS.md stays optional. Guarded
        // like the rest (musician-profile.js not wired on an older build).
        if (global.MusicianProfile && typeof global.MusicianProfile.exportJson === 'function') {
          try {
            var pj = global.MusicianProfile.exportJson(undefined, {
              frameworks: C.FRAMEWORKS, progression: C.load(),
              selfReport: (global.GuidanceLevel && typeof global.GuidanceLevel.get === 'function') ? global.GuidanceLevel.get() : null,
              selfReportAt: (global.GuidanceLevel && typeof global.GuidanceLevel.at === 'function') ? global.GuidanceLevel.at() : null,
              version: (global.BuildStamp && global.BuildStamp.VERSION) || null
            });
            if (pj) files.push({ path: 'profile.json', text: pj });
          } catch (e) { /* storage blocked - ship without the profile */ }
        }
        // Nothing of the PERSON's in the zip (no skill has evidence AND no
        // profile) -> nothing to export. A device holding only an imported
        // profile.json still exports it - the lifelong document must never be
        // trapped behind the app's own compose counters.
        if (!files.some(function (f) { return f.path === 'profile.json' || /\/SKILL\.md$/.test(f.path); })) {
          showToast("Nothing to export yet", true); return;
        }
        // Round 18 (operator friction: "I had to export my skills in a
        // separate zip after I started the coaching conversation... a single
        // export I can start a new conversation with"): the FULL backup
        // envelope rides in the same zip, at the exact name AGENTS.md
        // documents - one export from the phone is the complete conversation
        // starter: instructions + skills + the user's latest data. Guarded
        // like AGENTS.md (an older cached backup.js still exports the rest),
        // and a snapshot failure never sinks the bundle.
        if (global.Backup && typeof global.Backup.snapshot === 'function') {
          try {
            var env = global.Backup.snapshot(localStorage, new Date().toISOString());
            files.push({ path: 'music-songbook-' + env.exportedAt.slice(0, 10) + '.json', text: JSON.stringify(env, null, 2) });
          } catch (e) { /* storage blocked - ship without the envelope */ }
        }
        try {
          var bytes = global.ZipStore.build(files);
          downloadBlob(new Blob([bytes], { type: 'application/zip' }), 'music-agent-bundle.zip',
            'Exported the agent bundle (' + skillCount + ' skills + your data)');
        } catch (e) { showToast("Couldn't export on this device", true); }
      }

      // Rebuild the panel body from the current working copy every open, so it
      // reflects evidence recorded since it was last viewed.
      function renderSkillsPanel() {
        pane.textContent = '';
        var hint = document.createElement('p'); hint.className = 'setHint';
        hint.textContent = 'Your musician profile - what kind of musician you are, what you are developing, and what to do next. The app adds what it has seen you do; a coach adds the rest. Stays on this device - export it to carry it across.';
        pane.appendChild(hint);

        // M-MUSICIAN-PROFILE-VNEXT: the panel renders FROM the profile (the
        // person's document), with the app's own counters riding beside the
        // instrument rows as evidence. `view` is composed in memory - the
        // stored profile (or a blank) plus the taxonomy the app contributes -
        // and never persisted here; export is the only writer.
        var MPm = global.MusicianProfile;
        var mprof = (MPm && typeof MPm.loadStored === 'function') ? MPm.loadStored() : null;
        var progression = C.load();
        var sm = null, lines = [], view = null;
        if (MPm && typeof MPm.summary === 'function') {
          try {
            view = MPm.compose(mprof || MPm.blank(), {
              frameworks: C.FRAMEWORKS, progression: progression,
              selfReport: (global.GuidanceLevel && typeof global.GuidanceLevel.get === 'function') ? global.GuidanceLevel.get() : null,
              selfReportAt: (global.GuidanceLevel && typeof global.GuidanceLevel.at === 'function') ? global.GuidanceLevel.at() : null,
              device: MPm.deviceId()
            });
            sm = MPm.summary(view, C.FRAMEWORKS, progression);
            lines = MPm.headline(sm);
          } catch (e) { sm = null; lines = []; }
        }

        // 1. What kind of musician am I? - the headline, one short line per
        // group. "not yet assessed" is the honest answer on a fresh device.
        if (lines.length) {
          var head = document.createElement('div'); head.className = 'profileHead'; head.id = 'profileHeadline';
          lines.forEach(function (t) {
            var l = document.createElement('p'); l.className = 'profileLine'; l.textContent = t; head.appendChild(l);
          });
          pane.appendChild(head);
        }

        // 2. What am I developing / what should I do next? - goals, the
        // coach's current focus, and the open plan items. The coach owns the
        // plan; the app shows it. A plan item that carries a deep link INTO
        // THIS APP renders as the tappable action-row primitive; any other
        // link is text (never a foreign tappable link from a hand-back).
        var goals = sm ? sm.goals.filter(function (g) { return g.status !== 'parked'; }) : [];
        var planItems = sm ? sm.planItems : [];
        var focus = sm ? sm.focus : [];
        if (goals.length || planItems.length || focus.length) {
          var gp = document.createElement('div'); gp.className = 'skillGoals'; gp.id = 'skillsGoals';
          goals.forEach(function (g) {
            var l = document.createElement('p'); l.className = 'skillPref';
            l.textContent = 'Goal: ' + g.statement + (g.status === 'met' ? ' - met' : '');
            gp.appendChild(l);
          });
          focus.forEach(function (t, i) {
            var f = document.createElement('p'); f.className = 'skillPref'; if (i === 0) f.id = 'skillsFocus';
            f.textContent = 'Focus: ' + t; gp.appendChild(f);
          });
          planItems.forEach(function (i) {
            var link = (MPm && typeof MPm.appLink === 'function') ? MPm.appLink(i.deep_link) : null;
            var prefix = (i.kind === 'edge' ? 'Next edge: ' : 'Next: ');
            if (link) {
              var a = document.createElement('a'); a.className = 'setAction planLink'; a.href = link;
              var lbl = document.createElement('span'); lbl.className = 'saLbl'; lbl.textContent = prefix + i.statement;
              var go = document.createElement('span'); go.className = 'saGo'; go.setAttribute('aria-hidden', 'true'); go.textContent = '>';
              a.appendChild(lbl); a.appendChild(go); gp.appendChild(a);
            } else {
              var l2 = document.createElement('p'); l2.className = 'skillPref';
              l2.textContent = prefix + i.statement + (i.status === 'doing' ? ' - in progress' : '');
              gp.appendChild(l2);
            }
          });
          pane.appendChild(gp);
        }

        // "Has data" = the app's own counters OR an imported musician profile:
        // a device that only ever received a coach's profile.json must still
        // be able to export the person-owned document.
        var has = C.hasData() || !!mprof;
        var importRow = document.createElement('button');
        importRow.className = 'setAction skillsImportRow'; importRow.type = 'button';
        var it = document.createElement('span'); it.className = 'saLbl'; it.textContent = 'Import a profile';
        importRow.appendChild(it);
        importRow.onclick = function () { fileInput.click(); };
        if (!has) pane.appendChild(importRow); // lead with import when empty

        // One row per competency: the app's own counter (bar + number) when it
        // observed anything, the latest profile assessment when one exists,
        // "not yet observed" when neither. UNASSESSED is explicit - never a
        // bar at 0 read as a score. Rows without a counter (musicianship, an
        // instrument the app does not model) have no bar at all.
        function compRowEl(c) {
          var cr = document.createElement('div'); cr.className = 'compRow';
          var cn = document.createElement('span'); cn.className = 'compName'; cn.textContent = c.name;
          cr.appendChild(cn);
          var k = c.counter, observed = !!(k && ((k.evidence_count || 0) > 0 || (k.level || 0) > 0));
          var counterText = '';
          if (observed) {
            var when = fmtDate(k.last_evidence);
            counterText = (k.level || 0) + ' / ' + k.target + (k.evidence_count ? ' · ' + k.evidence_count + '×' : '') + (when ? ' · ' + when : '');
            var bar = document.createElement('div'); bar.className = 'compBar'; bar.setAttribute('role', 'img');
            bar.setAttribute('aria-label', c.name + ': level ' + (k.level || 0) + ' of a ' + k.target + ' target');
            var fill = document.createElement('div'); fill.className = 'compBarFill';
            fill.style.width = Math.max(0, Math.min(100, k.level || 0)) + '%';
            bar.appendChild(fill); cr.appendChild(bar);
          }
          var cm = document.createElement('span'); cm.className = 'compMeta';
          var status = c.assessment ? c.status : null;
          cm.textContent = status ? (counterText ? status + ' · ' + counterText : status)
            : (counterText || (k ? 'not yet observed' : 'not yet assessed'));
          cr.appendChild(cm);
          return cr;
        }
        function groupRow(g, opts) {
          opts = opts || {};
          var row = document.createElement('div'); row.className = 'skillRow';
          row.setAttribute('data-skill', g.id);
          var head = document.createElement('button'); head.className = 'skillHead'; head.type = 'button';
          head.setAttribute('aria-expanded', 'false');
          var nm = document.createElement('span'); nm.className = 'skillName'; nm.textContent = g.name;
          var meta = document.createElement('span'); meta.className = 'skillMeta';
          var total = g.competencies.length;
          // Same rule as the headline (MusicianProfile.groupLine) so the row
          // never contradicts the line above it; the Musicianship group has no
          // branch claim and reads its split.
          meta.textContent = (opts.areas || !MPm || typeof MPm.groupLine !== 'function')
            ? (g.assessed ? g.assessed + ' of ' + total + ' assessed' : (g.observed ? g.observed + ' observed' : 'not yet assessed'))
            : MPm.groupLine(g);
          head.appendChild(nm); head.appendChild(meta);
          var detail = document.createElement('div'); detail.className = 'skillDetail'; detail.hidden = true;
          head.onclick = function () {
            var open = detail.hidden;
            detail.hidden = !open;
            head.setAttribute('aria-expanded', open ? 'true' : 'false');
          };
          // A branch-level claim (the app's own self-report, a coach's "guitar:
          // advanced") is the first row of the detail, in the FULL describe()
          // form - value, method, confidence, date - so the glance line above
          // never has to carry it.
          if (g.assessment && g.status) {
            var ov = document.createElement('div'); ov.className = 'compRow';
            var on = document.createElement('span'); on.className = 'compName'; on.textContent = 'Overall';
            var om = document.createElement('span'); om.className = 'compMeta'; om.textContent = g.status;
            ov.appendChild(on); ov.appendChild(om); detail.appendChild(ov);
          }
          if (opts.areas) {
            // Musicianship: sub-grouped by area (ear / harmony / ...), each a
            // quiet subhead over its competency rows.
            opts.areas.forEach(function (area) {
              var ah = document.createElement('p'); ah.className = 'compArea'; ah.textContent = area.name;
              detail.appendChild(ah);
              area.competencies.forEach(function (c) { detail.appendChild(compRowEl(c)); });
            });
          } else {
            g.competencies.forEach(function (c) { detail.appendChild(compRowEl(c)); });
          }
          // Preferences (operator addendum): quiet read-only lines when present.
          var fwProf = opts.frameworkId ? C.getProfile(opts.frameworkId) : null;
          if (fwProf && Array.isArray(fwProf.preferences) && fwProf.preferences.length) {
            fwProf.preferences.forEach(function (p) {
              var pr = document.createElement('p'); pr.className = 'skillPref';
              var n = p.evidence_count || 0;
              pr.textContent = 'Style: ' + (p.statement || '') + (n ? ' - ' + n + ' session' + (n === 1 ? '' : 's') : '');
              detail.appendChild(pr);
            });
          }
          if (opts.frameworkId) {
            var actRow = document.createElement('div'); actRow.className = 'skillActs';
            var exp = document.createElement('button'); exp.className = 'btn ghost skillExport'; exp.type = 'button';
            exp.textContent = 'Export ' + g.name;
            exp.onclick = function () { downloadProfile(opts.frameworkId); };
            actRow.appendChild(exp); detail.appendChild(actRow);
          }
          row.appendChild(head); row.appendChild(detail);
          return row;
        }
        var fwIds = {}; C.FRAMEWORKS.forEach(function (fw) { fwIds[fw.id] = true; });
        if (sm) {
          // Musicianship (global, transferable) - ONE row, areas inside.
          var msTotal = sm.musicianship.reduce(function (n, g) { return n + g.competencies.length; }, 0);
          if (msTotal) {
            var msGroup = { id: 'musicianship', name: 'Musicianship', assessed: sm.musicianshipAssessed, observed: 0, assessment: null,
              competencies: [].concat.apply([], sm.musicianship.map(function (g) { return g.competencies; })) };
            pane.appendChild(groupRow(msGroup, { areas: sm.musicianship }));
          }
          // Instruments: the app's frameworks (with bars + Export) first, then
          // any instrument only the profile knows (bass, piano...).
          sm.instruments.forEach(function (g) {
            var fwId = fwIds[g.id] ? g.id : null; // group keys ARE framework ids
            pane.appendChild(groupRow(g, { frameworkId: fwId }));
          });
          sm.crafts.forEach(function (g) { pane.appendChild(groupRow(g, { frameworkId: fwIds[g.id] ? g.id : null })); });
          sm.other.forEach(function (g) { pane.appendChild(groupRow(g, {})); });
        } else {
          // musician-profile.js not wired (older cached build): the plain
          // per-framework rows from the app's own counters.
          C.FRAMEWORKS.forEach(function (fw) {
            var prof = C.getProfile(fw.id);
            var g = { id: fw.id, name: fw.name, assessed: 0, observed: 0, assessment: null,
              competencies: (prof.competencies || []).map(function (c) { return { id: c.id, name: c.name, assessment: null, status: '', counter: c }; }) };
            pane.appendChild(groupRow(g, { frameworkId: fw.id }));
          });
        }

        // 3. Evidence and history - the detail view, closed by default (the
        // disclosure primitive the agent docs already use). Lists every
        // evidence record and every superseded assessment the profile holds.
        if (sm && view && (sm.evidence.length || view.assessments.length)) {
          var det = document.createElement('details'); det.className = 'agentDisclose'; det.id = 'profileHistory';
          var sum = document.createElement('summary'); sum.className = 'setAction agentDiscloseHead';
          var sl = document.createElement('span'); sl.className = 'saLbl'; sl.textContent = 'Evidence and history';
          sum.appendChild(sl); det.appendChild(sum);
          var body = document.createElement('div'); body.className = 'agentDiscloseBody';
          sm.evidence.forEach(function (e) {
            var l = document.createElement('p'); l.className = 'skillPref';
            var when = fmtDate(e.at);
            l.textContent = (when ? when + ' · ' : '') + (e.kind || 'evidence') + (e.modality ? ' · ' + e.modality : '') + (e.source ? ' · ' + e.source : '')
              + (e.data && e.data.analyzed === false ? ' · attached, not analyzed' : '');
            body.appendChild(l);
          });
          var latestBy = sm.latest || MPm.latestMap(view); // one pass, not one scan per record
          view.assessments.forEach(function (a) {
            var latest = latestBy[a.competency];
            if (!latest || latest.id === a.id) return; // current ones are in the rows above
            var l = document.createElement('p'); l.className = 'skillPref';
            var when = fmtDate(a.at);
            l.textContent = (when ? when + ' · ' : '') + a.competency + ': ' + String(a.value) + ' (' + (a.method || 'assessed') + ', superseded)';
            body.appendChild(l);
          });
          det.appendChild(body);
          pane.appendChild(det);
        }

        // S-SKILLS-PORTABLE: whole-bundle export - every skill as
        // <skill-id>/SKILL.md + profile.json in one zip (only when there is data to carry).
        if (has) {
          var exportAllRow = document.createElement('button');
          exportAllRow.className = 'setAction skillsExportAllRow'; exportAllRow.type = 'button';
          var et = document.createElement('span'); et.className = 'saLbl'; et.textContent = 'Export for my AI';
          exportAllRow.appendChild(et);
          exportAllRow.onclick = downloadBundle;
          pane.appendChild(exportAllRow);
        }
        if (has) pane.appendChild(importRow); // populated view: import lives at the bottom

        // UAT batch 6: the AI Agent accordion is merged in here. Its markup lives
        // in play/index.html as #agentBlock (a plain div, deliberately outside the
        // .accSec scan - see the comment there) and is ADOPTED into this pane, so
        // the ids survive and index.html's wireAgentSection() keeps binding them.
        // Appended last: Export and Import are the job, the docs are a disclosure.
        // MUST live inside renderSkillsPanel, not mountSkillsPanel: this function
        // clears the pane with textContent='' on every open, so an adoption done
        // once at mount is wiped by the first render (it was, and only the live
        // render caught it - the node suite passed the whole time).
        var agentBlock = document.getElementById('agentBlock');
        if (agentBlock) { agentBlock.hidden = false; pane.appendChild(agentBlock); }
      }

      // S-SETTINGS-UAT (operator UAT 2026-07-16): JOIN the page's 'settings'
      // accordion group instead of running a parallel single-section
      // accordion - the old shape opened Skills WITHOUT collapsing the other
      // sections (two independent groups can both hold an open section), the
      // exact "opens independently" finding. Accordion.join is order-proof
      // (queues if the page group hasn't init'd yet), onOpen keeps the
      // lazy-render-on-every-open behavior, and the primitive itself now
      // scrolls a tapped-open section into view (the "feels like nothing
      // happens - it opened off-screen" half of the finding).
      var joined = !!(global.Accordion && typeof global.Accordion.join === 'function'
        && global.Accordion.join('settings', { btn: btn, body: pane, onOpen: renderSkillsPanel }));
      // Fallback wiring when Accordion is unavailable (keeps the panel usable).
      if (!joined) {
        btn.onclick = function () {
          var open = pane.hidden; pane.hidden = !open;
          btn.setAttribute('aria-expanded', open ? 'true' : 'false');
          if (open) renderSkillsPanel();
        };
      }
      // UAT batch 6 ("can't we merge skills and agent accordion?"): the injected
      // 'Export agent bundle' row is GONE. It called the identical downloadBundle
      // as the Skills section's own 'Export all skills' - one zip, two names, two
      // accordions. Two buttons that differ only in label is what made the user
      // believe there were two different exports to reason about.
    }

    try { mountSkillsPanel(); } catch (e) { /* the Settings Skills panel is non-critical - never block mount */ }

    /* ---- controller ---- */
    return {
      switchTab: switchTab,
      openSong: openPractice,
      // A ?band=1 link (band-ui.js link()): show the Band list on that station.
      showBand: function (slug) { switchTab('library'); setSongsSeg('band'); setBandStation(slug || null); },
      getState: function () { return STATE; },
      getSongs: function () { return ALLSONGS.slice(); },
      rebuild: function () { rebuildAll(); renderFilterChips(); renderSongs(); renderSetlist(); if (currentTab === 'library') deskFill(); },
      // S-CHORD-COLLAPSE (Volley 3 High #1): re-render the Compose grids so a
      // guidance-level change (Settings row or the one-time ask) applies to
      // ALREADY-rendered palettes/filmstrip immediately - not on the next
      // compose mutation. Both callees no-op safely when Compose isn't wired
      // (buildGrid checks el.catChips/el.buildGrid, renderProg checks el.prog).
      // renderSuggest too: its chips carry numerals (the Roman-numeral setting).
      refreshCompose: function () { buildGrid(); renderProg(); renderSuggest(); },
      receiveChords: receiveChords,
      // PLAYER-FEEL v6: the player's prev/next/auto-advance entry (see
      // playablePool/playNeighbor above; wired via Tracks.mount's `advance`).
      playNeighbor: playNeighbor,
      // M2: opens the Add/Edit form for an existing custom item by id. Exposed on
      // the controller so tracks.js's Studio "Edit this track" link (wired via
      // Tracks.mount's onEditRequest) can reach it without a circular require.
      openEditForm: openEditForm,
      openEditOrAdd: openEditOrAdd,
      setCustomVideo: setCustomVideo,
      // S-SET-INTEGRITY (UAT U22): exposed so callers reachable without a real
      // repertoire-form.js (its own Delete/Revert button is the normal UI
      // entry point, already confirm()-gated upstream of this call) can drive
      // the delete-heal + toast+action undo directly - same pattern as
      // openEditForm/setCustomVideo above.
      deleteCustomItem: deleteCustomItem,
      // S-SONG-MODE: the Compose view state, exposed for tests + future callers
      // (e.g. a deep link straight to the Song canvas). setComposeMode ignores
      // unknown values, so this can never wedge the screen.
      composeMode: function () { return composeMode; },
      setComposeMode: setComposeMode,
      // Phase B: reopen a saved song on the Song canvas by id (the song view's
      // "Continue building" button routes here; exposed for tests + deep links).
      continueBuilding: function (id) { continueBuilding(songById(id)); }
    };
  }

  // S-SONG-MODE: the Song toggle's badge text - the count of buffered sections
  // rides the segment label ('Song · 2') so parked song work stays visible from
  // Chords mode (recognition over recall; numbers beat adverbs). Pure, exported
  // for tests; the '·' matches the section chips' existing label convention.
  function songBadgeText(n) { return n > 0 ? 'Song · ' + n : 'Song'; }

  // S-SONG-MODE Phase B: the INVERSE of buildSongFromSections - parse a saved
  // song's sheet back into builder sections so "Continue building" can reopen
  // it on the Song canvas. One section per sheet row that carries at least one
  // [chord] token (a builder-made song round-trips exactly; a lyric-rich or
  // hand-edited sheet still yields its chords - the lyrics stay safe on the
  // saved record, which update-in-place only overwrites with a NEW sheet on
  // save). Chordless rows are skipped, junk shapes never throw. Pure, exported.
  function sectionsFromSheet(sheet) {
    var out = [];
    (Array.isArray(sheet) ? sheet : []).forEach(function (row) {
      if (!Array.isArray(row) || row.length < 2) return;
      var toks = [];
      String(row[1]).replace(/\[([^\]]+)\]/g, function (m, c) { toks.push(c.trim()); return m; });
      var label = String(row[0] || 'Section');
      // Operator UAT 2026-07-17: legacy plain-progression saves carry the
      // off-vocabulary "Progression" label (buildSheetFromSeq pre-fix). Map it
      // to Verse at parse time so the builder + section dropdown always speak
      // the standard section set; the record self-heals to Verse on next save.
      if (label === 'Progression') label = 'Verse';
      if (toks.length) out.push({ label: label, seq: toks });
    });
    return out;
  }

  /* ---------- public surface ---------- */
  global.Songbook = {
    mount: mount,
    songBadgeText: songBadgeText,
    sectionsFromSheet: sectionsFromSheet,
    // pure helpers exposed for chord packs / tests
    tpose: tpose,
    tposeLine: tposeLine,
    splitChord: splitChord,
    noteToPc: noteToPc,
    chordRootFreq: chordRootFreq,
    renderSheet: renderSheet,
    renderChordOnly: renderChordOnly,
    // S-UI-RECONCILE (Lane A): key-aware song-view/Stage display speller + the
    // action-ladder delete-button class contract - exposed for regression tests.
    chordSpeller: chordSpeller,
    deleteBtnClass: deleteBtnClass,
    clampFontScale: clampFontScale, // v3 sizing model's legibility clamp (test/perform-sizing.test.js)
    stepScaleFrom: stepScaleFrom, // v3 A-/A+ step math - monotonic from the EFFECTIVE scale (test/perform-sizing.test.js)
    soloKeyFor: soloKeyFor,
    isMine: isMine,
    hasChordSheet: hasChordSheet,
    keySeedToken: keySeedToken,
    addAffordance: addAffordance,
    shadowedCatalogIds: shadowedCatalogIds,
    buildAllSongs: buildAllSongs,
    buildSheetFromSeq: buildSheetFromSeq,
    buildSongFromSections: buildSongFromSections, // M-13 SONG BUILDER: section buffer -> {seq, sheet}
    shadowedTrackKeys: shadowedTrackKeys,
    remapSetlist: remapSetlist,
    // S-SET-INTEGRITY (UAT U22): load-heal + defensive-nav pure helpers
    pruneDanglingSetlist: pruneDanglingSetlist,
    skipNoticeText: skipNoticeText,
    studioTarget: studioTarget,
    libraryFilter: libraryFilter,
    libraryEmptyState: libraryEmptyState,
    firstrunShouldRender: firstrunShouldRender,
    savebasicsShouldRender: savebasicsShouldRender,
    chordtapShouldRender: chordtapShouldRender,
    ytSearchURL: ytSearchURL,
    nextTranspose: nextTranspose,
    chordsFromDegrees: chordsFromDegrees,
    // M-13 g1: roman -> canonical-sharp token realization (via Circle.romanFor,
    // inverted) + key-aware display naming, exposed for unit tests.
    romanChordSuffix: romanChordSuffix,
    realizeRoman: realizeRoman,
    realizeSection: realizeSection,
    dispChordNameInKey: dispChordNameInKey,
    chordNotesInKey: chordNotesInKey, // G3 S-TONES: key-aware chord tones
    // M-13 g3: competency-profile-driven suggestion re-rank + why-cue, exposed
    // for unit tests (pure - no DOM, no localStorage).
    suggestionComplexity: suggestionComplexity,
    matchedPreference: matchedPreference,
    personalizeSuggestions: personalizeSuggestions,

    convertProgressionQualities: convertProgressionQualities,
    chordInKey: chordInKey,
    romanInKey: romanInKey,
    mergeSuggestionRow: mergeSuggestionRow,
    PROGRESSIONS: PROGRESSIONS,
    COMPOSE_MAX: COMPOSE_MAX, // D-CAP12: the Compose progression cap (12)
    progStripMode: progStripMode, // S-PROG-WRAP (UAT U8): full/compact strip threshold
    degreeOf: degreeOf,
    completions: completions,
    inferKey: inferKey,
    ROOTS: ROOTS,
    wireTapCancel: wireTapCancel,
    buildClearSnapshot: buildClearSnapshot,
    applyClearSnapshot: applyClearSnapshot,
    // M-GUIDE W3b: Compose key-view solo-scale preview - pure derivation, exposed for tests
    soloChipScale: soloChipScale, firstChordIsHome: firstChordIsHome,
    soloChipCaption: soloChipCaption,
    // S-CHIPS-PLUS: degrees-line derivation, same export pattern as the two above
    soloChipDegrees: soloChipDegrees
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.Songbook;

})(typeof window !== 'undefined' ? window : this);
