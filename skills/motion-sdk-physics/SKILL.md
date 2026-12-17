---
name: motion-sdk-physics
description: Add deterministic physics to Motion SDK scenes - rigid bodies with primitive, convex-hull and static triangle-mesh colliders, throws and releases, shatter and destruction, block towers and dominoes, joints and ragdoll-like chains, cloth and flags in wind, flood water with floating objects, and soft pads. Simulated once at 120 Hz and scrubbable like keyframes, in the browser (WebGPU/WebGL physics bundles) and in MP4 exports. Use when a scene needs gravity, collisions, convex props, terrain collisions, smashing, demolition, cloth simulation, water or deterministic 3D rigid-body simulation.
---

# Physics

Physics in Motion SDK is part of the scene document, not a loop you write. Add `body` to a node and it falls; add `shatter` and it breaks. The world is simulated once when the scene loads, at a fixed 120 Hz step from time 0 using a spatial-hash broadphase, island sleeping and a warm-started impulse solver, then every frame is looked up, so `seek(2.5)` and an MP4 export show exactly the same pile.

## Bodies

```jsonc
"crate": {
  "transform": { "position": [0, 3.2, 0], "rotation": [20, 30, 10] },
  "mesh": { "geometry": { "box": { "size": [1.2, 1.2, 1.2] } }, "material": "preset:ceramic" },
  "body": { "mass": 2, "bounce": 0.2, "friction": 0.6 }
}
```

- **Fast-path shapes:** by default, spheres stay spheres, capsules stay capsules, and everything else is its box; or set `"shape": {"box": {...}}`, `{"sphere": {...}}`, `{"capsule": {...}}`.
- **Real mesh colliders (`collider`):** omit `shape` and set `collider` to build a shape directly from the node's mesh (built-in geometry, `terrain`, or `.glb` `model`):
  - `"collider": "convex"` builds a deterministic 3D convex hull (simplified to at most 64 vertices) with polyhedral inertia and clipped 4-point contact manifolds. Works on `dynamic`, `kinematic` and `static` bodies.
  - `"collider": "mesh"` builds an exact concave static triangle-mesh collider with a bounding-volume hierarchy (for terrain, chutes, bowls and architectural props). Requires `"type": "static"`.
  - Validation catches invalid combinations with ready-made fixes: `collider: "mesh"` on a non-static body (`collider_mesh_not_static`), `collider` on a node without a `mesh` (`collider_without_mesh`), or setting both `collider` and `shape` (`collider_shape_conflict`).
- `type`: `dynamic` (default), `static` (walls, ramps, terrain), `kinematic` (keyframed pushers that shove dynamic bodies).
- **Throw:** `velocity` (m/s) and `spin` (deg/s) at release. `start` (seconds): until then the body follows its keyframes, then it's released with the speed it had. Keyframe a wind-up, release at `start`.
- World: `"physics": {"gravity": [0, -9.81, 0], "ground": 0, "ground_friction": 0.8, "ground_bounce": 0.1}`. `"ground": null` removes the floor.
- Bodies live at the top level or under groups that don't move.

## Worked example: convex boulders on a static mesh ramp

```json
{
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "camera": { "position": [6, 5, 11], "target": [0, 1.8, 0], "fov": 40 },
  "lighting": { "rig": "golden_hour" },
  "environment": { "background": { "sky": {} } },
  "post": { "tone_mapping": "neutral", "vignette": 0.18 },
  "physics": { "gravity": [0, -9.81, 0], "ground": 0, "ground_friction": 0.78 },
  "materials": {
    "stone": { "color": "#c9c0b1", "roughness": 0.88 },
    "basalt": { "color": "#555451", "roughness": 0.9 }
  },
  "nodes": {
    "valley": {
      "mesh": {
        "geometry": { "terrain": { "size": [30, 30], "resolution": 32, "height": 2.4, "seed": 7, "valley": { "width": 3, "walls": 3.5, "rise": 6, "wander": 0.8 } } },
        "material": "stone"
      },
      "body": { "type": "static", "collider": "mesh", "friction": 0.72 }
    },
    "boulder_a": {
      "transform": { "position": [-0.8, 5.2, -1.5], "rotation": [25, 40, 15], "scale": [1.1, 0.85, 1.0] },
      "mesh": { "geometry": { "icosahedron": { "radius": 0.55, "detail": 1 } }, "material": "basalt" },
      "body": { "collider": "convex", "mass": 3.0, "friction": 0.7, "bounce": 0.1 }
    },
    "boulder_b": {
      "transform": { "position": [0.7, 6.4, -1.1], "rotation": [60, 15, 35], "scale": [0.9, 1.05, 0.85] },
      "mesh": { "geometry": { "icosahedron": { "radius": 0.5, "detail": 0 } }, "material": "stone" },
      "body": { "collider": "convex", "mass": 2.4, "friction": 0.7, "bounce": 0.1 }
    }
  },
  "timeline": { "duration": 4, "loop": "once" }
}
```

A full 180-boulder quarry avalanche over a static triangle-mesh chute is [`examples/ts/physics-avalanche.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/physics-avalanche.ts).

## Worked example: ball through a tower

```json
{
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "camera": { "position": [4, 4, 12], "target": [0, 1.8, 0], "fov": 40 },
  "lighting": { "rig": "golden_hour" },
  "environment": { "background": { "sky": {} } },
  "post": { "tone_mapping": "neutral", "vignette": 0.25 },
  "physics": { "gravity": [0, -9.81, 0], "ground": 0, "ground_friction": 0.8 },
  "materials": { "floor": { "preset": "gravel", "color": "#8c7a66" }, "wood": { "preset": "matte_clay", "color": "#c9944f" } },
  "nodes": {
    "floor": { "transform": { "rotation": [-90, 0, 0] }, "mesh": { "geometry": { "plane": { "size": [50, 50] } }, "material": "floor" } },
    "b0": { "transform": { "position": [-0.51, 0.5, 0] }, "mesh": { "geometry": { "box": { "size": [1, 1, 1] } }, "material": "wood" }, "body": { "mass": 1, "friction": 0.7, "bounce": 0.05 } },
    "b1": { "transform": { "position": [0.51, 0.5, 0] }, "mesh": { "geometry": { "box": { "size": [1, 1, 1] } }, "material": "wood" }, "body": { "mass": 1, "friction": 0.7, "bounce": 0.05 } },
    "b2": { "transform": { "position": [0, 1.5, 0] }, "mesh": { "geometry": { "box": { "size": [1, 1, 1] } }, "material": "wood" }, "body": { "mass": 1, "friction": 0.7, "bounce": 0.05 } },
    "b3": { "transform": { "position": [0, 2.5, 0] }, "mesh": { "geometry": { "box": { "size": [1, 1, 1] } }, "material": "wood" }, "body": { "mass": 1, "friction": 0.7, "bounce": 0.05 } },
    "ball": { "transform": { "position": [-9, 1.6, 0] }, "mesh": { "geometry": { "sphere": { "radius": 0.6 } }, "material": "preset:chrome" }, "body": { "mass": 30, "velocity": [14, 0.5, 0], "start": 0.5 } }
  },
  "timeline": { "duration": 4, "loop": "once" }
}
```

A 6 x 4 brick tower in TypeScript (a loop instead of 24 hand-written nodes) is [`examples/ts/prompts/box-tower-collapse.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/box-tower-collapse.ts).

## Shatter

```jsonc
"pane": {
  "transform": { "position": [0, 1.4, 0] },
  "mesh": { "geometry": { "box": { "size": [3.2, 2.4, 0.12] } }, "material": "glass" },
  "shatter": { "start": 0.9, "pieces": [9, 7, 1], "speed": 5, "from": [0, 1.4, 1] }
}
```

A box breaks into `pieces` (x, y, z counts) of chunk bodies at `start`, bursting away from `from`. Time the impact to it: a ball released with `velocity` that reaches the pane at `start`, plus a `sparks` burst whose `opacity` track turns on at the same moment. Reference: [`glass-pane-smash.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/glass-pane-smash.ts), [`examples/physics-demolition.json`](https://github.com/brainfish-ai/motion/blob/main/examples/physics-demolition.json).

## Joints

`"joint": {"parent": "upper", "kind": "hinge", "axis": [0, 0, 1], "limits": [0, 90]}` on a body links it to another body. `kind`: `hinge`, `universal` (with `axis2`), `ball` (limits' max is the swing cone), `fixed`. `stiffness` + `target` drive a motor; `track_keyframes: true` follows keyed poses but yields on contact; `couple` copies another joint's angle (tendons). Both nodes need a `body`; links must not form a cycle. Reference: [`examples/ts/physics-hand.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/physics-hand.ts), a 25-joint hand grasping a sphere.

## Cloth

```jsonc
"banner": {
  "transform": { "position": [2.25, 4.8, 0] },
  "cloth": { "preset": "flag", "size": [4.2, 2.4], "segments": [28, 16], "material": "silk",
             "pins": [{ "edge": "left_edge" }],
             "wind": { "strength": 5, "direction": [1, 0, 0.3], "turbulence": 0.5 } }
}
```

A sheet in the node's local XY plane (rotate `[-90, 0, 0]` to lay it flat: tablecloths, drapes over bodies). Pins hold an `edge`, the corners or a `uv` point and can ride on a `node`. `self_collide` for folds. Give the material `double_sided: true`. Reference: [`cloth-banner.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/cloth-banner.ts), [`examples/ts/physics-flag.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/physics-flag.ts).

## Flood water

`"flood": {"size": [13, 11], "cells": 64, "material": "sea", "sources": [{"position": [-5, -4], "radius": 1.1, "rate": 7, "start": 0.3}]}` on a node at floor height simulates shallow water over that area: it pours from `sources`, spills from `fill` blocks (a dam break) or starts at `level`, runs downhill over terrain and piles against `static` bodies. Dynamic bodies float with `body.buoyancy` (1 rides half under, 2 bobs high, below 0.5 sinks). Use a material with `water` for the surface. Reference: [`flood-harbor.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/flood-harbor.ts).

## Soft pads

`"soft": {"preset": "fingertip"}` (`palm`, `jelly`, `rubber`) squashes against bodies and the ground and springs back.

## In the browser

```typescript
import { createPlayer, needsPhysics } from "@motion-sdk/core";
import scene from "./scene"; // your defineScene(...) module

const canvas = document.querySelector("canvas")!;
needsPhysics(JSON.stringify(scene)); // true when a node has body, shatter, cloth, flood, joint or soft
const player = await createPlayer(canvas, scene); // "auto" fetches the webgpu-physics (or webgl-physics) bundle
player.seek(1.5); // baked on load, so any time scrubs
```

Pass `{ physics: true }` if an agent will stream bodies into a scene that starts without them. The lean player, authoring and WebGL2 bundles stay physics-free. A scene with both `splats` and physics gets the splat bundle, which has no physics. Native uses SIMD math and wasm doesn't, so a long chaotic pile can drift slightly between the CLI and the browser; each is deterministic on its own.

## Rules of thumb

- Real sizes and masses: metres and kilograms. A 1 m crate is mass 1 to 5; a wrecking ball 30+.
- Separate stacked boxes by a hair (1.02 spacing) so they don't start interpenetrating and explode.
- Give the hero hit a clear camera angle and enough duration (4 to 6 s) for the pile to settle.
- React to a baked hit (a marble lands in a bin, a ball reaches the floor) with a state-machine `contact` trigger: `{"contact": {"a": "marble13", "b": "bin3"}}`. It reads the baked poses, so it fires the same way every run. Use `contact`, not `overlap`: resting bodies touch without interpenetrating.
- Need interactive, per-frame physics driven by your own engine? Use runtime overrides (`player.setTransforms`) and keep the simulation in your code.

## Check

`motion-sdk validate scene.json --final`, then render stills before, at and after the impact (`--t 0.4`, `--t 1`, `--t 3.5`). `motion-sdk verify` checks motion on the baked result: `expect("ball").movesRight({ during: [0.5, 1] })`.

## Docs

- [Physics](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/physics.mdx), [Physics performance](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/physics-performance.mdx), [Water](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/water.mdx), [Player](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/reference/player.mdx)
- Related skills: `motion-sdk-particles-fx` (sparks, dust, debris particles), `motion-sdk-camera` (framing the impact), `motion-sdk-export`.
