# Depth lane: source images and provenance

Source images generated with **Nano Banana 3** (Google's Gemini image model,
`google/gemini-nano-banana-3`, called through OpenRouter) for
`examples/ts/depth-lane.ts`. The lane is an original design made from the
prompts below; no photographs or third-party artwork were used. Google does not
claim ownership of content generated through the Gemini API; the derived files
here are MIT OR Apache-2.0 like the rest of the repo.

`examples/gen/gen_depth_lane_mesh.py` made both files from the two generated
2720 x 1530 images:

- `lane.jpg`: the photo, downscaled to 2048 x 1152, used as the colour map.
- `lane.glb`: a 192 x 108 grid (21,037 vertices) whose vertices are pushed out
  along their camera rays by the depth map (read as inverse depth, 4.5 to 30
  units from the camera), with normals from the displaced surface. The depth
  map itself is not shipped; only the mesh built from it.

The lighting and the camera move are the engine's. The mesh is a single depth
layer: there is nothing behind near objects or past the picture's edges, so
the scene keeps its camera close to the capture view.

## Prompts

1. Photo, 16:9, 2K:

   > A narrow cobbled hillside lane climbing away from the viewer between old
   > whitewashed stone houses, seen from the bottom of the lane at eye level:
   > worn stone steps, terracotta pots with geraniums and a lemon tree in the
   > foreground on the left, a blue wooden door and a wrought-iron balcony on
   > the right, a stone arch spanning the lane in the middle distance, a
   > bicycle leaning against a wall, unlit hanging lanterns, laundry line, and
   > a small sliver of pale sky at the top. Strong sense of depth with clear
   > near, middle and far layers. Photographed under flat, soft, even overcast
   > light, no harsh shadows, no lights switched on, no people. Original
   > design, photorealistic, 16:9, no text, no logos.

2. Depth map, sent with the photo as the reference:

   > Convert this photo into its depth map, pixel-aligned with exactly the same
   > framing, composition and every object in the same place: greyscale, pure
   > white = closest to the camera, pure black = farthest (the sky is pure
   > black), smooth continuous gradients along the walls, steps and cobbles
   > receding into the distance, crisp edges where nearer objects (flower
   > pots, lemon tree, balcony, door frame, arch, bicycle, lantern) overlap
   > things behind them. Flat greyscale depth data only, no texture detail, no
   > shading, no lighting, no text.

Image models are not deterministic, so a new run gives a different lane and a
depth map whose range may need `Z_NEAR` and `Z_FAR` in the script adjusting.
