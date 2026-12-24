---
name: motion-sdk
description: Write, stream and fix Motion SDK scenes - declarative 3D scenes, animations, motion graphics and interactive state machines for AI agents, as type-checked TypeScript (@motion-sdk/scene) or JSON, rendered deterministically on WebGPU, WebGL2, native and headless MP4, GIF and PNG. Use when asked to create 3D graphics, animated visuals, product renders, data visualisations, slides, hero sections, social video loops or interactive 3D with Motion SDK, or for an agent-friendly, deterministic alternative to three.js, or to port Remotion and HyperFrames compositions to 3D. Start here, then load a focused motion-sdk-* skill.
---

# Motion SDK

You describe a scene as data. Motion SDK renders it in the browser or headless, the same way every time. Schema: `schema/scene.schema.json`. Examples: `examples/` (JSON) and `examples/ts/` (TypeScript).

## Prefer typed TypeScript

When you write code (a repo, a script, an app), write the scene in TypeScript with `@motion-sdk/scene`. The types are generated from the spec, so the compiler catches misspelled fields, wrong presets and easings, wrong value shapes and bad patch paths, with "did you mean" suggestions. Hover any field for its docs.

```ts
import { defineScene, key, mesh, patch, spring, track } from "@motion-sdk/scene";

export default defineScene({
  materials: { glow: { preset: "neon", color: "#ff2ec4" } },
  nodes: { knot: { mesh: mesh({ torus_knot: {} }, { material: "glow" }) } },
  timeline: {
    duration: 6,
    tracks: { spin: track("knot", "rotation", [key(0, [0, 0, 0], "linear"), key(6, [0, 360, 0], spring({ damping: 12 }))]) },
  },
});

// Live edits: the path and the value are both type-checked.
export const edit = patch.replace("/nodes/knot/transform/position", [0, 1, 0]);
```

1. Write the scene with `defineScene` (or a literal with `satisfies Scene`). Helpers: `mesh`, `shape`, `text`, `node`, `material`, `light`, `camera`, `track` + `key` (key values typed by the property), `spring`, `cubicBezier`, `steps`, `patch.add/replace/remove/move/copy/test`.
2. Run `tsc --noEmit` and fix every error before anything else.
3. Validate with the engine: `const report = await validate(scene, { final: true })` from `@motion-sdk/core/validate` (each issue has `path`, `code`, `message`, `suggested_fix`), or `motion-sdk validate scene.json --final --json` on the emitted JSON.
4. Emit JSON (`JSON.stringify(scene)`) for the CLI, or pass the object to `createPlayer(canvas, scene)`.

Everything below is the same document; the JSON examples map one to one onto the TypeScript types. Write raw JSON (or JSON patches) when you are streaming to a live player or have no TypeScript toolchain. Docs: `apps/docs/content/docs/concepts/typescript.mdx`.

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
- Many copies of one mesh: use `mesh.instances` (`grid`, `array`, `ring`, `scatter`, `list`, `path`), not many nodes. It is one draw call.
- Game hits: a state-machine `overlap` (or `contact`) trigger names two nodes and fires when their colliders meet. Path copies collide only with `instances.path.collider`.
- Animate the camera with target `"$camera"` (`position`, `look_at`, `fov`).

## Big scenes: prefabs, paths, shots

Write repeated things once. A city, a crowd or a product grid should be a few prefabs, not hundreds of nodes.

```json
{
  "prefabs": {
    "car": {
      "params": {"c": "#f2c230", "route": "north", "off": 0},
      "root": {"follow": {"path": "=route", "speed": 9, "offset": "=off", "stops": [{"at": 100, "signal": "light"}]}},
      "nodes": {
        "body": {"mesh": {"geometry": {"box": {"size": [2, 0.9, 4.2]}}, "material": "paint"}, "color": "=c"},
        "cab": {"parent": "body", "transform": {"position": [0, 0.8, 0.3]}, "mesh": {"geometry": {"box": {"size": [1.8, 0.7, 2.2]}}, "material": "paint"}}
      }
    }
  },
  "paths": {"north": {"polyline": {"points": [[2.4, 0, 110], [2.4, 0, 2.4], [110, 0, 2.4]], "corner_radius": 3}}},
  "signals": {"light": {"phases": [{"state": "go", "duration": 6}, {"state": "caution", "duration": 1}, {"state": "stop", "duration": 7}]}},
  "nodes": {
    "cars": {"use": "car", "repeat": {"each": [{"off": 80}, {"off": 50, "c": "#d23a33"}]}},
    "row": {"use": "car", "repeat": {"count": 5, "step": [4, 0, 0]}, "params": {"c": "=pick(i, '#f00', '#0f0', '#00f')"}}
  }
}
```

- `prefabs`: `params` (defaults), `nodes` (templates; any string starting with `=` is an expression), `root` (fields for the placed node). Place with `{"use": "car", "params": {...}, "with": {"body": {...overrides}}}`.
- `repeat`: `count` + `step`, `grid` + `spacing`, or `each` (one params object per copy). Copies are `<id>.<k>`. In the browser, templated scenes need the authoring bundle (`createPlayer(canvas, scene, { authoring: true })`, picked automatically from the first scene); `motion-sdk expand scene.json -o scene.player.json` flattens one for the lean player. Expressions see `i`, `n`, `ix`, `iy`, `iz`: `floor ceil round abs sqrt pow min max clamp lerp sin cos pick if len rand str`, `+ - * / %`, comparisons, `&& || !`, `[arrays]`, `'strings'`.
- `node.color` tints one node without a new material.
- `paths`: `polyline` (`points`, `closed`, `corner_radius`) or `bezier` (`[p0, c0, c1, p1, ...]`). `follow` on a node: `path`, `speed` or `duration` + `easing`, `offset`/`phase`, `lateral` (lanes, + = right), `orient` (faces along the path; models face -Z), `end` (`wrap`/`hold`), `stops`, `brake`, `gap`. Followers on the same path queue at red lights.
- `signals`: cycling `go`/`caution`/`stop` phases with an `offset`. `show_when: {"signal": "light", "states": ["stop"]}` shows a node (a red lamp) only in those states.
- Crowds: `mesh.instances: {"path": {"path": "walk", "count": 12, "speed": 1.4, "speed_jitter": 0.2, "spread": 0.8, "colors": [...]}}`.
- `shots`: an ordered edit with hard cuts. Each shot: `duration`, `camera` (`position`, `target`, `fov` or `focal_length` in mm, `projection`), optional `to` (end pose), `via` (waypoints: the camera flies one smooth curve through each at an even speed, e.g. `"via": [{"position": [0, 3, 12]}, {"position": [-8, 2, 6]}]`), `easing` (of the whole flight), `follow` (track a node; position/target become offsets) and `move` (a preset). Make cuts land on frames (`duration * fps` whole); the validator checks it. With shots, don't animate `$camera`.
- Films (`film()` from `@motion-sdk/scene/film`): sequences, scenes, shots and beats on one timeline, sets and characters written once. For a finished short, shots also take `transition: {"dissolve": {"duration": 0.5}}` or `{"dip": {"color": "#000000", "duration": 1, "hold": 0.2}}`, `remap` (`{"speed": 0.5}`, `{"keys": [...]}` for a speed ramp, `{"freeze": 1}`, `{"reverse": true}`) and `post` (`exposure`, `grade`, `bloom`, `dof`, `vignette`, `grain`); a sequence's `post` grades all its shots. Nodes take `weather` (`rain` with `wet`, which soaks only surfaces facing the sky, `snow`, `fog` for ground mist) and emissive materials take `glow` (`rim`, `pulse: {"bpm": 66}`). Dress sets with a material `finish` (`{"brick": {}}`, `stucco`, `stone`, `planks`, `bark`, `asphalt` with `puddles`, `snow`, `grass`, `water`) instead of hand-made textures, close each set with `dome: {}` on its root, ground characters and props with `contact_shadow: {}`, and give lamps and glowing props `practical: {"lamp": {}}` or `{"glow": {}}` so they light the scene. These render with the CLI and export, not the browser player. **Before you call a film done, run `motion-sdk film lint film.json --render --frames review/`**, fix every issue (screen-direction flips, freeze frames, rewinds, dissolves between shots of one subject, pops at cuts, the void, gliding, cropping, occlusion, static shots, sparkles) and look at the frames. See `examples/ts/film-lantern-heart.ts`, [Films](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/guides/films.mdx) and the checklist in [Making Films](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/guides/film-making.mdx).

## Stylised looks

- Materials: `"shading": "flat"` (faceted matte, low-poly) or `"toon"` with `"bands": 3`; `"outline": {"color": "#111", "width": 0.04}` (world units).
- Material layers: `"clearcoat": 1` lacquer (`"clearcoat_roughness": 0.35` for satin); `"sheen": 1, "sheen_color": "#e7b8ff", "sheen_roughness": 0.4` with high `roughness` for velvet, felt or fuzz; `"specular": 0` for chalky non-metals with no highlight (plain materials default to 0.5, presets to 1; 0.1 to 0.2 keeps an ink floor black), `"specular_color"` to tint it.
- `lighting.shadows`: `{"softness": 2, "strength": 0.6}` (lighter, blurrier shadows). Big scenes under a sun (streets, cities, landscapes over ~50 units) get cascaded shadows automatically: crisp up close and still reaching the far end. Force it with `"cascades": 1` (one map around everything, best for a single subject) to `4`, and cap how far they reach with `"distance": 80`. In the browser, cascades come with the authoring bundle; the lean player uses one map.
- `post.color_management: "legacy"` + `"tone_mapping": "none"` reproduces the flat, washed-out look of older three.js demos (colors used as written, no linear-light conversion).

## Lens and grade (`post`)

- Glow: `bloom` (strength, 0.4 default), `bloom_threshold` (HDR brightness that starts glowing, 1.2), `bloom_radius` (0 a tight halo, 1 a wide haze; neon tubes look best at 0.6 to 0.8 with emissive_intensity 4+).
- `mist`: a soft, wide haze around everything bright (night air, the painterly glow of streetlights); 0.2 to 0.4 is plenty.
- `exposure` in stops (+1 doubles the light), before tone mapping (`neutral` default, `aces`, `agx` for neon, `none`).
- `grade`: `{"contrast": 1.1, "saturation": 1.2, "temperature": 0.3, "tint": 0, "shadows": "#1a3050", "highlights": "#ffb070", "split": 0.3}`; temperature + is warmer, shadows/highlights split-tone.
- `dof`: `{"focus": "hero", "aperture": 1.8}` keeps the node sharp and blurs what is nearer or farther (`distance` in metres instead of a node; `max_blur` caps it as a fraction of frame height). It is physical: wide shots (fov 50+) stay mostly sharp, so pair it with a long lens (fov 15 to 30) for a shallow look.
- `grain`, `vignette` and `chromatic_aberration` finish it.

## Asset library

Before modelling a real-world thing from primitives, search the library: `motion-sdk assets search park bench` (or `assets list --category nature`, `assets info <id>`). Place what it finds by id: `{"asset": "street/lamp-post-iron", "transform": {"position": [2, 0, 0]}}`. Assets are real size in metres, stand on y = 0, cast shadows, and bring their materials (and lamps their lights). There are street props, building facades, trees and plants, furniture, rigged characters that play `library:` clips, skies and weather, and photoreal tileable materials for any mesh: `"material": "materials/brick-red"` (`asphalt-road`, `paving-slabs`, `wood-oak`, `limestone`, ...; `assets search --category materials`). `{"asset": {"id": "nature/tree-oak", "seed": 3, "params": {"height": 7}, "tint": "#4a7a3a"}}` varies one. Native tools resolve assets; browser hosts use `resolveAssets()` from `@motion-sdk/assets`. See the `motion-sdk-assets` skill.

## Outdoor scenes

- Sky: `"environment": {"background": {"sky": {"zenith": "#4a3f9a", "horizon": "#ff9a62", "sun": {"azimuth": -10, "elevation": 4}, "clouds": {"coverage": 0.5}, "haze": 0.4}}}`. `{"sky": {}}` alone is a golden-hour sky. Azimuth is degrees clockwise from -z (the default view direction); `"sun": null` / `"clouds": null` turn them off. Clouds drift with `speed` and are seeded by the scene `seed`.
- Ground: `{"terrain": {"size": [400, 400], "height": 3, "scale": 25, "flat": {"center": [0, -40], "radius": 30, "falloff": 40}}}` (a level lot inside rolling hills). Mountains: a second, larger terrain far away with `"ridged": true, "height": 60` and a big `flat` radius so they only rise on the horizon. A river valley: `"valley": {"width": 32, "walls": 50, "rise": 90, "wander": 30}`. A lake bowl: `"bowl": {"center": [0, 20], "radius": 40, "depth": 8, "falloff": 16}` (scatter `min_y` keeps grass above the water).
- Scatter on it with one instanced draw: a child mesh of the terrain node with `"instances": {"on_terrain": {"terrain": "ground", "count": 800, "scale": [0.2, 0.8], "squash": 0.4, "tilt": 15, "sink": 0.05, "clump": 0.5, "max_slope": 35, "exclude": [{"center": [0, -40], "radius": 18}], "colors": ["#8a7060", "#6a5a50"]}}`. Grass: `"geometry": {"blade": {}}` with `"wind": true` and `"environment": {"wind": {"amount": 0.3, "speed": 0.9}}`. Fill light: `"hemisphere": {"sky": "#a3c3e6", "ground": "#6b5a3a"}`. Valley mist: `"fog": {"density": 0.006, "height": -8, "height_falloff": 22}`.
- Surfaces: `"surface": {"pattern": "gravel", "color": "#5a3c50", "scale": 0.1, "contrast": 0.6, "bump": 0.8}` on any material adds procedural colour, roughness and bump detail. Patterns: `noise` (dirt, stains), `gravel`, `rock` (strata), `rust` (rust eating through paint; `color` is the rust), `stucco`. `scale` is the feature size in world units; patterns are solid 3D noise, so no UVs or seams, and they fade out with distance. Presets: `gravel`, `rock`, `weathered_paint`, `stucco`.
- Images: declare them once, `"textures": {"sign": {"src": "data:image/png;base64,..."}}` (PNG/JPEG data URI, a path next to the scene, or an https URL in the browser), then map them: `"map": {"texture": "sign", "repeat": [1, 1], "offset": [0, 0], "rotation": 0}` multiplies `color` (keep it white) and its alpha cuts out; `"emissive_map"` multiplies `emissive` for lit signs, screens and windows. `"normal_map": {"texture": "bumps"}` (+ `"normal_scale": 1`) adds tangent-space surface detail (glTF/OpenGL, green up); `"metallic_roughness_map"` packs roughness in green and metalness in blue (glTF). `"alpha_map": {"texture": "mask"}` is a separate greyscale mask (red channel × opacity; add `alpha_cutoff` for holes). Sprite sheets: add `"flipbook": {"columns": 4, "rows": 4, "fps": 24}` to any map (loops on time), `"by": "angle"` for impostors / 8-way sprites (frame 0 seen from +z), `"by": "index", "frame": 3` to hold one. Planes show the image upright facing +z. Until an image loads, the material draws as plain colour.
- Models: `{"model": {"src": "truck.glb", "fit": 2.4}}` as a geometry imports a glTF 2.0 file (`.glb`, or `.gltf` with its buffers; a path next to the scene, a URL in the browser, or a data URI). `fit` scales it so its largest side is that long, centred with its base at y = 0. The node's material shades all of it: for several colours, add one node per part with `"mesh": "<glTF mesh or node name>"` and its own material. Leave `material` out and the CLI and video export use the file's own materials and textures (browser bundles draw the default material instead). glTF models face +z. `"animation": {"clip": "Walk", "speed": 1, "offset": 0, "loop": true}` plays one of the file's clips on scene time (skinned characters bend with their skeleton; omit `clip` for the first one). `"fade": 0.3` crossfades when `clip` changes (a state patch), and `"layers": [{"clip": "Wave", "weight": 0.5, "additive": true}]` blends (or, with `additive`, adds) more clips over it. Without `animation` it draws in its rest pose. Humanoid characters also play the bundled CC0 clip library by name, retargeted to their skeleton: `"clip": "library:walk"` (`idle`, `sit`, `wave`, `jog`, `dance` and 33 more; `"plant_feet": true` stops foot sliding, `"root_motion": "in_place"` keeps a walk over its node; native renders only, see `motion-sdk-motion`). Morph targets (per-vertex offsets blended by weight, for faces and squash) load too: `"morph": {"smile": 0.8}` sets weights by target name (or index `"0"`) over the file's and the clip's, and `player.setMorphWeights("face", {smile: 0.8})` drives them every frame without patches. It draws nothing until loaded. In the browser, models come with the authoring bundle (picked automatically from the first scene; pass `authoring: true` to stream them in later).
- Rigs (bending a mesh): `"mesh": {"geometry": {"capsule": {"radius": 0.2, "length": 1.6}}, "skin": {"bones": ["hip", "knee"]}}`. Bones are other nodes, root first, each a child of the one before (empty nodes are fine). Vertices follow the nearest bones, blending smoothly across joints, measured in the bind pose (the nodes' `transform`s). Keyframe the bones' `rotation` to bend it: tails, tentacles, limbs, a swaying stalk. Capsules and cylinders have rings to bend along; a glTF model can be rigged too. For a flat image layer, give its shape `"grid": [12, 2]` (optionally `"alpha": 0.1` to trim to the art) so it bends smoothly. `skin.blend` and `skin.weights` (`[vertex, bone]` pins) tune the automatic weights. On such a mesh, `morph` entries are per-vertex `[dx, dy]` deform poses that the node's `morph` track blends in before skinning.
- Physics: `"body": {}` on a node makes it a rigid body that falls, tumbles and collides (shape from its mesh: spheres stay spheres, everything else is its box; or `"shape": {"box": {"size": [...]}}`/`{"sphere": {"radius": r}}`). Fields: `type` (`dynamic`, `static` walls and ramps, `kinematic` keyframed pushers), `mass`, `bounce` (0..1), `friction`, `velocity` and `spin` (deg/s) at release, `start` (follows its keyframes until then and keeps their speed: throw by keyframing, then release). `physics: {"gravity": [0, -9.81, 0], "ground": 0}` sets the world (`"ground": null` for no floor). Debris: `"shatter": {"start": 2.5, "pieces": [6, 5, 1], "speed": 4, "from": [0, 0, -0.5]}` on a box node breaks it into chunk bodies that burst away from `from`. It is simulated once when the scene loads and scrubs like keyframes. Bodies belong at the top level or under unmoving groups. In the browser, physics comes with the authoring bundle (picked automatically).
- Flood water: `"flood": {"size": [40, 8], "fill": [{"from": [-20, -4], "to": [-12, 4], "height": 4}], "material": "water"}` on a node at floor height simulates real water over that area (world-aligned, centred on the node): it pours from `sources` (`{"position": [x, z], "radius": 1, "rate": 4, "start": 0, "duration": 3}`, m³/s), spills from `fill` blocks (a dam breaking), or starts still at `level`; runs downhill over `terrain`, piles against `static` bodies (buildings, walls) and sloshes. `edges: "open"` drains at the border. Dynamic bodies float in it and drift with the current: `body.buoyancy` 1 rides half under, 2 bobs high, below 0.5 sinks. `cells` (8..160, default 64) along the longer side sets detail. Use a `water` material for the surface. Simulated once on load with the bodies (authoring bundle).
- Thousands of thin copies (stems, posts): give cylinders and cones `"segments": 5` to 8 instead of the default 64.
- Leave `fog.color` out and fog takes the sky's horizon colour, so distant geometry melts into the sky.
- City glow: `"sky": {"glow": {"color": "#ff8a3d", "intensity": 1.4, "azimuth": 180, "width": 120, "height": 6}}` lights the horizon like a distant city or fire (HDR, so bloom and mist carry it); `width` is degrees round the horizon (360 all the way), `height` how high it climbs.
- Lights that move: give a `point` or `spot` light `"parent": "truck"` and its `position` (and a spot's `target`) are in that node's space, so headlights, beacons and torches travel with it: `{"spot": {"position": [0.9, 1.4, -4.4], "target": [1.8, 0, -26], "angle": 24, "intensity": 90, "parent": "truck"}}` (the node faces -z). Up to 8 lights in total, including the rig's.
- Beams in fog: `"fog": {"density": 0.012, "scatter": 1}` makes point and spot lights glow through the fog and spots throw visible beams (night roads, snow, mist). Native renders and the authoring/WebGL bundles draw it; the lean WebGPU player skips it.
- Water: add `"water": {"waves": 0.35, "scale": 3, "speed": 1, "reflect": 1}` to the material of a flat plane (rotate it to lie flat) for a sea, lake, river or puddle that mirrors the scene above it. `waves` is ripple strength (0 a still mirror), `scale` the wave length in world units (big for open sea), `speed` how fast they roll, `reflect` how much it mirrors. Give it a dark `color` and `roughness` 0.2 to 0.4; where nothing is mirrored it shows the horizon (fog) colour. One water level per scene (the first water plane's height); it costs a second, half-resolution pass, so use it where the reflection matters.

## Characters

Walks, reaches and held props: put `ik` on a limb's end and key a goal instead of every joint, `plant` the foot goals, and `attach` what the hands carry. `walk()` in `@motion-sdk/scene` keys a whole walk with planted feet. See the `motion-sdk-motion` skill.

Faces (native renders and exports): `timeline.lipsync` moves a glTF face's ARKit-named mouth targets (and a jaw bone) to an `audio` clip from viseme cues that `motion-sdk lipsync voice.wav --scene scene.json` writes; `face` on the character adds seeded blinks, eye saccades, eye and head look-at and breathing. See the `motion-sdk-motion` skill.

## 2D motion graphics

Flat promos, launch videos and UI animation (orthographic camera, gradients, vector shapes, layers, dynamic text, clip masks, shot transitions): see the `motion-sdk-motion-graphics` skill.

## Particles

- `{"particles": {"preset": "sparks", "count": 300, "lifetime": 1.2, "speed": 6, "size": 0.06, "emitter": "point", "direction": [0, 1, 0], "spread": 40, "gravity": [0, -9, 0], "glow": 5}}`: `direction` + `spread` (half-angle, degrees) aim a cone; leave them out to emit every way.
- `drag` slows particles after they shoot out, `grow` is the size at end of life (smoke and spray billow, sparks shrink), `glow` above 1 makes them bloom. Presets set sensible defaults for each.
- `"stretch": 0.03` draws each particle as a streak over that many seconds of its travel: driving snow or rain in headlights (snow with `"gravity": [0, -7, 0]`, small `size`), tracer fire. Sparks streak by default (0.05); `0` makes them dots.
- `"trail": true` leaves particles where they were born, so a moving emitter draws a wake: engine spray, exhaust, dust behind a car, snow streaming past a moving camera. Parent the emitter to the moving node.
- Presets: `spray` (white water or runway spray: fast, billowing, fading), `sparks` (velocity-stretched streaks; add gravity), `smoke`, `snow` (gentle falling flakes; use a big `box` emitter around the action), `embers`, `sparkles`, `starfield`, `bokeh`, `confetti`.
- Fade a whole system in or out with an `opacity` track on its node (spray only while on the ground).

## Presets

- Materials: `matte_clay`, `glossy_plastic`, `chrome`, `brushed_metal`, `gold`, `glass`, `frosted_glass`, `ceramic`, `velvet`, `neon`, `holographic`, `toon`, `gravel`, `rock`, `weathered_paint`, `stucco`.
- Light rigs: `studio_soft`, `three_point`, `dramatic_noir`, `golden_hour`, `neon_rim`, `high_key`, `moonlight`. The default `auto` is `studio_soft` only while `lighting.lights` is empty; a named rig always adds to your lights.
- Camera moves: `orbit`, `arc`, `dolly_in`, `dolly_out`, `crane_up`, `dolly_zoom`, `handheld_drift`, `reveal_spin`.
- Easing: `linear`, `ease_{in,out,in_out}_{sine,quad,cubic,quart,expo,back}`, `ease_out_elastic`, `ease_out_bounce`, `spring_gentle`, `spring_bouncy`, `spring_snappy`, `{"spring": {...}}`, `{"cubic_bezier": [...]}`, `{"steps": n}`.
- Smooth tracks: `"curve": "smooth"` on a track draws one flowing curve through all its keys (no stop or corner at each key; eases in and out at the ends, loops seamlessly when the first and last values match). Use it for swaying, floating, hand-drawn paths: a few keys, no per-key easing. `"spring": {"stiffness": 120, "damping": 8}` on a track adds follow-through: the value chases the keys like a mass on a spring, overshooting and settling (lower damping wobbles more; 2 * sqrt(stiffness) is critical). Pair it with `{"steps": 1}` or quick keys for a snappy pop that settles.
- Particles: `confetti`, `sparkles`, `embers`, `snow`, `starfield`, `bokeh`, `smoke`, `spray`, `sparks`.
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

## Checking the motion

`validate` says the scene is well formed. `verify` says it does what the brief asked. Write one check per expectation with `checks([expect("ball").movesRight({ during: [0, 1] }), expect("title").appearsBefore("subtitle")])` from `@motion-sdk/scene`, then run `motion-sdk verify scene.json checks.json --json`, or `verify()` from `@motion-sdk/scene/verify` in Node. Each failure comes with expected versus actual, the time and a fix `hint`. For anything the built-ins can't say, add `custom(name, (trace) => ...)` to the same list. It reads the sampled timeline (`trace.node("arm").max("angularSpeed")`) and returns `true` or `{ message, hint }`. Apply the hints and verify again until `ok` is `true`. `motion-sdk check scene.json --json --focus hero` checks what the scene builds, without rendering: open meshes, props floating above or pushed into each other, the subject out of frame or blocked, no light. Each diagnostic has a fix and often a patch to apply as is. The `motion-sdk-debugging` skill has the full loop.

## Making it look good

**For anything someone will watch (a launch film, promo, logo sting, demo reel), review it like a director, not a linter.** Give each shot one hero move, then render stills across the timeline (`motion-sdk render scene.json --t 0.5 -o f1.png`, then 2, 4, ... seconds) and look at every one. Write down three concrete, timestamped defects per round (a pop at 1.2 s, a title under 4% of frame height, a flat grey stage), fix them, and render again. `motion-sdk verify scene.json --trace --nodes hero` prints where each node is at every sample when you need numbers. Rendering one still and saying it "looks good" is not a review.

- Start from a rig and material presets, then adjust colors.
- Loops for X: `"loop": "loop"` on the timeline and make every track end where it starts (rotations may end a full turn later). The validator flags loop seams.
- Put the hook in the first second. In a seamless loop keep it on screen from frame 0 (no `animate_in`, which would pop in again on every loop); use entrances in one-shot slides and clips.
- Add captions on X exports. X autoplays muted.
- Prefer springs for interactive transitions and `ease_out_*` for entrances.

## Focused skills

Load these for deeper work. Each one links to its docs pages and has a worked example that validates.

By task:

- `motion-sdk-product-showcase`: turntables, packshots, unboxing and launch reveals.
- `motion-sdk-data-viz`: animated bar charts, races, KPI counters and stat slides from data arrays.
- `motion-sdk-slides`: animated keynote slides and whole decks with shots and transitions.
- `motion-sdk-physics`: rigid bodies, shatter, joints, cloth and flood water.
- `motion-sdk-splats-worlds`: terrain, sky, water, scatter and Gaussian splats.
- `motion-sdk-web-embed`: the browser player in a page, React or Next.js, with interaction.
- `motion-sdk-threejs-migration`: port three.js or React Three Fiber code.
- `motion-sdk-remotion-migration`: convert a Remotion composition, add 3D to a Remotion video, or render Motion clips into one.
- `motion-sdk-hyperframes-migration`: convert a HyperFrames composition and its GSAP timeline, or render Motion clips into one.

By craft:

- `motion-sdk-scene-authoring`: write a scene from a brief, block it out and check it.
- `motion-sdk-assets`: find and place library props, buildings, plants, characters, skies and weather by id, and put library materials on meshes.
- `motion-sdk-camera`: framing, lenses, move presets and edits with shots.
- `motion-sdk-look-dev`: materials, light rigs, sky, fog, water and post.
- `motion-sdk-motion`: tracks, easing, springs, loops, paths and state machines.
- `motion-sdk-particles-fx`: particles, physics and shatter.
- `motion-sdk-motion-graphics`: flat 2D title cards, kinetic type and slides.
- `motion-sdk-modelling`: cars, people, props and glTF import in TypeScript.
- `motion-sdk-export`: MP4, GIF and stills for X, LinkedIn, Reels, TikTok and slides.
- `motion-sdk-debugging`: validation errors, failed motion checks and renders that look wrong.
- `motion-sdk-recreate-reference`: rebuild a reference video shot by shot.

Copy-paste prompts with a reference scene for each: [motionsdk.dev/prompts](https://motionsdk.dev/prompts) (sources in `examples/ts/prompts/`).
