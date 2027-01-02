# Tuner - Guided Tune loop + the trust chain

> The Tune tab shows a needle and the string letters. It runs one
> deterministic loop (Start -> lowest string -> approach from flat ->
> sustained arrival -> landed -> the next string is heard -> ... -> done).
> There is no other mode and nothing to configure. Origin + measured
> root cause: [design-tuner-goal-flow-20260912](../../../docs/plans/design-tuner-goal-flow-20260912.md).

[Index](../index.md) > systems > tuner

## Modules

| File | Owns |
|---|---|
| `music/shared/tuner.js` | DSP (`detectPitch` free-band NSDF, `detectPitchNear` known-target NSDF, `cancelDrone`), the mic plumbing, the reference-tone drones, the Tune-tab UI (needle, string letters) |
| `music/shared/tune-flow.js` | `TuneFlow` - the pure, DOM-free guided state machine (median + EMA smoothing, arrival hold, next-string recognition, advance order). All time comes from the caller's `nowMs`; testable without a mic |
| `tools/tuner-lab.js` | Offline experiments against the real detector (synth strings + the app's own drone). Re-run before quoting any tuner number |

## The two detectors

| | `detectPitch(buf, sr, fmin, fmax)` | `detectPitchNear(buf, sr, fTarget)` |
|---|---|---|
| Job | identify any note in the band (Practice's Find the note) | measure cents from ONE known string (the tuner: the current string, and the next one) |
| Search | whole instrument band, first strong NSDF peak (octave-error cure) | lags T/2.5 .. 1.4T, strongest key maximum inside -500..+300 cents of the target |
| Octave errors | possible in principle; guarded by the first-peak rule | impossible by construction - both octaves fall outside the window |
| Gotcha | feeding it a NARROW band returns -1 on a fundamental-heavy tone (its first-negative-crossing gate can start inside the fundamental's own lobe). Pinned in `test/tuner-near.test.js` | none known |

**The tone is not the string (voice gate).** Through a phone speaker the
reference tone comes back with harmonics the cancellation leaves behind, and
that leftover is periodic at exactly the target - it reads as a perfectly
in-tune string and the loop walked every string with no guitar in the room
(operator UAT). `voiceGate` in tuner.js therefore requires, while the tone
plays, that the cancelled signal be at least 3x louder than the quietest
cancelled frame heard since the last retarget or tone change (the tone's
own floor, forgetting 0.2 % per frame so a long held note cannot poison it).
With the tone off the floor is 0 and only the clarity hysteresis decides.
Pinned in `test/tuner-gate.test.js`. The tone also stops when a string
lands, so the next pluck is heard on its own.

`cancelDrone(buf, sr, f0)` subtracts the least-squares projection at f0 and
5f0 (the drone is sine + triangle; 3f0 is deliberately left alone - the string's own 3rd lives there, and stripping it leaves an even-only residual the sub-harmonic guard rejects) and returns a new buffer. Why it exists:
the speaker drone enters the mic and pulls the autocorrelation toward
itself - at 4x the string a -8 c string read -2.8 c (GREEN). With
cancellation it reads -6.3 c. Beats stay audible to the ear; the detector
hears the string.

## The guided loop (TuneFlow)

```
idle -start-> approach -(|cents| <= 3 c)-> arriving -(held 250 ms, voiced)-> landed
landed -(the next string is heard for 120 ms)-> approach on it ... -> done (last string)
```

**Idle state (G2, UI/UX polish 2026-10-08):** before Start the `.micBox` carries the `idle` class: the card hugs its content, the runway and needle are not rendered, the big-note slot shows the FIRST target string dimmed with a small "next" cue (`idleNote()`), and the hint reads "tap Start, then play the <string> string" (`idleHint()`). Live phases keep their geometry byte for byte (measured: 0 boxes differ > 1px, docs/artifacts/ui-polish-20261008/live-{before,after}.json), so Start shifts the chips down ~180px and the strings ~290px - the accepted cost of not reserving a dead readout. Scoped off the landscape two-pane (`@media not ((orientation:landscape) and (max-height:560px))`). Pins: test/tune-idle-pin.test.js, scenario tune-idle-compact.

- **Approach from flat is the designed path** (operator model: nobody tunes
  down - slack settles flat). Hints: `flat` <= -4 c, `sharp` >= +3 c, else
  `near`. Sharp is overshoot: normal, never an advance.
- **Arrival ACCUMULATES.** Voiced in-zone time (|cents| <= 3 c) adds up to
  `holdMs` (250) across brief dips - a pluck decaying, a flat-side wobble
  of < 2 c outside the zone pauses the hold; only a pause longer than
  `gapMs` (700), a sharp read, or a real departure resets it. `holdProgress`
  (0..1) drives the bar under the post. (UAT batch 1: the first cut reset on
  every 150 ms clarity dip and a real pluck could never land.)
- **The ratchet - the peg is the controller.** A read moving UP shows at
  once; a flatter read must persist `dropFrames` (6) frames by `dropCents`
  (1.5) before the needle drops. Flat side only: from overshoot, a drop is
  the way home and shows immediately.
- **Smoothing lives in the flow, not the UI**: 5-frame median, distance-keyed
  EMA (0.35 / 0.16 / 0.07), 40 c glitch rejection adopted after 4 agreeing
  frames. Retarget resets it (first voiced frame snaps).
- **Retarget** from any phase but done: string-button tap, or the flow's own
  advance. Advance goes to the next NOT-yet-landed string, wrapping.
- **Done** stops the mic and the drone (battery, privacy).

### Moving to the next string

The player moves the loop on by playing the next string. A timer did it
before, and a saved setting could switch the timer off for good: the retired
tuning panel (`?tunerlab=1`) stored a flag that outlived the visit, with its
advance box unticked. No stored value is read now except the Tone switch
(pinned in `test/tune-idle-pin.test.js`).

- While a string is landed, or settled in the zone for `settleMs` (120), a
  second `detectPitchNear` listens for the next undone string (`readNext`,
  clarity 0.8).
- **Recognised** = at most `nextSharpCents` (200, one step) above the next
  string's pitch, any amount below it, for `nextMs` (120).
- **Next is by order, not by pitch.** A ukulele goes G down to C.
- **The string still ringing is rejected** (`apart()`): the pitch must be at
  least 120 c from the current string, or 45 % of the gap when two strings
  are close. On a banjo a D string slack by more than about 2 steps reads as
  the B next to it, so tap the letter there.
- **Settled counts.** A pluck that dies before the hold completes still lands
  when the next string is played. A string left sharp or flat does not.
- **The needle stays live on a landed string.** Steadily more than 8 c out
  for 700 ms takes its check away (`reopen`).
- Two strings tuned to the same note advance on `celebrateMs` (700), since no
  pitch tells them apart. The last string goes to done on the same timer.

## UI contract (tuner.js)

| Element | Role |
|---|---|
| `#micNote` / `#micCents` | target note + one-line status (cents + direction, or the landing check) |
| `#micRunway` (`.runway`) | the instrument: `.rwPuck` is the needle and travels toward `.rwPost` at 60 %. Its height is `--gh`, and the rest of the gauge hangs off it. classes `waiting` / `arriving` / `landed` / `sharp` |
| `#micHold` | hold-progress bar under the post |
| `#tStrings .tStr` | the string LETTERS, one row, low to high: `.cur` = current target (lit), `.done` = landed (green check), `.nxt` = play this one now (dashed). Tap = jump to it while tuning, hear its tone while idle. The screen-reader name carries the string's full label |
| `#micToggle` | Start / Stop (Start again after done) |
| `#toneToggle` | drone on/off as a STATE (`Tone: on` with accent ink and `.on`, `Tone: off` plain), remembered in `music.tuner.tone.v1` (default ON) |
| `Tuner._sim` | `{ start(), feed(cents|null, nowMs, nextCents|null), state() }` - test hook that drives the SAME flow + render path without a mic (`test/pw/scenarios/tune-guided.json`) |
| `?tunerdemo=1` | URL flag: a scripted approach-from-flat per string fed through `Tuner._sim`, so a branch preview animates the whole loop on any phone with no mic - the demo handle for [branch prototypes](../workflows/branch-prototypes.md) |

Fixed contracts: status colours stay red/amber/green (never accent-themed);
as TEXT the green is `--good-ink`, darker on the light theme;
prefer no reading over a wrong reading; haptics = ONE 30 ms pulse on landed,
nothing else (a phone lying on the instrument couples any buzz into the top).

## Testing

| Gate | Proves |
|---|---|
| `test/tuner.test.js` | free-band detector: every string, no octave errors |
| `test/tuner-near.test.js` | known-target detector within 2 c, the narrow-band gotcha, the drone pull and its cancellation |
| `test/tune-flow.test.js` | hold requirement, sharp/gap resets, what counts as the next string, advance order, reopen, retarget, done |
| `test/tune-walk.test.js` | synthesized plucks through the real detectors and the loop: every shipped instrument walks to the end with the last string still ringing, and one string plucked again and again never advances |
| `test/pw/scenarios/tune-guided.json` | the rendered loop end to end via `Tuner._sim` at 412x915 |
| `test/note-listener.test.js` | the SAME two detectors through their second consumer (below): every askable note on every profile, ringing notes, noise |
| Recorded-instrument fixtures | NOT YET - every constant above was tuned on synthetic tones; the operator's recordings are the next regression (design doc U6) |

## A second consumer: the Practice tab

`[ACTIVE since 2026-12-24]` `Tuner.dsp` (`detectPitch`, `detectPitchNear`,
`rmsOf`, `bandLimits`) and `Tuner.micActive()` are exported for
`note-listener.js`, which the Practice tab's Find the note drill uses to
judge a played note ([practice-drills.md](practice-drills.md)). The export
is additive: nothing on the Tune tab reads it and Tune-tab behaviour did
not change. One implementation of pitch detection, not two that drift.

- Changing a detector's signature, band or clarity scale moves Practice
  verdicts too. Run `node test/note-listener.test.js` with any detector
  change.
- The mic has one owner. Practice calls `Tuner.stop()` before it asks for
  the mic, and the shell stops the tuner on leaving the Tune tab. Anything
  new that opens the mic must do the same.
