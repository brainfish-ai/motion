# Benchmarks: recreating viral Claude-made animations

Each scene here recreates a viral post made with Claude, using only what Motion SDK can do today. The goal is to measure fidelity and agent-authoring cost, not to pass off a copy.

## city-block.json

**Source:** a viral AI-generated 3D city block animation made with Claude 3.7 (March 2025). The video shows the Three.js Claude artifact (left half) next to a Runway Gen-3 video-to-video restyle (right half). Only the left half is code, so that is what we recreate. No source was published, so the scene was rebuilt by eye from the video.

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

**Source:** a viral AI-generated Opus 5.5 vs Opus 5.6 comparison (November 2026). The video puts Opus 5.5 (left) next to Opus 5.6 (right) on the same prompt: a desert gas station at sunset. We recreate the Opus 5.6 half. No source was published, so the scene was rebuilt by eye.

**What it shows:** a neon-trimmed canopy with two pumps, a stucco diner with a lit window strip, a "Desert / GAS & DINER" sign with a star, and a two-tone van. Behind them, ridged purple mountains under a violet-to-orange sky with drifting clouds. A gravel desert foreground has rocks, pebbles and dry scrub. The camera drifts slowly and the clouds move (11 s, 9:16).

**How it's built** (hand-written, 385 lines; v2 uses the engine-surfaces features):
- Sky: `{"sky": {...}}` background with a sun just below the horizon (scattered glow, no disc), three drifting cloud layers with warm underlight, and horizon haze. Fog has no colour, so it takes the sky's horizon.
- Ground: a `terrain` with a `flat` lot inside low hills, `gravel` surface material. Mountains: a second, ridged `terrain` that only rises past a large flat radius, with a `rock` surface.
- Scatter: `on_terrain` layers for 2,500 rocks, 8,000 pebbles and 14,000 brush stems (three instanced draws), with clumping, tilt, squash, per-copy tints and a keep-out circle around the lot.
- Prefabs: `pump`, `wheel`, `scrub` (a nested `blade` prefab repeated 16× per bush, 42 bushes) and `blade`.
- Weathered materials: `stucco` diner, `weathered_paint` canopy and pumps, rusty poles. Emissive neon with bloom and AgX.

**Render:** `motion-sdk render examples/benchmarks/gas-station.json --export x` gives an `x_9x16` 1080x1920 MP4 at 30 fps (330 frames).

| Measure | v1 (low-poly) | v2 (surfaces) |
| --- | --- | --- |
| Scene JSON | 374 lines, 23 KB, ~5.8k tokens (minified ~4.2k) | 385 lines, 24 KB, ~5.6k tokens (minified ~4.0k) |
| Authored contents | 37 nodes, 26 materials, 7 prefabs, 1 track; ~960 expanded nodes | 34 nodes, 22 materials, 4 prefabs; ~760 expanded nodes plus 24,500 scattered instances |
| Export time | 40.9 s (124 ms/frame wall, ~0.7 s CPU/frame) | 94.0 s (285 ms/frame wall, ~1.1 s CPU/frame). Interleaved on the same box, v1 is 0.74 s and v2 1.2 s CPU/frame (1.6x for 24,500 extra instances and procedural shading) |
| Validation | 0 errors, 0 warnings | 0 errors, 0 warnings |

Timings are llvmpipe (software Vulkan) on a shared 8-core box.

**Where it falls short:**
- **Look.** v2 closes most of the gap in sky, ground and mountains. The original still has a more painterly, streakier sky, photographic haze and real neon tube glow. Our brush is stems and bladed bushes rather than dense dry shrubs.
- **Detail.** The van has no livery, the sign is a box with text, there's no star shape, and the diner interior is a lit panel.
- **Authoring footguns we hit:** Euler rotations apply X before Y, so a "tilt then spin" blade needs two nested nodes. Expressions in a nested prefab's `params` are evaluated with the *outer* copy's `i` unless deferred with `==`. Geometry that differs per copy (e.g. cylinder height) breaks instancing; scale a unit mesh instead.

## night-airport.json

**Source:** a viral AI-generated Claude Opus 5.6 Three.js artifact. An airliner rolls down a lit runway, lifts off and climbs out over a moonlit sea toward a coastal city. Five shots (26 s at 30 fps): cockpit, ground chase, side fly-by, wide over the sea, tail cam. It uses `trail` spray particles off the engines, `sky.glow` for the city on the horizon, and a reflective `water` sea.

## rain-street.json

**Source:** a viral 25 s clip of a pixel-art rainy night street: a neon sign over a doorway, a woman smoking on a bench, a parked sedan, puddles, a lamp beam and a wagon driving past, with one slow camera move. No source was published; the maker describes it as procedural JavaScript on Three.js, drawn with real-time Gaussian splats and a dithered pixel pass. This scene is rebuilt by eye from the clip (written in TypeScript: `examples/ts/rain-street.ts`).

**What it shows:**
- `post.pixel_art` (see [Pixel Art](../../apps/docs/content/docs/features/pixel-art.mdx)): the scene is drawn at 400x400 art pixels with a 2x2 vote each, snapped to the 28-colour `duskPalette` with an ordered dither, and shown as crisp squares on the 800x800 frame.
- Rain as 12k closed-form streak particles with 700 ground splashes, a wet road with a water reflection, fog with a light scatter, bloom and mist, a lamp spot and headlight spots, and a 25 s camera drift (`shots`).

**Render:** `motion-sdk render examples/benchmarks/rain-street.json --export square` gives a 25 s, 30 fps, 800x800 MP4. A single frame: `motion-sdk render examples/benchmarks/rain-street.json --t 9 -o frame.png`.

**Where it still falls short:**
- **Surfaces.** The original's lighting is baked per splat; here materials are plain boxes, cylinders and noise textures, so walls and the road lack the painted brick and puddle detail.
- **Models.** The woman, bench and cars are made of boxes and capsules; there is no seated humanoid or car model.
- **Rain.** Rain is not lit by the lamps and neon, and drops spray up from the ground without ripples.
- **Splats.** The original is made of Gaussian splats; this scene uses meshes. Gaussian splat rendering is added separately as an opt-in feature, not in this scene.

## snowplow.json

**Source:** a viral AI-generated animation, Opus 5.6 vs 5.5 stacked; we recreate the Opus 5.6 half. A snowplow clears a dark forest highway in falling snow. Six chase shots (18 s at 30 fps).

**How it's built:** generated by `gen/gen_snowplow.py` (the output is ordinary, editable spec).
- The wet asphalt is `water` with tiny still ripples, so taillights, beacons and lamp heads streak in the road.
- Snowfall is a `snow` particle box parented to the truck with `trail: true`, so flakes stay where they fell as it drives through them. Salt spray and snow off the blade are `spray` particles.
- The unplowed strip ahead of the blade and the windrow behind it are keyframed with the truck.
- Banks are `terrain` with `on_terrain` pines and snow caps; the guardrails, posts and lamps are `array` instances.

**Where it falls short:** a primitive truck. The headlights, beacon and spinner are lights parented to the truck, and fog `scatter` makes them visible as beams. The snow uses `stretch` streaks.

## live-city.json

**Source:** a viral AI-generated 66 s Opus 5.6 one-shot. Despite the "live city" title, it is a kaiju film: a harbour city at golden hour, a creature rising from the sea, a flood through the streets, a mech battle, and traffic. We condense it into six 5 s beats (30 s at 30 fps).

**How it's built:** generated by `gen/gen_livecity.py`.
- About 150 towers come from one prefab with `repeat.each`, with procedural window-facade PNGs as `map` + `emissive_map`.
- Cars `follow` the avenue, and pedestrians are `path` instances.
- The sea is `water`. The kaiju is a keyframed group with surf and runoff `spray`, and `smoke` and `sparks` debris once it's in the city. The flood is a keyframed sheet with a foam wall and spray. The beam is an emissive cylinder with a sparks impact.

**Where it falls short:** much less modelling detail, no destruction, and the flood slides instead of being simulated.

## tank.json

**Source:** a viral AI-generated animation, Opus 5.6 vs 5.5 stacked; we recreate the Opus 5.6 half (top). An M1A2 Abrams on a desert range: a turntable orbit, the main gun firing with muzzle flash and blast dust, the tank driving off, then close-ups and a hero shot. Six shots (17 s at 30 fps).

**How it's built:** generated by `gen/gen_tank.py`.
- The tank is a procedural model, about 75 nodes facing -z. The hull, skirts, tracks, seven road wheels per side, sprocket and idler sit under a turret group with the cheeks, bustle rack, smoke launchers, CROWS, CITV, GPS sight and antennas. Inside that is a gun group with the barrel, sleeve, bore evacuator and muzzle flash.
- Woodland camo is a surface noise `pattern` on the armour materials.
- Firing is keyframed: flash scale, gun recoil, hull rock, and the opacity of the `smoke` muzzle cloud and the `spray` blast dust. Track dust is `spray` parented to the tank once it drives.
- The headlights are spots parented to the tank. The dunes are `terrain`, with scattered rocks, brush, crates and track ruts.
- The look follows the original: a warm hazy sky and fog instead of blue, an olive camo, rippled near dunes and ridged far dunes, and a warm grade. The turret traverses during the close-up, so the gun faces the camera head-on.

**Where it falls short:** box-and-cylinder armour instead of a modelled glTF, no track-link animation, and one camo scheme (the original switches part-way through).

## split-launch.json

**Source:** a viral AI-generated Opus 5.5 launch video for a payments app (December 2026): 10.7 s of flat 2D at 1920x1080 and 60 fps. The recreation keeps the beats, pacing and palette but uses an invented brand, **halve** ("split anything, instantly"), with its own logo and copy. No third-party names, logos or photos are used.

**What it shows**, on beat times measured from the reference:
- 0–1.9 s: gradient shards spin and split around "splitting", which zooms. Then the shards fill the frame behind "was never this easy" and glitching mono tickers.
- 1.9–3.9 s: a "$347" counter, a yellow beat, the digits spreading apart, and "$87.00" chips that pop in around a cursor click.
- 3.9–5.55 s: a sky gradient with clouds, rounded photo cards and a phone, and "skip the math" swapping to "skip the hassle".
- 5.55–7.55 s: a white flash to the logo, a blue wipe into a grid of scrolling pill buttons, then clipped photo strips with the logo.
- 7.55–8.75 s: UI cards on blue ("Budget" and installment counters, a slider, "Split the bill", "Eating" bars) and "Payments made social".
- 8.75–10.7 s: an avatar arc swinging in, then the end card.

**How it's built:** the scene is generated by `gen/gen_split_launch.py` (`python3 examples/benchmarks/gen/gen_split_launch.py`) under an orthographic camera. It uses:
- `linear-gradient` and `radial-gradient` texture sources
- `shape` geometry (rounded rects, circles, polygons, Béziers, strokes) with node `layer`
- `text.dynamic` counters, scrambles and word swaps
- node `clip` masks
- shot `transition` flashes and wipes

**Render:** `motion-sdk render examples/benchmarks/split-launch.json --format mp4 --fps 60` gives 642 frames at 1080p60. It took 34.8 s on llvmpipe, 8 shared cores, OpenH264.

**Where it still falls short:** the reference uses real photos (people, a bus, cloud plates), and here gradient stand-ins replace them. Its clouds are soft volumetric plates, and ours are flat circles. Its shard edges carry a soft white glow. There is no motion blur on the fast zooms.

## ink-legend.json

**Source:** a viral AI-generated hand-inked history short (December 2026): 104.85 s of vertical 2D at 1080x1920 and 23.976 fps with a voiceover. It tells the legend of Xi Shi in about 45 shots, using sepia-outlined caricatures, flat watercolour sets and yellow outlined word-by-word captions. The recreation keeps the story beats, shot order, cut timing and palette. The caricatures, sets and caption wording are all original, and the narration is rewritten rather than transcribed.

**What it shows**, on cut times measured from the reference:
- 0–8.5 s: the girl in a lantern palace hall, an army at sunset, and a close-up shock beat.
- 8.5–30 s: the defeated king, the rival on his throne, the old general's warnings, the sickroom and the gift of freedom.
- 30–45 s: the king's hut (a bed of sticks, the hanging gall), then the silk-washing girl at the river and fish that forget to swim.
- 45–66 s: lessons in the training hall, the teacher and the girl in the rain, the handover at court, and the hall of echoing jars.
- 66–92 s: the general's last warning and the sword, the gate, the army marching through the burning city, and the rival's shame.
- 92–104.9 s: the two endings (the lake, and the boat in the mist), then the name card.

**How it's built:** the scene is generated by `gen/gen_ink_legend.py` (`python3 examples/benchmarks/gen/gen_ink_legend.py`), with modules in `gen/ink_legend/`, under an orthographic camera with one shot per cut. It uses:
- native brush strokes for all the ink: `line` shapes with `smooth`, `taper`, `pressure` and `wobble`, on a `bristle()` texture
- `paper()` grain on big set pieces and `watercolor()` washes on every other fill, repeated so the grain stays a similar size on screen
- 2D bone rigs: every sleeve is a wide brush line skinned to shoulder, elbow and wrist bones, with the cuff and hand riding the wrist. Gestures (fist pumps, shrugs, waves, pointing, rowing, raising the gall to the mouth) are spring tracks on those bones, and walk cycles swing the arms and step skinned legs
- shape morphs for speech: a mouth whose `morph` outlines run shut, "ah", "oh" and "ee", driven at syllable pace while characters shout
- whip pans (`transition: whip`) on the story's scene changes, blurred in exports
- prefabs for every set, for heads split into a base and per-expression feature sets, and for arms, legs, soldiers and fish. Prefabs that differ only in colour (night versions of sets, the sick rival) fold into one prefab with colour `params`
- expression swaps, blinks, nods and head-tilt springs as opacity step tracks and `spring` rotation tracks
- camera pushes and pans by animating each shot's rig group, with parallax drift per layer
- captions as flat `display_black` text with a `text.stroke` outline, plus a dim-to-bright colour pop on each chunk
- a silent placeholder `audio` track (the narration isn't shipped), plus grain, vignette, a little bloom and chromatic aberration

**Render:** `motion-sdk render examples/benchmarks/ink-legend.json --format mp4 --fps 24` gives 2517 frames at 1080x1920.

**Where it still falls short:**
- The reference has dense, detailed brush inking: hair strands, wrinkles, fabric folds and painterly sets. Ours now has textured brush strokes and paper and watercolour fills, but far fewer strokes and simpler caricatures.
- Its characters act with full-body animation. Ours now gesture, walk and lift things with rigged arms and legs, but the poses are few and keyed by hand, hands don't articulate, and close-ups mostly act with the face.
- Mouths morph only in the shouting shots, and eyes still blink by swapping expression sets.
- There's no voiceover (a silent placeholder track), and the captions are paraphrased.
