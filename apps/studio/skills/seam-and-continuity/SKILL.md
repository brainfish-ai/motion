---
name: seam-and-continuity
description: Plan every cut with matched motion, visual carriers and an opaque stage.
category: editing
priority: p0
requires: [render_preview]
---

## Vector ledger
Before animating, write one row per seam:

| Seam frame | Out: axis, direction, speed | In: axis, direction, speed | Carrier |
| --- | --- | --- | --- |
| 96 | x, left, 0.08 units/frame | x, left, 0.08 units/frame | accent bar |

- Cut mid-motion. The outgoing side is still moving on its last frame and the incoming side is
  already moving on its first.
- Same axis, same direction, speed within 20%.
- A push in continues into a push in, never into a pull out.

## Carriers
Keep one element (bar, card, cursor, shape, color block) across the cut, within 2% of the frame
in position and size.

## Transitions
2 or 3 kinds per film, counting the hard cut. Shot transitions available: `flash`, `fade`,
`wipe`, `whip`. `dissolve` and `dip` are not supported. Use `flash` only when asked for, with its
`color` set to the ground, so no seam reads as a blank frame.

## Stage
Every shot has an opaque full-bleed ground (or `cyclorama_color`) so no seam flashes white or
black.

## Check
Previews are few (3 calls a turn by default), so put several seams on one contact sheet (up to 12
frames by default): `[c-1, c]` for each seam at frame `c`, or `[c-2, c-1, c, c+1]` for the 3
riskiest.

## Banned
| Tell | Why | Fix |
| --- | --- | --- |
| Both sides ease to a stop at the cut | The film stutters | Move the ease to the far side of each shot |
| Left exit, right-moving entrance | The eye has to reverse | Match the direction |
| A different transition at each cut | Draws attention to the editing | Hard cut by default |
| Fade to black between every scene | Reads as a slideshow | Cut on motion with a carrier |
