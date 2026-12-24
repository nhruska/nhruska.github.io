# Tuner - Guided Tune loop + the trust chain

> The Tune tab is a tuner-first utility: fast, easy, accurate. It runs a
> deterministic GUIDED loop by default (Start -> lowest string -> approach
> from flat -> sustained arrival -> landed -> auto-advance -> done) and keeps
> the old free auto-recognition behind a non-default chip. Origin + measured
> root cause: [design-tuner-goal-flow-20260912](../../../docs/plans/design-tuner-goal-flow-20260912.md).

[Index](../index.md) > systems > tuner

## Modules

| File | Owns |
|---|---|
| `music/shared/tuner.js` | DSP (`detectPitch` free-band NSDF, `detectPitchNear` known-target NSDF, `cancelDrone`), the mic plumbing, the reference-tone drones, the Tune-tab UI (runway, progress row, mode chips) |
| `music/shared/tune-flow.js` | `TuneFlow` - the pure, DOM-free guided state machine (median + EMA smoothing, arrival hold, celebration, advance order). All time comes from the caller's `nowMs`; testable without a mic |
| `tools/tuner-lab.js` | Offline experiments against the real detector (synth strings + the app's own drone). Re-run before quoting any tuner number |

## The two detectors

| | `detectPitch(buf, sr, fmin, fmax)` | `detectPitchNear(buf, sr, fTarget)` |
|---|---|---|
| Job | identify which string is sounding (free mode) | measure cents from ONE known string (guided mode) |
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
Pinned in `test/tuner-gate.test.js`; the lab's live line shows the ratio
(`loud 4.2x tone`).

`cancelDrone(buf, sr, f0)` subtracts the least-squares projection at f0 and
5f0 (the drone is sine + triangle; 3f0 is deliberately left alone - the string's own 3rd lives there, and stripping it leaves an even-only residual the sub-harmonic guard rejects) and returns a new buffer. Why it exists:
the speaker drone enters the mic and pulls the autocorrelation toward
itself - at 4x the string a -8 c string read -2.8 c (GREEN). With
cancellation it reads -6.3 c. Beats stay audible to the ear; the detector
hears the string.

## The guided loop (TuneFlow)

```
idle -start-> approach -(|cents| <= 2 c)-> arriving -(held 600 ms, voiced)-> landed
landed -(700 ms)-> approach on the next undone string ... -> done (last string)
```

**Idle state (G2, UI/UX polish 2026-10-08):** before Start the `.micBox` carries the `idle` class: the card hugs its content, the runway and needle are not rendered, the big-note slot shows the FIRST target string dimmed with a small "next" cue (`idleNote()`), and the hint reads "tap Start, then play the <string> string - the tuner walks the rest in order" (`idleHint()`). Live phases keep their geometry byte for byte (measured: 0 boxes differ > 1px, docs/artifacts/ui-polish-20261008/live-{before,after}.json), so Start shifts the chips down ~180px and the strings ~290px - the accepted cost of not reserving a dead readout. Scoped off the landscape two-pane (`@media not ((orientation:landscape) and (max-height:560px))`) and `?tunerlab=1`. Pins: test/tune-idle-pin.test.js, scenario tune-idle-compact.

- **Approach from flat is the designed path** (operator model: nobody tunes
  down - slack settles flat). Hints: `flat` <= -4 c, `sharp` >= +3 c, else
  `near`. Sharp is overshoot: normal, never an advance.
- **Arrival ACCUMULATES.** Voiced in-zone time (|cents| <= 2.5 c) adds up to
  `holdMs` (450) across brief dips - a pluck decaying, a flat-side wobble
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
- **`autoAdvance: false`** (the lab's experiment mode, its checkbox unticked
  by default there): a landed string celebrates, emits `stay`, and goes back
  to approach on the SAME string - tune down, change a slider, try again.
  Outside the lab the loop always advances.

## UI contract (tuner.js guided mode)

| Element | Role |
|---|---|
| `#micNote` / `#micCents` | target note + one-line status (cents + direction, or the landing check) |
| `#micRunway` (`.runway`) | the instrument: `.rwPuck` travels toward `.rwPost` at 60 %; classes `waiting` / `arriving` / `landed` / `sharp` |
| `#micHold` | hold-progress bar under the post |
| `#tStrings .tStr` | the PROGRESS row: `.cur` = current target (lit, droning), `.done` = landed (green check). Tap = retarget while guided; tap = toggle a reference tone while idle |
| `#micToggle` | Start / Stop (Start again after done) |
| `#toneToggle` | drone on/off as a STATE (`Tone: on` with accent ink and `.on`, `Tone: off` plain), remembered in `music.tuner.tone.v1` (default ON) |
| `.micModes` chips | Guided (default) / Any string (the legacy free-recognition mode, needle + meter). `buildMic` wires each chip to `setMode`, which stops the mic, swaps the readout and moves `.on` + `aria-pressed` |
| `Tuner._sim` | `{ start(), feed(cents|null, nowMs), state() }` - test hook that drives the SAME flow + render path without a mic (`test/pw/scenarios/tune-guided.json`) |
| `?tunerlab=1` | URL flag (sticky via `music.tuner.lab.v1`): the Tuning lab, four plain sliders right under the runway - Landing (lands easily <-> strictly), Needle (twitchy <-> calm), Ratchet (follows every dip <-> only climbs), Ear (picky <-> forgiving) - each 0..100 with the shipped default at 50, driving the real knobs through cold/default/hot triples (`MACROS` in tuner.js). Live line (`now: -3.2c  hearing 94%  in zone 0.12s of 0.45s`), a `last pluck: held 0.31s of 0.45s, then sound died` line from the flow's diagnostics, and a two-line report string (macros, then derived `key=value`). Persisted in `music.tuner.lab.v2`, applied live via `flow.set()`; Back to defaults clears. The mode chips hide while the lab is on |
| `?tunerdemo=1` | URL flag: a scripted approach-from-flat per string fed through `Tuner._sim`, so a branch preview animates the whole loop on any phone with no mic - the demo handle for [branch prototypes](../workflows/branch-prototypes.md) |

Fixed contracts: status colours stay red/amber/green (never accent-themed);
prefer no reading over a wrong reading; haptics = ONE 30 ms pulse on landed,
nothing else (a phone lying on the instrument couples any buzz into the top).

## Testing

| Gate | Proves |
|---|---|
| `test/tuner.test.js` | free-band detector: every string, no octave errors |
| `test/tuner-near.test.js` | known-target detector within 2 c, the narrow-band gotcha, the drone pull and its cancellation |
| `test/tune-flow.test.js` | hold requirement, sharp/gap resets, celebration, advance order, retarget, done |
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
