---
name: motion-sdk-camera
description: Direct the camera in a Motion SDK scene - framing, lens choice, move presets, flights through waypoints, following a subject, and edits with hard cuts between shots. Use when a scene needs camera moves, a shot list, a cinematic feel or a recreated edit.
---

# Camera and Shots

There are two ways to drive the camera. Use one, not both.

- **`camera`** is one continuous camera: a pose plus an optional `move` preset or `$camera` tracks. Use it for loops and single shots.
- **`shots`** is an edit: an ordered list with hard cuts. Use it for anything with more than one angle. With shots, `camera.move` and `$camera` tracks are ignored and the validator warns.

## Framing

- `position` is where the camera is, `target` what it looks at.
- `fov` is the vertical field of view in degrees. Or set `focal_length` in mm.
  - 15 to 30: a long lens. Flat, compressed and shallow focus. Product close-ups.
  - 35 to 45: natural. Most shots.
  - 60+: wide. Interiors and drama, with stretched edges.
- `"projection": "orthographic"` with `ortho_height` gives a flat, isometric or 2D look.
- Keep the subject a third of the way in from an edge, or dead centre for a hero.

## Move Presets

`"move": {"preset": "orbit", "amount": 1, "easing": "linear"}`. The presets are `orbit`, `arc`, `dolly_in`, `dolly_out`, `crane_up`, `dolly_zoom`, `handheld_drift` and `reveal_spin`. `amount` scales the move. Use `linear` easing for seamless loops, and `ease_in_out_sine` for one-shot moves.

## Worked Example: A Three-Shot Edit

A wide establishing shot, then a push-in and a low angle that both follow the car. Shot durations add up to the timeline. At 30 fps every cut lands on a frame.

```json
{
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "lighting": { "rig": "golden_hour" },
  "environment": { "background": { "sky": {} } },
  "materials": { "ground": { "preset": "matte_clay", "color": "#6b5a4a" } },
  "paths": { "loop": { "polyline": { "points": [[-8, 0, 0], [8, 0, 0], [8, 0, -8], [-8, 0, -8]], "closed": true, "corner_radius": 3 } } },
  "nodes": {
    "ground": {
      "mesh": { "geometry": { "plane": { "size": [80, 80] } }, "material": "ground" },
      "transform": { "rotation": [-90, 0, 0] }
    },
    "car": {
      "follow": { "path": "loop", "speed": 4 },
      "mesh": { "geometry": { "rounded_box": { "size": [1.8, 0.8, 3.6], "radius": 0.2 } }, "material": "preset:glossy_plastic" },
      "color": "#e0402a"
    }
  },
  "timeline": { "duration": 9 },
  "shots": [
    { "name": "wide", "duration": 3, "camera": { "position": [0, 14, 18], "target": [0, 0, -4], "fov": 40 } },
    { "name": "push", "duration": 3, "follow": "car", "camera": { "position": [9, 5, 9], "target": [0, 0.4, 0], "fov": 30 }, "to": { "position": [5, 2.5, 5] }, "easing": "ease_in_out_sine" },
    { "name": "low", "duration": 3, "follow": "car", "camera": { "position": [5, 0.8, 7], "target": [0, 0.6, 0], "fov": 35 } }
  ],
  "exports": { "x": { "preset": "x_16x9" } }
}
```

## Shot Fields

| Field | Use |
| --- | --- |
| `duration` | Seconds. `duration * fps` should be whole (`cut_between_frames`). |
| `camera` | The start pose: `position`, `target`, `fov` or `focal_length`, `projection`. |
| `to` | The end pose. The camera eases from `camera` to `to`. |
| `via` | Waypoints. The camera flies one smooth curve through them at an even speed. |
| `easing` | The easing of the whole flight. |
| `follow` | A node id. `position` and `target` become offsets from it. |
| `move` | A preset, applied within the shot. |

## Recreating an Edit

Find cut frames with scene detection, then convert to seconds: `duration = frames / fps`. See `motion-sdk-recreate-reference`.

## Checks

- `shots_length`: shot durations don't add up to `timeline.duration`.
- `degenerate_camera`: `position` equals `target`.
- Render the middle of each shot (`-t`) and check the framing before exporting.
- In a film, `motion-sdk film lint film.json` checks the edit: keep every camera on one side of the line of action (`screen_direction_flip`), cut instead of dissolving between two shots of the same subject (`dissolve_same_subject`), avoid freeze frames and reversed shots (`freeze_frame`, `reverse_action`), start each take where the last one ended (`continuity_pop`, `pose_pop`), change the angle 30° or the size 2x at every cut in one set (`jump_cut`), keep the subject inside the frame (`subject_cropped`) with its head in a close-up (`headroom`) and in focus (`dof_misses_subject`), give every shot a move or an action (`static_shot`), and hold the last shot 3.5 s or more (`rushed_ending`). `--render` adds `subject_occluded` for a subject hidden behind the set. See [Making Films](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/guides/film-making.mdx).

## Docs

- [Camera](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/camera.mdx), [Shots](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/shots.mdx), [Paths](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/paths.mdx), [Making Films](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/guides/film-making.mdx)
- Example: `examples/city-block.json` has five shots, including one that follows a bus
