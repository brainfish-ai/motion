---
name: motion-sdk-threejs-migration
description: Convert three.js and React Three Fiber (R3F, drei) code to a Motion SDK scene - map Scene, cameras, OrbitControls, meshes and geometries, MeshStandardMaterial and MeshPhysicalMaterial, lights, GLTFLoader and AnimationMixer, InstancedMesh, fog, EffectComposer bloom, Raycaster clicks, useFrame and GSAP tweens onto one typed, deterministic scene document that renders on WebGPU, WebGL2 and headless MP4. Use when asked to port, migrate, rewrite or replace a three.js or R3F scene, compare Motion SDK with three.js, or when a three.js demo is too long, non-deterministic or can't export video.
---

# three.js / R3F to Motion SDK

A three.js app is a program: renderer, loaders, a render loop and mutation every frame. A Motion SDK scene is data: what is there and how it moves over time. Port by reading the program for **what it shows** and **how it moves**, then write that as a typed scene. Delete the loop.

## Big differences

- **Rotations are degrees**, not radians. `mesh.rotation.y = Math.PI / 2` becomes `"rotation": [0, 90, 0]`.
- **Time is an input.** No `clock.getDelta()`, no `requestAnimationFrame`. Motion is keyframe tracks evaluated at time `t`, so any frame can be rendered, scrubbed or exported.
- **No unseeded randomness.** `Math.random()` placement becomes a seeded TypeScript loop, `instances.scatter`, or the `rand` expression in prefabs, with the scene `seed`.
- **The engine owns rendering:** canvas sizing, device pixel ratio, resize, WebGPU with WebGL2 fallback, shadows, tone mapping. You don't port that code.
- **Same coordinates:** right-handed, Y up, the default view looks down -Z, metres.
- **No custom shaders (yet).** `ShaderMaterial`/TSL/GLSL have no equivalent. Approximate with material fields, `surface` patterns, `post.stylise`, particles or splats, and say so. If the shader *is* the product, stay on three.js.

## Mapping

| three.js / R3F | Motion SDK |
| --- | --- |
| `new THREE.Scene()`, `WebGLRenderer`, render loop, `<Canvas>` | the scene document + `createPlayer(canvas, scene)` from `@motion-sdk/core` |
| `PerspectiveCamera(fov, aspect, near, far)`, `camera.lookAt(x)` | `"camera": {"fov", "near", "far", "position", "target"}` (aspect comes from `canvas`) |
| `OrthographicCamera` | `"projection": "orthographic", "ortho_height": 10` |
| `OrbitControls` / drei `<OrbitControls>` | `orbitControls(player, canvas, { target, minDistance, maxDistance, damping, autoRotate })` from `@motion-sdk/core/controls`; for video, a camera `move` preset (`orbit`, `arc`, `dolly_in`, ...) |
| `Group`, `Object3D`, `add()` | a node with no mesh; children set `"parent": "<id>"` |
| `position`, `rotation`, `scale` | `"transform": {"position", "rotation" (degrees), "scale"}` |
| `BoxGeometry`, `SphereGeometry`, `PlaneGeometry`, `CylinderGeometry`, `ConeGeometry`, `CapsuleGeometry`, `TorusGeometry`, `TorusKnotGeometry`, `IcosahedronGeometry` | `box`, `sphere`, `plane`, `cylinder`, `cone`, `capsule`, `torus`, `torus_knot`, `icosahedron` (`rounded_box` for drei `<RoundedBox>`) |
| `ShapeGeometry`, `ExtrudeGeometry`, `LatheGeometry`, CSG | `shape` geometry for 2D; `@motion-sdk/scene/model` (extrude, lathe, loft, sweep, booleans) for 3D; see `motion-sdk-modelling` |
| `MeshStandardMaterial({ color, roughness, metalness, emissive, emissiveIntensity, map, normalMap })` | material `color`, `roughness`, `metalness`, `emissive`, `emissive_intensity`, `map`, `normal_map` (images in `textures`) |
| `MeshPhysicalMaterial` `clearcoat`, `transmission`, `ior`, `sheen`, `iridescence` | same names, snake_case (`clearcoat_roughness`, `sheen_color`); or a preset: `glass`, `chrome`, `gold`, ... |
| `MeshBasicMaterial` | `"unlit": true` |
| `MeshToonMaterial`, outline pass | `"shading": "toon", "bands": 3`, `"outline": {"color", "width"}` |
| `wireframe: true`, `side: DoubleSide`, `transparent` + `opacity` | `wireframe`, `double_sided`, `opacity` |
| `AmbientLight`, `DirectionalLight`, `PointLight`, `SpotLight`, `HemisphereLight` | `"lighting": {"lights": {"key": {"directional": {...}}, "fill": {"hemisphere": {"sky", "ground", "intensity"}}, ...}}` (up to 8), or a tuned `rig`: `studio_soft`, `three_point`, `golden_hour`, `neon_rim`, ... |
| `castShadow` / `receiveShadow`, shadow map setup | on by default; `lighting.shadows` (`softness`, `strength`); `mesh.cast_shadows: false` to opt out |
| `scene.background = new Color()` / gradient CSS | `"environment": {"background": {"solid": ...}}`, `linear_gradient`, `radial_gradient`, `sky`, `transparent` |
| `scene.environment` (HDRI), drei `<Environment preset>` | `"environment": {"reflections": "studio"}` (`sunset`, `city`, `night`, `sky`), no HDR files |
| `Fog`, `FogExp2` | `"environment": {"fog": {"density": 0.02}}` (colour defaults to the horizon). Height fog: `height` + `height_falloff`. |
| `Sky` addon | `"background": {"sky": {"sun": {...}, "clouds": {...}}}` |
| `Water` addon / reflective plane | material `"water": {"waves", "scale", "speed", "reflect"}` on a plane |
| `EffectComposer` + `UnrealBloomPass`, `toneMapping`, `BokehPass`, film/vignette passes | `"post": {"bloom", "bloom_threshold", "bloom_radius", "tone_mapping", "dof", "grain", "vignette", "chromatic_aberration"}` |
| `InstancedMesh` + `setMatrixAt` loop | `mesh.instances`: `grid`, `array`, `ring`, `scatter`, `list`, `path`, `on_terrain` (one draw call) |
| `GLTFLoader` | `{"model": {"src": "file.glb", "fit": 2}}` geometry (glTF materials aren't read: use scene materials and `textures`) |
| `AnimationMixer`, `clipAction().play()`, crossfade | `"animation": {"clip": "Walk", "speed": 1, "loop": true}` on the model, `fade`, `layers` |
| `Points` / particle systems | `"particles": {"preset": "sparks"}` (`smoke`, `snow`, `embers`, `confetti`, `bokeh`, ...) |
| troika `Text`, drei `<Text>`, `CSS2DRenderer` labels | `"text": {"content", "font", "size", "align", "animate_in", "dynamic"}` |
| `requestAnimationFrame` tween, GSAP `to()`, `useFrame` (time-based motion) | `timeline.tracks`: keyframes with `easing` (`ease_out_back`, springs, `cubic_bezier`), `"curve": "smooth"`, `"loop": "loop"` |
| `useFrame` driven by your own state (games, sims) | `onFrame` + `player.setTransforms(...)` / `player.setCamera(...)` runtime overrides |
| `Raycaster` + pointer events, R3F `onClick` / `onPointerOver` | `"interactive": true` on the node + `state_machines` with `hover_enter`, `hover_leave`, `click`, `scroll`, `in_view`, `key` triggers |
| Rapier / cannon-es / ammo | `body`, `shatter`, `joint`, `cloth`, `flood` (see `motion-sdk-physics`) |
| `renderer.toDataURL`, CCapture, puppeteer screen recording | `motion-sdk render scene.json --export x` (MP4/GIF/PNG, headless, frame-exact) |
| `WebXR` / `VRButton` | `@motion-sdk/core/xr` (`createXRPlayer`, `VRButton`, `ARButton`) |

## Worked example

three.js (abridged): a gold torus knot spinning on a floor with bloom and fog.

```jsonc
// const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.8, 0.28),
//   new THREE.MeshStandardMaterial({ color: 0xffc04d, metalness: 1, roughness: 0.25 }));
// knot.position.y = 1.4; scene.add(knot);
// scene.fog = new THREE.FogExp2(0x0b0f1a, 0.04);
// composer.addPass(new UnrealBloomPass(size, 0.6, 0.4, 0.85));
// renderer.setAnimationLoop((t) => { knot.rotation.y = t / 1000; renderer.render(scene, camera) });
```

Motion SDK: the same picture, but the spin is a closed 6 s loop that exports cleanly.

```json
{
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "camera": { "position": [0, 2.2, 7], "target": [0, 1.2, 0], "fov": 45 },
  "lighting": { "rig": "studio_soft" },
  "environment": { "background": { "solid": "#0b0f1a" }, "fog": { "density": 0.04 }, "reflections": "studio" },
  "post": { "bloom": 0.6, "bloom_radius": 0.4, "tone_mapping": "agx" },
  "materials": {
    "gold": { "color": "#ffc04d", "metalness": 1, "roughness": 0.25 },
    "floor": { "color": "#1a2030", "roughness": 0.8 }
  },
  "nodes": {
    "floor": { "transform": { "rotation": [-90, 0, 0] }, "mesh": { "geometry": { "plane": { "size": [30, 30] } }, "material": "floor" } },
    "knot": { "transform": { "position": [0, 1.4, 0] }, "mesh": { "geometry": { "torus_knot": { "radius": 0.8, "tube": 0.28 } }, "material": "gold" } }
  },
  "timeline": {
    "duration": 6,
    "loop": "loop",
    "tracks": {
      "spin": { "target": "knot", "property": "rotation", "keyframes": [
        { "t": 0, "value": [0, 0, 0], "easing": "linear" },
        { "t": 6, "value": [0, 360, 0] }
      ] }
    }
  },
  "exports": { "x": { "preset": "x_16x9", "seamless_loop": true } }
}
```

R3F version of the same port:

```ts
// <Canvas camera={{ position: [0, 2.2, 7], fov: 45 }}>
//   <mesh position={[0, 1.4, 0]} ref={ref}><torusKnotGeometry args={[0.8, 0.28]} /><meshStandardMaterial color="#ffc04d" metalness={1} roughness={0.25} /></mesh>
//   <OrbitControls />
// </Canvas>   + useFrame((_, dt) => (ref.current.rotation.y += dt))
import { defineScene, key, mesh, track } from "@motion-sdk/scene";

export default defineScene({
  camera: { position: [0, 2.2, 7], target: [0, 1.4, 0], fov: 45 },
  materials: { gold: { color: "#ffc04d", metalness: 1, roughness: 0.25 } },
  nodes: { knot: { transform: { position: [0, 1.4, 0] }, mesh: mesh({ torus_knot: { radius: 0.8, tube: 0.28 } }, { material: "gold" }) } },
  timeline: { duration: 6, loop: "loop", tracks: { spin: track("knot", "rotation", [key(0, [0, 0, 0], "linear"), key(6, [0, 360, 0])]) } },
});
```

Then the canvas, replacing `<Canvas>` and `<OrbitControls>`:

```typescript
import { createPlayer } from "@motion-sdk/core";
import { orbitControls } from "@motion-sdk/core/controls";
import scene from "./knot"; // the module above

const canvas = document.querySelector("canvas")!;
const player = await createPlayer(canvas, scene);
orbitControls(player, canvas, { target: [0, 1.4, 0], position: [0, 2.2, 7] });
```

In React, create the player in a `useEffect` on a `<canvas ref>` and call `player.destroy()` in the cleanup; see `motion-sdk-web-embed`.

## Porting steps

1. List what the program shows: objects, materials, lights, background, post. List how it moves: per-frame mutations, tweens, user input.
2. Write the static scene first (camera, rig or lights, materials, nodes). `tsc --noEmit`, `motion-sdk validate --final`, render a still and compare with a screenshot of the original.
3. Turn each per-frame mutation into a track. Constant rotation speed `w` rad/s over `d` seconds is `[0, w * d * 180 / PI, 0]` with `linear` easing. Oscillations (`Math.sin(t)`) become 3 keys with `ease_in_out_sine` or `"curve": "smooth"`.
4. Turn raycaster handlers into `interactive` + `state_machines`. Keep app logic (scores, routing) in your code and talk to the scene with `player.patch`, `player.event(name)` and overrides.
5. Match the look last. Older three.js demos look washed out: `"post": {"color_management": "legacy", "tone_mapping": "none"}` reproduces that.

## Docs

- [Why Motion SDK](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/concepts/why.mdx), [Performance and the three.js comparison](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/guides/performance.mdx), [Benchmarks](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/guides/benchmarks.mdx), [Player](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/reference/player.mdx), [State Machines](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/state-machines.mdx)
- Related skills: `motion-sdk-recreate-reference` (match a three.js demo frame by frame), `motion-sdk-web-embed`, `motion-sdk-physics`, `motion-sdk-modelling`.
