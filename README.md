# Motion SDK

A library of motion for agents to build and drive the next generation of 3D and animated interfaces.

Scenes, materials, light rigs, camera moves, keyframes, springs, particles, text and interactive state machines live in one declarative JSON spec. Agents write it, or stream it as small JSON patches, and a lean Rust renderer built on wgpu draws it the same way every time: live in the browser on WebGPU (WebGL2 fallback), or headless to PNG, MP4 and GIF for X posts and slide decks.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/motion-dark.svg">
  <img alt="An agent streams JSON patches into Motion SDK, which validates and renders them to a website embed, an X video or GIF, and a slide deck." src="./assets/motion-light.svg">
</picture>

**[Read the docs](https://motion-sdk.dev/docs)** (coming soon)

## Install

Motion SDK is pre-alpha. The spec (types, JSON Schema, validation, patch streaming), the native renderer, the browser engine and headless export are in; the typed TypeScript API, React bindings and the MCP server come next ([roadmap](#roadmap)).

Export a scene headless from source (any GPU, or a software Vulkan driver such as Mesa lavapipe):

```bash
cargo run --release -p motion-sdk-cli -- render examples/viral-x-loop.json --export x_square   # MP4, seam-checked loop
cargo run --release -p motion-sdk-cli -- render examples/viral-x-loop.json --export gif        # looping GIF
cargo run --release -p motion-sdk-cli -- render examples/viral-x-loop.json --preset tiktok -o reel.mp4
cargo run --release -p motion-sdk-cli -- render examples/slide-hero.json --export poster -o poster.png
cargo run --release -p motion-sdk-cli -- validate examples/slide-hero.json --final
```

Use the spec crate from Rust:

```toml
[dependencies]
motion-sdk-spec = { git = "https://github.com/brainfish-ai/motion" }
```

Run it in the browser (WebGPU, with a lazily loaded WebGL2 fallback):

```bash
npm install
npm run build:wasm   # wasm-bindgen + wasm-opt; fetches pinned tools on first run
npm run dev          # playground at http://localhost:5173
```

```ts
import { createPlayer } from "@motion-sdk/core";

const player = await createPlayer(canvas, scene); // scene object or JSON text
player.patch({ op: "replace", path: "/nodes/orb/transform/position", value: [0, 1, 0] });
```

The default WebGPU bundle is the lean player: plain scenes only. Scenes with `prefabs`, `repeat` or glTF `model` geometry load the lazily fetched authoring bundle instead (prefab expansion, glTF import and full validation with JSON Pointer paths). `createPlayer` picks it from the scene, or pass `{ authoring: true }` when you will stream templated patches or models later, as the playground does. To ship a templated scene on the lean player, expand it first:

```bash
cargo run --release -p motion-sdk-cli -- expand scene.json -o scene.player.json
```

`@motion-sdk/core` and `@motion-sdk/react` are not on npm yet.

Then give your agent the Motion SDK skill:

```bash
npx skills@latest add brainfish-ai/motion --skill motion-sdk
```

## Example

Every scene is one JSON document. Everything is optional, so `{}` is already a valid scene.

Don't worry, you don't need to learn how to write this. Your agents will. The [skill](skills/motion-sdk/SKILL.md), the [JSON Schema](schema/scene.schema.json) and validation errors that come with fixes make them good at it.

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

More in [`examples/`](examples): a [viral X loop](examples/viral-x-loop.json), an [interactive state machine](examples/interactive-state-machine.json) and a [slide hero](examples/slide-hero.json).

## What's in the spec

- **Nodes** in an id-keyed map with `parent` links: meshes (10 procedural geometries), 3D text with entrance animations, seeded particles (cones, drag, glowing sparks, motion streaks, and trails that stay where they were born behind a moving emitter), and groups.
- **Instancing**: `mesh.instances` (`list`, `grid`, `ring`, `scatter`) draws any number of copies in one draw call.
- **Materials**: PBR with 12 presets (`chrome`, `glass`, `neon`, `holographic`, ...), overridable field by field. Image textures (`textures` plus a material `map` or `emissive_map` with `repeat`, `offset` and `rotation`) cover logos, signs, screens and posters. Water (`material.water`) adds rolling waves and a planar reflection of the scene.
- **Lighting**: 7 rigs (`studio_soft`, `neon_rim`, `golden_hour`, ...), custom lights (point and spot lights can ride on a node: headlights, beacons), fog that scatters light into beams, environment and post effects.
- **Camera**: perspective or orthographic, with 8 move presets (`orbit`, `dolly_zoom`, `reveal_spin`, ...).
- **Timeline**: keyframe tracks with 21 easings, spring presets, custom springs, cubic-bezier and steps; loop, once or ping-pong.
- **State machines**: states that play or scroll-scrub clips and pin values; hover, click, scroll, in-view, timer, clip-end, key and custom triggers; spring transitions.
- **Exports**: MP4 (H.264), GIF and PNG sequences headless. Presets for X (`x_16x9`, `x_1x1`, `x_9x16`, `x_gif`, `x_image`), LinkedIn, Instagram Reels, TikTok and slides (`slide_16x9`, `slide_4x3`, `slide_still`), plus web embeds. Captions are burned in inside each platform's safe area, loops are verified seamless, and motion blur is optional.
- **Determinism**: a scene `seed`, a portable PRNG and fixed-iteration math, so the same spec gives the same pixels.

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

1. **Spec** (done): types, JSON Schema, validation with fixes, patch streaming, examples.
2. **Renderer core** (done): deterministic scene graph and timeline evaluation, wgpu PBR renderer (light rigs, material presets, procedural environments, soft shadows, bloom, tone mapping, MSAA), instancing and batching, frustum culling, text and particles, native headless PNG, golden-image tests and benchmarks.
3. **Web** (done): wasm engine on WebGPU with a lazily loaded WebGL2 fallback, one wasm call per frame (batched patches and input), pointer hover/click into state machines, the `@motion-sdk/core` loader, a playground that streams examples patch by patch, bundle-size budgets and Playwright smoke tests.
4. **Headless export** (this milestone): MP4 (built-in OpenH264, or ffmpeg), GIF and PNG sequences from the `motion-sdk` CLI; deterministic frame stepping, social presets with safe areas, burned-in captions, seamless-loop verification, motion blur, golden frame tests and a CI export job.
5. **State machine runtime**: pointer, scroll and keyboard input in the browser.
6. **`@motion-sdk/core` and `@motion-sdk/react`**, then Vue, Svelte, Solid and web components. `@motion-sdk/core` adds a typed TypeScript authoring API (`defineScene`, `createSpring`, `createOrbit`, `defineStateMachine`, ...) that compiles down to the JSON spec. The JSON patch spec stays the engine's format for streaming, live agent UIs, validation and determinism; the `motion-sdk` skill will teach the typed API first and the JSON spec for live and streaming use.
7. **Agents**: Vercel AI SDK tools, `@motion-sdk/mcp`, and a self-review render tool that returns key frames.
8. **Benchmarks** against Three.js on identical scenes ([plan](benchmarks/README.md)).
9. **Polished demo**: one prompt to an X clip, a hero section and a slide.

## Repository

| Path | What |
| --- | --- |
| `crates/motion-sdk-spec` | The spec: types, schema, validation, patches |
| `crates/motion-sdk-core` | Scene graph, deterministic timeline, camera moves, state machine runtime |
| `crates/motion-sdk-render` | wgpu renderer: PBR, shadows, text, particles, post, headless PNG |
| `crates/motion-sdk-wasm` | Browser engine (wasm-bindgen): canvas surface, per-frame API, input |
| `crates/motion-sdk-export` | Headless export: frame stepping, motion blur, captions, MP4/GIF/PNG sequences, loop checks |
| `crates/motion-sdk-cli` | `motion-sdk` CLI: `render` (MP4, GIF, PNG sequence, PNG) and `validate` |
| `packages/core` | `@motion-sdk/core`: loader (backend detection, input, patch batching) |
| `apps/playground` | Vite playground and Playwright smoke tests |
| `schema/` | Generated JSON Schemas for scenes, patches and reports |
| `examples/` | Example scenes, validated in CI |
| `skills/motion-sdk` | The agent skill |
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
npm run size                     # bundle sizes vs size-budget.json
npm run build && npm run test:e2e  # Playwright, headless Chrome (WebGPU on SwiftShader + WebGL2)
```

Building the export crate compiles OpenH264 from source: it needs a C++ compiler, and `nasm` (optional) for its x86 assembly.

GPU tests skip when no adapter exists; set `MOTION_SDK_REQUIRE_GPU=1` (CI does, on Mesa lavapipe) to make that a failure.

See [AGENTS.md](AGENTS.md) for principles and rules.
