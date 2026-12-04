# Littlest Tokyo

"Littlest Tokyo" by Glen Fox (https://artstation.com/artwork/1AGwX), licensed
under Creative Commons Attribution 4.0 International (CC BY 4.0,
https://creativecommons.org/licenses/by/4.0/).

These files are adapted from the version distributed with the three.js
examples (`examples/models/gltf/LittlestTokyo.glb`). Changes:

- Draco-compressed geometry decoded; vertex data quantized with
  KHR_mesh_quantization; tangents removed.
- Each mesh renamed `mat_<material>` so a scene can pick parts by material.
- Embedded images moved to separate files: `base.jpg` (base colour atlas),
  `alpha.png` (cut-out atlas), `interiors.jpg` (shop interiors) and `ao.jpg`
  (the red, ambient-occlusion channel of the original occlusion/metal-rough
  image).

No endorsement by the author is implied.
