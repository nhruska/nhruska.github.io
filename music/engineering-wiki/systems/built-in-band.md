# Built-in band - fifty backing tracks with no video and no network

> Settings has a **Built-in band** switch, off unless the device is new ([songs-home.md](songs-home.md)). On, it adds fifty
> original songs to Songs (**Home**, with five stations, see [songs-home.md](songs-home.md), and the end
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
| `music/shared/band-ui.js` (`BandUI`) | The switch, the song records, the links, the song view (the card in the Studio) | yes |
| `music/shared/band-lanes.js` (`BandLanes`) | The bar being played, drawn: four players, the beat, numbered bars | yes |
| `music/shared/band-neck.js` (`BandNeck`) | The one fretboard: on the card, and over the whole screen | yes |
| `music/shared/band.css` | The card (`.bd*`), lanes (`.bv*`), station strip (`.bandBar`) and fretboard (`.nk*`) | - |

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
- Two things are this app's and not the original's, and no shipped song reaches either: the Pop and Rock
  players, and chords shorter than a bar. See [song-recipes.md](song-recipes.md).

## The recordings

`node music/dev/build-band-pack.js <bank folder> <out>` copies the checked bank's bytes
into the pack, undecoded. It refuses a license outside CC0-1.0, CC-BY-3.0 and MIT.

- **Every sound names its source, license and sha256** in `manifest.json`.
  `test/band-pack.test.js` checks each one against the shipped bytes.
- **The bank this band was first built on was partly GPL-2 and never ships.** All 147 of
  those sounds were made again from FluidR3 GM (MIT). Songs use 29 of them: cross-stick,
  pedal hi-hat, tom, crash, ride, shaker, picked bass, banjo, nylon guitar. Close to the
  original, not identical.
- **A tapped plucked string is evened out** (`RING` and `evened` in band-neck.js): the free nylon, steel,
  electric and banjo recordings fade at another rate than the original's, so each gets a loudness curve as
  it is loaded for the neck. The files and the band's own playing are untouched, and tone is not corrected.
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

## The song view

It stands where a YouTube track has its video, and looks and works like the Band Library
page the band came from (operator, 2027-01-02). Top to bottom: where the song is (bar, section,
beat), the chord and the next one with the number first, the landing line, the picture, the beat,
the numbered bars, the road.

- **The picture is Lanes or Frets**, one place, remembered (`music.bandview.v1`). Lanes draws
  the bar that sounds from `transport.notes()`, the very notes the players were given.
  It reads the same clock as the sound. Never draw from a second timer.
- **A lane is also the player's button.** Tap mutes, hold (or Shift+Enter) solos. Solo lies
  over the mutes, so leaving it brings them back.
- **The road is every stop of the song in order** (`S.plan`), not one chip a section. A tap cues
  that stop (`cue('#4')`). A jam has no order, so it shows one of each.
- **A band song has no Studio scale section and no dot fretboard.** One fretboard, this one.
  The scale's name on the card opens its options.
- **The layout is the original's, the look is the app's.** The card sits on the Studio's own surface
  in light and dark, and what sounds now is the accent, as everywhere. Players and frets use the
  note colors: accent (drums), `--kx-chord` (bass, a chord note), `--kx-blue` (keys, a color note),
  `--sound-line` (guitar, a ringing fret). The canvas reads a lane's color from its button and draws
  again when the theme or accent changes, paused too. The lint holds it: no color, no app token set.
- Reduced motion: no moving line, one drawing a bar. Scrolled away or paused: nothing is drawn.
- A phone on its side puts words, bars and road on the left and the picture on the right.

## What the person controls

| Control | What it does |
|---|---|
| A player's lane | Tap: on or off. Hold: only that player |
| A stop on the road | Playing: a cue, so that stop comes next. Paused: jumps there |
| Loop | Stays in this section |
| Mix | Length (Short, Song, Jam: starts the song over), End, tempo |
| Mix, Build and Break | The next section gets bigger, or strips back |
| Mix, New take | Same chords, new performance, from the next bar |
| Mix, Style, Arrangement, Bass, Keys, Timing, Energy | How the band plays. Mutes, solo, Timing and Energy carry to the next song, the rest is per song. Nothing is stored |
| Mix, Recorded or Simple | Which band. Remembered (`music.bandsound.v1`) |
| Bar: next, shuffle, x | The same transport the YouTube tracks use |

The scale follows the section until the person picks one. It changes only
when at least two chords fight the home scale and another scale on the same
tonic fixes at least two notes (`BandGuide.sectionMode`).

## What the panel teaches

| Shown | Rule |
|---|---|
| Roman numeral before each chord, with the chord's color on it (i9, IV13) | `BandUI.roman`, from `Circle.romanFor` against the song's tonic |
| "C down to B, 3rd of G13. Hold F." | `BandGuide.landing`: the smallest move between the notes that name the two chords, and a note they share |
| "Bb here, not B." | `BandGuide.borrowed`: a chord note the section's scale lacks. The scale itself stays |
| An accent outline on the neck | The landing note, drawn even when it is outside the scale (`.nk-next`) |

- **A note is named from its chord**, by letter: the 3rd of D7 is F#, never Gb. A double
  accidental falls back to the plain name. The neck takes its out-of-scale names from the same place.
- Nothing to say (a repeated chord, the end) leaves the line empty. It never moves the page.
- A screen reader hears the section name once a section, not every chord.

## The fretboard

`BandNeck` is one neck in two places: **Frets** on the card (`mount`) and, from the corner button,
over the whole screen (`open`, which turns a phone sideways). Eight frets, every string, each fret
a pad that sounds the band's own recordings. Strings (ukulele, guitar, bass) and sound are picked
apart, so a ukulele can sound like a banjo.

- **It owns no song.** It reads `BandUI.now()` and follows into the next song. Back closes
  the full screen only, and the band plays on.
- **Its own audio context**, one for both places, set for the shortest delay. A touch sounds at once on Free time.
  On the beat holds it to the next sixteenth. No recording, no sound: nothing is made up.
- **Sideways, it lies as the instrument does in your hands.** On a phone held sideways, and full screen in landscape anywhere, the strings run
  the long way with G on top (G, C, E, A), the nut on the right, and higher frets to the left.
  Turning the phone redraws it. Options has Nut on the left for anyone who sees it the other way.
  Upright, and on a laptop's card, it stays as a chord sheet reads: first string on top, nut on the left.
- **A held finger is playing.** Nothing on the neck or its controls can be selected, so a phone never
  puts Copy or Share over it.
- **Strings behave.** One note per string. Slide along it (7 frets at most), hold then pull
  to bend (2 frets), rock for vibrato, touch a second fret to hammer on, lift it to pull off.
  Piano takes none of these.
- **Every tap is a recording.** While the band is on, each chord and note tapped anywhere (the key's
  chords, a chord sheet, Compose, Practice) goes through `chord-pack-adapter.js` to `BandNeck.strum`,
  in the fretboard's own sound. If the recordings cannot load it stays silent and a message says why.
  A chord and a running scale have separate voices, so a chord rings over the scale.
  Hear this scale and the Practice phrases take the same way (`sound.js`), and a run of chords waits for
  the recordings first, so none is lost. Three things still generate: the Simple sound, the Tune tab's
  reference note (it has to hold a steady pitch) and the separate triad inversions page.
- **What a pad says:** chord color, in the chord now. Quiet, in the scale. Accent with an edge, the home
  note, in the chord or not. Accent outline, land here next. Blue dot, the note that gives the mode its
  sound. Gray outline, in the chord but not the scale. A struck pad gives and springs back. Guided plays only the notes that fit, All notes plays every fret.
- **Scale:** home (default), each chord's own, home five notes, the seven modes of the same
  notes, or three five-note shapes. A landing outside a five-note shape is not asked for.
- **Practice changes** scores a landing: play the note that moves, then the ringed one, from
  80 ms before the change to one beat after. Save practice notes writes the last 512 as a file. They are kept until the page closes.
  If the instrument did not load, the next touch tries again. Escape closes Options, then the neck.
- Every touch while the song plays fires `band:practice` on `document` (song, section, bar,
  beat, note, chord, scale).

A hidden page pauses the band. The next tap on Play starts from the top of that bar.

## Which primitive draws what [STABLE]

The sounds and recipes came from outside this repo. Nothing on screen did: every control is an existing class from [component-conventions.md](../ux-philosophy/component-conventions.md), and `band.css` only lays them out. `test/band-css-lint.test.js` fails on any color or any app token set there, a radius literal, a button that is not a shared primitive, or a rule that repaints one.

| On screen | Primitive |
|---|---|
| Home segment | `.modeSwitch.songsSeg` |
| Home's big Play button | `.homeHero`, one on the screen ([songs-home.md](songs-home.md)) |
| Stations | `.chips` in `.chipScrollWrap` (the scroll chevrons come with it) |
| Shuffle | `.iconBtn` with the player's own shuffle glyph (`Tracks.ICON_SHUFFLE`) |
| Chord now and next | Space Mono, as every chord name |
| Road, Loop, Mix, End, scale | `.chip` (the stop playing now takes the lit bar's color) |
| One player's lane | `.bv-lane`, its own: a row of the picture that is also its mute |
| Lanes or Frets | `.modeSwitch` |
| Length, tempo | `.modeSwitch` beside `.transposeChip`, the song view's own row |
| Style, bass, keys and the rest | `.filterField` + `.filterSel` |
| Recorded or Simple | `.modeSwitch` |
| Settings switch | `.themeSeg` / `.thSeg` |
| Fretboard header, bar and options | `.iconBtn`, `.chip`, `.filterSel` |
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
- **A tap on a row plays it, your own songs too.** A song you wrote with chords and no video is
  played by the band from its row, the setlist and Next, while the Band switch is on (`playTarget`
  in songbook.js). Its number or info button opens the chords. With the switch off the row opens
  the chords, which have their own Play. A song moved to another key keeps its row (`songKey`), and
  one edited while it plays starts over on the next tap.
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
| Full screen: touch, play along, options, five screen sizes, back | `test/pw/scenarios/band-neck.json` |
| Every chord chip plays recordings, no tone is generated, a failed load is silent and says so | `test/pw/scenarios/band-taps.json` |
| The song view: lanes, mute, solo, road, frets on the card, both sounds, 360 and laptop | `test/pw/scenarios/band-view.json` |
| Where a mark sits, how bars wrap | `test/band-lanes.test.js` |
| Your own song plays from its row, the setlist and Next | `test/pw/scenarios/band-own-songs.json` |
| Off by default, play with the network off, cue, mix, YouTube takes over, links | `test/pw/scenarios/band-play.json` |

How it sounds on a real phone is a listening check. No test covers it.

## Related

- [practice-studio.md](practice-studio.md) - the host screen and the player bar
- [offline-pwa.md](offline-pwa.md) - why the files are in CORE
- [desktop-layout.md](desktop-layout.md) - where the panel sits on a laptop
