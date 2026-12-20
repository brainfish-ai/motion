# Warm Worker vs Cold CLI

How long an agent waits after each edit when it starts a new `motion-sdk` process every time, compared with the long-lived [`motion-sdk worker`](../../apps/docs/content/docs/reference/cli.mdx) that `@motion-sdk/mcp` reuses.

## Run It

```bash
cargo build --release -p motion-sdk-cli
cargo run --release -p motion-sdk-worker --example warm_bench -- --sizes 10,100,500,1000
```

Flags: `--cold 15` and `--warm 60` set the iterations, `--preview 256` the preview size (`0` skips previews), `--bin` the CLI and `--out target/warm-bench` where `results.md` and `results.json` go. The harness is [`crates/motion-sdk-worker/examples/warm_bench.rs`](../../crates/motion-sdk-worker/examples/warm_bench.rs).

Scenes are generated: `n` mesh nodes under groups of ten, nine kinds of procedural geometry with a few sizes each (36 distinct geometries), 8 materials, a studio light rig, a floor, and every tenth node animated over a 2 s timeline. The checks are `moves`, `stays_still`, `stays_in_frame` and `rotates`, sampled at 30 fps.

Three operations an agent repeats after each edit:

- **build**: load, validate and build the scene. Cold: `motion-sdk validate scene.json --final`. Warm: `open` or `patch`.
- **verify**: motion checks over the timeline. Cold: `motion-sdk verify scene.json checks.json --json`. Warm: `verify`.
- **preview**: one 256x256 PNG at `t = 1`. Cold: `motion-sdk render scene.json --t 1`. Warm: `render`.

Measured three ways:

- **Cold CLI per edit**: a new process for every operation, with the edited scene written to a file first. This is what the MCP tools did before the worker.
- **Warm full rebuild**: the worker after `clear` (no sessions, no cached geometry; the device and pipelines stay warm), then `open`, `verify` and `render`.
- **Warm incremental**: one edit per iteration, then `verify` and `render`. The edit is a JSON patch (a node's transform, the camera, a material or a node's geometry) or the whole edited document resent.

Every edit uses a value not seen before, so no cache or memo can answer from an earlier iteration. Warm times are client round trips over the pipe, including JSON encoding, writing and parsing.

## Hardware

- CPU: Intel Xeon (KVM guest), 4 cores, 1 thread per core, 15 GiB RAM, Linux 6.12.
- GPU: none. The worker and the CLI render on Mesa llvmpipe (LLVM 20.1.2, software Vulkan), so previews measure a software rasterizer.
- Rust 1.100.1, release profile.
- Process floor (`motion-sdk --version`): median 1.50 ms, p95 1.68 ms.
- Worker start (spawn, device, warm-up render): 422 ms, paid once per MCP server.

## Results

Median / p95 round trip in ms. Speedup is the cold median over the warm incremental median.

| Nodes | Step | Cold CLI per edit | Warm full rebuild | Warm incremental (one node moved) | Speedup |
| ---: | --- | ---: | ---: | ---: | ---: |
| 10 | build | 2.50 / 3.24 | 0.43 / 0.61 | 0.08 / 0.10 | 32x |
| 10 | verify | 2.59 / 2.87 | 0.24 / 0.34 | 0.17 / 0.20 | 15x |
| 10 | preview | 427.0 / 463.3 | 17.2 / 21.0 | 17.3 / 18.3 | 25x |
| 100 | build | 3.49 / 3.73 | 2.09 / 2.21 | 0.14 / 0.17 | 25x |
| 100 | verify | 3.98 / 5.44 | 0.88 / 0.91 | 0.60 / 0.79 | 7x |
| 100 | preview | 532.8 / 570.8 | 113.1 / 123.3 | 110.6 / 116.6 | 5x |
| 500 | build | 8.55 / 16.2 | 9.18 / 13.2 | 0.25 / 0.27 | 34x |
| 500 | verify | 10.9 / 16.2 | 3.69 / 5.52 | 2.05 / 2.11 | 5x |
| 500 | preview | 981.3 / 1216.0 | 503.8 / 520.7 | 484.4 / 500.2 | 2x |
| 1000 | build | 14.2 / 14.5 | 17.9 / 21.5 | 0.39 / 0.41 | 36x |
| 1000 | verify | 17.7 / 18.3 | 5.82 / 6.90 | 2.33 / 2.79 | 8x |
| 1000 | preview | 1443.1 / 1547.7 | 951.5 / 957.2 | 945.9 / 967.5 | 2x |

Warm incremental by edit kind: median round trip in ms for build / verify / preview, then the dirty nodes and geometry cache hits / misses of the build.

| Nodes | Transform | Camera | Material | Geometry | Whole document resent |
| ---: | --- | --- | --- | --- | --- |
| 10 | 0.08 / 0.17 / 17.3 (1 dirty, 11/0) | 0.13 / 0.20 / 16.3 (0 dirty, 11/0) | 0.14 / 0.20 / 16.4 (2 dirty, 11/0) | 0.17 / 0.21 / 16.6 (1 dirty, 10/1) | 0.32 / 0.23 / 17.1 (1 dirty, 11/0) |
| 100 | 0.14 / 0.60 / 110.6 (1 dirty, 101/0) | 0.40 / 0.68 / 72.1 (0 dirty, 101/0) | 0.46 / 0.67 / 72.2 (13 dirty, 101/0) | 0.43 / 0.70 / 71.0 (1 dirty, 100/1) | 1.52 / 0.81 / 72.6 (1 dirty, 101/0) |
| 500 | 0.25 / 2.05 / 484.4 (1 dirty, 501/0) | 1.50 / 2.71 / 491.1 (0 dirty, 501/0) | 1.78 / 2.72 / 491.8 (63 dirty, 501/0) | 1.56 / 2.89 / 486.2 (1 dirty, 500/1) | 6.63 / 2.94 / 486.3 (1 dirty, 501/0) |
| 1000 | 0.39 / 2.33 / 945.9 (1 dirty, 1001/0) | 2.84 / 3.71 / 948.7 (0 dirty, 1001/0) | 3.36 / 3.71 / 945.4 (125 dirty, 1001/0) | 2.86 / 4.05 / 947.0 (1 dirty, 1000/1) | 13.1 / 4.06 / 941.4 (1 dirty, 1001/0) |

The raw numbers, with each answer's stage breakdown, are in [`results.json`](results.json).

## Reading It

- **Build and verify.** A warm incremental build costs under 0.4 ms at every size for a transform edit, below the 1.5 ms it takes to start any process, and under 3.4 ms for camera, material and geometry edits at 1000 nodes. Verify after an edit is under 2.4 ms up to 1000 nodes for a moved node and under 4.1 ms for the other edits. The under-2 ms target for build and verify together is met through 100 nodes for every edit kind. At 500 nodes builds still meet it (0.25 to 1.8 ms) and verify takes 2.0 to 2.9 ms.
- **Why edits are cheap.** A transform patch updates the typed scene in place. Other patches parse and re-serialize only the nodes, materials or sections they touch, then validate the scene. Resending the whole document is diffed into the same kind of patch, so the remaining cost is JSON parsing and diffing on both ends of the pipe. Only the edited node and its ancestors are rehashed (`dirty`), and geometry is looked up by its parameters, so a geometry edit is the one cache miss. Verify reuses the session's evaluator and samples the timeline across threads when the scene has no state machines or shots.
- **Warm full rebuild** is about as slow as the cold CLI from 500 nodes up: both parse and validate the whole document, and the worker also hashes every node and fills the DAG for later edits. Its advantage at small sizes is the 1.5 ms process start.
- **Preview** is almost all rasterization on llvmpipe: of the 17 ms at 10 nodes, 13 ms is drawing and 3 ms is PNG encoding, and scene sync is under 0.2 ms at that size (under 5 ms at 1000 nodes). The warm worker saves the 400 ms or more of process start, device creation, pipeline compilation and scene load per call, but software rasterization of 100 or more nodes takes 70 to 950 ms, so the 15 ms preview target needs a hardware GPU. Preview times on this shared VM also drift by a third or more within one run (the 100-node transform column against its neighbours); renderers recycled between sessions draw the same calls and pixels in the same time as new ones.

## How the Worker Got Here

The first warm worker measured 13.9 ms for a non-transform patch and 8.0 ms for verify at 1000 nodes. Each change below came from timing the stages of one request:

| Change | Measured at 1000 nodes |
| --- | --- |
| Patches parse and re-serialize only the touched parts of the document | Camera, material and geometry patches: 13.9 ms to 2.8 to 3.4 ms |
| The film light check borrows the scene instead of cloning it | Validation: 1.8 ms less |
| BVHs, and later triangles, are built by the first raycast that needs them | Warm full rebuild: 58 ms to 18 ms |
| Verify samples only the checked subtrees, on the session's evaluator, across threads | Verify: 8.0 ms to 2.3 ms after a transform edit |
| A resent document is applied as the patch it differs by | Resend: 16.7 ms to 13.1 ms |
