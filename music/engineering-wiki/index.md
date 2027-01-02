# Music App Engineering Wiki - Index

> Canonical system documentation. Contract + read order: [AGENTS.md](AGENTS.md). Decision registry: [decisions.md](decisions.md). Rendered handoff docs: [generated/](generated/).

## theory-engine/ - the credibility core

| Page | Owns |
|---|---|
| [architecture.md](theory-engine/architecture.md) | Pitch-class core vs spelling-as-display; the 3 name-emitting surfaces; interval SSOT (`Circle.MODE_STEPS`) |
| [note-spelling.md](theory-engine/note-spelling.md) | Active key-aware display policy; token-vs-display split; retired FORK-4 history; professor golden traps |
| [harmonization.md](theory-engine/harmonization.md) | Diatonic triads; roman-numeral hybrid convention; suggestion engine; `chordInKey` |
| [solo-scales.md](theory-engine/solo-scales.md) | The SOLO layer: mode scales + pentatonic major/minor + blues; blue-note spelling under both regimes; the solo-vs-harmonization boundary |
| [theory-verification.md](theory-engine/theory-verification.md) | The 1008-check canon, audit lineage, professor verdict, scales-canon additions |

## ux-philosophy/ - why the app feels the way it does

| Page | Owns |
|---|---|
| [design-principles.md](ux-philosophy/design-principles.md) | One-screen-above-the-fold; instrument-in-hands grip model; theory-authority trust chain; soul + anti-vision |
| [personas.md](ux-philosophy/personas.md) | Audit archetypes (P1-P5, JTBD, dismissal triggers, journey matrix) + the S-COMPOSE-CALM goalpost-persona registry (P1-P7 runnable fixtures, own numbering) |
| [interaction-safety.md](ux-philosophy/interaction-safety.md) | Destructive-guard taxonomy; scroll-rail rule; wireTap; undo contract; notables one-shot pattern |
| [systems/onboarding-guidance.md](systems/onboarding-guidance.md) | Welcome tour (guards, ?welcome=1 replay), calm guidance (no inline asks, one tip/session), header tab pill + purpose line |
| [systems/compose-jam-first.md](systems/compose-jam-first.md) | B+ Compose shape: pure jam surface, canvas doors, progression-first save, transaction tray, adaptive landing |
| [systems/songs-surface-merge.md](systems/songs-surface-merge.md) | **PROPOSED** - phase 1 Songs merge (All\|Setlist segmented), phase 2 Progressions/Compose split; migration, blast radius, goalposts |
| [ux-philosophy/four-verbs-four-surfaces.md](ux-philosophy/four-verbs-four-surfaces.md) | **PROPOSED** - the surface model: four verbs, four surfaces, one currency (the progression strip); naming rules; read before adding any tab or mode |
| [expertise-adaptive-display.md](ux-philosophy/expertise-adaptive-display.md) | Dots vs clean patterns; hand-position/fingering guidance; muscle-memory framing; S-DIAGRAM-PREF spec home |
| [ui-primitives.md](ux-philosophy/ui-primitives.md) | TOAST vs NOTABLE vs MODAL vs CHIP/TOKEN taxonomy; toast.js primitive (S-TOAST/U9 fix); candidate toast placements |

## systems/ - how it runs

| Page | Owns |
|---|---|
| [runtime-architecture.md](systems/runtime-architecture.md) | Static no-build PWA; module map; classic-script load order; browser/Node duality |
| [data-model.md](systems/data-model.md) | songs.json / tracks.json shapes; localStorage namespaces; SCHEMA_VERSION seam |
| [offline-pwa.md](systems/offline-pwa.md) | SW CORE precache; CACHE-bump discipline; offline degrades |
| [instrument-profiles.md](systems/instrument-profiles.md) | Pack contract; enharmonic shape lookup; HGT/HSR shape families; triad-inversions deep link |
| [practice-studio.md](systems/practice-studio.md) | The Studio overlay: solo panel, position walk, buildWhy circle, curation loop, Compose bridge |
| [compose-key-system.md](systems/compose-key-system.md) | songKey SSOT; transpose==key; mode-change re-harmonizes; In-key/All picker |
| [layout-tokens.md](systems/layout-tokens.md) | Chord-tile/diagram geometry SSOT (`--tile-min`/`--dg-canvas-w`/`--tile-gap`/`--prog-tile-min`); the U5/#96 overlap bug class; `scripts/layout-check.py` regression suite |
| [musician-profile.md](systems/musician-profile.md) | The person-owned `musician-profile/v1` (profile.json) + the minimum participation contract; competency vs assessment vs evidence (unassessed explicit everywhere, confidence, history); global musicianship apart from instrument proficiency (the open taxonomy floor); evidence provenance + modality; the coach contract (startup, guided interview, music-first coaching, continuous management); the learning plan + deep-link boundary; Settings > Musician profile; bundle/import round trip; future lifelong-profile direction |
| [tuner.md](systems/tuner.md) | Guided Tune loop (TuneFlow), the two detectors (free vs known-target), drone cancellation, the runway/progress-row UI contract, the `Tuner._sim` test hook |
| [practice-drills.md](systems/practice-drills.md) | The Practice tab (4th): Find the note / Find the chord / Hear the mode / Hear the change / Build it; what the mic can and cannot know (`NoteListener`), one mic owner, repeat-the-misses engine, `music.practice.v1`, the `Practice._sim` + `fakeMic` test seams. NOT the Studio |
| [song-recipes.md](systems/song-recipes.md) | Write a song: styles, default key and tempo, suggested sections that fit, section tools, the band playing your own song |
| [songs-home.md](systems/songs-home.md) | What Songs opens on with the band on: play an original, write your own, your songs, YouTube playlist |
| [song-board.md](systems/song-board.md) | The song view in Compose: Board on phones, Timeline on laptops. Drag, edit while it plays, undo, a saved song saving itself |
| [built-in-band.md](systems/built-in-band.md) | The built-in band: 50 backing tracks played from real recordings, offline after one download, the Settings switch, Studio panel, stations, `?band=1` links |
| [desktop-layout.md](systems/desktop-layout.md) | Laptops + tablets: list, song, video, scale + chords, tuner on one screen; the `.desk` gate, the docked player, quiet opens, shortcuts |
| [theme-tokens.md](systems/theme-tokens.md) | Light/dark token values + the `music.theme.v1` boot mechanism; the copy-don't-invent rule for any surface outside `music/` (artifact packs, case studies) |

## workflows/ - how we work on it

| Page | Owns |
|---|---|
| [dev-verify-ship.md](workflows/dev-verify-ship.md) | Surface-aware verification bar; /ship; githack preview policy; CI map |
| [testing.md](workflows/testing.md) | Suite map; run-all; canon; localStorage reset helper; what green gates |
| [data-curation.md](workflows/data-curation.md) | /song flow; songs.json editing rules; track curation; phone->laptop merge |
| [roadmap-missions.md](workflows/roadmap-missions.md) | Tutor phases; mission/sprint record; wave-2 deferrals; backlog register |
| [branch-prototypes.md](workflows/branch-prototypes.md) | Feel-variant loop: one branch per variant, `?tunerdemo=1`-style demo flags, githack links as the deliverable, pick by thumb, delete the rest |
| [render-verification-traps.md](workflows/render-verification-traps.md) | How a render check lies: zero-box rects, display-vs-box, sticky binding the wrong scrollport, selectors that never match; the width x font-scale matrix rationale; prove-the-gate-red discipline |

## Routing table - "which page owns X"

| X | Page |
|---|---|
| Why does F major show A#? | theory-engine/note-spelling.md |
| Add/modify a scale | theory-engine/solo-scales.md (+ theory-verification for canon) |
| Roman numeral looks wrong | theory-engine/harmonization.md |
| Tuner reads wrong / the drone fools the needle / guided loop order | systems/tuner.md |
| Practice tab / a drill marks a note wrong or right unfairly / the mic stays on / which items come back / "Still mixing up" | systems/practice-drills.md |
| The first screen / Home / the big Play button / where the tour ends / `#homeTop` | systems/songs-home.md |
| The song view / drag a chord or section / Undo in Compose / `body.songview` / `lens` | systems/song-board.md |
| The wand / Finish the song / Write a song / a suggestion in the wrong key / Play song / bars per chord / `builderRecipe.v1` | systems/song-recipes.md |
| Built-in band / a band song sounds wrong, will not stop or is missing / `?band=1` / `music.band.v1` / band-pack, sample licenses | systems/built-in-band.md |
| Anything on a laptop or tablet / the wide layout / a keyboard shortcut / `.desk` | systems/desktop-layout.md |
| Compare two or three FEELS of a feature on the phone | workflows/branch-prototypes.md |
| A destructive control / undo | ux-philosophy/interaction-safety.md |
| One-shot hint/banner | ux-philosophy/interaction-safety.md (notables) |
| A toast / transient feedback / which UI primitive to use | ux-philosophy/ui-primitives.md |
| Chord diagram / fretboard rendering | systems/instrument-profiles.md |
| Studio / solo panel / backing tracks | systems/practice-studio.md |
| Key picker / transpose behavior | systems/compose-key-system.md |
| localStorage / backup / migration | systems/data-model.md |
| Settings > Musician profile / profile.json / the agent bundle / AGENTS.md / capabilities.json / what a coach may write | systems/musician-profile.md |
| "Is this competency a beginner or unassessed?" / a level for something the app never observed / `level: null` in a SKILL.md | systems/musician-profile.md |
| Musicianship vs instrument proficiency / adding a competency the app does not know / a coach's interview or plan / an assessment's confidence | systems/musician-profile.md |
| SW cache / offline | systems/offline-pwa.md |
| A render check passed but it still looks wrong | workflows/render-verification-traps.md |
| Chord tiles overlapping / diagram spilling past its cell | systems/layout-tokens.md |
| How to verify before shipping | workflows/dev-verify-ship.md |
| What is planned / deferred | workflows/roadmap-missions.md |

| [ux-philosophy/component-conventions.md](ux-philosophy/component-conventions.md) | Design-system conventions + tokens |
| [systems/ssot-registry.md](systems/ssot-registry.md) | SSOT registry + consistency law |
