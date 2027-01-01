# Built-in band - fifty backing tracks with no video and no network

> Settings has a **Built-in band** switch, off by default. On, it adds fifty
> original songs to Songs (a **Band** segment with five stations, and the end
> of All). Each opens in the Practice Studio, plays as drums, bass, keys and
> guitar from real recordings, and shows the chord, the next chord and a note to
> land on. Not the YouTube tracks: those are [practice-studio.md](practice-studio.md).

[Index](../index.md) > systems > built-in-band

`[ACTIVE since 2027-01-01]` - shipped in PR #402.

## Modules

| File | Owns | DOM? |
|---|---|---|
| `music/shared/band-presets.js` (`BandPresets`) | The 50 recipes and 5 stations. Data only | no |
| `music/shared/band-score.js` (`BandScore`) | `resolve` a recipe into timed charts, `plan` the sections, `blocks` (what the recorded players are asked for), `compile` (notes for the simple band) | no |
| `music/shared/band-players.js` (`BandPlayers`) | The recorded band: the Band Library v4 engine. Chord phrases, arrangements, and one section rendered to stereo per player | no |
| `music/shared/band-pack.js` (`BandPack`) | Downloads, checks, keeps and decodes the recordings | no |
| `music/shared/band-worker.js` | Renders off the main thread | worker |
| `music/shared/band-recorder.js` (`BandRecorder`) | The recorded `sink`: asks the worker, holds the audio, plays it through the master curve | no |
| `music/shared/band-pack/v1/` | `samples.bin`, `index.json`, `manifest.json`, `CREDITS.txt`, `RELEASE.txt` | - |
| `music/shared/band-guide.js` (`BandGuide`) | The scale for a section, the landing note, borrowed notes, and how each is spelled | no |
| `music/shared/band-voices.js` (`BandVoices`) | The simple band: each instrument as math, one note to samples | no |
| `music/shared/band-engine.js` (`BandEngine`) | `transport` (the clock, cue, loop, finish, sound) and the simple `sink` | no |
| `music/shared/band-ui.js` (`BandUI`) | The switch, the song records, the links, the Studio panel | yes |
| `music/shared/band-neck.js` (`BandNeck`) | The full-screen fretboard you play along on | yes |
| `music/shared/band.css` | The panel (`.bd*`), station strip (`.bandBar`) and fretboard (`.nk*`) | - |

tracks.js stays the one playback owner. It calls `BandUI.wire()` when a band
song opens and `stopBand()` before anything else may sound.

## Two sounds, one clock

| | Recorded (default) | Simple |
|---|---|---|
| Played by | `band-players.js`, from 253 recordings | `band-voices.js`, math |
| Needs | One 12 MB download | Nothing |
| The sink gets | One bar at a time of a rendered block | One note at a time |
| Used when | Always, unless | Picked in Mix. Never put in by the app |

The transport asks for blocks ahead (`sink.want`), never more than three, and hands
over a bar only when its audio exists. A change (tempo, bass, style, take, cue) makes
new blocks and `settleBar` swaps them in at the next bar line that is ready. Nothing
ready: the clock waits with the sound, so chart and band never part. A render that
fails is tried three times, then the status is `error` and the panel says the
instruments did not load. **Nothing synthetic is ever played in their place.** Play
goes on from the same bar. A cue nobody had
time to render plays the planned section and stays asked for.

## The recorded players are a port, not a rewrite [STABLE]

`band-players.js` is the Band Library v4 engine in this app's style. Its note choices,
velocities, timing and mix are the musical reference the operator approved.

- **Never tune it by ear or tidy it.** `test/fixtures/band-notes.json` pins every note
  of all 50 songs (732 sections), written from a note-by-note match with the original.
  `test/fixtures/band-audio.json` pins the audio of 20 sections, bit for bit, as the
  original renderer plays this bank. Neither file is ever regenerated from the app.
- **The random number calls are the arrangement.** One call more, or in another order,
  changes every note after it.
- The bundled songs are credited to Nikolaus Hruska (`ARTIST`). A person's own song never is.
- A written song goes to the same players (`BandUI.own`). Sections over 12 bars are cut into blocks.

## The recordings

`node music/dev/build-band-pack.js <bank folder> <out>` copies the checked bank's bytes
into the pack, undecoded. It refuses a license outside CC0-1.0, CC-BY-3.0 and MIT.

- **Every sound names its source, license and sha256** in `manifest.json`.
  `test/band-pack.test.js` checks each one against the shipped bytes.
- **The bank this band was first built on was partly GPL-2 and never ships.** All 147 of
  those sounds were made again from FluidR3 GM (MIT). Songs use 29 of them: cross-stick,
  pedal hi-hat, tom, crash, ride, shaker, picked bass, banjo, nylon guitar. Close to the
  original, not identical.
- **Changed recordings get a new folder** (`v2`) and a new `BANK` in band-pack.js. `BANK`
  is the sha256 a download must have, and it names the cache.
- The pack is not in CORE: it downloads when the band is switched on or first played, into
  its own cache (`band-pack-<BANK>`) that an app update leaves alone.
- The piano is CC BY 3.0. Someone who publishes a recording with it owes a credit. Settings has Copy the piano credit (the line from `RELEASE.txt`) and links `CREDITS.txt`, both in CORE.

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
| Mix, Build and Break | The next section gets bigger, or strips back |
| Mix, New take | Same chords, new performance, from the next bar |
| Mix, Style, Arrangement, Bass, Keys, Timing, Energy | Who plays and how. Kept until the song is closed |
| Mix, Recorded or Simple | Which band. Remembered (`music.bandsound.v1`) |
| Bar: next, shuffle, x | The same transport the YouTube tracks use |

The solo scale follows the section until the person picks one. It changes only
when at least two chords fight the home scale and another scale on the same
tonic fixes at least two notes (`BandGuide.sectionMode`).

## What the panel teaches

| Shown | Rule |
|---|---|
| Roman numeral beside each chord | `Circle.romanFor` against the song's tonic |
| "C down to B, 3rd of G13. Hold F." | `BandGuide.landing`: the smallest move between the notes that name the two chords, and a note they share |
| "Bb here, not B." | `BandGuide.borrowed`: a chord note the section's scale lacks. The scale itself stays |
| A ring on the neck | The landing note, drawn even when it is outside the scale (`.kx-next`) |

- **A note is named from its chord**, by letter: the 3rd of D7 is F#, never Gb. A double
  accidental falls back to the plain name. The neck takes its out-of-scale names from the same place.
- Nothing to say (a repeated chord, the end) leaves the line empty. It never moves the page.
- A screen reader hears the section name once a section, not every chord.

## The playable fretboard

**Play along** in a band song's Studio opens `BandNeck` over the whole screen: eight frets,
every string, played by touch with the band's own recordings. Strings (ukulele, guitar,
bass) and sound are picked apart, so a ukulele can sound like a banjo.

- **It owns no song.** It reads `BandUI.now()` and follows into the next song. Back closes
  the neck only, and the band plays on.
- **Its own audio context**, set for the shortest delay. A touch sounds at once unless Snap
  to the beat is on (then on the next sixteenth). No recording, no sound: nothing is made up.
- **Strings behave.** One note per string. Slide along it (7 frets at most), hold then pull
  to bend (2 frets), rock for vibrato, touch a second fret to hammer on, lift it to pull off.
  Piano takes none of these.
- **Dots mean what the Studio's mean** ([legend.js](../../shared/legend.js)), plus a small mark on
  the note that gives the mode its sound. Only notes that fit is a guide, and off it plays every fret.
- **Scale:** home (default), each chord's own, home five notes, the seven modes of the same
  notes, or three five-note shapes. A landing outside a five-note shape is not asked for.
- **Practice changes** scores a landing: play the note that moves, then the ringed one, from
  80 ms before the change to one beat after. Save practice notes writes the last 512 as a file. They are kept until the page closes.
  If the instrument did not load, the next touch tries again. Escape closes Options, then the neck.
- Every touch while the song plays fires `band:practice` on `document` (song, section, bar,
  beat, note, chord, scale).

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
| Style, bass, keys and the rest | `.filterField` + `.filterSel` |
| Recorded or Simple | `.modeSwitch` |
| Settings switch | `.themeSeg` / `.thSeg` |
| Fretboard header and options | `.backBtn`, `.iconBtn`, `.transposeChip`, `.chip`, `.filterSel` |
| One fret of one string | `.nk-pad`, its own: no other control is played |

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

Transposing inside the panel, saving a take, single-instrument volume sliders, and the
playable fretboard for YouTube tracks (it needs the band's chords and clock).
Your own songs: [song-recipes.md](song-recipes.md).

## Verification

| What | Where |
|---|---|
| Recipes, timing, harmony, seeds, clock, cues, the simple sounds | `test/band-engine.test.js` |
| Every note of the 50 songs, blocks, the clock waiting for audio, swaps at the bar line, failures | `test/band-recorded.test.js` |
| Licenses, checksums, and that every song, style, bass and keys renders | `test/band-pack.test.js` |
| Download once, recorded with the network off, restyle, your own song on the same players | `test/pw/scenarios/band-recorded.json` |
| Switch, records, links, one-player wiring | `test/band-ui.test.js` |
| Which recording each fret plays, what each dot means, landings, bends and slides | `test/band-neck.test.js` |
| Open, touch, play along, options, five screen sizes, back | `test/pw/scenarios/band-neck.json` |
| Off by default, play with the network off, cue, mix, YouTube takes over, links | `test/pw/scenarios/band-play.json` |

How it sounds on a real phone is a listening check. No test covers it.

## Related

- [practice-studio.md](practice-studio.md) - the host screen and the player bar
- [offline-pwa.md](offline-pwa.md) - why the files are in CORE
- [desktop-layout.md](desktop-layout.md) - where the panel sits on a laptop
