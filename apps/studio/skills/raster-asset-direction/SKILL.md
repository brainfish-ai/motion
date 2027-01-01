---
name: raster-asset-direction
description: Direct generated raster plates with one locked style line and a seed image.
category: assets
priority: p0
requires: [generate_asset, generate_svg, render_preview]
---

## Lock the style once
Write one `STYLE` line per project and start every image prompt with it:

`STYLE: flat editorial illustration, 2 px ink line #17181c, fills #f6f3ec and #d9481f, soft single-direction shadow, no text, no logos`

Take the colors from the LOOK line. Save the STYLE line to project notes.

## Seed, then batch
1. Generate one seed plate, place it and preview it. Regenerate until line weight, palette and
   shading match.
2. Pass the seed path in `refs` (or `seed_ref` for a batch) for every later plate.
3. State subject, framing and background per plate. Change nothing in the STYLE line.

## Inspect before use
An asset result is text only: it names the file, not what is in it. Place the plate, then call
`render_preview` to see it. Reject it for: garbled or invented text,
any logo, extra fingers or broken objects, a palette off the LOOK line, a busy background
behind where type will sit.

## Raster or vector
Use `generate_svg` for icons, marks, diagrams, UI shapes and anything drawn on or scaled past
100%. Use raster plates for texture, characters and scenes.

## Banned
| Tell | Why | Fix |
| --- | --- | --- |
| Glossy 3D render with bloom | The default look of generated art | Flat editorial illustration |
| A different style per plate | Reads as a collage | Same STYLE line and seed in `refs` |
| Words or UI drawn inside the image | Letters come out wrong | Real text nodes and real screenshots |
| An invented logo | False brand | Use a labelled placeholder and ask for the real file in your reply |
