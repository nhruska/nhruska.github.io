# Built-in band - fifty backing tracks with no video and no network

> Settings has a **Built-in band** switch, off by default. On, it adds fifty
> original songs to Songs (a **Band** segment with five stations, and the end
> of All). Each opens in the Practice Studio, plays as drums, bass, keys and
> guitar made on the phone, and shows the chord, the next chord and a note to
> land on. Not the YouTube tracks: those are [practice-studio.md](practice-studio.md).

[Index](../index.md) > systems > built-in-band

`[ACTIVE since 2027-01-01]` - shipped in PR #402.

## Modules

| File | Owns | DOM? |
|---|---|---|
| `music/shared/band-presets.js` (`BandPresets`) | The 50 recipes and 5 stations. Data only | no |
| `music/shared/band-score.js` (`BandScore`) | `resolve` a recipe into timed charts, `compile` one section into notes | no |
| `music/shared/band-guide.js` (`BandGuide`) | The scale for a section and the landing note | no |
| `music/shared/band-voices.js` (`BandVoices`) | Each instrument as math, one note to samples | no |
| `music/shared/band-engine.js` (`BandEngine`) | `transport` (the clock, cue, loop, finish) and `sink` (Web Audio) | no |
| `music/shared/band-ui.js` (`BandUI`) | The switch, the song records, the links, the Studio panel | yes |
| `music/shared/band.css` | The panel (`.bd*`) and station strip (`.bandBar`) | - |

tracks.js stays the one playback owner. It calls `BandUI.wire()` when a band
song opens and `stopBand()` before anything else may sound.

## Rules [STABLE]

- **A recipe row never changes.** A person may have it in a setlist, and the
  same recipe and seed must always play the same notes. Add rows, never edit.
- **Mute is a volume, never an arrangement change.** Random numbers are seeded
  per lane, so turning the drums off leaves the other parts note for note.
- **Time is integer ticks** (480 a quarter). Never rebuild rhythm from a
  song's deduplicated `seq`.
- **Sound and screen read one clock.** Notes are scheduled ahead on the audio
  clock and the panel reads `position()` from it. Timers only wake the loop.
- **Notes handed over are never taken back.** They go out 0.35 s early. A cue,
  Loop, End or tempo change rewrites what follows them, so nothing doubles.
- **One audio context for the page**, suspended while the band is not playing,
  so it never holds audio focus.
- **Every `play()` has a generation.** A late answer from an old one is
  ignored, so skipping quickly cannot leave a second band playing.
- **`end` fires once**, at the end of the song, never between sections.
- **Spelling follows the key.** Tokens are canonical-sharp (`A#m9`), `name` is
  the display spelling (`Bbm9`), `shape` is the 7th chord the packs can draw.

## What the person controls

| Control | What it does |
|---|---|
| Section (A, B, C) | Playing: a cue, so that section comes next. Paused: jumps there |
| Loop | Stays in this section |
| Mix | Lanes on or off, length (Short, Song, Jam: starts the song over), End, tempo |
| Bar: next, shuffle, x | The same transport the YouTube tracks use |

The solo scale follows the section until the person picks one. It changes only
when at least two chords fight the home scale and another scale on the same
tonic fixes at least two notes (`BandGuide.sectionMode`).

A hidden page pauses the band. The next tap on Play starts from the top of that bar.

## Which primitive draws what [STABLE]

The sounds and recipes came from outside this repo. Nothing on screen did: every control is an existing class from [component-conventions.md](../ux-philosophy/component-conventions.md), and `band.css` only lays them out. `test/band-css-lint.test.js` fails on a colour or radius literal, a button that is not a shared primitive, or a rule that repaints one.

| On screen | Primitive |
|---|---|
| Band segment | `.modeSwitch.songsSeg` |
| Stations | `.chips` in `.chipScrollWrap` (the scroll chevrons come with it) |
| Shuffle | `.iconBtn` with the player's own shuffle glyph (`Tracks.ICON_SHUFFLE`) |
| Chord now and next | Space Mono, as every chord name |
| Sections, Loop, Mix, End | `.chip` |
| Players | `.chips` (outline when on) |
| Length, tempo | `.modeSwitch` beside `.transposeChip`, the song view's own row |
| Settings switch | `.themeSeg` / `.thSeg` |

## Switch, records and storage

- `music.band.v1` is `'1'` or absent. Key row: [data-model.md](data-model.md).
- A song is a songs.json-shaped record plus `band: 'band:<slug>'`. It is never
  written to storage. A setlist stores the id, and `BandUI.song(id)` answers
  with the switch off too, so a setlist never loses a song.
- Band songs never merge with a catalog track in `Repertoire.build`.
- They list in Band and at the end of All. Jams stays the video list, and its
  Next never leads to a band song. With the switch on, a band song still playing
  while Jams is open is followed by another band song.
- There is no Edit on a band song: a copy would lose its band.
- Turning the switch off while the band plays closes the player.

## Links

`?band=1` turns the band on for that visit and stores nothing. Every value is
checked against a fixed list, and an unknown one is ignored. On a first visit the
link opens when the welcome closes, like a jam link (`openBandLink`).

| Query | Opens |
|---|---|
| `?band=1&station=late-night` | That station |
| `?band=1&preset=band:signal-alley` | The song, cued and silent |
| `...&section=B&occurrence=1&action=practice` | The same, at B with Loop on. `occurrence` counts from 1 |

A link that also carries `jam` or `yt` is a jam link, and the band ignores it.

## Not built

Transposing inside the panel, new takes of a song, and recorded instruments.
Your own songs: [song-recipes.md](song-recipes.md).

## Verification

| What | Where |
|---|---|
| Recipes, timing, harmony, seeds, clock, cues, sounds | `test/band-engine.test.js` |
| Switch, records, links, one-player wiring | `test/band-ui.test.js` |
| Off by default, play with the network off, cue, mix, YouTube takes over, links | `test/pw/scenarios/band-play.json` |

How it sounds on a real phone is a listening check. No test covers it.

## Related

- [practice-studio.md](practice-studio.md) - the host screen and the player bar
- [offline-pwa.md](offline-pwa.md) - why the files are in CORE
- [desktop-layout.md](desktop-layout.md) - where the panel sits on a laptop
