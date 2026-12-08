# @motion-sdk/plugin-img2scene

The first Motion SDK plugin. Give it one photo of a hard-surface prop. Your agent rebuilds the prop as a typed `@motion-sdk/scene` file in staged passes, and the plugin checks each pass against the photo.

It has four parts:

- **Skill.** [`skills/motion-sdk-img2scene`](skills/motion-sdk-img2scene/SKILL.md) teaches the loop: blockout, then form, then materials. After each pass it validates, renders, compares and patches.
- **Helpers.** `propScene`, `referenceCamera`, `frameHeight`, `backdrop` and `turntable` frame a scene like its photo.
- **CLI.** `motion-sdk img2scene compare scene.json reference.png` renders a still at the photo's size and camera through the normal headless render path. It prints silhouette IoU, palette ΔE (CIEDE2000) and a perceptual hash as JSON, with the biggest differences written as next edits. It also writes a side-by-side sheet. `metrics` compares two existing images without a GPU, and `info` prints the manifest.
- **Checks.** `propInFrame` and `matchesFraming` work with `motion-sdk verify` and need no GPU.

The numbers show which pass helped. The agent's own look at the sheet decides what to fix next.

Scope: rigid props built from primitives and material presets. It doesn't add engine primitives. For characters and other organic subjects, use [mesh mode](#mesh-mode).

## Install

```bash
npm install @motion-sdk/plugin-img2scene
```

`@motion-sdk/scene` is a peer dependency: install it from npm (`npm install @motion-sdk/scene`), or use the workspace package in this repository. The compare CLI is the `motion-sdk-img2scene` crate, not this npm package: build it with `cargo build --release -p motion-sdk-cli -p motion-sdk-img2scene` and leave the binary next to `motion-sdk` or on `PATH`.

Publishing to npm is handled by the `publish plugin` workflow. See [Publishing a plugin](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/guides/plugins.mdx#publishing-a-plugin).

## Use

```bash
cargo build --release -p motion-sdk-cli -p motion-sdk-img2scene   # motion-sdk finds motion-sdk-img2scene next to it
motion-sdk plugins                                                 # img2scene
motion-sdk img2scene compare scene.json reference.png --sheet pass-1.png
```

```ts
import { registerPlugins } from "@motion-sdk/scene/plugin";
import img2scene, { propScene, referenceCamera } from "@motion-sdk/plugin-img2scene";
import { compare, formatReport } from "@motion-sdk/plugin-img2scene/node";

const motion = registerPlugins(img2scene);
console.log(motion.agentsNote()); // paste into AGENTS.md so agents find the skill and commands

const report = await compare(scene, "reference.png", { sheet: "pass-1.png" });
console.log(formatReport(report));
```

## Mesh Mode

For organic subjects (characters, plush, food), skip the primitive passes. An image-to-3D backend turns the reference into a textured GLB, and `meshModel` imports it as a `model` node with its base colour mapped through scene `textures`.

```bash
export MOTION_IMG2MESH_CMD="python3 node_modules/@motion-sdk/plugin-img2scene/backends/trellis-hf.py"   # or MOTION_IMG2MESH_URL=https://... (POST image, get GLB)
```

```ts
import { meshModel, meshScene, referenceCamera } from "@motion-sdk/plugin-img2scene";
import { imageToMesh } from "@motion-sdk/plugin-img2scene/node";

await imageToMesh("fox.png", "fox.glb"); // writes fox.glb and fox.basecolor.png
export const scene = meshScene({
  reference: { width: 1400, height: 1400 },
  camera: referenceCamera({ distance: 7.2, elevation: 6, target: [0, 1.05, 0] }),
  model: meshModel({ src: "fox.glb", texture: "fox.basecolor.png", fit: 2.2 }),
});
```

- The backend is any command run as `<command> <input.png> <out.glb>`, or an HTTP endpoint that takes the image as the POST body and returns the GLB (`MOTION_IMG2MESH_TOKEN` is sent as a bearer token).
- `backends/trellis-hf.py` runs [Microsoft TRELLIS](https://github.com/microsoft/TRELLIS) (MIT code, MIT `microsoft/TRELLIS-image-large` weights) on a public Hugging Face Space with `gradio_client`. It's free but queued, and it uses your `HF_TOKEN` account's ZeroGPU quota. On a stand-in fox it took 45 to 61 s per image and returned a 4.6 to 5.8 MB GLB with a 2048 px texture.
- `backends/trellis-ssh.sh` runs self-hosted TRELLIS v1 on your own GPU box over SSH (`TRELLIS_HOST`). On a Brev RTX A6000 (48 GB), one pipeline load took 53 s and then each seed took 46 to 48 s. The TRELLIS code and weights are MIT, but its rasterisers (nvdiffrast, diff-gaussian-rasterization) have non-commercial licences, so check them before serving meshes commercially. Try two or three seeds: TRELLIS v1 sometimes returns a flat card instead of a body. From a single image the back is a mirrored guess and the body can come out as a thin relief. Pass extra views of the same subject (`TRELLIS_VIEWS=side.png,back.png`, `--mode stochastic|multidiffusion`) to get real depth and a real back. On an L40 with four views, each seed took 41 to 48 s.
- Generated meshes are static and unrigged. Animate the node's transform, or rig the GLB and play its clips. `backends/blender_autorig.py` rigs a biped headlessly in Blender 4.x (`blender -b -P backends/blender_autorig.py -- in.glb out.glb rig.json`). It places bones from bounding-box fractions (start from `autorig-biped.example.json`) and uses automatic weights. It averages weights across the split UV-seam vertices that generated meshes have, so seams don't tear, then exports keyed clips as glTF animations. Play gestures as `additive` layers over the idle. `limit` boxes keep a bone's weights in its own region, so an ear can't drag the skull. `backends/blender_mesh_cleanup.py` cuts stray parts out of a generated mesh, such as an extra tail when the input views disagree. You give it bounding-box fractions; it fills and smooths the hole and textures the patch with the colour around it. Patches over large or detailed areas still show, so try another seed first. Busy backgrounds come back as geometry, so cut the subject out first.
- Nothing goes into the engine or player bundles.

## Demos

[`demos/`](demos) has two original objects, a ceramic mug and a desk lamp. Each has a reference image (a Motion render of its `reference-scene.ts`, standing in for a photo), three passes as TS, the generated scene JSON, the comparison sheets and `metrics.json`. Rebuild them with `MOTION_SDK_BIN=target/release/motion-sdk npm run demos -w @motion-sdk/plugin-img2scene`.

| Demo | Pass | Score | IoU | IoU aligned | Palette ΔE | pHash |
| --- | --- | --- | --- | --- | --- | --- |
| mug | 1 blockout | 0.638 | 0.576 | 0.807 | 28.52 | 0.683 |
| mug | 2 form | 0.759 | 0.805 | 0.909 | 28.34 | 0.873 |
| mug | 3 materials | **0.94** | **0.95** | **0.937** | **2.39** | **0.937** |
| desk lamp | 1 blockout | 0.395 | 0.277 | 0.238 | 10.14 | 0.556 |
| desk lamp | 2 form | 0.739 | 0.619 | 0.736 | 9.45 | 0.873 |
| desk lamp | 3 materials | **0.889** | **0.856** | **0.89** | **5.5** | **0.968** |

The references are Motion renders from each demo's `reference-scene.ts`, standing in for photos. With a thin prop like the lamp's rods, judge the small parts by eye.

![Mug, pass 3: reference, render, overlay](demos/mug/sheets/pass-3-materials.png)

![Desk lamp, pass 3: reference, render, overlay](demos/desk-lamp/sheets/pass-3-materials.png)

## Metrics

All metrics are computed on both images scaled to a working size of 256 px on the longest side.

- **Mask.** A pixel counts as subject when its CIE76 distance from the backdrop is more than 14. The backdrop colour is the median of a border band. A 3x3 majority filter is applied, and specks smaller than 0.2% of the frame are dropped.
- **Silhouette.** `iou` is the IoU as framed. `iou_aligned` is the IoU after centring both subjects on their bounding boxes and scaling them to a 128 px grid. The report also gives `missing` and `extra` shares, the offset, the scale and the aspect.
- **Palette.** k-means with k=5 in Lab, inside the mask. The score is the weighted mean CIEDE2000 between matched swatches, averaged in both directions.
- **pHash.** A 32x32 DCT of the subject's square crop, giving 63 bits. Similarity is 1 minus the Hamming distance over 63.
- **Score.** `0.45 iou_aligned + 0.2 iou + 0.15 phash + 0.2 (1 - ΔE/40)`.

Comparing a silhouette, a palette and a perceptual hash between a photo and a render follows ideas from the img2threejs project (Apache 2.0). This is a separate implementation in Rust for Motion SDK's renderer. No code or models were taken from it.
