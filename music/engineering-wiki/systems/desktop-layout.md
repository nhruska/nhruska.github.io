# Desktop layout - everything on one screen

> On a laptop or a tablet the Songs tab shows the song list, the open song, the
> video, its scale and chords, and the tuner together. Nothing covers or dims
> anything else. Phones are untouched. Player internals are in
> [practice-studio.md](practice-studio.md).

[Index](../index.md) > systems > desktop-layout

`[ACTIVE]` - built in PR #394 from Nik's interview picks of 2026-12-24
(`1 3 1 1 3`): play along first, everything at once, video beside the chords, a
few shortcuts, laptops plus tablets held either way.

## The gate

`music/shared/desk.js` is the only place that decides. It puts `.desk` on
`<html>` at `(min-width:744px) and (min-height:561px)`, and `.deskTall` when the
window is upright. Every rule in `desk.css` starts with `.desk`, and every branch
in `songbook.js` and `tracks.js` asks `deskOn()`. A phone never gets the class,
so it cannot be affected. `test/desk-gate.test.js` holds both halves.

- 561 is one past the sideways-phone shell's `max-height`, so the two never meet.
- A tablet's on-screen keyboard shortens the window. The layout holds until the
  field loses focus.
- `music:desk` fires on a change. `<html data-tab>` names the open tab.

## Where the parts are

| Part | Element | Place |
|---|---|---|
| Tabs + Settings | `.appbar`, `.tabbar` | left rail |
| List | `#s-library` | first column, or under the song when upright |
| Song | `#s-practice` | middle |
| Video, scale, chords | `.bt-player.studio.mini` | side column |
| Tuner | `#s-tune` | bottom of the side column |
| Player bar | `.bt-st-head` | one row along the bottom, only while playing |

The parts keep their DOM homes. `.view` is a grid, and the player (a `<body>`
child, `position:fixed`) is laid over the side column from the same `--k-*`
variables on `body`. Change a column width there and both move.

`<html data-mid>` says what the middle shows. `song` is a chord sheet. `jam` is a
track with no sheet: its scale and chords take the middle, larger.

## Behavior that differs from a phone

- **The player docks.** Same DOM state as the phone's mini bar, so nothing
  remounts when a window is resized or a tablet is turned.
- **Quiet opens.** `openStudio(t, {quiet:true})` shows the open song's scale and
  chords with no video, sound or audio focus. Its own video becomes a Play button.
- **Opening a song never stops the music, and the scale is the song's.** The panel
  re-keys in place (`_theoryFor` in `tracks.js`, called by `deskTheory`). The video
  and the bar stay the track's. Tap the playing row to get its scale back.
- **An open song stays until another track starts.** `deskHeard` is the track the
  middle last followed. Changing tabs does not swap the song out.
- **Asking for the Studio goes to Songs.** The scale panel only shows there, so
  Solo in Compose and a `?jam=` link call `deskTake`.
- **Songs and the open song are one surface**, so opening one adds no Back step.

## Shortcuts

`Desk.action()` is the whole map: Space plays or pauses, Left and Right change
song, `/` searches, Esc goes back one step. They stay out of the way while you
type or a dialog is open, and Space belongs to a button reached with Tab.

Known limit: after a click inside the YouTube frame, keys go to YouTube until you
click the app again. Browsers do not let a page see keys typed into that frame.

## Tight spots

- Six strings is the worst case for height. Check 1366x660 with guitar and a
  video playing: neck and chords must both show.
- With a video playing beside a song, the hint line sits under the chords. Above
  them it pushes the chords off a 660px-tall screen.
- Under 760px tall, a running tuner replaces the scale while a video plays. Stop
  brings it back.
