# Pip the fox: licence and provenance

**Status: needs legal sign-off before any public or commercial use.**

- The character design is Ajain Vivek's own (original IP). The reference image and the
  AI-generated helper views used as inputs are not distributed here.
- TRELLIS v1 code and the `microsoft/TRELLIS-image-large` weights are MIT.
- **Caveat:** the self-hosted TRELLIS run baked the mesh texture with
  [nvdiffrast](https://github.com/NVlabs/nvdiffrast) (NVIDIA Source Code License,
  non-commercial) and
  [diff-gaussian-rasterization](https://github.com/graphdeco-inria/diff-gaussian-rasterization)
  (Inria/MPII licence, non-commercial research use). Whether output made with these tools may
  be used commercially has not been reviewed. Until legal signs off, treat `pip-fox.glb` and
  `pip-fox-basecolor.jpg` as internal and demo-only material, not as MIT OR Apache-2.0 like the
  rest of Motion SDK.
- The rig and its clips were made with Blender (GPL; files Blender produces aren't covered
  by the GPL) and the repo's own MIT OR Apache-2.0 `blender_autorig.py`.
