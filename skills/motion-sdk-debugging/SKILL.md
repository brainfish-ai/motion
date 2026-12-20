---
name: motion-sdk-debugging
description: Fix Motion SDK validation errors and warnings, failed motion checks, self-check diagnostics (open meshes, floating or clipping props, subjects out of frame), rejected patches, and renders that look wrong (black, blank, empty, wrong way up, flickering, jumping loops). Use when motion-sdk validate, verify or check reports issues, a patch is rejected, a render doesn't match what the scene should show, or an export fails.
---

# Debugging

## The Fix Loop

```bash
motion-sdk validate scene.json --final --json
```

Each issue has a `severity`, a stable `code`, a JSON Pointer `path`, a `message` and a `suggested_fix`. The fix is often a JSON Patch you can apply as is.

1. Fix errors first. They stop rendering. Warnings don't.
2. Apply the `suggested_fix`, or edit the value at `path`.
3. Validate again. Repeat until there are no errors, then review the warnings.

Don't guess field names. `unknown_field` lists the allowed ones and suggests the closest.

## Worked Example

```jsonc
// broken on purpose
{ "nodes": { "orb": { "transform": { "postion": [0, 1, 0] } } } }
```

returns

```text
error[unknown_field] /nodes/orb/transform/postion: unknown field `postion`, expected one of `position`, `rotation`, `scale`
(fix: did you mean `position`? rename the key: {"op":"move","from":"/nodes/orb/transform/postion","path":"/nodes/orb/transform/position"})
```

Apply the move and it validates.

## Common Codes

| Code | Usual cause | Fix |
| --- | --- | --- |
| `unknown_field` | A typo, or a field in the wrong place, like `fog` at the top level | Use the suggestion. `fog` lives in `environment`. |
| `unknown_variant` | A wrong variant name, like `{"color": ...}` as a background | Use one listed. A plain background is `{"solid": "#000"}`. |
| `invalid_type`, `invalid_length` | A number where an array goes, or `[x, y]` for `[x, y, z]` | Match the type in the message |
| `dangling_ref` | A material, parent or path id that doesn't exist | Add it, or fix the id. A warning while streaming. |
| `out_of_range` | A value past its limits | The fix has the clamped value |
| `shots_length` | Shot durations don't add up to the timeline | Change a shot or `timeline.duration` |
| `cut_between_frames` | `duration * fps` isn't whole | Round the shot duration to frames |
| `loop_seam` | A loop that jumps | End tracks where they start, drop `animate_in`, or set `"loop": "once"` |
| `no_lights` | No rig and no lights | `"lighting": {"rig": "studio_soft"}` |
| `needs_authoring` | Prefabs or repeats on the lean player | `authoring: true`, or `motion-sdk expand` |
| `patch_failed` | A patch op on a path that doesn't exist | Add the parent first |
| `rig_bad_target` | An IK goal that's a child of the chain it drives | Use a top-level goal node |
| `ik_chain_too_long` | `chain` longer than the bones above the node | Lower `chain`, or put `ik` on a deeper joint |

Every code, with a real example, is in [Error Codes](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/reference/errors.mdx).

## Motion That Doesn't Match the Brief

A valid scene can still do the wrong thing: the ball goes left, the subtitle arrives first, or the logo grows out of frame. Write the brief down as checks, then verify:

```ts
import { checks, expect } from "@motion-sdk/scene"

export default checks([
  expect("ball").movesRight({ during: [0, 1] }),
  expect("ball").endsAt([5, 0]),
  expect("title").appearsBefore("subtitle", { gap: 0.5 }),
  expect("logo").staysInFrame({ margin: 0.05 }),
  expect("car_a").doesNotOverlap("car_b"),
])
```

```bash
motion-sdk verify scene.json checks.json --json
```

The checks sample the evaluated timeline natively, with no GPU, so run verify after every edit. Each failure has a `code`, the `node`, `expected` and `actual` values, the `window` and the first failing time `at`, plus a `hint` with the edit to make:

```text
FAIL [0] moves ball (moved_wrong_way): `ball` should move right by at least 0.18 during [0, 1] s; it moved left by 10.00 (from [5.00, 0.00, 0.00] to [-5.00, 0.00, 0.00])
  hint: change `ball`'s `position` keys so it travels right by at least 0.18 (right is world +x here): its world x at 1 s must be at least 5.18
```

1. Fix `invalid_scene` first by running `validate`. Check `unknown_node` next, since it's usually a typo and the hint suggests the closest id.
2. Apply each hint. Positions are world positions, so subtract the parent's offset when you edit a child.
3. Verify again until `ok` is `true`, then render a frame and look at it. Checks cover motion, not taste.

When the brief says something no built-in check covers ("the arm swings faster than the head", "the ball bounces three times", "the mouth opens on each word"), add a `custom` check. It gets the sampled timeline and returns `true` or a failure with a hint:

```ts
import { checks, custom, expect } from "@motion-sdk/scene"
import { formatFailures, verify } from "@motion-sdk/scene/verify"

const doc = checks([
  expect("ball").staysInFrame(),
  custom("ball bounces 3 times", (trace) => {
    const ball = trace.node("ball")
    const hits = ball.valleys("y", { prominence: 0.5 }).filter((t) => ball.at(t).position[1] < -2)
    return hits.length === 3 || {
      message: `the ball touches the floor ${hits.length} times`,
      hint: "add an up-and-down keyframe pair per bounce: three floor contacts in total",
      node: "ball",
    }
  }),
])

const report = await verify("scene.json", doc)
if (!report.ok) console.log(formatFailures(report))
```

`verify()` runs both kinds and returns one report. A custom failure has the code `custom_check_failed` and the check's `name`. A check that throws, for example because of a mistyped node id, reports `custom_check_error` instead of crashing. Inside a check, `trace.node(id)` gives `at(t)`, `speed(t)`, `angularSpeed(t)`, `series(key)`, `max`/`min`, `peaks`/`valleys`, `firstTime(pred)` and `every`/`some`. To read the raw samples from another language, run `motion-sdk verify scene.json --trace --nodes ball`.

Characters have four rig checks: `planted` (a foot slides at most 4 px in a window, else `foot_slid`), `reaches` (an IK end is on its goal, else `ik_unreached`), `attached` (a held thing keeps its offset, else `drifted`) and `lifts` (a swing foot rises at least `min` of the frame height, else `low_lift`: raise `walk()`'s `lift`, especially in front views). A sliding foot almost always means the foot isn't on IK, or its goal has no `plant` window there. An unreached goal is further away than the leg is long: raise `ground` or shorten the stride.

Directions and sides are as seen from the camera. Overlap and frame checks use on-screen bounds. Times are seconds, and `[t, t]` checks one instant. See [Verify Motion](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/agents/verify.mdx) for every check and code.

## Props That Float, Clip or Leave the Frame

Before rendering, self-check what the scene builds. It runs on the CPU in milliseconds:

```bash
motion-sdk check scene.json --json --focus hero
```

Each diagnostic has a `code`, the `node` (and the `other` node for pairs), a JSON Pointer `path`, a `suggested_fix`, the world point `at`, and often a `patch` to apply as is:

```text
warning[floating] mug / table at `/nodes/mug`: `mug` floats 0.040 above `table`
  fix: lower it by 0.040 so it rests on what is below
```

```jsonc
{ "op": "replace", "path": "/nodes/mug/transform/position", "value": [0.3, 0.86, 0.0] }
```

| Code | Usual cause | Fix |
| --- | --- | --- |
| `floating` | A prop placed by eye, or its height measured from its centre | Apply the patch. A box of height `h` resting on `y` sits at `y + h/2`. |
| `below_ground` | The same mistake the other way | Apply the patch, which raises it to the ground |
| `clipping` | Two objects placed into each other, like a chair into a table | Move them apart. If they are one object, parent one to the other. |
| `near_gap` | Two objects meant to touch, a hair apart | Close the gap, or open it clearly |
| `open_mesh`, `non_manifold_mesh`, `inside_out` | A broken model | Re-export it closed, or flip its faces |
| `missing_mesh` | A model `src` that doesn't load | Fix the path |
| `out_of_frame`, `cropped`, `subject_too_small` | The camera aims elsewhere, or sits too far or close | Apply the `/camera/target` patch, or move the camera |
| `subject_occluded` | Another part between the camera and the focus node | Move the blocker, or the camera |
| `camera_inside_mesh`, `near_clipped` | The camera sits in or against a part | Move the camera out |
| `nothing_in_frame` | Camera `target` points away from the set | Aim at the set |
| `unlit` | No rig, no lights, no sky and nothing emissive | `"lighting": {"rig": "studio_soft"}` |

`parts` in the report has each mesh's measurements: `watertight`, `boundary_edges` and `open_at` (where the first hole is), `components`, `genus`, `volume`, world `bbox_min`/`bbox_max`/`size`, `floating_gap`, and `in_frame_pct`, `coverage` and `clipped_edges` from the camera. From Node, use `selfCheck(scene, { focus })` in `@motion-sdk/scene/verify`; agents on the MCP server call `check_scene`. See [Self-Check](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/agents/self-check.mdx) for how each check measures.

## Renders That Look Wrong

Render the frame and look at it: `motion-sdk render scene.json -t 2 -o debug.png`.

| Symptom | Check |
| --- | --- |
| All black | Lights (`no_lights`), `exposure`, a camera inside a mesh |
| Empty frame | Camera `target` points away, node `visible: false`, `opacity` 0, `scale` 0, `show_when` never true |
| A floor is a wall | Planes face +z. Rotate `[-90, 0, 0]`. |
| A vehicle drives backwards | Path followers face -z. Models face +z. Rotate the model 180 on y inside the follower. |
| Flickering surfaces | Two surfaces at the same depth. Move one a little. |
| Text missing at frame 0 | `animate_in` hasn't started yet |
| A texture is a flat colour | It hasn't loaded, or the `src` path is wrong. Keep `color` white. |
| A model is invisible | It hasn't loaded. Check `src`. In the browser it needs the authoring bundle. |
| Outline is a solid black shape | Outlines work on convex shapes. Concave ones like `torus_knot` fill in. |
| Things slow to render | Lower particle `count`, use `instances` instead of many nodes, `segments` 5 to 8 on thin cylinders |
| Black void behind a film set | `dome: {}` on the set's root (`void_in_frame` from `motion-sdk film lint`) |
| Glittering specks on walls in rain | Leave `wet_surfaces` at `up` (`wet_everywhere`; `film lint --render` counts `sparkles`) |
| A lamp lights nothing | `practical: {"lamp": {}}` on the lamp head, and a dark `sky` for reflections |
| Lights missing in some shots | More than 8 in a frame (`too_many_lights`) |

## In the Browser

- A rejected `player.patch()` calls `onError` with the reason and leaves the scene unchanged.
- `player.lastError()` returns the last rejection. `player.gpuError()` returns a GPU failure.
- `player.stats` shows draw calls, instances, particles and frame time.

## Docs

- [Validation](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/concepts/validation.mdx), [Self-Check](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/agents/self-check.mdx), [Error Codes](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/reference/errors.mdx), [Patches](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/reference/patch.mdx), [Player](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/reference/player.mdx)
