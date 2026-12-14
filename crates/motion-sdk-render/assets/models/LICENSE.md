# Hand models

## `human-hand.glb` and `human-hand/`

The procedural human hand used by `examples/ts/physics-hand.ts`: skin and nail
meshes, skin weights, the `grip` morph target and the 2K albedo, normal,
occlusion-roughness, shape and zone maps.

- **Source:** original work, generated entirely by code in this repository
  (`humanHand` in `packages/scene/src/kits/hand/`). No scans, photographs,
  third-party meshes or AI-generated images are involved.
- **Licence:** MIT OR Apache-2.0, like the rest of the repository.

Rebuild with `node scripts/gen-human-hand.ts` (needs `ffmpeg` with libwebp on PATH
for the maps). The output is deterministic for a given seed.
