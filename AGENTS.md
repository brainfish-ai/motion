# motion-sdk

Motion SDK is a Rust library of motion for agents: a declarative 3D scene, timeline and state-machine spec that agents write (or stream as small JSON patches), rendered deterministically by a lean wgpu renderer in the browser (WebGPU, WebGL2 fallback) and headless (PNG, MP4, GIF). It is an agent-native alternative to Three.js, not a port of it.

## How it fits together

- **Spec** (`crates/motion-sdk-spec`): the JSON document agents write. Scene, nodes, materials and light rigs, camera moves, timeline with easing and springs, state machines, export presets, JSON Schema, validation with suggested fixes, and RFC 6902 patch streaming. Implemented.
- **Core** (`crates/motion-sdk-core`): flat scene graph, allocation-free timeline evaluation at any time `t`, camera moves and the state machine runtime. The `rig` feature (authoring, WebGL2, native and verify builds; not the lean player) solves `ik` chains (two-bone with bend/pole/soft/mix, FABRIK for longer ones) and `constrain` lists (attach, aim, limit) on the composed world matrices after every evaluation; `plant` windows and `ground` are applied when the scene expands. Implemented.
- **Render** (`crates/motion-sdk-render`): the wgpu renderer. WebGL2-compatible limits (uniform material table, no storage buffers); one instanced draw per unique geometry; CPU frustum culling; transparent sorting; incremental updates from patch `ChangeSet`s; PCF shadows, procedural environments, bloom, tone mapping, MSAA; text from a glyph atlas over bundled OFL fonts; closed-form particles. Runs natively (headless) and in the browser (canvas surface, fonts loaded on demand without the `embedded-fonts` feature).
- **Wasm** (`crates/motion-sdk-wasm`): the browser engine. One `frame(t, w, h, inputs, messages)` call per animation frame: pointer/scroll records come through a shared `Float32Array`, patches and key/event inputs as an NDJSON batch. Hover/click are picked against interactive meshes and bubble to ancestors. Two bundles from `scripts/build-wasm.sh`: WebGPU (default) and a WebGL2 fallback the loader fetches only when WebGPU is unavailable. Input and message handling is platform independent and tested natively. Hosts that move nodes every frame (games, physics, drag handles) use **runtime overrides** instead of patches: `node_index(id)`, a shared override buffer of `[node, px, py, pz, rx, ry, rz, sx, sy, sz]` records (`apply_overrides(n)`) and `set_camera(...)`. Overrides win over the timeline, state machines and paths, never touch the document, and are cleared on structural changes. `Player.setTransforms`, `Player.setCamera` and the `onFrame` option wrap them.
- **Web loader** (`packages/core`, `@motion-sdk/core`): backend detection, canvas sizing, input, font loading, patch batching. **Playground** (`apps/playground`): examples, patch streaming, frame stats, Playwright smoke tests.
- **TypeScript SDK** (`packages/scene`, `@motion-sdk/scene`): scene types generated from `schema/` by `scripts/gen-types.mjs` (`npm run gen:types`; CI fails when stale), identity-style helpers (`defineScene`, `mesh`, `track`/`key` typed by property, `spring`, path-checked `patch.*`). `validate()` in `@motion-sdk/core/validate` runs the engine validator from the authoring wasm in Node or the browser. Typed examples live in `examples/ts/`. The JSON patch spec remains the engine's format (streaming, live agent UIs, validation, determinism); skills teach typed TS first and JSON for live and streaming use.
- **Export** (`crates/motion-sdk-export`): headless export. Deterministic frame stepping at the export fps, linear-light motion blur, captions burned in inside preset safe areas, MP4 (own fast-start muxer; built-in OpenH264 or an `ffmpeg` binary on PATH), GIF (global palette, dithering, frame-difference transparency) and PNG sequences, seamless-loop verification. Implemented.
- **CLI** (`crates/motion-sdk-cli`, binary `motion-sdk`): `render scene.json --export <name>` (MP4, GIF, PNG sequence), `render --t 1.5 -o out.png` (one frame), `validate`, `verify scene.json checks.json` and `verify scene.json --trace`.
- **Verify** (`crates/motion-sdk-verify`): checks a scene against expected motion (MoVer-style predicates: moves, position, rotates, scales, visible/hidden, fades, appears before, before, overlaps, side of, stays in frame, color, and the rig checks planted, reaches and attached in canvas pixels) by sampling the evaluated timeline natively, without a GPU, and returns failures with expected versus actual, the time window and a fix hint. Native only: it never enters the browser bundles. The checks and report types live in `schema/checks.schema.json` and `schema/verify-report.schema.json` (`UPDATE_SCHEMA=1 cargo test -p motion-sdk-verify --test schema && npm run gen:types`); TS builders `checks`/`expect` are in `@motion-sdk/scene` and the Node runner `verify()` in `@motion-sdk/scene/verify`. `motion-sdk verify scene.json --trace [--nodes a,b]` prints the sampled timeline (`schema/trace.schema.json`, `TraceData`); `custom(name, (trace) => ...)` checks run in Node against it inside `verify()` and report `custom_check_failed`/`custom_check_error`. `examples/verify/` is its benchmark (wrong scenes must fail with the listed codes); `examples/verify/custom/` holds the custom-check briefs with committed traces (`UPDATE_TRACE=1 cargo test -p motion-sdk-verify --test trace`).
- **Agents** get the `motion-sdk` skill (`skills/motion-sdk`), AI SDK tools and an MCP server (`@motion-sdk/mcp`, planned), and a self-review render tool that returns key frames.

## Principles

- **Valid at every step.** Every field has a default, so `{}` renders. A streamed scene is renderable after every patch.
- **Errors an agent can act on.** Every issue has a JSON Pointer `path`, a `message` and a concrete `suggested_fix`, often a ready-made patch.
- **Deterministic.** Same spec, same seed, same pixels. No wall clock, no unseeded randomness, fixed-iteration math.
- **Fast by construction.** Stable ids so patches update GPU state incrementally, instancing in the spec, no per-frame allocation. We benchmark against Three.js on identical scenes (`benchmarks/`).
- **Beautiful by default.** Presets for materials, light rigs, camera moves, easing, particles and text are tuned so the default output already looks good.
- **Small, predictable shapes** so a model writes them correctly in few tokens: id-keyed maps, single-key variants (`{"sphere": {}}`), snake_case names.

## Rules

- `cargo fmt --all`, `cargo clippy --workspace --all-targets -- -D warnings` and `cargo test --workspace` must pass. CI runs all three.
- After changing spec types, regenerate the schema and the TypeScript types: `UPDATE_SCHEMA=1 cargo test -p motion-sdk-spec schema && npm run gen:types`, and commit `schema/` and `packages/scene/src/generated.ts`.
- Rendering changes must keep the golden images within tolerance (`crates/motion-sdk-render/tests/golden.rs`); regenerate with `UPDATE_GOLDEN=1` only for intentional visual changes and look at the result.
- Export changes must keep the viral loop's frame signatures within tolerance (`crates/motion-sdk-export/tests/golden.rs`, `UPDATE_GOLDEN=1` to regenerate) and the CI export job's loop seamless.
- Don't link GPL or patent-encumbered encoders by default: OpenH264 stays behind the `openh264` feature and ffmpeg is only ever run as an external binary.
- The per-frame CPU path must stay allocation-free (`tests/no_alloc.rs`).
- GPU integration tests get their renderer from `tests/common.rs` (`common::renderer`), which shares one device per test binary (`Gpu::shared`). Don't call `Renderer::new` per test: parallel device creation segfaults Mesa lavapipe in CI.
- Shaders must pass both naga and Chrome's Tint (WebGPU uniformity rules): the Playwright smoke test fails on any WebGPU validation message. Keep every bundle under its cap in `size-limit.json` (CI fails over it) and work toward the targets in `size-budget.json` (`npm run size`). When a bundle shrinks, lower its cap.
- Every example in `examples/` must validate with zero issues and stream patch by patch (`crates/motion-sdk-spec/tests/examples.rs`).
- New validation rules come with a `suggested_fix` and a test.
- **Discuss first** before renaming or reshaping a public spec field, adding a dependency to `motion-sdk-spec`, or changing a principle.
- **Commits** are small, conventional, with a lowercase subject. Each commit builds and passes tests.
- Comments are rare: explain why, not what.

## Skills

- `skills/` ships to people using Motion SDK with their agents: `skills/motion-sdk` is the overview, and `skills/motion-sdk-*` are focused skills (camera, look-dev, motion, FX, 2D, export, debugging, recreating a reference). `skills.sh.json` points `npx skills add brainfish-ai/motion` at the folder.
- Every ```json block in a focused skill must be a complete scene that validates clean (`tests/skills.rs`); use ```jsonc for fragments or broken examples. Link docs pages by their GitHub path under `apps/docs/content/docs/`.
