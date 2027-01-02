# Data Model

[Wiki](../index.md) > systems > Data Model

## Purpose

Song/track data shapes, localStorage namespaces, backup/restore versioning, and the SCHEMA_VERSION discipline.

## songs.json [STABLE]

Array of records: `{ t, a, y, d, seq[], sheet[[section,line]...], jam? }`.

| Field | Rules |
|---|---|
| t / a | title / artist (pair effectively unique) |
| y / d | year + decade chip - MUST agree ("y":1970 -> "d":"70s") |
| seq | chord tokens in order; every token matches `^[A-G][#b]?...` and reflects the real key |
| sheet | [section, line] tuples; inline chords as `[C]lyric`; every bracketed token must split cleanly (Songbook.splitChord) and transpose (tpose) |
| jam | **[DRIFT]** `true` on 19 curated songs.json records, but there is NO consuming code today - no Play-now jam picker reads this flag, and there is no fewest-chord back-fill either. The field is curated data waiting on its selection logic + entry point (analysis B3, queued [M-7](../../../docs/plans/QUEUE.md)). Treat "jam" as reserved/future, not implemented, until M-7 ships this annotation. |

Edit discipline: surgical diffs, 2-space formatting preserved; validate JSON.parse + token split after every edit (music/CLAUDE.md:24,28).

## tracks.json + trackKey identity [STABLE]

Track records carry exactly 9 keys: `{ yt|null, title, artist, genre, key, mode, bpm|null, capo, tags[] }` - enforced by `test/tracks-catalog.test.js` (the catalog's schema gate, shipped with the sync pipeline per ship-the-linter-with-the-tokens). When yt is null, a deterministic YouTube search query substitutes. Since the 2026-08-06 playlist bake (PR #322) the catalog is majority yt-backed (20 of 55 yt entries after the 2026-08-09 follow-up baked playlist item 17 and enriched the 14 empty-artist playlist entries with their channel authors).

**Key STORAGE spelling = the preferred tonic name** (`Eb`, `Bb` - not `D#`, `A#`): FORK-4 sharp-normalization is retired, display respells key-aware via `Circle.preferredTonicName` regardless of storage, and identity folds spellings (`TracksModel.normRoot`, tracks-model.js:19-26, runs inside `trackKey`) so `Eb` and `D#` produce the same trackKey. Stored JSON reads the way a musician writes it. Mode `blues` is first-class (own trackKey identity, blues-scale Studio palette via studio-theory.js). Genre vocabulary: reggae/rock/jam/blues/pop/funk/jazz - chips derive from the data (`TracksModel.uniqueGenres`), so a new genre value needs no code change.

**trackKey** (tracks.js ~150): `[title, artist, key, mode].join('|').toLowerCase().trim()` - the stable identity for the curated-URL overlay; cosmetic case/whitespace changes cannot orphan a curated video. **LEGACY_TRACKKEYS** (tracks.js ~81): migration map remapping keys stored under retired identities - the old mode-coarsening rules (modal seeds once filed under 'major') and the 2026-08-09 artist enrichment (the 14 playlist-baked tracks shipped one release with `artist: ''`, so urls saved against the empty-artist identity re-key to the enriched one).

**User playlist import** (M-PLAYLIST-IMPORT): imported tracks are ordinary CUSTOM items (the songbook custom store, `d:'Mine'`, `custom:true`) created in batch by `createCustomItems` - not a new store, no schema bump (additive). They may carry `mode:'blues'` like the seed catalog; repertoire-form's MODES is the 5-mode vocabulary so edits round-trip it. Mechanism + key ladder: [practice-studio.md](practice-studio.md) "User playlist import".

## Merged repertoire [STABLE]

Library = ONE list: songs merged with matching tracks (repertoire.js). Match on normalized title+artist; key as tiebreak among multiple candidates; consumed tracks marked _used; unmatched tracks become standalone items. Merged records keep the song shape + gain track fields (genre/bpm/yt/_track) so the Studio can open them.

## YT-prefill suggestion (U17, M-TRACKLIB w2a) [STABLE, NO NEW STORAGE KEYS]

`shared/yt-info.js` (`window.YtInfo`) reads a pasted/blurred YouTube URL on the Add/Edit form, fetches the video's public title/channel (keyless oEmbed, `noembed.com` CORS-friendly fallback), and best-effort-parses the title into `{ t, a, key, mode, genre, bpm }` hints. This is **session-only UI suggestion state** - nothing here is persisted: no new `localStorage` key, no new field on `songs.json`/`tracks.json`/custom-item records. The suggestion row's Apply button writes straight into the form's EXISTING fields (title/artist/key/mode/genre - all already covered by the localStorage key inventory below via whichever custom-item write path saves the form); `bpm` has no field to land in yet (deferred to whenever the form grows a bpm input) and surfaces as a caption-only note. `repertoire-form.js`'s `applicableYtHints(hints, currentValues)` is the pure apply-to-empty-only decision function (never overwrites an operator-typed value); `wireYtSuggest()` is the DOM glue (paste/blur listeners, pending/ready/hidden row states) - Playwright/live-check territory, not unit-tested directly. See [decisions.md](../decisions.md) D-YT-PREFILL for the network-strategy verdict and scope notes.

## localStorage key inventory [STABLE] (M-6 STORAGE-MIGRATE, gh #76/#77, D-STORAGE-LS-MIGRATE)

THE canonical registry of every key this app persists. Verified against `music/shared/*.js` + `music/play/*.html` source (grep-swept, not hand-recalled) - if a key exists in the shipped code and isn't in this table, that's a doc bug: fix the table in the same change you find it.

**Columns:** *User data?* = would a reset of this key cost the user real content (songs, tracks, setlists) vs just a preference/derived value. *Backed up?* = captured by `backup.js`'s `OWNED_PREFIXES` sweep (`snapshot`/`restore`), independent of whether `StorageMigrate` (below) also tracks it.

| Key | Owner (file:line) | Shape | User data? | Backed up? | Notes |
|---|---|---|---|---|---|
| `roadcase-<profileId>.custom.v1` | songbook.js:945 | array of composed/custom song records. Made in Compose: also `genre`, `bpm`, `parts` ([song-recipes.md](song-recipes.md)) | **Yes - highest value** | Yes | Per-instrument namespace (`storagePrefix: 'roadcase-' + profile.id`, wired in play/index.html:698); `songbook.` is the engine's own default prefix, never used at runtime |
| `roadcase-<profileId>.builderBuffer.v1` | songbook.js `saveSongSections` | array of `{label, seq, beats?, lens?, times?, timesSet?, from?, was?}` | **Yes** - the song being written | Yes | The Compose draft. The optional fields are 2027-01-01, absent = 4 beats, once, default repeats, written by the player, never changed mode |
| `roadcase-<profileId>.builderRecipe.v1` | songbook.js `saveRecipe` | `{style, root, mode, bpm, keyed}` | No - rebuilt from defaults | Yes | The draft's style, key and tempo. Cleared with the draft. Spec: [song-recipes.md](song-recipes.md) |
| `roadcase-<profileId>.setlist.v1` | songbook.js:956 | array of song ids | Yes | Yes | The Jam set list. Referential integrity (no dangling ids) is enforced at BOTH mutation time and load time - see [Setlist referential integrity](#setlist-referential-integrity-d-set-integrity-stable) below |
| `roadcase-<profileId>.last.v1` | songbook.js:960-965 | string (song id) | No - pref | Yes | Last-opened song; passive write (`savePassive`, D-SAVE-TRUTH) |
| `roadcase-<profileId>.perfprefs.v2` | songbook.js:970-980 | `{speed, view, fontScale, fontMode}` | No - pref | Yes | `view` is tri-state `'lyrics'\|'chords'\|'both'`; `fontScale` (wrap-first Perform sizing, 2026-07-24) persists the user's stage text size, clamped to [0.8, 2.2] on restore; `fontMode` is `'auto'|'manual'` and records whether that size was auto-fitted or set by hand (A-/A+/pinch) - both ADDITIVE fields, no migration needed |
| `roadcase-<profileId>.perfprefs.v1` | songbook.js:971 (read-only) | `{speed, view}`, `view` 2-state | No - pref | Yes (if still present) | **Migration SOURCE only** - `loadPerfPrefs()` falls back v2->v1 with a value transform (`view:'lyrics'`->`'both'`); ad-hoc, hand-rolled, the pattern `StorageMigrate` generalizes |
| `roadcase-<profileId>.songview.v1` | songbook.js:1210 | string | No - pref | Yes | Supersedes legacy `chordsonly.v1` |
| `roadcase-<profileId>.chordsonly.v1` | songbook.js:1211 (read-only) | `'1'` / absent | No - pref | Yes (if still present) | **Migration SOURCE only** - legacy 2-way toggle, read as a fallback when `songview.v1` is absent |
| `roadcase-<profileId>.activeTab.v1` | songbook.js:2923-2934 | string (tab name) | No - pref | Yes | Reopen-where-you-left-off; legacy tab names (`'setlist'/'set'`, `'tracks'/'repertoire'`) normalized inline at read (songbook.js:3004-3009) |
| `roadcase-<profileId>.libType.v1` | songbook.js:3015-3016 (read-only) | `'set'` / absent | No - pref | Yes (if still present) | **Legacy, consume-once-and-removed** - pre-Jam Set/Perform subview marker; read once then `removeItem`'d so it can never re-apply |
| `bt.custom.v1` | tracks.js:423 | array of custom track records | **Yes** | Yes | User-added backing tracks |
| `music.trackUrls.v1` | tracks.js:424 | `{ [trackKey]: videoId }` | No - curated overlay | Yes | `migrateUrls()` (tracks.js:429-449) re-keys `LEGACY_TRACKKEYS` inline on every load - another hand-rolled ad-hoc migration |
| `music.activeProfile.v1` | play/index.html:601 (write) + tracks.js:605 (read) | string (profile id) | No - pref | Yes | Active instrument |
| `music.accent.v1` | play/index.html:20 (pre-paint read), 784-816 (Settings) | string (hex color) | No - pref | Yes | Accent theme; the pre-paint read at :20 runs BEFORE any script-tagged module (FOUC prevention) |
| `music.theme.v1` | play/index.html:15 (pre-paint read), 785-821 (Settings) | `'auto'\|'light'\|'dark'` | No - pref | Yes | Same pre-paint-read pattern as accent |
| `music.lastBackup.v1` | play/index.html:786 | ISO date string | No - device-local stamp | **No** - excluded (backup.js EXCLUDE) | Carrying an old stamp into a restore would mislead |
| `music.lastRestore.v1` | play/index.html (restore onConfirm, after `Backup.restore` succeeds) | ISO date string | No - device-local stamp | **No** - excluded (backup.js EXCLUDE) | **M-SETTINGS-CLARITY (2026-07-05).** The Settings Restore row's "Last restore" meta. Mirrors `music.lastBackup.v1`'s exclusion reasoning exactly: a restored envelope must not overwrite the DESTINATION device's own restore time. Additive key, defensive read, no migration needed |
| `music.notables.v1` | notables.js:57 | `{ consumerId: dismissedEpochMs }` | No - dismissal state | Yes | One-shot dismissible tip bookkeeping |
| `music.guidanceLevel.v1` | guidance-level.js (`KEY`, `get`/`set`) | `'beginner' \| 'intermediate' \| 'advanced'` | Yes - the musician's self-reported level | Yes (`music.` prefix) | **S-GUIDANCE (registered here by M-MUSICIAN-PROFILE-VNEXT, 2026-09-13, which found the row missing).** null = ask pending, never a silent default; only an explicit tap (welcome tour, Settings segment) writes it. Grades one-shot guidance tips; exported into profile.json as the app's ONE self-report assessment |
| `music.guidanceLevel.at.v1` | guidance-level.js (`AT_KEY`, `at`; written by `set`) | ISO 8601 | Yes - when the level was tapped | Yes (`music.` prefix) | **M-MUSICIAN-PROFILE-VNEXT (2026-09-13).** The self-report assessment's `at` is when the CLAIM was made, not when it was exported - otherwise a coach's later, better-grounded claim on the same branch could lose to a tap re-stamped at export. Absent on older devices -> the exporter falls back to its clock. Additive, no migration |
| `music.practice.v1` | practice-engine.js (`KEY`, `load`/`save`/`sanitize`); written by practice.js | `{ v:1, mic:'off'\|null, drills:{ find\|chord\|mode\|change\|build:{ items:{ id:[right,wrong,shown,lastMs] }, mix:{ key:[count,lastMs,asked,given] } } } }` | Yes - what the player has practiced and mixes up | Yes (`music.` prefix) | **PR #387 (2026-12-24).** Additive, no migration. `sanitize` rebuilds a safe state from any input, so an older cached build and a newer one can share the key. Find item ids carry the profile id (per-instrument history). `level` is Practice's own: null until the player taps one on the Practice tab (it follows `music.guidanceLevel.v1` meanwhile) and never written back to that key. See [practice-drills.md](practice-drills.md) |
| `music.band.v1` | band-ui.js (`FLAG`, `on`/`setOn`) | `'1'` or absent | Yes - the Built-in band switch in Settings, off when absent (a new device gets `1` on its first visit) | Yes (`music.` prefix) | **PR #402 (2027-01-01).** Additive, no migration. A `?band=1` link never writes it. Setlists store a band song's id (`band:<slug>`) like any other song id, see [built-in-band.md](built-in-band.md) |
| `music.bandsound.v1` | band-ui.js (`SOUND_KEY`) | `'simple'` or absent | No - pref | Yes (`music.` prefix) | **PR #402 (2027-01-01).** Absent = the recorded players. Additive, no migration. The recordings themselves live in Cache Storage (`band-pack-<sha>`), never in a backup |
| `music.neck.v1` | band-neck.js (`KEY`) | `{layout, sound, scale, guided, target, express, snap, nutLeft}` or absent | No - pref | Yes (`music.` prefix) | **PR #402 (2027-01-01).** The playable fretboard's choices. Every field is checked on read. Additive, no migration |
| `music.bandview.v1` | band-ui.js (`VIEW_KEY`) | `'frets'` or absent | No - pref | Yes (`music.` prefix) | **PR #402 (2027-01-02).** Absent = Lanes. What the band song view shows. Additive, no migration |
| `music.devlog.v1` | backup.js:38 (EXCLUDE list only) | n/a | n/a | **No** - excluded | **Reserved, currently unused** - no code writes it; the prefix is pre-excluded for future dev-scratch use |
| `music.schema.v1` | backup.js:26-27 (`SCHEMA_KEY`) | integer string | No - device-local stamp | **No** - excluded (is its own marker) | backup.js's OWN schema/migration engine (data-map transforms, backup/restore scope) - see the section below for how it differs from `StorageMigrate` |
| `music.schema.version` | storage-migrate.js (`VERSION_KEY`) | integer string | No - device-local stamp | **Yes - deliberately** | `StorageMigrate`'s marker (see below). Falls under the `music.` prefix, same as `music.schema.v1` (backup.js's OWN marker) but - unlike that one - is NOT excluded. S-BACKUP-INTEGRATE (M-6 follow-up #1) made this explicit: the version travels WITH the data on purpose (paired with restore replaying `StorageMigrate.run()` - see below), superseding storage-migrate.js's own header note that had suggested excluding it |
| `music.diagram.pref.v1` | diagram-pref.js (`KEY`, `get`/`set`) | `'dots'\|'patterns'` | No - pref | Yes (`music.` prefix) | **SHIPPED 2026-07-06** (S-DIAGRAM-PREF steps 1-2, see D-DIAGRAM-PREF, decisions.md). Additive key, defensive read, default 'dots' - shipped under the existing additive-vs-breaking law above with no `StorageMigrate` registration needed. Set via the `'diagrampref'` Notables prompt or the Settings "Fretboard diagrams" row (play/index.html) |
| `music.romanStyle.v1` | roman-style.js (`KEY`, `get`/`set`) | `'classical'\|'leadsheet'` | No - pref | Yes (`music.` prefix) | Which Roman-numeral convention Compose labels use (D-ROMAN-STYLE). Additive key, defensive read, default 'classical'. Set in Settings > Preferences |
| `music.fretview.v1` | tracks.js (`readFretView`/`writeFretView`, `openStudio` region) | `'window'\|'full'` | No - pref | Yes (`music.` prefix) | **M-EAR wave 1.5 (U13, decisions.md D-EAR-1.5).** Additive key, defensive read/write, default 'window' - the Practice Studio's fretboard-view toggle (windowed pager vs the full 0-14 span). No `StorageMigrate` registration needed, same additive-vs-breaking law as `music.diagram.pref.v1` above |
| `music.tempo.v1` | tracks.js (`readTempo`/`writeTempo`, `openStudio` region) | `'slow'\|'med'\|'fast'` | No - pref | Yes (`music.` prefix) | **M-EAR wave 1.6 (U14, decisions.md D-EAR-1.6).** Additive key, defensive read/write, default `'med'` (104bpm) - the Practice Studio's Slow/Med/Fast scale-audition tempo control (`TEMPO_BPM = {slow:72, med:104, fast:140}`). Default changed from the implicit pre-U14 `'slow'` (72bpm) to `'med'` - the operator's own complaint was that the ONLY available speed was too slow, so the fix ships a faster default alongside the new control. No `StorageMigrate` registration needed, same additive-vs-breaking law as `music.fretview.v1` above |
| `music.competency.v1` | competency.js (`STORAGE_KEY`, `load`/`save`/`recordEvidence`) | `{ [frameworkId]: skill-competency-profile/v1 doc }` | **Yes** - the app's progression tracker | Yes (`music.` prefix) | **M-COMPETENCY (2026-07-11, #243)** - registered here by M-MUSICIAN-PROFILE (2026-09-13), which found the row missing. Levels 0-100 grown from compose evidence toward a target; the app's OWN ladder, not a proficiency claim. Additive key, defensive read, no `StorageMigrate` registration |
| `music.profile.v1` | musician-profile.js (`STORAGE_KEY`, `load`/`save`/`exportJson`/`importJson`) | one `musician-profile/v1` document | **Yes** - the person's lifelong profile | Yes (`music.` prefix) | **M-MUSICIAN-PROFILE (2026-09-13).** The person-owned document: taxonomy, assessments, evidence, goals, plan, participants, provenance, extensions + unknown keys preserved. Written on every bundle export (composed from the app's counters as compose-modality EVIDENCE + the self-report dated by its tap), merged on `profile.json` import. **VNEXT (2026-09-13):** the taxonomy floor adds `musicianship/*` + four transferable `stringed-instrument/*` ids (never observed by the app); assessments may carry `confidence`; `plan` gains `focus` + item `kind`/`deep_link`; the export retires the app's own legacy device-less progression records and folds duplicate routine provenance stamps. All additive - old documents normalize; no migration. Spec: [musician-profile.md](musician-profile.md) |
| `music.device.v1` | musician-profile.js (`DEVICE_KEY`, `deviceId`) | string (`dv_<8 hex>`) | No - device-local stamp | **No** - excluded (backup.js EXCLUDE) | **M-MUSICIAN-PROFILE (2026-09-13, volley 2).** THIS device's id, scoping the app's progression evidence inside profile.json (`ev:app:music:<device>:progression:<fw>`) so two devices' records coexist. Excluded for the same reason as `music.lastBackup.v1`: a restored envelope must not make the destination device impersonate the source |
| `tri.activeKey.v1` | play/triad-inversions.html:565, 584-664 | string (note letter) | No - pref | **Yes** (S-BACKUP-INTEGRATE) | Joined `OWNED_PREFIXES` via M-6 follow-up #3 - was a pre-existing gap this inventory surfaced, not introduced by it |
| `tri.dismissed.v1` | play/triad-inversions.html:566, 588-798 | array | No - dismissal state | **Yes** (S-BACKUP-INTEGRATE) | Same fix as above |
| `tri.firstVisitSeen.v1` | play/triad-inversions.html:567, 589-778 | `'1'` / absent | No - pref | **Yes** (S-BACKUP-INTEGRATE) | Same fix as above |

Every reader in this app is defensive (try/catch -> safe default). `backup.js`'s `OWNED_PREFIXES` (`songbook.`, `roadcase-`, `bt.`, `music.`, `tri.`) governs what backup/restore captures - `tri.` (the `triad-inversions.html` prefix) joined this wave (S-BACKUP-INTEGRATE, M-6 follow-up #3); it was a pre-existing gap this inventory surfaced, not introduced by it.

## SCHEMA_VERSION discipline (the additive-vs-breaking law) [STABLE]

Current SCHEMA_VERSION = 1; MIGRATIONS = {} (backup.js header).

- **ADDITIVE** (new optional field, whole new key): NO bump, NO migration. Old readers ignore it; defensive reads handle absence. (Example: music.notables.v1.)
- **BREAKING** (rename/remove a field a reader depends on, retype, change a value's MEANING, reshape the container): bump SCHEMA_VERSION AND add the matching MIGRATIONS[n] step in the SAME commit.

Why: offline PWA - an old cached build can read data a newer build wrote. Additive is safe both directions; breaking is only safe forward. The .vN suffix on key names guards nothing by itself - the migration runner is the seam.

## Versioned boot migration runner: StorageMigrate [STABLE] (M-6 STORAGE-MIGRATE)

`music/shared/storage-migrate.js` (`window.StorageMigrate`) generalizes the ad-hoc migration pattern already used twice in this app (`songbook.js`'s `loadPerfPrefs()` v1->v2 fallback, `tracks.js`'s `migrateUrls()` `LEGACY_TRACKKEYS` remap - both listed in the inventory above) into ONE registrable seam, so the NEXT breaking storage change is a `register()` call instead of another hand-rolled defensive read.

| Fn | Behavior |
|---|---|
| `register(fromVersion, fn)` | `fn(storageLike)` mutates the LIVE store directly (get/set/removeItem), must be idempotent; registers the migration that brings a device from `fromVersion` to `fromVersion + 1` |
| `run(storageLike)` | Applies every pending migration in order, then stamps `CURRENT`. Returns `{from, to, ran}`. Never throws - fails soft on quota/blocked storage (same discipline as every other reader in this app) |

**Not a replacement for backup.js's SCHEMA_VERSION engine** (previous section) - that engine transforms a `{key:value}` DATA MAP for the whole-snapshot backup/restore path and is scoped to `OWNED_PREFIXES`. `StorageMigrate` is lower-level and broader: its migrations touch the live store directly and are not restricted to any prefix list. They compose - `backup.js`'s `restore()` now routes through `StorageMigrate.run()` too, see [Backup / Restore](#backup--restore-stable) below - they do not compete.

**Fresh install vs pre-runner install.** When `music.schema.version` is absent, `StorageMigrate` distinguishes: no known-prefix key present anywhere -> fresh install, stamp `CURRENT` directly, run nothing. ANY known-prefix key present -> pre-runner install (predates this file), treat as version 0 and run every registered migration up to `CURRENT`. `KNOWN_PREFIXES` is deliberately a superset of `backup.js`'s `OWNED_PREFIXES` (it also includes `tri.`) so a device with only `triad-inversions.html` prefs isn't misclassified as fresh.

**Wired at boot**: ONE `<script src="../shared/storage-migrate.js">` tag in play/index.html, placed first (before `theme.js`'s pre-paint read and every other shared/*.js consumer). The file self-runs `StorageMigrate.run(window.localStorage)` at script-load time in the browser only (guarded, never in Node/tests) - this IS the boot wiring; no inline call was added to index.html.

**Shipped state this wave**: `CURRENT = 1`, zero registered migrations - a behavior-preserving no-op baseline. No existing key changes shape. The value delivered is the rail, not a migration.

**Composition gaps - RESOLVED this wave (S-BACKUP-INTEGRATE, M-6 follow-ups #1/#2/#3):**

1. ~~`music.schema.version` is not yet in backup.js's `EXCLUDE` list~~ - RESOLVED, but not the way this note originally suggested. It stays OUT of `EXCLUDE` deliberately: see "Version-in-envelope: why `music.schema.version` is never excluded" below.
2. ~~`backup.js`'s `restore()` does not call `StorageMigrate.run()` after writing a payload~~ - RESOLVED. `restore()` now replays `StorageMigrate.run(store)` immediately after a successful atomic write (guarded - see below).
3. ~~`tri.*` keys (triad-inversions.html) are outside `backup.js`'s `OWNED_PREFIXES` entirely~~ - RESOLVED. `tri.` joined `OWNED_PREFIXES`; see the inventory table above.

Keep `test/storage-migrate.test.js` green on any change that touches this file or adds a migration.

## Backup / Restore [STABLE]

Settings-driven whole-songbook snapshot (backup.js):

| Fn | Behavior |
|---|---|
| snapshot(store, nowIso) | collect owned keys -> { app:'music', schema, exportedAt, data } |
| validate(payload) | shape check + NEWER-schema refusal (downgrade guard) |
| restore(store, payload) | run pending migrations, write ATOMICALLY (all-or-nothing rollback on quota/throw), then replay `StorageMigrate.run()` |

Keep test/backup.test.js green on any storage-touching change.

### Version-in-envelope: why `music.schema.version` is never excluded [S-BACKUP-INTEGRATE]

`music.schema.version` (`StorageMigrate.VERSION_KEY`) falls under the `music.` prefix like everything else in `OWNED_PREFIXES` and is deliberately left OUT of `EXCLUDE` - the opposite of what storage-migrate.js's own header note (M-6, before this mission) had suggested. The ruling: **version-in-envelope + restore-replays-the-runner is the correct pair**, not two independent fixes to pick from.

Why: a backup must carry the SOURCE device's true `StorageMigrate` version alongside its data, not just the data. If the marker were excluded, restoring an old backup onto a fresh (or different) device would leave THAT device's own pre-existing marker - or none at all - sitting over data that is only as new as the backup's actual schema. `StorageMigrate.run()` would see "already current" (or "fresh install") and silently skip any migration the just-restored data still needs. Keeping the marker in the envelope means restore() writes the TRUE version alongside the data in the same atomic apply, and then `restore()` immediately calls `StorageMigrate.run(store)` so any migration registered since the backup was taken applies right away - rather than waiting for the next full page load (which is when `StorageMigrate`'s own auto-run normally fires). `StorageMigrate.run()` fails soft on its own (quota/blocked storage) and the replay call is additionally guarded (`typeof StorageMigrate !== 'undefined'`), so a migration hiccup can never undo an already-successful restore.

This only matters where `storage-migrate.js` is actually wired: today that is `play/index.html` only. `play/triad-inversions.html` never loads `backup.js` at all, so `restore()` is unreachable there regardless - the guard is defensive, not load-bearing.

## Backup-staleness nudge [D-BACKUP-NUDGE, STABLE]

A one-shot Notables consumer (`'backup'`, the free LOWEST priority slot -
`firstrun` > `whynote` > `roman` > `backup`) proactively surfaces Backup when
an established user is carrying real risk: `Backup.songCount(data)` sums
setlist entries across every instrument; `Backup.backupNudgeState(count,
lastBackupIso, nowMs)` is the pure eligibility/message decision - eligible
once `count >= NUDGE_MIN_SONGS` (3) AND (never backed up OR
`>= NUDGE_STALE_DAYS` (30) since `music.lastBackup.v1`). Both live in
backup.js so they're storage-free and unit-testable (test/backup.test.js).

The DOM wiring (claim the slot, render into `#backupNudgeSlot` - outside every
`.screen` so it shows above whichever tab is active, not just Library - tap
opens Settings) lives entirely in play/index.html's Settings script; it never
touches songbook.js. It auto-RELEASES (not dismiss) the instant
`markBackedUp()` runs, so the banner cannot linger showing stale advice right
after the user acted - only the x button persists a permanent dismissal.

## Routine-save write-truthfulness [D-SAVE-TRUTH, STABLE - completed by NH-12]

songbook.js's routine saves (setlist, composed/custom songs, last-opened song, perform
prefs, song view) are a SEPARATE write path from Backup/Restore above. They share ONE
write seam, `commitWrites(pairs)` (`safeSet(key, value)` is its one-key form), which
applies backup.js's `applyAtomic` pattern: same `/quota|exceed/i` detection, and on a
throw every key the batch already wrote is restored in reverse order, so storage is
never half-written. It returns `false` on failure.

| Path | Kind | On write failure |
|---|---|---|
| `saveCustom` / `saveSet` (via `persistData`) | Data - the user's songs and setlist | Storage keeps the last good value, IN-MEMORY data rolls back to it (`lastGood`), and the user sees `"Couldn't save - storage is full or blocked. Export a backup from Settings."` (err toast, `role="alert"`). No success message, no Undo banner for an edit that did not happen. Compose callers pass `{ quiet: true }` and show the same string in the Compose toast |
| Multi-key edits (fork create, delete, delete-Undo) | Data | `persistData([CUSTOM_KEY, STORE_KEY])` - the song and its setlist slots land together or not at all |
| `saveLast` / `savePerfPrefs` / `saveSongView` (via `savePassive`) | Background setting | Storage keeps the last good value, the session value is kept, and the user is told ONCE per session: `"Couldn't save your settings - storage is full or blocked. Export a backup from Settings."` - never per slider drag, and not at all if a data-save failure was already shown |
| Load-time setlist prune (`saveSet({ passive: true })`) | Housekeeping | Same as background settings |

Why: the app's #1 named fatal-dismissal trigger (docs/plans/analysis-refactor-enhance-20260704.md A1) is a save the user was TOLD succeeded silently vanishing. NH-12 closes the remaining gap: the screen must never show data a reload would lose, and a background setting that will not stick is worth one honest line. See D-SAVE-TRUTH in [decisions.md](../decisions.md).

Known gap: `toggleSet`'s "Added to setlist" toast (songbook.js ~1248, outside this fix's
line-region grant) has the SAME unconditional-success shape as saveProgression did -
queued as a follow-up, same fix pattern.

## Setlist referential integrity [D-SET-INTEGRITY, STABLE]

`roadcase-<profileId>.setlist.v1` is an array of song ids with NO foreign-key
constraint of its own (plain localStorage, no DB) - a dangling entry (an id
that no longer resolves via `songById`/ALLSONGS) is possible any time a
library item is removed without every reference to it being cleaned up in
the same atomic step. Three independent layers close this, all three kept
(belt-and-suspenders, not "pick one" - see D-SET-INTEGRITY in
[decisions.md](../decisions.md) for the full UAT U22 trace):

1. **Delete-heal (mutation time).** `deleteCustomItem` is the ONE call site
   that can remove a library item (a custom song delete, or a fork revert).
   It already pruned/remapped the setlist atomically via `remapSetlist`
   (D-HARDEN era) before this fix; it now ALSO surfaces a TOAST+ACTION undo
   (`showDeleteUndoBanner`) naming whether the setlist shrank ("also removed
   from your setlist" - singular, this app has exactly ONE setlist per
   profile) and restores both the item and its exact setlist position on
   Undo.
2. **Defensive nav (read time, in-session).** `Queue.stepResolvable(dir,
   resolves)` ([shared/queue.js](../../shared/queue.js)) steps past any
   unresolvable id instead of landing on it, so Practice/Stage Prev/Next can
   never fall to the "Choose a song from the Library" empty state mid-set -
   the U22 symptom. A one-shot "N removed song(s) skipped" notice appends to
   the existing position counter when this actually fires.
3. **Load-heal (mount time).** `pruneDanglingSetlist(setlist, resolves)`
   silently drops any surviving dangling id right after `rebuildAll()` in
   mount-init, before the first render - covers a setlist that predates this
   fix, or one restored from an older backup. A defensive READ-TIME pass
   (matches "every reader in this app is defensive" above), deliberately NOT
   a `StorageMigrate` registration - a data-integrity invariant that must
   hold on every load, not a one-time shape migration gated by a version
   number. No `SCHEMA_VERSION`/`music.schema.version` change (purely
   additive; the array's own SHAPE never changes, only its membership).

---

**Anchors verified:** backup.js:20-45 + snapshot/validate/restore, music/CLAUDE.md:24,30, tracks.js ~150 (trackKey) + ~305 (LEGACY_TRACKKEYS), repertoire.js (matchKey, mergeRec, build), notables.js storage key, songbook.js safeSet + saveCustom/saveSet/saveLast/savePerfPrefs/saveSongView + saveProgression (S-SAVE-TRUTH, this mission), backup.js songCount/backupNudgeState + notables.js PRIORITY + play/index.html renderBackupNudge (S-BACKUP-NUDGE, this mission), songbook.js:945-3016 (every roadcase- key), tracks.js:423-449 (bt./trackUrls + migrateUrls/LEGACY_TRACKKEYS), play/index.html:15-20,601,784-786 (pre-paint reads + PROFILE_KEY/ACCENT_KEY/THEME_KEY/LAST_BACKUP_KEY), play/triad-inversions.html:564-572 (tri.* keys), storage-migrate.js (whole file, M-6 STORAGE-MIGRATE), backup.js OWNED_PREFIXES/EXCLUDE/restore() (S-BACKUP-INTEGRATE, this mission - tri. prefix add, music.schema.version deliberately-not-excluded comment, post-restore StorageMigrate.run() replay), test/backup.test.js + test/storage-migrate.test.js (tri.* + version-in-envelope + migration-replay cases, this mission), diagram-pref.js (whole file, S-DIAGRAM-PREF steps 1-2, KEY/get/set), queue.js stepResolvable (S-SET-INTEGRITY, UAT U22), songbook.js deleteCustomItem/showDeleteUndoBanner/pruneDanglingSetlist/navQueue/skipNoticeText (S-SET-INTEGRITY, UAT U22), test/queue.test.js + test/songbook.test.js S-SET-INTEGRITY suites (this mission)
