# Pip the fox (generated asset)

`pip-fox.glb` and `pip-fox-basecolor.jpg` are the fox in
[Pip and the Little Star](../../../../../examples/ts/film-little-star.ts). They are
**generated**, not hand-modelled:

1. **Image to 3D:** Microsoft [TRELLIS v1](https://github.com/microsoft/TRELLIS)
   (`microsoft/TRELLIS-image-large`, MIT code and weights) in multi-image mode, self-hosted on
   a rented GPU. Inputs were Ajain Vivek's own character reference plus AI-generated helper
   views of the same character (three-quarter, side and back). Neither the reference nor the
   helper views are in this repository. Of five seeds, the one with a single tail and a modelled back
   was kept.
2. **Rig:** auto-rigged headless in Blender 4.2 with
   `packages/plugin-img2scene/backends/blender_autorig.py`. It has 16 bones (root, hips,
   spine, chest, neck, head, both ears, both arms, both thighs, two tail bones), automatic
   weights with per-bone limits, a 40% decimation (12k triangles) and the clips `idle`, `wave`
   and `ear_twitch`.
3. **Texture:** the 2048 px bake was downsized to a 1024 px JPEG (147 KB). It is kept out of
   the GLB (554 KB), because Motion maps textures through the scene's `textures`.

The face is painted into the texture, so the model has no shape keys. The film acts with the
clips, a head look through `model.bones`, and whole-body moves.

See [LICENSE.md](LICENSE.md) before you reuse it.
