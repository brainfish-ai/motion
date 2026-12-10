# Lip sync on a realistic face: an evaluation

What our talking face looks like on scanned human heads instead of a cartoon,
before and after phoneme-timed mouths and speech-driven head, eyes and brows,
with numbers, frames and a frank list of what still looks wrong.

- **Heads.**
  - Microsoft Rocketbox `Female_Adult_01` (MIT, see
    [`rocketbox/LICENSE.md`](rocketbox/LICENSE.md)), the main head. It has
    the 52 ARKit blend shapes, scanned colour, normal and specular maps, and
    a skeleton. The head mesh has 1,921 vertices, and its shapes move
    positions only, with no normal changes.
  - The ICT Face Model Light from USC ICT-FaceKit (MIT, see
    [`ict/LICENSE.md`](ict/LICENSE.md)), the second head: 26,719 vertices
    and 53 expression shapes with ARKit names after
    [`ict/build.mjs`](ict/build.mjs) renames them. It has no textures, so it
    renders with plain materials and stays the second head, not the main one.
    `build.mjs` downloads it from a pinned commit and checks every file
    against [`ict/files.sha256`](ict/files.sha256); nothing of it is
    committed.
- **Scenes.**
  - [`examples/face-realistic.json`](../face-realistic.json), from
    [`examples/ts/face-realistic.ts`](../ts/face-realistic.ts): the
    Rocketbox head in a 1080p three-quarter close-up with a soft shadowed
    key, a cool ambient fill, a catchlight by the lens and two rim spots.
    Skin uses the scan's colour, normals and roughness plus a warm sheen as
    a stand-in for subsurface scattering. Its mouth comes from the line's
    phone timings (`--phonemes`) with `coarticulation: "dominance"`, and
    `face.speech` moves the head, eyes and brows.
  - [`examples/face-realistic-before.json`](../face-realistic-before.json)
    (`face-realistic.ts --before`): the same head as it was before, with the
    built-in estimator's cues, blend coarticulation, fixed-length blinks and
    no speech-driven life.
  - [`examples/face-ict.json`](../face-ict.json), from
    [`examples/ts/face-ict.ts`](../ts/face-ict.ts): the ICT head with the
    same lip sync and `face` block as `face-realistic.json`.
- **Voices.** The synthesized CC0 line `talk.wav` ("Hello, Bob. Five more
  apples? Oh, we knew!"), whose exact phone timings are in
  [`talk.phones.json`](talk.phones.json). It runs in CI. Two recorded clips
  were also used locally and are not committed:
  - mum: 9.4 s, three lines with short gaps
  - dad: 7.9 s, "We've got you. Fifteen seconds. Go, go!"

  For the recorded clips the reference timing of each sound comes from
  Rhubarb Lip Sync's recognizer. That favours anything aligned with Rhubarb,
  so on those clips the "Rhubarb" and "new" columns are partly marked by the
  same tool that placed them.
- **Tools.** Rhubarb Lip Sync 1.13.0 (MIT) runs as an external program,
  installed from its release and checksummed, never vendored. The Montreal
  Forced Aligner (`--align mfa`) is supported but was not installed for
  these runs.

## How it is measured

`crates/motion-sdk-export/tests/lipsync_face.rs`:

- **Sync.** The Pearson correlation between the voice's RMS energy and
  `jawOpen` (100 frames per second), at lag 0, and the best value within
  ±150 ms. A positive lag means the mouth leads. This favours a jaw driven
  by loudness: a mouth that closes for an "m" in the middle of a loud word,
  or shuts early for a coming "b", correlates less while looking more right.
- **Shapes.** Each sound with a viseme class is sampled at its middle, with a
  second try 40 ms earlier. A sample is ok when the weights make the class's
  shape:
  - M/B/P: lips sealed (pressed, jaw under 0.25)
  - F/V: lower lip rolled in, jaw under 0.2
  - O/U: pucker or funnel over 0.4
  - A/E: jaw over 0.3 and not rounded
- **Closure timing.** For each m, b and p, when the lips first make the
  M/B/P shape above relative to the sound's start, sampled at 200 Hz from
  150 ms before it. Negative is early; real lips seal a little before
  the burst.
- **Eyes and head**, sampled at 120 Hz: blinks (lids more than half shut,
  their count, mean and spread of length), saccades (eye turning faster
  than 20°/s), looks away (the eyes more than 5° from where they
  usually rest, for at least 150 ms), head range around its mean, pitch range, and mean and
  95th-percentile angular speed, and the highest brow and cheek weights.
- **Frames.** A 1080p frame at every sample. `contact-sheet.mjs` lays them
  out per class next to the phoneme.

CI (job `export (face eval)`, artifact **`face-eval`**) regenerates the
committed scenes and fails if they differ, builds the ICT head, and runs
four Rocketbox variants on the synthetic line: `before`, `after`, and both
with Rhubarb instead of the phone timings (`before-rhubarb`: Rhubarb's cues;
`after-rhubarb`: `--align rhubarb`). It uploads:

- `eval.json`, `face-eval.txt`, the frames and `contact-sheet.png`
- `ict/eval.json`, `face-eval-ict.txt`, the ICT frames and
  `ict/contact-sheet.png`
- `face-before.mp4`, `face-after.mp4` and `face-ict.mp4` at 1080p with the
  voice
- `face-before-vs-after.mp4`, before and after side by side

The test also asserts the new results, so a regression fails CI: every
M/B/P and F/V right, at least 4 of 5 O/U, every closure found with a mean
error under 35 ms, at least two blinks of different lengths, a look away,
and head motion over 3° but under 60°/s at its peak.

## Results

### Synthetic line, Rocketbox head

| | Before | After |
| --- | ---: | ---: |
| jaw vs loudness r, lag 0 (best) | 0.78 (0.78 at 0 ms) | 0.63 (0.70 at −30 ms) |
| M/B/P | 4/4 | 4/4 |
| F/V | 0/2 | **2/2** |
| O/U | 3/5 | **5/5** |
| A/E | 3/4 | 3/4 |
| lip closure vs sound start, mean (mean \|error\|) | +10 ms (25 ms) | **−15 ms (15 ms)** |
| blinks, length | 2, 138 ± 37 ms | 3, 147 ± 8 ms |
| saccades, mean size, eyes still between | 4, 1.9°, 1.09 s | 16, 5.1°, 0.27 s |
| looks away | 0 | 4 |
| head range (pitch range) | 1.7° (1.3°) | 4.9° (6.3°) |
| head speed, mean / peak | 1.1 / 2.7°/s | 10.4 / 32.8°/s |
| brows / cheeks, highest weight | 0 / 0 | 0.15 / 0.15 |

"Before" is the earlier scene and cues evaluated on this engine, so its
mouth numbers are exactly the first evaluation's. Its blinks and saccades
already use the new length distributions and the saccade fix, which apply
to every face, not only with `speech`. On the earlier engine the same scene
blinked once (108 ms, as every blink was), made 3 saccades of 2.0° on
average and kept its head within 2.0° at 1.1°/s. The same holds for the
"old" rows below: there mum blinked 3 times and made 5 saccades of 1.3°, and
dad blinked twice with 4 saccades of 1.4°.

The old mouth closed 10 ms after an m, b or p began. The new one seals 15 ms
before it, as lips do, because a closure's dominance beats its neighbours'
and starts on its own short lead. F/V now reaches the teeth however short the
sound, and O/U rounds from the consonant before it. The jaw correlates less
with loudness because it now closes for m, b and p inside loud words and
anticipates rounding; at −30 ms it reaches 0.70.

With Rhubarb in place of the phone timings, both are poor on this line,
because Rhubarb's recognizer hears the formant voice wrongly (2 of 8 words;
the CLI now warns about this):

| | Before, Rhubarb cues | After, `--align rhubarb` |
| --- | ---: | ---: |
| r, lag 0 | 0.55 | 0.36 |
| M/B/P, F/V, O/U, A/E | 1/4, 0/2, 3/5, 1/4 | 0/4, 0/2, 5/5, 1/4 |
| lips closed on time | 2/4, mean \|error\| 115 ms | 0/4 |

Where Rhubarb heard only noise the new mouth now follows loudness there
instead of resting (r went from 0.19 to 0.36 with that change), but the
misplaced words still put the wrong shapes in. Phone timings from the TTS
engine are the way to drive synthesized speech.

### Synthetic line, ICT head

| | After |
| --- | ---: |
| r, lag 0 (best) | 0.63 (0.70 at −30 ms) |
| M/B/P, F/V, O/U, A/E | 4/4, 2/2, 4/5, 3/4 |
| lip closure, mean (mean \|error\|) | −15 ms (15 ms) |
| blinks, length | 4, 100 ± 32 ms |
| saccades, looks away | 16 (mean 4.8°), 3 |
| head range (pitch), speed mean / peak | 6.8° (7.3°), 10.6 / 32.6°/s |

The same cues work on a head built by different people with different shape
sculpts. Its closures seal completely: the open-mouth pixel count is 0 in
three of the four closure frames and 2 in the fourth. The O/U miss is the "o" in "more",
rounded to 0.39 against the 0.4 bar: this scene keeps the built-in shape
table for rounding, which rounds a little less than the Rocketbox scene's
retuned shapes.

### Recorded clips, Rocketbox head

"Old" is the before scene, "new" the after scene. "Built-in" uses the
built-in estimator's cues, "Rhubarb" Rhubarb's cues (old) or its phone
alignment of the transcript (new).

| Clip | Run | r, lag 0 (best) | M/B/P | F/V | O/U | A/E | closure | blinks | saccades | looks away | head range, peak speed |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| mum | old, built-in | 0.62 (0.63) | 1/1 | 0/1 | 0/3 | 4/4 | 0 ms | 4, 115 ± 36 ms | 6, 1.5° | 0 | 1.7°, 2.1°/s |
| mum | old, Rhubarb | 0.66 (0.67) | 1/1 | 1/1 | 2/3 | 3/4 | −70 ms | 4, 115 ± 36 ms | 6, 1.5° | 0 | 1.7°, 2.1°/s |
| mum | new, Rhubarb | 0.58 (0.59) | 1/1 | 1/1 | **3/3** | 3/4 | **−15 ms** | 2, 142 ± 17 ms | 13, 3.6° | 3 | 4.7°, 28.6°/s |
| mum | new, built-in | 0.58 (0.61) | 0/1 | 0/1 | 0/3 | 4/4 | +20 ms | 5, 122 ± 19 ms | 20, 4.7° | 4 | 4.3°, 20.1°/s |
| dad | old, built-in | 0.64 (0.65) | – | 0/3 | 0/3 | 0/2 | – | 3, 125 ± 35 ms | 5, 1.5° | 0 | 1.7°, 2.2°/s |
| dad | old, Rhubarb | 0.46 (0.47 at +150 ms) | – | 2/3 | 3/3 | 2/2 | – | 3, 125 ± 35 ms | 5, 1.5° | 0 | 1.7°, 2.2°/s |
| dad | new, Rhubarb | 0.28 (0.31 at +150 ms) | – | **3/3** | 3/3 | 1/2 | – | 2, 142 ± 17 ms | 9, 4.3° | 4 | 5.3°, 21.7°/s |
| dad | new, built-in | 0.60 (0.65) | – | 0/3 | 0/3 | 0/2 | – | 4, 135 ± 12 ms | 20, 4.8° | 4 | 3.8°, 24.0°/s |

- With phone alignment the mouth gets 10 of 10 rounding and F/V samples
  right across both clips (old Rhubarb cues 8 of 10, old built-in 0 of 10),
  and mum's closure lands 15 ms early instead of 70 ms early.
- The new built-in run shows what the speech-driven life adds on its own,
  with the old cues: the head moves 4° at up to 20–24°/s instead of 1.7° at
  2°/s, the eyes look away 4 times, and blinks vary in length.
- Dad's r is low with alignment. Its vowels sit on the right energy peaks
  (checked sound by sound); the low r comes from closing for consonants
  inside loud stretches and from Rhubarb's loose timing on this clip (best
  lag at the +150 ms edge for both old and new). It doesn't look late in the
  frames, but the number is honest and is the worst on this page.
- The new scene blinks only twice on mum and dad. The seeded interval after
  the first blink happens to be 5.9 s (about a 1-in-25 draw), and both clips
  share the seed, so each has a 6 s stretch without a blink.

## The eleven issues from the first evaluation, now

1. **Rounding barely read on this head.** *Fixed for timing, partly for
   looks.* Per-head `lipsync.shapes` still run the stretch shapes backwards
   for E and F (corners in), and rounding now starts in the consonant before
   it, so O/U is 5/5 on the synthetic line and 6/6 aligned on the recorded
   clips. This head's pout is still small; the ICT head's is better.
2. **F/V needed the teeth.** *Fixed.* G puts the upper teeth on the lower
   lip (roll lower 0.45 with upper-lip raise) and now always plays: phone
   timings and alignment place it, it has a high dominance and crowds out
   the vowel jaw, so it reaches the teeth even on a 70 ms "f". 2/2 synthetic,
   4/4 aligned. The built-in estimator still never emits G (from audio alone
   F and S look alike), so audio-only runs still miss it.
3. **No coarticulation.** *Fixed.* `coarticulation: "dominance"` mixes every
   nearby cue by a dominance that falls off exponentially (Cohen and Massaro
   1993), with per-viseme weights: closures and F/V dominate, rounding
   spreads ahead, and closures and F/V lower the dominance of what's around
   them so they still seal. Each cue carries its own lead, attack and
   release, from the sound.
4. **The jaw did all the talking.** *Fixed.* Each phone's cue carries its
   own `jaw`, from vowel height, stress and loudness, mixed separately from
   the lips and more slowly, as in JALI (Edwards et al. 2016).
5. **Tongue.** *Open.* Only H moves it (`tongueOut`), and on both heads the
   tongue rests forward, so it shows in partly open vowels and looks too
   pink and too present.
6. **Teeth.** *Open.* No occlusion in the mouth yet; the teeth are lit as
   brightly as the face. On the ICT head the gums are darkened by hand to
   hide this.
7. **Cheeks and lip corners.** *Partly fixed.* Cheeks lift
   (`cheekSquint`) on stressed syllables, to 0.15. No dimples, and the
   shapes still carry no normal changes, so no creases.
8. **Blinks were metronomic.** *Fixed, with a caveat.* Intervals are
   log-normal around `every` (Bentivoglio et al. 1997), lengths log-normal
   around `duration` (Caffier et al. 2003), closing faster than opening,
   with occasional doubles, and speech adds blinks at gaze shifts (Evinger
   et al. 1994) and phrase ends. Each blink now has its own length in
   the scene, not only as measured. The caveat is the seeded 6 s gap above.
9. **Eyes were too steady.** *Fixed.* The soft limit no longer flattens
   saccades: the saccade is added after the limit, and saccades take as
   long as real ones of their size (Bahill et al. 1975). Speakers look away
   5–15° at phrase starts and come back (Kendon 1967): 3–4 looks away per
   clip, 13–16 saccades of 4–5° on average, where there were 4–6 of under 2°.
10. **The head was a mannequin.** *Fixed.* Seeded nods (6° on a full accent)
    on stressed syllables, slow drift, a tilt, and about a third of each look
    away: 4.7–6.8° of range at up to 22–33°/s, where it stayed within 1.7°
    at under 3°/s. Brows lift on pitch rises (to 0.5 on mum) and a
    little on the most prominent words (Granström and House 2005).
11. **Rendering limits.** *Open.* No subsurface scattering (sheen only),
    low-res hair cards with a jagged outline on top, and a 1,921-vertex head
    that limits how fine the lip shapes can be.

## What still looks robotic or uncanny

From watching the side-by-side on mum and the CI videos:

- **The new mouth opens less.** With the jaw mixed slowly and closures
  crowding out vowels, fast speech can look mumbled next to the old
  hinge-like mouth, which at least read as loud. `strength` above 1 or a
  larger vowel jaw would help; it needs tuning on more voices.
- **The tongue** rests forward and shows, pink, in half-open vowels on both
  heads. It needs to sit lower and darker, and to rise for L, T, D and N.
- **No occlusion in the mouth**, so teeth and gums are lit like skin.
- **Skin and lighting** are unchanged: sheen, not scattering; no wrinkles or
  creases when the brows or cheeks move.
- **The ICT head** looks like a plaster bust: no textures, no lashes (the
  lash cards rendered as black bands, so they are left out), the lips part a
  little at rest, and its neck turns rigidly with the head because the
  model has no neck shapes or bones.
- **Rhubarb on synthesized voices** misplaces words; the aligned mouth is
  then worse than the loudness-driven one. Use the TTS engine's timings.
- **A seeded 6 s stare** on mum and dad (above).
- **Head motion** is plausible in size and speed but follows only accents
  and phrases. It doesn't react to meaning (a shake on "no", a tilt on a
  question).

## Bottom line

The mouth now makes the right shape at the right time: every closure seals
15 ms before its sound, every F/V reaches the teeth, rounding starts early,
on two different heads. The head, eyes and brows move with the speech
instead of standing still. It reads as a talking character rather than a
hinge, but not yet as a person: the inside of the mouth, the skin and
the small mouth opening on fast speech give it away.

The biggest remaining wins, in order:

1. mouth interior: a lower, darker tongue that rises for L/T/D/N, and
   occlusion that grows as the jaw closes
2. vowel opening tuned on more voices, so fast speech doesn't mumble
3. real subsurface scattering and wrinkle normals for the brows and cheeks
4. a textured second head
