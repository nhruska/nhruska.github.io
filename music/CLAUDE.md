# CLAUDE.md — the Music app (`music/`)

> Music-app-specific guidance. The repo-root [CLAUDE.md](../CLAUDE.md) owns the app-wide working agreement (who-owns-what, output rules, `/ship`, surface-aware context) for the whole `nhruska.github.io` site; this file owns everything specific to the Music app under `music/`.

**Wiki-first:** [engineering-wiki/](engineering-wiki/AGENTS.md) is CANONICAL for system knowledge - read it before re-deriving from raw sources.

A self-contained **static** slice of the GitHub Pages site, served from `main`. **No build step**; classic `<script>` tags; vanilla JS. Live app: [nhruska.github.io/music/play/](https://nhruska.github.io/music/play/).

## Layout
- `music/index.html` — the Music launcher (cards → the app).
- `music/play/` — the app shell (the real product). Bottom tabs: Songs / Compose / Tune / Practice. Opens on a **"Play now" hero**, not a cold list.
- `music/shared/` — the shared, instrument-agnostic runtime:
  - `songbook.js` — the engine (`Songbook.mount(opts)`; full contract in its header).
  - `nav-history.js` — the browser/Android back-button back-stack (`window.NavHistory`; overlays + screen/tab history register close fns).
  - `tracks.js` — the merged Repertoire, backing-track Studio, curation queue.
  - `repertoire.js` / `repertoire-form.js` — the unified song+track model + the Add/Edit form.
  - `tuner.js` — mic autocorrelation tuner + reference tones.
  - `practice.js` + `practice-engine.js` / `practice-theory.js` / `note-listener.js` / `practice.css` — the Practice tab's five drills (in code the tab is `drill`; `practice` is the song view). Read [engineering-wiki/systems/practice-drills.md](engineering-wiki/systems/practice-drills.md) first.
  - `context-hints.js` — the one-line hint on the song view, the Studio and Compose (copy per guidance level + the `.ctxHint` button).
  - `band-ui.js` + `band-presets.js` / `band-score.js` / `band-guide.js` / `band-voices.js` / `band-engine.js` / `band.css` — the built-in band (generated backing tracks, Settings switch, off by default). Never edit a shipped recipe row. Read [engineering-wiki/systems/built-in-band.md](engineering-wiki/systems/built-in-band.md).
  - `song-recipes.js` — styles, default key/tempo, song form and section chords behind Compose's Write a song. Pure. Read [engineering-wiki/systems/song-recipes.md](engineering-wiki/systems/song-recipes.md).
  - `desk.js` + `desk.css` — the laptop and tablet layout (everything on one screen). Phones never get its `.desk` class. Read [engineering-wiki/systems/desktop-layout.md](engineering-wiki/systems/desktop-layout.md) first.
  - `diagram.js`, `audio.js`, `key-explorer.js` — chord diagrams, strum/tone audio, scale/key theory.
  - `songbook.css` / `tracks.css` / `repertoire-form.css` — the theme + every component.
  - `profiles/` + `manifest.json` — per-instrument string/chord data.
  - `songs.json` — the song catalog; `candidates.js` — pre-researched YouTube suggestions for the curation queue.
- `music/sw.js` — the service worker (offline + installable PWA).
- `music/dev/` — `export-data.html` (phone: dump localStorage curation to JSON) + `merge-localstorage.js` (laptop: fold it back into `songs.json`/`tracks.json`).

## Conventions that bite if ignored
- **`songs.json` shape:** `{ t, a, y, d, seq[], sheet[[section, line]…], jam? }`. `d` is a decade chip (`60s`…`10s`) matching year `y`. Chord tokens (in `seq` and `[..]` tags) must match `^[A-G][#b]?…` and reflect the real key. `"jam": true` flags a **Play-now jam-starter**; without flags, jam-starters fall back to fewest-chord songs. After editing, validate: `JSON.parse` + every `seq` chord splits cleanly.
- **Tuner trust:** the needle is smoothed in JS — clarity gate → median → note-name hysteresis → dropout hold. **Keep the red/amber/green status colours fixed**; do NOT tie them to the accent theme. Pitch feedback must stay unambiguous.
- **Accent theming:** the chooser sets `--accent` / `--accent-dim` / `--accent-deep` on `:root`, persisted in `localStorage` (`music.accent.v1`). Things that should re-skin use those vars; tuner status colours don't.
- **`<button>` text doesn't inherit colour** — button-based cards need an explicit `color` or text falls back to system black on the dark theme.
- **Keep diffs surgical** — when scripting edits to `songs.json`, only the intended lines should change (write back with the same 2-space formatting).
- **Note spelling is KEY-AWARE (regime B, 2026-07-10 - FORK-4 retired).** Inside a stated key, note/chord NAMES spell by function (letter-per-degree from `Circle.preferredTonicName`): the bVII of C reads `Bb`, never `A#`, and the name always agrees with the degree label. **Chord TOKENS stay canonical-sharp** (storage, voicing packs, audio, suggestions) - only DISPLAY respells, via `dispChord`/`dispChordName`/`packDiagram(token, size, displayName)`. Keyless contexts (tuner, All-browse) stay sharp. Flat INPUT still normalizes for identity. A label under `text-transform:uppercase` must not uppercase an accidental letter (`.bt-st-notes` opts out). Full contract + the enforced professor traps: [engineering-wiki/theory-engine/note-spelling.md](engineering-wiki/theory-engine/note-spelling.md).
- **Stored-data changes go through `shared/backup.js`.** localStorage keys are namespaced (`songbook.` / `bt.` / `music.`) and every reader is defensive (try/catch -> safe default), so ADDITIVE changes (a new optional field, a whole new key) need nothing. A BREAKING change - rename/remove a field a reader depends on, retype a value, change a value's *meaning* while keeping its shape, or reshape the container - MUST bump `SCHEMA_VERSION` in `backup.js` AND add the matching `MIGRATIONS[n]` step in the SAME commit. Why it matters: this is an offline PWA, so an old cached build can read data a newer build wrote - additive is safe in both directions, breaking is only safe forward. Backup/Restore stamps and honors that version, so a backup from an older build restores cleanly into a newer one. The `.vN` suffix on a key name guards nothing by itself - the runner is the seam. Keep `test/backup.test.js` green.
- **SW cache version is part of the change, not a follow-up.** Whenever you touch ANY file listed in `music/sw.js` `CORE` (any profile, `songbook.js`, `tracks.js`, `nav-history.js`, `diagram.js`, `tuner.js`, `audio.js`, `songs.json`, the CSS, etc.), bump `CACHE = 'music-vN'` in the SAME commit. Skipping the bump means returning users keep the cached old asset until they manually clear it. Cheap to do; invisible-until-it-isn't to skip. **The bump is a PAIR since M-SETTINGS-CLARITY:** also refresh `shared/build-stamp.js` (`VERSION` = the new CACHE string, `UPDATED_ISO` = now, UTC) in the same commit - `scripts/check-cache-bump.sh` fails on a stamp-less bump or a VERSION/CACHE drift, and `test/build-stamp.test.js` fails the suite on drift too. **And the version is PER ASSET-CHANGING COMMIT, not per PR (S-SW-PER-COMMIT, 2026-07-24):** the first asset-changing commit on a PR uses `music-v<PR#>`, and every LATER one appends a counter - `music-v306-2`, `-3`. Holding one version across a PR's follow-up commits is what makes a fix read as 'not working' on the phone: the device installed the preview at the first build, the cache key never changed, so the service worker kept serving that first build. PR #306 cost two UAT rounds to exactly this (the operator heard the original audio cutoff while the fixes sat undelivered). `check-cache-bump.sh` now FAILS when the newest asset-changing commit reuses a version an earlier commit already shipped, and WARNS on a historical reuse a later bump already superseded. **The build stamp in Settings is the verify handle** - read it on the device before judging a fix; if it does not match the version the PR comment names, you are looking at a cached older build. **Version = the PR number (operator directive 2026-07-20):** set `CACHE`/`VERSION` to `music-v<PR-number>` so the deployed build maps 1:1 to its PR (`v288` on the live site == PR #288 - a clean audit trail). Set it right after the PR is created (the number is known then); a same-branch follow-up push keeps that number. This also removes the old rebase re-bump dance: two open PRs never collide (PR numbers are unique) and the later PR's number is already higher, so whichever merges second needs no cache re-number - just rebase and resolve the pair to its own PR number.
- **ALL CSS is external (operator directive 2026-07-19).** App markup carries NO inline `<style>` blocks and no `style=` attributes - every rule lives in the shared stylesheets (`songbook.css` / `tracks.css` / `repertoire-form.css`). The one exception: `style="display:none"` INITIAL-state attributes that JS toggles via `el.style.display` (converting those breaks the toggle contract). Throwaway prototype artifacts under `docs/artifacts/` are exempt (not app source).
- **One screen, above the fold (always preferred).** Maximize what's usable without scrolling on a phone: keep the header minimal, cut redundant controls, size content to the viewport (`100dvh`, orientation-aware grids). Before adding UI, ask "does this push the primary action below the fold?" — if yes, reclaim space first. Portrait and landscape each get a layout that fills the screen.
- **Test the real box.** Prefer live Playwright against the served app (the box OOMs on full e2e suites — run ONE scenario at a time, commit first). Node unit tests via `node test/run-all.js` must stay green. **Usage flows are committed declarative scenarios** in [test/pw/](../test/pw/README.md) (pw-replay JSON + runner) — run one on demand (`python3 test/pw/run-scenario.py test/pw/scenarios/<name>.json`) instead of hand-scripting Playwright; add new flows as scenario JSON, new step verbs to the runner.
- **Self-verify with one command: `python3 scripts/verify.py run`** (`--changed` default, `--feature <id>`, `--all`) - boots the site on a worktree port, runs the unit suite + cache-bump gate + each touched feature's checks/scenarios/probes from [.verify/manifest.json](../.verify/manifest.json), prints one JSON verdict (exit 0 pass / 1 fail / 2 config). `scripts/verify.py` is vendored - never edit it.

## Preview links & review (githack)

When a change needs review or phone-testing, **surface a githack preview link** — reviewable on a phone over https (the mic tuner needs https), no merge needed. Two forms:

| Form | URL shape | When |
|---|---|---|
| **Commit (SHA) - the per-push UAT link (DEFAULT since 2026-09-12)** | `https://raw.githack.com/nhruska/nhruska.github.io/<full-sha>/music/play/` | **Every push the operator is asked to test gets its commit link, labeled with the build version** (`v348-5`). The path changes with every push, so githack has nothing cached to serve stale, and the link names exactly the build under test - the stamp in Settings must match it. Expires after merge. |
| **Branch** | `https://raw.githack.com/nhruska/nhruska.github.io/<branch>/music/play/` | The PR-preview bot's evergreen comment only. githack serves the branch path from its CDN cache and refreshes on its own clock: measured 2026-09-12, a pull-to-refresh 12 minutes after a push still showed the previous build (v348-4 for a v348-5 push). Fine as a "latest, eventually" bookmark, wrong as the link for "test THIS push". Slashed branch names (`claude/music-...`) DO resolve on githack. |

Rules of thumb:
- **Default to the commit link for anything the operator is asked to test now**; the branch link is the bot's bookmark, never the handle for a specific push.
- Always **curl-verify** the link is `200` before handing it over, and make it a live tappable markdown link (per the global tappable-links discipline). When the user is on their phone, also send it via the telegram surface.
- `.github/workflows/pr-preview.yml` posts these automatically on every PR (per-instrument tuning links + labelled Commit / Branch / Deployed links). The per-instrument links default to the **branch** form; the **Commit** labelled link is there for isolated testing.
- **Merged work:** link the DEPLOYED GitHub Pages URL (https://nhruska.github.io/music/play/) - never a githack link. Commit-pinned githack URLs 404 after merge (branch deleted - commit garbage-collected); branch-level githack URLs die with the branch too.
- **Open PR:** each push's UAT message carries that push's commit link + version; the branch-level link lives in the bot comment for "whatever is latest".
- **Commit-pinned githack links** expire after merge - label them so, and never put one in a durable place (a wiki page, a QUEUE row, a session file). A chat message or a PR push comment is the right home; they are per-push by nature.
- **The app's "must be served over http(s)" boot banner** also fires on a dead-commit 404 (any manifest fetch failure) - if a preview link shows it, suspect an expired commit link first, not a serving-scheme problem.

## CI
- `.github/workflows/tests.yml` runs `node test/run-all.js` (the node unit suite) on PRs.
- `.github/workflows/pr-preview.yml` posts the githack preview comment.
- No other CI gates merging; it's a personal static site.

## Element Consistency Law (operator directive 2026-07-04, standing)

Every UI element class has ONE primitive; every view COMPOSES primitives; two different meanings never share one look; UAT consistency findings are fixed at the PRIMITIVE, never the instance; divergence is a lint failure. Canonical: [engineering-wiki/systems/ssot-registry.md](engineering-wiki/systems/ssot-registry.md) (the law + registry) + [engineering-wiki/ux-philosophy/component-conventions.md](engineering-wiki/ux-philosophy/component-conventions.md) (the conventions).
