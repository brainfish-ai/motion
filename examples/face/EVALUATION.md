# Lip sync on a realistic face: an evaluation

What our lip sync looks like on a scanned human head instead of a cartoon,
with numbers, frames and a frank list of what still looks wrong.

- **Head:** Microsoft Rocketbox `Female_Adult_01` (MIT, see
  [`rocketbox/LICENSE.md`](rocketbox/LICENSE.md)). It has the 52 ARKit
  blend shapes, scanned colour, normal and specular maps, and a skeleton.
  The head mesh has 1,921 vertices, and its shapes move positions only, with no
  normal changes.
- **Scene:** [`examples/face-realistic.json`](../face-realistic.json), from
  [`examples/ts/face-realistic.ts`](../ts/face-realistic.ts). It is a 1080p
  close-up in three-quarter view with a soft shadowed key, a cool ambient
  fill, a catchlight point light by the lens, and two rim spots. Skin uses
  the scan's colour, normals and roughness plus a warm sheen as a stand-in
  for subsurface scattering. The `face` block adds blinks, saccades, an
  eye look-at, a wandering head look-at and breathing.
- **Engines:** the built-in estimator (`motion-sdk lipsync --engine
  builtin`, RMS energy and spectrum) and Rhubarb Lip Sync 1.13.0 (MIT,
  installed from its release, not vendored; given the transcript).
- **Voices:** the synthesized CC0 line `talk.wav` ("Hello, Bob. Five more
  apples? Oh, we knew!"), whose exact sound timings are known. It runs in CI.
  Two recorded clips were also used locally and are not committed:
  - mum: 9.4 s, three lines with short gaps
  - dad: 7.9 s, "We've got you. Fifteen seconds. Go, go!"

  For the recorded clips the reference timing of each sound comes from
  Rhubarb's own recognizer. That favours Rhubarb, so words it misheard are
  left out of the reference.

## How it is measured

`crates/motion-sdk-export/tests/lipsync_face.rs`:

- **Sync.** The Pearson correlation between the voice's RMS energy and
  `jawOpen` (100 frames per second), at lag 0, and the best value within
  ±150 ms. A positive lag means the mouth leads. This measure favours the
  built-in estimator, which sets the jaw from energy. Rhubarb's discrete
  shapes can be right and still correlate less.
- **Shapes.** Each sound with a viseme class is sampled at its middle, with a
  second try 40 ms earlier. A sample is ok when the weights make the class's
  shape:
  - M/B/P: lips sealed (pressed, jaw under 0.25)
  - F/V: lower lip rolled in, jaw under 0.2
  - O/U: pucker or funnel over 0.4
  - A/E: jaw over 0.3 and not rounded
- **Eyes and head.** Blinks (lids more than half shut), saccades (eye
  turning faster than 20°/s), and head range and speed, sampled at 120 Hz.
- **Frames.** A 1080p frame at every sample. `contact-sheet.mjs` lays them out
  per class next to the phoneme.
- **Two tables.** A scene that sets its own `lipsync.shapes` is also run with
  the engine's built-in ARKit table (`-table`), so each run shows both.

CI (job `export (face eval)`, artifact **`face-eval`**) runs both engines on
the synthetic line and uploads:

- `eval.json`, the frames and `contact-sheet.png`
- `face-builtin.mp4` and `face-rhubarb.mp4` at 1080p with the voice
- `face-builtin-vs-rhubarb.mp4`, the two side by side

## Numbers

r is the `jawOpen` vs energy correlation; "best" is the maximum within
±150 ms, with its lag. Shapes are ok/total per class. "Tuned" uses this
head's own shapes (below); "table" uses the engine's built-in table.

| Clip | Engine | r (lag 0) | best (lag) | M/B/P | F/V | O/U | A/E |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| synthetic | built-in, tuned | 0.78 | 0.78 (0 ms) | 4/4 | 0/2 | 3/5 | 3/4 |
| synthetic | built-in, table | 0.80 | 0.80 (0 ms) | 4/4 | 0/2 | 2/5 | 3/4 |
| synthetic | Rhubarb, tuned | 0.55 | 0.55 (+10 ms) | 1/4 | 0/2 | 3/5 | 1/4 |
| synthetic | Rhubarb, table | 0.55 | 0.55 (0 ms) | 1/4 | 0/2 | 3/5 | 1/4 |
| mum | built-in, tuned | 0.62 | 0.63 (+20 ms) | 1/1 | 0/1 | 0/3 | 4/4 |
| mum | built-in, table | 0.62 | 0.63 (+20 ms) | 1/1 | 0/1 | 0/3 | 4/4 |
| mum | Rhubarb, tuned | 0.66 | 0.67 (−30 ms) | 1/1 | 1/1 | 2/3 | 3/4 |
| mum | Rhubarb, table | 0.64 | 0.65 (−20 ms) | 1/1 | 1/1 | 2/3 | 3/4 |
| dad | built-in, tuned | 0.63 | 0.65 (+30 ms) | – | 0/3 | 0/3 | 0/2 |
| dad | built-in, table | 0.64 | 0.66 (+30 ms) | – | 0/3 | 0/3 | 1/2 |
| dad | Rhubarb, tuned | 0.46 | 0.47 (+150 ms) | – | 2/3 | 3/3 | 2/2 |
| dad | Rhubarb, table | 0.46 | 0.48 (+150 ms) | – | 3/3 | 3/3 | 2/2 |

On recorded speech the built-in estimator gets 5 of 17 shapes right with the
tuned shapes (6 with the table), and Rhubarb gets 14 of 17 (15 with the
table). On the synthetic line the built-in estimator does better: it gets
10 of 15 tuned (9 with the table), Rhubarb 5 of 15.

- **Built-in estimator.** It follows loudness closely, within 30 ms. Wide
  vowels open wide and closures seal.
  - It never emits the F/V shape (G) on any clip, and it emits the rounded
    shapes (E, F) only a few times on the recorded clips (mum: A 2, B 8, C 3,
    D 10, E 2; dad: A 1, B 13, C 2, D 15, E 3). So "you", "go", "fifteen"
    and "faster" are all played as open or slightly open mouths.
  - On the synthetic line, where the timings are exact, its closures start
    20–40 ms after the m, b or p begins and last 50–80 ms. Real lips close
    before the sound and hold a little longer.
- **Rhubarb.** It picks the right shape far more often on recorded speech: it
  rounds "you" and "hello", and tucks the lip for "fifteen" and "faster".
  - On the synthetic voice its recognizer fails: no closed-lips cue at all
    in "Bob", "more" or "apples".
  - On dad, the best lag sits at the edge of the search (+150 ms), so its
    timing there is loose, and its discrete shapes correlate less with
    loudness.
  - It misheard about one word per line ("Leo" as "he hello"), but the
    transcript keeps the shapes plausible.
- **Tuned shapes.** The scores barely move, because tuning changes how a
  shape looks, not which shape plays when. In the frames the difference is
  clear:
  - With the built-in table this head's O and U look like a slightly open
    mouth, and F and V like closed lips.
  - With the tuned shapes the corners come in and the lips push forward for
    O/U, and the upper teeth show over the lower lip for F/V.
  - The cost: where the built-in estimator wrongly picks a rounded cue
    ("got"), the mistake is now visible. The dad "we've" sample is marked a
    miss on a 0.22 jaw but reads right.

### Eyes and head (same on every engine: they don't depend on the cues)

| Clip | Blinks | Saccades | Head |
| --- | --- | --- | --- |
| synthetic, 5.6 s | 1, at 1.53 s | 3, mean 2.0°, eyes still 1.4 s between | within 2.0°, 1.1°/s |
| mum, 9.4 s | 3 (1.53, 7.18, 8.88 s), gaps 5.65 s and 1.69 s | 5, mean 1.3° (0.4°–3.1°), still 1.5 s between | within 2.0°, 0.8°/s |
| dad, 7.9 s | 2 | 4, mean 1.4° | within 2.0°, 0.8°/s |

Every blink is exactly 108 ms with the lids more than half shut, then 200 ms
in all.

## What looks robotic or uncanny, and the fix for each

1. **Rounding barely reads on this head.** Its `mouthPucker` moves the lips
   less than 5 mm and never brings the corners in. At full weight it looks
   like neutral, so every O and U looked like an open mouth.
   - Done here: per-head `lipsync.shapes` run the stretch shapes backwards
     for E and F (corners in), and lift the upper lip for G.
   - Better: sculpt real pucker and funnel targets with 1 cm or more of
     forward push, or drive the lip corners with bones.
2. **F/V needs the teeth.** `mouthRollLower` alone only parts the lips, and
   at full weight the lower lip sinks into a dark hole.
   - Done here: roll lower 0.45 with upper-lip raise, so the upper teeth sit
     on the lower lip.
   - In the engine: the built-in estimator must emit G at all. Use
     high-frequency energy with little voicing, and the transcript when
     there is one.
3. **No coarticulation.** Every cue reaches full weight and crossfades over
   a fixed blend, so fast syllables flap open and shut. The rounding of
   "you" starts at the vowel, not during the "y".
   - Fix: dominance-style coarticulation (each shape's weight falls off with
     its neighbours'), undershoot on short cues (scale by duration), and
     look-ahead for rounding and closures (start 50–100 ms early).
4. **The jaw does all the talking.** Openness is almost all `jawOpen`, so
   speech reads as a puppet's hinge. Real lips open and spread on their own.
   - Fix: split the aperture between jaw and `mouthUpperUp`/`mouthLowerDown`,
     and keep the jaw smaller on unstressed syllables.
   - `mouthClose` with the jaw open tears the lips. ARKit pairs it with
     `jawOpen`, so the table only uses it with the jaw shut.
5. **Tongue.** It never moves except `tongueOut` on H. It lies flat, is
   low-poly, and picks up a pink highlight from the rim lights. L, T, D, N
   and TH need the tip up (the head has `tongueUp`).
   - Fix: map those sounds to `tongueUp`, and darken the tongue with the
     mouth's openness.
6. **Teeth.** Polygonal edges, lit as brightly as the face (there is no
   ambient occlusion in the mouth, and the unshadowed rim spots reach in).
   The lower teeth almost never show.
   - Done here: the inside of the mouth is darkened in the texture and
     rough.
   - Better: occlusion that grows with jaw closure, shadowed rims, and a
     teeth material that is darker toward the back.
7. **Cheeks and lip corners don't take part.** No cheek raise on stressed
   vowels, no corner pull or dimple, and no creases, because the shapes
   carry no normal changes.
   - Fix: small `cheekSquint`/`mouthSmile`/`mouthDimple` on stressed
     syllables (voice energy peaks), and normal-map changes per shape.
8. **Blinks are metronomic.** Same length every time, not tied to anything,
   and one 5.65 s stare.
   - Fix: vary the length (150–400 ms, opening slower than closing), blink
     on large gaze shifts and at phrase ends, allow occasional double
     blinks, and lower the upper lids when the eyes look down.
9. **Eyes are too steady.** About one saccade every 2 s, 1.3° on average,
   always back to the listener. A speaker looks away 5–15° at the start of
   a phrase and comes back at its end, with small saccades in between.
   - Engine flaw: the eye range's soft limit flattens saccades near its
     edge. Eyes held on the lens sat 30° round and lost them almost
     entirely (0 measured), so the scene now looks at a listener beside the
     lens.
   - Fix: add the saccade after the limit, and add speech-driven gaze
     aversion.
10. **The head is a mannequin.** It stays within 2° at under 1°/s. Talking
    heads nod and tilt 5–10° on stressed syllables.
    - Fix: drive head pitch and roll from the voice's energy envelope, with
      seeded noise, and lift the brows (`browInnerUp`) on pitch rises.
11. **Rendering limits.**
    - The skin's sheen is not real subsurface scattering, so the ears and
      nostrils don't glow.
    - The hair cards are low-res and the top of the head shows a jagged
      outline.
    - The 1,921-vertex head limits how fine the lip shapes can be.

## Bottom line

On recorded speech the mouth follows the voice within 30 ms, and wide vowels
and closures read well at a conversational distance. It still reads as a
game character, not a person:

- With the built-in estimator the face mostly hinges open and shut.
- With Rhubarb and this head's tuned shapes the right shapes appear (rounded
  "you", teeth on lip for "fifteen"), but without coarticulation they snap.
- The still head, metronomic blinks and small saccades give away the rest.

The biggest wins, in order:

1. coarticulation with look-ahead
2. head and brow motion from the voice
3. F/V and rounding in the built-in estimator
4. per-head shapes, or better sculpted targets
