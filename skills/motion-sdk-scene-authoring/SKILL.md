---
name: motion-sdk-scene-authoring
description: Write a Motion SDK scene from a brief - pick the camera, light rig and materials, block out the nodes, then validate and render a still to check it. Use when starting any new Motion SDK scene, hero animation, product shot or social loop.
---

# Scene Authoring

A scene is one JSON file. Write it in this order, validating as you go. Load `motion-sdk` first if you haven't.

## Workflow

1. **Brief to plan.** Write down the subject, the mood, the aspect ratio, the length and whether it loops.
2. **Canvas and export.** Set `canvas` (size, fps) and an `exports` entry with a preset, such as `x_1x1` or `tiktok`.
3. **Camera.** Place it, aim it with `target`, pick `fov` (35 to 45 for most shots, 15 to 30 for a product close-up). Add a `move` preset for life.
4. **Light.** Start with a `lighting.rig` preset. Add your own lights only if the rig isn't enough.
5. **Materials.** Use presets (`"material": "preset:chrome"`), or a named material with a preset and a colour.
6. **Nodes.** Big shapes first. Group with `parent`. Use `mesh.instances` or prefabs for copies. For real-world things (a lamp post, a bench, a tree, a house front, a person, a sky), run `motion-sdk assets search <words>` first and place what it finds with `{"asset": "<id>"}`. See `motion-sdk-assets`.
7. **Motion.** Add timeline tracks. See `motion-sdk-motion`.
8. **Check.** Type-check, validate, render stills, look at them, fix.

In TypeScript (preferred when you write code), `tsc --noEmit` catches field typos, wrong presets and wrong value shapes first, then the engine's validator checks the rest:

```ts
import { defineScene, mesh } from "@motion-sdk/scene";
import { formatIssues, validate } from "@motion-sdk/core/validate";

const scene = defineScene({ nodes: { hero: { mesh: mesh({ torus_knot: {} }, { material: "preset:gold" }) } } });
const report = await validate(scene, { final: true });
console.log(formatIssues(report) || "ok");
```

```bash
motion-sdk validate scene.json --final
motion-sdk render scene.json -t 1 -o check.png
```

## Worked Example

A product hero in under 40 lines: a gold torus knot on a clay floor, a slow orbit and a soft studio rig. This is `apps/docs/examples/camera.json` with a title.

```json
{
  "canvas": { "width": 1080, "height": 1080, "fps": 30 },
  "camera": {
    "position": [0, 1.2, 7],
    "target": [0, 0.5, 0],
    "fov": 38,
    "move": { "preset": "orbit", "easing": "linear" }
  },
  "lighting": { "rig": "studio_soft" },
  "environment": {
    "background": { "radial_gradient": { "inner": "#1b2233", "outer": "#07090f" } }
  },
  "materials": { "floor": { "preset": "matte_clay", "color": "#2a2f3a" } },
  "nodes": {
    "floor": {
      "mesh": { "geometry": { "plane": { "size": [30, 30] } }, "material": "floor" },
      "transform": { "rotation": [-90, 0, 0] }
    },
    "hero": {
      "transform": { "position": [0, 0.9, 0] },
      "mesh": {
        "geometry": { "torus_knot": { "radius": 0.7, "tube": 0.24 } },
        "material": "preset:gold"
      }
    },
    "title": {
      "transform": { "position": [0, 2.4, 0] },
      "text": { "content": "Gold standard", "font": "display_black", "size": 0.3 }
    }
  },
  "timeline": { "duration": 6, "loop": "loop" },
  "exports": { "x": { "preset": "x_1x1", "seamless_loop": true } }
}
```

## Rules That Save a Retry

- Everything is optional and every map is keyed by id (`[A-Za-z0-9_-]`).
- A node has at most one of `mesh`, `text` and `particles`. None makes it a group.
- Variants are one-key objects, like `{"sphere": {"radius": 1}}`.
- Rotations are degrees, colours are hex strings, times are seconds.
- A `plane` faces +z. Rotate it `[-90, 0, 0]` to make a floor.
- Text `size` is the cap height in world units. `max_width` wraps it.
- Use `node.color` to tint one copy instead of making a new material.
- Unknown keys are errors, including `$schema`.

## Bigger Scenes

Write repeated things once with `prefabs` and `repeat`. Lay out rows and rings with `mesh.instances`. Use expressions like `"=i * 2"` for per-copy values. See [Prefabs](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/prefabs.mdx), [Instancing](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/instancing.mdx) and [Expressions](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/expressions.mdx).

## Docs

- [Your First Scene](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/concepts/first-scene.mdx) and [The Scene Document](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/concepts/scene-document.mdx)
- [Nodes](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/nodes.mdx), [Geometry](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/geometry.mdx), [Text](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/text.mdx)
- [Scene reference](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/reference/scene.mdx) for every type
- Examples: `examples/viral-x-loop.json`, `examples/slide-hero.json`, `apps/docs/examples/`
