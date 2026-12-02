# Motion SDK vs Three.js

A browser harness that runs the same scenes in Motion SDK and Three.js (r187), on WebGPU and WebGL2, and records frame time, main-thread JS, time to first frame, draw calls, and memory. A separate pair of audits scores Motion against the Three.js docs and against Blender's animation and rigging features.

This package is standalone: it is not an npm workspace member, and CI does not run it. Install and run it from this directory.

## What it measures

| Scene | Motion | Three.js |
| --- | --- | --- |
| Instanced cubes (1k / 10k / 50k) | instanced mesh | instanced mesh |
| Separate cubes (1k / 10k) | auto-batched nodes, one draw | one mesh per cube |
| Lit PBR with shadows | studio-style lights, shadows, reflections | comparable lights and shadow map |
| SVG paths (500 / 2,000) | one draw per path | naive (one object per path) and merged (one geometry) |
| Rigged walkers (1 / 20) | `crowd()` of `examples/rig-walk.json` | a cheaper 17-bone capsule with AnimationMixer |
| Live edits (100 / 1,000 per frame) | JSON patches, or `setTransforms` overrides | object mutation, or JSON ops applied in JS |

Metrics, per config: frame time p50/p95, JS time inside the animation callback, time to first frame, draw calls, JS heap and wasm memory. `bundle.mjs` measures transferred brotli/gzip size of a one-cube app. `loc.mjs` counts scene-authoring lines.

A snapshot of one box run lives in `results/summary.csv` (plus the two parity summary JSON files). Those numbers were taken in software SwiftShader on a loaded machine; treat them as a method check, not as shipping figures.

## Build the wasm, then this package

From the repo root, build the browser bundles (needs the rustup toolchain, not a too-old system rustc):

```sh
scripts/build-wasm.sh
```

That writes `packages/core/wasm/{webgpu,webgpu-authoring,webgl}/`. Vite aliases `@motion-sdk/core` and `@motion-sdk/scene` at those packages, so you do not copy wasm into this folder.

Then, in this directory:

```sh
npm ci
npm run build
```

`npm run build` writes `dist/webgl` (Motion, plus Three.js `WebGLRenderer`) and `dist/webgpu` (Three.js `WebGPURenderer`; Motion still uses the webgl output and picks the backend at runtime). For a Motion-only build:

```sh
npm run build:motion
```

## Run

```sh
node run.mjs
# or: npm start
```

Useful flags:

| Flag | Default | Meaning |
| --- | --- | --- |
| `--runs N` | 3 | repeats per config, each in a fresh page |
| `--only substring` | (all) | keep configs whose key contains this string (for example `cubes-instanced\|1000\|\|` for exactly 1k instanced cubes, or `motion` for Motion only); separate several with commas (`vector,pbr`) |
| `--backends webgpu,webgl2` | both | which Chromium backends to launch |
| `--resume` | off | skip rows already successfully written to `--out` |
| `--shots 1` | off | save a JPEG of each config under `previews/` |
| `--frames N` / `--maxms N` / `--warm N` | 180 / 8000 / 30 | measured frames, time cap, warm-up frames |
| `--out path` | `results/raw-<timestamp>.jsonl` | raw results |
| `--diag` | off | a smaller matrix: empty scene, MSAA off, reflections off |
| `--gpu 1` | off | real GPU: drop the SwiftShader flags, launch installed Chrome, and abort a backend whose renderer turns out to be software (the adapter is logged and written to `--out`) |
| `--channel name` / `--headed 1` | `chrome` with `--gpu` | browser channel (`chrome`, `chromium`, `msedge`), and a visible window |
| `--dist prefix` | (none) | use `dist/<prefix>webgl` and `dist/<prefix>webgpu`, for a side-by-side build |

Aggregate a raw file:

```sh
python3 aggregate.py results/raw-….jsonl results/summary
```

Chromium is launched the same way as the playground Playwright tests (SwiftShader, vsync off), unless `--gpu` is passed. Point `PLAYWRIGHT_BROWSERS_PATH` at an existing browser install if you have one.

## Caveats

- **Software GPU vs real GPU.** On a box with no GPU, Chromium uses SwiftShader. Absolute frame times are far higher than on a real GPU, especially for full-screen passes (MSAA, HDR composite). Compare ratios, JS ms, draw calls, first-frame time and bundle size; do not treat FPS on this box as a shipping number. Rerun on a quiet machine with a real GPU before quoting frame times.
- **Box load.** Other work on the same machine (encodes, compiles) inflates and noisies the numbers. Watch `uptime` and prefer a quiet rerun if the load average is high. WebGL2 has been the noisier of the two backends here.
- **Not a perfectly identical walker.** Motion uses the repo's rigged soldier; Three.js uses a simpler capsule figure, which flatters Three.js on the walk scenes.
- **Patch path vs overrides.** For live edits, `setTransforms` is the fair Motion comparison to Three.js object mutation. JSON patches are a second Motion path; after the perf work on main they are cheaper than they were, but still not as cheap as overrides.

## Rerun the parity audits

The audits do not need a browser. They read `parity/three-classes.json` and a hardcoded Blender feature list, then search this repo with `rg` for the cited evidence.

```sh
# from this directory, after `npm ci` is not required
python3 parity/audit.py
python3 parity/blender_audit.py
```

That rewrites `results/parity.csv`, `results/parity-summary.json`, `results/blender-parity.csv` and `results/blender-parity-summary.json`. A Missing row must still have an empty search; a Supported or Partial row must still match `file::regex` in the repo. The Blender audit is learn-only: no Blender (GPL) source is copied. The fetched Three.js docs index and Blender enum pages are not in the repo; they were used to build the lists. To refresh the Three.js class list, parse a current [threejs.org/docs](https://threejs.org/docs/) index into `parity/three-classes.json` and run the audit again.
