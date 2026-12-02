# @motion-sdk/scene quick reference

A scene is one typed object. Y is up, units are metres, angles are degrees, colours are hex strings, times are seconds.

```ts
import { defineScene, mesh, key, track } from "@motion-sdk/scene";
const scene = defineScene({ canvas: { width: 1280, height: 720, fps: 30 }, camera: {...}, lighting: {...}, environment: {...}, post: {...}, materials: {...}, nodes: {...}, timeline: {...} });
export default scene;
```

**Canvas/camera**: `camera: { position: [x,y,z], target: [x,y,z], fov: 40, move?: { preset: "orbit" | "arc" | "dolly_in" | "dolly_out" | "crane_up" | "dolly_zoom" | "handheld_drift" | "reveal_spin", amount?: number } }`.

**Lighting**: `lighting: { rig: "studio_soft" | "three_point" | "dramatic_noir" | "golden_hour" | "neon_rim" | "high_key" | "moonlight" | null, rig_intensity?: number, shadows?: { softness, strength }, lights?: { id: Light } }`.
Light is a one-key object: `{ ambient: { intensity, color } }`, `{ directional: { direction: [x,y,z], intensity, color, cast_shadows } }`, `{ point: { position, intensity, color, range, parent? } }`, `{ spot: { position, target, angle, penumbra, intensity, color, cast_shadows, parent? } }`.

**Environment**: `environment: { background: { solid: "#hex" } | { linear_gradient: { from, to, angle? } } | { radial_gradient: { inner, outer } }, fog?: { color, density }, reflections?: "none" | "studio" | "sunset" | "city" | "night" }`.

**Post**: `post: { bloom, bloom_threshold, vignette, grain, exposure, tone_mapping: "none"|"neutral"|"aces"|"agx", pixel_art?: { size, dither, vote, supersample } }`.

**Materials**: `materials: { name: { preset?: "matte_clay"|"glossy_plastic"|"chrome"|"brushed_metal"|"gold"|"glass"|"frosted_glass"|"ceramic"|"velvet"|"neon"|"holographic"|"toon"|"gravel"|"rock"|"weathered_paint"|"stucco", color?, roughness?, metalness?, clearcoat?, opacity?, transmission?, emissive?, emissive_intensity?, unlit? } }`. A mesh may also use `"preset:chrome"` directly as its material.

**Nodes**: `nodes: { id: { parent?: "otherId", transform?: { position, rotation, scale }, mesh?: Mesh, text?: Text, particles?: Particles, color?, opacity?, visible? } }`. No mesh/text/particles = an empty group. Ids use letters, digits, `_` and `-`. A child's transform is relative to its parent. Rotation is Euler degrees.
`mesh(geometry, { material, cast_shadows?, receive_shadows? })` or the plain `{ geometry, material }`.

**Geometry** (one key): `{ box: { size: [x,y,z] } }`, `{ rounded_box: { size, radius } }`, `{ sphere: { radius, segments? } }`, `{ plane: { size: [x,y] } }` (faces +z; rotate `[-90,0,0]` for a floor), `{ cylinder: { height, radius, segments? } }`, `{ cone: { height, radius, segments? } }` (segments 4 = pyramid), `{ capsule: { length, radius } }`, `{ torus: { radius, tube } }` (lies flat), `{ torus_knot: { p, q, radius, tube } }`, `{ icosahedron: { radius, detail } }`. Cylinder, cone and capsule stand along +y and are centred on their position.

**Text**: `text: { content, size, material, font?, depth?, align? }` (or `text("hi", { size, material })`).
**Particles**: `particles: { preset: "confetti"|"sparkles"|"embers"|"snow"|"starfield"|"bokeh"|"smoke"|"spray"|"sparks", count }`.

**Animation**: `timeline: { duration, loop?: "once"|"loop"|"ping_pong", tracks: { name: track("nodeId" | "$camera", property, [key(t, value, easing?), ...]) } }`. Properties: `position`, `rotation`, `scale` ([x,y,z]), `opacity`, `emissive_intensity`, `fov` (number), `color` (hex), `look_at`. Easings: "linear", "ease_in_out_sine", "ease_out_cubic", "ease_in_out_cubic", ... or `spring({ damping })`. Rotation tracks animate the node's own rotation; to spin a whole scene, put everything under a group node and rotate that.

Everything is optional. Unknown fields are type errors. Output must type-check with `tsc --strict`.
