# Polar Explorer Showcase — Credits & Provenance

All assets in this folder are original works generated and processed exclusively with commercial-safe open-source models and tools (MIT / Apache-2.0 / GPL authoring tool output, zero non-commercial or restricted sources).

## Asset Summary

- **File**: `polar-explorer.glb` (2.53 MB, `EXT_meshopt_compression`)
- **Geometry**: 214,798 triangles (108,467 vertices) across 10 named meshes:
  - `body`: 194,448 tris (97,224 watertight Catmull-Clark quad faces)
  - `fur_shells`: 8,800 tris (10 concentric volumetric hood-trim shell layers with `TEXCOORD_1.x` hair height and `TEXCOORD_1.y` wind phase)
  - `fur_fins`: 384 tris (64 radial silhouette fur tuft cards)
  - `rope_tail`: 4,368 tris (braided rescue rope trailing from chest coil)
  - `goggles_frame` (2,496 tris), `goggles_lens` (1,152 tris), `respirator_hose` (2,040 tris), `carabiner` (864 tris), `gps_unit` (244 tris), `gps_screen` (2 tris)
- **Rig & Animation**: 27-bone armature (`Root` humanoid hierarchy + secondary `Backpack`, `RopeMid`, `RopeTail`, `HoodFur`, `HoseMid` chains) with two original hand-keyed looping clips:
  - `blizzard_idle` (4.8 s seamless loop: bracing against wind, head scan, breathing, secondary rope & hose sway)
  - `wind_walk` (2.0 s seamless loop: leaning forward into headwind with heavy snow-boot stride)
- **External PBR Maps** (WebP):
  - `body_albedo.webp` (2048x2048, 598 KB) — base color with woven red/navy/cream tartan plaid sleeping mat and snow frosting
  - `body_normal.webp` (2048x2048, 649 KB) — Cycles tangent-space normal map baked from the 295K-tri high-poly sculpt + fabric micro-weave relief
  - `body_ao.webp` (1024x1024, 286 KB) — Cycles ambient occlusion baked to `TEXCOORD_1`
  - `body_mr.webp` (1024x1024, 194 KB) — glTF metallic-roughness map
  - `fur_fin.webp` (512x512, 56 KB) — procedural alpha fur tuft texture
  - `gps_screen.webp` (256x256, 9 KB) — procedural expedition GPS readout
  - `goggles_albedo.webp` (256x256, 3.5 KB) — dark matte frame texture

## Commercial-Safe Pipeline & Licenses

| Stage | Tool / Model | Source URL | License |
| --- | --- | --- | --- |
| Concept Art | Tongyi-MAI Z-Image-Turbo | https://huggingface.co/Tongyi-MAI/Z-Image-Turbo | Apache-2.0 |
| High-Poly 3D Reconstruction | Microsoft TRELLIS.2-4B | https://huggingface.co/microsoft/TRELLIS.2-4B | MIT |
| Retopology, Baking, Props, Fur, Rigging & Animation | Blender 5.0 (offline Python pipeline) | https://www.blender.org | GPL-3.0 (tool; exported assets are unrestricted original output) |
| Texture Authoring & Encoding | Pillow / NumPy / SciPy | https://github.com/python-pillow/Pillow | HPND / BSD-3-Clause |
| glTF Meshopt Compression | `@gltf-transform/cli` v4.5 (`meshopt`) | https://github.com/donmccurdy/glTF-Transform | MIT |
| Runtime Meshopt Decoder | Pure-Rust `EXT_meshopt_compression` decoder (`motion-sdk-render`, opt-in `meshopt` feature) following `zeux/meshoptimizer` format specification | https://github.com/zeux/meshoptimizer | MIT |

## Output Asset License

The exported character mesh, rig, animation clips, and texture maps in this directory are distributed under the repository's dual license: **MIT OR Apache-2.0**.
