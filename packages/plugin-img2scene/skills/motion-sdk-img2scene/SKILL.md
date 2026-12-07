---
name: motion-sdk-img2scene
description: Rebuild a hard-surface object from one reference photo as a typed @motion-sdk/scene file in staged passes (blockout, form, materials), comparing every render with the photo by silhouette IoU, palette ΔE and pHash. Use when given a product photo or render of a prop (lamp, mug, chair, gadget) to model in Motion SDK.
---

# Photo to Scene (img2scene plugin)

Comes with `@motion-sdk/plugin-img2scene`. It gives you scene helpers, a `motion-sdk img2scene` command and this loop. Load `motion-sdk-scene-authoring` and `motion-sdk-look-dev` alongside this one.

Scope: rigid, hard-surface props built from the primitives (`box`, `rounded_box`, `cylinder`, `cone`, `sphere`, `capsule`, `torus`) and material presets. No characters, cloth, hair or scanned detail from primitives. For those, use [mesh mode](#mesh-mode-organic-subjects) if a backend is configured, else say so instead of faking them.

The loop is **write the TS → validate → render → compare → patch**. Run it once per pass. The compare's numbers tell you which pass helped. **Your own look at the sheet decides what to fix next.** The numbers miss things like a wrong part that has the right outline.

## 0. Read the Photo

- Size in pixels. The scene canvas gets the same size.
- The backdrop. A plain light backdrop masks best. If the photo is busy, cut the object out onto `#d9d9d9` first.
- The camera: how far above the object it sits (how much of a top face you see), how far round it sits, and the lens. A product photo is usually long (`fov` 20 to 30, little perspective).
- The parts, biggest first, and how they join. Each one is a primitive.
- Two or three main colours and whether each is glossy, satin or matte.

## 1. Blockout (pass 1)

Mid-grey clay (`#7a7a7a`, `matte_clay`) for every part. Don't use near-white clay, which vanishes into a light backdrop, and don't tint the clay with the photo's colours yet, or the palette looks matched before it is.

```ts
import { mesh } from "@motion-sdk/scene";
import { frameHeight, propScene, referenceCamera } from "@motion-sdk/plugin-img2scene";

const distance = 9;
const unit = frameHeight(distance); // world units the frame is tall: 3.99 here

export const scene = propScene({
  reference: { width: 512, height: 512 },
  camera: referenceCamera({ distance, fov: 25, elevation: 10 }),
  materials: { clay: { preset: "matte_clay", color: "#7a7a7a" } },
  nodes: {
    body: { mesh: mesh({ cylinder: { radius: 0.2 * unit, height: 0.45 * unit } }, { material: "clay" }) },
  },
});
```

`propScene` turns vignette and bloom off and puts a flat backdrop behind the prop. Keep it that way, because the compare masks the subject by its distance from the backdrop colour.

Measure parts as fractions of the photo and multiply by `frameHeight(distance, fov)`. For example, a body that fills 45% of the frame's height is `0.45 * unit` tall. Primitives sit at their centre. Cylinders and cones stand along +y, a cone's tip points up, and a torus lies flat in XZ (rotate `[90, 0, 0]` to stand it up). Rotating θ degrees about z points +y at (-sin θ, cos θ).

## 2. Compare

```bash
node scene.ts > scene.json   # end scene.ts with: if (import.meta.main) console.log(JSON.stringify(scene))
motion-sdk validate scene.json
motion-sdk img2scene compare scene.json reference.png --sheet pass-1.png
```

From TS: `compare(scene, "reference.png", { sheet: "pass-1.png" })` from `@motion-sdk/plugin-img2scene/node`.

The report is JSON. These are the fields to read:

```jsonc
{
  "silhouette": { "iou": 0.6, "iou_aligned": 0.82, "missing": 0.31, "extra": 0.1, "offset": [0.0, 0.03], "scale": 0.81 },
  "palette": { "delta_e": 26.6, "pairs": [{ "reference": "#ba5230", "render": "#787a80", "weight": 0.67, "delta_e": 28 }] },
  "phash": { "similarity": 0.65 },
  "score": 0.65,
  "hints": ["31% of the reference silhouette is missing (red in the sheet): add or enlarge those parts", "subject is 19% too small: ..."]
}
```

- `iou` counts framing: camera, position and size. `iou_aligned` centres and scales both subjects first, so it measures shape alone. If `iou` is low and `iou_aligned` is high, fix the camera or position, not the parts.
- `missing` and `extra` are shares of the photo's silhouette and of yours. In the sheet's overlay they show red and blue, with the overlap in green.
- `offset` is (x, y) in frame fractions, with +y down. `scale` above 1 means yours is too big.
- `palette.delta_e` is CIEDE2000 between the two k-means palettes. Under 5 reads as the same colour, and over 20 means a different colour.
- `phash.similarity` is a 63-bit perceptual hash, a rough check on structure and shading.
- `hints` are the biggest differences, written as edits. Do them in order.
- `warnings` need fixing first. `aspect_mismatch` means the canvas isn't the photo's size, and `empty_render_mask` means the prop is off camera or the same colour as the backdrop.

Now open the sheet. It shows the photo, your render, the overlay and the palettes. Name what's wrong in words before you edit anything.

## 3. Form (pass 2)

Fix the camera first (elevation, distance and target), until the big part sits where it does in the photo. Then fix the parts: their sizes and joints, the angles of arms, stacked cylinders for stepped profiles, and details that change the outline, like rims, handles, feet and collars. Use groups (`parent`) so a sub-assembly moves as one. Compare again. `iou` should rise. Thin parts like rods and wires keep `iou_aligned` low even when they look right, so judge those parts by eye.

## 4. Materials (pass 3)

Take colours from the `palette.reference` swatches. Pick presets for the finish: `ceramic` for glaze, `brushed_metal` or `chrome` for metal, `glossy_plastic` for plastic, and `matte_clay` for unglazed or powder-coated parts. Light shifts what a colour looks like, so set `color` darker or less saturated than the swatch until the pair's `delta_e` falls. A glossy dark part can catch the key light and read as backdrop. Make it matte if `missing` jumps. Compare again. `palette.delta_e` should fall a lot, and the silhouette numbers shouldn't get worse.

## 5. Stop

Stop when the sheet looks right to you and the numbers have stopped improving. That's usually 2 to 4 passes. A good result for a simple prop is `score` above 0.85 with `palette.delta_e` under 6. Thin, spindly props score lower, often 0.65 to 0.75, even when they match well. Keep every pass's file and report so the change is visible. Then add a `turntable(node)` track and `propInFrame(node)` to show the prop off.

Checks that need no GPU, for `motion-sdk verify` or `verify()`:

```ts
import { matchesFraming, propInFrame } from "@motion-sdk/plugin-img2scene";
// bbox from the compare report's silhouette.bbox_reference
export const checks = [propInFrame("lamp"), matchesFraming("lamp", [0.31, 0.15, 0.71, 0.87])];
```

## Mesh Mode (Organic Subjects)

When the photo is a character, plush toy, food or anything else primitives can't reach, don't fake it with blobs. If an image-to-3D backend is configured (`MOTION_IMG2MESH_CMD` or `MOTION_IMG2MESH_URL`), use mesh mode:

1. Cut the subject out onto a plain backdrop. Background clutter comes back as geometry.
2. `await imageToMesh("ref.png", "out/ref.glb")` from `@motion-sdk/plugin-img2scene/node`. It writes the GLB and `ref.basecolor.png`.
3. `meshScene({ reference, camera, model: meshModel({ src: "ref.glb", texture: "ref.basecolor.png", fit }) })`, then validate, render and `compare` as usual.
4. Generated meshes are unrigged. Animate the node (`turntable`, tracks), and say so if the brief needs a skeleton.

If no backend is configured, say so instead of guessing.

## Worked Examples

`packages/plugin-img2scene/demos/` has a mug and a desk lamp, each with its photo, three passes, their sheets and `metrics.json`. Rebuild them with `npm run demos -w @motion-sdk/plugin-img2scene`.

The silhouette, palette and perceptual-hash comparison follows ideas from the img2threejs project (Apache 2.0). This plugin is a separate implementation written for Motion SDK.
