# Clay robot turnaround: source image and provenance

Source image generated with **Nano Banana 3** (Google's Gemini image model,
`google/gemini-nano-banana-3`, called through OpenRouter) for
`examples/ts/clay-robot-turnaround.ts`. The character is an original design made
from the prompt below; no reference images, photographs or third-party artwork
were used. Google does not claim ownership of content generated through the
Gemini API; the derived files here are MIT OR Apache-2.0 like the rest of the repo.

- `turnaround.png`: 2048 x 1024 RGBA atlas, 4 x 2 cells of 512 (front first,
  then counter-clockwise seen from above), quantised to 256 colours (about
  230 KB). Made from the generated 2720 x 1530 sheet by
  `examples/gen/gen_clay_robot_atlas.py`: chroma-key with despill, crop each
  view to its silhouette, one shared scale, common baseline.

## Prompt

One image, 16:9, 2K, thinking effort high:

> Character turnaround sprite sheet of ONE original character, identical in
> every cell: a stubby clay-toy robot cook, round mustard-yellow body, teal
> knitted scarf, cream dome head with one large round amber eye and a tiny
> chef-hat-shaped antenna, two short stubby legs, small mitten hands. Eight
> full-body views in a strict grid of 4 columns by 2 rows, each cell the same
> size with the whole character visible, standing on the same baseline, same
> scale, every cell with a perfectly flat pure chroma green (#00FF00) background
> and no shadows, no floor, no text, no grid lines. Rotating the camera
> counter-clockwise around the character as seen from above, in reading order:
> row 1: front view, three-quarter front view toward the character's left side,
> left side profile, three-quarter back view from the left; row 2: back view,
> three-quarter back view from the right, right side profile, three-quarter
> front view from the right. Soft even studio lighting, soft 3D clay render.

The reading order matches what `flipbook(..., { by: "angle" })` expects. Image
models are not deterministic, so a new run gives a different robot; check that
the eight views really are in this order before slicing.
