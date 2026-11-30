# Benchmarks: recreating viral Claude-made animations

Each scene here recreates a viral post made with Claude, using only what Motion SDK can do today. The goal is to measure fidelity and agent-authoring cost, not to pass off a copy.

## city-block.json

**Source:** [@bilawalsidhu, 3 Mar 2025](https://x.com/bilawalsidhu/status/1896682628050514362), "I made this 3d city block animation in claude 3.7…". It had about 4.9k likes and was the most-liked entry in our viral Claude-animation shortlist. The post shows the Three.js Claude artifact (left half) next to a Runway Gen-3 video-to-video restyle (right half). Only the left half is code, so that is what we recreate. No source was published, so the scene was rebuilt by eye from the video.

**What it shows:**
- A four-way intersection: box buildings with window grids, roads with lane markings and crosswalks, traffic lights, street lamps.
- Cars driving straight through, a bus, and pedestrians.
- Five camera shots at 24 fps (13.33 s). The cut frames 65 / 129 / 216 / 269 were found with scene detection:
  1. High oblique view over the blocks.
  2. Chasing the bus.
  3. Elevated corner view of the crossing.
  4. Street level looking down the avenue.
  5. Top-down over the intersection.

**How it's built:**
- `tools/city_block.py` generates the scene, so the 18 buildings × 4 window facades, the 9 cars and the 10 pedestrians aren't written out by hand.
- Window grids, lane dashes and crosswalks are instanced meshes.
- Hard cuts are camera keyframes on adjacent frames (`t = 64/24`, then `65/24`).

**Render:** `motion-sdk render examples/benchmarks/city-block.json --export x` gives an `x_16x9` 1920x1080 MP4 at 24 fps with 320 frames.

**Cost** (2026-11-30, release build, llvmpipe software Vulkan on 8 CPU cores, OpenH264):

| Measure | Value |
| --- | --- |
| Export time | 28.9 s for 13.33 s of 1080p, i.e. **2.16 s per second of video** |
| Scene JSON as committed | 4,551 lines, 94 KB, about 30.6k tokens |
| Scene JSON minified | 48 KB, about 18.2k tokens |
| Scene contents | 214 nodes, 48 materials, 22 tracks |
| Generator | 244 lines, about 5.1k tokens |
| Validation | 0 errors, 0 warnings |

Token counts use cl100k as an estimate.

**Where it falls short:**
- **Look.** The original is flat Lambert shading with a lighter, washed-out palette. Ours goes through the PBR path with neutral tone mapping, so colours are more saturated and shadows harder. There is no "flat/Lambert" material or tone-mapping preset.
- **Windows.** These are extruded boxes in a regular grid. The original also uses simple quads, but its windows sit flush with the facade and are lavender on a muted facade. We have no texture or procedural facade material (window atlas, per-instance variation).
- **Traffic.** Cars only drive straight through on hand-picked timings. There are no turns, no stopping at the signals, and the signal lamps don't cycle. Doing that by hand needs many keyframes; there are no path/spline or "follow road" animations.
- **Pedestrians and cars.** These are capsules and two-box cars, with no wheels or walk cycles. There is no model import (glTF) and no skeletal animation.
- **Composition.** Shots are matched by eye, so framing differs in places. The original's artifact view is a crop of an unknown aspect ratio; ours is designed for 16:9 and compared on a centre crop.
- **Shot cuts.** These are faked with adjacent keyframes. There is no first-class `shots`/`cuts` track, and no way to change projection, fov or post settings per shot.
- **Authoring.** A generator script was needed. The JSON has no loops, templates or prefab references, so repeated structures (buildings, cars) get expanded in full: about 30k tokens of scene for a simple city block.
- **No GIF.** The clip is 13 s at 1080p, so a GIF would far exceed X's 15 MB limit, and the original doesn't loop.

**Engine gaps** (candidate M5–M8 work):
1. **Prefabs/templates and procedural arrays.** Define a node subtree once and stamp it out with per-copy parameters such as colour, size or a time offset. This is the biggest token-cost win.
2. **Path animation.** Splines, `follow_path` with orientation along the path, and per-instance animated transforms, for traffic and crowds.
3. **Shot list / editorial timeline.** Cuts, per-shot camera and lens, and transitions as data instead of keyframe tricks.
4. **Stylized shading presets.** `flat`/`lambert`, `toon` outlines, palette-faithful tone mapping, and facade/window procedural materials with per-instance random colour.
5. **Asset import.** glTF meshes, and later skinned animation, for vehicles and people.
6. **Simple simulation helpers.** Traffic-signal state cycles driving emissive colours, and seeded "crowd wander" on a region.
