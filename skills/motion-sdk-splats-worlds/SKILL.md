---
name: motion-sdk-splats-worlds
description: Build 3D worlds and Gaussian splat scenes with Motion SDK - procedural terrain, dunes and mountains, islands and lagoons, skies with sun and clouds, fog, reflective water, instanced rocks and trees scattered on terrain, and Gaussian splats from signed-distance shapes, glTF meshes or .ply/.splat captures with baked light and soft shadows. Use when asked for a landscape, environment, open world flyover, 3D world, diorama, gaussian splatting, 3DGS viewer, splat scene or a stylised low-poly or point-cloud look.
---

# Worlds and Gaussian Splats

Two ways to build a place:

- **Mesh worlds:** `terrain` geometry, a procedural `sky`, `fog`, a `water` plane and thousands of rocks or trees scattered with `instances.on_terrain` in one draw call. Cheap, runs in every bundle.
- **Splat worlds:** a `splats` node samples signed-distance shapes (and glTF meshes) into thousands of small soft discs with light, soft shadows and ambient occlusion baked in once on load, or loads a `.ply`/`.splat` 3D Gaussian Splatting capture.

Both are deterministic: terrain, scatter and splat sampling are seeded, so the same scene gives the same world every load.

## Mesh world recipe

1. Sky: `"environment": {"background": {"sky": {"sun": {"azimuth": -20, "elevation": 5}, "clouds": {"coverage": 0.4}}}}`. `{"sky": {}}` alone is golden hour. Leave `fog.color` out and fog takes the horizon colour, so distance melts into the sky.
2. Ground: `{"terrain": {"size": [220, 220], "height": 7, "scale": 38}}` (`ridged: true` for dunes and ridges; `flat: {center, radius, falloff}` for a level lot or a lagoon). Mountains: a second, bigger, ridged terrain far away.
3. Scatter: a child mesh of the terrain node with `"instances": {"on_terrain": {"terrain": "dunes", "count": 260, "scale": [0.4, 2], "tilt": 25, "sink": 0.2, "clump": 0.6, "max_slope": 28}}`. Thin things (stems, trunks) get `segments` 5 to 8.
4. Water: a big `plane` rotated `[-90, 0, 0]` with a material `{"color": "#14506b", "roughness": 0.2, "water": {"waves": 0.18, "scale": 3, "reflect": 1}}`. One water level per scene.
5. Camera: wide-ish lens (`fov` 40 to 50) and one slow move: `orbit`, `crane_up` or a shot `via` waypoints for a flyover.

## Worked example: atoll

```json
{
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "camera": { "position": [0, 16, 34], "target": [0, 1.5, 0], "fov": 40, "move": { "preset": "orbit", "easing": "linear" } },
  "lighting": { "rig": "golden_hour" },
  "environment": { "background": { "sky": { "clouds": { "coverage": 0.4 } } }, "fog": { "density": 0.006 } },
  "post": { "tone_mapping": "neutral", "bloom": 0.35, "vignette": 0.2 },
  "materials": {
    "sea": { "color": "#14506b", "roughness": 0.2, "water": { "waves": 0.18, "scale": 3, "speed": 0.8, "reflect": 1 } },
    "land": { "preset": "gravel", "color": "#b69a62" },
    "rock": { "preset": "rock", "color": "#706a6a" },
    "palm": { "color": "#4f8a3a", "shading": "flat" }
  },
  "nodes": {
    "sea": { "transform": { "position": [0, -0.2, 0], "rotation": [-90, 0, 0] }, "mesh": { "geometry": { "plane": { "size": [300, 300] } }, "material": "sea" } },
    "island": { "transform": { "position": [0, -0.9, 0] }, "mesh": { "geometry": { "terrain": { "size": [46, 46], "height": 4.2, "scale": 14, "flat": { "center": [0, 0], "radius": 4, "falloff": 16 } } }, "material": "land" } },
    "rocks": { "parent": "island", "mesh": { "geometry": { "icosahedron": { "radius": 0.5 } }, "material": "rock", "instances": { "on_terrain": { "terrain": "island", "count": 140, "scale": [0.3, 1.1], "squash": 0.5, "tilt": 20, "sink": 0.12, "clump": 0.5 } } } },
    "shrubs": { "parent": "island", "mesh": { "geometry": { "cone": { "radius": 0.5, "height": 1.2, "segments": 6 } }, "material": "palm", "instances": { "on_terrain": { "terrain": "island", "count": 90, "scale": [0.6, 1.5], "max_slope": 25, "clump": 0.7 } } } }
  },
  "timeline": { "duration": 14, "loop": "loop" }
}
```

TypeScript: [`examples/ts/prompts/lagoon-atoll.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/lagoon-atoll.ts). Dunes at dusk with a city-glow horizon and drifting dust: [`desert-dusk-flyover.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/desert-dusk-flyover.ts).

## Splat recipe

```ts
import { defineScene } from "@motion-sdk/scene";

export default defineScene({
  camera: { position: [0, 2.2, 10], target: [0, 1.6, 0], fov: 34, move: { preset: "dolly_in", easing: "ease_in_out_sine" } },
  lighting: { rig: null },
  environment: { background: { linear_gradient: { from: "#243063", to: "#0a0a18", angle: 180 } } },
  post: { tone_mapping: "none", bloom: 0.3 },
  nodes: {
    alley: {
      splats: {
        spacing: 0.07,
        falloff: 1,
        light: {
          sun_direction: [-0.4, 0.8, 0.4], sun_color: "#8fa4ff", sun_intensity: 0.6, sky: "#34407a", ground: "#1a1626",
          shadows: true,
          lamps: [{ position: [-2.2, 2.6, 1.2], color: "#ffb460", intensity: 3, radius: 6 }],
        },
        shapes: [
          { shape: { box: { size: [12, 0.2, 14] } }, position: [0, -0.1, -2], color: "#3d4458", noise: 0.5, spacing: 0.1 },
          { shape: { box: { size: [3.2, 6, 12] } }, position: [-4.4, 3, -3], color: "#6f4f4a", noise: 0.6 },
          { shape: { box: { size: [0.1, 1.4, 1] } }, position: [-2.78, 1.6, 0.8], subtract: true, color: "#ffc070", emissive: true },
          { shape: { sphere: { radius: 0.22 } }, position: [-2.2, 2.6, 1.2], color: "#ffd090", emissive: true },
        ],
      },
    },
  },
  timeline: { duration: 6, loop: "once" },
});
```

Full scene: [`lantern-alley-splats.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/lantern-alley-splats.ts).

- **Shapes:** `sphere`, `box` (with `round`), `cylinder`, `capsule`, `ellipsoid`, placed with `position`/`rotation`. They union in order; `blend` melts neighbours together; `subtract` carves (the opened faces take the carver's `color`; `emissive: true` makes a glowing window or doorway). `noise` breaks colour up like stone. Buried surfaces cost nothing.
- **Meshes:** `meshes: [{ src: "chair.glb", fit, position, parts: { seat: { color: "#8a5a3a" } } }]` samples glTF triangles into the same cloud; `animation: { clip: "Walk" }` makes the cloud follow skinned joints.
- **Captures:** `src: "scan.ply"` (3DGS binary little endian) or `.splat`, drawn as captured (not re-lit), up to 4 million splats; `scale` and `opacity` apply to all.
- **Light** is baked: `sun_*`, `sky`/`ground` ambient, point `lamps`, `shadows`. Scene lights, fog and shadow maps don't touch splats; bake whatever should be on them.
- **Density:** `spacing` is world units between splats; halving it quadruples the count. ~100k is comfortable, a million is for big GPUs. Give floors and far walls a coarser per-shape `spacing`.
- **Soft or solid:** `falloff: 1` soft Gaussians (sorted on the CPU when the view changes); `falloff: 0` crisp depth-writing discs, great with `post.pixel_art`.

## Where it runs

- CLI, export and native renders: always.
- Browser: `createPlayer` fetches the separate `webgpu-splat` / `webgl-splat` bundle when the first scene has a `splats` node (or `{ splats: true }`). The default bundles never grow.
- `validate()` from `@motion-sdk/core/validate` uses the authoring bundle, which doesn't know `splats`; validate splat scenes with `motion-sdk validate`.
- A scene with splats and physics gets the splat bundle, which has no physics.

## Check

`motion-sdk validate scene.json --final`, then a still from the camera's start and end (`--t 0`, `--t 5.9`): look for holes (spacing too coarse), flat lighting (missing `shadows` or `lamps`) and a horizon line where fog should melt it.

## Docs

- [Gaussian Splats](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/splats.mdx), [Terrain](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/terrain.mdx), [Scatter](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/scatter.mdx), [Sky](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/sky.mdx), [Fog](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/fog.mdx), [Water](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/water.mdx), [Pixel Art](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/pixel-art.mdx)
- Related skills: `motion-sdk-look-dev` (sky, fog, grade), `motion-sdk-camera` (flyovers with `via`), `motion-sdk-modelling` (meshes to sample).
