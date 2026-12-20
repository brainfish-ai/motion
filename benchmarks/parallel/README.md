# Parallel native work and the self-check

Two benchmarks, both reproducible from the repository.

## End to end, before and after

[`run.mjs`](run.mjs) times whole CLI commands three ways: the old binary (`base`), the new one on one thread (`--jobs 1`) and the new one on every core. It reports median and p95 wall time and checks that all three write byte-identical output.

```bash
git worktree add /tmp/motion-base main && cargo build --release -p motion-sdk-cli --manifest-path /tmp/motion-base/Cargo.toml
cargo build --release -p motion-sdk-cli
node benchmarks/parallel/run.mjs --base /tmp/motion-base/target/release/motion-sdk --runs 5 --slow
```

`--only still,png-seq` picks cases, and `--slow` adds the forced thumbnail run (one run each, about a minute and a half). The `check-*` cases have no `base` column, because the old binary has no `check`.

4 cores (Intel(R) Xeon(R) Processor), 5 runs after one warm-up (thumbnails: 1 run). Wall time in ms, Intel Xeon cloud VM with Mesa lavapipe (software Vulkan), so GPU-bound steps are pessimistic. The `base` binary is `main` before this work.

| case | base median / p95 | head --jobs 1 median / p95 | head median / p95 | speedup vs base | speedup vs 1 thread | identical output |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| still | 6012 / 6120 | 5048 / 5151 | 4309 / 4391 | 1.40x | 1.17x | yes |
| png-seq | 13059 / 13166 | 13092 / 13147 | 7001 / 7111 | 1.87x | 1.87x | yes |
| controlnet | 3471 / 3604 | 2196 / 2197 | 1833 / 1861 | 1.89x | 1.20x | yes |
| assets-check | 4247 / 4260 | 4249 / 4272 | 2145 / 2170 | 1.98x | 1.98x | n/a |
| assets-build | 3753 / 3782 | 3739 / 3744 | 1917 / 1934 | 1.96x | 1.95x | yes |
| mcp-content | 7964 / 8057 | 7862 / 7880 | 4660 / 4700 | 1.71x | 1.69x | yes |
| check-small | n/a / n/a | 9.3 / 9.5 | 6.9 / 7.1 | n/a | 1.36x | yes |
| check-medium | n/a / n/a | 415 / 430 | 301 / 311 | n/a | 1.38x | yes |
| check-large | n/a / n/a | 1155 / 1217 | 371 / 388 | n/a | 3.11x | yes |
| thumbnails | 97842 / 97842 | 84783 / 84783 | 77800 / 77800 | 1.26x | 1.09x | n/a |

- **still**: night-street still, 1280x720 (asset resolve, texture decode, model parse, mesh build, one frame). `motion-sdk render examples/night-street.json --t 1 --width 1280 -o target/bench-parallel/still-head.png`
- **png-seq**: viral-x-loop x_square, 1 s png-sequence (30 frames, 1080x1080). `motion-sdk render examples/viral-x-loop.json --export x_square --format png-sequence --duration 1 --no-loop-check -o target/bench-parallel/png-seq-head`
- **controlnet**: controlnet-bvh-demo, all passes, 1 s at 640x360. `motion-sdk render examples/controlnet-bvh-demo.json --controlnet all --format png-sequence --duration 1 --width 640 -o target/bench-parallel/controlnet-head`
- **assets-check**: motion-sdk assets check (every library asset). `motion-sdk assets check`
- **assets-build**: motion-sdk assets build (every manifest and the index). `motion-sdk assets build`
- **mcp-content**: MCP content build (55 typed examples in child processes). `node packages/mcp/scripts/build.mjs --content-only`
- **check-small**: self-check, viral-x-loop (motion graphics, few meshes). `motion-sdk check examples/viral-x-loop.json --json`
- **check-medium**: self-check, night-street (library assets resolved, ~100 parts). `motion-sdk check examples/night-street.json --json`
- **check-large**: self-check, generated 3,000 props with 600 distinct meshes (1.35 M triangles). `motion-sdk check target/bench-parallel/grid.json --json`
- **thumbnails**: motion-sdk assets thumbnails --force (every library thumbnail). `motion-sdk assets thumbnails --force`

## Self-check latency, in process

[`crates/motion-sdk-verify/benches/selfcheck.rs`](../../crates/motion-sdk-verify/benches/selfcheck.rs) times Tier 1 (`analyze_meshes`: topology of every distinct mesh) and Tier 2 (`self_check_with`: placement and camera at one time) separately, on generated scenes, on one thread and on every core.

```bash
cargo bench -p motion-sdk-verify --bench selfcheck -- --runs 30
```

4 cores, 30 runs each (median / p95 ms)
| case | parts | meshes | triangles | threads | tier | median | p95 |
| --- | ---: | ---: | ---: | ---: | --- | ---: | ---: |
| small | 13 | 6 | 2220 | 1 | 1 topology | 0.312 | 0.333 |
| small | 13 | 6 | 2220 | 1 | 2 spatial + camera | 0.052 | 0.066 |
| small | 13 | 6 | 2220 | 4 | 1 topology | 0.103 | 0.128 |
| small | 13 | 6 | 2220 | 4 | 2 spatial + camera | 0.052 | 0.055 |
| medium | 301 | 102 | 98412 | 1 | 1 topology | 14.784 | 14.875 |
| medium | 301 | 102 | 98412 | 1 | 2 spatial + camera | 2.714 | 2.837 |
| medium | 301 | 102 | 98412 | 4 | 1 topology | 3.954 | 4.129 |
| medium | 301 | 102 | 98412 | 4 | 2 spatial + camera | 1.555 | 1.648 |
| large | 3001 | 602 | 1353612 | 1 | 1 topology | 228.516 | 230.796 |
| large | 3001 | 602 | 1353612 | 1 | 2 spatial + camera | 47.492 | 47.960 |
| large | 3001 | 602 | 1353612 | 4 | 1 topology | 55.445 | 61.254 |
| large | 3001 | 602 | 1353612 | 4 | 2 spatial + camera | 25.891 | 26.710 |
| one sphere/32 | 2 | 2 | 972 | 1 | 1 topology | 0.138 | 0.149 |
| one sphere/32 | 2 | 2 | 972 | 1 | 2 spatial + camera | 0.010 | 0.012 |
| one sphere/32 | 2 | 2 | 972 | 4 | 1 topology | 0.148 | 0.184 |
| one sphere/32 | 2 | 2 | 972 | 4 | 2 spatial + camera | 0.010 | 0.011 |
| one sphere/128 | 2 | 2 | 16140 | 1 | 1 topology | 2.512 | 2.589 |
| one sphere/128 | 2 | 2 | 16140 | 1 | 2 spatial + camera | 0.077 | 0.084 |
| one sphere/128 | 2 | 2 | 16140 | 4 | 1 topology | 2.511 | 2.825 |
| one sphere/128 | 2 | 2 | 16140 | 4 | 2 spatial + camera | 0.078 | 0.084 |

Tier 1 runs once per distinct mesh and is reused across times (`analyze_meshes`), so an agent checking one scene at several times pays it once. One thread versus four on the same machine: Tier 1 is 3.0x faster on the small scene, 3.7x on medium and 4.1x on large; Tier 2 is 1.7x on medium and 1.8x on large. Scenes under about 32 parts stay on one thread for Tier 2, because handing out the jobs would cost more than the work.
