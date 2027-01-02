# Song board - one screen to build, hear, change and solo over a song

> The song view in Compose. A phone gets the Board, a laptop or tablet the
> Timeline. Same song, same edits, drawn two ways.

[Index](../index.md) > systems > song-board

`[ACTIVE since 2027-01-02]` - operator pick: Board on phones, Timeline on laptops.
What a style suggests and how a song is stored: [song-recipes.md](song-recipes.md).

## What is on it

| Part | Phone (Board) | Laptop, tablet (Timeline, `.desk`) |
|---|---|---|
| Top, pinned | Song name with style, key and tempo (tap to change), New, Save, then the chord now, its place, the next one and the beat | Same |
| Finish the song | Above the sections while any is missing. Below the board it was under the fold on a phone, and people took it for gone | Same |
| Sections | A strip, one color a label. Tap to open, tap again for its sheet | Columns side by side. A chord is as wide as it is long |
| Chords | The open section: numeral, name, shape, beats | Every section, above its bars |
| Players | The player's own four lanes, tap to mute, hold to solo (`BandLanes`) | Every note the band will play, one row a player, tap a name to mute |
| Goes well after | Chords that fit the last one, best first. Tap adds, drag places | Same |
| Bottom, pinned | Undo, Play song, Solo | Same |

A phone on its side puts chords and players next to each other.

## Modules

| File | Owns |
|---|---|
| `music/shared/song-board.js` (`SongBoard`) | Drawing, following the band, sheets, drag. Stores nothing |
| `music/shared/song-board.css` | Both layouts. Laptop-only page width is in `desk.css` |
| `music/shared/songbook.js` | The song, undo, saving, playing (`changeSong`, `songLive`, `retune`) |

## Rules [STABLE]

- **Every change goes through `edit(msg, fn)`** (`changeSong`). That is what gives it an
  Undo, a save and a band that follows. Never change a section outside it.
- **The band follows an edit.** 350 ms after the last change it reopens on the new
  song, in the section it was playing. Paused, it remembers the section. An edit is
  a new track id, so the plan the band got is kept with it (`songPlan`).
- **A saved song saves itself, and no word is ever lost.** Each section carries the line it
  was read from (`words`), and a chord change goes into that line (`chordsIntoWords`).
  The button says Done. Only a sheet that would not come back exactly as it was waits for
  Save. A new song waits for Save too: that is where it gets a name.
- **New song is one tap from anywhere a song is open** (`newSong`): beside the chip on the
  Chords screen, in the top row here, after the section chips while one is being edited. It
  saves the song under a plain name, or leaves it if it is saved already, and says so with an
  Undo. Undo opens the saved song, so there is never a second copy.
- **Undo, a waiting change and the band's place belong to one song** (`forgetPast`). Opening
  another song starts them fresh. A song emptied of its sections pauses the band.
- **Chords brought in from the chord builder count as an edit** (`sectionsChanged`): saved,
  undoable, and the band follows.
- **While this song plays, this screen is its player.** `body.songview` hides the bar
  for it here only. On any other tab the bar is back.
- **The same part changes together**, with a checkbox in the chord sheet to change one.
- **Drag** is the app's grammar: hold 300 ms on touch, 6 px with a mouse. A section
  trades places with the one it is dropped on. Every drag has a button that does the
  same (Move left, Move right, Move earlier, Move later).
- **A chord with no shape in this tuning shows the closest plain one, named** ("as Dm7").

## Saved data (additive)

A section may carry `lens`, beats for each chord, when they differ. It is used only if
it has one entry a chord and each is 2, 4 or 8. All alike again goes back to `beats`.
A saved song carries it in `parts[].lens`.
A draft section may also carry `words`. A saved song does not: its sheet has them.

## Verification

| What | Where |
|---|---|
| Place in the song against the band's own plan, lengths, every move, chord ranking, ukulele shapes by their notes | `test/song-board.test.js` |
| Play, edit while playing, undo, solo, leave | `song-board-play-edit.json` |
| Saves itself, and words are never lost | `song-board-saves-itself.json`, `test/song-board.test.js` |
| Chords added from the chord builder while it plays | `song-board-add-while-playing.json` |
| Put a song away and start the next, from all three places | `compose-new-song.json` |
| One song after another, and a song emptied while it plays | `song-board-two-songs.json` |
| Laptop: drag chords and sections, mute, the moving line | `song-board-timeline.json` |

## Related

- [built-in-band.md](built-in-band.md) - the band, its lanes and the fretboard Solo opens
- [desktop-layout.md](desktop-layout.md) - the `.desk` gate
- [compose-jam-first.md](compose-jam-first.md) - when the song view opens
