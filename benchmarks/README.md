# Benchmarks

Motion SDK has to beat Three.js on performance.

- **Browser vs Three.js:** [`vs-threejs/`](vs-threejs/) is the harness that runs identical scenes in both engines (WebGPU and WebGL2), plus the Three.js-docs and Blender parity audits. See that README for how to build the wasm, run, and interpret the caveats.
- **Native micro-benchmarks:** `cargo bench -p motion-sdk-render` (below).
- **Parallel native work and the self-check:** [`parallel/`](parallel/) times CLI renders, exports, asset builds and the MCP content build before and after, on one thread and on every core, and the self-check's two tiers in process (`cargo bench -p motion-sdk-verify --bench selfcheck`).
- **Warm worker vs cold CLI per edit:** [`warm-worker/`](warm-worker/) measures build, verify and preview after each agent edit on 10 to 1000 node scenes (`cargo run --release -p motion-sdk-worker --example warm_bench`).
- **Rigid-body physics scale benchmarks (10k / 50k / 100k):**
  - Native: `cargo run --release -p motion-sdk-core --features physics --example physics_bench -- --scenarios domino,tower,rocks --counts 10000,50000,100000 --duration 2.0 --threads 1,4`
  - Headless Chrome WebAssembly: [`physics-wasm/bench.mjs`](physics-wasm/bench.mjs) (`node benchmarks/physics-wasm/bench.mjs --scenarios domino,tower,rocks --counts 10000,50000,100000 --duration 2.0`)
  - Full measured tables and hardware details: [`apps/docs/content/docs/features/physics-performance.mdx`](../apps/docs/content/docs/features/physics-performance.mdx)

## Native micro-benchmarks

`cargo bench -p motion-sdk-render` runs criterion benches for the per-frame CPU path (`prepare_cpu`: timeline evaluation, culling, batching, text animation, particles), command encoding, a full headless frame with readback, and patch-apply latency (`SceneStream::apply`, then renderer sync and the next frame's CPU work). First numbers, 1080x1080, on a shared cloud VM with Mesa llvmpipe (software rasterizer), so GPU-bound numbers are pessimistic:

| Bench | Time |
| --- | --- |
| `prepare_cpu/slide-hero` (19 instances, 2 text nodes) | ~1.0 µs |
| `prepare_cpu/viral-x-loop` (25 instances, 1,456 live particles, text) | ~166 µs (particles dominate; they move to the GPU next) |
| `prepare_cpu/stress-10k-instances` (10,840 instances, 2 draws) | ~195 µs (~18 ns per instance) |
| `encode/*` (record the frame's command buffer) | 31-39 µs |
| `render_png/viral-x-loop/540x540` (GPU + readback, llvmpipe) | ~67 ms |
| `patch_apply/stream` (one transform patch, full revalidation) | ~124 µs |
| `patch_apply/stream+sync+prepare` | ~266 µs |

Patch-apply currently revalidates the whole document; scoped validation is the planned fix.

## Planned method (not what vs-threejs runs today)

- Each scene exists twice: a Motion SDK spec in `scenes/<name>.json` and a hand-optimized Three.js version in `three/<name>.ts` (latest Three.js, `WebGPURenderer` and `WebGLRenderer`, instancing where Three.js supports it). Both render the same frames: same camera path, same seed, same resolution.
- Runs in headless Chrome through Playwright on pinned hardware (one Apple Silicon and one Linux + NVIDIA runner), plus a mid-range Android device for mobile numbers.
- 3 warm-up runs, then 5 measured runs of 20 seconds each. We report the median run.
- GPU time comes from WebGPU timestamp queries and `EXT_disjoint_timer_query_webgl2`. CPU time comes from `performance.now()` around the frame callback plus CDP tracing.

## Metrics

| Metric | How |
| --- | --- |
| Frame time p50 / p95 / p99 | CPU + GPU per frame over the run |
| Draw calls per frame | Renderer counters (Motion SDK) and `renderer.info` (Three.js) |
| CPU time per frame | Main thread, split into JS and wasm |
| Memory | JS heap, wasm linear memory, GPU buffers and textures |
| Startup / time to first frame | Navigation start to first presented frame |
| Bundle size | Gzip and brotli of the JS and wasm actually shipped, checked against `size-budget.json` |
| Patch-apply latency | Time from receiving a JSON patch to the next frame showing it, p50 / p95 |
| Headless export | Seconds to render the 6 s viral loop to MP4 at 1080x1080 |

## Scenes

- `instanced-cubes`: 10k, 100k and 1M instanced cubes, one material.
- `unique-meshes`: 2k meshes with 50 materials (batching and state sorting).
- `particles`: 100k and 1M particles (compute shaders vs CPU or vertex-shader particles).
- `text-heavy`: 200 animated 3D text nodes.
- `lights-shadows`: studio rig with 3 shadowed lights.
- `examples`: the three specs in `examples/`.
- `patch-storm`: 1,000 patches per second into a 5k-node scene while animating.

## Renderer techniques this is meant to measure

- GPU instancing everywhere a mesh repeats, from `mesh.instances` and from automatic batching of identical geometry and material.
- Batching and state sorting by pipeline, material and geometry. Draw-call count is a tracked metric.
- Indirect draws (`drawIndexedIndirect`, multi-draw where available) and bindless-style material tables on WebGPU and native. Grouped uniform buffers on WebGL2.
- Frustum culling on the GPU (compute) with a CPU fallback.
- Compute-shader particles with seeded, deterministic simulation.
- Incremental updates keyed by stable ids: each patch reports a `ChangeSet`, so a transform patch only writes one instance slot.
- No per-frame allocation: preallocated arenas and reusable buffers in Rust, typed arrays shared with JS.
- Few JS and wasm boundary crossings: one call per frame, patches handed over in batches, input events queued and drained once per frame.
