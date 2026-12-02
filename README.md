# Motion SDK

An agent-native alternative to Three.js, written in Rust on WebGPU.

Agents describe a scene as JSON, or stream it as small patches. Motion SDK validates every step, returns errors with ready-made fixes, and renders the same pixels every time: live in the browser on WebGPU (WebGL2 fallback), or headless to MP4, GIF and PNG.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/motion-dark.svg">
  <img alt="An agent streams JSON patches into Motion SDK, which validates and renders them to a website embed, an X video or GIF, and a slide deck." src="./assets/motion-light.svg">
</picture>

**[Read the docs](apps/docs)** · **[Agent skills](skills)** · **[Benchmarks](examples/benchmarks)**

## Why

Agents are good at 3D now. The viral Claude Opus 5.6 animations are proof. But they get there by writing a whole Three.js program, and that has three problems:

- **It costs a lot of tokens.** Every scene is hundreds of lines of imperative setup: renderer, loaders, materials, render loop, resize handling, post passes. An agent rewrites most of it to change one thing.
- **It isn't deterministic.** Frame timing, `Math.random()` and the browser decide what you see. The same code gives a different video on every run, so you can't diff, test or export it reliably.
- **Nothing checks it.** A typo in a property name fails silently, and the agent only finds out by looking at a black screen.

Motion SDK is a declarative spec and a renderer built for that loop.

## What's Different

- **A JSON scene spec.** Nodes, materials, lights, camera shots, keyframes, springs, particles, terrain, water, text and state machines live in one document. Every field has a default, so `{}` is already a valid scene.
- **Streamed patches.** Agents send [RFC 6902](https://www.rfc-editor.org/rfc/rfc6902) patches. Every accepted patch leaves a renderable scene, so viewers see it build while the agent writes, and a transform patch updates one instance slot.
- **Errors with fixes.** Validation returns `{severity, code, path, message, suggested_fix}`, with a JSON Pointer path and often a patch the agent can apply as is.
- **Deterministic renders.** A scene `seed`, a portable PRNG and fixed-step evaluation give the same pixels on every run, which is what makes golden-image tests and exports possible.
- **One small runtime.** The WebGPU player is about 289 kB brotli, with the timeline, state machines, text, particles and post effects included. Three.js r187's WebGPU build is about 247 kB brotli before any of those add-ons.
- **Native and headless.** The same renderer runs in the browser, natively, and in CI on a software GPU. `motion-sdk render` exports MP4, GIF and PNG sequences with social presets, captions and seamless-loop checks.

## Proof

We rebuilt popular AI-generated Opus 5.6 Three.js animations as Motion SDK scenes. Left is the original, right is ours.

| Scene | Scene size (cl100k tokens) | Render (ms/frame) |
| --- | --- | --- |
| [Desert gas station](examples/benchmarks/gas-station.json) | 402 lines, ~5.8k (4.1k minified) | 217 at 1080x1920 |
| [Night airport](examples/benchmarks/night-airport.json) | 177 lines, ~7.8k (5.9k minified) | 106 at 1920x1080 |
| [Snowplow](examples/benchmarks/snowplow.json) | ~10.8k (5.8k minified) | 220 at 1920x1080 |
| [Abrams tank](examples/benchmarks/tank.json) | ~15.3k (8.0k minified) | ~196 at 1920x1080 |
| [Live city](examples/benchmarks/live-city.json) | ~31k, most of it four facade PNGs as data URIs | 365 at 1920x1080 |
| [City block](examples/benchmarks/city-block.json) | 146 lines, ~4.7k (3.5k minified) | 79 at 1920x1080 |

<img alt="Night airport: the Opus 5.6 original on the left, Motion SDK on the right" src="./assets/benchmarks/night-airport.jpg">
<img alt="Snowplow: the Opus 5.6 original on the left, Motion SDK on the right" src="./assets/benchmarks/snowplow.jpg">
<img alt="Abrams tank: the Opus 5.6 original on the left, Motion SDK on the right" src="./assets/benchmarks/tank.jpg">
<img alt="Live city: the Opus 5.6 original on the left, Motion SDK on the right" src="./assets/benchmarks/live-city.jpg">
<img alt="Desert gas station: the Opus 5.6 original on the left, Motion SDK on the right" width="480" src="./assets/benchmarks/gas-station.jpg">

How to read these numbers:

- **Tokens** are the committed scene, counted with cl100k. The originals didn't publish their Three.js source, so there's no token count to put next to ours yet.
- **Render times** are full 1080p MP4 exports on a CPU-only machine (Mesa llvmpipe, 8 shared cores). They compare our runs with each other, not with a real GPU. A browser benchmark against Three.js on identical scenes is [planned](benchmarks/README.md).
- **Fidelity** is judged by eye. We're close on composition, lighting and motion, and still behind on modelling detail. Each scene's notes in [examples/benchmarks](examples/benchmarks) list where it falls short.

## Quickstart

You need Rust (`rustup`) and any GPU, or a software Vulkan driver like Mesa lavapipe.

```bash
git clone https://github.com/brainfish-ai/motion && cd motion
cargo install --locked --path crates/motion-sdk-cli
motion-sdk render examples/viral-x-loop.json --export x_square   # MP4, seam-checked loop
```

Write your own scene, check it and render one frame:

```bash
echo '{"nodes":{"knot":{"mesh":{"geometry":{"torus_knot":{}},"material":"preset:neon"}}}}' > hello.json
motion-sdk validate hello.json --final
motion-sdk render hello.json --t 0 -o hello.png
```

Then give your agent the skills:

```bash
npx skills@latest add brainfish-ai/motion
```

In the browser, the loader picks WebGPU and fetches the WebGL2 fallback only when it's needed:

```bash
npm install
npm run build:wasm   # wasm-bindgen + wasm-opt; fetches pinned tools on first run
npm run dev          # playground at http://localhost:5173
```

```ts
import { createPlayer } from "@motion-sdk/core"

const player = await createPlayer(canvas, scene) // a scene object or JSON text
player.patch({ op: "replace", path: "/nodes/orb/transform/position", value: [0, 1, 0] })
```

`@motion-sdk/core` isn't on npm yet. Scenes with `prefabs`, `repeat` or glTF models load the lazily fetched authoring bundle; `motion-sdk expand` turns them into plain scenes for the lean player.

## Example

Every scene is one JSON document. You don't need to learn to write it. Your agents will, and the skills, the [JSON Schema](schema/scene.schema.json) and errors that come with fixes make them good at it.

```json
{
  "camera": { "position": [0, 1.2, 7], "move": { "preset": "orbit", "easing": "linear" } },
  "lighting": { "rig": "neon_rim" },
  "post": { "bloom": 1.2 },
  "materials": { "glow": { "preset": "neon", "color": "#ff2ec4" } },
  "nodes": {
    "knot": { "mesh": { "geometry": { "torus_knot": {} }, "material": "glow" } },
    "orbiters": {
      "mesh": {
        "geometry": { "sphere": { "radius": 0.18 } },
        "material": "preset:chrome",
        "instances": { "ring": { "count": 24, "radius": 2.6 } }
      }
    },
    "hook": {
      "transform": { "position": [0, -2.3, 1] },
      "text": { "content": "Made by an agent", "font": "display_black", "animate_in": { "preset": "pop_in" } }
    }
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
      }
    }
  },
  "exports": {
    "square": { "preset": "x_1x1", "captions": [{ "start": 0, "end": 3, "text": "One prompt." }] },
    "story": { "preset": "tiktok" },
    "slide": { "preset": "slide_16x9" }
  }
}
```

### Stream it

Agents send the scene as [RFC 6902](https://www.rfc-editor.org/rfc/rfc6902) patches, one small step at a time. Every committed patch leaves a renderable scene, so viewers see it build up while the agent is still writing. A patch that would break the scene is rejected with a fix, and the last good scene stays on screen.

```rust
use motion_sdk_spec::{Dirty, SceneStream};

let mut stream = SceneStream::new();

// Uses a material that doesn't exist yet: accepted, with a warning.
let step = stream
    .apply_str(r#"{"op":"add","path":"/nodes/knot","value":{"mesh":{"geometry":{"torus_knot":{}},"material":"glow"}}}"#)
    .unwrap();
assert_eq!(step.report.warnings().count(), 1);

stream
    .apply_str(r#"{"op":"add","path":"/materials/glow","value":{"preset":"neon"}}"#)
    .unwrap();

// The change set tells the renderer what to update: here, one transform.
let step = stream
    .apply_str(r#"{"op":"replace","path":"/nodes/knot/transform/position","value":[0,1,0]}"#)
    .unwrap();
assert_eq!(step.changes.dirty, Dirty::TRANSFORM);

// Done: strict validation passes.
assert!(stream.finalize().is_clean());
```

### Fix it

Validation returns structured issues with a JSON Pointer `path` and a `suggested_fix`, often a patch the agent can apply as is:

```rust
use motion_sdk_spec::{validate_str, Mode};

let result = validate_str(
    r#"{"nodes":{"orb":{"transform":{"postion":[0,1,0]}}}}"#,
    Mode::Final,
);
let issue = &result.report.issues[0];
assert_eq!(issue.path, "/nodes/orb/transform/postion");
assert!(issue.suggested_fix.contains("did you mean `position`"));
```

```json
{
  "severity": "error",
  "code": "unknown_field",
  "path": "/nodes/orb/transform/postion",
  "message": "unknown field `postion`, expected one of `position`, `rotation`, `scale`",
  "suggested_fix": "did you mean `position`? rename the key: {\"op\":\"move\",\"from\":\"/nodes/orb/transform/postion\",\"path\":\"/nodes/orb/transform/position\"}"
}
```

The validator also catches dangling references, out-of-range values, hierarchy cycles, unsorted keyframes, wrong value types, unreachable states, loops that visibly jump, and export limits such as odd video sizes or X's duration cap.

More in [`examples/`](examples): a [viral X loop](examples/viral-x-loop.json), an [interactive state machine](examples/interactive-state-machine.json), a [slide hero](examples/slide-hero.json), a [rigged octopus](examples/rig-octopus.json) and the [benchmark scenes](examples/benchmarks).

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

The [`skills/`](skills) folder holds [Agent Skills](https://docs.anthropic.com/en/docs/agents-and-tools/agent-skills) that teach an agent to use Motion SDK. Install them all with `npx skills@latest add brainfish-ai/motion`, or point your agent at a `SKILL.md`.

- [`motion-sdk`](skills/motion-sdk/SKILL.md): write, stream and fix scenes. Start here.
- [`motion-sdk-scene-authoring`](skills/motion-sdk-scene-authoring/SKILL.md): write a scene from a brief, block it out and check it.
- [`motion-sdk-camera`](skills/motion-sdk-camera/SKILL.md): framing, lenses, move presets and edits with shots.
- [`motion-sdk-look-dev`](skills/motion-sdk-look-dev/SKILL.md): materials, light rigs, sky, fog, water and post.
- [`motion-sdk-motion`](skills/motion-sdk-motion/SKILL.md): tracks, easing, springs, loops, paths and state machines.
- [`motion-sdk-particles-fx`](skills/motion-sdk-particles-fx/SKILL.md): particles, physics and shatter.
- [`motion-sdk-motion-graphics`](skills/motion-sdk-motion-graphics/SKILL.md): flat 2D title cards, kinetic type and slides.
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

Done: the spec, the renderer, the browser engine, headless export, authoring (prefabs, paths, shots), surfaces (sky, terrain, scatter), textures, post FX, glTF, particles, water, node lights, skeletal animation and smooth curves.

Next: physics, simulated water, cascaded shadows, shot transitions, 3D and kinetic text, audio beat sync, 2D motion graphics (gradients, shapes, dynamic text, masks), the typed TypeScript API and React bindings, an MCP server, and the browser benchmark against Three.js.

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

See [AGENTS.md](AGENTS.md) for principles and rules.
