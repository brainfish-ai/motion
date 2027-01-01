# Motion SDK

[![CI](https://img.shields.io/github/actions/workflow/status/brainfish-ai/motion/ci.yml?branch=main&label=CI&logo=github)](https://github.com/brainfish-ai/motion/actions/workflows/ci.yml?query=branch%3Amain) [![@motion-sdk/core](https://img.shields.io/npm/v/@motion-sdk/core?label=%40motion-sdk%2Fcore&logo=npm&color=cb3837)](https://www.npmjs.com/package/@motion-sdk/core) [![@motion-sdk/scene](https://img.shields.io/npm/v/@motion-sdk/scene?label=%40motion-sdk%2Fscene&logo=npm&color=cb3837)](https://www.npmjs.com/package/@motion-sdk/scene) [![core downloads](https://img.shields.io/npm/dw/@motion-sdk/core?label=core%20downloads)](https://www.npmjs.com/package/@motion-sdk/core) [![scene downloads](https://img.shields.io/npm/dw/@motion-sdk/scene?label=scene%20downloads)](https://www.npmjs.com/package/@motion-sdk/scene)<br>
[![License: MIT OR Apache-2.0](https://img.shields.io/npm/l/@motion-sdk/core?color=blue)](#license) [![Agent skills: 21](https://img.shields.io/badge/agent%20skills-21-6f42c1)](https://motionsdk.dev/docs/agents/skills) [![Docs](https://img.shields.io/badge/docs-motionsdk.dev-0a66c2)](https://motionsdk.dev/docs) [![X: @usemotionsdk](https://img.shields.io/badge/X-%40usemotionsdk-000000?logo=x&logoColor=white)](https://x.com/usemotionsdk)

A 3D engine for agents, written in Rust on WebGPU. An alternative to Three.js.

<table>
  <tr>
    <td align="center" width="50%">
      <a href="https://motionsdk.dev/demos/pyramid-torch-walk"><img src="./assets/demos/pyramid-torch-walk.gif" width="420" alt="First-person walk into the Great Pyramid by torchlight, with on-screen arrow keys and mouse showing it is playable"></a><br>
      <sub><b><a href="https://motionsdk.dev/demos/pyramid-torch-walk">Pyramid torch walk</a></b> · a playable walk lit by the torch you carry</sub>
    </td>
    <td align="center" width="50%">
      <a href="https://motionsdk.dev/demos/relit-room"><img src="./assets/demos/relit-room.gif" width="420" alt="A warm point light sweeping across a clockmaker's bench, picking out jars, gears and brick"></a><br>
      <sub><b><a href="https://motionsdk.dev/demos/relit-room">Relit room</a></b> · one generated photo, relit by a real point light</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <a href="https://motionsdk.dev/demos/paper-valley"><img src="./assets/demos/paper-valley.gif" width="420" alt="Camera pushing into a cut-paper night valley with a moon and a glowing cabin"></a><br>
      <sub><b><a href="https://motionsdk.dev/demos/paper-valley">Paper valley</a></b> · four flat layers, one camera move, real parallax</sub>
    </td>
    <td align="center" width="50%">
      <a href="https://motionsdk.dev/demos/asset-sheet-level"><img src="./assets/demos/asset-sheet-level.gif" width="420" alt="A small robot drives into a stack of crates and knocks them over with rigid-body physics"></a><br>
      <sub><b><a href="https://motionsdk.dev/demos/asset-sheet-level">Asset sheet level</a></b> · rigid-body crates knocked over by a robot</sub>
    </td>
  </tr>
</table>

<p align="center"><sub>Every demo runs live in your browser: click one to play it, or see <a href="https://motionsdk.dev/demos">all demos</a>.</sub></p>

Agents write a scene as typed TypeScript with `@motion-sdk/scene`, not a renderer program. The types catch mistakes in `tsc`, the validator returns errors with ready-made fixes, and one wgpu renderer draws the same pixels every time: live in the browser on WebGPU (WebGL2 fallback), natively, or headless to MP4, GIF and PNG.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/motion-dark.svg">
  <img alt="Three layers: 01, a typed TypeScript scene with defineScene and export default scene; 02, the checks, where tsc passes and the validator returns an error with a fix; 03, the wgpu renderer drawing a neon torus knot." src="./assets/motion-light.svg">
</picture>

**[Read the docs](https://motionsdk.dev/docs)** · **[Why Motion SDK](https://motionsdk.dev/docs/concepts/why)** · **[Benchmarks & Comparison](https://motionsdk.dev/docs/guides/benchmarks)**

## Install

Motion SDK is in beta. The browser player and the TypeScript SDK are on npm:

```bash
npm install @motion-sdk/core @motion-sdk/scene
```

`@motion-sdk/core` ships the WebGPU and WebGL2 wasm bundles. Text loads its fonts from `/fonts/` by default, so serve the files in [`crates/motion-sdk-render/assets/fonts`](crates/motion-sdk-render/assets/fonts) there or set `fontBase`. To work on Motion SDK itself, build from the repo:

```bash
git clone https://github.com/brainfish-ai/motion && cd motion
npm install
npm run build:wasm   # wasm-bindgen + wasm-opt; fetches pinned tools on first run
```

For headless export and the validator:

```bash
cargo install --locked --path crates/motion-sdk-cli
```

Then give your agent the Motion SDK skills:

```bash
npx skills add brainfish-ai/motion
```

## Example

Every scene is one typed TypeScript file. You build it with `defineScene` and export it as the default.

Don't worry, you don't need to learn how to write this. Your agents will. And we're making them really good at it.

```ts
import { defineScene, key, mesh, patch, spring, text, track } from "@motion-sdk/scene";

export const scene = defineScene({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [0, 0.9, 7.2], target: [0, -0.25, 0], fov: 36 },
  lighting: {
    rig: "studio_soft",
    lights: {
      rim: {
        spot: { color: "#9fc0ff", intensity: 9, position: [-3, 3, -3], target: [0, 0.3, 0], angle: 35, penumbra: 0.6 },
      },
    },
  },
  environment: {
    background: { radial_gradient: { inner: "#1c2444", outer: "#05060c" } },
    reflections: "studio",
  },
  post: { bloom: 0.25, vignette: 0.35, grain: 0.03, tone_mapping: "agx", msaa: 8 },
  materials: {
    chrome: { preset: "chrome", roughness: 0.06 },
    plinth: { preset: "velvet", color: "#0a0c18" },
    trim: { preset: "gold", roughness: 0.2 },
    title: { color: "#f1eee6", metalness: 0.05, roughness: 0.45 },
    kicker: { color: "#aab6da", unlit: true },
  },
  nodes: {
    orb: { transform: { position: [0, 0.35, 0] }, mesh: mesh({ sphere: { radius: 1 } }, { material: "chrome" }) },
    plinth: {
      transform: { position: [0, -1.02, 0] },
      mesh: mesh({ cylinder: { radius: 1.35, height: 0.26 } }, { material: "plinth" }),
    },
    plinth_ring: {
      transform: { position: [0, -0.89, 0] },
      mesh: mesh({ torus: { radius: 1.35, tube: 0.014 } }, { material: "trim" }),
    },
    title: {
      transform: { position: [0, -1.95, 0] },
      text: text("hello", {
        font: "space_grotesk",
        size: 0.62,
        material: "title",
        depth: 0.08,
        letter_spacing: -0.02,
        animate_in: { preset: "flip_in", start: -2.4, stagger: 0.07 },
      }),
    },
    kicker: {
      transform: { position: [0, -2.45, 0] },
      text: text("MOTION SDK  /  HELLO ORB", {
        font: "jetbrains_mono",
        size: 0.14,
        material: "kicker",
        letter_spacing: 0.2,
      }),
    },
  },
  timeline: {
    duration: 3,
    loop: "loop",
    tracks: {
      bob: track("orb", "position", [
        key(0, [0, 0.35, 0], "ease_in_out_sine"),
        key(1.5, [0, 0.75, 0], spring({ damping: 10 })),
        key(3, [0, 0.35, 0]),
      ]),
      spin: track("orb", "rotation", [key(0, [0, 0, 0], "linear"), key(3, [0, 360, 0])]),
    },
  },
});

export default scene;
```

Every field is typed from the Rust spec, so a misspelled key or a wrong preset fails `tsc` before anything renders. The full file, [`examples/ts/hello-orb.ts`](examples/ts/hello-orb.ts), also has the live-edit patches used below. Render it with the CLI:

```bash
node examples/ts/hello-orb.ts > hello-orb.json
motion-sdk validate hello-orb.json --final
motion-sdk render hello-orb.json --export x_square
```

### In the browser

The player loads the scene on a canvas and takes live edits. Each patch's path and value are checked against the scene types.

```ts
import { createPlayer } from "@motion-sdk/core";
import { key, mesh, patch, track } from "@motion-sdk/scene";
import scene from "./../hello-orb.ts";

declare const canvas: HTMLCanvasElement;

const player = await createPlayer(canvas, scene);

player.patch([
  patch.replace("/materials/chrome/color", "#ffcc66"),
  patch.add("/nodes/ring", { mesh: mesh({ torus: { radius: 1.6, tube: 0.05 } }, { material: "chrome" }) }),
  patch.add("/timeline/tracks/ring_spin", track("ring", "rotation", [key(0, [90, 0, 0]), key(3, [90, 360, 0])])),
]);
```

From [`examples/ts/browser/readme-browser.ts`](examples/ts/browser/readme-browser.ts).

### Check it

Errors come with a JSON Pointer `path` and a `suggested_fix`, often a patch the agent can apply as is:

```json
{
  "severity": "error",
  "code": "unknown_field",
  "path": "/nodes/orb/transform/postion",
  "message": "unknown field `postion`, expected one of `position`, `rotation`, `scale`",
  "suggested_fix": "did you mean `position`? rename the key: {\"op\":\"move\",\"from\":\"/nodes/orb/transform/postion\",\"path\":\"/nodes/orb/transform/position\"}"
}
```

### Render it

<img alt="Hello orb: a chrome orb bobbing on a spring above the word hello" width="360" src="./apps/docs/public/renders/demos/hello-orb.webp">

More typed scenes in [`examples/ts`](examples/ts): a [viral loop](examples/ts/viral-x-loop.ts), a [city block](examples/ts/city-block.ts) and a hand-built [heavy-lift booster](examples/ts/orbital-booster.ts).

## Why

Agents can now make striking 3D animations, usually by writing a whole Three.js program. That costs a lot of tokens, isn't deterministic, and nothing checks it. Motion SDK replaces the program with a typed scene, and the engine owns how it's drawn. The [Why Motion SDK](https://motionsdk.dev/docs/concepts/why) page has the pipeline diagram, side-by-side renders and the numbers.

- **Typed TypeScript scenes.** Nodes, materials, lights, camera shots, keyframes, springs, particles, terrain, water, text and state machines live in one document, checked by types generated from the Rust spec.
- **Streamed patches.** Agents send [RFC 6902](https://www.rfc-editor.org/rfc/rfc6902) patches. Every accepted patch leaves a renderable scene, so viewers see it build while the agent writes.
- **Errors with fixes.** Validation returns `{severity, code, path, message, suggested_fix}`.
- **Deterministic renders.** A scene `seed`, a portable PRNG and fixed-step evaluation give the same pixels on every run, which is what makes golden-image tests and exports possible.
- **One renderer everywhere.** The same Rust code runs in the browser on WebGPU (WebGL2 fallback), natively, and in CI on a software GPU.

## Benchmarks

Numbers from the [Benchmarks & Comparison](https://motionsdk.dev/docs/guides/benchmarks) page, each with its source and method there:

| Measure | Motion SDK | Three.js / other |
| --- | --- | --- |
| Agent authoring: held-out prompts that render | 87% (tuned 0.5B, checkpoint 472 + repair loop) | 52% (Opus 5 + Motion SDK cheatsheet) |
| Draw calls, 10,000 separate cubes (WebGPU) | 1 | 10,001 |
| Frame time, 10,000 separate cubes (WebGPU, M4 Max) | 2.8 ms | 76.3 ms |
| Frame time, 50,000 instanced cubes (WebGPU, M4 Max) | 5.8 ms | 1.5 ms |
| Download, one-cube app (brotli) | 275 kB | 176 kB (WebGPURenderer), 107 kB (WebGLRenderer) |

We're ahead on agent authoring and on batched separate objects, and behind on instanced cubes, rigged walkers and bundle size.

## Features

Each feature has a docs page with a minimal scene, a render and every property.

| Area | What's in it | Docs |
| --- | --- | --- |
| Scene | Id-keyed nodes, `parent` hierarchy, groups, 10 procedural geometries, instancing in one draw call | [Nodes](apps/docs/content/docs/features/nodes.mdx), [Geometry](apps/docs/content/docs/features/geometry.mdx), [Instancing](apps/docs/content/docs/features/instancing.mdx) |
| Look | PBR with 12 presets, flat and toon shading with outlines, image textures, weathered surface patterns, water with reflections | [Materials](apps/docs/content/docs/features/materials.mdx), [Textures](apps/docs/content/docs/features/textures.mdx), [Water](apps/docs/content/docs/features/water.mdx) |
| Light | 7 light rigs, custom lights, lights that ride on nodes, PCF shadows, fog that scatters light into beams | [Lighting](apps/docs/content/docs/features/lighting.mdx), [Fog](apps/docs/content/docs/features/fog.mdx) |
| World | Procedural sky with sun and clouds, terrain heightfields, scatter on terrain | [Sky](apps/docs/content/docs/features/sky.mdx), [Terrain](apps/docs/content/docs/features/terrain.mdx), [Scatter](apps/docs/content/docs/features/scatter.mdx) |
| Camera | Perspective or orthographic, 8 move presets, waypoint paths, a shot list with hard cuts | [Camera](apps/docs/content/docs/features/camera.mdx), [Shots](apps/docs/content/docs/features/shots.mdx) |
| Motion | Keyframes, 21 easings, cubic-bezier, steps, smooth curves, springs, paths, `follow` and signals | [Timeline](apps/docs/content/docs/features/timeline.mdx), [Easing](apps/docs/content/docs/features/easing.mdx), [Paths](apps/docs/content/docs/features/paths.mdx) |
| Authoring | Prefabs, `repeat`, an expression language for copies | [Prefabs](apps/docs/content/docs/features/prefabs.mdx), [Expressions](apps/docs/content/docs/features/expressions.mdx) |
| Effects | Seeded particles (sparks, snow, smoke, spray, trails, streaks), bloom, ACES/AgX, depth of field, grain, colour grade | [Particles](apps/docs/content/docs/features/particles.mdx), [Post FX](apps/docs/content/docs/features/post.mdx) |
| Models | glTF import, built-in animation clips, skinned rigs | [Models](apps/docs/content/docs/features/models.mdx) |
| Text | 3D text from bundled fonts, entrance animations | [Text](apps/docs/content/docs/features/text.mdx) |
| Interaction | State machines with hover, click, scroll, key and timer triggers; runtime overrides for games | [State machines](apps/docs/content/docs/features/state-machines.mdx), [Player API](apps/docs/content/docs/reference/player.mdx) |
| Export | MP4, GIF and PNG sequences, social presets with safe areas, captions, seamless loops, motion blur | [Export](apps/docs/content/docs/features/export.mdx), [CLI](apps/docs/content/docs/reference/cli.mdx) |
| Plugins | Opt-in packages that add agent skills, typed scene helpers, `motion-sdk <plugin>` commands and verify checks, with no change to the engine or bundle sizes. The first one, [img2scene](packages/plugin-img2scene), rebuilds a prop from one photo and compares each render with it | [Plugins](apps/docs/content/docs/guides/plugins.mdx) |
| WebXR | Opt-in `@motion-sdk/core/xr`: VR/AR buttons, stereo rendering from the headset's poses, controller rays and tracked hands as scene nodes | [WebXR](apps/docs/content/docs/guides/webxr.mdx) |

## Agent Skills

The [`skills/`](skills) folder holds [Agent Skills](https://docs.anthropic.com/en/docs/agents-and-tools/agent-skills) that teach an agent to use Motion SDK. They work with Claude Code, Cursor, Codex, Gemini CLI, Copilot and any agent that reads `SKILL.md`. Install them all with:

```bash
npx skills add brainfish-ai/motion
```

Add `--skill motion-sdk-product-showcase` (or any name below) for one, or point your agent at a `SKILL.md`.

Start here:

- [`motion-sdk`](skills/motion-sdk/SKILL.md): write, stream and fix scenes. The overview and router.

By task:

- [`motion-sdk-product-showcase`](skills/motion-sdk-product-showcase/SKILL.md): 3D product turntables, packshots, unboxing and launch reveals.
- [`motion-sdk-data-viz`](skills/motion-sdk-data-viz/SKILL.md): animated 3D and 2D charts, bar races, KPI counters and stat slides from data.
- [`motion-sdk-slides`](skills/motion-sdk-slides/SKILL.md): animated keynote slides and whole 3D decks with transitions, exported for Keynote, PowerPoint and Google Slides.
- [`motion-sdk-physics`](skills/motion-sdk-physics/SKILL.md): rigid bodies, shatter, joints, cloth and flood water, deterministic and scrubbable.
- [`motion-sdk-splats-worlds`](skills/motion-sdk-splats-worlds/SKILL.md): terrain, sky, water, scatter and Gaussian splats.
- [`motion-sdk-web-embed`](skills/motion-sdk-web-embed/SKILL.md): a WebGPU hero in a page, React or Next.js, with hover, click and scroll.
- [`motion-sdk-threejs-migration`](skills/motion-sdk-threejs-migration/SKILL.md): port three.js or React Three Fiber code to a typed scene.
- [`motion-sdk-remotion-migration`](skills/motion-sdk-remotion-migration/SKILL.md): convert Remotion compositions to Motion SDK, or render Motion 3D clips into a Remotion video.
- [`motion-sdk-hyperframes-migration`](skills/motion-sdk-hyperframes-migration/SKILL.md): convert HyperFrames compositions and GSAP timelines, or render Motion 3D clips into a HyperFrames video.

By craft:

- [`motion-sdk-scene-authoring`](skills/motion-sdk-scene-authoring/SKILL.md): write a scene from a brief, block it out and check it.
- [`motion-sdk-camera`](skills/motion-sdk-camera/SKILL.md): framing, lenses, move presets and edits with shots.
- [`motion-sdk-look-dev`](skills/motion-sdk-look-dev/SKILL.md): materials, light rigs, sky, fog, water and post.
- [`motion-sdk-motion`](skills/motion-sdk-motion/SKILL.md): tracks, easing, springs, loops, paths and state machines.
- [`motion-sdk-particles-fx`](skills/motion-sdk-particles-fx/SKILL.md): particles, physics and shatter.
- [`motion-sdk-motion-graphics`](skills/motion-sdk-motion-graphics/SKILL.md): flat 2D title cards, kinetic type and slides.
- [`motion-sdk-modelling`](skills/motion-sdk-modelling/SKILL.md): cars, people, props and glTF import in TypeScript.
- [`motion-sdk-export`](skills/motion-sdk-export/SKILL.md): MP4, GIF and stills for X, LinkedIn, Reels, TikTok and slides.
- [`motion-sdk-debugging`](skills/motion-sdk-debugging/SKILL.md): validation errors and renders that look wrong.
- [`motion-sdk-recreate-reference`](skills/motion-sdk-recreate-reference/SKILL.md): rebuild a reference video shot by shot.
- [`motion-sdk-img2scene`](packages/plugin-img2scene/skills/motion-sdk-img2scene/SKILL.md), from the img2scene plugin: rebuild a prop from one photo in passes, comparing each render with the photo.

The docs site also serves [`/llms.txt`](apps/docs) and `/llms-full.txt` for agents that read docs directly.

## Export

`motion-sdk render scene.json --export <name>` renders the named entry of `exports`; its format decides the output (`-o` defaults to `<scene>-<name>.<ext>`). `--preset <name>` uses any preset without an entry.

```bash
motion-sdk render scene.json --export x_square                      # MP4
motion-sdk render scene.json --export gif --dither fs               # GIF, Floyd-Steinberg
motion-sdk render scene.json --preset slide_16x9 --format png-sequence -o frames/
motion-sdk render scene.json --export x_square --motion-blur 8      # 8 subframes, 180° shutter
motion-sdk render scene.json --export x_square --require-seamless   # fail on a loop seam
motion-sdk render scene.json --export x_square --encoder ffmpeg     # libx264 from PATH
```

- **Frames** are stepped deterministically at the export fps: frame `i` is at `start + i / fps`, independent of anything rendered before it. Rendering and encoding run on separate threads.
- **Presets** fix size, fps, format, loop default, the platform's duration limit and a safe area:

  | Preset | Size | Format | Safe area (top, right, bottom, left) |
  | --- | --- | --- | --- |
  | `x_16x9`, `x_1x1`, `x_9x16` | 1920x1080, 1080x1080, 1080x1920 @ 30 | MP4 | 5%, 5%, 10%, 5% |
  | `x_gif` | 480x480 @ 15 | GIF | 5% |
  | `x_image` | 1600x900 | PNG | 5% |
  | `linkedin` | 1080x1080 @ 30 | MP4 | 5%, 5%, 10%, 5% |
  | `instagram_reel` | 1080x1920 @ 30 | MP4 | 13%, 10%, 22%, 6% |
  | `tiktok` | 1080x1920 @ 30 | MP4 | 8%, 12%, 20%, 6% |
  | `slide_16x9`, `slide_4x3` | 1920x1080, 1440x1080 @ 30 | MP4 | 5% |
  | `slide_still` | 1920x1080 | PNG | 5% |

  The older names `x_landscape`, `x_square` and `x_portrait` still work. Override any field, including `safe_area`, per export.
- **Captions** (`bold_pop`, `minimal`, `karaoke`, `boxed`) are rasterized from the bundled fonts, wrapped to the safe width and kept inside the safe area.
- **Seamless loops**: for looping exports the frame after the last (`start + duration`) is compared with the first, and the wrap step with an ordinary step. A looping timeline makes particles, film grain and animated materials repeat with its length (particle lifetimes are fitted to divide it), and the validator warns about text entrances that would make a loop jump.
- **Motion blur** (`"motion_blur": {"samples": 8, "shutter": 0.5}`) averages subframes in linear light.
- **GIF**: one global palette from frames across the export, ordered (default) or Floyd-Steinberg dithering, frame-difference transparency, infinite loop, delays rounded so the total is exact.
- **MP4**: H.264 4:2:0, BT.709, fast start, a keyframe every 2 s.

### Licensing

H.264 is covered by patents. The default encoder is [OpenH264](https://github.com/cisco/openh264) (BSD-2-Clause) via the `openh264` crate, **compiled from source**. Cisco pays the MPEG LA royalties only for its own prebuilt OpenH264 binaries downloaded from Cisco; a build from source is not covered by that license, so if you ship MP4 export in a product, check whether you need an H.264 patent license, or build without the default `openh264` feature and use `--encoder ffmpeg`. The ffmpeg path links nothing: it runs an `ffmpeg` binary found on PATH with libx264 (GPL), and its licensing is that of your ffmpeg build. GIF and PNG output have no such constraints.

## Roadmap

Done: the spec, the renderer, the browser engine, headless export, authoring (prefabs, paths, shots), surfaces (sky, terrain, scatter), textures, post FX, glTF, particles, water, simulated flood water, rigid-body physics (primitive, convex-hull and static triangle-mesh colliders, broadphase, islands, sleeping, joints, shatter, cloth and soft pads), node lights, skeletal animation, facial lip sync, smooth curves, 3D lathe/extrude in the modelling kit and the MCP server.

Next: force-aware fracture, cascaded shadows, shot transitions, 3D and kinetic text, audio beat sync, React bindings, and frame-time parity with Three.js on instanced scenes and rigged characters.

## Repository

| Path | What |
| --- | --- |
| `crates/motion-sdk-spec` | The spec: types, schema, validation, patches |
| `crates/motion-sdk-core` | Scene graph, deterministic timeline, camera moves, state machine runtime |
| `crates/motion-sdk-render` | wgpu renderer: PBR, shadows, text, particles, post, headless PNG |
| `crates/motion-sdk-wasm` | Browser engine (wasm-bindgen): canvas surface, per-frame API, input |
| `crates/motion-sdk-export` | Headless export: frame stepping, motion blur, captions, MP4/GIF/PNG sequences, loop checks |
| `crates/motion-sdk-verify` | Motion checks for agent loops: moves right, ends at, appears before, stays in frame, plus custom checks over the sampled trace, with fix hints |
| `crates/motion-sdk-cli` | `motion-sdk` CLI: `render` (MP4, GIF, PNG sequence, PNG), `validate` and `verify`, and `motion-sdk <plugin>` runs `motion-sdk-<plugin>` executables |
| `crates/motion-sdk-img2scene` | `motion-sdk-img2scene`, the img2scene plugin's binary: renders a still and compares it with a photo (silhouette IoU, palette ΔE, pHash, side-by-side sheet) |
| `packages/core` | `@motion-sdk/core`: loader (backend detection, input, patch batching); `@motion-sdk/core/xr` for WebXR (opt-in bundles) |
| `packages/scene` | `@motion-sdk/scene`: typed scene builders, `./verify`, and `./plugin` (`definePlugin`, `registerPlugins`) |
| `packages/plugin-img2scene` | `@motion-sdk/plugin-img2scene`: the photo-to-scene plugin (skill, helpers, checks, demos) |
| `apps/playground` | Vite playground and Playwright smoke tests |
| `apps/studio` | Motion Studio: local-first Tauri desktop app (nested Cargo workspace + Vite UI) on the SDK |
| `schema/` | Generated JSON Schemas for scenes, patches, reports, checks and verify reports |
| `examples/` | Example scenes, validated in CI |
| `skills/` | Agent skills, starting with `skills/motion-sdk` |
| `benchmarks/` | Three.js comparison plan and, later, the harness |

## Development

```bash
cargo fmt --all
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# after changing spec types
UPDATE_SCHEMA=1 cargo test -p motion-sdk-spec schema

# after an intentional visual change
UPDATE_GOLDEN=1 cargo test -p motion-sdk-render --test golden
UPDATE_GOLDEN=1 cargo test -p motion-sdk-export --test golden

# micro-benchmarks (frame prepare, encode, headless render, patch-apply)
cargo bench -p motion-sdk-render
```

Web (needs Node 24 and the `wasm32-unknown-unknown` target):

```bash
npm run build:wasm               # webgpu, webgpu-authoring, webgl; `scripts/build-wasm.sh webgpu` for one
npm run typecheck
npm run size                     # bundle sizes vs size-budget.json targets and size-limit.json caps
npm run build && npm run test:e2e  # Playwright, headless Chrome (WebGPU on SwiftShader + WebGL2)
```

Building the export crate compiles OpenH264 from source: it needs a C++ compiler, and `nasm` (optional) for its x86 assembly.

GPU tests skip when no adapter exists; set `MOTION_SDK_REQUIRE_GPU=1` (CI does, on Mesa lavapipe) to make that a failure.

### Motion Studio

The desktop studio is `@motion-sdk/studio` under [`apps/studio`](apps/studio). It keeps its own
nested Cargo workspace so Tauri and `studio-*` crates stay out of the SDK's `crates/*` workspace
and published wasm bundles. From the repo root:

```bash
npm ci
npm run build:wasm
npm run dev -w @motion-sdk/studio
npm run tauri -w @motion-sdk/studio -- dev
```

Checks (also path-filtered in CI): `npm test -w @motion-sdk/studio`, `npm run licenses -w @motion-sdk/studio`,
and `cargo test --workspace` from `apps/studio`. See [`apps/studio/README.md`](apps/studio/README.md).

See [AGENTS.md](AGENTS.md) for principles and rules.

## Contributing

Issues and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md): dev setup, the checks CI runs, the bundle size caps (never raised in a PR) and DCO sign-off (`git commit -s`, no CLA). Be kind: see the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately, as described in [SECURITY.md](SECURITY.md). For usage questions, start with the [docs](https://motionsdk.dev/docs); for bugs and feature requests, use the [issue forms](https://github.com/brainfish-ai/motion/issues/new/choose).

## License

Motion SDK is licensed under either of [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), at your option. Copyright (c) 2026 The Motion SDK Authors.

Third-party notices are in [THIRD_PARTY.md](THIRD_PARTY.md). Assets under `apps/docs/public/showcase/` each carry their own `LICENSE.md`; one of them, Littlest Tokyo, is CC BY 4.0 and not MIT OR Apache-2.0.
