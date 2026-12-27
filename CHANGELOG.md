# Changelog

Notable changes to Motion SDK. Versions follow semver; while we are on 0.x, a change to how existing scenes look is a minor release.

## [0.10.0] - 2026-12-28

`@motion-sdk/scene` and `@motion-sdk/core` 0.10.0 on npm (plus `@motion-sdk/shader` 0.10.0 and the private `@motion-sdk/mesh-gen` 0.10.0 in the workspace). A minor release for cinema realism in the Film path tracer: a physical sky, procedural surface detail, volumetric fog and puffs, underwater optics, a film look grade and a sharper denoiser, on both the GPU and CPU paths. Path-traced renders of existing scenes look different; raster renders do not change. The tracer is still native only, in CLI builds with `--features path-trace`: the browser bundles do not include it, there are no new spec fields, and no `size-limit.json` or `size-budget.json` cap was raised.

### Added: cinema realism in the Film path tracer (#283)

- **Physical sky:** analytical Rayleigh and Mie scattering, plus an energy-conserving sun disc with limb darkening and a soft edge. When a sky has no `sun`, the first directional light drives the disc, halo and sun scattering without being counted twice. Sky `clouds` now render too.
- **Procedural surfaces:** a baked 64^3 periodic 3D noise volume drives world-space microstructure (normal bump, roughness and albedo variation) for rock, sand, wet beach, metal, ceramic, panel, coral, kelp and water. Existing presets, `surface` patterns, `water` and the stone and water finishes map onto the rock, metal, ceramic, panel and water modes. Sand, wet beach, coral and kelp are set from Rust with `FilmSurfaceKind`.
- **Volumetric fog:** `fog.height`, `fog.height_falloff` and `fog.anisotropy` now apply in every `path-trace` build instead of only with `print`. Fog density is modulated by 3D noise and marched to 120 units in 24 steps (was 42 units in 14).
- **`FilmPuff` participating media:** ellipsoids of dust, mist or plume with Henyey-Greenstein scattering, noise erosion, optional emission and chord self-shadowing. They work without global fog.
- **`FilmUnderwater` optics:** RGB Beer-Lambert absorption by depth, refraction through Snell's window with total internal reflection, and projected animated caustics.
- **`FilmGrade` look:** HDR bloom and red halation before tone mapping, then contrast, lift and gain, split toning, saturation, vignette and deterministic grain. Off by default; `FilmGrade::cinema()` is a preset tuned for AgX.
- **Denoiser:** the built-in A-Trous filter is also guided by depth and per-pixel variance, for cleaner silhouettes and less blur where the image has already converged. No extra GPU buffers.
- **Rust API only for now:** `FilmPuff`, `FilmUnderwater` and `FilmGrade` have no scene JSON fields or CLI flags yet. `crates/motion-sdk-render/examples/film_v2_proof.rs` shows the sky, surfaces, puffs, grade and denoiser together.

## 0.9.0 (2026-12-27)

`@motion-sdk/scene` and `@motion-sdk/core` 0.9.0 on npm (plus `@motion-sdk/shader` 0.9.0 and the private `@motion-sdk/mesh-gen` 0.9.0 in the workspace). A minor release for film-quality stills and frames: a cross-platform GPU path tracer with macro depth of field, refractive glass, weathered metals and volumetric fog, a deterministic CPU fallback, and a denoiser that needs nothing installed. The new renderer is native only, in CLI builds with `--features path-trace`: there are no spec changes, the browser bundles do not include it, and no `size-limit.json` or `size-budget.json` cap was raised.

### Added: cross-platform GPU path tracer and denoiser (#280)

- **GPU path tracer:** a portable WGSL compute shader (`path_trace_film.wgsl`) on `wgpu`, for Metal, Vulkan and DX12. It walks the stackless PLOC BVH from `motion-sdk-accel` and needs no ray-query extension. Samples accumulate progressively from a fixed seed.
- **Camera:** thin-lens depth of field with 7-blade iris bokeh for macro shots (`--pt-aperture`, `--pt-focus-distance`; focus defaults to the camera target).
- **Materials:** GGX metals with brushed grain and weathering, clearcoat, sheen, and dielectric glass with Fresnel reflection, refraction, total internal reflection and tinted absorption. Existing presets such as `brushed_metal`, `gold`, `weathered_paint` and `glass` map onto them. Texture maps are not sampled yet.
- **Light and atmosphere:** directional, point and spot lights, an analytical sky with a sun disc and haze, and volumetric height fog with light shafts (`--pt-volumetrics`, `--pt-fog-density`).
- **Tone mapping:** AgX (default), ACES or neutral, with exposure in stops (`--pt-tone-mapping`, `--pt-exposure`).
- **CPU fallback:** the same integrator in Rust, with rows on every core and pixels that do not depend on the thread count. For single stills, `--pt-device auto` uses it when there is no GPU adapter, and `gpu` or `cpu` forces one. Multi-frame exports still need an adapter.
- **Denoiser:** a pure-Rust edge-stopping A-Trous wavelet filter guided by albedo and normal buffers, on by default. With `--pt-denoiser auto`, Intel Open Image Denoise is used instead when its `oidnDenoise` program is on `PATH` or named by `MOTION_OIDN_PATH`; it is never bundled or linked.
- **CLI:** `motion-sdk render scene.json --render-mode pathtrace -o still.png` (or `--path-trace`). Every `--pt-*` flag is listed in `apps/docs/content/docs/reference/cli.mdx`.
- **TypeScript (`@motion-sdk/core/path-trace`):** `PathTraceOptions` gains `renderMode`, `denoise`, `denoiser`, `aperture`, `focusDistance`, `volumetrics`, `fogDensity`, `exposure`, `toneMapping`, `device` and `binary`. In Node, the new `renderPathTracedNativePng` runs a `motion-sdk` binary built with `--features path-trace`, and `renderPathTracedPng` tries it when one of these options is set. If that fails, it falls back to the wasm tracer, which ignores them, unless `device` is `"gpu"` or `binary` is set. `buildPathTraceCliArgs` returns the matching CLI arguments.
- **Example and credits:** `examples/ts/path-trace-showcase.ts`. The techniques adapted from the MIT-licensed `mechanical-evolution` project are credited in `THIRD_PARTY.md`.

### Fixed: native path-trace builds (#280)

- **`--features path-trace` builds** of the CLI and export crates compile. In 0.8.1 they called a renderer method that did not exist. `--path-trace` now runs the new tracer.
- **Emissive materials** in the earlier GPU path tracer are read from the right offset in the material buffer.

## 0.8.1 (2026-12-25)

`@motion-sdk/scene` and `@motion-sdk/core` 0.8.1 on npm (plus `@motion-sdk/shader` 0.8.1 and the private `@motion-sdk/mesh-gen` 0.8.1 in the workspace). A patch release: clipped SVG groups and 2D shapes stay clipped when they are batched, and the opt-in `path-trace` bundle is 88.8 kB smaller. There are no spec or API changes, and no `size-limit.json` or `size-budget.json` cap was raised.

### Fixed: clip regions on batched 2D shapes (#278)

- **Clipped groups stay clipped:** an SVG group with a `clip-path`, or any node `clip`, drew its art outside the region once it held 16 or more static 2D shapes sharing a material (8 or more elements when each has a fill and a stroke). The clip region is now part of the batch key and goes out with the merged draw.
- **Still one draw call per region:** shapes in different clip regions batch apart, and each region is read from its node every frame, so animated clip nodes are tracked.
- **Tests:** `crates/motion-sdk-render/tests/batching.rs` covers fill-only and fill-and-stroke SVG groups, and separate animated clip regions that share a material.

### Changed: smaller `path-trace` bundle and Rust 1.101 lints (#277)

- **`path-trace` wasm:** `motion-sdk-spec` now compiles with `opt-level = "z"` in this build, while the tracer stays at `opt-level = 3`. On Rust 1.101 the bundle shrinks from 425.8 kB to 337.0 kB brotli (-88.8 kB), and its cap in `size-limit.json` drops from 425 kB to 345 kB. `apps/docs/content/docs/features/path-tracing.mdx` has the new size.
- **Clippy:** all 6 `clippy::unnecessary_lazy_evaluations` findings from Rust 1.101 are cleared, with no behaviour change.

### Fixed: release tarball check (#270)

- **`.github/workflows/release.yml`** lists the `@motion-sdk/core` tarball once and searches the captured listing, so `grep` exiting early under `pipefail` can no longer fail the release build.

## 0.8.0 (2026-12-21)

`@motion-sdk/scene` and `@motion-sdk/core` 0.8.0 on npm (plus `@motion-sdk/shader` 0.8.0 and the private `@motion-sdk/mesh-gen` 0.8.0 in the workspace). A minor release for product renders and agents writing TypeScript: a one-call product studio with procedural brushed-metal and stone detail, a generated `@motion-sdk/scene/llms.txt` agent reference, CPU path-traced stills from `@motion-sdk/core/path-trace` with no GPU or Rust toolchain, and screen-space ambient occlusion and contact shadows (`post.ao`) in every WebGL2 bundle with cleaner occlusion everywhere. The new `path-trace` bundle is opt-in under its own cap, the WebGL2 bundles grow by about 3 to 4 kB brotli for AO and stay under their caps, the WebGPU bundles other than print are unchanged, and no `size-limit.json` or `size-budget.json` cap was raised. Scenes that use `post.ao` look slightly different: the striping and floor speckle are gone.

### Added: product studio kit, procedural surface detail and an agent reference (#266)

- **`studioScene(scene, { tone, size })`** in `@motion-sdk/scene/kits` wraps a scene in a product studio; the scene's own camera, lights, materials, nodes and post fields always win. A seamless cyclorama curves the floor into the wall through a round cove, so there is no horizon line, and it is a watertight shell that `motion-sdk check` reports clean. A warm shadow-casting key, a cool fill, a rim and a wall wash are compensated for spot falloff, so the subject gets the same light at any `size`. A long-lens camera, studio reflections and AgX with a calibrated per-tone exposure keep white paper below clipping across the `white`, `grey`, `charcoal` and `black` tones (`color` overrides the backdrop); `print: true` adds contact shadows and soft penumbras. On 960×720 test renders clipped pixels drop from 13.10% (a floor plane with the default rig) to 0.01%, and the floor/wall join is close to seamless.
- **Studio pieces:** `studio()` returns the stage (camera, environment, lighting, post, materials and the backdrop node), `cyclorama()` the backdrop polygon and `cycloramaNode()` a ready node that receives shadows and casts none. Everything uses fields every build accepts.
- **Procedural surface detail (`@motion-sdk/scene/model`):** `detailMaps(kind)` builds seamless colour, normal and roughness tiles from one relief, and `detailMaterial(kind, { id, color })` returns them with a material that maps all three and a finish tuned for the kind. New kinds: `brushed` (fine grooves along u, for brushed or anodised metal) and `stone` (mottling, small round pits and pale flecks, for limestone or concrete). No image files; the existing `weave`, `pores`, `flake` and `grain` tiles are byte-identical, pinned by hashes in the tests.
- **Example:** `examples/ts/studio-product.ts` (`examples/studio-product.json`), a brushed-metal bottle on an engraved stone plinth in the white studio.
- **`@motion-sdk/scene/llms.txt`:** a compact agent reference of about 35 kB shipped in the package. The guide (`scripts/llms-scene.md`) covers the validate, self-check and render workflow, rules that pass validation the first time, which `post` and `shadows` fields need which build, the studio kit and `detailMaterial`, and every validator range as machine-readable JSON; the API section lists every export of `@motion-sdk/scene`, `/model` and `/kits` with its signature and first doc sentence. `npm run gen:llms` writes it and CI fails when it is stale. `packages/scene/test/llms.test.ts` runs its snippets and checks its lists against the types, and `crates/motion-sdk-spec/tests/agent_reference.rs` probes every listed range and build gate against the validator.
- **Fixed:** `needsPrint` now picks the print bundle for scenes with `post.ao` or `lighting.shadows.light_size`. Before, the browser loaded a bundle that silently dropped them.
- **Skills and docs:** `motion-sdk-product-showcase` and `motion-sdk-modelling` cover the studio and `detailMaterial`; the modelling and llms.txt docs pages are updated. No wasm bundle changed; no cap raised.

### Added: path-traced stills from TypeScript (`@motion-sdk/core/path-trace`, #267)

- **`renderPathTraced(scene, options)` and `renderPathTracedPng(scene, options)`:** path-trace a scene on the CPU in Node or the browser, with no GPU and no Rust toolchain, and get sRGB RGBA8 pixels or PNG bytes. Options: `width`, `height` (default: the scene canvas), `samples` (16), `bounces` (4), `time` (0), a partial `camera` override (`position`, `target`, `fov`) and `wasm` (where to load the bundle from). Invalid scenes reject with the validator's issues. Docs: `apps/docs/content/docs/features/path-tracing.mdx`.
- **Same integrator as the GPU path tracer:** `path_trace_cpu` in `motion-sdk-render` (feature `path-trace-cpu`) draws the same random numbers as `path_trace.wgsl`; on lavapipe 99.9% of pixels match within 2 levels (`cpu_matches_gpu`). Deterministic on every machine; rows run on every core natively and in order on wasm32, with identical pixels either way.
- **Opt-in, lazy-loaded bundle:** a new `path-trace` wasm bundle from its own crate (`motion-sdk-path-trace-wasm`), 419 kB brotli at `opt-level 3` and `wasm-opt -O3` for speed, fetched in browsers or read from disk in Node on first call, with its own 425 kB cap in `size-limit.json`. The loader never imports it; the other bundles were byte-identical when it landed and no existing cap was raised. `release.yml` runs `test:path-trace` and checks the `@motion-sdk/core` tarball ships the bundle.
- **Fixed:** `motion-sdk-accel` BVH builds no longer panic on wasm32 (the upstream build helpers read the wall clock); native trees are byte-identical.
- **Fixed (CPU and GPU path tracers):** `mesh.instances` copies are traced instead of a single copy, and hidden nodes are left out.

### Added: screen-space ambient occlusion and contact shadows on WebGL2 (#268)

- **`post.ao` in every WebGL2 bundle:** GTAO and screen-space contact shadows move from the `print` feature into their own `ao` feature (`print` implies it), built into `webgl`, `webgl-xr`, `webgl-splat`, `webgl-physics`, `webgl-outdoor`, `webgl-motion-blur`, `webgl-fur` and `webgl-controlnet`, so WebGL2 scenes no longer reject `/post/ao` and product and architectural renders get grounded contact occlusion under plinths, feet and bases. `webgl-print` and `webgpu-print` keep it through `print`.
- **Zero cost when off:** a runtime composite marker strips the AO taps from the specialised shader, and no G-buffer is allocated or drawn unless `post.ao` sets `strength` or `contact_shadows` above 0. Omitting `post.ao`, or setting both to 0, renders pixel-identical frames.
- **Fixed: depth-buffer artifacts.** The half-float linear-depth G-buffer quantised into horizontal bands on flat faces and rings on spheres, and bilinear reads blended depth across silhouettes, speckling far floor near the horizon. AO now reads the G-buffer unfiltered, adds two per-pixel depth steps to the horizon bias and never lets the contact-shadow thickness drop below two depth steps. Shader-only, so targets stay half float for mobile WebGL2; contact darkening is unchanged.
- **Tests:** `crates/motion-sdk-render/tests/ao.rs` (contact band at the plinth line, strength 0 byte-identical to no AO, contact shadows alone, patching on and off) and a WebGL2 Playwright test. Goldens unchanged.
- **Sizes:** the WebGL2 bundles grow by about 3 to 4 kB brotli (`webgl` about 942 kB, under its 950 kB cap); the WebGPU bundles other than print are unchanged. No cap in `size-limit.json` or `size-budget.json` raised.

## 0.7.0 (2026-12-20)

`@motion-sdk/scene` and `@motion-sdk/core` 0.7.0 on npm (plus `@motion-sdk/shader` 0.7.0 and the private `@motion-sdk/mesh-gen` 0.7.0 in the workspace). A minor release of native performance and agent tooling: a zero-copy GLB writer and single-pass 4-view studio sheet, a parallel exact-filtered CSG kernel, parallel PLOC BVH builds with stackless GPU traversal, a warm `motion-sdk worker` with a content-addressed scene cache, parallel native loading and export, and a structured self-check (`motion-sdk check`). The Bharatanatyam and Kalaripayattu demos now play pose-locked BVH clips extracted from human dance video, beside a photorealistic human clip. Everything new runs in native builds (CLI, export, verify, MCP) or the docs site: the wasm crate is unchanged, the default browser bundles are unchanged (+0 B), and no `size-limit.json` or `size-budget.json` cap was raised.

### Added: zero-copy GLB writer and single-pass 4-view studio sheet (#260)

- **`motion-sdk glb scene.json`:** writes the evaluated scene as binary glTF (one mesh per geometry and material pair with shared accessors, one node per instance with its world matrix, base color, metalness, roughness and emissive per material). Each Pod vertex and index stream is cast straight into the BIN chunk with `bytemuck`, with no per-vertex serialisation and no `unsafe`; files from 4 MiB up are copied on scoped threads at fixed offsets, so the bytes are identical for any thread count. 7.6x to 16.4x faster than a per-element writer from 1k to 500k triangles, and the output passes the Khronos glTF Validator with no errors or warnings.
- **`motion-sdk studio scene.json`** (render feature `studio`): a 2x2 front / right / top / three-quarter sheet drawn in one GPU pass into one texture with a viewport per quadrant (4x MSAA, `shaders/studio.wgsl`); the three orthographic views share one scale. Without an adapter (or with `--cpu`) a multithreaded software rasteriser draws the same sheet. Both commands take `--bench N` and `--json`; `studio --bench N --compare` times the one-pass, four-pass and software paths.
- **MCP (local):** `studio_preview` returns the sheet as an image and `export_glb` writes the file.
- **Benchmarks:** `cargo bench -p motion-sdk-export --bench glb` and `cargo bench -p motion-sdk-render --bench studio`; golden sheet in `crates/motion-sdk-render/tests/golden/studio-sheet.png`.

### Added: parallel exact-filtered CSG kernel (`motion-sdk-csg`, #261)

- **New crate `motion-sdk-csg`:** watertight mesh booleans (union, difference, intersection) and N-ary batches (`union_all`, `difference_all`, `intersection_all`) in safe Rust (`#![forbid(unsafe_code)]`). Only triangles where the operands' bounds overlap reach a Morton-code BVH. Each topological decision is the sign of an exact-filtered determinant, with Simulation of Simplicity breaking ties, so flush cutters, stacked boxes, tangent cylinders and concentric shells come out closed and two-manifold. Cut triangles are retriangulated locally, and the untouched parts are classified by connectivity.
- **Parallel when it pays:** rayon runs above 512 input triangles, with a separate grain for each loop. Sequential and parallel runs give identical output. wasm32 builds are sequential, depend only on `robust`, and no browser bundle links the crate (+0 B).
- **Benchmarks:** a Criterion suite (`cargo bench -p motion-sdk-csg --bench csg`) and a table report (`cargo run --release -p motion-sdk-csg --example csg_report`). They cover a 32-part procedural CAD suite and dense and coplanar stress meshes of 10k to 100k triangles, including 64-way N-ary union and difference. Every run is compared with a Rust port of the `csg.ts` BSP and checked for watertightness.
- New dependencies: `robust` and `rayon` (both MIT OR Apache-2.0). No `size-limit.json` cap raised.

### Changed: PLOC BVH builds and stackless compute traversal for the path tracer (#262)

- **`motion-sdk-accel`:** a new native crate with parallel PLOC BVH builds (`obvhs`, MIT/Apache-2.0), a compressed 8-wide tree for batched CPU ray queries (closest hit, any-hit occlusion, downward support rays), and a flat stackless layout with escape links that the CPU and WGSL compute shaders walk identically.
- **Path tracer:** builds its BVH with PLOC and traverses it without a per-thread stack, so deep trees can no longer overflow it. The smoke render is unchanged.
- **`GpuRaycaster`** (`motion-sdk-render`, `path-trace`): batched closest-hit and occlusion queries in a compute shader, checked against the CPU walk on lavapipe in CI.
- **Watertight triangle test:** the CPU and both WGSL traversals accept a few roundings of slack on the edge tests, so a ray along an edge shared by two triangles always hits one of them, even when the driver fuses multiply-adds.
- **Faster, better trees:** at 500k triangles the build drops from 780 ms (binned SAH, one thread) to 125 ms (PLOC flat, four threads), and the SAH cost from 1072 to 46. Benchmarks: `cargo bench -p motion-sdk-accel --features baseline --bench bvh`, `cargo bench -p motion-sdk-render --features path-trace --bench bvh_gpu` and `cargo run --release -p motion-sdk-render --features path-trace --example bvh_report`.
- New dependency: `obvhs` (MIT OR Apache-2.0), native only. Browser bundles unchanged (+0 B); no `size-limit.json` cap raised.

### Added: warm `motion-sdk worker` with a content-addressed scene cache (#263)

- **`motion-sdk worker`** (`crates/motion-sdk-worker`): a long-lived process answering newline-delimited JSON-RPC 2.0 on stdio (`hello`, `open`, `patch`, `verify`, `render`, `raycast`, `stats`, `close`, `clear`, `shutdown`). It keeps one wgpu device (CPU-only without an adapter), a renderer per session whose pipelines survive edits, and each session's document, scene, report and evaluator.
- **Content-addressed DAG cache:** each node's blake3 hash covers its own fields and its children's hashes, and procedural geometry is keyed by its parameters, so an edit rehashes only the touched nodes and their ancestors. Triangles and BVHs are built on the first raycast and shared across edits, undos and sessions. Every answer reports `cache_hits`, `cache_misses`, `dirty_nodes`, `elapsed_ms` and per-stage times.
- **Incremental patches:** in native builds, `SceneStream` patches parse and re-serialize only the nodes, materials or sections they touch; a resent document is diffed into a patch. Verify runs on the session's warm evaluator (`motion_sdk_verify::verify_with`) and samples in parallel over time for scenes without state machines or shots. The browser bundles keep the full patch path.
- **`@motion-sdk/mcp`:** `render_still` and `verify_scene` reuse one worker (restarted after a crash or timeout, with a CLI fallback), and the new `patch_scene` tool edits a live session. `MOTION_MCP_WORKER=0` turns the worker off.
- **Speed:** moving one node in a 1000-node scene rebuilds in 0.39 ms against 14.2 ms for a CLI process per edit (36x). Benchmark: `cargo run --release -p motion-sdk-worker --example warm_bench` (`benchmarks/warm-worker/`).
- New dependency: `blake3` (CC0-1.0 OR Apache-2.0), worker only.

### Added: parallel native loading and export, and a structured self-check (#264)

- **Parallel native work with identical output:** texture decoding, glTF model parsing, mesh builds, asset checks, builds and thumbnails, PNG-sequence encoding and ControlNet pass writing spread over every core with rayon. Results keep scene order and are byte-identical to the sequential path. Small batches stay on one thread (`map_ordered` in `motion-sdk-verify`). The global `--jobs N` (or `RAYON_NUM_THREADS`) caps the threads; `--jobs 1` is the old single-threaded behaviour. End to end on 4 cores: PNG-sequence export 1.87x, asset builds and checks about 2x, a still frame 1.4x. Benchmark: `benchmarks/parallel/`.
- **Self-check (`motion-sdk check scene.json [--json] [--t 2.5] [--focus a,b] [--strict]`):** a CPU-only report an agent runs after building a scene. Tier 1 analyses each distinct mesh once (watertight, boundary, non-manifold and inconsistent edges, components, genus, volume, surface area); tier 2 checks placement and the camera at a time `t` (floating, below ground, clipping, near gaps, zero scale, NaN transforms, in-frame %, clipped edges, centre ray, occlusion of focus nodes, missing light). Every diagnostic has a `severity`, a `code`, a JSON Pointer `path`, a `suggested_fix` and, where possible, a ready-made RFC 6902 `patch`. Reports are identical at any thread count.
- **Everywhere an agent works:** `selfCheck()` in `@motion-sdk/scene/verify` (report types `SelfCheckReport` in `schema/self-check.schema.json` and `generated.ts`), the MCP `check_scene` tool, and `build_scene` output is self-checked too. Docs: `apps/docs/content/docs/agents/self-check.mdx`.
- **Benchmark:** `cargo bench -p motion-sdk-verify --bench selfcheck`.
- New dependency: `rayon` (MIT OR Apache-2.0), native only. The default browser bundles are byte-identical and the physics bundles are 32 bytes smaller.

### Changed: Indian dance demos play human-extracted BVH clips beside a photorealistic human clip (#255, #258)

- **Human-extracted BVH clips (#255):** the Bharatanatyam and Kalaripayattu clips in `/demos`, the playground (`?example=bharatanatyam`, `?example=kalaripayattu`) and `examples/{bharatanatyam,kalaripayattu}-controlnet-demo.json` are now pose-locked 19-bone BVH clips extracted from human dance video (193 frames at 24 fps, an exact 8.0 s loop, MIT OR Apache-2.0), replacing the procedural clips. Shots split on whole frames, the triptych cameras are widened so full extensions and kicks stay framed and grounded, and posters and OG cards are regenerated.
- **`/demos/bharatanatyam` and `/demos/kalaripayattu` (#258):** the left panel now defaults to the photorealistic human clip from the v0.6.0 X launch (`showcase/indian-dance/*-human.mp4`), framed with a blurred letterbox fill and frame-locked to the shared triptych clock (Play / Pause / Scrub / Replay / loop). The dressed 3D figure stays available behind a **Video / 3D figure** toggle; the mannequin and OpenPose panels remain live ControlNet renders.
- **Toolbar:** the demo control bar wraps at desktop widths so **Three-quarter** and the right-side hint no longer clip at 1440px.
- Default bundles unchanged (+0 B); no `size-limit.json` cap raised.

### Dependencies

- **TypeScript 7.0.2** for builds and type checks (#256). TypeScript 7 ships no JavaScript compiler API, so the MCP `typecheck_scene` tool now embeds TypeScript 6's API from `@typescript/typescript6`, and the scene examples test type-checks committed scenes with the `tsc` CLI.
- **taffy 0.16.1** for HTML layout in `motion-sdk-spec` (#257) and **fumadocs-mdx 16.1.2** for the docs site (#254).

## 0.6.0 (2026-12-18)

`@motion-sdk/scene` and `@motion-sdk/core` 0.6.0 on npm (plus `@motion-sdk/shader` 0.6.0 and the private `@motion-sdk/mesh-gen` 0.6.0 in the workspace). A minor release adding synchronized ControlNet 4-pass previz, 3×3 storyboard contact sheets, BVH mocap import with humanoid retargeting, and the Bharatanatyam and Kalaripayattu triptych showcases. Everything new ships in the opt-in `@motion-sdk/core/controlnet` bundles (`webgpu-controlnet` / `webgl-controlnet`) or in native builds: the default bundles are unchanged (+0 B), and no `size-limit.json` cap was raised.

### Added: ControlNet 4-pass previz, storyboard contact sheets and BVH mocap retargeting (#237)

- **ControlNet 4-pass previz (`controlnet` feature):** synchronized studio clay, adaptive inverse linear depth, camera-space normal and OpenPose COCO-18 skeleton passes rendered from one evaluation of the scene, with 4x MSAA MRT and a nearest-depth foreground resolve on native and WebGPU and a single-sample path on WebGL2. CLI: `--controlnet quad|all|clay|depth|normal|pose` (a 2x2 quad, all four as separate files, or one pass) and `--controlnet-mood studio|void|rembrandt|noir|overhead`, through the existing MP4, GIF and PNG-sequence export.
- **3×3 storyboard contact sheets (`--contact-sheet`, `--sheet-cols`, `--sheet-rows`, `--tile-width`):** shot-aware sampling across `scene.shots` (uniform timeline midpoints otherwise), low-res tiles with a `#181818` gutter, for both PBR and `--controlnet` renders.
- **BVH mocap import and 19-bone humanoid retargeting:** a BVH parser (any channel order, units normalised to metres, left/right mirroring) and a canonical 19-bone alias map covering Mixamo, Rigify, VRM, CMU and Quaternius skeletons. Any rigged glTF model plays a clip with `"clip": "bvh:<path>"` or `"bvh-mirror:<path>"`; no spec or schema changes.
- **Opt-in `@motion-sdk/core/controlnet`:** a browser entry backed by the new `webgpu-controlnet` and `webgl-controlnet` bundles, with their own `size-limit.json` caps.
- **Demo scene:** `examples/controlnet-bvh-demo.json` with the CC0 Quaternius mannequins and an original procedural `examples/assets/mocap/studio-kata.bvh` clip (MIT OR Apache-2.0).

### Added: Bharatanatyam and Kalaripayattu triptych showcases (#247)

- **`/demos/bharatanatyam` and `/demos/kalaripayattu`:** a lockstepped three-panel triptych (dressed human dancer in PBR, clay mannequin with Clay, Depth, Normal or PBR chips, and OpenPose on black). Three `ControlNetPlayer`s seek to one shared clock every frame, so all panels render the same `t`; one orbit drag, Director's cut, Scrub and the view buttons drive all three.
- **Record mode:** the **R** key or the Record mode button goes full screen with only the three panels at 16:9, **L** toggles the labels and Esc leaves; deep link `?record=1&labels=0`.
- **Dressed CC0 dancers:** `scripts/dress-dancers.mjs` dresses the Quaternius CC0 mannequins with per-part PBR costumes (a crimson Kanjeevaram silk costume with zari-gold borders for Bharatanatyam, a white kachai with ochre bands for Kalaripayattu) on an unchanged skeleton, deterministically (`--check` verifies the committed GLBs byte for byte). Sets: a Chola temple mandapa and a red-earth kuzhi kalari.
- **Original BVH clips:** procedural Bharatanatyam and Kalaripayattu clips from `scripts/gen-indian-mocap.py` (MIT OR Apache-2.0), with `examples/bharatanatyam-controlnet-demo.json` and `examples/kalaripayattu-controlnet-demo.json`.
- **Playground examples:** `?example=bharatanatyam` and `?example=kalaripayattu` on the ControlNet bundle, with `&view=quad|clay|depth|normal|pose` to switch pass.
- **Native 16:9 triptych renderer:** `apps/docs/scripts/render-dance-triptych.mjs` renders the posters and a 1920x1080 MP4 (`--mp4 out.mp4 [--labels] [--bot depth]`).

### Fixed

- **ControlNet bundles keep glTF PBR materials:** the browser `controlnet` feature now includes `model-materials`, so models keep their glTF PBR factors in the browser as they already did natively (the dancer no longer renders white). Only `webgpu-controlnet` and `webgl-controlnet` change (#247).
- **Retargeted feet keep the source foot clearance when planted** (#247).
- **`machineStates()` in the ControlNet and Fur players** parsed the engine's `a:b,c:d` text as JSON and threw on every call, which also broke the playground HUD on Polar Explorer (#247).

### Docs and CI

- motionsdk.dev deploys automatically on merges to `main` (#244); the Tower Strike card is on `/demos` and the astra demo is gone (#242); `/demos` audit, meadow-lake removed and broken demos fixed (#246).

## 0.5.0 (2026-12-18)

`@motion-sdk/scene` and `@motion-sdk/core` 0.5.0 on npm (plus `@motion-sdk/shader` 0.5.0 and the private `@motion-sdk/mesh-gen` 0.5.0 in the workspace). A minor release that turns the rigid-body engine into a scalable physics engine: convex-hull and static triangle-mesh colliders, a spatial-hash broadphase with an island solver and sleeping, clipped multi-point contact manifolds, sun-lit dust particles, the Tower Strike showcase, and 10k to 100k body benchmarks with new docs pages. Physics stays in the existing opt-in physics bundles, and no `size-limit.json` cap was raised.

### Added: convex-hull and triangle-mesh colliders, broadphase and island solver (#238)

- **`Body.collider` (`"convex"` | `"mesh"`):** deterministic convex hulls (vertex-capped, coplanar faces merged, polyhedral inertia) for dynamic props, and static triangle-mesh colliders with a flat SAH BVH for concave terrain and architecture. Geometry comes from built-in primitives, procedural terrain and glTF/GLB models. New validation rules with JSON-patch fixes: `collider_mesh_not_static`, `collider_without_mesh`, `collider_shape_conflict`.
- **Narrowphase:** analytical fast paths for spheres and capsules, 15-axis SAT with face clipping for boxes, and GJK + EPA with face-clipped 4-point manifolds for hulls and hull-vs-triangle contacts.
- **Broadphase:** two-level spatial hash with SoA AABB buffers, a static grid built once and a persistent sleep grid, with deterministic, duplicate-free pair emission.
- **Islands, sleeping and warm starting:** union-find islands with whole-island sleep and wake, a warm-started split-impulse Gauss-Seidel solver, chunked pose storage so settled bodies cost no pose memory, and optional deterministic native multithreading that is bit-identical to single-threaded bakes.

### Added: benchmarks, docs, examples and lit dust particles (#239)

- **Clipped contact manifolds for polyhedra on triangle meshes:** multi-point triangle manifolds so stacked and collapsing stones rest flat on terrain.
- **Sun-lit dust particles (`lit-particles` feature, `ParticlePreset::Dust`):** opt-in particles that take sunlight and receive shadows, for impact bursts and collapse billows.
- **Tower Strike showcase:** `examples/ts/physics-tower-strike.ts` (a boulder breaching a masonry tower on a hillside, with original textures and meshes under `apps/docs/public/showcase/physics-tower-strike/`) and `examples/ts/physics-avalanche.ts`.
- **Benchmarks (`benchmarks/`, `crates/motion-sdk-core/examples/physics_bench.rs`, `benchmarks/physics-wasm/`):** on a 4-core Xeon VM, 100k dominoes bake in 12.3 s native with 4 threads and 35.8 s in wasm, 100k convex rocks in 74.5 s native, and 10k dominoes in 938 ms.
- **Docs:** updated `/docs/features/physics` and a new `/docs/features/physics-performance` page, plus an updated `motion-sdk-physics` skill.
- **Smaller wasm bundles:** fewer sort and value-serialiser instantiations and a tighter WGSL minifier keep every bundle under its existing cap.

## 0.4.0 (2026-12-16)

`@motion-sdk/scene` and `@motion-sdk/core` 0.4.0 on npm (plus `@motion-sdk/shader` 0.4.0 and the private `@motion-sdk/mesh-gen` 0.4.0 in the workspace). A minor release adding real-time motion blur in the live view, a native stylised visual language (ink, cel, halftone and Risograph, dither, tilt-shift, hidden-line, wet streets, stepped timing and post presets) with print-grade lighting (GTAO, soft PCSS shadows, volumetric light shafts and colour grading), `EXT_meshopt_compression` models, opt-in fur and wireframe materials, a build-time procedural mesh builder, and the cpp-3d-styles and Polar Explorer demos. Every new engine capability is opt-in: it ships in the `webgpu-motion-blur` / `webgl-motion-blur`, `webgpu-print` / `webgl-print` and `webgpu-fur` / `webgl-fur` bundles (and the existing physics pair) or in native builds, the lean player, authoring, WebGL2, outdoor and XR bundles stay under their existing caps (the lean player and XR bundles are smaller than in 0.3.1), and no existing `size-limit.json` cap was raised.

### Added: real-time motion blur in the live view (#195)

- **`post.motion_blur` (`shutter`, `samples`):** per-object velocity from each mesh's model matrix and the scene evaluated one shutter earlier (camera included; state machines applied but not advanced, `Evaluator::evaluate_shutter_into`), drawn in a small velocity pass, then a tile-max and a gather pass smear only what moved. Still nodes stay sharp, and a frame looks the same whatever was rendered before it.
- **Smooth, deterministic smears:** coverage-weighted taps with soft depth ordering, a background estimate from the taps behind, a highlight-preserving colour weight, 32 px velocity tiles with a 3×3 neighbourhood max, and per-pixel jitter seeded only by pixel coordinates, so the same `t` gives the same pixels.
- **Opt-in bundles:** `webgpu-motion-blur` / `webgl-motion-blur`, and the physics pair, which the loader picks for scenes with live `post.motion_blur` (`needsPhysics`). Exported frames keep subframe-averaged `export.motion_blur`.
- **Playground page and example:** `apps/playground/motion-blur.html` runs `examples/motion-blur.json` with an on/off toggle (button, `B` key or `?blur=off`); `e2e/motion-blur.spec.ts` checks the smear appears, toggles off and comes back identically, and CI uploads `motion-blur-frames` crops.

### Added: native visual language (ink, cel, print, dither, tilt-shift, hidden-line, wet-street, timing and post presets) (#224)

- **Ink lines from G-buffer discontinuities (`inkLines`):** single-sample world-normal + object-ID + linear-depth G-buffer powering `stylise.ink_mode` (`luma`, `depth_normal`, `silhouette`, `object_id`) with independent `ink_depth_threshold`, `ink_normal_threshold`, `ink_crease`, and variable-width `ink_pressure`.
- **Cel / toon shading (`cel`, `celPost`, `threeToneRamp`, `pixelRamp`):** explicit diffuse band `thresholds` or colour `ramp`, `shadow_color`, hard `specular_cutoff` / `specular_strength` / `specular_power`, grazing `rim` / `rim_threshold` / `rim_color`, and `softness`.
- **Object/light-space halftone and Risograph overprint (`halftone`, `riso`):** triplanar object-space (`mode: "object"`), editorial light-space (`mode: "light"`), CMYK (`mode: "cmyk"`), and screen halftone; 2- or 3-drum `stylise.riso` spot-colour separation with independent plate misregistration offsets, multiply overprint darkening, and Risograph grain.
- **1-bit and ordered Bayer dithering (`oneBitDither`, `bayerDither`):** 4×4 and 8×8 Bayer matrices with explicit `dither_ink`, `dither_paper`, `dither_scale`, and `dither_bias`.
- **Isometric pixel-art camera and internal depth contours (`isometricPixelCam`, `pixelArtPost`):** orthographic 2:1 dimetric / true-isometric camera helper plus near-side depth-contour ink inside `post.pixel_art` (`depth_contour`, `depth_threshold`, `contour_color`).
- **Tilt-shift depth of field (`tiltShift`):** screen-space tilt gradient (`dof.tilt`, `dof.tilt_center`) and world-space `dof.plane_normal` blur from distance to a tilted focus plane.
- **Hidden-line and engineering blueprint materials (`hiddenLine`, `blueprintMaterial`):** depth-occluded wireframe/grid/edge shading (`material.hidden_line`) with dashed back-face lines and glow.
- **Zero-wasm post presets (`@motion-sdk/shader`):** extended `post.passes` with `stage: "hdr" | "post"`, `params` uniforms, `texture` bindings, and optional `needs_gbuf` access (`pp_norm`, `pp_local`), plus pure-TS WGSL presets `glitchPost` (with an optional `burstWindow`), `asciiPost`, `blueprintGridPost`, and `inkWashPost`.
- **Wet-street helper (`wetStreet`):** extended `material.water` with `roughness_stretch`, concentric raindrop `ripples`, and `puddles`.
- **Timing helpers (`onTwos`, `lineBoil`):** `timeline.hold_fps` and per-track `hold_fps` for stepped stop-motion / animate-on-twos playback.
- **Opt-in `print` WASM bundles:** gated behind the `print` Cargo feature with dedicated `webgpu-print` and `webgl-print` browser bundles auto-selected by `needsPrint` in `@motion-sdk/core`.
- **16 visual-language examples and demos:** `examples/ts/cpp-styles/` and `/demos` (12 core + 4 stretch looks), based on [cpp-3d-styles](https://github.com/petergpt/cpp-3d-styles) by Peter Gostev ([@petergostev](https://x.com/petergostev)), MIT licensed.

### Added: print-grade lighting, grading and a fidelity gate (#225)

- **Screen-space ambient occlusion and contact shadows (`post.ao`, `ambientOcclusion()`):** horizon-based GTAO (4 slices × 8 directions) plus ray-marched contact shadows from the G-buffer, before tone mapping and stylisation.
- **Soft penumbra shadows (`lighting.shadows.light_size`, `softShadows()`):** two-stage PCSS (Vogel-disk blocker search, then rotated PCF) with a tunable area-light radius.
- **Atmospheric fog and light shafts (`environment.fog`, `atmosphericFog()`):** `start` and `max_opacity` alongside height fog, plus shadow-map ray-marched directional light shafts with Henyey-Greenstein forward scattering.
- **Colour grading and filmic tone curves (`post.tone_mapping`, `post.grade`, `colorGrade()`):** `filmic` and `reinhard` curves, ASC-CDL `lift` / `gamma` / `gain`, `split_balance`, and six built-in 3D LUT presets (`teal_noir`, `kodak_warm`, `fuji_cool`, `xuan_ink`, `newsprint`, `high_contrast_mono`) with `lut_strength`.
- **Frameless blueprint grid:** `blueprintGridPost({ marginPx: 0 })` drops the perimeter frame and title box; the default 20 px border is unchanged.
- **Objective review gate (`scripts/cpp-styles-review-gate.py`):** SSIM, CIE-Lab histogram distance and LPIPS against reference frames, with scores recorded in `docs/research/cpp-styles-fidelity-scores.md`.

### Added: procedural mesh builder and baked showcase models (#227)

- **`@motion-sdk/mesh-gen` (`packages/mesh-gen/`):** a private, build-time-only package of deterministic builders (tapered and lofted limbs, faceted plate armour, sculpted heads and hands, scalloped canopies, rounded-box vehicles with window cutouts, noise-displaced ridges, ribbons, wheels and linkages, lathe vessels) with quantized, reproducible `.glb` export (`writeOrCheckGlb`). Zero bytes in any runtime bundle.
- **16 baked showcase models:** `examples/scripts/build-cpp-meshes.ts` bakes one `.glb` per cpp-styles look into `apps/docs/public/showcase/cpp-styles/`; CI runs `npm run test:mesh-gen` and checks byte-for-byte reproducibility with `npm run verify:cpp-meshes`.

### Added: rigged plate-armour knight for the cel-shading duel (#233)

- Look 136 (Cel-Shading Duel) renders five skinned, animated knights from a CC0 glTF model (20-bone humanoid skeleton, six fencing clips, seven named submeshes so `cel()` materials apply per part), with Gothic arches and an animated Dutch-angle stage. No engine changes: it uses the existing glTF skinning, morph and clip support.

### Added: meshopt models, cel and ink refinements, and an offline asset pipeline (#234)

- **`EXT_meshopt_compression` decoding:** a pure-Rust decoder behind the `meshopt` render feature, enabled in native CLI and export builds and in the `print` and fur browser bundles.
- **`cel.normal_smooth` (0..1):** softens noisy normals across cel bands without changing geometry.
- **Ink by material and crease angle (`inkLines({ materialId, creaseAngle })`):** `stylise.ink_material_id` draws lines at material boundaries and `stylise.ink_crease_angle` (0..180°) sets the crease threshold.
- **Offline asset tooling (no runtime bytes):** `scripts/optimize-glb.mjs` (`KHR_mesh_quantization` + `EXT_meshopt_compression`), pinned MIT image-to-3D and auto-rigging scripts, and a headless parametric CAD generator with a vision-model critique loop. Look 526 (Engineering Blueprint) now uses a generated CAD assembly.

### Added: Polar Explorer showcase with opt-in fur and wireframe (#235)

- **Shell/fin fur (`material.fur`):** wind-reactive multi-layer shells or silhouette fin cards with root and tip colours, density, rim sheen and wind controls (`fur` feature).
- **Quad-preserving wireframe (`material.wireframe`):** draws the model's real topology (`wireframe` feature).
- **`@motion-sdk/core/fur`:** a separate opt-in entry that loads the new `webgpu-fur` / `webgl-fur` bundles (meshopt, fur, wireframe and GPU skinning) with their own size caps; `packages/core/src/index.ts` is unchanged.
- **Polar Explorer:** a 214,798-triangle rigged character (27 bones, two looping clips, baked PBR maps) at `/showcase/polar-explorer` and `/demos/polar-explorer` with lit, clay and wireframe passes, orbit and close-up cameras and a snow toggle; also registered in the playground. Asset provenance is in `THIRD_PARTY.md`.

### Fixed

- The bundle size report finds the lean WebGPU glue chunk by its source file (esbuild metafile) instead of directory order (#195).
- The motion-blur backend tap cap lives in the pass, so the XR wasm stays byte-identical and under its cap (#195).
- The playground motion-blur page caps its frame step at 50 ms, so software renderers below 4 fps no longer freeze the scene's pose (#195).
- `features/stylise.mdx` lists every stylise schema table, so the docs check passes (#224).
- Dependency updates: `color_quant` 2.0 (#146), Cargo minor and patch updates (#228), npm minor and patch updates (#230), `@types/node` 26 (#231), the three.js benchmark's dependencies (#145) and GitHub Actions (#229).

### Performance

- **Smaller models:** `EXT_meshopt_compression` with quantization cuts the knight from 972,712 B to 421,252 B (-56.7%, visually identical) and the CAD assembly from 453,424 B to 114,444 B (-74.8%); the Polar Explorer character is a 2.53 MB meshopt `.glb` (#234, #235).
- **Adaptive motion-blur taps:** one tap per 2 px of smear (at least 6, up to `samples`; capped at 40 on WebGPU and native and 12 on WebGL2), so slow motion costs few samples (#195).
- **Instancing-aware scene budget:** the docs scene budget counts draw-call nodes (1,200) separately from GPU instances (50,000), so dense instanced crowds render without lifting the other caps (#225).
- **Opt-in by construction:** motion blur, print, meshopt, fur and wireframe are compile-time gated (`// #if` shader blocks and Cargo features), so the lean `webgpu` bundle stays at about 270 kB brotli and `webgpu-xr` at about 271 kB, both under their 272 kB caps (#195, #224, #225, #234, #235).
- **No pretty printer in the player:** the document export and the patch `test` error message write compact JSON directly instead of through `Value`'s `Display`, which also linked serde_json's pretty printer; output is unchanged and every bundle loses about 1 kB brotli (#236).

## 0.3.1 (2026-12-14)

`@motion-sdk/scene` and `@motion-sdk/core` 0.3.1 on npm (plus `@motion-sdk/shader` 0.3.1 in the workspace). A patch release delivering major CPU and GPU performance wins for dense outdoor scenes without growing any lean or XR bundle.

### Fixed: valley/outdoor static instance cache, shadow-caster and reflection filtering - big perf win (#222)

- **Static instance cache & dirty-tracked GPU uploads:** `MeshPass` caches static `draws` and `instance_data` via an allocation-free per-node state hash (`static_items_hash`), skipping per-frame rebuilds and multi-megabyte `instance_buf` uploads when static geometry hasn't moved (cutting `world-taste-valley` GPU uploads from `11.2 MB/frame` / `31.27 GB` over 54s down to `~4.0 kB/frame` / `14.93 MB`, a `2,094×` reduction, and WASM `cpuMs` p50 from `14.2 ms` to `1.0 ms`).
- **CPU shadow-caster filtering:** `encode_shadow()` skips non-shadow-casting draws on CPU across all four shadow cascades instead of invoking vertex shading on dense non-casting grass and terrain.
- **Planar reflection ground-cover filtering:** `encode_reflection()` skips dense non-shadow-casting instanced ground cover (`count > 1024`, matching world-taste `LAYER.NO_REFLECT`) in half-res planar water mirrors.
- Gated to `outdoor` / native builds so lean `webgpu` and `webgpu-xr` WASM bundles keep a 0-byte delta and every `size-limit.json` cap is unchanged.

## 0.3.0 (2026-12-14)

`@motion-sdk/scene` and `@motion-sdk/core` 0.3.0 on npm (plus `@motion-sdk/shader` 0.3.0 in the workspace). A minor release adding native custom shaders (`custom_shader` WGSL hooks, `post.passes`, and the pure-TypeScript `@motion-sdk/shader` node API), opt-in outdoor wasm bundles (`webgpu-outdoor` / `webgl-outdoor`), outdoor scene kits, the `world-taste` valley and meadow demos (credited to Prasenjit / [@prasenx](https://x.com/prasenx)), and rendering fixes. All new features are opt-in and every existing bundle stays under its `size-limit.json` cap.

### Added: native custom shaders, outdoor bundles, scene kits and world-taste demos (#220)

- **Native custom shaders:** material `custom_shader` WGSL slots (`displace`, `color`, `normal`, `emissive`, `transmission`, `alpha`), ordered HDR `post.passes` spliced into `custom_post.wgsl`, and the pure-TypeScript TSL-like node compiler `@motion-sdk/shader` (`compileMaterial`, `compilePostPass`, zero wasm bytes).
- **Opt-in outdoor bundles:** `webgpu-outdoor` and `webgl-outdoor` loaded automatically via `needsOutdoor` for `blade` geometry, `mesh.wind` / `environment.wind`, `hemisphere` lights, height fog (`fog.height` + `height_falloff`), terrain `valley` / `bowl`, scatter `min_y` / `max_y`, and `custom_shader` hooks — keeping the lean player, authoring and XR bundles under their existing size caps.
- **`@motion-sdk/scene/kits`:** `ART`, `artLights`, `goldenHourValley`, `valleyGrade`, `directedShots` (mulberry32 seed-11 random cut director), `grassMesh` / `grassNodes` / `grassField`, and `treeStand` (near/mid leaf cards + far solid LOD).
- **Demos:** `/demos/world-taste-valley` and `/demos/world-taste-meadow`, based on [world-taste](https://github.com/StarKnightt/world-taste) by Prasenjit ([@prasenx](https://x.com/prasenx)), MIT licensed. Procedural geometry and textures only.
- **Rendering fixes:** preserve HDR alpha through `custom_post.wgsl` so `post.passes` never clobber procedural skies; overflow-safe analytical valley mist integral with `FogExp2` preserved when `height_falloff == 0`; opaque depth-writing thin foliage backlighting and `SunlitGroundMaterial` low-sun lift; unlit `alpha_cutoff` cutouts and updated `shader_graph` splice anchors; water vertical reflection streaks, procedural sky fallback and tighter CSM depth precision.

## 0.2.1 (2026-12-13)

`@motion-sdk/scene` and `@motion-sdk/core` 0.2.1 on npm. This release adds the GPT-6.3 Astra × Seven Wonders showcase to /demos, closer-up realism for native faces, and fixes since 0.2.0. New scene fields are optional, and the golden images and export frame signatures are unchanged. The new face shading is native only (`face` feature), so no browser bundle grew.

### Added: GPT-6.3 Astra × Seven Wonders demo (#217)

- `/demos/gpt-63-astra`: a 20 s, 1080p film written end to end by `openai/gpt-6.3-astra` through the Vercel AI Gateway and rendered natively by Motion SDK: 609 nodes, 466 animation tracks, 14 shots, validating with zero issues. Its source is public in `examples/gpt-63-astra/`. It opens the Showcase and is the default stage on /demos.
- Demos with a `video` field play a committed MP4 with a poster, a link to their source folder and a short list of facts, instead of loading the engine.

### Added: digital-human realism (#200, #202, #211, #213, #216)

- A realistic talking head with a lip sync evaluation, phoneme-timed mouths with dominance coarticulation, and a speech-driven head, eyes and brows.
- Skin materials (pre-integrated scattering, pores, wet lips, wrinkles), strand hair and fibre shading, refractive eyes with catchlights and sclera scattering, cavities, skin zones and corrective shapes.

### Added: asset library materials and the /assets page (#208, #209)

- 41 photoreal Nano Banana 3 library materials. Library assets use them and look more realistic, so scenes that place assets by id render differently. motionsdk.dev has a searchable `/assets` page.

### Fixed

- `motion-sdk film lint` loads an example film's site-absolute models and textures, so film baselines measure the film as drawn (#214).
- Film staging gives generated materials, textures and lights valid, unique ids (#204).
- Eye, tear and groom values exactly on their bounds validate (compared in f32).
- Skin materials are driven before the GPU skinning pass, and other materials beside skin keep their normal maps and two-sided facing.
- The jaw crossfades under dominance mixing, and the mouth rests in aligner gaps.

## 0.2.0 (2026-12-10)

`@motion-sdk/scene` and `@motion-sdk/core` 0.2.0 on npm. A minor release: it adds a reusable asset library, shader node materials, film finishing tools, performing faces, animated characters and an offline path tracer. New scene fields are optional. The heavy native features (film, faces and lip sync, path tracing, glTF materials) stay out of the browser player and XR bundles.

### Added: asset library placed by id (#205)

- Scenes can place ready-made assets by stable id, e.g. `{"asset": "street/lamp-post-iron"}`. Assets are real size in metres, stand on y = 0, cast shadows and bring their own materials; lamps, lanterns and candles bring their lights.
- 100 assets to start, one manifest per asset. `motion-sdk assets add` grows the library. `examples/night-street.json` is built almost entirely from library assets.

### Added: shader node materials (#196)

- Materials take an optional `shader_graph`, a small JSON node graph (inputs, math, noise, colour, texture, fresnel, output) compiled to WGSL and spliced into the mesh shader. Its outputs drive base colour, roughness, metalness, emissive and alpha. Validation errors come with paths and fixes.

### Added: film finishing tools (#198)

- Dissolve and dip-to-colour shot transitions, per-shot time remaps (speed, freeze, reverse, curve), per-shot post, rain, a glow material and per-shot texture residency. Behind the native-only `film` feature.

### Added: faces that perform (#197)

- `timeline.lipsync` drives ARKit-named morph targets (and an optional jaw bone) from viseme cues against an audio clip, with lead, coarticulation blend and attack/release smoothing. Procedural blinks, saccades, look-at and breathing. Native only.

### Added: animated humanoid characters (#199)

- Any humanoid glTF character can play a clip from a bundled CC0 library by name (`"clip": "library:walk"`), retargeted onto its own skeleton, with GPU skinning and the file's own glTF materials in native renders.

### Added: progressive path tracing (#194)

- An offline compute path tracer (BVH, PBR materials, importance sampling, progressive accumulation) behind the `path-trace` feature of `motion-sdk-render`, for native and CLI renders.

### Added: VR panoramas, AI texture skill and demo polish (#192, #191, #206)

- Panorama VR helpers for depth-displaced spheres, with panorama demos.
- A `motion-sdk-ai-textures` agent skill for generating tileable PBR textures, skyboxes and decals.
- Polish for the five Motion & UI example scenes.

## 0.1.8 (2026-12-09)

`@motion-sdk/scene` and `@motion-sdk/core` 0.1.8 on npm. This release makes the Pyramid torch walk playable on phones and adds demo GIFs to the README. No engine, spec or API changes: existing scenes render as in 0.1.7.

### Fixed: touch controls for the Pyramid torch walk (#185, #187)

- On touch screens (`pointer: coarse`) the walk demo shows an on-screen arrow pad in the picture's lower-left: dark translucent keycaps that turn amber while held. Press and hold to walk and turn, with the same movement rules as the arrow keys. Each key follows its own finger, so you can hold one and drag with another to look, and keys release on touch cancel, page hide and blur so they can't stick.
- One-finger drag on the picture looks around. The bar's buttons are thumb-sized, and the hint reads "Drag to look · Pad to walk", with a tip to turn a phone sideways in portrait. Safe-area insets are respected.
- In expanded view on a touch screen, the controls collapse to one compact row in the top-right, so nothing covers the pad.
- The Sound button starts the audio inside the tap, so mobile autoplay rules can't block it. `?renderer=webgl2` or `?renderer=webgpu` on a demo page forces a backend, for comparing on a device.
- Desktop is unchanged.

### Docs: demo GIFs in the README (#186)

- The README opens with a 2x2 grid of looping demo GIFs (`assets/demos/`).

## 0.1.7 (2026-12-09)

`@motion-sdk/scene` and `@motion-sdk/core` 0.1.7 on npm. This release adds the Pyramid torch walk demo to /demos. No engine, spec or API changes: existing scenes render as in 0.1.6.

### Added: Pyramid torch walk demo (#182)

- `/demos/pyramid-torch-walk`: a first-person, torch-lit walk into the Great Pyramid of Giza as it might have looked newly finished (about 2560 BCE, before the burial): the north face at night, the Descending Passage, the open Ascending Passage, the Grand Gallery, the Antechamber and the King's Chamber with the granite coffer. Each stage is a photoreal Nano Banana 3 plate turned into a depth mesh with a normal map (`examples/gen/gen_pyramid_plates.py`) and relit live by the flickering torch the viewer carries, in the Relit room style. The plates are generated, not surveyed, so the scene is an illustration of the route and not a reconstruction. Prompts are in `apps/docs/public/showcase/pyramid-torch-walk/LICENSE.md`.
- Drag to look and arrow keys or WASD to walk, held to the route so you can't leave the passage (`apps/docs/lib/walk.ts`, driven by the example's new `walk` export). A Guided walk button returns to the scripted 58 s walk.
- The demo stage plays a demo's `music` (a new optional field in `apps/docs/lib/demos.mjs`) in step with the scene, behind a Sound button that starts off. The pyramid demo's score is original, made with ElevenLabs Music. Docs app only, with no engine changes.

## 0.1.6 (2026-12-09)

`@motion-sdk/scene` and `@motion-sdk/core` 0.1.6 on npm. This release is a website fix: every demo now has its own page, and links to the site show a preview image. No engine, spec or API changes: existing scenes render as in 0.1.5.

### Fixed: demo links (#179)

- `/demos/<id>` (for example `/demos/layered-puppet`) showed the example's highlighted source instead of the running demo, because that URL was only the code fragment the demo stage fetches. The fragment now lives at `/demos/<id>.code.html`, and `/demos/<id>` is a real page that opens the stage on that demo, with its own title and description. Demos are listed in the sitemap, and `/demos#<id>` links keep working.

### Added: social preview images (#180)

- Pages had no `og:image` or `twitter:image`, so shared links showed an empty placeholder. The home page, `/demos`, each `/demos/<id>`, `/prompts` and the docs pages now set absolute 1200x630 images and `twitter:card` `summary_large_image`. There is a site default and one image per demo, made from the demos' own renders by `apps/docs/scripts/og-site.mjs`.

## 0.1.5 (2026-12-09)

`@motion-sdk/scene` and `@motion-sdk/core` 0.1.5 on npm. This release adds five Nano Banana 3 wave 2 examples to /demos and fixes every open CodeQL security alert. No engine, spec or API changes: existing scenes render as in 0.1.4.

### Security (#176)

- **Playground XSS:** the playground HUD builds its stats rows with `textContent` instead of `innerHTML`, so scene names can't inject HTML.
- **Slow regexes (ReDoS):** trailing-slash, underscore-trim and id-attribute regexes in the MCP server (auth, tracking, server) and in `@motion-sdk/scene` (`htmlIds`/`svgIds` and the glTF slug) are replaced with linear scans, with tests.
- **Rate limiting on the remote MCP server:** per-IP limits with `express-rate-limit`, 300 requests a minute on `/mcp` (checked before the token) and 100 per 15 minutes on the consent and callback routes.
- **Sanitization:** the docs markdown helper escapes table pipes so a preceding backslash can't cancel the escape and strips tags until none are left; `scripts/shorten-wasm-names.mjs` escapes every regex metacharacter; the MCP tracking test compares parsed URL origins instead of string prefixes.

### Added: Nano Banana 3 wave 2 examples on /demos (#177)

Hand-authored examples whose source images were generated with Nano Banana 3, each with a still poster on `/demos` and its images in `apps/docs/public/showcase/<id>/` with a `LICENSE.md` that lists the prompts. No engine changes.

- **Relit room** (`examples/ts/relit-room.ts`): one generated workshop photo on a single flat plane, with the normal map and roughness map Nano Banana 3 drew from it (`normal_map`, `metallic_roughness_map`). A warm point light sweeps across it and the camera pushes in and back out in a 10 s loop. `examples/gen/gen_relit_room_maps.py` packs the maps.
- **Depth lane** (`examples/ts/depth-lane.ts`): a generated hillside lane and the depth map drawn from it, which `examples/gen/gen_depth_lane_mesh.py` turns into a displaced 192 x 108 glTF grid. The camera drifts and pushes in under a sweeping spot light in a 12 s loop. It is one depth layer, so the camera stays close to the capture view.
- **Layered puppet** (`examples/ts/layered-puppet.ts`): one generated character drawn as five separate parts (one Nano Banana 3 edit per part, not its native layer output) on planes at different depths, parented to a five-bone node rig (hips, chest, head, two shoulders). She breathes and tilts her head while the camera arcs 50 degrees, and the layers slide apart in depth mid-loop. `examples/gen/gen_layered_puppet_parts.py` keys and crops the parts.
- **Asset sheet level** (`examples/ts/asset-sheet-level.ts`): one generated 3 x 2 asset sheet sliced by `examples/gen/gen_asset_sheet_level.py` into billboards (robot, trees, boulders), crate faces and a tiling grass texture. A pyramid of textured box bodies gets knocked over by the robot, a billboard riding a heavy box body that drives in on keyframes and is then released into the stack. Physics does not rewind, so this one plays once (9 s).
- **Three materials, one light** (`examples/ts/three-materials.ts`): for hammered copper, worn leather and painted crate wood, Nano Banana 3 drew a colour texture and then its normal and roughness maps; `examples/gen/gen_three_materials_maps.py` packs them. They go on a sphere, a torus knot and a box, lit only by one circling point light and a dim ambient fill, in a 12 s loop.

## 0.1.4 (2026-12-09)

`@motion-sdk/scene` and `@motion-sdk/core` 0.1.4 on npm. This release adds collision triggers to the state machine, fixes collisions in the City Game and the `marble-pachinko` prompt, adds two examples built from Nano Banana 3 images, and makes the CLI render billboards. Existing scenes render as in 0.1.3; the one behaviour change is that audio-synced scenes load their audio sync code on demand (see below).

### Added: overlap and contact triggers (#173)

- **Two new state-machine triggers.** `{"overlap": {"a": "player", "b": "crates"}}` fires when the two colliders intersect, and `{"contact": {"a": "marble", "b": "bin", "distance": 0.02}}` fires within `distance` of touching (default 0.02, for baked rigid bodies that never interpenetrate). Both are authoring-only, like `scrub`, and route the scene to the authoring bundle.
- **Path copies can collide.** The new `instances.path.collider` (a `BodyShape`) gives each path copy its own collider.
- **What collides:** each side is a node plus its descendants, using its `body.shape`, else its mesh shape. Sphere, oriented box and capsule tests are exact; cylinders, cones, planes and tori use their bounding box; models, terrain, text and hidden nodes don't collide.
- **Deterministic and scrubbable.** Hits are checked once per evaluated frame against that frame's poses (keyframes, `set`s, path copies and baked physics). At most one transition fires per frame and the new state shows from the next frame. Hits are frame-sampled with no continuous collision detection, so a hit shorter than one frame can be missed.
- **Validation:** `dangling_ref` for an unknown node, plus `no_collider` and `self_collision` warnings.
- Compiled only into builds with the new `contact` feature (authoring, WebGL, physics, CLI, export, verify). The lean WebGPU player is unchanged. There is still no runtime physics: nothing is simulated while a user plays.
- **The `lane-runner` prompt now registers hits:** crates have a box collider, the player has three lives with a GAME OVER state, and Enter restarts.

### Fixed: collisions in the City Game and prompts (#172)

- **City Game cars collide as their drawn 2.0 × 4.4 m body** instead of two circles, sub-stepped so nothing tunnels. In the scripted audit, cars no longer sink into buildings or each other (0 overlap ticks over 5 cm against buildings, and over 10 cm between cars, across 3 random-driving seeds, down from hundreds to thousands), keep their speed when scraping a wall, and people no longer end up inside cars. Street lamps are solid and tree trunk colliders match the drawn trunk.
- **`marble-pachinko` no longer starts with marbles overlapping** (37 pairs did). It has a new spawn layout, a front pane and capsule peg colliders: no marbles leave the board (was 2 of 24) and 20 of 24 reach a bin within the 10 s timeline (was 12).
- **The docs check fails any prompt that starts with overlapping baked bodies.**

### Added: Nano Banana 3 examples on /demos (#174)

- **Clay robot turnaround** (`examples/ts/clay-robot-turnaround.ts`): one Nano Banana 3 turnaround sheet used as a 4 × 2 `flipbook(..., { by: "angle" })` on `cylindrical` billboards. Eight robots face out on a ring, so the orbiting camera sees front, side and back views at once, and the hero robot on the pedestal spins twice in 12 s.
- **Paper valley** (`examples/ts/paper-valley.ts`): four Nano Banana 3 cut-paper layers at different depths, filmed in three shots (push in, a long-lens close-up on the cabin, pull back) for parallax, with a flickering window glow and drifting mist.
- Both are on `/demos` as new "Characters & Worlds" cards. Their images are in `apps/docs/public/showcase/<id>/`, each folder with a `LICENSE.md` that credits Nano Banana 3 and lists the generation prompts, and `examples/gen/` has the scripts that key, slice and compress the raw generations.

### Fixed: billboards in CLI renders (#174)

- **`motion-sdk-cli` now renders billboards facing the camera.** The CLI built the renderer without the `billboard` feature, so billboard meshes rendered as authored (edge-on). A new regression test, `render_turns_billboards_to_face_the_camera`, covers it.

### Changed

- **Smaller core JS** (8f3e709, in #173): audio sync now loads as its own chunk, only for scenes with audio clips, bringing core JS to 10,699 bytes gzip against its 11,000-byte cap. On those scenes, sound can start a moment after the first frame while the chunk loads.
- **Faster CI** (#169): the Mona Lisa gaze test is split over four runners, the longest WebGL2 shards are split, and Rust tests run in three partitions. Same assertions and size caps.
- **Dependency updates:** docs and tooling npm packages (#148: Next.js 16.5.0, React 19.3.1, fumadocs, Vite 8.4.1, Playwright 1.65.2) and GitHub Actions (#168).

## 0.1.3 (2026-12-09)

`@motion-sdk/scene` and `@motion-sdk/core` 0.1.3 on npm. No engine, spec or API changes: scenes render exactly as in 0.1.2. This release ships the prompt library colour fixes to motionsdk.dev, plus faster CI and README badges.

### Fixed: prompt library colours and realism

- **Each reference scene is coloured for what it depicts.** The shared art direction had pushed one ink, bone and vermilion palette onto every scene, so physical subjects looked wrong (a red unboxing liner, black lagoon and harbour water, bone-white city towers, a flat red disc for the desert sun). 17 scenes now use real-world albedo and materials (paperboard, foam, aluminium, amber liquid, maple, brass, steel, concrete, sand, grass, teal and turquoise water), light temperatures that match the time of day, and backgrounds that belong to the subject: a warm grey sweep for products, sky backgrounds outdoors, blue hour and night blue at night. Graphics, slides and data scenes keep the brand palette.
- **`unboxing-lid-reveal` is rebuilt** as an open paperboard box with a charcoal foam tray and an aluminium hub. The old puck clipped through its liner.
- **Slides read as white paper again.** `slide-wakes-up` and `deck-flythrough` use an unlit printed face, and studio fog drops to 0.01 in product and slide scenes (heavier fog greyed the subject and hid the black phone in `product-spec-slide`).
- **The copy-paste prompts carry the fix.** The shared art direction now has two halves, graphics (brand palette) and physical subjects (plausible albedo ranges, metal, glass and water values, background, light temperature and fog rules), and 17 briefs are rewritten with the new colours and avoid lists. `/prompts` shows the brand palette and the real-world material swatches side by side, and 23 posters are re-rendered.

### Changed: CI and README

- **Faster pull request CI** (about 4 minutes warm, from 18 to 21): wasm bundles build on parallel runners with a content-hashed cache, 15 e2e shards start as soon as the bundles exist, Rust tests run under cargo nextest in two partitions, and exports are split over two runners. Same tests, size caps and goldens, except the WebGL2 `film()` scrub test, which still runs on WebGPU. Only `ci ok` is required, as before.
- **README badges** for CI, npm versions and downloads, licence, Agent Skills, docs and X.

## 0.1.2 (2026-12-08)

`@motion-sdk/scene` and `@motion-sdk/core` 0.1.2 on npm. This release changes how scenes that rely on defaults look, so read the migration note below. The 0.x policy above would call that a minor release; it ships as 0.1.2 to keep the launch-week version numbers.

### Changed: better-looking defaults (visual change)

Scenes that set these fields explicitly render exactly as before. Scenes that relied on the defaults change:

- **`lighting.rig` defaults to `auto`.** `auto` is `studio_soft` while the scene has no `lighting.lights` of its own, and no rig once it does. Before, `studio_soft` was always added on top of custom lights, which greyed dark floors and threw extra shadows. Naming a rig still adds it to custom lights.
- **Plain non-metal materials default to `specular` 0.5** (F0 0.02 head-on, half the grazing reflection). Before, the default was 1 (F0 0.04), which turned dark floors grey at low camera angles under bright reflections and back lights. Material presets and materials read by `readGltf` still use 1. Metals are unaffected.
- **Water reflects like water for direct light too.** The sun's glint on a `water` material now uses water's F0 0.02, as its reflections already did, instead of the material's IOR 1.5 and `specular`, which roughly halves sea glare.
- **Open water fades out at its rim.** A water plane at least 100 units across fades into the sky or background along a circle near its edge instead of ending in a hard, square line. Smaller planes, such as pools and wet roads, and flood surfaces are unchanged.
- **Splats fade into `environment.fog`** like meshes do. Before, fog skipped splats.

`post.tone_mapping` still defaults to `neutral`. The docs and skills no longer suggest `agx` as a fix for washed-out scenes: AgX lifts blacks and dulls warm whites and saturated accents, so keep it for neon and fire.

### Added

- Splat look controls on `splats`: `exposure` (stops), `saturation`, `tint` and `fog` (`false` opts a cloud out of the scene fog). They apply at draw time, to baked and loaded splats alike, without re-baking.
- `"auto"` in `LightRig`.

### Added: docs, skills and prompts

- **Prompt library redo.** `/prompts` now has 34 copy-paste prompts in 8 categories, including a slides and presentations category, one shared art direction for every reference scene, and a poster rendered by our own CLI for each. The reference scenes build their own lights, so they no longer need `rig: null`.
- **20 Agent Skills** for `npx skills add brainfish-ai/motion`: overview, product showcase, data viz, slides, physics, splats and worlds, web embed, three.js migration, camera, look-dev, motion, export, debugging and more, plus two new migration skills, **Remotion to Motion** and **HyperFrames to Motion**. Skills now keep `neutral` tone mapping except in neon and fire examples.
- **Learn section and Start page.** Nine in-depth articles under `/docs/learn` (agent-built product scenes, headless 3D video in CI, moving a desktop 3D workflow to Motion SDK with an agent, MCP with Claude, Cursor and ChatGPT, physics and splats, why LLMs get three.js scenes wrong, deterministic rendering, one renderer for WebGPU, WebGL2 and native, and a comparison with three.js and desktop 3D tools) and a 5-minute `/start` guide, each with diagrams, FAQ and structured data, all listed in `llms.txt`. `/start.md` is the same guide as Markdown.
- **X link** in the site header.
- **Search discovery.** `sitemap.xml` has `<lastmod>` per page, and every production deploy pings IndexNow (Bing, Yandex and others) with the sitemap URLs.
- **Docs now say the packages install from npm.** `npm install @motion-sdk/scene @motion-sdk/core`. `@motion-sdk/mcp` is still repository-only.

### Migration: getting the old look back

- Old rig behaviour next to custom lights: set `"lighting": {"rig": "studio_soft", ...}`.
- Old reflections on a plain material: set `"specular": 1` on it.
- Unfogged splats: set `"fog": false` on the `splats` node.
- There is no switch for the water rim fade or the water F0. To keep a hard edge, make the plane smaller than 100 units, or hide the edge with geometry or fog.
