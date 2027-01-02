# Song recipes - a whole song from one tap, every part of it yours to change

> A new song in Compose starts from a style that already has a key, a tempo, an
> order of sections and chords for each. One tap writes the song, one tap plays
> it on the built-in band, and every value stays editable.

[Index](../index.md) > systems > song-recipes

`[ACTIVE since 2027-01-01]` - PR #402. The screen: [song-board.md](song-board.md).

## Who it serves

| Player | What they do | What they never have to do |
|---|---|---|
| New | Write a song, Write a whole song, Play song. Or tap the top suggestion until the song is done | Pick a key, a tempo or a chord name |
| Intermediate | Change style, key or tempo for the whole song, or open a section: bars per chord, repeats, Swap chords | Start over. Every whole-song change has Undo |
| Advanced | Bring their own chords, including sus, dim, 6 and add9. The band plays exactly those | See starter cards, or have the app change chords they wrote |

## Modules

| File | Owns | DOM? |
|---|---|---|
| `music/shared/song-recipes.js` (`SongRecipes`) | The 11 styles, section chords, song form, how well one chord leads into another | no |
| `music/shared/songbook.js` | The setup row, the song, undo, save and reopen. The screen itself is [song-board.md](song-board.md) | yes |
| `BandUI.own(spec)` in `music/shared/band-ui.js` | A player's sections as a track the band can play, or null | no |

## Rules [STABLE]

- **Every value is a default, none is a question.** Pop, C major, 92 bpm is there
  before the first tap.
- **A new style never touches chords the player chose.** A section the app wrote
  carries `from: <style>`, and a new style or mode replaces only those. A tapped
  suggestion, a swap and an edit are all the player's choice, so none has the mark.
  A key change moves every chord. Major to minor also moves the player's plain
  chords to the same degree, and leaves sus, add9, 6, dim and aug as they are. The section keeps the original in
  `was`, so going back to major brings the same chords back.
- **Bars and repeats the player set survive a new style** (`beats`, `timesSet`).
- **The first tap sets the key.** A suggestion stores the key it was offered in. The
  first chord is never used to guess it again (Am F C G in C stays in C).
  A verse the player writes takes the key picked on the Chords screen when it starts
  or ends on that key's home chord, or holds as many chords as any other key. One
  borrowed chord never moves the song. Otherwise it takes the key that holds the
  chords best (`keyOfChords` in `suggest-model.js`).
- **Edit renames a song, Continue building changes it.** The Edit form of a song with
  sections has no Chords box and its key is locked (`built` in `repertoire-form.js`):
  the song plays from its sections, so chords typed there would never be heard.
  A song whose chords were once cleared in that form keeps the box, and chords typed
  into it replace its old sections.
- **The wand writes what is missing, from either screen** (`wandSong`, `RECIPES.finish`). On
  the Chords screen it is beside Solo: the chords in the strip become a section as they are,
  every other section is written around them, and the song opens. On the song page it is
  **Finish the song**, above the board. The player's first section gets what the form has before
  it, a short one is its own intro, and a four-bar one plays twice unless they chose
  (`timesSet`). No written part repeats chords they already have, and only a chorus comes back
  with its words. Undo takes back what was written, and once more puts their chords back in
  the strip. Hidden when nothing is missing.
- **The same part changes together.** Bars per chord and Swap chords apply to
  every section with the same label and chords. Repeats are per section.
- **Suggestions stay in the song's key.** In a minor key, a minor loop is built on
  the song's own home note and a major loop on the relative major (a
  whole step down in dorian). Dorian and mixolydian have their own tables, and
  `inMode(seq, key)` drops any library loop that borrows a chord there. The one
  exception is the Blues style, which is twelve bars of sevenths in any major mode. A major loop
  with a borrowed flat chord is not offered in minor. Before 2027-01-01 both were
  built on the relative major, so a D minor song was offered Fm C# G# D#.
- **Order by how the join sounds.** `SongRecipes.lead(prev, next, root)`: 4 for V to
  home, 3 for IV to home or any other fall of a fifth, down to 0 for a tritone. The player's own profile
  breaks ties. In a Bridge, chords that start on home come last: a bridge leaves home.
- **One tap adds the section.** A suggestion goes straight onto the song, sounds, and
  the chips move on to the next section the form needs, held in the same place on
  screen. It no longer fills the chord strip first.
- **The band plays only what it can play right.** An unknown chord makes `own()` return
  null, and Play song strums the chords instead, with a message.

## Playing your own song

| Where | What |
|---|---|
| Song view in Compose | Play song / Pause, in the row that stays at the bottom with Undo and Solo |
| Song view | Play, for a song you made that has sections |
| Studio, no video | Play with the band, above the jam suggestion |

It works with the Built-in band switch off: the switch lists the fifty songs, and
this is the player's own. The song plays top to bottom once and ends on one bar of
the home chord. A single section loops, whatever its repeat count. The track id carries a hash of the chords,
bars, key and tempo, so an edit is a new track and a rename is not.

### What the band plays for it

- **Pop and Rock have players of their own** (`SONG_STYLES`, `songPart` in `band-players.js`).
  Drums and bass come from Smooth jazz and Jam. The keys and guitar are new: both strike every
  chord on its own beat, and nothing falls between the eighths. Pop strums whole chords on steel strings with a
  piano, Rock drives fifths on the electric with an organ. They use the recordings the app already has.
- **Arrangement in Mix works on them too** (`rests` in `songPart`): each choice leaves room in another
  place, and a chord change is never left out. The guitar's shape is searched, not listed (`guitarShape`):
  of every hold in the first five frets, the one that says most of the chord.
- **Why:** Pop used to get the source's Groove and Rock its Jam. Those play late and half-time over a vamp
  that hardly moves, and their guitar is two short chops a bar. Over four plain chords the guitar met
  the beat of 2% of the changes. Both are still in Mix, under Style.
- **A chord shorter than a bar is always struck where it starts** (`landChords`), in every style. Reggae's
  keys and guitar keep to the offbeat, and the bass marks the chord. The source has no half-bar chords.
- The nine other styles play a one-chord bar exactly as the source does.
- **A tapped chord uses the same recordings once a song of yours has played**, also with the band switch
  off: they are on the phone by then (`BandUI.recorded`). Simple stays without them.

## Saved data (additive)

| Where | Field | Absent means |
|---|---|---|
| A draft section in `builderBuffer.v1` | `beats` (2, 4 or 8 per chord), `lens` (beats for each chord, when they differ), `times` (1, 2 or 4), `from` | 4, `beats`, 1, the player wrote it |
| A saved song in `custom.v1` | `genre`, `bpm`, `parts: [{beats, times, lens?}]`, one per sheet section | The style's tempo, 4 and 1 |
| `<prefix>.builderRecipe.v1` | `{style, root, mode, bpm, keyed}` for the draft | Pop, in the key the chords imply |

If the lyric sheet is edited so its section count no longer matches `parts`, every
section takes the defaults.

## Verification

| What | Where |
|---|---|
| Every style in every key and mode plays, ends at home and runs 90 to 180 s. Own-song timing, endings, ids | `test/song-recipes.test.js` |
| Every chord lands on its beat, in every style, and a hand can hold the guitar's chords | `test/band-song-styles.test.js` |
| New player: write, play, undo. Pick suggestions only | `compose-write-song.json`, `compose-pick-suggestions.json` |
| The wand, from a verse, from a bare progression, and Undo | `compose-wand.json`, `compose-wand-jam.json` |
| The D minor report | `compose-minor-key-suggestions.json` |
| Intermediate: bars, swap, key, style, undo | `compose-edit-suggestions.json` |
| Advanced: own chords, own tempo, save, reopen | `compose-own-chords.json` |

## Related

- [built-in-band.md](built-in-band.md) - the band itself
- [compose-key-system.md](compose-key-system.md) - the key chip on the chord surface
- [data-model.md](data-model.md) - storage registry
