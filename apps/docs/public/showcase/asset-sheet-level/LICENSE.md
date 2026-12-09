# Asset sheet level: source image and provenance

Every picture in `examples/ts/asset-sheet-level.ts` was cut from **one** asset
sheet generated with **Nano Banana 3** (Google's Gemini image model,
`google/gemini-nano-banana-3`, called through OpenRouter), 3:2 at 2K. The
designs are original and were made from the prompt below; no photographs or
third-party artwork were used. Google does not claim ownership of content
generated through the Gemini API; the derived files here are MIT OR
Apache-2.0 like the rest of the repo.

The sheet is a 3 x 2 grid of square cells on flat chroma green:

| | column 1 | column 2 | column 3 |
| --- | --- | --- | --- |
| row 1 | small tracked robot | wooden crate face | metal crate face |
| row 2 | grass tile | tree | mossy boulder |

`examples/gen/gen_asset_sheet_level.py` slices it: the robot, tree and boulder
are keyed to alpha and quantised (`robot.png`, `tree.png`, `rock.png`), the
crate faces are cropped square (`crate_wood.jpg`, `crate_metal.jpg`), and the
middle of the grass cell is mirrored 2 x 2 so it tiles (`grass.jpg`). The sheet
itself is not shipped.

What the engine adds: the crates are real boxes with a crate face on every
side, stacked as dynamic box bodies; the robot is a billboard on a heavy box
body that drives in and knocks the stack over; trees and boulders are
billboards. Physics, shadows, the sky and the camera are the scene's.

## Prompt

The exact wording of the prompt was not kept. It asked for:

> A game asset sheet in a clean, colourful, hand-painted 2.5D cartoon game
> style, laid out as a 3 x 2 grid of equal square cells on perfectly flat pure
> chroma green (#00FF00), one asset per cell, centred with margin, no text and
> no logos. Row 1: a small original orange-and-cream robot on caterpillar
> tracks with one round blue camera eye, seen from the side; a wooden crate
> face seen straight on; a riveted teal metal crate face with a yellow and
> black hazard stripe, seen straight on. Row 2: a square top-down tile of short
> grass with a few small wild flowers that fills its whole cell; a round leafy
> tree; a grey boulder with moss.

Image models are not deterministic, so a new run gives a different sheet, and
the billboard sizes in the scene (`ASPECT`) may need updating.
