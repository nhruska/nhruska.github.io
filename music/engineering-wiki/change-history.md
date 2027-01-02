# Change History (archived)

[Wiki](index.md) · This file holds long-form historical logs moved out of the code per the [codebase readability standard](workflows/codebase-readability.md). It is a traceability archive, not a live document - the authoritative history is **git log**, and the durable "why" of decisions is [decisions.md](decisions.md).

## Service-worker cache-bump log (pre 2026-07-20)

Archived from `music/sw.js`. As of 2026-07-20 the cache version equals the PR number (`music-v<PR#>`), so past bumps are traceable through git and PRs; this log is kept only for the earlier sequential-version era.

```
A10 (parallel-conflict resolution): W3a bumped v82->v83, W3b (merged first,
#117) bumped v82->v84 in parallel - max+1 of the two.
S-STUDIO-POLISH (2026-07-04): v85->v86 - pager touch-floor/disabled-fade fix,
per-class kx-chord/kx-blue text ink, shortened Studio link labels.
S-HARDEN (2026-07-04): v86->v87 - adds shared/esc.js (new shared module,
A5); ALSO backfills 3 pre-existing CORE gaps the new verify script
(test/sw-verify.test.js, A6) caught on its first run - shared/list-item.js,
shared/repertoire.js and shared/repertoire-form.js are all loaded by
play/index.html's script order but had never been precached, so an install
before ever having gone online would 404 on those files offline.
S-CHIPS-PLUS (2026-07-04): v88->v90 - shared/songbook.js and
shared/songbook.css changed (Mixolydian chip + degrees line in the Compose
solo preview). Bumped past v89 (known in-flight on a sibling agent's
branch, S-BACKUP-NUDGE) to avoid the identical-string collision the v83
incident (PR #117) caught - check-cache-bump.sh re-verified against
origin/main immediately before push.
S-BLUES-BOXES (2026-07-04): v90->v91 - key-explorer.js/tracks.js/tracks.css
change (named Box 1-5 positions on the Studio scale pager), rebased onto
the v90 tip above (this branch originally cut from v88, before #130/#131
landed) - no new CORE paths, but the discipline is "bump on any
shared/play diff" regardless. check-cache-bump.sh re-verified against
origin/main immediately before push.
S-DIAGRAM-PREF step 0 (2026-07-05): v91->v92 - adds shared/shape-classify.js
(new shared module, the shape classifier). Cut from the fresh origin/main
tip (e763c37) after re-pinning past the S-BACKUP-NUDGE/S-CHIPS-PLUS/
S-PROG-WRAP/S-BLUES-BOXES bumps that landed while this branch was in
flight - re-verify max+1 against origin/main immediately before push if
any further sibling CACHE bump lands first.
S-COMPOSE-POLISH2 (2026-07-04): v92->v93 - buildGrid tile geometry clamps
(UAT U5), quality-filter scroll anchor (U6), solo-CTA choice row promoted
to the composeModalBackdrop modal pattern (U7). Rebased onto the v92 tip
above (this branch originally cut from v88, before #129/#130/#131/#132/
#133/#134 landed) - no new/removed CORE paths. check-cache-bump.sh
re-verified against origin/main immediately before push.
S-EXTRACT (2026-07-05): v93->v94 - two NEW CORE paths: shared/
chord-pack-adapter.js + shared/sugg.js (buildAdapter + the chord-
suggestion map extracted out of play/index.html's inline bootstrap,
analysis-refactor-enhance-20260704 A3/A7). Rebased past #134's v92 AND
#136's v93 (two sibling collisions in a row while this branch was in
flight; same A10/#117 max+1 discipline each time) - check-cache-bump.sh
re-verified against origin/main immediately before push.
M-6 STORAGE-MIGRATE (2026-07-04): ->v95 (max+1 over main's v94) - new shared/storage-migrate.js
(versioned localStorage boot migration runner, gh #76/#77), script-tagged
in play/index.html - new CORE path. check-cache-bump.sh re-verified
against origin/main immediately before push.
S-BACKUP-INTEGRATE (2026-07-04): v95->v96 - shared/backup.js changes only
(restore() now replays StorageMigrate.run(), tri.* joins OWNED_PREFIXES,
music.schema.version stays in the envelope on purpose - M-6 follow-ups
#1/#2/#3). No new/removed CORE paths. check-cache-bump.sh re-verified
against origin/main immediately before push.
docs(storage-migrate) header-note follow-up: ->v97, no code change.
S-PROG-WRAP (2026-07-04, UAT U8): v97->v98 - shared/songbook.js and
shared/songbook.css change (progression strip degrades to the existing
compact chord token + flex-wraps past the diagram-row overflow threshold).
Rebased past #137's v94, #135's v95, #138's v96 AND #139's v97 (four
sibling collisions landed while this branch was in flight; originally cut
from #136's v93) - no new/removed CORE paths. check-cache-bump.sh
re-verified against origin/main immediately before push.
S-DIAGRAM-PREF steps 1-2 (2026-07-06): v98->v99 (max+1 over main's v98,
rebased a second time past #137/#135/#138/#139/#140/#141 which landed
while this branch was in flight) - adds shared/diagram-pref.js (new
shared module, the dots|patterns pref + label decision); diagram.js and
notables.js also changed (opts.patternLabel/notifyRendered(), the
'diagrampref' priority slot) and play/index.html changed (the notable
prompt + Settings row wiring; the adapter wiring lives in shared/
chord-pack-adapter.js post-S-EXTRACT rebase). check-cache-bump.sh
S-TOAST (2026-07-05): v98->v99 - new CORE path shared/toast.js (the
shared per-host toast timer primitive, UAT U9 fix - see songbook.js
showToast/showComposeToast). Rebased past #141's v98 (S-PROG-WRAP landed
while this branch was in flight; originally cut at v97) - max+1 discipline,
same as every prior sibling collision above. check-cache-bump.sh
re-verified against origin/main immediately before push.
S-LAYOUT-SSOT (2026-07-04): v98->v99 - songbook.css gains the chord-tile/
diagram geometry token block (:root --dg-canvas-w/--tile-min/--tile-gap/
--prog-tile-min), tracks.css gains a documentation comment (no rule
change), diagram.js gains a cross-reference comment (no metric change) -
CACHE bump per the CORE-vs-diff discipline even though no new CORE path
was added (an already-precached file's CONTENT changed). Rebased past
#141's v98 (this branch originally cut from #135's v95) - no new/removed
CORE paths. check-cache-bump.sh re-verified against origin/main
immediately before push.
S-PROG-WRAP-2 (2026-07-04, UAT U8b): v98->v99 - shared/songbook.js and
shared/songbook.css change again (the binary full/compact split becomes a
count-driven 3-stage density ladder: full <=4, fill-row 5-6, grid6 7-12).
No new/removed CORE paths.
S-NAVHIST (2026-07-04, PR #144 finding): v104->v105 - shared/songbook.js
changes only (openSoloChoiceRow/openSaveNameRow's Save/Skip/backdrop/Escape
now route through NavHistory.settleAfter() directly instead of
NavHistory.dismiss(), fixing the "Solo over it -> Skip on a never-saved
progression" double-pop bug - the Studio, and the save-name row one step
earlier, used to flash open then immediately close). No new/removed CORE
paths. check-cache-bump.sh re-verified against origin/main immediately
before push.
M-EAR wave 1 (2026-07-04): v105->v106 - new shared/sound.js (the scale/mode
audition provider, script-tagged in play/index.html right after audio.js);
shared/tracks.js, shared/songbook.js, shared/tracks.css, shared/songbook.css
all change (the play/stop toggle + bouncing .sounding marker on the Studio
scale panel and the Compose key preview). New CORE path added below.
check-cache-bump.sh re-verified against origin/main immediately before push.
M-TRACKLIB wave 1 (2026-07-04): v106->v107 - new shared/jam-queries.js (the
curated genre x feel jam-discovery query data, script-tagged in
play/index.html right after sound.js); shared/tracks.js/tracks.css change
(the Studio's "Find a jam" explore panel + prefilled add-to-library
handoff). New CORE path added below. check-cache-bump.sh re-verified
against origin/main immediately before push.
M-EAR wave 1.5 (2026-07-04): v108->v109 - shared/sound.js (playScale()
gains handle.retarget(), U11), shared/key-explorer.js (boxWrap.setSounding()
class-swap + opts.noPosCtrl + exported POS_CAP, U12/U13), shared/diagram.js
(every scale-fretboard dot gains a data-pc attribute, U12 - deliberate,
reviewed change to the tones-absent SHA-256 lock in diagram.dom.test.js),
shared/tracks.js/tracks.css change (seamless chip-switch audition,
fretboard sounding lights, Window|Full-neck view toggle). No new/removed
CORE paths. check-cache-bump.sh re-verified against origin/main
immediately before push.
M-TRACKLIB wave 2a (2026-07-05, U17): v109->v110 - new shared/yt-info.js
(keyless YouTube oEmbed lookup + title-hint parsing, script-tagged in
play/index.html right after repertoire-form.js); shared/repertoire-form.js/
repertoire-form.css change (the Video URL field's paste/blur YT-prefill
suggest row). New CORE path added below. check-cache-bump.sh re-verified
against origin/main immediately before push.
S-DIM-SHAPES (2026-07-05, U21): v110->v111 - shared/shape-classify.js
curated dim/dim7/aug templates (no new/removed CORE paths). check-cache-
bump.sh re-verified against origin/main immediately before push.
M-EAR wave 1.6 (2026-07-05, docs/plans/uat-walkthrough-20260704.md U14-U16,
U20-U21 folded in): v111->v112 (rebased past #165's v110 AND #168's v111
above - two sibling missions landed while this branch was in flight, max+1
discipline both times) - new shared/legend.js (the fretboard dot-class
Legend primitive, script-tagged in play/index.html right after diagram.js);
new CORE path added below. shared/sound.js (playScale() gains
handle.setTempo(), U14), shared/tracks.js/tracks.css/songbook.css change
(the 3-stop tempo control, the Legend replacing the old target-caption
prose, the U15 kx-sounding visibility harden - size/stroke/glow, the U20
accent-derived kx/sound palette via CSS Relative Color Syntax), and
shared/diagram.js/chord-pack-adapter.js change (the U21 chord-card
label-slot height reserve - complements #168's shape-classify.js template
curation above; a card can still be honest-null after #168 for a quality
that isn't curated, and this keeps that card's height in sync with its
row-mates regardless). check-cache-bump.sh re-verified against
origin/main immediately before this push.
M-DESIGN-ENFORCE wave 2 (2026-07-05, UAT U19): v112->v113 - shared/toast.js
gains Toast.showAction()/.wirePauseOnTouch() (TOAST+ACTION undo primitive),
shared/songbook.js/songbook.css (setlist + Compose Clear undo banners
migrated onto it; .toastAction/.toastBar rules), play/index.html
(Settings backup/restore native confirm()/alert() replaced with the
app-styled Toast/Modal primitives). No new/removed CORE paths. Rebased
past #165's v110 (M-TRACKLIB wave 2a), #168's v111 (S-DIM-SHAPES), AND
#169's v112 (M-EAR wave 1.6, landed in parallel with the SAME v111->v112
target - the exact identical-string collision A10/#117 guards against) -
three sibling collisions while this branch was in flight (originally cut
from v109) - max+1 discipline, same as every prior sibling collision;
check-cache-bump.sh re-verified against origin/main immediately before
push.
S-REL-NAMES (2026-07-05, U23): v113->v114 - shared/solo-guide.js
(framing()/card() gain an optional 3rd `root` arg + the relNames()
resolver + {relMinor}/{relMajor} template tokens on pentMajor's framing
line and shapes card), shared/tracks.js (renderGuide/select() pass
th.key), shared/songbook.js (soloChipCaption gains an optional 2nd `root`
arg, selectChip passes keyRoot). No new/removed CORE paths. check-cache-
bump.sh re-verified against origin/main immediately before push.
S-SET-INTEGRITY (2026-07-05, UAT U22): v114->v115 (max+1 over main's v114 -
rebased past #174's S-REL-NAMES v114 bump, which landed while this branch
was in flight) - shared/queue.js gains stepResolvable() (defensive
queue-nav past a dangling setlist ref); shared/songbook.js gains
pruneDanglingSetlist() (load-heal, runs at mount right after
rebuildAll()), skipNoticeText(), the delete-heal TOAST+ACTION undo banner
on deleteCustomItem (custom-song delete/fork-revert), and the queue-nav
counter's "N removed song(s) skipped" notice (Practice + Stage). No
new/removed CORE paths. check-cache-bump.sh re-verified against
origin/main immediately before push.
S-TOAST-HOST (2026-07-05, UAT U24): v115->v116 - shared/songbook.css only
(`.setUndo[hidden]{display:none;}` - the missing CSS override for the
setlist item-remove undo banner AND the Library delete-undo banner, both
of which share the `.setUndo` class; `el.hidden = true` had zero visual
effect without it, leaving a visible empty pill after every toast
lifecycle completed). No JS logic changes, no new/removed CORE paths.
check-cache-bump.sh re-verified against origin/main immediately before
push.
M-SETTINGS-CLARITY (2026-07-05, operator UAT): v116->v117 - TWO new CORE
paths: shared/build-stamp.js (the authored version+freshness stamp - its
VERSION mirrors THIS CACHE string, guard-locked by scripts/
check-cache-bump.sh + test/build-stamp.test.js: bump one, bump both) and
shared/accordion.js (the exclusive disclosure-group primitive). Also
changed: play/index.html (Settings sheet: accordion sections, Done footer
button, Backup/Restore as data rows with last-run meta, stamped meta
line), play/triad-inversions.html (footer build stamp), shared/
songbook.css (.accSec/.accBtn/.accBody family), shared/
chord-pack-adapter.js (U25: shape labels big-render-only), shared/
diagram.js (comment truth only), shared/backup.js (music.lastRestore.
joins EXCLUDE). check-cache-bump.sh re-verified against origin/main
immediately before push.
M-SOLO-VIEW-UX (2026-07-05, operator UAT F12-F22): v117->v118 - no new
CORE paths. Studio Solo view rework: shared/sound.js (playScale gains
octaves/rootDwell opts, F17 - two-octave continuous run with a dwell on
root hits; every existing caller that omits them is unaffected), shared/
tracks.js (controls row - Play 44px/Speed cycling button/Guide `?`, F12/
F13/F15; ONE notes rendering, F14; Guide card relocated below the
fretboard, F18; fretboard always 0-12 frets, no Window|Full-neck toggle,
F16; chords-in-key are name-only chips, one row, F19; the Find-a-jam
panel consolidated into the stage's video/search affordance, F21), shared/
tracks.css (controls-row/speed-button/chord-chip CSS; the S-LAYOUT-SSOT
known-gap note on .bt-st-chords is RESOLVED-BY-REMOVAL, not fixed by the
token block), shared/songbook.css (comment-only cross-ref update),
play/index.html (Settings: the case-study write-up link removed, F22).
check-cache-bump.sh re-verified against origin/main immediately before push.
v119->v120 UNION MERGE (integration): M-GUIDANCE (#193, already on main) + M-LIB-UX (below) were each cut as v118->v119; rebumped to v120 here so both ship in one cache generation.
M-GUIDANCE (2026-07-05, docs/plans/guidance-levels-spec-20260705.md):
v118->v119 - ONE new CORE path: shared/guidance-level.js (the beginner|
intermediate|advanced experience-level preference, music.guidanceLevel.v1 -
script-tagged in play/index.html right after notables.js, which it grades
claims against). Also changed: shared/notables.js (LEVELS gate on claim();
'guidanceask' + 6 new graded-tip consumerIds added to PRIORITY, relative
order of the pre-existing 5 unchanged), shared/songbook.js
(firstrunShouldRender level-threaded; new savebasicsShouldRender +
renderSaveBasicsNotable; composeTpose/applyTab dispatch music:compose-
transposed/music:tab-shown), shared/tracks.js (whynoteBanner level-
threaded; new scaletipText/scaletipBanner), play/index.html (guidanceask
ask card + Settings "Guidance level" plain-text row + tunefirst/
composeintro/transposetip JIT banners). check-cache-bump.sh re-verified
against origin/main immediately before push.
M-LIB-UX (2026-07-05, operator UAT F23-F27): v118->v119 - no new CORE paths.
Five Library/song-view/studio fixes: shared/repertoire-form.js + shared/
songbook.js (F23, user-facing "Repertoire" -> "Library" - the Repertoire
object/repertoire*.js filenames/localStorage keys are UNCHANGED, only the
strings a user reads moved; F24, the song-view fork button + its dialog
title/aria-label read "Edit" instead of "Make it mine" - fork/copy behavior
unchanged), shared/list-item.js (F25, the no-in-app-video row action is
REMOVED outright - a row with no curated video now shows no action at all,
no external YouTube-search leave-the-app link), shared/songbook.css (F26,
.li-title gains min-width:0 + overflow-wrap:break-word so a long/unspaced
title wraps inside the card instead of overflowing behind the + button),
shared/tracks.js (F27, the Studio's no-video paste-URL box is no longer
permanently visible next to the "Find a jam" trigger - it now shares that
SAME toggle, one button opens both the direct-paste and genre/feel-search
paths). check-cache-bump.sh re-verified against origin/main immediately
before push.
S-SONGTRAY-BOUND (2026-07-15): v158->v159 - shared/songbook.css only. [main #252]
S-SETROW-CONTRAST (2026-07-16): v159->v161 - play/index.html .setRow. [main #254]
S-SONG-MODE (2026-07-16): v161->v162 (max+1 over main's v161 after #252/#254
landed) - shared/songbook.js + shared/songbook.css: Compose splits into two
full-screen views behind a top-level Chords|Song toggle (docs/
SONG-MODE-DESIGN.md); the M-13 builder moves onto a Song canvas with playable
section cards, Save-song naming, the guided template loop, 3 UAT rounds
(Save-asks / clear-on-capture / dismissible cues) + save-to-setlist-#1.
No new/removed CORE paths. [that entry only - #253]
S-CHORD-COLLAPSE (2026-07-16): v162->v163 - ONE new CORE path: shared/
chord-collapse.js (advanced-level compact chord chips for the Compose
palettes) + shared/songbook.js (chip/tile fork, Shapes toggle, filmstrip
demotion) + shared/songbook.css (.ccChips/.ccMode/.ccShapes) +
play/index.html (script tag).
S-AUDIO-REALFEEL (#88, re-staggered past the 2026-07-18 morning train):
audio.js KS strum engine. v187 sits above main's v186 (#270/#271/#272).
S-AUDIO-PICK-TRANSIENT (#273, re-staggered past #275/#276): audio.js pick
scrape + (from main) voice cache/latency. v191 sits above main's v190.
M-LIB-BAKE (2026-08-06, PR #322): v321->v322 - music/backing-tracks/
tracks.json +15 curated playlist entries (39->54, yt-backed 4->19; keys
store preferred tonic names per D-KEY-STORE-PREF) + build-stamp pair. New
non-CORE: scripts/playlist-sync.js (keyless fetch/bake pipeline),
.github/workflows/playlist-sync.yml, test/tracks-catalog.test.js (catalog
schema gate); test/candidates.test.js modal-bucket filter narrowed to
url-less tracks (a yt-backed modal track needs no candidates). [#322]
M-PLAYER-FEEL (2026-08-08, PR #323): v322->v323 - shared/tracks.js
(minimizeStudio/expandStudio/dismissStudio seam, openStudio startMini,
nowPlaying/togglePlay controller, music:nowplaying event), shared/
tracks.css (.bt-player.mini bar + .bt-st-minix + landscape guard),
shared/list-item.js (glyph+equalizer pair, isPlaying/isPaused),
shared/songbook.js (npKeyFor, data-npkey, refreshNowPlaying class sweep,
repertoireAction transport/startMini), shared/songbook.css (.li-eq,
isPlaying outline, body.miniplayer space), play/index.html (controller
pass-through). No new/removed CORE paths. D-PLAYER-FEEL + D-NO-RASTER.
New scenario test/pw/scenarios/mini-player.json (mutation-proven). [#323]
M-PLAYER-FEEL v2 (2026-08-08, PR #323 UAT batch 2): v323-2->v323-3 -
the transport strip is a BOTTOM bar in the expanded Studio too
(tracks.css absolute-bottom head, panes clear it, menu opens upward);
one-transport-owner: while the video is expanded (.vidopen, setMin-
honest) the strip pp/progress hide behind a visible Hide-video CTA
(.bt-st-vidmin/data-vidmin, tracks.js headStrip + wire); the Jams
segment (All | Jams | Setlist) filters the library to playable rows
via npKeyFor (songbook.js + play/index.html segJams), practiceOrigin
remembers it. No new/removed CORE paths. New scenario
test/pw/scenarios/uat-batch2.json (36 steps, mutation-proven). [#323]
M-PLAYER-FEEL v3 (2026-08-08, PR #323 UAT batch 3): v323-3->v323-4 -
the standing player model ("same now playing element, SSOT, don't hide
tabs, don't move it"): ONE fixed bar above the tabbar in every state
(tracks.css .bt-st-head position:fixed one-slot card), the Studio is a
SHEET with a raised bottom inset (tabs stay visible + LIVE - a tab tap
collapses the sheet via NavHistory.settleAfter, songbook tabbar wiring
+ tracks.js studioExpanded/collapseStudioRaw exports), back+hamburger
move to the sheet's .bt-st-topbar, bar x settles the nav slot when
expanded. Supersedes v2's absolute bottom-bar mechanism. No new/removed
CORE paths. New scenario test/pw/scenarios/uat-batch3.json (26 steps,
don't-move rect proof mutation-proven); mini-player + uat-batch2
scenario geometry retargeted to the bar. [#323]
M-PLAYER-FEEL v4 (2026-08-08, PR #323 UAT batch 4): v323-4->v323-5 -
row body tap PLAYS playable rows (repertoireAction, now guarded on the
studio target = the npKeyFor predicate); leading .li-lead details chip
on every row (fixed width, holds the setlist .li-num nested - no row
reflow; list-item.js + songbook.css); openStudio idempotent on the
already-playing track (expand, never rebuild/restart); bar npLive
accent pop + .bt-st-bareq equalizer (composes the .li-eq primitive) +
npPaused freeze riding dispatchNowPlaying; refreshMarquee shuttle for
overflowing bar titles (.bt-st-tx). No new/removed CORE paths. New
scenario test/pw/scenarios/uat-batch4.json (28 steps, mutation-proven).
Pre-existing noted: persona-firsttimer #wNext flake fails on
origin/main identically (base-worktree verified). [#323]
M-PLAYER-FEEL v5 (2026-08-08, PR #323 UAT batch 5): v323-5->v323-6 -
opaque full-inset sheet (rows can no longer leak through the band
around the bar) with the tabbar z-raised above it while open
(body.studioopen via dispatchNowPlaying; songbook.css z-55 between
sheet 50 and perform 60); bar clearance moves to .bt-st-body + the
landscape stage. Loop marquee: leftward-only wrap-around (second title
copy .bt-st-tx2 + 48px gap, linear infinite ~22px/s), replacing the v4
shuttle. Scenario asserts upgraded to hit-tests (band resolves to the
sheet, tabbar center resolves to the tabbar) - z-raise drop
mutation-proven red. No new/removed CORE paths. [#323]
M-PLAYER-FEEL v6 (2026-08-08, PR #323 UAT batch 6): v323-6->v323-7 -
transport + queue: songbook playablePool/playNeighbor (the queue IS the
current view - All/Jams pool or the setlist order; wired via
Tracks.mount({advance})); track-end detection (onStateChange 0 +
duration fallback) with auto-advance or an honest ended-state;
prev/next bar buttons (data-npprev/npnext); shuffle toggle on the
sheet topbar (music.shuffle.v1, additive); accent-bordered 8px
progress track; bar gap 4px; sub-380 hides the time label. tracks
.test.js countdown regex updated for the split guard (same anchored
contract). New scenario test/pw/scenarios/uat-batch6.json (34 steps,
synthesized end-event auto-advance mutation-proven). [#323]
M-PLAYER-FEEL v7 (2026-08-08, PR #323 UAT batch 7): v323-7->v323-8 -
two-row bar (barrow over progrow; progrow now renders in EVERY state -
the vidopen hide broke the don't-move rect proof and the batch-3 gate
caught it); bigger transport glyphs; KEY_ORDER chromatic-from-C
(repertoire.js + repertoire.test.js contract updated - deliberate,
operator taste); honest onStateChange 1/2 sync (fixes shows-playing-
no-sound after backgrounding) + visibilitychange re-poke; Media
Session metadata/handlers/playbackState (best-effort, cross-origin
iframe honesty documented). Clearances: sheet 152px, miniplayer view
104px. New scenario test/pw/scenarios/uat-batch7.json (25 steps,
pause-sync mutation-proven). [#323]
M-PLAYLIST-FOLLOWUP (2026-08-09, PR #324): v323-8->v324 - the deferred
#322 follow-up: playlist item 17 baked (Sweet D Mixolydian, Quist,
6y75xmcKZ8g - catalog 54->55) and the 14 empty-artist playlist entries
enriched with their payload channel authors. Artist changes re-key
trackKey, so 14 old->new LEGACY_TRACKKEYS remaps ship in the same
commit (each NEW key mechanically verified equal to the enriched row's
real trackKey; old keys verified dead). Harry Hood deliberately keeps
'Phish' (payload author is the cover channel). #8 C-vs-Am veto stays
open in the PR body. No new/removed CORE paths. [#324]
wheel moves BELOW the fretboard (operator: the fretboard is the
practice surface, the wheel is between-phrase orientation; supersedes
the top-crown placement - data-cofhero + data-cofreset relocate after
the solo section, before chords-in-key; Play/Speed/? controls stay
above the fretboard leading the body). Bar transport glyphs grow:
pp 1rem->1.35rem, prev/next .9rem->1.2rem (44px boxes unchanged).
Render-proven: offsetTop order asserts + phone screenshot, zero app
pageerrors. No new/removed CORE paths. [#324]
COMMUNITY-274 (2026-08-09, PR #325 vehicle): v324-2->v274 - emre155's
constant 'Suggested Chords' label (the app's first outside PR) merged
via a conflict-resolving merge commit; cache takes the ORIGINAL PR's
number per the version=PR convention. [#274]
M-PLAYLIST-IMPORT (2026-08-09, PR #326): v274->v326 - user-facing
"import your playlist": NEW CORE path shared/playlist-import.js
(keyless iframe enumeration via the infoDelivery playlist array +
noembed titles + the import key ladder - measured 14/16 exact on the
operator's real playlist, no-key = honest skip); repertoire-form
create-mode import panel (+ MODES gains 'blues' so imported blues
jams round-trip edits - contract test updated deliberately); songbook
createCustomItems batch creator (suffix-unique ids, one persist +
rebuild) + toast split summary + studioTarget-based yt dedupe.
Scenario test/pw/scenarios/playlist-import.json (16 steps, stubbed
noembed + synthesized infoDelivery, mutation-proven red); unit
test/playlist-import.test.js. [#326]
M-PLAYLIST-IMPORT UAT (2026-08-09, live-device pass "working. It
wasn't clear where they went"): v326->v326-2 - the import LANDS the
user on its results: first imported row scroll-to-center + the
existing .justSaved pulse (B3 primitive, now batch-extended via
pendingHighlightExtra so EVERY imported row pulses), Setlist segment
escapes to All, active search/filters clear (keeps-waiting is right
for a single save, wrong after a bulk import - without the landing
the first import measured y=10442 in the scenario viewport, ten
screens under the fold). Scenario grows to 19 steps incl. an
assertInViewport gate, mutation-proven red; form-settle wait replaces
the raced fixed sleep. [#326]
M-VARIETY-FILL (2026-08-09, PR #327): v326-2->v327 - 12 curated
yt:null search-first gap tracks driven by the measured matrix (Bm,
G#m, B, Eb, Ab; A/G/D/Bb blues; tempo tails 3->6 slow 2->4 fast;
funk/jazz/pop reinforced). Catalog 55->67. Every title dogfoods the
import key ladder 12/12 exact. candidates.test.js full-coverage gate
gains the explicit 'search-first' tag carve-out (pre-researched ids
cannot be honestly authored offline; the deterministic search query
is the curation path, real ids arrive via the operator's gap playlist
+ trackKey enrichment). Residual rare keys deliberately left for the
operator's playlist. tracks.json is CORE-precached, hence the bump.
[#327]
M-PLAYLIST-2 (2026-08-09, PR #327): v327->v327-2 - the operator's
SECOND playlist (PLPn0Gj4u_mDk, 46 items) baked via the Actions
sync run: 29 auto-keyed entries, 2 title-stated curations the
parser's word-order missed (C mixolydian 'Cool Mixolydian Jam Track
in C', Eb blues 'HALF STEP DOWN Delta Blues in Eb'), 15 Phish jam
vehicles held for operator keys (titles name no key center - the
Harry Hood precedent, never invent one; veto table carries them).
FIVE of the v327 search stubs retired - their slots gained REAL
yt-backed tracks in this bake (Bm rock, G#m, Ab major, Cm, Em funk);
7 stubs remain for still-unserved slots. Catalog 67 -> 93, yt-backed
20 -> 51. [#327]
M-PHISH-KEYS (2026-08-09, PR #327): v327-2->v327-3 - the 15 Phish jam
vehicles bake with SEARCHED original keys (operator: "search for the
keys - most or all are the original key from Phish"): Chalkdust E,
Weekapaug D, Sand Am, Ghost A-dorian, Possum E-blues, DWD D, Julius
A-blues, Tweezer A-dorian, Slave A, YEM-jam G-dorian (Gm7/C7#9 vamp),
2001 C-dorian (Cm7 vamp), Reba-jam Bb (Ebmaj7-F7 = IV-V), Stash Dm,
Tube Am, Mike's F#m. Every key cited (tab sites + phish.net-adjacent
sources; citations in the PR comment); m7-funk vamps take dorian per
the Ghost citation's own precedent. Artist 'Phish' (curated identity,
the Harry Hood rule). Catalog 93 -> 108. [#327]
M-SHUF-BAR (2026-08-09, PR #328): v327-3->v328 - shuffle moves from
the sheet topbar onto the now-playing bar's transport cluster (LEADS
it: shuffle-prev-pp-next, the Spotify order - so it rides in mini AND
expanded) with the standard crossed-arrows stroke SVG replacing the
old text glyph. .bt-st-shuffle CSS retired, .bt-st-np-shuf added
(step-button grammar + .on accent fill); data-shuffle wiring +
music.shuffle.v1 persistence untouched. uat-batch6 UAT-6.3 amended
(bar placement + SVG + topbar-empty), don't-move rect gate re-proven.
No new/removed CORE paths. [#328]
M-SHUF-BAR v2 (2026-08-09, PR #328 UAT round 2 "light thin lines...
spread apart, touching the edges"): v328->v328-2 - prev/pp/next drop
their Unicode text glyphs (&#10072; is literally LIGHT VERTICAL BAR;
two separate chars left spacing to the font) for solid filled SVG
paths on the Material 24-grid: ICON_PLAY/PAUSE/PREV/NEXT module
constants in tracks.js, ONE source for the markup builder and all
four pp state-swap sites. font-size/letter-spacing rules retired
from .bt-st-np-step/.bt-st-np-pp. No new/removed CORE paths. [#328]
M-JAMS-FIRST (2026-08-09, PR #328 UAT round 3): v328-2->v328-3 - the
app lands on what you can PLAY: segment order swaps to Jams|All|Set
with Jams the boot default (songsSeg boots 'jams'); 'featured'-tagged
jams pin to row 1 (data-driven stable partition - Harry Hood carries
the tag). ICON_SHUFFLE redrawn curved-AND-crossed (S-bend crossing
paths + arrowheads). The welcome tour ends IN a jam: rawFinish sets a
one-shot music.welcomeJam.v1 intent flag; same-instrument path opens
the featured jam under the tap's gesture (autoplay allowed), the
instrument-RELOAD path re-enters via tracksCtl onReady with an
honestly-unstarted embed (a load is not a gesture). The library
callout defers to the Studio's first leave (music:nowplaying on
DOCUMENT - non-bubbling, a window listener never hears it) and the
boot callout mount skips while the flag is pending, so show-once is
never burned under the sheet. Guidance updated (library context line,
callouts primary, welcome copy, timeless Settings replay row).
welcome-tour + persona-firsttimer-journey rewritten for the
single-panel auto-jam flow (retires the 3x #wNext flake); 21
scenarios gain an explicit #segAll tap where they need chord-sheet
rows (jams excludes video-less rows); songs-surface-merge's
opens-on-All goalpost superseded. No new/removed CORE paths. [#328]
M-JAMS-FIRST v2 (2026-08-09, PR #328, scenario-caught fixes):
v328-3->v328-4 - (1) the boot callout mount also skips while
body.studioopen (the local tracks.json fetch can beat the boot rAF,
so the welcomeJam flag is already consumed and the sheet already up -
the callout drew OVER the open Studio in the scenario run); (2) the
bar pp handler gains stopPropagation, LOAD-BEARING since the v328-2
SVG glyphs: the innerHTML icon swap detaches the tapped svg
mid-bubble, closest('[data-nppp]') fails on the parentless node, and
a mini pp tap re-expanded the Studio (mini-player scenario caught
it); (3) uat-batch7 UAT-7.2 re-anchored to the SVG era (measure the
rendered svg box, not the retired font-size). [#328]
M-TOUR-FIT (2026-08-09, PR #328 UAT round 4): v328-4->v328-5 - the
tour panel FITS 412x915 with no scroll: the "each instrument keeps
its own setlists" paragraph cut, the offline line tightened, and
Cigar Box DGBD retired EVERYWHERE (manifest entry, profile file,
sw CORE, teaching copy in triad-inversions/comments, tests, wiki -
D-CIGARBOX-RETIRED; stored cigarbox devices fall back via activeId
manifest-order resolution). The tour's auto-jam now prefers a
'welcome'-tagged ORIGINAL backing track (the reggae A-major jam)
over 'featured': Content-ID-claimed material (the Phish jams) rolls
ads that gut a brand-new user's first play ("can't play video
because ads... for first play new users"); Harry Hood keeps
'featured' and row 1. welcome-tour gains the no-scroll geometry
assert + cigar-gone assert + the welcome-jam embed assert. [#328]
M-ROW-ANATOMY (2026-08-09, PR #328 UAT round 5, operator screenshot:
a setlist title wrapped one word per line): v328-5->v328-6 - the
per-row play button (.li-act) is RETIRED at the ListItem primitive:
a body tap already plays (batch 4), so the 44px slot was pure
duplication and exactly the width crushing long titles. The playing
indicator (equalizer) moves INTO the leading chip (Spotify grammar:
.isPlaying swaps the number/info glyph for the bars - fixed-width
chip, no reflow; aria-current on the row). Set rows lead with a
RAIL: position chip stacked over the drag grip (grip fills the
remaining rail height, min 36px, full 44 width; drag is press-and-
hold so the sub-44 height is acceptable where a tap would not be),
with only the arm-red x trailing. Titles CLAMP at 2 lines with
ellipsis, artist + meta at 1 line each - a long imported title can
never grow a row again. Jams pin order becomes welcome > featured >
rest, so the reggae welcome jam is row 1 and Harry Hood row 2
("put the reggae track as first in the list then"). Scenarios:
li-act taps -> body taps (mini-player, uat-batch2/3), surface-merge
goalpost 8 v2 = no .li-act exists, welcome-tour asserts the new pin
order. [#328]
M-STAGE-ZOOM+ICONS (2026-08-10, PR #328 UAT round 6): v328-6->v328-7
- the stage gains the map-app zoom grammar on top of its pinch
(native zoom is pinned by user-scalable=no): DOUBLE-TAP steps the
text +0.35 (from the ceiling wraps back to auto-fit), double-tap-
HOLD-DRAG zooms continuously (down grows - Maps convention),
suppressing scroll only while active; buttons never zoom; a second
finger cancels into the pinch. Stage tools/nav swap text glyphs for
sized SVGs (menu/dim/close 23px in 46, prev 24, next 28 - incl. the
RUNTIME pNext writers, which would have wiped a static svg on the
first nav: '->'/'check' textContent writes become the same SVGs).
Icon density standard encoded (ink ~50% of box; svg >= 18px + 40%,
symbol text fs >= 20) in component-conventions + enforced by the new
ui-icon-density gate (Library/Studio/Stage sweeps, mutation-proven
red); li-lead info glyph -> 22px svg, np-menu/minix/soundToggle/
notable-x floor-bumped. stage-dtap-zoom scenario proves both
gestures via synthetic TouchEvents. [#328]
M-SW-UPDATE-CUE (2026-08-10, PR #328: operator lost a THIRD review
round to a stale cached build - "I still see play buttons and
squashed dwd"): v328-7->v328-8 - sw.js skipWaiting+claims, so a new
build takes control mid-session while the RENDERED page stays the
old artifact; nothing cued it. Now controllerchange WITH a prior
controller (a real update, never first-install) raises a PERSISTENT
tap-to-reload toast (.swUpdateToast - no auto-hide, the page stays
stale until acted on; accent border marks it actionable; repeats
never stack). sw-update-toast scenario proves arm/persist/no-stack/
reload via a synthetic controllerchange. [#328]
M-STUDIO-IA (2026-08-10, PR #328 UAT round 7, from live-site testing
of a saved original): v328-8->v328-9 - (1) Fretboard|Circle view seg
on the pinned controls row (ONE theory visual at a time on a phone;
play/speed always shown; choice persists as music.studioView.v1;
the ? guide hides with the fretboard side it explains); (2) the
videoless Studio burger is RETIRED ("only item in collapsed menu is
find yt video... takes the settings menu location causing
confusion") - a slim always-visible Add-a-video/Find-a-jam row
toggles the same gated paste box, collapsed by default; (3) chips
the SONG itself uses light with the accent outline in chords-in-key
(base-triad match on t.seq - Am7 lights Am; saved-compose Solo
payloads already carry seq); (4) Settings chart previews RETRY while
MusicPreview mounts (operator screenshot: empty preview boxes -
opening Settings early on a slow load found the renderer absent and
never refilled). studio-view-toggle scenario (27 steps) proves the
toggle/persist/no-burger/highlight surface. Tap-tempo + the ?
guidance rethink parked as QUEUE S11/S12 spec seeds. [#328]
M-LEAD-DETAIL (2026-08-10, PR #328 UAT round 8): v328-9->v328-10 -
the details chip is the EDIT + CHORD door, never the Solo view
(operator: "clicking the I icon... goes directly to the solo view.
I don't see how I get to the song edit view - especially on a newly
created progression"). openRepertoireItem drops the p.sheet gate:
ANY real song routes to its practice detail (chords + Edit + the
Solo row - a saved compose progression has seq but no lyric sheet
and used to bounce into the Studio); a chordless CUSTOM opens the
Add/Edit form directly (nothing to view yet); catalog TRACKS keep
the Studio as their detail (the key/scale HUD is their content).
Body tap still plays. lead-chip-detail scenario proves all three
routes. [#328]
M-VIDEO-PIP (2026-08-12, PR #329 round 9): v328-10->v329 - three operator
bursts. (1) "minimize the video INTO the now playing - use PIP
overlay - Minimize is the CTA when open": .bt-st-media.min flips the
SAME element to position:fixed (152x86, docked right, above the bar
- the iframe NEVER remounts so audio never dies; native
requestPictureInPicture is unreachable for a cross-origin YT iframe,
so the PIP is a CSS overlay by design). Tap the PIP to expand
(::after click-catcher keeps the embed from eating the tap); the PIP
survives the Studio minimizing to the bar. CTA copy: Minimize /
Expand video. The PIP anchor is +150px above safe-area bottom - the
bar grows ~3px taller once the time label renders (duration known),
and the first anchor (+138px) overlapped it by 5px (caught by the
video-pip scenario's geometry assert, fixed at the anchor, never the
assert). (2) "support scrub on progress bar": pointer-drag on
[data-npprog] paints the fill optimistically (the finger owns the
fill until release - infoDelivery clock yields while scrubbing),
release sends seekTo. (3) friction "changing apps stops music...
show as active with no sound": backgrounding ALWAYS pauses a
non-Premium embed, so on visibilitychange->visible the bar presumes
PAUSED (play glyph, userPaused) - honest state, one tap resumes; a
genuine playing report (state 1) flips it back. video-pip scenario
(20 steps) proves PIP geometry/same-node/survival, synthesized-
infoDelivery scrub, and synthetic-visibilitychange refocus. [#329]
M-VIDEO-STATES (2026-08-12, PR #329 round 10): v329->v329-2 - the
operator liked the PIP and pushed it to its full form: THREE video
states, one element, iframe never remounts. (1) THEATER replaces the
embedded video ("rather not have video embedded in page"): the
expanded video is a floating fixed card (min(100vw-20px,540px),
16:9, below the topbar) that never sits in document flow - the
theory content keeps its layout in every video state (zero reflow on
minimize), and taps in theater REACH the embed (no click-catcher) -
that is where YouTube's Skip/controls are tappable, one tap from the
PIP. Auto-min demotes theater->PIP only (never un-parks). The
fly-out menu z-bumps above the card. (2) The park HANDLE ("hide
video CTA stuck to left of pip"): a slim 30x86 tab on the PIP's left
edge collapses the video INTO the bar title - .hid is a zero-size
clip (NEVER display:none, audio keeps playing), the bar title wears
a small video chip cue, and the park is SESSION-STICKY (auto-advance
and studio-minimize respect it - a parked video never pops back
unasked). (3) "click song name to bring back pip": while parked, the
first bar tap un-parks the PIP; the next tap expands the Studio as
always. (4) Row-tap play now shows the PIP immediately (the video
finally has an affordance without opening the Studio), and
minimizing the Studio demotes a theater video to the PIP instead of
audio-clipping it. Alternative considered and declined: video as a
third Fretboard|Circle seg view - the seg is one-theory-visual-at-a-
time, and a video view would HIDE the video whenever you look at the
fretboard, killing exactly the simultaneity the PIP creates.
video-pip scenario rewritten (27 steps) covering all three states +
scrub + refocus; uat-batch2 updated to enter theater explicitly.
Handle needed pointer-events:auto (the mini player container
disables pointer events broadly - the PIP rule carries the same).
[#329]
M-BAR-CONSTANT (2026-08-13, PR #329 round 11): v329-2->v329-3 - two
operator bursts. (1) "remove the minimize button from the now
playing element. include a button to minimize that is stuck to the
PIP overlay": the bar's vidopen CTA swap is RETIRED entirely
([data-vidmin] gone; the vidopen pp-hide rule gone) - the bar keeps
ONE constant shape (eq/title/shuffle/prev/pp/next/x + progress/time)
in every state, and the theater card carries its OWN minimize handle
[data-thmin]: a full-width 26px bottom bar on the card (sheet-handle
grammar, chevron down toward the PIP dock). In theater the bar pp
and the embed's controls are both live - the bar is the app's
transport. (2) "clicking the song name or even the whole left part
of the now playing element to show and hide the small docked pip":
the bar's LEFT zone (equalizer + title/meta, .bt-st-bareq +
.bt-st-id) is now the PIP TOGGLE both ways - parked -> show, showing
(pip or theater) -> park - session-sticky in both directions.
Videoless tracks fall through (no stopPropagation) so their bar tap
still expands the Studio. CONTRACT CHANGE: the bar title no longer
expands the Studio for video tracks - the PIP itself is the expand
affordance (its tap promotes to theater and the bubble opens the
Studio behind the card); five scenarios migrated from title-tap-
expands to media-tap-expands (mini-player, uat-batch2/3/6,
ui-icon-density). Theater width gains a (100vh - 260px)*16/9 budget
term so card + handle + countdown clear the fixed bar in landscape.
video-pip now 29 steps (toggle-both-ways + thmin-at-card-bottom + no
[data-vidmin] anywhere asserts). [#329]
M-VIDEO-LAYER (2026-08-13, PR #329 round 12): v329-3->v329-4 - the
video layer is fully DECOUPLED from the Studio (operator: "I don't
want to switch to the solo view"). (1) The theater loses its
.studio:not(.mini) gate - the card floats over WHATEVER screen you
are on (library, Studio, anywhere); expanding the PIP never opens
the Studio, and minimizing returns you exactly where you were. The
media click handler stops propagation (the bubble used to reach the
mini bar's expand) and cancels the countdown (an expanding user owns
the video - the auto-min must not yank a theater they just asked
for). (2) The PIP wears a visible MAXIMIZE bar on top ("a button on
top to maximize to theater view because clicking the skip after an
ad won't be possible in a small pip") - a 20px top strip mirroring
the theater's bottom handle (chevron UP = grow), z-raised above the
::after catcher, no handler (its tap bubbles into the same expand
path). PIP box 86->106 (bar + video); park handle height paired.
(3) The Studio door for a video track is the playing row's DETAILS
CHIP - openStudio was already idempotent for the now-playing track
(UAT batch 4: expands, never rebuilds - the iframe survives), so the
chip is a safe re-entry; five scenarios migrated their expand taps
to it. GOTCHA (third occurrence - now a pattern): ANY new fixed
element in the video layer MUST carry pointer-events:auto - the mini
player container disables pointer events broadly, and the theater
card was tap-dead over the library (Skip included) until the rule
gained it (caught by the scenario runner's actionability check,
like the park handle before it). video-pip now 38 steps incl.
theater-over-library with still-mini assert + maximize-bar geometry.
[#329]
M-VIDEO-CTA (2026-08-13, PR #329 round 13): v329-4->v329-5 - CTA
pass on the video handles (operator: "the buttons on top and side
(and bottom) of the video screen blend in to the background. need an
outline or something to CTA. also the arrow icons are different
sizes"). The video layer's containers (PIP box, park handle, theater
card) and the handle separators wear the accent-ink outline - the
SAME live-element grammar as the npLive bar - so every handle reads
as a control on any backdrop. Chevron glyphs unified at 18px across
all three handles (were 16/20/20); both attached strips unified at
24px tall (PIP box 106->110; countdown top calc re-paired). CSS
only. [#329]
M-SCRUB-FEEL (2026-08-13, PR #329 round 14): v329-5->v329-6 - three
operator bursts. (1) "handles need to all be no space between
video": the park handle sits FLUSH against the PIP's left edge
(right 168->162, right border dropped, left-only radii - the PIP's
own border is the seam); top/bottom strips were already attached.
(2) "scrubber needs to pop out a handle to drag - can't seem to grab
it... prob can be smaller than 44px - maybe 22": three-part fix -
a visible 14px thumb knob capping the fill's end (fill ::after,
surface-ringed; track overflow un-hidden to let it ride), a ~22px
touch target via the track's ::before extender (biased DOWNWARD -
the transport buttons live above), and the real accuracy culprit
KILLED: the fill's .3s width transition was CHASING the finger -
.scrubbing (JS pointerdown/up/cancel) suspends it so paint is 1:1.
(3) "the icons on compose are too small (sharp, flat, etc": the
compose ctrlBar's symbol glyphs (flat/sharp/maximize) were .98rem
(~15.7px) - now 22px per the icon standard. ROOT CAUSE: the
ui-icon-density gate never swept Compose - it now does (22 steps),
and the new sweep was mutation-proven RED against the old .98rem
sizing before the fix was trusted. [#329]
M-VIDEO-QUIET (2026-08-13, PR #330 round 15): v329-6->v330 - the
operator's governing purpose, verbatim from live UAT: "My purpose is
to be able to skip when needed and not show the video any other
time." (1) PARKED is the ONLY default: every open ends the wiring
setVid('hid')+endCountdown() (audio-first, title cue, the auto-min
countdown machinery silenced for good - nothing auto-shows). The
left zone toggles parked<->THEATER directly (the docked PIP could
neither show nor skip - it is out of the main loop); the theater's
down-arrow DISMISSES to parked with no docked intermediate; the
dock is opt-in via the strip's corner chip [data-thdock]. Studio-
minimize no longer touches the video layer (it is screen-independent
since round 12); the session-sticky vidPref dissolved into the one
default. Menu labels: Show video (->theater) / Hide video / Expand
video. (2) "when I pause in the small or theater size pip, the now
playing still indicates the song is playing": the onStateChange
DELTA events can be missed (listening handshake races the widget
boot; ads swallow events) - the playerState field that rides EVERY
infoDelivery tick now routes through the same syncState path, so
the bar self-heals within a second. (3) "it only moves a little
bit": the scrub drag was killed mid-gesture by the browser
reclaiming the touch for page panning (pointercancel) -
touch-action:none on the track is the LOAD-BEARING fix; capture
holds to release. tracks.test.js re-pinned (open-parked + syncState
invariants; countdown anchor check tolerates the sync line).
video-pip rewritten (40 steps). Root README rewritten same PR
(retired auto-regen story, dead /music/ukulele/ URL). [#330]
M-AGENT-SETTINGS (2026-08-19, PR #337 round 16): v330-2->v337 - new
Settings accordion "AI Agent" (operator: "SSOT for users - points
agent apps at URL/uri that's live on the app - transparent to users
on how it works"). The section explains the agent surface in two
plain-language paragraphs (agents only READ; nothing writes until a
Skills import or a jam-link Save), links the LIVE artifacts -
agent/AGENTS.md + agent/capabilities.json - resolved from location
at boot (live site / preview / localhost each show their own truth),
shows the serving URI in a hint line, and offers Copy-doc-links +
Copy-starter-prompt buttons (clipboard guarded; toast says so when
https is missing). SSOT discipline held: the section restates
NOTHING the artifacts own - and the settings-agent scenario's proof
is the real machine-SSOT check (fetches the live static AGENTS.md,
asserts byte-equal to AgentReadme.text()+'\n', the one renderer that
also feeds the skills-export bundle). The Skills panel's injection
anchor moved from About to the agent section so the agent family
reads together (Skills above AI Agent, About last); the anchor falls
back to About so a markup revert cannot strand the panel. New CSS:
.agentCopyRow (reuses .btn.ghost + .setHint - no new visual
language). [#337]
M-STAMP-CLARITY (2026-08-19, PR #338 round 17): v337->v338 - the Settings
meta line's worker-mismatch suffix, from a live-device report
("offline build vv337 active - there is 'vv' and its confusing - I
just want to see what I have"). Two fixes in showVersion
(play/index.html): (1) the vv bug - the SW CACHE tag already
carries its v ('music-v337'); the display replace substituted
'music-' with 'v' instead of stripping it bare, rendering vv337;
(2) the copy now leads with the ACTION: the stamp before the dash
IS what you are looking at, and a differing worker tag reads
"reload to update to v337" instead of the taxonomy line "offline
build ... active". Red-first source pin added to
test/build-stamp.test.js (proven failing against the old line
before the fix). [#338]
M-AGENT-BUNDLE (2026-08-19, PR #339 round 18): v338->v339 - one export =
one conversation starter (operator friction: "I had to export my
skills in a separate zip after I started the coaching
conversation... to make a single export I can start a new
conversation with - has the instructions for agents as well as my
skills... pulling it from the app on my phone so I have all of my
latest information"). downloadBundle now ships the FULL backup
envelope (Backup.snapshot -> music-songbook-<date>.json, the exact
name AGENTS.md documents) alongside AGENTS.md + the SKILL.mds; the
zip is music-agent-bundle.zip and the toast says what rode along.
Guarded like AGENTS.md (older cached backup.js: skills-only bundle
still exports; a snapshot throw never sinks the zip). AGENTS.md
prose updated - the envelope is "included in this bundle when
exported from Settings" (static file regenerated; byte-equal gate
holds) - so an agent handed the zip KNOWS to look for the data
file. The AI Agent settings section now LEADS with an Export-agent-
bundle row wired to the same downloadBundle (one code path,
injected from the skills mount closure, guarded for older shells).
Red-first pins in agent-manifest.test.js (proven failing before the
change); settings-agent scenario asserts the row leads the section.
[#339]
M-PLAYLIST-REFRESH (2026-12-22, PR #382): v381-2->v382-5 - live re-read of
both operator playlists. PLeqWgsYsf6p7gpIKkoHKCmfHNJ1_Lr7XW (29 items)
had 4 new Gecko Jam Tracks videos: B dorian, D mixolydian, A minor, F
minor, all title-stated; bpm null (no title states one). The 46-item
PLPn0Gj4u_mDk had nothing new. No row removed. Catalog 116 -> 120.
"Dorian Funk Fusion ... in Dm" (npH2V-M0QO0) corrected minor -> dorian per
its title, with a LEGACY_TRACKKEYS remap so saved urls follow. [#382]
M-PLAYLIST-REFRESH-2 (2026-12-23, PR #385): v382-5->v385 - re-read of both
playlists. One new track: "Jazz Swing ii-V-i E minor BPM140"
(LFx3-ciqlug), key, mode and bpm title-stated. Catalog 120 -> 121. [#385]
M-0 slice 1, Practice tab (2026-12-24, PR #387): v389-2->v387-8 - a fourth
bottom tab (code id `drill`; `practice` stays the song view) with three
endless no-LLM drills at all three levels: Find the note (the mic judges
the pitch class through the tuner's own detectors, via note-listener.js),
Hear the mode, Build it. New shared modules practice-engine,
practice-theory, note-listener, practice.js and practice.css, all in CORE.
tuner.js and sound.js changed additively only (Tuner.dsp, Tuner.micActive,
Sound.playPhrase). One additive key, music.practice.v1. The version is
this PR's own number, lower than main's v389-2 by design (version = PR
number), and still a new cache key. After the operator tried it on a phone:
chords strum through the chord pack, single notes use the app's tone, one
Guidance level shared with Settings (event music:guidance-level), Compose
chips and strip in Build it (D-PRACTICE-APP-FEEL). [#387]
S-GUIDE-CONTEXT (2026-12-24, PR #397): v387-12->v397 - the generic help
button is gone. Song, Studio and Compose each show one hint line about what
is on screen (new shared/context-hints.js, in CORE), opened by a tap and
graded by Guidance level. A song that states no key is only called home when
firstChordIsHome agrees. .helpIcon removed for .ctxHint. No storage change.
[#397]
```
M-BAND (2027-01-01, PR #402): v394-2->v402-6 - a built-in band behind a
Settings switch, off by default. Fifty generated songs in a Band segment with
five stations, played by drums, bass, keys and guitar computed on the phone,
with no video and no network. The Studio panel shows the chord, the next chord
and a note to land on, and has section cues, Loop and Mix. ?band=1 links open
a station or a song. New modules band-presets, band-score, band-guide,
band-voices, band-engine, band-ui and band.css, all in CORE. One additive key,
music.band.v1 (D-BAND-BUILT-IN, D-BAND-RECIPES-FROZEN). [#402]
M-SONG-RECIPES (2027-01-01, PR #402): v402-6->v402-12 - Compose writes a whole
song from a style with its key, tempo and form already chosen, adds a suggested
section in one tap, and plays your song on the built-in band, from the canvas,
the song view and the Studio. Sections gain bars per chord, repeats and Swap
chords. Fixed: suggestions for a minor-key song landed a minor third off (D minor
was offered F minor). New module song-recipes, in CORE. Additive fields only
(D-SONG-RECIPES). [#402]
M-BAND-RECORDED (2027-01-01, PR #402): v402-12->v402-13 - the band is now the
Band Library v4 engine with real recordings. Every note of the 50 songs matches
the original. Songs written in Compose and jam loops use the same players. Mix
gains New take, Build, Break, Style, Arrangement, Bass, Keys, Timing, Energy and
Recorded or Simple. 253 free recordings (12 MB) download once into their own
cache. If they cannot load the band says so, it never swaps in the simple sound. The bundled songs are credited to Nikolaus Hruska. The landing note now
follows the original's rule, names each note from its chord, says which note a
borrowed chord changes, and is ringed on the neck. Chords carry Roman numerals. New modules band-players, band-pack, band-worker,
band-recorder. One additive key, music.bandsound.v1 (D-BAND-RECORDED). [#402]
M-BAND-NECK (2027-01-01, PR #402): v402-13->v402-15 - Play along opens a
full-screen fretboard you play by touch over a band song: ukulele, guitar or
bass strings, six recorded sounds, slides, bends, vibrato, hammer-ons, snap to
the beat and a landing drill. New module band-neck, in CORE. One additive key,
music.neck.v1. The speed button is hidden on band songs, whose tempo is in Mix. [#402]
M-BAND-STAGE (2027-01-02, PR #402): v402-15->v402-25 - a band song's Studio
shows the original page's song view in place of a video: four drawn players
(tap mutes, hold solos), the beat, numbered bars and the whole road. The
playable fretboard and the Studio's note view are one neck now, on the card and
full screen, with the original's pads. All of it in the app's own theme,
accent and note colors, held by band-css-lint. Every chord tapped while the
band is on plays its recordings, never a generated tone (D-BAND-TAPS). Songs you wrote play from a tap, the
setlist and Next. New module band-lanes, in CORE. One additive key,
music.bandview.v1 (D-BAND-STAGE). Tapped nylon, steel,
electric and banjo ring as long as the original's (band-neck RING). Full screen
sideways, the neck lies as it is held: G on top, nut on the right
(D-BAND-NECK-HELD). A held finger no longer selects text. [#402]
M-SONG-PLAYERS (2027-01-02, PR #404): v402-25->v404-2 - a new Pop or Rock song
has its own players: every chord on its beat, steel strumming with piano or
driven electric with organ (D-SONG-PLAYERS). Chords that change twice a bar are
struck where they start, in every style. Tapped chords use the recordings once
a song you wrote has played. The 50 shipped songs are unchanged, note for note. [#404]
M-SONG-BOARD (2027-01-02, PR #405): v404-2->v405-3 - the song view in Compose is one
screen to build, hear, change and solo over a song: the Board on phones, the
Timeline on laptops and tablets (D-SONG-BOARD). Chord shapes, numerals, the
players bar by bar, drag and drop, and the band follows an edit while it plays.
A saved song saves itself, words and all. New module song-board, in CORE.
One additive field, lens. [#405]
M-SONGS-HOME (2027-01-02, PR #406): v405-3->v406 - Songs opens on Home while the
band is on: play an original, write your own, your newest songs, then a YouTube
playlist (D-TRACKS-FIRST). The tour ends in an original. A device new to the app
starts with the band on, in its own commit (D-BAND-ON-NEW, not confirmed yet). [#406]
M-SONG-WAND (2027-01-02, PR #406): v406->v406-2 - a wand beside Solo on the Chords
screen writes the rest of the song around the chords in the strip, and Finish the
song sits above the board (D-SONG-WAND). From Home, Next after one of your own
songs is your next song. [#406]
M-NEW-SONG (2027-01-02, PR #406): v406-2->v406-3 - New song saves the one you are in
and starts a blank one, from the Chords screen and the song page (D-NEW-SONG). The
wand no longer copies words into an intro or lengthens sections of a longer song,
and a second Undo puts the chords back in the strip. [#406]
