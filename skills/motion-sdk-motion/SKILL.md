---
name: motion-sdk-motion
description: Animate a Motion SDK scene - timeline tracks and keyframes, easing curves, springs and follow-through, smooth curves, seamless loops, path following with signals, expressions for staggered copies, and interactive state machines. Use when anything in a scene needs to move, loop, react to hover, click or scroll, or feel more alive.
---

# Motion and Easing

## Tracks

A track animates one `property` of one `target` through keyframes. Targets are node ids, or `$camera`.

| Property | Value |
| --- | --- |
| `position`, `rotation`, `scale` | `[x, y, z]`. Rotation is degrees. |
| `opacity`, `emissive_intensity` | A number |
| `color` | A hex colour |
| `look_at`, `fov` | Camera only |
| `morph` | A number: 0 is the shape's own points, 1 its first `morph` outline, 1.5 halfway to the second |
| `trim_start`, `trim_end` | A number 0 to 1: the drawn part of a shape's stroke (`trim_end` 0 → 1 draws it on) |
| `bend` | Degrees: curls a skinned limb, shared over the bones after the target (an `svg` part with `joints`, or a bone in `skin.bones`) |

A keyframe's `easing` shapes the segment that **leaves** it. The last keyframe's easing is unused.

## Worked Example: A Seamless Loop

From `examples/viral-x-loop.json`. Every track ends where it starts, or a whole turn later, so the loop has no seam.

```json
{
  "camera": { "position": [0, 1.2, 7], "target": [0, 0, 0], "fov": 38 },
  "lighting": { "rig": "neon_rim" },
  "materials": { "glow": { "preset": "neon", "color": "#ff2ec4", "emissive": "#ff2ec4", "emissive_intensity": 5 } },
  "post": { "bloom": 1.2 },
  "nodes": {
    "knot": { "mesh": { "geometry": { "torus_knot": {} }, "material": "glow" } }
  },
  "timeline": {
    "duration": 6,
    "loop": "loop",
    "tracks": {
      "spin": {
        "target": "knot",
        "property": "rotation",
        "keyframes": [
          { "t": 0, "value": [0, 0, 0], "easing": "linear" },
          { "t": 6, "value": [360, 720, 0] }
        ]
      },
      "pulse": {
        "target": "knot",
        "property": "scale",
        "keyframes": [
          { "t": 0, "value": [1, 1, 1], "easing": "ease_in_out_sine" },
          { "t": 3, "value": [1.12, 1.12, 1.12], "easing": "ease_in_out_sine" },
          { "t": 6, "value": [1, 1, 1] }
        ]
      }
    }
  },
  "exports": { "x": { "preset": "x_1x1", "seamless_loop": true } }
}
```

## Choosing an Easing

| Motion | Easing |
| --- | --- |
| Constant spin, loops, camera orbits | `linear` |
| Entrances, things arriving | `ease_out_cubic`, `ease_out_expo` |
| Exits, things leaving | `ease_in_cubic` |
| Back and forth, breathing | `ease_in_out_sine` |
| A playful overshoot | `ease_out_back` |
| Landing, dropping | `ease_out_bounce` |
| UI, hover, interactive | `spring_snappy`, `spring_gentle`, `spring_bouncy` |
| A custom curve | `{"cubic_bezier": [0.2, 0.8, 0.2, 1]}` |
| Hold then jump | `{"steps": 1}` |

Every `ease_{in,out,in_out}_{sine,quad,cubic,quart,expo,back}` exists, plus `ease_out_elastic`.

## Smooth and Springy Tracks

- `"curve": "smooth"` on a track draws one flowing curve through all its keys, with no stop at each key. Use a few keys and no per-key easing. Good for swaying, floating and hand-drawn paths.
- `"spring": {"stiffness": 120, "damping": 8}` on a track adds follow-through: the value chases the keys, overshoots and settles. Lower damping wobbles more. Pair it with `{"steps": 1}` keys for a pop that settles.

## Loops

- `timeline.loop`: `once`, `loop` or `ping_pong`.
- Make the last key equal the first, or a full turn on.
- Put the hook on screen from frame 0. A text `animate_in` pops in again every loop (`loop_seam`).
- Add `"seamless_loop": true` on the export, and the CLI checks the seam after rendering.

## Beat Sync

- `timeline.beats`: `{"bpm": 120, "offset": 0.25}` or exact `"times": [...]` in seconds. `per_bar` defaults to 4.
- `"in_beats": true` on a track: keyframe `t` counts beats (`t: 8` = two bars).
- `"pulse": {"from": 1, "to": 1.2, "every": 1}` on a track replaces keyframes with a kick on each beat (`attack` 0.03 s, `decay` 0.3 s). `every: 4` = once a bar.
- Clips share the main grid. No usable grid is `missing_beats`.
- Sound: top-level `"audio": [{"src": "vo.wav", "start": 1.5}, {"src": "clicks", "volume": 0.3}]`. `src` is a WAV path, `silence`, `tone(440)` or `clicks` (on the beat grid). Also `offset`, `duration`, `volume`, `fade_in`, `fade_out`, and `in_beats` to time `start`/`duration` in beats. MP4 exports mux it as AAC (needs `ffmpeg`, else a WAV sidecar).

## Many Things Moving

- **Copies with offsets.** Expressions in prefabs and `repeat`: `"=i * 0.1"` for a stagger, `"=rand(i)"` for a seeded jitter, `"=pick(i, '#f00', '#0f0')"` to alternate.
- **Traffic and crowds.** `paths` plus `follow` on a node, or `mesh.instances.path` for a crowd in one draw. `signals` cycle `go`, `caution` and `stop`. Followers stop at `stops` and queue.
- **Physics.** `"body": {}` on a node makes it fall and collide. It's simulated once on load and scrubs like keyframes. See `motion-sdk-particles-fx`.

## Interaction

`state_machines` switch between states on triggers: `hover_enter`, `hover_leave`, `click`, `scroll`, `in_view`, `after`, `key`, `event` and `clip_end`. A state plays a `clip` (a named set of tracks in `clips`), applies property values with `set`, or maps scroll to a clip with `scrub`. See `examples/interactive-state-machine.json`.

## Checks

- `unsorted_keyframes`, `beyond_duration`, `empty_track`, `type_mismatch`, `invalid_property`
- `loop_seam` for a loop that would jump
- Render a GIF at low size to check motion fast: `motion-sdk render scene.json --preset x_gif --width 320 --fps 12`

## Docs

- [Timeline](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/timeline.mdx), [Easing and Springs](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/easing.mdx), [Paths and Signals](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/paths.mdx)
- [Expressions](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/expressions.mdx), [Prefabs](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/prefabs.mdx), [State Machines](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/state-machines.mdx)
- Examples: `examples/viral-x-loop.json`, `examples/interactive-state-machine.json`, `examples/rig-octopus.json` (smooth tracks and skinning)
