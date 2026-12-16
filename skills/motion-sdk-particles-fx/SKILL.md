---
name: motion-sdk-particles-fx
description: Add effects to a Motion SDK scene - particle presets (sparks, smoke, snow, spray, embers, confetti, sparkles, bokeh, starfield), emitters, streaks and trails, glow, rigid-body physics and shatter. Use when a scene needs atmosphere, impact, weather, celebration, debris or anything that bursts, falls or drifts.
---

# Particles and FX

A particle system is a node with `particles` instead of a mesh. It's one draw call however many particles there are, and it's deterministic: seeded, and evaluated in closed form, so any frame renders the same.

## Pick a Preset

| Preset | Looks like | Tips |
| --- | --- | --- |
| `sparks` | Hot streaks that fall and shrink | Add `gravity`. Streaks by default. |
| `smoke` | Soft, rising, growing puffs | Low `speed`, high `grow` |
| `snow` | Gentle falling flakes | A big `box` emitter around the action |
| `spray` | White water or wheel spray | Fast, billowing. Pair with `trail`. |
| `embers` | Glowing drifting motes | Warm `colors`, `glow` |
| `confetti` | Tumbling coloured paper | Celebrations |
| `sparkles` | Twinkling points | Ambient magic |
| `bokeh` | Soft out-of-focus discs | Backgrounds |
| `starfield` | Stars | A big `sphere` emitter |

Presets set good defaults. Override only what you need.

## Fields

| Field | Use |
| --- | --- |
| `count` | Live particles. Hundreds to a few thousand. |
| `lifetime` | Seconds each particle lives |
| `speed`, `direction`, `spread` | Launch speed, and a cone: `direction` plus `spread` as a half-angle in degrees. Leave both out to emit every way. |
| `emitter` | `"point"`, `{"sphere": {"radius": r}}`, `{"box": {"size": [x, y, z]}}` or `{"surface": ...}` |
| `gravity`, `drag` | Forces. Drag slows particles after they shoot out. |
| `size`, `grow` | Size at birth, and at the end of life |
| `colors` | A gradient over life. A last colour with `00` alpha fades out. |
| `glow` | Above 1 it blooms. Turn on `post.bloom`. |
| `stretch` | Draw a streak over that many seconds of travel. Rain, snow in headlights, tracers. |
| `trail` | Leave particles where they were born, so a moving emitter draws a wake. Parent it to the moving node. |

## Worked Example: Sparks From a Grinder

```json
{
  "camera": { "position": [0, 1.5, 6], "target": [0, 0.8, 0], "fov": 35 },
  "lighting": { "rig": "dramatic_noir" },
  "environment": { "background": { "solid": "#06070a" }, "fog": { "color": "#06070a", "density": 0.08 } },
  "post": { "bloom": 1.0, "bloom_radius": 0.6, "tone_mapping": "agx" },
  "materials": { "floor": { "preset": "brushed_metal", "color": "#2a2d33" } },
  "nodes": {
    "floor": {
      "mesh": { "geometry": { "plane": { "size": [60, 60] } }, "material": "floor" },
      "transform": { "rotation": [-90, 0, 0] }
    },
    "sparks": {
      "transform": { "position": [0, 1, 0] },
      "particles": {
        "preset": "sparks",
        "count": 600,
        "lifetime": 1.2,
        "speed": 6,
        "direction": [1, 0.6, 0],
        "spread": 25,
        "gravity": [0, -9, 0],
        "size": 0.05,
        "glow": 5,
        "colors": ["#fff2c0", "#ff9a30", "#ff400000"]
      }
    }
  },
  "timeline": { "duration": 4, "loop": "loop" }
}
```

Fade a whole system in or out with an `opacity` track on its node.

## Physics and Shatter

- `"body": {}` on a node makes it a rigid body. The shape comes from the mesh: spheres stay spheres, everything else is its box. Fields: `type` (`dynamic`, `static`, `kinematic`), `mass`, `bounce`, `friction`, `velocity`, `spin` and `start`.
- `"physics": {"gravity": [0, -9.81, 0], "ground": 0}` sets the world. `"ground": null` removes the floor.
- `"shatter": {"start": 2.5, "pieces": [6, 5, 1], "speed": 4, "from": [0, 0, -0.5]}` on a box breaks it into chunks that burst away from `from`.
- Physics is simulated once on load, then scrubs like keyframes. Bodies belong at the top level or under groups that don't move. In the browser it needs the authoring bundle, which is picked automatically.

See `examples/physics-demolition.json` for a wall that shatters under a wrecking ball.

## Weather

For rain, snow or mist over a whole set, put `weather` on a node instead of tuning particles by hand. It's a film build (CLI and export, not the browser player).

```jsonc
"nodes": {
  "street": {},
  "road": {"parent": "street", "transform": {"rotation": [-90, 0, 0]}, "mesh": {"geometry": {"plane": {"size": [30, 30]}}, "material": "asphalt"}},
  // Rain over the street: streaks blown by the wind, splashes on the road, and the road made wet.
  "rain": {"parent": "street", "weather": {"rain": {"intensity": 1, "wind": [1.5, 0, 0], "area": [16, 12], "wet": 0.8}}},
  // Or: {"snow": {"intensity": 0.9, "wind": [-0.8, 0, 0]}}, or ground mist {"fog": {"intensity": 0.8, "height": 1.2, "color": "#f6dcc8"}}
}
```

- `intensity` 0..2 (drizzle to storm), `wind` in m/s, `area` `[x, z]` in metres, `height` to fall from (or the mist's depth).
- `wet` soaks the meshes under the weather node's parent (or `wet_target`): surfaces facing the sky darken, gloss over and lose their bumps, walls stay dry, and asphalt or stone `puddles` stand only once wet. Unlit, water and glass materials stay as they are.
- Weather follows a shot's time remap: slow motion slows the rain, and a freeze frame hangs it in the air.

## Checks

- Too many particles slow every frame. Start at a few hundred.
- Particles loop with the timeline, so a looping scene needs nothing extra.
- `over_budget` means a count is past the engine's limit.

## Docs

- [Particles](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/particles.mdx), [Physics](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/physics.mdx), [Post Effects](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/post.mdx)
- Examples: `examples/viral-x-loop.json` (sparkles), `examples/physics-demolition.json`, `examples/film-lantern-heart.json` (rain, snow and mist)
