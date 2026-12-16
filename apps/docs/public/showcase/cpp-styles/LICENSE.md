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
  `Flourish`, `Lunge`).

- **`136-knight-img2glb.glb`** — Generated offline via
  `scripts/bake-img2glb.py` using **`VAST-AI/TripoSG`** (MIT License;
  HF `2c1c516d22d58db486a058d98d31bb6177344e06`, GitHub
  `fc5c40990181e2a756c4e0b1c2f4d6b5202faf8c`) and auto-rigged offline via
  `scripts/autorig-glb.py` using **`jasongzy/Make-It-Animatable`** (MIT code
  `edbe5b8ddda1cc4b45e54b8ccf383a264591de29` / Apache-2.0 weights
  `ca0daf6cb164f939e77bf32667513fc7558d5f98`), with 22 Motion SDK canonical
  humanoid bones, top-4 normalized `u8` skin weights, 7 semantic cel submeshes,
  3 fencing clips (`HeroDuel`, `RedLunge`, `Clash`), and
  `KHR_mesh_quantization` + `EXT_meshopt_compression` via
  `scripts/optimize-glb.mjs` (MIT `meshoptimizer`).

- **`526-cad.glb`** — Original hard-surface parametric CAD assembly generated
  offline via headless Blender (`bpy 5.0.1`) and refined through the Astra VLM
  loop in `scripts/blender-vlm-loop.py`, compressed with
  `KHR_mesh_quantization` + `EXT_meshopt_compression` via
  `scripts/optimize-glb.mjs`. Licensed MIT OR Apache-2.0.

Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed
(`https://github.com/petergpt/cpp-3d-styles`).

Licensed like the rest of Motion SDK: MIT OR Apache-2.0.
