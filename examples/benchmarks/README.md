# Benchmarks: recreating viral Claude-made animations

Each scene here recreates a viral post made with Claude, using only what Motion SDK can do today. The goal is to measure fidelity and agent-authoring cost, not to pass off a copy.

## city-block.json

**Source:** [@bilawalsidhu, 3 Mar 2025](https://x.com/bilawalsidhu/status/1896682628050514362), "I made this 3d city block animation in claude 3.7…". It had about 4.9k likes and was the most-liked entry in our viral Claude-animation shortlist. The post shows the Three.js Claude artifact (left half) next to a Runway Gen-3 video-to-video restyle (right half). Only the left half is code, so that is what we recreate. No source was published, so the scene was rebuilt by eye from the video.

**What it shows:**
- A four-way intersection: box buildings with window grids, roads with lane markings and crosswalks, and traffic lights that cycle.
- Cars that queue and stop at red lights, then go straight or turn right; a bus; pedestrians walking the sidewalks and waiting at the crossings.
- Five camera shots at 24 fps (13.33 s). The cut frames 65 / 129 / 216 / 269 were found with scene detection:
  1. High oblique view over the blocks.
  2. Chasing the bus.
  3. Elevated corner view of the crossing.
  4. Street level looking down the avenue.
  5. Top-down over the intersection.

**How it's built** (v2, hand-written, no generator):
- `prefabs`: `building` (size, colour and four `windows` facades sized by expressions), `markings` (placed 4× with `rotation: "=[0, 90*i, 0]"`), `light` (pole and red/amber/green lamps), `car` and `crowd`. 18 buildings are one node with `repeat.each`.
- `paths` and `signals`: two straight roads, two right turns (`corner_radius`) and four sidewalks; two out-of-phase light cycles. Cars `follow` their road and stop at the stop line when their signal isn't green, queueing behind each other. Pedestrians are `path` instances (one draw call per sidewalk). Lamps use `show_when`.
- `shots`: the five shots with hard cuts, each with its own pose, end pose or `follow: "bus"`.
- Look: `shading: "flat"` materials, `lighting.shadows` softness 1.5 / strength 0.55, `tone_mapping: "none"` and `color_management: "legacy"` for the original's washed-out three.js colours.

**Render:** `motion-sdk render examples/benchmarks/city-block.json --export x` gives an `x_16x9` 1920x1080 MP4 at 24 fps with 320 frames.

**Cost, v1 (generated) vs v2 (hand-written)** (2026-11-30, release build, llvmpipe software Vulkan on 8 shared CPU cores, OpenH264):

| Measure | v1 | v2 |
| --- | --- | --- |
| Scene JSON as committed | 4,551 lines, 94 KB, ~30.6k tokens | **146 lines, 11 KB, ~4.7k tokens** |
| Scene JSON minified | 48 KB, ~18.2k tokens | 9 KB, ~3.5k tokens |
| Authored contents | 214 nodes, 48 materials, 22 tracks | 14 nodes, 7 materials, 6 prefabs, 0 tracks |
| Generator | 244 lines, ~5.1k tokens | none |
| Export time (320 frames, best of 2, same engine build) | 32.0 s, 100 ms/frame (CPU 206–215 s) | **25.3 s, 79 ms/frame** (CPU 167–178 s) |
| Validation | 0 errors, 0 warnings | 0 errors, 0 warnings |

Token counts use cl100k as an estimate.

**Where it still falls short:**
- **Models.** Pedestrians are capsules and cars are two boxes, with no wheels or walk cycles. There is no model import (glTF) or skeletal animation.
- **Traffic.** Followers queue on their own path only: cars merging after a turn aren't checked against the cross street, and walkers with different speeds pass through each other.
- **Windows.** Extruded boxes on a regular grid; no procedural facade material or per-window variation.
- **Shadows.** One shadow map covers the whole 240-unit block, so very soft settings (softness ≥ 2) streak; 1.5 is used here.
- **Composition.** Shots are matched by eye. The original's artifact view is a crop of an unknown aspect ratio; ours is designed for 16:9 and compared on a centre crop.
- **Shots.** No transitions (only cuts) and no per-shot post settings.
- **No GIF.** The clip is 13 s at 1080p, so a GIF would far exceed X's 15 MB limit, and the original doesn't loop.

**Engine gaps left** (candidate work):
1. **Asset import.** glTF meshes, and later skinned animation, for vehicles and people.
2. **Traffic interactions.** Cross-path yielding at junctions, and overtaking/spacing for crowds.
3. **Facade materials.** Procedural windows with per-instance variation.
4. **Shot transitions** and per-shot post.
5. **Cascaded shadows** for big outdoor scenes.

## gas-station.json

**Source:** [@N1njaCodex, 24 Nov 2026](https://x.com/N1njaCodex/status/2125285452274126856), "Opus 5.5 and Opus 5.6 look a decade apart". It had about 3.3k likes and 592k views, the most-liked Opus 5.5/5.6 animation post we found (shortlist in `/workspace/benchmarks/viral-opus-5x.json`). The video puts Opus 5.5 (left) next to Opus 5.6 (right) on the same prompt: a desert gas station at sunset. We recreate the Opus 5.6 half. No source was published, so the scene was rebuilt by eye.

**What it shows:** a neon-trimmed canopy with two pumps, a pink diner with a lit window strip, a "Desert / GAS & DINER" sign with a star, and a two-tone van. Behind them, purple mountains under a pink-to-orange sky with streaky clouds. A pebbly desert foreground has dry scrub. The camera drifts slowly and the clouds move (11 s, 9:16).

**How it's built** (hand-written, 374 lines):
- Prefabs: `peak` (four mountain layers, placed with `repeat.count` and `rand` expressions), `cloud` (18 streaks, colour picked by height with `if`), `pump`, `wheel`, `rock` (500 pebbles from `rand`), `scrub` (a nested `blade` prefab repeated 16× per bush).
- One `shot` with a `to` pose for the drift. One track moves the cloud layer.
- PBR materials with emissive neon, plus bloom and AgX. Flat shading on rocks and mountains.

**Render:** `motion-sdk render examples/benchmarks/gas-station.json --export x` gives an `x_9x16` 1080x1920 MP4 at 30 fps (330 frames).

| Measure | Value |
| --- | --- |
| Scene JSON | 374 lines, 23 KB, ~5.8k tokens (minified 11 KB, ~4.2k tokens) |
| Authored contents | 37 nodes, 26 materials, 7 prefabs, 1 track; expands to ~960 nodes |
| Export time | 40.9 s for 11 s of 1080x1920 (124 ms/frame wall, ~0.7 s CPU/frame; llvmpipe, shared 8 cores) |
| Validation | 0 errors, 0 warnings |

**Where it falls short:**
- **Look.** The Opus 5.6 original is close to photoreal: a painterly cloud-streaked sky, a textured pebble ground, haze and glowing neon tubes. Ours is clean low-poly. There are no textures or noise materials, no sky/cloud shader (clouds are flattened unlit spheres), and no terrain or heightfield (mountains are flattened cones).
- **Detail.** The van has no livery, the sign is a box with text, there's no star shape, and the diner interior is a lit panel.
- **Authoring footguns we hit:** Euler rotations apply X before Y, so a "tilt then spin" blade needs two nested nodes. Expressions in a nested prefab's `params` are evaluated with the *outer* copy's `i` unless deferred with `==`. Geometry that differs per copy (e.g. cylinder height) breaks instancing; scale a unit mesh instead.
