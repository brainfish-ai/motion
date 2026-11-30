---
name: motion-sdk
description: Write, stream and fix Motion SDK scenes - declarative 3D scenes, animations, interactive state machines and X/slide/web exports as JSON. Use when asked to create 3D or animated visuals, hero sections, social video loops or slide animations with Motion SDK.
---

# Motion SDK

You describe a scene as JSON. Motion SDK renders it in the browser or headless, the same way every time. Schema: `schema/scene.schema.json`. Examples: `examples/`.

## Shape of a scene

```json
{
  "camera": { "position": [0, 1, 6], "move": { "preset": "orbit", "easing": "linear" } },
  "lighting": { "rig": "studio_soft" },
  "materials": { "glow": { "preset": "neon", "color": "#ff2ec4" } },
  "nodes": {
    "knot": { "mesh": { "geometry": { "torus_knot": {} }, "material": "glow" } },
    "title": { "transform": { "position": [0, -2, 0] }, "text": { "content": "Hello" } }
  },
  "timeline": {
    "duration": 6,
    "tracks": {
      "spin": { "target": "knot", "property": "rotation", "keyframes": [
        { "t": 0, "value": [0, 0, 0], "easing": "linear" },
        { "t": 6, "value": [0, 360, 0] }
      ] }
    }
  },
  "exports": { "x": { "preset": "x_1x1" } }
}
```

- Everything is optional. `{}` is a valid empty scene.
- Nodes, materials, tracks, clips, states and exports are maps keyed by id (`[A-Za-z0-9_-]`). Hierarchy uses `"parent": "<id>"`.
- A node has at most one of `mesh`, `text`, `particles`. None makes it a group.
- Variants are single-key objects: `{"sphere": {"radius": 1}}`, `{"point": {...}}`, `{"click": {"node": "btn"}}`. Unit variants are strings: `"clip_end"`, `"transparent"`.
- Rotations are Euler degrees. Colors are hex strings. Times are seconds.
- Use a material preset directly with `"material": "preset:chrome"`.
- Many copies of one mesh: use `mesh.instances` (`grid`, `ring`, `scatter`, `list`), not many nodes. It is one draw call.
- Animate the camera with target `"$camera"` (`position`, `look_at`, `fov`).

## Presets

- Materials: `matte_clay`, `glossy_plastic`, `chrome`, `brushed_metal`, `gold`, `glass`, `frosted_glass`, `ceramic`, `velvet`, `neon`, `holographic`, `toon`.
- Light rigs: `studio_soft`, `three_point`, `dramatic_noir`, `golden_hour`, `neon_rim`, `high_key`, `moonlight`.
- Camera moves: `orbit`, `arc`, `dolly_in`, `dolly_out`, `crane_up`, `dolly_zoom`, `handheld_drift`, `reveal_spin`.
- Easing: `linear`, `ease_{in,out,in_out}_{sine,quad,cubic,quart,expo,back}`, `ease_out_elastic`, `ease_out_bounce`, `spring_gentle`, `spring_bouncy`, `spring_snappy`, `{"spring": {...}}`, `{"cubic_bezier": [...]}`, `{"steps": n}`.
- Particles: `confetti`, `sparkles`, `embers`, `snow`, `starfield`, `bokeh`, `smoke`.
- Exports: `x_16x9`, `x_1x1`, `x_9x16`, `x_gif`, `x_image`, `linkedin`, `instagram_reel`, `tiktok`, `slide_16x9`, `slide_4x3`, `slide_still`, `web_embed` (`x_landscape`, `x_square`, `x_portrait` still work). Captions stay inside each preset's safe area; override with `"safe_area": {"top": 0.1, "right": 0.1, "bottom": 0.2, "left": 0.1}`. Optional `"motion_blur": {"samples": 8}`.
- Render: `motion-sdk render scene.json --export <name>` writes the export (MP4, GIF or PNG sequence) and checks loop seams; `--t 1.5 -o frame.png` renders one frame to review.

## Streaming

Send the scene as RFC 6902 patches, one small step at a time. Each one renders immediately:

```json
{"op": "add", "path": "/nodes/knot", "value": {"mesh": {"geometry": {"torus_knot": {}}}}}
{"op": "add", "path": "/materials/glow", "value": {"preset": "neon"}}
{"op": "add", "path": "/nodes/knot/mesh/material", "value": "glow"}
```

Patches that would break the scene are rejected and the last good scene stays on screen. Referencing something you haven't written yet (a material, a parent, a state) is a warning while streaming and an error at the end.

## Fixing issues

Validation returns issues like:

```json
{"severity": "error", "code": "unknown_field", "path": "/nodes/orb/transform/postion",
 "message": "unknown field `postion`, expected one of `position`, `rotation`, `scale`",
 "suggested_fix": "did you mean `position`? rename the key: {\"op\":\"move\",\"from\":\"/nodes/orb/transform/postion\",\"path\":\"/nodes/orb/transform/position\"}"}
```

Apply the `suggested_fix` (often a ready patch), then validate again. Finish with zero errors and review warnings.

## Making it look good

- Start from a rig and material presets, then adjust colors.
- Loops for X: `"loop": "loop"` on the timeline and make every track end where it starts (rotations may end a full turn later). The validator flags loop seams.
- Put the hook in the first second. In a seamless loop keep it on screen from frame 0 (no `animate_in`, which would pop in again on every loop); use entrances in one-shot slides and clips.
- Add captions on X exports. X autoplays muted.
- Prefer springs for interactive transitions and `ease_out_*` for entrances.
