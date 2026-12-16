# Skin on the realistic face

What the skin material (`materials.<id>.skin`, docs:
[`features/skin.mdx`](../../apps/docs/content/docs/features/skin.mdx)) does to
[`examples/face-realistic.json`](../face-realistic.json), the Rocketbox head
(MIT, [`rocketbox/LICENSE.md`](rocketbox/LICENSE.md)).

**Before:** the scan's 2048 px colour map stored at the default 1024 px, its normal
and roughness maps, and a warm sheen standing in for scattering. The skin
was waxy and even, the lips were a change of colour, the inside of the mouth was a
flat dark hole with bright teeth, and the face didn't crease when it smiled.

**After:** the same maps (stored at 2048 px, the colour with its teeth, gums and tongue repainted)
plus `skin`, with maps baked from the mesh by
[`rocketbox/skin.ts`](rocketbox/skin.ts) (`skinMaps` in `@motion-sdk/scene/kits`):

- scattering pre-integrated over curvature, with per-channel normals and a
  red fringe at shadow edges, and light through the thin ears;
- tiling pores and fine lines, an oily forehead, nose and chin against
  matte cheeks, and a second, sharper highlight for the oil;
- lips with a wet layer, fine vertical creases and a rolled edge;
- a mouth that darkens with depth and lets light in only as far as it is
  open, enamel that passes light at the edges, and wet gums and tongue (the
  tongue rises for T, D, N, S and L, TH through the scene's viseme shapes);
- forehead lines, crow's feet and folds from nose to mouth that deepen with
  the head's brow, squint and smile blend shapes.

Every map is measured from the mesh and its blend shapes or generated: no
scans or third-party data beyond the MIT avatar itself.

## Frames

From `MOTION_SDK_SKIN_EVAL=target/skin-eval cargo test -p motion-sdk-render --test skin_face`,
1920x1080:

- `before_{0.8,2,2.8}.png`, `after_{0.8,2,2.8}.png`: mid-word with the mouth
  open, between words, and a closed mouth.
- `before_expression.png`, `after_expression.png`: smiling (0.9), brows raised
  (0.8 to 0.9), squinting (0.6), with no lip sync, speech or blinks.
- `<part>_on.png`, `<part>_off.png`: the frame with and without each part.

## Numbers

Each part is turned off on its own and compared with the full skin at the
open-mouth frame (t = 0.8), and wrinkles on the expression. "Changed" pixels
moved by more than 2 luma levels (of 255). Detail is the mean absolute
Laplacian of luma. From `eval.json`, 1920x1080:

| Part off | Changed px | Measure | With | Without |
| --- | ---: | --- | ---: | ---: |
| Scattering | 74,710 | red minus blue, shadow side | 77.5 | 75.9 |
| Pores | 64,504 | detail over the face | 7.49 | 5.81 |
| Wet lips | 4,908 | brightest highlight (luma) | 251.7 | 225.4 |
| Mouth occlusion | 13,331 | mean luma change | -22.6 | |
| Wrinkles (expression) | 16,785 | detail where they show | 6.54 | 6.35 |
| Wrinkles (neutral face) | 0 | | | |

Between the before and after scenes at t = 2, 289,635 of 2,073,600 pixels
change.

The test checks each of these in CI at 960x540: scattering warms the shadow
side, pores add at least 2% detail, the lips' highlight is brighter, the
mouth is darker inside, wrinkles add at least 1% detail with the expression
and change nothing on a neutral face.

**Frame time**, the same test, three frames after a warm-up on Mesa's software
rasterizer (lavapipe, CPU only): 123 ms before, 202 ms with skin. That is
the cost on a CPU renderer; a GPU's will be far lower.

## Still open

- The head has 1,921 vertices, so the lips' silhouette and the folds' shape
  are coarse up close; wrinkles and creases are in the normal only.
- Pores are a tiling pattern, not a scan: they don't follow the face's own
  pore direction.
- Scattering is local (curvature and shadow edges), not a screen-space blur,
  so light doesn't bleed across a hard shadow from another part of the head.
- The teeth are a single repainted colour with gaps darkened, not modelled
  individually.
