# Three materials, one light: source textures and provenance

Textures generated with **Nano Banana 3** (Google's Gemini image model,
`google/gemini-nano-banana-3`, called through OpenRouter), 1:1 at 1K, for
`examples/ts/three-materials.ts`. They are original and were made from the
prompts below; no photographs or third-party artwork were used. Google does
not claim ownership of content generated through the Gemini API; the derived
files here are MIT OR Apache-2.0 like the rest of the repo.

For each material Nano Banana 3 drew the colour texture first. Then that
texture was sent back twice as the reference: once for its normal map and
once for its roughness map. So all nine maps are the model's.
`examples/gen/gen_three_materials_maps.py` downscales them to 1024 x 1024,
renormalises the normal maps (`<m>_normal.jpg`) and packs each roughness map
into the green channel of a glTF metallicRoughness texture (`<m>_mr.jpg`).
The one thing the script adds is the copper's metal mask (blue channel): bare
copper is metal, the green patina is not, read from the colour map.

The light, the shapes, the turning and the camera are the scene's.

## Prompts

Colour textures, each the template

> A seamless tileable square PBR texture: the flat-lit albedo (base colour)
> of {what}, seen straight on, filling the whole frame edge to edge, evenly
> lit with no shadows, no highlights, no reflections and no perspective;
> opposite edges match so it tiles without seams. Original, no text, no
> logos.

with `{what}` as:

1. Hammered copper (sphere), `copper.jpg`:

   > hammered copper sheet metal with small round hammer dents, warm polished
   > copper with patches of pale green verdigris patina in the low spots

2. Worn leather (torus knot), `leather.jpg`:

   > worn oxblood red leather with a fine pebbled grain, soft creases and
   > lighter scuffed patches

3. Painted crate wood (crate), `crate.jpg`:

   > the face of an old wooden crate: four horizontal planks with gaps between
   > them, a diagonal brace, flaking teal-blue paint over grey weathered wood,
   > and rusty nail heads at the plank ends

Normal maps (`<m>_normal.jpg`), sent with the colour texture as the reference:

> Turn this texture into its tangent-space normal map in the OpenGL
> convention, pixel-aligned with it (same layout, same size, every feature
> in the same place): flat areas are lavender blue #8080FF, slopes facing
> right are more red, slopes facing up are more green, from the surface
> relief only. A normal map only: none of the original colours, no lighting,
> no text.

Roughness maps (`<m>_mr.jpg`, green), sent with the colour texture as the
reference, the template

> Turn this texture into its roughness map, pixel-aligned with it (same
> layout, same size, every feature in the same place): a grayscale image
> where white is rough and matte and black is smooth and shiny. {hint}
> Grayscale only, no shading, no lighting, no text.

with `{hint}` as:

- copper: Polished copper is dark grey, the dents slightly lighter, the green patina near white.
- leather: The leather is mid grey, the scuffed patches lighter, the creases a little darker and smoother.
- crate: Bare weathered wood is near white, the flaking paint mid grey, the nail heads light grey.

Image models are not deterministic, so a new run gives different textures.
