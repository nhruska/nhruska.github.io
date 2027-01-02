/* =====================================================================
 * repertoire-form.js  -  unified Add/Edit form for custom repertoire items
 * ---------------------------------------------------------------------
 * ONE form, two entry modes (create / edit), for user-owned ("Mine") songs
 * and standalone backing tracks. Curated catalog (non-custom) items stay
 * read-only - this form never touches songs.json / tracks.json.
 *
 * Mountable, instrument-agnostic, no build step (flat <script>, matches the
 * rest of music/shared/). Pure field-parsing helpers are exported for tests.
 *
 *   RepertoireForm.mount({ container? })  -> { open(opts), close() }
 *     opts = {
 *       mode: 'create' | 'edit',
 *       fork: boolean (optional; forking a catalog song - hides the Chords field
 *             since chords+lyrics are preserved from the original, and relabels
 *             the dialog "Edit" / delete -> "Revert to original"),
 *       built: boolean (optional; a song written in sections - its chords, key and
 *             mode only change together in Compose, so none is editable here),
 *       item: {...} (edit mode: the existing custom song/track to prefill; also
 *             the fork seed in fork+create mode),
 *       onSave: function(fields) (host persists; may navigate). A VALID save always
 *             closes the form (via NavHistory.settleAfter) - the return value is no
 *             longer a close-veto. Invalid input (empty title / bad URL) is caught
 *             BEFORE onSave and keeps the form open.
 *       onDelete: function() (edit mode only; optional)
 *     }
 * ===================================================================== */
(function (global) {
  'use strict';

  var ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  // HTML-escape via the shared esc.js (loaded before this file everywhere
  // it's consumed).
  function esc(s) { return global.Esc.esc(s); }
  // Parse a freeform chords/seq textarea (space or comma separated tokens) into
  // a clean chord-token array. Empty input -> [] (a standalone track, no sheet).
  function parseSeq(raw) {
    return String(raw || '').split(/[\s,]+/).map(function (s) { return s.trim(); }).filter(Boolean);
  }
  function seqToText(seq) { return (Array.isArray(seq) ? seq : []).join(' '); }
  // The 5-mode vocabulary custom items can carry (locked interface). The form
  // must round-trip ALL of them - don't narrow the Mode select to major/minor
  // or dorian/mixolydian songs get rewritten to major on every edit. 'blues'
  // joined with the playlist import (imported blues jams are mode:'blues',
  // same as the seed catalog; without it here, EDITING one would silently
  // rewrite it to major through normFormMode).
  var MODES = ['major', 'minor', 'dorian', 'mixolydian', 'blues'];
  function normFormMode(v) {
    var m = String(v == null ? '' : v).trim().toLowerCase();
    return MODES.indexOf(m) >= 0 ? m : 'major';
  }
  // Build the Key dropdown's <option> list. Option LABELS respell via the one
  // provider (Circle.preferredTonicName), derived from the currently-selected
  // mode - option VALUES stay canonical-sharp tokens so saves round-trip
  // unchanged. Deriving the label from the actual mode (not hardcoded 'major')
  // is what keeps a minor/dorian/mixolydian item showing the right enharmonic
  // (D# minor's preferred name is D#, not the major-mode Eb). Cir is
  // dependency-injected: defaults to global.Circle (absent under Node, hence
  // the fallback to the raw token) but a test can pass circle.js directly to
  // exercise the real respelling. Both render() and the Mode-select change
  // handler call this same function so the two call sites can't drift.
  function rootOptionsHtml(selMode, selKey, Cir) {
    if (Cir === undefined) Cir = (global && global.Circle) ? global.Circle : null;
    return ROOTS.map(function (r) {
      var disp = (Cir && Cir.preferredTonicName) ? Cir.preferredTonicName(r, selMode) : r;
      return '<option value="' + esc(r) + '"' + (r === selKey ? ' selected' : '') + '>' + esc(disp) + '</option>';
    }).join('');
  }
  // Read the form's current field state into the { title, artist, key, mode,
  // genre, seq, yt } shape songbook.js's create/updateCustomItem expect.
  function readFields(form, parseYouTubeId) {
    var title = form.querySelector('[data-title]').value.trim();
    var artist = form.querySelector('[data-artist]').value.trim();
    var keyRaw = form.querySelector('[data-key]').value.trim();
    var mode = normFormMode(form.querySelector('[data-mode]').value);
    var genre = form.querySelector('[data-genre]').value.trim();
    var seqEl = form.querySelector('[data-seq]'); // absent in fork mode (chords preserved)
    var seq = seqEl ? parseSeq(seqEl.value) : undefined;
    var urlRaw = form.querySelector('[data-url]').value.trim();
    var yt = urlRaw ? (parseYouTubeId ? parseYouTubeId(urlRaw) : null) : null;
    return {
      title: title, artist: artist, key: keyRaw || null, mode: mode,
      genre: genre, seq: seq, yt: yt, _urlRaw: urlRaw, _urlInvalid: !!(urlRaw && !yt)
    };
  }

  // Given parsed YtInfo hints + the form's current string values, decide which
  // fields a suggestion may fill - apply-to-empty-only, so a suggestion never
  // overwrites something the user already typed. Pure (no DOM) so the "empty
  // only" contract is directly unit-testable. The Mode field has no true empty
  // state (Key does - value ''), so its untouched sentinel is the rendered
  // default 'major'.
  function applicableYtHints(hints, cur) {
    hints = hints || {}; cur = cur || {};
    var out = {};
    if (hints.t && !String(cur.title || '').trim()) out.title = hints.t;
    if (hints.a && !String(cur.artist || '').trim()) out.artist = hints.a;
    if (hints.key && !cur.key) out.key = hints.key;
    if (hints.mode && cur.mode === 'major') out.mode = hints.mode;
    if (hints.genre && !String(cur.genre || '').trim()) out.genre = hints.genre;
    return out;
  }

  // YT-prefill: wires the Video URL field's paste/blur hook to shared/yt-info.js
  // and renders a one-tap SUGGEST row. Applies only to the 5 existing fields
  // (title/artist/key/mode/genre) - the module's bpm hint has no field to land
  // in, so it's surfaced as a caption-only note. Fails silent (hidden row, zero
  // errors) whenever YtInfo is missing, the URL doesn't resolve to a video, or
  // the network lookup comes back empty - never blocks Save.
  function wireYtSuggest(el) {
    var urlIn = el.querySelector('[data-url]');
    var row = el.querySelector('[data-yt-suggest]');
    if (!urlIn || !row) return; // fork mode / unexpected DOM shape - no-op
    var lastUrl = null, pendingToken = 0;

    function fieldEls() {
      return {
        title: el.querySelector('[data-title]'),
        artist: el.querySelector('[data-artist]'),
        key: el.querySelector('[data-key]'),
        mode: el.querySelector('[data-mode]'),
        genre: el.querySelector('[data-genre]')
      };
    }
    function hideRow() { row.hidden = true; row.innerHTML = ''; }
    function showPending() {
      row.hidden = false;
      row.innerHTML = '<span class="rf-yt-pending">Looking up video info...</span>';
    }
    function applicableHints(hints) {
      var f = fieldEls();
      return applicableYtHints(hints, { title: f.title.value, artist: f.artist.value, key: f.key.value, mode: f.mode.value, genre: f.genre.value });
    }
    // bpm has no form field to land in - it's folded into the summary text as
    // a parenthetical when there's an applicable field to attach it to, or
    // stands alone when it's the ONLY thing found (e.g. a title with no
    // key/genre/artist info but a "120 bpm" token).
    function summaryText(hints, applicable) {
      var bits = [];
      if (applicable.title) bits.push('"' + hints.t + '"');
      if (applicable.artist) bits.push('by ' + hints.a);
      if (applicable.key || applicable.mode) bits.push([applicable.key, applicable.mode].filter(Boolean).join(' '));
      if (applicable.genre) bits.push(hints.genre);
      var main = bits.join(', ');
      var bpmNote = hints.bpm ? ('~' + hints.bpm + ' bpm') : '';
      if (main && bpmNote) return main + ' (' + bpmNote + ')';
      return main || bpmNote;
    }
    function applyHints(applicable) {
      var f = fieldEls();
      if (applicable.title) f.title.value = applicable.title;
      if (applicable.artist) f.artist.value = applicable.artist;
      if (applicable.key) f.key.value = applicable.key;
      if (applicable.mode) f.mode.value = applicable.mode;
      if (applicable.genre) f.genre.value = applicable.genre;
      f.title.classList.remove('bad');
    }
    function showReady(hints, applicable) {
      // A bpm-only find (no field to apply it to) has nothing an Apply button
      // would do - show it as an info line with only a Dismiss, not a dead
      // Apply. Every other case has >=1 field an Apply genuinely fills.
      var hasApplicable = !!Object.keys(applicable).length;
      row.hidden = false;
      row.innerHTML = '<span class="rf-yt-txt">' + (hasApplicable ? 'Use: ' : '') + esc(summaryText(hints, applicable)) + '</span>'
        + '<div class="rf-yt-actions">'
        + (hasApplicable ? '<button type="button" class="rf-yt-apply" data-yt-apply>Apply</button>' : '')
        + '<button type="button" class="rf-yt-dismiss" data-yt-dismiss>Dismiss</button>'
        + '</div>';
      if (hasApplicable) row.querySelector('[data-yt-apply]').onclick = function () { applyHints(applicable); hideRow(); };
      row.querySelector('[data-yt-dismiss]').onclick = function () { hideRow(); };
    }
    function maybeSuggest(url) {
      if (!url) { hideRow(); lastUrl = null; return; }
      if (url === lastUrl) return; // no change since the last check
      lastUrl = url;
      if (!global.YtInfo) { hideRow(); return; } // module unavailable - fail soft
      var id = global.YtInfo.videoId(url);
      if (!id) { hideRow(); return; }
      var token = ++pendingToken;
      showPending();
      global.YtInfo.fetchInfo(url).then(function (info) {
        if (token !== pendingToken) return; // stale - the field changed again mid-flight
        if (!info) { hideRow(); return; }
        var hints = global.YtInfo.parseHints(info.title, info.author);
        var applicable = applicableHints(hints);
        if (!Object.keys(applicable).length && !hints.bpm) { hideRow(); return; }
        showReady(hints, applicable);
      }, function () { if (token === pendingToken) hideRow(); });
    }
    urlIn.addEventListener('blur', function () { maybeSuggest(urlIn.value.trim()); });
    urlIn.addEventListener('paste', function () { setTimeout(function () { maybeSuggest(urlIn.value.trim()); }, 0); });
  }

  function mount(opts) {
    opts = opts || {};
    var el = document.createElement('div');
    el.className = 'rf-ov';
    document.body.appendChild(el);
    var current = null; // { mode, item, onSave, onDelete }

    // Delete/Revert is arm-to-delete, not a blocking confirm() - mirrors the
    // app's own grammar (list-item.js li-rm RM_ARM_MS=1600, .prog .rm.armed):
    // first tap ARMS (red, DEL_ARM_MS auto-disarm), second tap on the SAME
    // armed button performs the delete. A re-render (open() rebuilds el.innerHTML)
    // detaches the old button, so a stale armed ref just fails the identity
    // check on next tap - same as list-item.js's note on this pattern.
    var DEL_ARM_MS = 1600;
    var armedDelBtn = null, armedDelTimer = null, armedDelIdleText = null;
    function disarmDelBtn() {
      if (armedDelTimer) { clearTimeout(armedDelTimer); armedDelTimer = null; }
      if (armedDelBtn) {
        try {
          armedDelBtn.classList.remove('armed');
          if (armedDelIdleText != null) armedDelBtn.textContent = armedDelIdleText;
        } catch (e) { }
        armedDelBtn = null; armedDelIdleText = null;
      }
    }
    // Arm signal is red fill + a RELABEL ("Tap again to ...") - never color
    // alone: the tooltip consequence text doesn't show on touch, and a
    // color-only state change is invisible to colorblind users (songbook's
    // #delSongBtn arm, the grammar this mirrors, relabels for the same reason).
    function armDelBtn(btn, armLabel) {
      disarmDelBtn();
      armedDelBtn = btn;
      try {
        armedDelIdleText = btn.textContent;
        if (armLabel) btn.textContent = armLabel;
        btn.classList.add('armed');
      } catch (e) { }
      armedDelTimer = setTimeout(disarmDelBtn, DEL_ARM_MS);
    }

    function close() { disarmDelBtn(); el.classList.remove('on'); el.innerHTML = ''; current = null; }
    // User-initiated close: route through NavHistory.dismiss() so the pushed
    // history entry pops in step with the DOM close (single close path via
    // popstate -> close). Falls back to the raw close() if no layer is open.
    function dismissForm() {
      if (global.NavHistory && global.NavHistory.depth()) global.NavHistory.dismiss();
      else close();
    }

    // Escape closes the form, like every other dialog here.
    if (global.document && typeof global.document.addEventListener === 'function') {
      global.document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && current && el.classList.contains('on')) dismissForm();
      });
    }

    function render() {
      var editing = current.mode === 'edit';
      var fork = !!current.fork; // forking a catalog song: chords+lyrics come from
                                 // the original (preserved), so hide the Chords field.
      var built = !!current.built, lock = built ? ' disabled' : '';
      var it = current.item || {};
      // Prefill from the item in BOTH modes: edit fills from the existing custom
      // item; create fills from a passed-in seed (e.g. a Studio track whose video
      // the user wants to curate). Create with no item -> it is {} -> all blank.
      var title = it.t || it.title || '';
      var artist = it.a || it.artist || '';
      var key = it.key || '';
      var mode = normFormMode(it.mode);
      var genre = it.genre || '';
      var seqText = seqToText(it.seq);
      var urlText = it.yt ? ('https://youtu.be/' + it.yt) : '';
      // Key dropdown displays preferred key names (Circle.preferredTonicName);
      // option VALUES stay canonical tokens so saves round-trip unchanged.
      // Without Circle (Node tests) options fall back to the raw token. Labels
      // derive from the item's current mode - see rootOptionsHtml() above; the
      // Mode-select change handler below keeps them live on mid-edit changes.
      var rootOpts = rootOptionsHtml(mode, key);
      el.innerHTML =
        // Fork's dialog title/aria-label read "Edit" - the user doesn't need to
        // know a fork/copy happens under the hood.
        '<div class="rf-box" role="dialog" aria-label="' + (fork ? 'Edit' : editing ? 'Edit library item' : 'Add a song or track') + '">'
        + '<div class="rf-head"><span class="rf-t">' + (fork ? 'Edit' : editing ? 'Edit' : 'Add a song or track') + '</span>'
        + '<button class="rf-x" type="button" data-close>close</button></div>'
        + '<div class="rf-body">'
        // Playlist import (create mode only, host-enabled via opts.onImport):
        // one compact toggle above the single-item fields - the whole-playlist
        // path is the power move, the single add stays the default reading.
        + (!editing && !fork && current.onImport
          ? '<div class="rf-pli" data-pli>'
            + '<button class="rf-pli-toggle" data-pli-toggle type="button">Import a whole playlist instead</button>'
            + '<div class="rf-pli-panel" data-pli-panel hidden>'
            + '<input data-pli-url class="bt-in" placeholder="Paste a YouTube playlist link" autocomplete="off" inputmode="url">'
            + '<div class="rf-pli-row"><button class="btn red" data-pli-go type="button">Import</button>'
            + '<span class="rf-pli-status" data-pli-status aria-live="polite"></span></div>'
            + '<div class="rf-note">Public or unlisted playlists only. Keys are read from the video titles - fix any misses later with Edit.</div>'
            + '</div></div>'
          : '')
        + '<label class="rf-lbl">Title</label><input data-title class="bt-in" value="' + esc(title) + '" placeholder="Song or track title" autocomplete="off">'
        + '<label class="rf-lbl">Artist</label><input data-artist class="bt-in" value="' + esc(artist) + '" placeholder="Artist (optional)" autocomplete="off">'
        + '<div class="rf-grid">'
        + '<div><label class="rf-lbl">Key</label><select data-key class="bt-in"' + lock + '><option value="">-</option>' + rootOpts + '</select></div>'
        + '<div><label class="rf-lbl">Mode</label><select data-mode class="bt-in"' + lock + '>'
        + MODES.map(function (m) { return '<option value="' + m + '"' + (mode === m ? ' selected' : '') + '>' + m + '</option>'; }).join('')
        + '</select></div></div>'
        + '<label class="rf-lbl">Genre</label><input data-genre class="bt-in" value="' + esc(genre) + '" placeholder="Genre (optional)" autocomplete="off">'
        // Fork mode preserves the catalog song's chords + lyrics, so the Chords
        // field is hidden (a chord-only edit here would drop the lyric lines).
        + (built
          ? '<div class="rf-note">To change the chords or key, close this and tap Continue building.</div>'
          : fork
          ? '<div class="rf-note">Chords and lyrics stay from the original song. Editing them is coming next.</div>'
          : '<label class="rf-lbl">Chords <span class="rf-opt">(optional - leave blank for a video-only track)</span></label>'
            + '<textarea data-seq class="bt-in rf-seq" placeholder="e.g. G D Em C" rows="2">' + esc(seqText) + '</textarea>')
        + '<label class="rf-lbl">Video URL <span class="rf-opt">(optional)</span></label>'
        + '<input data-url class="bt-in" value="' + esc(urlText) + '" placeholder="Paste a YouTube URL" autocomplete="off" inputmode="url">'
        // YT-prefill suggestion row - populated/shown by wireYtSuggest() below,
        // hidden until a valid video URL resolves info.
        + '<div class="rf-yt-suggest" data-yt-suggest hidden></div>'
        // Delete/Revert renders FIRST (left, away from the one-hand thumb zone)
        // and Save renders SECOND (the thumb-easy right slot). Both are
        // destructive and confirm-gated: real Delete removes a custom item;
        // fork "Revert to original" discards the fork's edits (onDelete ->
        // deleteCustomItem). Note .btn.red is the accent fill (a misnomer, not
        // the danger color); the danger style is .btn.danger in songbook.css.
        // Ghost (vs danger) for Revert is a deliberately SOFTER signal -
        // discard-my-tweaks reads less alarming than delete-forever - but it is
        // still destructive, not a claim otherwise.
        + '<div class="rf-actions">'
        + (editing && current.onDelete ? '<button class="btn ' + (fork ? 'ghost' : 'danger') + '" data-delete type="button">' + (fork ? 'Revert to original' : 'Delete') + '</button>' : '')
        + '<button class="btn red" data-save type="button">' + (fork && !editing ? 'Save to my Library' : editing ? 'Save changes' : 'Create') + '</button>'
        + '</div></div></div>';
      el.classList.add('on');
      el.querySelector('[data-close]').onclick = dismissForm;
      el.onclick = function (e) { if (e.target === el) dismissForm(); };
      var urlIn = el.querySelector('[data-url]');
      urlIn.oninput = function () { urlIn.classList.remove('bad'); };
      var titleIn = el.querySelector('[data-title]');
      titleIn.oninput = function () { titleIn.classList.remove('bad'); };
      // On every Mode change, re-derive the Key option LABELS from the newly-
      // selected mode via the same rootOptionsHtml() the initial paint used -
      // otherwise switching Mode mid-edit (e.g. a D# minor track) leaves the
      // labels showing the major-mode spelling until the form is reopened.
      // Option VALUES and the currently-selected key are preserved, only the
      // display text changes.
      var keySel = el.querySelector('[data-key]');
      var modeSel = el.querySelector('[data-mode]');
      if (keySel && modeSel) {
        modeSel.addEventListener('change', function () {
          var curKey = keySel.value;
          keySel.innerHTML = '<option value="">-</option>' + rootOptionsHtml(modeSel.value, curKey);
        });
      }
      el.querySelector('[data-save]').onclick = function () {
        var f = readFields(el, (global.Tracks && global.Tracks.parseYouTubeId) || null);
        if (!f.title) { titleIn.classList.add('bad'); try { titleIn.focus({ preventScroll: true }); } catch (e2) { titleIn.focus(); } return; }
        if (f._urlInvalid) { urlIn.classList.add('bad'); try { urlIn.focus({ preventScroll: true }); } catch (e2) { urlIn.focus(); } return; }
        delete f._urlRaw; delete f._urlInvalid;
        // Save may navigate (fork -> Practice, edit-with-video -> Studio) or not (plain
        // add). settleAfter runs onSave FIRST then closes the form, so onSave's new layer
        // takes the form's history slot (no async back/push race) and a save error stays
        // visible with the form open; a no-nav save collapses the slot. Falls back to the
        // raw save+close when NavHistory is absent.
        // Capture the callback into a local (defensive: keeps this robust even if
        // settleAfter's close ordering changes so `current` is nulled before onSave runs).
        var onSave = current.onSave;
        var doSave = function () { if (onSave) onSave(f); };
        if (global.NavHistory) global.NavHistory.settleAfter(close, doSave);
        else { doSave(); close(); }
      };
      if (current.onDelete) {
        var delBtn = el.querySelector('[data-delete]');
        if (delBtn) {
          // Consequence text lives in the title tooltip (supplementary - the
          // button's own label "Delete"/"Revert to original" already carries
          // the primary meaning); the arm-red color is the visible guard now.
          delBtn.title = fork ? 'Revert to the original song? Your edits and video will be removed.'
            : 'Delete this ' + (it.seq && it.seq.length ? 'song' : 'track') + '?';
          delBtn.onclick = function () {
            // First tap ARMS (red, DEL_ARM_MS auto-disarm); second tap on the
            // SAME armed button deletes. Gate lives here at the primitive.
            if (armedDelBtn !== delBtn) { armDelBtn(delBtn, fork ? 'Tap again to revert' : 'Tap again to delete'); return; }
            disarmDelBtn();
            // Delete navigates (switchTab('library')): same transition hand-off as save.
            // Capture onDelete FIRST (close() nulls current before runNext runs).
            var onDelete = current.onDelete;
            var doDelete = function () { if (onDelete) onDelete(); };
            if (global.NavHistory) global.NavHistory.settleAfter(close, doDelete);
            else { doDelete(); close(); }
          };
        }
      }
      wireYtSuggest(el);
      wirePlaylistImport(el);
    }

    // Playlist-import panel wiring (create mode; markup gated on onImport in
    // render). The heavy lifting - id extraction, iframe enumeration, noembed
    // titles, the key ladder - lives in PlaylistImport (shared/playlist-
    // import.js); this is just the glue: status line, disable-while-running,
    // and the settleAfter close hand-off mirroring the Save path so the
    // host's toast/render takes the form's history slot cleanly.
    function wirePlaylistImport(root) {
      var toggle = root.querySelector('[data-pli-toggle]');
      if (!toggle) return;
      var panel = root.querySelector('[data-pli-panel]');
      var input = root.querySelector('[data-pli-url]');
      var go = root.querySelector('[data-pli-go]');
      var statusEl = root.querySelector('[data-pli-status]');
      toggle.onclick = function () {
        panel.hidden = !panel.hidden;
        if (!panel.hidden) { try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); } }
      };
      go.onclick = function () {
        if (!global.PlaylistImport) return;
        var existing = [];
        try { if (current.existingYt) existing = current.existingYt() || []; } catch (e) {}
        go.disabled = true;
        global.PlaylistImport.importPlaylist(input.value, {
          existingYt: existing,
          onStatus: function (t) { statusEl.textContent = t; },
          onError: function (t) { statusEl.textContent = t; go.disabled = false; },
          onDone: function (result) {
            var onImport = current && current.onImport;
            var doImport = function () { if (onImport) onImport(result); };
            if (global.NavHistory) global.NavHistory.settleAfter(close, doImport);
            else { doImport(); close(); }
          }
        });
      };
    }

    function open(o) {
      current = {
        mode: o.mode === 'edit' ? 'edit' : 'create', fork: !!o.fork, built: !!o.built, item: o.item || null,
        onSave: o.onSave || null, onDelete: o.onDelete || null,
        // Playlist import (create mode): onImport(result) receives
        // { entries, skipped, total }; existingYt() returns the yt ids already
        // in the library so duplicates never re-import.
        onImport: o.onImport || null, existingYt: o.existingYt || null
      };
      render();
      if (o.playlist) { var pli = el.querySelector('[data-pli-toggle]'); if (pli) pli.onclick(); }
      if (global.NavHistory) global.NavHistory.open('form', close);
    }

    return { open: open, close: close };
  }

  var RepertoireForm = { mount: mount, parseSeq: parseSeq, seqToText: seqToText, readFields: readFields, normFormMode: normFormMode, MODES: MODES, applicableYtHints: applicableYtHints, rootOptionsHtml: rootOptionsHtml };
  global.RepertoireForm = RepertoireForm;
  if (typeof module !== 'undefined' && module.exports) module.exports = RepertoireForm;

})(typeof window !== 'undefined' ? window : this);
