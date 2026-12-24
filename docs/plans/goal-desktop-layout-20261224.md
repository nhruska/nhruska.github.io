# Goal: a real wide-screen layout for the Music app (2026-12-24)

> Operator interview, five picks, `1 3 1 1 3`. The first wide-screen build is the play-along screen.

| Question | Pick |
|---|---|
| A. Main job at a laptop | Play along: instrument in hand, reading from a few feet back |
| B. Shape | Everything at once: list, song, video, chords + scale, tuner |
| C. Video | Beside the chords, covering and dimming nothing |
| D. Keyboard | A few: Space, arrows, slash, Esc |
| E. Screens | Laptops, plus tablets held either way |

## Layout

- **Sideways (laptop, tablet):** left rail (tabs + Settings), then list, song, and a side column of video, chords + scale, tuner. The transport is one row along the bottom.
- **Upright tablet:** the list sits under the song. The side column is the same stack.
- **A jam with no chord sheet:** the scale and chords take the middle, large, since there is nothing to read.
- **Compose, Tune, Practice:** same rail, one centered column, and a playing video stays in the side column.
- **Phones:** unchanged. Every wide rule hangs off one class, `html.desk`, which a phone never gets.

## Done when

1. At 1366x660, 1440x900, 1024x768 and 768x1024 the list, song, chords + scale and tuner are all on screen, none overlapping, and a playing video covers and dims nothing.
2. Space, Left, Right, slash and Esc work, and never fire while typing or on a focused control.
3. At 412x915, 360x740 and 915x412 every main screen is pixel-identical to main.
4. Unit suite, cache-bump gate and the journeys are green.

## Never do

- Change a phone rule. Merge. Rebuild the video element on a layout change (it would restart the music).

## Next, not in this build

- Compose on a wide screen (song and palette side by side).
