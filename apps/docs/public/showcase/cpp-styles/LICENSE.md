# cpp-3d-styles Procedural Showcase Meshes

Original procedural 3D meshes generated deterministically in TypeScript by
`examples/scripts/build-cpp-meshes.ts` using `@motion-sdk/mesh-gen` and
`@motion-sdk/scene/model` (`npm run build:cpp-meshes` regenerates all 16 files;
`npm run verify:cpp-meshes` checks byte-for-byte determinism).

No third-party scans, models, or textures are included in the 16 procedural
`<id>.glb` files.

## Sourced Third-Party Showcase Assets

- **`136-knight.glb`** — Derived from **"Full Plate Medieval Knight"** by
  [Stuffin3D](https://stuffin3d.com/en/model/medieval-knight), licensed
  [CC0 1.0 Universal (Public Domain)](https://creativecommons.org/publicdomain/zero/1.0/).
  Modifications: stripped original broadsword and 2K PBR PNG textures,
  partitioned into 7 named submeshes for Motion SDK native `cel()` materials,
  added helmet plume, gold trim accents, flared skirt faulds, and cup-hilt
  fencing rapier, rigged with a 20-bone glTF 2.0 humanoid skeleton, and baked
  with 6 fencing animation clips (`HeroDuel`, `RedLunge`, `Guard`, `Clash`,
  `Flourish`, `Lunge`), and compressed with `KHR_mesh_quantization` +
  `EXT_meshopt_compression` via `scripts/optimize-glb.mjs` (MIT
  `meshoptimizer`).

- **`526-cad.glb`** — Original hard-surface parametric CAD assembly generated
  offline via headless Blender (`bpy 5.0.1`) and refined through the Astra VLM
  loop in `scripts/blender-vlm-loop.py`, compressed with
  `KHR_mesh_quantization` + `EXT_meshopt_compression` via
  `scripts/optimize-glb.mjs`. Licensed MIT OR Apache-2.0.

Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed
(`https://github.com/petergpt/cpp-3d-styles`).

Licensed like the rest of Motion SDK: MIT OR Apache-2.0.
