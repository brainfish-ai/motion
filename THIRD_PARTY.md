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

The world-taste valley demo (`examples/ts/world-taste-valley.ts`,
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
  `cel()` shading, added plume/trim/faulds/rapier, rigged with a 20-bone
  glTF 2.0 skeleton + 6 fencing clips, and compressed with
  `KHR_mesh_quantization` + `EXT_meshopt_compression`. See the LICENSE.md next
  to the file.
- **Humanoid animation library and example characters**: Universal Animation
  Library 1 and 2 (free editions) by [Quaternius](https://quaternius.com) and
  Mini Characters by [Kenney](https://kenney.nl), all
  [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Used for
  `library:` clips (`crates/motion-sdk-render/assets/animations/`) and the
  character examples (`examples/assets/characters/`). Skeleton-only, renamed
  and key-reduced clips; characters without their animations. See the
  LICENSE.md next to the files and `scripts/fetch-animation-sources.sh`.
  The Bharatanatyam and Kalaripayattu dancers of the `/demos` triptych
  (`apps/docs/public/showcase/indian-dance/`) are the same two mannequins with
  costume materials assigned by `scripts/dress-dancers.mjs`; mesh and skeleton
  unchanged.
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

## obvhs

`crates/motion-sdk-accel` builds its BVHs with the
[obvhs](https://crates.io/crates/obvhs) crate
([DGriffin91/obvhs](https://github.com/DGriffin91/obvhs), MIT OR Apache-2.0):
PLOC clustering over a Morton sort, reinsertion, and the compressed 8-wide
layout with its traversal. It is a native dependency of the path tracer only;
no browser bundle links it. Its new transitive crates (rayon, crossbeam, rdst,
half, partition, arbitrary-chunks, thread_local, static_assertions, log) are
all MIT OR Apache-2.0. The stackless flat layout with escape links and its CPU
and WGSL traversal are our own code, after the rope-based traversal in
Prokopenko and Lebrun-Grandié, "Revising Apetrei's bounding volume hierarchy
construction algorithm to allow stackless traversal" (2024, arXiv:2402.00665).

## Rhubarb Lip Sync (external tool)

`motion-sdk lipsync` runs [Rhubarb Lip Sync](https://github.com/DanielSWolf/rhubarb-lip-sync)
(MIT License, Copyright (c) 2015-2016 Daniel Wolf) as a separate executable
when it is installed, and reads its JSON output. It is not bundled, linked or
built into any Motion SDK binary or bundle, and none of its code is copied.
The viseme letters `A`-`H` and `X` follow its mouth-shape set. Without it, the
command uses an original built-in estimator.

## Offline realistic-shapes pipeline (build-time tools only, 0 runtime bytes)

The offline build-time scripts (`scripts/bake-img2glb.py`,
`scripts/autorig-glb.py`, `scripts/optimize-glb.mjs`,
`scripts/blender-vlm-loop.py`) use permissive MIT / Apache-2.0 models and tools
exclusively — no non-commercial or region-restricted weights are ever fetched
or invoked. None of these tools or model weights are bundled in any Motion SDK
binary or WASM package.

- **meshoptimizer** ([zeux/meshoptimizer](https://github.com/zeux/meshoptimizer),
  MIT License, Copyright (c) 2016-2025 Arseny Kapoulkine). The pure-Rust
  `EXT_meshopt_compression` decoder (`crates/motion-sdk-render/src/model/meshopt.rs`)
  implements the Khronos `EXT_meshopt_compression` specification independently;
  `scripts/optimize-glb.mjs` uses the MIT `meshoptimizer` JS encoder offline.
- **VAST-AI/TripoSG** — MIT License (optional offline backend in `scripts/bake-img2glb.py`)
  - Weights: `https://huggingface.co/VAST-AI/TripoSG` @ `2c1c516d22d58db486a058d98d31bb6177344e06`
  - Code: `https://github.com/VAST-AI-Research/TripoSG` @ `fc5c40990181e2a756c4e0b1c2f4d6b5202faf8c`
- **wgsxm/PartCrafter** — MIT License (optional multi-part backend in `scripts/bake-img2glb.py`)
  - Weights: `https://huggingface.co/wgsxm/PartCrafter` @ `69a0ffc1dad5e48e7e5ed91c0609f2b1276eb31f`
  - Code: `https://github.com/wgsxm/PartCrafter` @ `3d773bf02fad51c7ab31a5615573fec93b287b30`
- **microsoft/TRELLIS-image-large** — MIT License (optional CUDA backend in `scripts/bake-img2glb.py`)
  - Weights: `https://huggingface.co/microsoft/TRELLIS-image-large` @ `25e0d31ffbebe4b5a97464dd851910efc3002d96`
- **jasongzy/Make-It-Animatable** — MIT License (code) / Apache-2.0 License (weights) (offline auto-rigging backend in `scripts/autorig-glb.py`)
  - Code: `https://github.com/jasongzy/Make-It-Animatable` @ `edbe5b8ddda1cc4b45e54b8ccf383a264591de29`
  - Weights: `https://huggingface.co/jasongzy/Make-It-Animatable` @ `ca0daf6cb164f939e77bf32667513fc7558d5f98`
    (`output/best/new/joints_coarse.pth`, `output/best/new/bw.pth`)
- **rembg / U²-Net** — MIT License (`rembg`) / Apache-2.0 License (`u2net` weights), used optionally offline for studio foreground segmentation.
- **Blender (`bpy`)** — GPL-3.0-or-later external offline tool invoked strictly at build time by `scripts/blender-vlm-loop.py` to generate original CAD meshes (`526-cad.glb`); not linked or bundled into Motion SDK, and output `.glb` geometry is licensed MIT OR Apache-2.0.

## Polar Explorer showcase assets

The assets in `apps/docs/public/showcase/polar-explorer/` were created using
commercial-safe models and tools:
[Tongyi-MAI/Z-Image-Turbo](https://huggingface.co/Tongyi-MAI/Z-Image-Turbo)
(Apache-2.0),
[microsoft/TRELLIS.2-4B](https://huggingface.co/microsoft/TRELLIS.2-4B) (MIT),
Blender 5.0, and
[@gltf-transform/cli](https://github.com/donmccurdy/glTF-Transform) (MIT).
See `apps/docs/public/showcase/polar-explorer/CREDITS.md` and `LICENSE.md`.

## misen

Portions based on misen by feifeifeimoon (https://github.com/feifeifeimoon/misen), MIT licensed.

The synchronized ControlNet 4-pass previz pipeline (studio clay cyclorama
shading, adaptive inverse linear depth, camera-space normal, 4x MSAA
nearest-depth resolve, OpenPose COCO-18 skeleton rendering), 3x3 storyboard
contact-sheet composition, and BVH mocap parser + humanoid bone-alias
retargeting (`crates/motion-sdk-render/src/controlnet/`,
`crates/motion-sdk-render/src/shaders/controlnet*.wgsl`,
`crates/motion-sdk-render/src/mocap.rs`,
`crates/motion-sdk-export/src/controlnet.rs`,
`crates/motion-sdk-export/src/storyboard.rs`) are adapted from
[feifeifeimoon/misen](https://github.com/feifeifeimoon/misen) (dual-licensed
MIT OR Apache-2.0) and re-implemented on Motion SDK's wgpu 30 / glam 0.34
renderer and export pipeline. Neither the `.misen` DSL, FFmpeg wrapper, NeDO
cloth, brand SVGs, nor the CMU `135_04.bvh` file are included. The demo clip `examples/assets/mocap/studio-kata.bvh` is an original procedural
BVH sequence, and `bharatanatyam.bvh` and `kalaripayattu.bvh` are pose-locked
19-bone BVH clips extracted from human dance video for Motion SDK (MIT OR
Apache-2.0), paired with the shipped [Quaternius](https://quaternius.com) CC0
1.0 mannequins (`examples/assets/characters/mannequin.glb` and
`mannequin-f.glb`).

> MIT License
>
> Copyright (c) feifeifeimoon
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

## mechanical-evolution

The cross-platform film path tracer (`crates/motion-sdk-render/src/path_trace_film.rs`,
`crates/motion-sdk-render/src/shaders/path_trace_film.wgsl`,
`crates/motion-sdk-render/src/denoise.rs`) adapts sampling, 7-blade polygonal
iris depth-of-field bokeh, GGX visible-normal microfacet BRDF, analytical sky
scattering, height-fog ray marching, AgX tone mapping, and the AOV-guided
denoising workflow from
[pradeepxkapoor/mechanical-evolution](https://github.com/pradeepxkapoor/mechanical-evolution)
(MIT License). The implementation is rewritten in pure Rust and portable WGSL
compute shaders over Motion SDK's `wgpu` renderer and stackless PLOC BVH.

> MIT License
>
> Copyright (c) 2026 pradeepxkapoor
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

## Intel Open Image Denoise (optional external tool)

When `oidnDenoise` is installed on the host (or configured via
`MOTION_OIDN_PATH`), `crates/motion-sdk-render/src/denoise.rs` invokes
[Intel Open Image Denoise](https://github.com/RenderKit/oidn) (Apache-2.0) as a
separate executable over temporary PFM HDR beauty, albedo, and normal AOV
buffers. It is not bundled or linked into any Motion SDK binary or browser
bundle. Without it, denoising uses the built-in pure-Rust edge-stopping A-Trous
wavelet filter.

## Motion Studio

Motion Studio (`apps/studio`) is licensed MIT OR Apache-2.0 with the rest of
this repository. Its JavaScript and Rust dependency licenses are checked by
`npm run licenses -w @motion-sdk/studio` (permissive SPDX expressions only,
with named exceptions for Tauri's MPL-2.0 CSS crates, Vite's MPL-2.0
`lightningcss` build-time CSS engine, and OFL font packages).

### Agent skills

The skills under `apps/studio/skills/` are original text written for Motion
Studio. No text or code from another project is included in them.

Their folder layout (`<name>/SKILL.md` with `name` and `description`
frontmatter, plus optional `references/` and `assets/`) follows the open
[Agent Skills](https://agentskills.io) format. That project licenses its code
under Apache License 2.0 and its documentation under CC-BY-4.0.

### Bundled fonts (Motion Studio)

The Studio app ships these fonts, all under the SIL Open Font License 1.1. The
copyright notices and the full license text are in
[`apps/studio/public/fonts/OFL.txt`](apps/studio/public/fonts/OFL.txt), which
the build copies into the app bundle as `fonts/OFL.txt`.

| Font | Shipped from | Copyright and source |
| --- | --- | --- |
| Geist | `@fontsource-variable/geist` | Copyright 2024 The Geist Project Authors (<https://github.com/vercel/geist-font>) |
| Inter | `apps/studio/public/fonts/inter-*.ttf` | Copyright 2016 The Inter Project Authors (<https://github.com/rsms/inter>) |
| JetBrains Mono | `@fontsource-variable/jetbrains-mono`, `apps/studio/public/fonts/jetbrains-mono-regular.ttf` | Copyright 2020 The JetBrains Mono Project Authors (<https://github.com/JetBrains/JetBrainsMono>) |
| Playfair Display | `apps/studio/public/fonts/playfair-display-bold.ttf` | Copyright 2017 The Playfair Display Project Authors (<https://github.com/clauseggers/Playfair-Display>), with Reserved Font Name "Playfair Display" |
| Space Grotesk | `apps/studio/public/fonts/space-grotesk-semibold.ttf` | Copyright 2020 The Space Grotesk Project Authors (<https://github.com/floriankarsten/space-grotesk>) |

