# Third-party notices

Motion SDK is licensed MIT OR Apache-2.0. The Gaussian splat feature (`splat`) is an
independent Rust implementation; these MIT-licensed projects informed its
design, and we credit them here.

## pixelart-gaussiansplat

Procedural splats from signed-distance shapes, the surface sampling approach,
and the baked sun, sky, lamp and soft-shadow lighting follow
[cobanov/pixelart-gaussiansplat](https://github.com/cobanov/pixelart-gaussiansplat)
(MIT License, Copyright (c) 2026 Mert Cobanov).

## Spark

The splat file layouts (`.ply` 3D Gaussian Splatting exports and `.splat`),
the SH0 colour convention and the screen-space projection of splat covariance
follow [sparkjsdev/spark](https://github.com/sparkjsdev/spark) (MIT License,
Copyright © 2025 World Labs Technologies, Inc.) and the original 3D Gaussian Splatting paper (Kerbl et
al., 2023).

Both MIT licenses grant the right to use, copy, modify and distribute the
software provided the copyright and permission notice is included; no code is
copied verbatim, and the notices of the upstream projects live in their
repositories.

## three.js

`@motion-sdk/core/controls` (orbit, zoom and pan) follows the model of
three.js `OrbitControls`: spherical coordinates around a target, damped
deltas, dolly toward the cursor and panning in the view plane scaled by
distance. The Littlest Tokyo showcase (`examples/ts/littlest-tokyo.ts`) ports
the camera framing, model placement and sun direction of the three.js
[animation / keyframes example](https://threejs.org/examples/#webgl_animation_keyframes).
No code is copied verbatim. three.js is under the MIT License:

> The MIT License
>
> Copyright © 2010-2025 three.js authors
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in
> all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
> THE SOFTWARE.

## world-taste

The world-taste valley and meadow demos (`examples/ts/world-taste-*.ts`,
`examples/ts/world-taste/`) and the outdoor kits in `@motion-sdk/scene/kits`
(`ART`, `artLights`, `goldenHourValley`, `valleyGrade`, `directedShots`,
`grassMesh`, `grassField`, `treeStand`) are based on
[world-taste](https://github.com/StarKnightt/world-taste) by Prasenjit
([@prasenx](https://x.com/prasenx)).
No upstream assets are copied; geometry, lighting and scatter are rewritten
against Motion SDK. world-taste is under the MIT License:

> MIT License
>
> Copyright (c) 2026 Prasenjit Nayak
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## cpp-3d-styles

The 16 visual-language examples (`examples/ts/cpp-styles/*.ts`) and the visual
language design for ink lines, cel ramps, object/light-space halftone,
Risograph spot-colour overprint, 1-bit/ordered Bayer dither, isometric
pixel-art contours, tilt-shift DOF, hidden-line/blueprint wireframes, wet
street reflections, glitch/ASCII/ink-wash post passes, and animate-on-twos
timing are based on [cpp-3d-styles](https://github.com/petergpt/cpp-3d-styles)
by Peter Gostev ([@petergostev](https://x.com/petergostev)). No C++ renderer
code or recipe catalogue format was ported; every primitive is implemented
natively in Motion SDK's WGSL renderer and TypeScript packages.
`cpp-3d-styles` is under the MIT License (a copy also lives at
`examples/ts/cpp-styles/LICENSE`):

> MIT License
>
> Copyright (c) 2026 Peter Gostev
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in
> all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## Assets

- **Littlest Tokyo** by [Glen Fox](https://artstation.com/artwork/1AGwX),
  licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Used by
  the Littlest Tokyo and Tokyo after dark demos
  (`apps/docs/public/showcase/littlest-tokyo/`). Changed from the original:
  Draco geometry decoded, meshes renamed by material, embedded images split
  into separate files (occlusion kept as its red channel), tangents removed,
  vertex data quantized (KHR_mesh_quantization). See the LICENSE.md next to
  the files.
- **Mona Lisa** by Leonardo da Vinci, public domain. Source: Wikimedia Commons,
  "Mona Lisa, by Leonardo da Vinci, from C2RMF retouched.jpg"
  (https://commons.wikimedia.org/wiki/File:Mona_Lisa,_by_Leonardo_da_Vinci,_from_C2RMF_retouched.jpg),
  C2RMF scan. Used by the Mona Lisa demo (`apps/docs/public/showcase/mona-lisa/`).
  Derived: eye-socket openings cut into the painting plane, eyeball textures
  projected from the painting. See the LICENSE.md next to the files.
- **Full Plate Medieval Knight** (`136-knight.glb`) from
  [Stuffin3D](https://stuffin3d.com/en/model/medieval-knight), licensed
  [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Used by the
  `136-cel-shading-duel` visual-language demo
  (`apps/docs/public/showcase/cpp-styles/136-knight.glb`). Derived: stripped
  2K PNG textures and broadsword, partitioned into 7 named submeshes for native
  `cel()` shading, added plume/trim/faulds/rapier, and rigged with a 20-bone
  glTF 2.0 skeleton + 6 fencing clips. See the LICENSE.md next to the file.
- **Humanoid animation library and example characters**: Universal Animation
  Library 1 and 2 (free editions) by [Quaternius](https://quaternius.com) and
  Mini Characters by [Kenney](https://kenney.nl), all
  [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Used for
  `library:` clips (`crates/motion-sdk-render/assets/animations/`) and the
  character examples (`examples/assets/characters/`). Skeleton-only, renamed
  and key-reduced clips; characters without their animations. See the
  LICENSE.md next to the files and `scripts/fetch-animation-sources.sh`.
- **Original showcase assets** (Pip, the Pip fox, the launch sticker scene and the
  img2scene mug and desk-lamp demos) are made in code or rendered by Motion SDK
  itself, with no scanned, traced or third-party source, and are MIT OR
  Apache-2.0 like the rest of the repo. The fonts used for lettering are SIL
  OFL 1.1. Each folder has a LICENSE.md with its provenance. Nothing in the
  repo is taken from another project's video, screenshots or art.
- **Asset library** (`assets/library/`): every procedural asset is generated by
  our own code in `crates/motion-sdk-assets/src/gen/` and is MIT OR
  Apache-2.0. The sky photographs are
  [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) HDRIs from
  [Poly Haven](https://polyhaven.com), fetched from pinned URLs and checked
  against their sha256, never committed: Kloofendal 48d Partly Cloudy (Pure
  Sky) and Kloofendal Overcast (Pure Sky) by Greg Zaal, Qwantani Dusk 2 (Pure
  Sky) and Qwantani Night (Pure Sky) by Greg Zaal, with sky edits and
  processing by Jarod Guest. Their backdrops are exposed and resized 8-bit
  copies. Each manifest records its file's licence, author, source page and
  hash.
- **Fonts** bundled with the renderer (Inter, JetBrains Mono, Space Grotesk,
  Playfair Display) are SIL OFL 1.1, unmodified; see
  `crates/motion-sdk-render/assets/fonts/`.

## bevy_mikktspace (tests only)

Without `TANGENT` data the shader derives the tangent frame itself (from
screen-space derivatives). A test compares that with the
[bevy_mikktspace](https://crates.io/crates/bevy_mikktspace) crate, a Rust port
of Morten S. Mikkelsen's MikkTSpace reference implementation (Zlib AND
(MIT OR Apache-2.0)), as a dev-dependency. It is not part of any shipped
binary or bundle, and none of its code is copied.

## Rhubarb Lip Sync (external tool)

`motion-sdk lipsync` runs [Rhubarb Lip Sync](https://github.com/DanielSWolf/rhubarb-lip-sync)
(MIT License, Copyright (c) 2015-2016 Daniel Wolf) as a separate executable
when it is installed, and reads its JSON output. It is not bundled, linked or
built into any Motion SDK binary or bundle, and none of its code is copied.
The viseme letters `A`-`H` and `X` follow its mouth-shape set. Without it, the
command uses an original built-in estimator.
