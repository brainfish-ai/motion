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
    Skin uses the scan's colour, normals and roughness with the skin
    material's scattering, pores, wet lips, mouth occlusion and expression
    wrinkles (see [`SKIN.md`](SKIN.md); this evaluation was run with a warm
    sheen in its place). Its mouth comes from the line's
    phone timings (`--phonemes`) with `coarticulation: "dominance"`, and
    `face.speech` moves the head, eyes and brows.
  - [`examples/face-realistic-before.json`](../face-realistic-before.json)
    (`face-realistic.ts --before`): the same head as it was before, with the
    built-in estimator's cues, blend coarticulation, fixed-length blinks and
    no speech-driven life.
  - [`examples/face-ict.json`](../face-ict.json), from
    [`examples/ts/face-ict.ts`](../ts/face-ict.ts): the ICT head with the
    same lip sync and `face` block as `face-realistic.json`.
- **Voices.** All three run in CI:
  - The synthesized CC0 line `talk.wav` ("Hello, Bob. Five more apples? Oh,
    we knew!"), whose exact phone timings are in
    [`talk.phones.json`](talk.phones.json).
  - Two read sentences from LibriSpeech (CC BY 4.0, see
    [`speech/LICENSE.md`](speech/LICENSE.md)): `speech/female.wav`, 8.8 s,
    "Forgive the duties of my office, and believe that no one is half so
    much concerned, if it robs you of any degree of happiness, as I myself
    am.", and `speech/male.wav`, 7.8 s, "How do you know? asked their
    father. I am older and wiser than you are, and I know that there are
    many evils which might come upon you."

  The reference timing of each sound in the recorded clips comes from the
  Montreal Forced Aligner (committed TextGrids, read by
  [`speech/reference.mjs`](speech/reference.mjs)), not from Rhubarb, so the
  Rhubarb runs are marked by a different tool. The "after" runs on these
  clips take their cues from the same TextGrids (`--phonemes`), so their
  timing is partly marked by the tool that placed it; the `--align rhubarb`
  runs are the independent check.

  Two earlier recorded clips (mum, 9.4 s; dad, 7.9 s, "We've got you.
  Fifteen seconds. Go, go!") have no licence on record, so they are not
  committed and not in CI. Their numbers below are local, for comparison
  with the first version of this page, and their reference timing comes
  from Rhubarb's recognizer.
- **Tools.** Rhubarb Lip Sync 1.13.0 (MIT) runs as an external program,
  installed from its release and checksummed, never vendored. The Montreal
  Forced Aligner 3.4.5 made the committed TextGrids once; CI doesn't run
  it.

## How it is measured

`crates/motion-sdk-export/tests/lipsync_face.rs`:

- **Sync.** The Pearson correlation between the voice's RMS energy and
  `jawOpen` (100 frames per second), at lag 0, and the best value within
  ±150 ms. A positive lag means the mouth leads. (Until this version the
  code had the sign the other way round, so the first version of this page
  reported a mouth that led by 30 ms as "−30 ms".) This favours a jaw driven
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
  150 ms before it, but not before the previous m, b or p ends. Negative is
  early; real lips seal a little before the burst. Lips that are already
  shut, resting in the pause before ("Bob" after the comma) or still from
  the m, b or p before ("come upon"), have no closing to time: they count
  as closed and are listed apart, out of the mean.
- **Eyes and head**, sampled at 120 Hz: blinks (lids more than half shut,
  their count, mean and spread of length), saccades (eye turning faster
  than 20°/s), looks away (the eyes more than 5° from where they
  usually rest, for at least 150 ms), head range around its mean, pitch range, and mean and
  95th-percentile angular speed, and the highest brow and cheek weights.
- **Frames.** A 1080p frame at every sample. `contact-sheet.mjs` lays them
  out per class next to the phoneme.

CI (job `export (face eval)`, artifact **`face-eval`**) regenerates the
committed scenes and reference files and fails if they differ, and builds
the ICT head. On each of the three lines it runs four Rocketbox variants:
`before`, `after`, and both with Rhubarb instead of the phone timings
(`before-rhubarb`: Rhubarb's cues; `after-rhubarb`: `--align rhubarb`).
The recorded clips' runs are labelled `female-…` and `male-…`. With the
ICT head that is 13 runs in one `eval.json`. It uploads:

- `eval.json`, `face-eval.txt`, the frames and a contact sheet per line
  and head
- `face-before.mp4` and `face-after.mp4` (synthetic line) and
  `face-female-before.mp4` and `face-female-after.mp4` (the longest
  recorded clip), each 1920×1080 with the voice, and `face-ict.mp4`
- `face-before-vs-after.mp4` and `face-female-before-vs-after.mp4`: before
  and after side by side at full size, 3840×1080, with the voice

The test asserts the results, so a regression fails CI:

- On every line the jaw follows the loudness at least as well as the old
  mouth on the same line and cues (`after` r ≥ `before` r, `after-rhubarb`
  r ≥ `before-rhubarb` r), and over a fixed floor: 0.78 (the old mouth's
  value) on the synthetic line on both heads, 0.70 on the female clip and
  0.50 on the male one.
- With phone timings the new mouth makes at least as many M/B/P, F/V and
  O/U shapes as the old one on each line, and more shapes overall.
- On the synthetic line: every M/B/P and F/V right, at least 4 of 5 O/U.
  On every line with phone timings: every M/B/P right and closed, with a
  mean closure error under 35 ms.
- On the synthetic line: at least two blinks of different lengths, a look
  away, and head motion over 3° but under 60°/s at its peak.

## Results

### Synthetic line, Rocketbox head

| | Before | After |
| --- | ---: | ---: |
| jaw vs loudness r, lag 0 (best) | 0.78 (0.78 at 0 ms) | **0.81** (0.83 at +20 ms) |
| M/B/P | 4/4 | 4/4 |
| F/V | 0/2 | **2/2** |
| O/U | 3/5 | **5/5** |
| A/E | 3/4 | 3/4 |
| lip closure vs sound start, mean (mean \|error\|) | +25 ms (25 ms), 1 already shut | **−8 ms (8 ms)**, 1 already shut |
| blinks, length | 2, 138 ± 37 ms | 3, 147 ± 8 ms |
| saccades, mean size, eyes still between | 4, 1.9°, 1.09 s | 16, 5.1°, 0.27 s |
| looks away | 0 | 4 |
| head range (pitch range) | 1.7° (1.3°) | 4.9° (6.3°) |
| head speed, mean / peak | 1.1 / 2.7°/s | 10.4 / 32.8°/s |
| brows / cheeks, highest weight | 0 / 0 | 0.15 / 0.15 |

"Before" is the earlier scene and cues evaluated on this engine, so its
jaw and shape numbers are exactly the first evaluation's. Its blinks and
saccades already use the new length distributions and the saccade fix, which
apply to every face, not only with `speech`. On the earlier engine the same
scene blinked once (108 ms, as every blink was), made 3 saccades of 2.0° on
average and kept its head within 2.0° at 1.1°/s.

The old mouth closed 25 ms after an m, b or p began. The new one seals 5–10
ms before it, as lips do, because a closure's dominance beats its
neighbours' and starts on its own short lead. F/V now reaches the teeth
however short the sound, and O/U rounds from the consonant before it.

The jaw follows the voice more closely than before (0.81 against 0.78). In
the previous version of this mouth it fell to 0.63: the jaw was mixed by
dominance like the lips, more slowly, and its long tails smeared each
opening across the syllables around it. Taking each stage apart on this
line, the cues' own jaw targets as steps reached 0.76, crossfading them
0.81, and dominance mixing 0.63 (0.71 without its lead). Now the jaw
crossfades from sound to sound, and only closures and F/V pull it to their
own opening, as strongly as they win the lips. That keeps every shape and
closure gain above.

With Rhubarb in place of the phone timings, its recognizer hears the
formant voice wrongly (2 of 8 words; the CLI warns about this):

| | Before, Rhubarb cues | After, `--align rhubarb` |
| --- | ---: | ---: |
| r, lag 0 | 0.55 | **0.77** |
| M/B/P, F/V, O/U, A/E | 1/4, 0/2, 3/5, 1/4 | 1/4, 0/2, 5/5, 1/4 |
| lips closed | 2/4 (1 on cue at +85 ms, 1 already shut) | 1/4 (already shut) |

Where Rhubarb heard only noise the mouth follows loudness, and where its log
leaves a gap between phones (it leaves pauses out) the mouth now rests
instead of holding the last shape across the pause. That took this run's r
from 0.56 to 0.77. The misplaced words still put the wrong shapes in: phone
timings from the TTS engine are the way to drive synthesized speech.

### Synthetic line, ICT head

| | After |
| --- | ---: |
| r, lag 0 (best) | 0.81 (0.83 at +20 ms) |
| M/B/P, F/V, O/U, A/E | 4/4, 2/2, 4/5, 3/4 |
| lip closure, mean (mean \|error\|) | −8 ms (8 ms), 1 already shut |
| blinks, length | 4, 100 ± 32 ms |
| saccades, looks away | 16 (mean 4.8°), 3 |
| head range (pitch), speed mean / peak | 6.8° (7.3°), 10.6 / 32.6°/s |

The same cues work on a head built by different people with different shape
sculpts. The O/U miss is the "o" in "more", rounded to 0.39 against the 0.4
bar: this scene keeps the built-in shape table for rounding, which rounds a
little less than the Rocketbox scene's retuned shapes.

### Recorded clips (LibriSpeech, in CI), Rocketbox head

"Before" is the before scene, "after" the after scene. "Phones" uses the
committed alignment (`--phonemes`), "Rhubarb" Rhubarb's cues (before) or its
alignment of the transcript (after), and the old mouth uses the built-in
estimator.

| Clip | Run | r, lag 0 (best) | M/B/P | F/V | O/U | A/E | closure, mean (mean \|error\|) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| female | before, built-in | 0.40 (0.44 at −40 ms) | 1/7 | 0/10 | 0/4 | 10/10 | 1 of 7 closed, −35 ms |
| female | after, phones | **0.75** (0.75 at 0 ms) | **7/7** | **9/10** | **4/4** | 7/10 | 7/7, **−13 ms (13 ms)** |
| female | before, Rhubarb | 0.32 (0.40 at +50 ms) | 7/7 | 4/10 | 4/4 | 4/10 | 7/7, −76 ms (76 ms) |
| female | after, Rhubarb | **0.71** (0.71 at +10 ms) | 7/7 | **9/10** | 4/4 | 5/10 | 7/7, **−21 ms (21 ms)** |
| male | before, built-in | 0.43 (0.43 at 0 ms) | 1/5 | 0/2 | 0/7 | 6/9 | 2 of 5 closed, −150 ms |
| male | after, phones | **0.52** (0.52 at +10 ms) | **5/5** | **1/2** | **7/7** | 4/9 | 5/5, **−16 ms (16 ms)**, 1 already shut |
| male | before, Rhubarb | 0.23 (0.25 at +30 ms) | 4/5 | 1/2 | 6/7 | 5/9 | 4/5, −56 ms (56 ms) |
| male | after, Rhubarb | **0.55** (0.55 at +10 ms) | **5/5** | **2/2** | 6/7 | 4/9 | 4/5, −34 ms (34 ms) |

| Clip | Run | blinks | saccades, eyes still between | looks away | head range (pitch), peak speed | brows |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| female | before | 3, 125 ± 35 ms | 6 of 1.5°, 1.24 s | 0 | 1.7° (1.4°), 2.1°/s | 0 |
| female | after, phones | 5, 110 ± 38 ms | 21 of 3.1°, 0.33 s | 2 | 4.5° (7.8°), 36.4°/s | 0.50 |
| male | before | 3, 125 ± 35 ms | 5 of 1.5°, 1.29 s | 0 | 1.7° (1.4°), 2.3°/s | 0 |
| male | after, phones | 5, 112 ± 33 ms | 20 of 3.8°, 0.31 s | 4 | 4.7° (6.6°), 36.3°/s | 0.50 |

- The jaw follows the voice better on both voices, with either source of
  timing: 0.40 to 0.75 and 0.43 to 0.52 against the old built-in mouth, and
  0.32 to 0.71 and 0.23 to 0.55 against Rhubarb's own cues.
- Every m, b and p seals, 5–25 ms early with phone timings. The "p" in
  "come upon" counts as already shut: the lips stay pressed through the
  60 ms unstressed vowel between the "m" and the "p".
- Shapes: 27 of 31 on the female clip (old 11) and 17 of 23 on the male one
  (old 7). The one class that falls is A/E: the old mouth opened wide on
  nearly everything (and so missed every F/V and rounded vowel), while the
  new one under-opens short vowels. Seven of the eight misses are vowels of
  30–70 ms ("their", "that", "and" twice, "there", "many", "any"), at jaw
  0.15–0.30 against the 0.3 bar; the eighth is "are" after "you", rounded
  to 0.44 by the vowel before it and the r after. An r now rounds only half
  as much as an o, so it rounds the vowel before it less; that was one more
  A/E hit on the male clip.
- The male F/V miss is the "f" in "father", 30 ms long: the lip reaches
  0.25 of the 0.3 roll.

### Recorded clips (local only), Rocketbox head

Mum and dad, with Rhubarb's recognizer as the reference (see Voices above).
"Old" is the before scene, "new" the after scene.

| Clip | Run | r, lag 0 (best) | M/B/P | F/V | O/U | A/E | closure |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| mum | old, built-in | 0.62 (0.63 at −20 ms) | 1/1 | 0/1 | 0/3 | 4/4 | +5 ms |
| mum | old, Rhubarb | 0.66 (0.67 at +30 ms) | 1/1 | 1/1 | 2/3 | 3/4 | −65 ms |
| mum | new, Rhubarb | **0.73** (0.73 at −10 ms) | 1/1 | 1/1 | **3/3** | 3/4 | **−15 ms** |
| mum | new, built-in | 0.62 (0.63 at −20 ms) | 1/1 | 0/1 | 0/3 | 4/4 | +5 ms |
| dad | old, built-in | 0.63 (0.65 at −30 ms) | – | 0/3 | 0/3 | 0/2 | – |
| dad | old, Rhubarb | 0.46 (0.47 at −150 ms) | – | 2/3 | 3/3 | 2/2 | – |
| dad | new, Rhubarb | **0.54** (0.54 at 0 ms) | – | **3/3** | 3/3 | 1/2 | – |
| dad | new, built-in | 0.63 (0.65 at −30 ms) | – | 0/3 | 0/3 | 0/2 | – |

The first version of this page had the new mouth at 0.58, 0.58, 0.28 and
0.60 in these four "new" rows. Three causes, each found by taking the jaw
apart stage by stage and fixed:

- the jaw's dominance mixing (above)
- with built-in cues, the after scene's track kept the `lead`, `attack` and
  `release` written for phone cues (a slower attack), and two of its shapes
  opened the jaw less than the defaults; the CLI now drops that timing when
  it writes cues without phones, and the shapes use the default jaw, so
  these rows now equal the old mouth exactly
- Rhubarb's log leaves pauses out, and the mouth held its last shape (once
  a half-open fallback) across each one, a second at a time on dad; a gap
  between phones is now a rest

With the new scene the speech-driven life adds, on these clips: the head
moves 3.8–6.2° at up to 20–30°/s instead of 1.7° at about 2°/s, the eyes look
away 4–5 times, and blinks vary in length (4–5 per clip, where the first
version had a seeded 6 s stretch without one on both).

## The eleven issues from the first evaluation, now

1. **Rounding barely read on this head.** *Fixed for timing, partly for
   looks.* Per-head `lipsync.shapes` still run the stretch shapes backwards
   for E and F (corners in), and rounding now starts in the consonant before
   it, so O/U is 5/5 on the synthetic line and 11/11 with phone timings on
   the recorded clips. This head's pout is still small; the ICT head's is better.
2. **F/V needed the teeth.** *Fixed.* G puts the upper teeth on the lower
   lip (roll lower 0.45 with upper-lip raise) and now always plays: phone
   timings and alignment place it, it has a high dominance and crowds out
   the vowel jaw, so it reaches the teeth even on a 70 ms "f". 2/2 synthetic,
   10/12 with phone timings on the recorded clips. The built-in estimator still never emits G (from audio alone
   F and S look alike), so audio-only runs still miss it.
3. **No coarticulation.** *Fixed.* `coarticulation: "dominance"` mixes every
   nearby cue by a dominance that falls off exponentially (Cohen and Massaro
   1993), with per-viseme weights: closures and F/V dominate, rounding
   spreads ahead, and closures and F/V lower the dominance of what's around
   them so they still seal. Each cue carries its own lead, attack and
   release, from the sound.
4. **The jaw did all the talking.** *Fixed.* Each phone's cue carries its
   own `jaw`, from vowel height, stress and loudness, separately from the
   lips, as in JALI (Edwards et al. 2016). The jaw crossfades between
   sounds while the lips mix by dominance, so it still follows the voice
   (r 0.81 on the synthetic line, up from 0.78).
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
   the scene, not only as measured. The caveat: a seeded interval can
   still be long (the first version had a 6 s gap on mum and dad).
9. **Eyes were too steady.** *Fixed.* The soft limit no longer flattens
   saccades: the saccade is added after the limit, and saccades take as
   long as real ones of their size (Bahill et al. 1975). Speakers look away
   5–15° at phrase starts and come back (Kendon 1967): 2–5 looks away per
   clip, 15–21 saccades of 3–6° on average, where there were 4–6 of under 2°.
10. **The head was a mannequin.** *Fixed.* Seeded nods (6° on a full accent)
    on stressed syllables, slow drift, a tilt, and about a third of each look
    away: 4.5–6.8° of range at up to 26–36°/s, where it stayed within 1.7°
    at under 3°/s. Brows lift on pitch rises (to 0.5 on both recorded
    clips) and a little on the most prominent words (Granström and House
    2005).
11. **Rendering limits.** *Partly fixed.* Skin now scatters light, has
    pores, wet lips, a mouth that darkens inside and wrinkles with the
    expression ([`SKIN.md`](SKIN.md)). Still open: low-res hair cards with a jagged outline on top, and a 1,921-vertex head
    that limits how fine the lip shapes can be.

## What still looks robotic or uncanny

From watching the side-by-sides on the synthetic line and the female clip:

- **Short vowels under-open.** The jaw now follows the voice, but vowels
  under about 60 ms don't reach their opening (A/E 7/10 and 4/9 on the
  recorded clips, where the hinge-like old mouth opened on nearly
  everything). `strength` above 1 or a larger jaw for short stressed vowels
  would help; it needs tuning on more voices.
- **The tongue** rests forward and shows, pink, in half-open vowels on both
  heads. It needs to sit lower and darker, and to rise for L, T, D and N.
- **No occlusion in the mouth**, so teeth and gums are lit like skin, and
  **skin** had a sheen, not scattering, and no wrinkles or creases when the
  brows or cheeks move. Both are addressed since by the skin material
  ([`SKIN.md`](SKIN.md)).
- **The ICT head** looks like a plaster bust: no textures, no lashes (the
  lash cards rendered as black bands, so they are left out), the lips part a
  little at rest, and its neck turns rigidly with the head because the
  model has no neck shapes or bones.
- **Rhubarb on synthesized voices** misplaces words; the aligned mouth is
  then worse than the loudness-driven one. Use the TTS engine's timings.
- **Head motion** is plausible in size and speed but follows only accents
  and phrases. It doesn't react to meaning (a shake on "no", a tilt on a
  question).

## Bottom line

The mouth now makes the right shape at the right time: closures seal 5–25 ms
before their sound, F/V reaches the teeth, rounding starts early, on two
different heads and two recorded voices, while the jaw follows the voice at
least as well as the old mouth's did. The head, eyes and brows move with the speech
instead of standing still. It reads as a talking character rather than a
hinge, but not yet as a person: the inside of the mouth, the skin and
the small opening on short vowels give it away.

The biggest remaining wins, in order:

1. mouth interior: a lower, darker tongue that rises for L/T/D/N, and
   occlusion that grows as the jaw closes
2. vowel opening tuned on more voices, so short vowels open
3. real subsurface scattering and wrinkle normals for the brows and cheeks
4. a textured second head
