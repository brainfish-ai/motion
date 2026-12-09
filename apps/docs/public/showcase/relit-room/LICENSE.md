# Relit room: source images and provenance

Source images generated with **Nano Banana 3** (Google's Gemini image model,
`google/gemini-nano-banana-3`, called through OpenRouter) for
`examples/ts/relit-room.ts`. The room is an original design made from the
prompts below; no photographs or third-party artwork were used. Google does not
claim ownership of content generated through the Gemini API; the derived files
here are MIT OR Apache-2.0 like the rest of the repo.

Three 16:9 images at 2K, made by `examples/gen/gen_relit_room_maps.py` from the
generated 2720 x 1530 images, each downscaled to 2048 x 1152:

- `room.jpg`: the room photo, used as the colour map.
- `normal.jpg`: the tangent-space normal map Nano Banana 3 drew from the photo,
  renormalised per pixel.
- `roughness.jpg`: the greyscale roughness map Nano Banana 3 drew from the
  photo, packed into the green channel of a glTF metallicRoughness texture.

The lighting in the film is the engine's: one point light and a dim ambient
fill on a single flat plane. Nothing in the images was relit by the image model.

## Prompts

1. Room (`room.jpg`), 16:9, 2K:

   > A cosy cluttered clockmaker's workbench nook inside an old attic workshop,
   > seen straight on at eye level: a heavy wooden workbench across the lower
   > third with brass gears, small open pocket-watch movements, tweezers, a
   > jeweller's loupe, coiled springs and a ceramic mug; above it a wall of
   > wooden shelves and pigeonholes with glass jars of screws, old mantel
   > clocks, rolled blueprints, a few books and potted trailing plants; a
   > pegboard with hand tools on the left; exposed brick on the right; rich
   > textures of wood grain, brass, glass, paper and brick. Photographed under
   > perfectly flat, even, dim diffuse light with no visible light sources, no
   > lamps switched on, no windows, no strong shadows and no bright highlights,
   > like a texture capture for relighting. Original design, photorealistic,
   > 16:9, no text, no logos.

2. Normal map (`normal.jpg`), sent with the room image as the reference:

   > Convert this photo into its tangent-space surface normal map,
   > pixel-aligned with exactly the same framing, composition and every object
   > in the same place: OpenGL convention, red = surface facing right, green =
   > surface facing up, blue = facing the camera; flat surfaces facing the
   > camera are exactly RGB (128,128,255) lavender blue; capture the wood
   > grain, brick and mortar relief, the curvature of jars, clocks, mugs and
   > gears, and the edges of shelves and tools. Output only the normal map, no
   > shading, no text.

3. Roughness map (`roughness.jpg`), sent with the room image as the reference:

   > Convert this photo into its greyscale roughness map, pixel-aligned with
   > exactly the same framing, composition and every object in the same place:
   > black = perfectly smooth and glossy (glass jars, polished brass, clock
   > glass, glazed ceramic, metal tools), white = completely rough and matte
   > (brick, mortar, raw wood, paper, plaster, soil), mid greys in between
   > (worn varnished wood about 60% grey). Flat greyscale data only, no
   > shading, no lighting, no shadows, no text.

Image models are not deterministic, so a new run gives a different room and
maps that need checking: the normal map must keep green pointing up (light from
above should brighten the bench top).
