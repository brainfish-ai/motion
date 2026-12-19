# Medieval Stone Tower Strike: source textures and provenance

All textures in this folder are **AI-generated** with **Nano Banana 3**
(`google/gemini-nano-banana-3`, via Vercel AI Gateway) on 2026-12-17 for
`examples/ts/physics-tower-strike.ts`. Every image was generated from original
prompts with no photographs, scans, or third-party artwork; **commercial use
is permitted**. They are original works distributed under the repository's
licence (**MIT OR Apache-2.0**).

## Pipeline

- **Tileable PBR sets (`*_albedo.webp`, `*_normal.webp`, `*_orm.webp`):**
  1. Each base albedo was generated at 1:1 (`2K` requested, 1024 x 1024 native)
     with flat, shadow-free overcast lighting and tileable edges.
  2. Low-frequency illumination was flattened in linear light (delighted), wrap
     seams were checked with an offset-by-half test, and any seam crossing the
     threshold was rolled by 50% and repaired in place by Nano Banana 3 as an
     image edit.
  3. Tangent-space OpenGL `+Y` normal maps (`1024 x 1024`, WebP quality 92)
     and packed glTF ORM maps (`512 x 512`, WebP quality 90: R = cavity
     ambient occlusion, G = roughness, B = metalness 0) were derived from each
     delighted albedo's multi-scale luminance relief.
- **Golden-hour sky panorama (`sky_golden_pano.jpg`):**
  Generated with `skills/motion-sdk-ai-textures/gen_texture.py --panorama`
  (21:9 4K request converted to a seamless 2:1 equirectangular panorama with
  horizontal wrap-seam blending and pole softening), saved at `2048 x 1024`.

## Prompts

Shared tileable suffix:

> Seamless tileable texture, photographed straight on, orthographic top-down
> view, flat even diffuse overcast lighting, no shadows, no specular
> highlights, no vignette, no perspective, no text, no logos, no watermark,
> edges wrap seamlessly on all four sides, uniform detail across the whole
> frame, photoreal, high detail.

1. **Dressed medieval limestone (`ashlar_stone_*.webp`):**

   > Close-up of a single continuous dressed medieval limestone ashlar stone
   > face, warm grey-buff and pale ochre limestone with subtle diagonal
   > medieval chisel tooling marks, fine natural pores and pitting, faint
   > weathered lime mortar dust, delicate mineral veins and tiny specks of pale
   > lichen, continuous monolithic stone slab surface with NO brick grid and NO
   > dividing lines.

2. **Aged mossy masonry with recessed mortar (`ashlar_aged_*.webp`):**

   > Ancient medieval castle weathered grey-ochre limestone and granite ashlar
   > masonry with aged recessed cream lime mortar joints, rough chipped stone
   > edges, subtle dark damp weathering streaks and small patches of muted
   > olive-green moss in the crevices, coarse irregular hand-cut stone blocks.

3. **Highland granite boulder with lichen (`boulder_granite_*.webp`):**

   > Rough fractured dark grey highland granite boulder rock surface with
   > coarse crystalline mineral grain, natural cracks, weathered fissures, and
   > organic patches of pale yellow-green and silvery-white crustose lichen.

4. **Rocky grassy highland hillside ground (`hillside_ground_*.webp`):**

   > Wild highland hillside ground seen straight down from above: weathered
   > muted olive-green and dry golden-brown meadow grass tufts interspersed
   > with dark earthy soil, small scattered grey granite pebbles and exposed
   > mossy grey bedrock patches.

5. **Golden-hour highland sky panorama (`sky_golden_pano.jpg`):**

   > Equirectangular 360 degree sky panorama over rolling distant misty
   > highland moorland hills at golden hour, low warm late-afternoon sun
   > glowing near the horizon at 22 degrees elevation, rich deep steel-blue
   > upper zenith sky transitioning to warm amber-gold horizon haze, scattered
   > natural sunlit cumulus and cirrus clouds catching warm gold on their
   > undersides and cool slate-blue in their shadows, horizon centred strictly
   > along the vertical middle, seamless horizontal wrap, photographic HDRI sky
   > dome look, no foreground objects, no buildings, no trees close to camera,
   > no text, no logos, no watermark.

6. **Highland meadow grass turf (`grass_moor_*.webp`):**

   Copied from the repository's Nano Banana 3 material library
   (`assets/library/materials/grass-lawn.*.webp`, MIT OR Apache-2.0):

   > Dense green lawn grass seen from directly above with a little clover and a
   > few dry blades.

7. **Weathered cracked highland rock (`rock_weathered_*.webp`):**

   Copied from the repository's Nano Banana 3 material library
   (`assets/library/materials/rock-granite.*.webp`, MIT OR Apache-2.0):

   > Weathered grey granite rock face with cracks, rough grain and pale lichen
   > patches.

## Procedural geometry

- `tower_meshes.glb` is generated deterministically from
  `examples/ts/physics-tower-strike.ts --write-glb` (MIT OR Apache-2.0). It
  packs 24 irregular, rough-hewn quarry-stone archetypes (`stone_s0..5`,
  `stone_m0..5`, `stone_l0..5`, and fractured inner-core fieldstones
  `rubble_0..5`), two angular granite scree archetypes (`scree_0..1`), and a
  16-blade highland sedge tuft (`grass_tuft`).
