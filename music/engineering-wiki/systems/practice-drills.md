# Practice drills - the deterministic tutor, version one

> The fourth bottom tab, **Practice**, holds six endless drills: Find the
> note (the mic checks the pitch), Find the chord, Hear the mode, Hear the
> change, Strum in time, Build it. No LLM, no
> network, no score. A round ends when the player stops, shows only that
> round's result and the pairs they mixed up, and quietly asks the missed
> items again sooner. Not the Studio: that is
> [practice-studio.md](practice-studio.md).

[Index](../index.md) > systems > practice-drills

`[ACTIVE since 2026-12-24]` - shipped in PR #387 (QUEUE row M-0, tier one).

## Naming trap

The app already had a `practice` screen (`#s-practice`, the song view). The
new tab is therefore `data-tab="drill"` / `#s-drill` / `.drill` in code and
**Practice** on screen. CSS classes are `dr-*`. Never rename the old
`s-practice`.

## Modules

| File | Owns | DOM? |
|---|---|---|
| `music/shared/practice-engine.js` (`PracticeEngine`) | What to ask next (repeat-the-misses), the round tally, the stored state and its defensive reader | no |
| `music/shared/practice-theory.js` (`PracticeTheory`) | The questions and the answer checks for all six drills, every profile | no |
| `music/shared/note-listener.js` (`NoteListener`) | Turns frames of audio into at most one verdict per played note. Wraps the tuner's own detectors | no |
| `music/shared/practice.js` (`Practice.mount`) | The tab UI, the round flow, mic ownership, the `Practice._sim` test seam | yes |
| `music/shared/practice.css` | Every `.drill` / `.dr-*` rule, composed from songbook tokens | - |

`tuner.js` and `sound.js` were changed additively only: `Tuner.dsp`
(`detectPitch`, `detectPitchNear`, `rmsOf`, `bandLimits`), `Tuner.micActive()`
and `Sound.playPhrase` / `Sound._schedulePhrase`. Tune-tab behaviour is
untouched.

## What each drill asks, by level

Levels change how much help shows. They never lock a drill. There is ONE
level in the app, `GuidanceLevel` (`music.guidanceLevel.v1`, beginner when
unset). The Settings row and the Practice home both show it and both set it.
`GuidanceLevel.set` fires `music:guidance-level` on `window`, and every
follower (the Settings row, Compose, Practice) listens there. Changed in the
middle of a round, the round carries on at the new level with a fresh
question and its tally kept. Practice stores no copy.

| | Beginner | Intermediate | Advanced |
|---|---|---|---|
| **Find the note** | natural notes, open to fret 3 | every note, open to fret 5 | every note, open to fret 11 |
| **Find the chord** | the eight first chords (C D E G A Am Dm Em) | every major, minor and 7th on a natural root; one wrong shape shares the root, the rest are close fingerings | every root, plus maj7 and m7 where the instrument lists them |
| **Hear the mode** | major or minor, hint on each answer, root stays put | all four (major, Mixolydian, Dorian, minor), hints, root stays put | all four, no hints, quicker phrase without the home chord, root moves every question |
| **Hear the change** | IV or V, chord name and a plain hint, home stays put | ii IV V vi, chord names, home stays put | ii iii IV V vi bVII, numerals only, home moves every question |
| **Strum in time** | three patterns with ups only where the hand has room, 72 bpm, the app strums along | all eighths and skipped beats, 84 bpm, the app strums along | six patterns off the beat, 104 bpm, the strums stop after two bars and only the beat goes on |
| **Build it** | I IV V and the 12-bar, five easy keys, number map and pattern shown | adds I V vi IV, I vi IV V, vi IV I V, ii V I, six keys | all twelve keys, adds the quick-change 12-bar, no numerals on the chords |

Tables: `FIND_MAX_FRET`, `modeItems` / `modeRoots` / `modePhrase`, `FORMS` /
`BUILD_KEYS` in `practice-theory.js`.

## Sound and look: the app's own

A drill never brings its own voice or its own control.

| In a drill | Comes from |
|---|---|
| A chord (tap, Hear it, the home chord after a scale) | `pack.playChord`, the strum every chord in the app makes, looked up by sharp token (`PracticeTheory.chordToken`). A progression is spaced 650 ms, as the song view plays a section |
| A single note (Find the note, Hear it) | `pack.playFreq`, the app's note tone |
| A scale (Hear the mode) | `Sound.playPhrase`, the voice and octave of the Studio and Compose scale button, one note at a time |
| A strum pattern (Strum in time) | `pack.playChord(name, { at, direction, velocity, dur })`, the same strum placed on the audio clock. The beat under it is the chord's lowest string (`bass: true`) |
| The level control | `.setLbl` + `.themeSeg` / `.thSeg` + `.setHint`, the Settings row |
| Chords on offer / chords built | `.suggChip` in `.ccChips` / `.suggChip` in the `.prog` strip, as in Compose |

A strum cannot be cut, so the next scale waits for the last home chord to
fade (`ringUntil`). Build it and Hear the mode hold the strum engine warm for
the round (`ChordAudio.keepWarm`). Drop D and open G guitar have no
diminished shape anywhere in the app, so there the vii sounds as its root
tone, the same as in Compose. Feedback sits under the buttons, so nothing
moves when it appears.

## Find the note - what the mic can and cannot know

`[STABLE]` The app never claims more than the detector can tell.

- **Pitch, not string.** A reading is a pitch. The check
  (`PracticeTheory.checkFind`) accepts the asked pitch class in any octave,
  and the screen says so: "The mic hears the note, not the string. Any
  octave counts." Enharmonics are one answer; a keyless question shows both
  names ("F# / Gb").
- **String names come from the profile.** `stringNumber` reads the pack's own
  label ("4th string (low G)"), so the re-entrant ukulele, the banjo and
  every other pack read the way the rest of the app names them. A banjo
  drone string is only ever asked open (`isDroneString`).
- **Right is cheap, wrong is expensive** (`NoteListener.DEFAULTS`): right
  needs about 110 ms of the target; wrong needs 260 ms of one clear, steady
  other note. Noise, a slide or a buzz gives no verdict at all.
- **One verdict per played note.** A verdict needs a fresh attack
  (`attackRatio`), so a note that is still ringing from the last question
  can never answer the next one.
- **A ringing older note is not the answer.** `trackRing` remembers what
  sounded before the attack. While that older note is still a real share of
  the sound, a reading equal to it is refused, and a wrong mark needs a
  reading higher than it. Otherwise the player sees "Did not catch that.
  Mute the other strings and play it again." and nothing is counted.
- **The target-biased detector cannot vouch alone.** `detectPitchNear` may
  confirm the target only when the free detector heard nothing clear or the
  target's own pitch class (a harmonic of a wrong note once read as right).
- **The app's own sound is never judged.** `playNote` holds the
  listener until the tone has ended (`holdMic`).
- After a wrong answer the listener stays armed: playing it right says
  "There it is." and moves on, hands free. It is not scored twice.

Known limits (measured on synthesized plucks, not yet on a real
instrument): a new pluck at about the same level as a loud note still
ringing may get no verdict; paired-course instruments can beat; a backing
track through the speaker is not cancelled.

## One mic owner

`[STABLE]` Practice and the Tune tab never hold the mic together.

| Event | Result |
|---|---|
| Find starts | `Tuner.stop()` first if `Tuner.micActive()`, then `getUserMedia` (echo cancel, noise suppression and auto gain off) |
| Stop, Escape, the Back button, leaving the tab | one end path (`rawEnd`): tracks stopped, audio context closed |
| Page hidden | released, status "Mic paused."; re-acquired on return if the round is still open |
| Permission denied | status `blocked`, plain reason, the drill goes on as check-yourself |
| No mic, or not https | status `none` / `insecure`, same fallback |
| Device takes the mic away (track `ended`) | status `lost`, same fallback, "Use the mic" tries again |
| Mic on but flat zero for 6 s | "Nothing is reaching the mic yet..." replaces "Listening"; clears when sound arrives |
| Any round, any drill | a screen wake lock is held (`wakeOn` / `wakeOff`): with the mic checking, nothing touches the screen, and a phone that locks hides the page and drops the mic mid-question. Given back on every exit and while hidden; a browser that refuses it changes nothing else |

Check-yourself mode (Show me, then Got it or Missed it) is always one tap
away ("Turn mic off") and is remembered (`mic: 'off'`).

## Repeat the misses

`PracticeEngine.create({ items, stats, rng, now })` is pure: injected rng
and clock, no DOM, no storage. Order of choice in `next()`: an item not
seen for `staleAfter` questions (no starvation), then an item whose return
trip is due, then a weighted draw (missed and unseen items weigh more).
A wrong or shown answer is due again 2 to 3 questions later; answered right
then, once more 5 to 6 later. Never the same item twice in a row
(`minGap`), except Hear the mode, where the same mode may repeat once
because the root or the ear's memory differs (`minGap: 0, maxRun: 2`). Hear the change does the same: with two
answers, never repeating would give the answer away.

Mix-ups are stored as a PAIR and named that way: "Dorian heard as minor",
"F played as A", "12-bar blues, bar 9 is the V, not the IV". `topMix` feeds the "Still
mixing up" line on the home cards and the round summary.

## Stored state

One additive key, `music.practice.v1` (carried by backup and restore through
the `music.` prefix; see [data-model.md](data-model.md)):

```
{ v:1, mic: 'off'|null,
  drills: { find|chord|mode|change|strum|build: { items: { id: [right, wrong, shown, lastMs] },
                               mix:   { key: [count, lastMs, asked, given] } } } }
```

`PracticeEngine.sanitize` rebuilds a safe state from anything (bad JSON, a
wrong type, a future field), so an old cached build and a newer one can
share the key. Find item ids carry the profile id, so each instrument keeps
its own history.

## Find the chord - which shapes, which wrong answers

- A shape is asked only if the instrument's own profile lists it
  (`chordItems` reads `profile.chords`), so the drill teaches the fingering
  the app draws and strums. The unit test checks that every one sounds only
  its chord's notes, with the root, the 3rd and any 7th.
- `passesFor` keeps a fair answer from being marked wrong: Em is Cmaj7
  without its root, so it is never a wrong choice for Cmaj7. Plain A does not
  pass for A7, because it lacks the 7th.
- The shapes are unnamed until the answer, and each one reads its frets to a
  screen reader. A miss names the shape that was picked and the notes that
  differ (`chordTeach`). Item ids carry the profile id.

## Hear the change - why home sounds twice

Home, one chord, home. Two bare chords a 4th apart could be I IV or V I, so
home frames the asked chord on both sides (`changePhrase`), 950 ms apart. A
miss says how the chord sits against home (`changeTeach`), checked against
its real notes in all twelve keys.

## Strum in time - what a tap can and cannot say

- **Two bars to hear, two to tap.** `strumGo` hands strums to the audio clock
  150 ms ahead (`ChordAudio.strum`'s `at`). A tap is timed by its own event
  stamp on `pointerdown` or `keydown`, not by when the handler ran.
- **A steady delay is nobody's fault.** 80 ms late every time may be the
  player or the headphones, and the app cannot tell. `judgeStrum` finds the
  delay that fits the taps, centres on the typical tap and removes it, then
  judges what is left. The delay is bounded (at most 0.6 of an eighth note
  from the last good round), so a pattern tapped half a beat off still fails.
  A good round's delay carries into the next question of the round.
- **In time** is within 110 / 90 / 75 ms by level. One slip in six strums
  passes. The same slip in both bars does not: that is another pattern.
- **No taps is not a wrong answer.** It asks again and counts nothing. Try
  again never scores twice.
- **The pad cannot tell a down from an up**, and nothing on screen claims it.
- Buttons that appear as the taps end ignore the first 600 ms, so a thumb
  still tapping cannot press Next.
- Not measured on a real phone or on Bluetooth yet.

## Theory trust

- Build it compares by scale degree, so any spelling of the right chord
  counts. The 12-bar accepts its common variants (quick change in bar 2, a
  V in bar 10 or 12: 8 forms from `buildAccepted`) and corrects against the
  closest one, so one wrong bar reads as one wrong bar.
- Hear the mode always sounds the root first and longest, and says which
  note is home ("Starts and ends on D"). A root with two names shows both until the answer ("C# / Db"), because its key-correct spelling depends on the mode and would give the answer away. A wrong answer names the one note
  that differs (`modeTeach`) and offers both back to back.
- Spelling is key-aware inside a stated key (via `Circle`), sharp in keyless
  contexts, per [note-spelling.md](../theory-engine/note-spelling.md).

## Tests

| Proof | Where |
|---|---|
| Engine: order, no immediate repeat, no starvation, determinism, storage | `test/practice-engine.test.js` |
| Questions and checks on all shipped profiles, variants, spelling | `test/practice-theory.test.js` |
| The real detectors on synthesized plucks: every askable note on every profile, noise, ringing notes, octave slips, the app's own sound | `test/note-listener.test.js` (+ `test/helpers/pluck-synth.js`) |
| Phrase player scheduling | `test/sound.test.js` (section 9) |
| A real mic path end to end (Chromium fake capture device playing a wav) | `test/pw/scenarios/practice-find-mic.json` (`fakeMic` runner key) |
| One shared level both ways and mid-round, the app's strum, tone, chips and segmented control | `test/pw/scenarios/practice-app-feel.json` (strums also asserted in `practice-build-it`, `practice-hear-mode`) |
| Shapes, wrong choices, the explanation above the fold at 360x740 and 740x360 | `test/pw/scenarios/practice-find-chord.json` |
| Home, chord, home; teaching line; levels mid-round; leaving the tab stops the sound | `test/pw/scenarios/practice-hear-change.json` |
| Timing: human jitter passes at any steady delay, half a beat off, another pattern and random taps fail | `test/practice-theory.test.js` (strum in time) |
| The strums on the audio clock, taps by pad and space bar, words per strum, no double score, silence after Stop | `test/pw/scenarios/practice-strum.json` |
| Denied, silent, background, lost, Back | `test/pw/scenarios/practice-mic-states.json` |
| No mic at 360 wide, dark; Hear the mode; Build it; landscape and desktop | `practice-find-selfcheck`, `practice-hear-mode`, `practice-build-it`, `practice-layout` |
| Every Practice control has an accessible name (nine screens walked) | `scripts/a11y-check.py` (`WALKS`) |
| The stylesheet only composes shared tokens; right and wrong never follow the accent | `test/practice-css-lint.test.js` |

`Practice._sim` (`feed`, `clock`, `ask`, `rng`, `listening`, `peek`) is the
scenario seam. `feed` enters at the same function as the live mic loop.

## Not built yet

Chord-quality ear drills, a skill ladder, any score or
streak (ruled out for now: see D-PRACTICE-NO-SCORE in
[decisions.md](../decisions.md)), and a pass on a real phone with a real
instrument to retune the listener constants.
