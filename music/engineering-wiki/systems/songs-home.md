# Songs home - what the app opens on

> With the built-in band on, Songs opens on **Home**: play an original, write
> your own, your songs, and a YouTube playlist last. With it off, Songs opens on
> Jams as before.

[Index](../index.md) > systems > songs-home

`[ACTIVE since 2027-01-02]` - operator direction: making and playing your own
tracks is the main feature, YouTube import is second (D-TRACKS-FIRST).

## What is on it

| Order | Somebody new | Somebody with songs of their own |
|---|---|---|
| 1 | One big Play button on the first original | Up to three of their songs, newest first, and **See all** |
| 2 | **Write your own song** (filled) and **YouTube playlist** (quiet) | Same |
| 3 | Originals: stations, shuffle, all fifty | Same |

- "A song of their own" has chords and is not a copy of a catalog song (`mySongs`).
- **Write your own song** opens Compose on the song page. With a song already
  there it reads **Back to your song**.
- **YouTube playlist** opens the add form on its playlist import, and lands in Jams.
- No search and no filters. They live in All, a filter set there never thins
  Home, and `/` goes to All.

## Where it lives

Home is the `band` segment of `#songsSeg`, drawn first. `renderHome()` in
`songbook.js` fills `#homeTop`. The list under it is the band list of
[built-in-band.md](built-in-band.md). Layout is in `band.css`. It stores nothing.

## Rules [STABLE]

- **Home follows the band switch.** Off, none of it shows and nothing else moves. Turning it on goes from Jams to Home.
- **One big Play button, for people with no songs yet.** Their own songs replace it.
- **Nothing here is a second player.** Every Play goes through `playInBar`. Next
  after one of their own songs is their next song, and after an original the next original.
- **The tour ends in an original** when the band is on, in place of the YouTube
  jam (`openWelcomeJam`). After an instrument change the page reloads, so the song
  waits for Play: a browser allows no sound before a tap.

## On for somebody new

A device that has never opened the app starts with the band on (the `BAND ON FOR
NEW PEOPLE` block in `play/index.html`, D-BAND-ON-NEW). Anybody who was here before
keeps their own setting. Delete the block and everybody starts with it off.

## Evidence

| Checks | Where |
|---|---|
| First visit: tour, original, one tap to play, a whole song in three more | `songs-home-new.json` |
| Coming back: own songs lead, Next, See all, filters, band off again | `songs-home-returning.json` |
| Laptop column, `/` | `songs-home-desk.json` |
