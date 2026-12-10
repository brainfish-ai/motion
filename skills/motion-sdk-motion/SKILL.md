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
| `ik_mix` | 0 to 1: how much the target's `ik` wins over its keyed pose (0 is pure keys) |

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

## Characters: IK, Constraints and Walks

Don't key knees, elbows and feet. Key goals and let IK do the joints:

- `"ik": {"target": "foot"}` on a chain's end (an ankle, a wrist, an SVG limb's last joint via `"with": {"leg.joint2": {"ik": {...}}}`) turns the two bones above it (`chain`) so the end reaches the goal. `bend` (`"cw"`/`"ccw"`) picks the knee's side in 2D; `pole` (a node in front of the knee) bends it in 3D, for front views. `soft` keeps knees from snapping straight.
- `"plant": [[0.2, 0.8]]` on a top-level goal holds it still for each window, so the foot can't slide. Scene `"ground": {"y": -1.6}` keeps planted goals above the floor.
- `"constrain": [{"attach": {"to": "hand"}}]` carries a spear in a hand (its own keys still play on top). `aim` turns toward a node in the screen plane, `look_at` in 3D (+z at the node, `up` kept; `"axis": "neg_z"` for cameras and lights), `limit` clamps a turn. Each has `influence`.

```json
{
  "camera": { "projection": "orthographic", "ortho_height": 6, "position": [0, 0, 10] },
  "materials": { "ink": { "color": "#2a1c14", "unlit": true } },
  "nodes": {
    "thigh": { "transform": { "position": [0, 1.5, 0] }, "mesh": { "geometry": { "shape": { "circle": 0.15 } }, "material": "ink" } },
    "shin": { "parent": "thigh", "transform": { "position": [0, -1, 0] }, "mesh": { "geometry": { "shape": { "circle": 0.12 } }, "material": "ink" } },
    "ankle": { "parent": "shin", "transform": { "position": [0, -1, 0] }, "mesh": { "geometry": { "shape": { "circle": 0.12 } }, "material": "ink" }, "ik": { "target": "foot", "bend": "ccw" } },
    "foot": { "plant": [[0.2, 0.8]] }
  },
  "timeline": {
    "duration": 1,
    "loop": "once",
    "tracks": {
      "step": { "target": "foot", "property": "position", "keyframes": [{ "t": 0, "value": [-0.6, -0.3, 0], "easing": "linear" }, { "t": 1, "value": [0.6, -0.3, 0] }] }
    }
  }
}
```

In TypeScript, `walk()` keys a whole walk (side, front or three-quarter): the foot goals with their plant windows, the body's travel, bob and sway, and arm swing, plus a `planted` check per contact. `limb(drawing, "leg-l", { target: "foot-l" })` wires an SVG leg, `crowd()` puts several walkers out of step, `lag(track, { delay, overshoot })` adds follow-through (`scale`/`offset` map it onto another part's rest pose), `drag(track, { target, rest })` bends a loose child (a sprout, an antenna) against each move and springs it back, and `hand.tracks(rig, [hand.pose("fist", 0)])` poses fingers. Front views need more `lift` than side views to read under an orthographic camera (the defaults handle it; a march wants more), and `footScale` grows the swing foot toward the camera. Verify with `expect(ankle).planted({ during })`, `expect(ankle).lifts({ during, min })` over each of `walk().swings`, `expect(wrist).reaches(goal)` and `expect(spear).attachedTo(hand)`. See `examples/ts/rig-walk.ts`.

## glTF Characters: Library Clips

For a 3D humanoid character (a `.glb` with a skeleton), don't key bones or build IK: play a clip from the bundled CC0 library by name. Any humanoid rig plays any library clip; bones are detected from common naming conventions and the clip is retargeted to the character's proportions.

```jsonc
"hero": {
  "transform": { "position": [-2, 0, 1], "rotation": [0, 90, 0] },
  "mesh": { "geometry": { "model": { "src": "character.glb", "animation": { "clip": "library:walk", "plant_feet": true } } } }
}
```

- Clips: `idle`, `idle_talking`, `idle_arms_crossed`, `idle_phone`, `walk`, `walk_formal`, `walk_carry`, `jog`, `sprint`, `crouch_idle`, `crouch_walk`, `sit_down`, `sit`, `sit_talking`, `stand_up`, `wave`, `yes`, `no`, `dance`, `jump_start`, `jump`, `jump_land`, `interact`, `pick_up`, `push`, `throw`, `punch_jab`, `punch_cross`, `hit_chest`, `hit_head`, `death`, `get_up`, `roll`, `climb_up`, `kneel_work`, `swim`, `zombie_walk`, `zombie_idle`. One-shots (`sit_down`, `stand_up`, `jump_*`, `hit_*`, `punch_*`, `death`, `get_up`, `pick_up`, `interact`, `throw`, `climb_up`, `roll`) want `"loop": false`.
- Walks and jogs move the character forward along its node's facing (`"root_motion": "apply"`, the default): rotate the node to aim, and place it where the walk starts. `"root_motion": "in_place"` keeps it over the node, for a `follow` path or position keys.
- `"plant_feet": true` pins each foot while it's on the ground, so walks don't slide.
- `speed`, `offset`, `fade` and `layers` work as with file clips; a layer can be a library clip (an additive `library:wave` over `library:walk`).
- If a bone is detected wrong, map it: `"humanoid": {"left_upper_arm": "ArmUpper.L"}` on the `model`.
- Native renders only (CLI, video export): the browser draws such a model in its rest pose. Validation flags unknown clips (`unknown_library_clip`) and bones (`unknown_bone`) with a fix. See `examples/characters-on-set.json`.

## Faces: Lip Sync, Blinks and Gaze

Native renders and exports only (the CLI; browser bundles don't read these fields). A face is a glTF model with ARKit-named morph targets (`jawOpen`, `mouthFunnel`, `mouthPucker`, `mouthClose`, `eyeBlinkLeft`, ...); shapes a model lacks are skipped.

- Mouth: put the voice in `audio`, run `motion-sdk lipsync vo/line.wav --transcript "the words" --scene scene.json --target hero` (Rhubarb Lip Sync when installed, else a built-in estimator that also handles sung vowels), and it writes `timeline.lipsync.<track>`: `{"target": "hero", "audio": 0, "visemes": [{"t": 0.2, "v": "D"}, ...]}`. Visemes are `A`-`H` and `X` (rest); cue times count from the start of the sound file. `jaw: {"node": "jaw", "angle": 20}` also turns a jaw bone; `shapes` overrides the morph table per viseme; `strength` under 1 mumbles; `blend`, `lead`, `attack`, `release` tune smoothing (the defaults don't chatter).
- Life: `"face"` on the character node. `"blink": {}` (about every 4 s, seeded; `"at": [3.05]` on cue; `lids` turns eyelid nodes), `"eyes": {"nodes": ["eye_l", "eye_r"], "look_at": "$camera"}` (eyes face +Z; seeded saccades), `"head": {"node": "head", "neck": "neck", "look_at": "target", "range": [35, 20]}` (soft-clamped), `"breathe": {"node": "chest"}`. Key the `look_at` node to direct the gaze.

```jsonc
"nodes": {
  "head": { "mesh": { "geometry": { "model": { "src": "hero.glb" } } },
    "face": { "blink": {}, "eyes": { "nodes": ["eye_l", "eye_r"], "look_at": "$camera" }, "breathe": {} } }
},
"timeline": { "lipsync": { "line": { "target": "head", "audio": 0, "visemes": [{ "t": 0, "v": "X" }, { "t": 0.3, "v": "D" }, { "t": 0.8, "v": "X" }] } } }
```

See `examples/ts/face-singer.ts` (a singer modelled and voiced in TypeScript). Check frames at the open vowels and the closed consonants: `motion-sdk render scene.json --t 1.4 -o ah.png`.

## Interaction

`state_machines` switch between states on triggers: `hover_enter`, `hover_leave`, `click`, `scroll`, `in_view`, `after`, `key`, `event`, `clip_end`, and the collision triggers `overlap` and `contact` (`{"overlap": {"a": "player", "b": "crates"}}`: fires when the two nodes' mesh or `body.shape` colliders meet on an evaluated frame; path copies need `instances.path.collider`; `contact` adds a `distance` and suits baked rigid bodies). No simulation, so it stays deterministic and scrubbable. A state plays a `clip` (a named set of tracks in `clips`), applies property values with `set`, or maps scroll to a clip with `scrub`. See `examples/interactive-state-machine.json`.

## Checks

- `unsorted_keyframes`, `beyond_duration`, `empty_track`, `type_mismatch`, `invalid_property`
- `loop_seam` for a loop that would jump
- Render a GIF at low size to check motion fast: `motion-sdk render scene.json --preset x_gif --width 320 --fps 12`

## Docs

- [Timeline](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/timeline.mdx), [Easing and Springs](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/easing.mdx), [Paths and Signals](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/paths.mdx), [Characters](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/characters.mdx)
- [Rigging](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/rigging.mdx), [Faces](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/faces.mdx), [Walk Cycles](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/guides/walk-cycle.mdx)
- [Expressions](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/expressions.mdx), [Prefabs](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/prefabs.mdx), [State Machines](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/state-machines.mdx)
- Examples: `examples/viral-x-loop.json`, `examples/interactive-state-machine.json`, `examples/rig-octopus.json` (smooth tracks and skinning), `examples/rig-walk.json` (IK legs on planted feet, from `examples/ts/rig-walk.ts`)
