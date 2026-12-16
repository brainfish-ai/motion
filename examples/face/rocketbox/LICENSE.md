# Rocketbox Female_Adult_01

`head.glb` and the JPEG textures here are derived from the avatar
`Female_Adult_01` of the Microsoft Rocketbox Avatar library:

- Source: https://github.com/microsoft/Microsoft-Rocketbox
  (`Assets/Avatars/Adults/Female_Adult_01`, the `_facial` export and its
  textures), at commit `0943055db6ec570bcef9f2c8b41c9e5467c808f9`.
- Licence: MIT, https://github.com/microsoft/Microsoft-Rocketbox/blob/master/LICENSE.md
  (the library was first announced for research use in 2020 and has been MIT
  since December 2020; the facial blend shapes followed in February 2022 in
  the same repository, under the same licence).
- Blend shapes by Matias Volonte and Fang Ma, per the library's README.

Changes, all made by `build.mjs` in this folder:

- Kept the 52 ARKit shapes, renamed to their ARKit names (`jawOpen`,
  `eyeBlinkLeft`, ...), and the tongue shapes; dropped the other visemes and
  FACS shapes. Shape offsets are stored as 16-bit normalized integers
  (`KHR_mesh_quantization`).
- Split the mesh into `Head`, `Hair` (hair and lash cards) and `Body`;
  dropped vertex colours, the animation clip and the embedded images.
- Textures re-encoded as JPEG at 2048 (head colour) or 1024 pixels. The
  head colour is darkened inside the mouth; `head_roughness.jpg` is made
  from the specular map (in the green channel) with fixed values for the
  eyes and the inside of the mouth.

Made by `skin.ts` in this folder (with `skinMaps` from `@motion-sdk/scene/kits`),
from `head.glb` and `head_color.jpg`:

- `skin_regions.png`, `skin_shape.png`, `skin_wrinkles.png` and
  `skin_mask.png`: where the lips, oily skin, teeth and the mouth's depth
  are; flesh thickness, curvature, scattering and pores; expression wrinkles
  and the blend shapes that drive them. All measured from the mesh and its
  blend shapes, the wrinkles generated procedurally.
- `skin_color.jpg`: `head_color.jpg` with the teeth, gums and tongue
  repainted.

```
MIT License

Copyright (c) 2020 Microsoft

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
