---
name: motion-sdk-product-showcase
description: Build 3D product showcases with Motion SDK - turntables, hero product shots, unboxing and lid reveals, launch headlines, glass, chrome and gold on a studio plinth, seamless 1:1 loops for X and 16:9 keynote reveals, as typed TypeScript (@motion-sdk/scene). Use when asked for a product render, 3D product animation, packshot, product launch video, hero section object, e-commerce spin or a "make my product look premium" shot.
---

# 3D Product Showcase

A product shot is one hero object, a stage, a light rig and one camera move. Motion SDK renders it the same way every run, in the browser (WebGPU, WebGL2 fallback) and headless to MP4, GIF or PNG, so the loop you approve is the loop you ship.

## Recipe

1. **Canvas and aspect first.** `1080 x 1080` for an X or LinkedIn loop, `1080 x 1350` for a portrait feed post, `1920 x 1080` for a keynote reveal or a site hero.
2. **Stage.** For a studio packshot, use `studioScene(scene, { tone })` from `@motion-sdk/scene/kits` (see [One-call studio](#one-call-studio)). Otherwise build it: a floor `plane` rotated `[-90, 0, 0]`, a `cylinder` or `rounded_box` plinth, and a `radial_gradient` or `linear_gradient` background. Keep it to three objects.
3. **Hero.** A primitive or a `model` (`{"model": {"src": "product.glb", "fit": 2}}`) with a material preset: `gold`, `chrome`, `brushed_metal`, `glass`, `frosted_glass`, `ceramic`, `glossy_plastic`, `velvet`, `holographic`. Add `clearcoat: 1` for lacquer, `sheen` for fabric.
4. **Light.** `lighting.rig`: `studio_soft` (clean packshot), `three_point` (crisp), `dramatic_noir` (moody), `neon_rim` (tech launch), `high_key` (white e-commerce). Add one coloured `spot` behind the object for a rim.
5. **Camera.** A long lens (`fov` 28 to 36) and one move: `orbit` for a turntable, `dolly_in` for a reveal, `arc` for a launch. Use `"easing": "linear"` on an orbit so the loop has no speed bump.
6. **Motion.** One hero move (a 360 spin, a rise, a lid lift) plus one secondary move (a bob, a pulse). For a loop, every track ends where it starts.
7. **Finish.** `post`: `tone_mapping: "neutral"` (the default) keeps brand colours exact. `"agx"` rolls off white paper, neon and fire without clipping, and the studio kit uses it. Use `bloom` 0.2 to 0.8 and `vignette` 0.2 to 0.35. Then validate, render a still, look at it, and export.

## Worked example: gold turntable loop

```json
{
  "canvas": { "width": 1080, "height": 1080, "fps": 30 },
  "camera": { "position": [0, 1.6, 7], "target": [0, 1, 0], "fov": 34, "move": { "preset": "orbit", "easing": "linear" } },
  "lighting": { "rig": "studio_soft" },
  "environment": { "background": { "radial_gradient": { "inner": "#222a3b", "outer": "#07090f" } } },
  "post": { "bloom": 0.25, "vignette": 0.3, "tone_mapping": "neutral" },
  "materials": {
    "stage": { "preset": "matte_clay", "color": "#20242e" },
    "plinth": { "preset": "ceramic", "color": "#e9e4da" }
  },
  "nodes": {
    "floor": { "transform": { "rotation": [-90, 0, 0] }, "mesh": { "geometry": { "plane": { "size": [40, 40] } }, "material": "stage" } },
    "plinth": { "transform": { "position": [0, 0.3, 0] }, "mesh": { "geometry": { "cylinder": { "radius": 1.3, "height": 0.6 } }, "material": "plinth" } },
    "hero": { "transform": { "position": [0, 1.75, 0] }, "mesh": { "geometry": { "torus_knot": { "radius": 0.7, "tube": 0.24 } }, "material": "preset:gold" } }
  },
  "timeline": {
    "duration": 8,
    "loop": "loop",
    "tracks": {
      "spin": { "target": "hero", "property": "rotation", "keyframes": [
        { "t": 0, "value": [0, 0, 0], "easing": "linear" },
        { "t": 8, "value": [0, 360, 0] }
      ] },
      "bob": { "target": "hero", "property": "position", "keyframes": [
        { "t": 0, "value": [0, 1.75, 0], "easing": "ease_in_out_sine" },
        { "t": 4, "value": [0, 1.95, 0], "easing": "ease_in_out_sine" },
        { "t": 8, "value": [0, 1.75, 0] }
      ] }
    }
  },
  "exports": { "x": { "preset": "x_1x1", "seamless_loop": true } }
}
```

The same scene in typed TypeScript is [`examples/ts/prompts/gold-knot-turntable.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/gold-knot-turntable.ts).

## One-call studio

`studioScene(scene, options)` wraps a scene in a product studio. It adds:

- a seamless cyclorama, a floor that curves into the wall, so there is no horizon line;
- a warm key with soft shadows from the front left, a cool fill, a rim from behind and a wash on the wall;
- a long-lens camera and studio reflections;
- AgX with an exposure that keeps white paper below clipping.

The scene's own camera, lights, materials, nodes and post fields win. For surface detail without image files, `detailMaterial` from `@motion-sdk/scene/model` returns colour, normal and roughness tiles plus the material: `brushed` for brushed or anodised metal, `stone` for a limestone plinth.

```ts
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import { studioScene } from "@motion-sdk/scene/kits";
import { box, detailMaterial, modelMesh } from "@motion-sdk/scene/model";

const metal = detailMaterial("brushed", { id: "metal", color: "#a3a9b0" });
const stone = detailMaterial("stone", { id: "stone" });

export default defineScene(
  studioScene(
    {
      canvas: { width: 1080, height: 1080, fps: 30 },
      textures: { ...metal.textures, ...stone.textures },
      materials: { metal: metal.material, stone: stone.material },
      nodes: {
        plinth: { transform: { position: [0, 0.18, 0] }, mesh: modelMesh(box([1.5, 0.36, 1.0]), { material: "stone", uv: "box" }) },
        bottle: { transform: { position: [0, 0.72, 0] }, mesh: mesh({ cylinder: { radius: 0.24, height: 0.72, segments: 64 } }, { material: "metal" }) },
      },
      timeline: { duration: 4, tracks: { turn: track("bottle", "rotation", [key(0, [0, -20, 0]), key(2, [0, 20, 0], "ease_in_out_sine"), key(4, [0, -20, 0], "ease_in_out_sine")]) } },
    },
    { tone: "white", size: 1.2 },
  ),
);
```

- `tone`: `white`, `grey`, `charcoal` or `black`; `color` overrides the backdrop.
- `size`: the subject's height in metres. Stand it on y = 0 at the origin, and the set, lights and camera scale to it.
- `intensity` and `exposure` adjust the rig and the stops.
- `print: true` adds contact shadows and soft penumbras. The CLI always has them; in the browser they load the print bundle.
- For a turntable, spin the product, not the camera, so the open sides of the set stay out of frame.

The full example is [`examples/ts/studio-product.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/studio-product.ts).

## Reveal: headline plus product

A launch reveal is a one-shot (`"loop": "once"`): the product rises on `ease_out_back` while the headline fades up beside it, on a third of the frame, not centred.

```ts
import { defineScene, key, mesh, track } from "@motion-sdk/scene";

export default defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 1.3, 7], target: [0, 1.1, 0], fov: 32, move: { preset: "arc", easing: "ease_in_out_sine" } },
  lighting: { rig: "neon_rim" },
  environment: { background: { linear_gradient: { from: "#1a0f33", to: "#05030a", angle: 180 } } },
  post: { bloom: 1.1, tone_mapping: "agx", vignette: 0.35 },
  materials: {
    fabric: { preset: "velvet", color: "#2c2f3a" },
    ring: { preset: "neon", color: "#4de2ff", emissive_intensity: 3 },
  },
  nodes: {
    speaker: { transform: { position: [-2.6, 1.1, 0] }, mesh: mesh({ cylinder: { radius: 0.9, height: 2.2 } }, { material: "fabric" }) },
    halo: { parent: "speaker", transform: { position: [0, 1.16, 0] }, mesh: mesh({ torus: { radius: 0.62, tube: 0.04 } }, { material: "ring" }) },
    headline: { transform: { position: [-0.6, 1.7, 0] }, text: { content: "Hear\neverything.", font: "display_black", size: 0.5, align: "left", animate_in: { preset: "fade_up" } } },
  },
  timeline: {
    duration: 6,
    loop: "once",
    tracks: {
      rise: track("speaker", "position", [key(0, [-2.6, 0.8, 0], "ease_out_back"), key(1.2, [-2.6, 1.1, 0])]),
      pulse: track("halo", "emissive_intensity", [key(0, 1, "ease_in_out_sine"), key(3, 5, "ease_in_out_sine"), key(6, 1)]),
    },
  },
});
```

More reference scenes, each with a copy-paste prompt on [motionsdk.dev/prompts](https://motionsdk.dev/prompts):

- [`glass-bottle-spotlight.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/glass-bottle-spotlight.ts): glass and liquid, a blue rim spot, sparkles, slow dolly in.
- [`smart-speaker-launch.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/smart-speaker-launch.ts): fabric, a pulsing neon ring, a two-line headline.
- [`unboxing-lid-reveal.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/unboxing-lid-reveal.ts): a paperboard lid lifts and an aluminium hub rises out of a foam tray, in real-world materials.
- [`examples/slide-hero.json`](https://github.com/brainfish-ai/motion/blob/main/examples/slide-hero.json): a keynote-style title slide with a product push-in.

## Your own model

One material for the whole file:

```jsonc
"hero": { "mesh": { "geometry": { "model": { "src": "headphones.glb", "fit": 2.2 } }, "material": "preset:brushed_metal" } }
```

Several materials: a group, then one node per glTF mesh (or node) name with its own material. Scale the group to the file's units (0.01 for a file in centimetres) rather than fitting each part, so the parts stay aligned.

```jsonc
"hero":  { "transform": { "scale": [0.01, 0.01, 0.01] } },
"shell": { "parent": "hero", "mesh": { "geometry": { "model": { "src": "headphones.glb", "mesh": "Shell" } }, "material": "anodised" } },
"cups":  { "parent": "hero", "mesh": { "geometry": { "model": { "src": "headphones.glb", "mesh": "Cups" } }, "material": "leather" } }
```

glTF models face +z and sit with their base at y = 0 after `fit`. Leave `material` out and the CLI and video export shade a model with the file's own materials; for browser playback or a restyle, give each part a scene material and map the file's images through `textures`. No model? Build one from primitives or load `motion-sdk-modelling` (extrude, lathe, loft, booleans, GLB writer).

## Taste rules

- **One hero, one move.** A spin and a bob, or a rise and a pulse. Not five things moving.
- **Long lens, low camera.** `fov` 28 to 36 with the camera a little above the product's centre makes it look expensive. Wide lenses distort it.
- **Dark stage, bright object** (or the reverse with `high_key`). Mid-grey on mid-grey looks like a placeholder.
- **Reflections need something to reflect.** Chrome and gold on a plain gradient look flat: add `environment.reflections: "studio"`, a rim `spot`, or a few emissive strips.
- **Loops:** linear easing on the orbit and the spin, the bob back to its start, `seamless_loop: true`. The export reports a loop seam if one track doesn't close.

## Check

```bash
npx tsc --noEmit
node -e 'import("./scene.ts").then((m) => console.log(JSON.stringify(m.default)))' > scene.json
motion-sdk validate scene.json --final
motion-sdk render scene.json --t 2 -o still.png    # look at it
motion-sdk render scene.json --export x            # MP4, loop seam checked
```

## Docs

- [Materials](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/materials.mdx), [Lighting](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/lighting.mdx), [Camera](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/camera.mdx), [Models](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/models.mdx), [Export](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/export.mdx)
- Related skills: `motion-sdk-look-dev` (materials, post), `motion-sdk-camera` (moves, shots), `motion-sdk-export` (presets, loops), `motion-sdk-web-embed` (put it on a site).
