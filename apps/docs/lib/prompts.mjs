// The prompt library on /prompts. Every prompt has a reference scene in
// examples/ts/prompts/<id>.ts (typed TypeScript, the kind of file an agent
// should produce from the prompt). scripts/prepare.mjs serializes each one to
// public/prompts/<id>.json for the live preview; scripts/check-prompts.mjs
// fails the build when a scene no longer validates or a prompt is incomplete.
//
// A prompt's `brief` is the part that changes; `promptText()` wraps it in the
// shared opening and closing so every prompt asks the agent for typed
// TypeScript with @motion-sdk/scene and a validate/render loop.

/**
 * @typedef {{ id: string, title: string, blurb: string }} Category
 * @typedef {{ scene: string, look?: string, camera?: string, motion?: string, details?: string }} Brief
 * @typedef {{ id: string, category: string, title: string, summary: string, brief: Brief, result: string, features: string[], aspect: number, still: number, interactive?: string, validate?: "cli" }} Prompt
 */

/** @type {Category[]} */
export const categories = [
  { id: "product", title: "Product showcase", blurb: "Hero objects, glass and chrome, launch headlines and reveals." },
  { id: "data", title: "Data visualisation", blurb: "Charts that grow, count and re-order. Data lives in your code." },
  { id: "games", title: "Game prototypes", blurb: "Keyboard and pointer input through state machines, paths and baked physics." },
  { id: "generative", title: "Generative art", blurb: "Seeded, deterministic patterns: spirals, tunnels, skylines and light." },
  { id: "physics", title: "Physics", blurb: "Shatter, collapse, cloth and water. Simulated once, then scrubbable." },
  { id: "worlds", title: "Worlds and splats", blurb: "Terrain, sky, water, fog and Gaussian-splat scenes." },
  { id: "motion", title: "Motion graphics and explainers", blurb: "Kinetic type, diagrams, slides and seamless social loops." },
  { id: "slides", title: "Slides and presentations", blurb: "Slides that mix 2D layout (titles, copy, charts, diagrams) with 3D scenes, cuts and camera moves." },
]

/** @type {Prompt[]} */
export const prompts = [
  // Product showcase
  {
    id: "gold-knot-turntable", category: "product", title: "Gold object on a pedestal",
    summary: "A single hero object, a soft studio and a slow orbit.",
    brief: {
      scene: "A polished gold torus knot floating just above a round ceramic plinth on a dark stage floor.",
      look: "Soft studio light rig, a dark blue radial-gradient backdrop, light bloom and vignette, AgX tone mapping.",
      camera: "Square 1080 x 1080, 34 degree lens, slow orbit with linear easing.",
      motion: "The knot turns a full 360 degrees and bobs up and down once. Everything ends where it starts so the loop is seamless.",
      details: "Use material presets (gold, ceramic, matte clay). Three objects at most. Export for X as a seamless 1:1 loop.",
    },
    result: "An 8 second seamless loop of a gold knot on a white plinth with soft shadows.",
    features: ["Material presets", "Light rigs", "Camera move", "Seamless loop"], aspect: 1, still: 2,
  },
  {
    id: "glass-bottle-spotlight", category: "product", title: "Glass bottle in a spotlight",
    summary: "A tall bottle built from primitives with a blue rim light and drifting sparkles.",
    brief: {
      scene: "A tall glass bottle made from stacked cylinders: a body, blue liquid inside, a narrow neck and a gold cap. It stands on a dark matte floor.",
      look: "Glass preset for the body and neck, a translucent blue liquid, dramatic noir rig plus one cool-blue spot light behind the bottle for a rim. Bloom, vignette, a little film grain, faint fog. Slow drifting sparkles around the bottle.",
      camera: "Portrait 1080 x 1350, a long 28 degree lens, slow dolly in from far away.",
      motion: "The bottle rotates from -25 to +25 degrees over six seconds with an ease-out curve.",
      details: "Keep the frame uncluttered: bottle, floor, sparkles. No text.",
    },
    result: "A moody portrait product shot: glass with a glowing blue rim, gold cap catching the light, slow push-in.",
    features: ["Glass and transmission", "Custom spot light", "Fog", "Particles", "Dolly move"], aspect: 1080 / 1350, still: 3,
  },
  {
    id: "smart-speaker-launch", category: "product", title: "Speaker launch with a light ring",
    summary: "A fabric speaker with a pulsing halo and a two-line headline.",
    brief: {
      scene: "A cylindrical fabric smart speaker with a chrome top plate and a thin glowing ring on top, on a glossy dark floor. On the right of it a two-line headline: \"Hear everything.\" and a small line under it: \"Room-filling sound. One light ring.\"",
      look: "Velvet for the fabric, neon preset in cyan for the ring, neon-rim rig, a purple-to-black gradient background, strong bloom.",
      camera: "Landscape 1920 x 1080, 32 degree lens, a gentle arc move.",
      motion: "The speaker rises into place with an ease-out-back overshoot in the first 1.2 seconds. The ring pulses between dim and bright every 1.5 seconds. The headline fades up.",
      details: "Keep text inside the frame and left aligned. Animate emissive intensity rather than adding lights.",
    },
    result: "A 6 second launch shot: the speaker settles, the ring breathes, the headline fades in beside it.",
    features: ["Velvet and neon presets", "Animate emissive_intensity", "3D text", "Arc camera move"], aspect: 16 / 9, still: 2.5,
  },
  {
    id: "unboxing-lid-reveal", category: "product", title: "Unboxing lid reveal",
    summary: "A box lid lifts away and a glowing gem rises out with sparkles.",
    brief: {
      scene: "A white rounded box with a red velvet liner. Its lid lifts and tilts off to the side. A small holographic gem grows out of the box, rises above it and spins slowly. Sparkles drift around the gem.",
      look: "Three-point light rig, a purple radial-gradient backdrop, matte clay for the box, velvet for the liner, holographic preset with cyan emission for the gem, bloom.",
      camera: "Square 1080 x 1080, 36 degree lens, a fixed three-quarter view from the front right.",
      motion: "Lid: 1.2 seconds, ease in-out. Gem: starts at 1.0 seconds, scales from almost zero to full size with ease-out-back while rising. Gem spins for the rest of the six seconds.",
      details: "The lid must not intersect the gem. Keep the liner a few millimetres below the box rim so surfaces do not flicker.",
    },
    result: "A 6 second reveal: lid off, gem emerges and spins above an open box.",
    features: ["Position, rotation and scale tracks", "Holographic preset", "Sparkles"], aspect: 1, still: 3.4,
  },

  // Data visualisation
  {
    id: "bar-chart-rise", category: "data", title: "Bars that grow in",
    summary: "Six monthly values as 3D bars, staggered, with counting labels.",
    brief: {
      scene: "A 3D bar chart titled \"Monthly active users\" with six bars labelled Jan to Jun with values 32, 41, 38, 56, 63 and 79. Month labels lie flat on the floor in front of the bars. The last bar is highlighted in amber, the others are blue.",
      look: "Dark blue gradient background, glossy plastic bars, a dark floor, studio soft rig.",
      camera: "Landscape 1920 x 1080, 38 degree lens, fixed, framing the whole chart with room for the title.",
      motion: "Each bar grows from the floor with ease-out-back, 0.25 seconds after the previous one. Each value label fades in as its bar tops out and counts up from 0.",
      details: "Keep the data in one array at the top of the file and generate every node and track from it in TypeScript. Scale bars from a parent group sitting on the floor so they grow upward, not from their centre.",
    },
    result: "A 5 second chart where bars rise left to right and the numbers count up.",
    features: ["Typed TypeScript loops", "Staggered tracks", "Counter text", "Scale from a base group"], aspect: 16 / 9, still: 4,
  },
  {
    id: "radial-equalizer", category: "data", title: "Radial equalizer ring",
    summary: "48 neon bars around a ring that breathe out of phase, seamless loop.",
    brief: {
      scene: "48 thin bars standing on a circle of radius 3.2, alternating cyan and pink neon. Each bar scales vertically between about 0.5 and 2.1 units with its own phase.",
      look: "Near-black background and a dark matte floor, neon-rim rig at half intensity, strong bloom, vignette.",
      camera: "Square 1080 x 1080, 42 degree lens placed above and in front, slow orbit.",
      motion: "A 4 second loop. Compute each bar's height as a sine of time plus an index-based phase, sample it at 0, 1, 2, 3 and 4 seconds and key those values with ease-in-out-sine so the last frame equals the first.",
      details: "Generate bars with a for loop and put each on a small group so scaling happens upward from the floor. Export a seamless X loop.",
    },
    result: "A looping audio-visualiser style ring, no audio needed.",
    features: ["Generated nodes and tracks", "Seamless loop", "Neon preset", "Bloom"], aspect: 1, still: 1,
  },
  {
    id: "kpi-counter-wall", category: "data", title: "KPI counter wall",
    summary: "Three dashboard cards with big numbers that count up.",
    brief: {
      scene: "A flat dashboard with the heading \"Q4 snapshot\" and three rounded cards side by side: Revenue $128,400, Active users 48,210 and Retention 94%. Each card has a small label and a huge number in a different accent colour (mint, blue, amber).",
      look: "Flat, unlit materials on a dark navy gradient. Orthographic camera, no lights.",
      camera: "Orthographic, height 10 world units, 1920 x 1080.",
      motion: "Cards pop in one after another, 0.4 seconds apart, fading from 0 to 1 and scaling from 0.9 to 1 with ease-out-back. Each number counts from 0 with a thousands separator over about 1.8 seconds, keeping its prefix and suffix.",
      details: "Keep the data in one array. Numbers must fit inside their cards at the end of the count.",
    },
    result: "A 4 second animated KPI board, ready for a slide or a post.",
    features: ["Orthographic 2D layout", "Dynamic counter text", "Unlit materials", "Opacity and scale tracks"], aspect: 16 / 9, still: 3.5,
  },
  {
    id: "leaderboard-race", category: "data", title: "Leaderboard race",
    summary: "Five bars trade places as scores change.",
    brief: {
      scene: "A horizontal bar race titled \"Weekly race\" with five contestants (Atlas, Borealis, Cirrus, Delta, Ember), each a coloured bar with a right-aligned name at its left edge. Scores are listed at four time points (0, 2, 4 and 6 seconds).",
      look: "Flat unlit colours on a dark gradient. Orthographic camera, no lights.",
      camera: "Orthographic, height 10 world units, 1920 x 1080.",
      motion: "At each of the four time points every row moves to the vertical slot for its rank and every bar stretches to its score, all with ease-in-out-cubic. Bars grow from their left edge.",
      details: "Put the score table in TypeScript and derive ranks, row positions and bar lengths from it. Use one group per row that holds the bar and the name.",
    },
    result: "A 6 second ranking race where rows overtake each other smoothly.",
    features: ["Derived tracks", "Parent groups", "Orthographic camera"], aspect: 16 / 9, still: 5.9,
  },

  // Game prototypes
  {
    id: "lane-runner", category: "games", title: "Three-lane runner",
    summary: "Arrow keys change lane while crates stream toward you.",
    interactive: "Click the preview, then use the left and right arrow keys.",
    brief: {
      scene: "A long three-lane road running away from the camera with lane stripes. A rounded green box is the player near the camera. Orange crates stream toward the player down each lane at different speeds and never stop.",
      look: "Golden-hour rig, sky background with a little fog, matte road, glossy green player with a short glowing spark trail behind it.",
      camera: "Landscape 1280 x 720, 50 degree lens behind and above the player.",
      motion: "Crates are path-follower instances on one looping path per lane. The player is controlled by a state machine with states left, mid and right: ArrowLeft and ArrowRight move one lane with a snappy spring.",
      details: "Use state_machines with key triggers, not code that runs per frame. Keep the player on the same z position. No collision logic is needed for this prototype.",
    },
    result: "An endless runner toy where the arrow keys swap lanes with a springy slide.",
    features: ["State machine key triggers", "Path followers", "Instances", "Particles"], aspect: 16 / 9, still: 3,
  },
  {
    id: "click-orb-collector", category: "games", title: "Click to pop orbs",
    summary: "Nine floating orbs: hover to swell, click to pop, R to reset.",
    interactive: "Hover over an orb, click to pop it, press R to bring them back.",
    brief: {
      scene: "A 3 x 3 grid of glowing glossy orbs of different colours on a dark purple background, floating gently up and down at slightly different speeds. A hint line at the bottom: \"click an orb, press R to reset\".",
      look: "Neon-rim rig, glossy plastic with some emission, bloom.",
      camera: "Landscape 1280 x 720, 40 degree lens, fixed and straight on.",
      motion: "One state machine per orb with states idle, hover and popped. Hover enter and leave swell and relax the orb with springs. Click while hovering pops it (scale and opacity to zero). The R key returns popped orbs to idle.",
      details: "Mark every orb interactive. Generate the nine orbs, their tracks and their state machines in a loop. No score counter is needed.",
    },
    result: "A tiny pointer game that proves input works without a single line of runtime code.",
    features: ["Interactive nodes", "Hover and click triggers", "Springs", "Per-node state machines"], aspect: 16 / 9, still: 2,
  },
  {
    id: "marble-pachinko", category: "games", title: "Marble pachinko",
    summary: "Marbles drop through a peg board into bins, simulated once and scrubbable.",
    brief: {
      scene: "A tall wooden peg board in portrait: a navy back panel, two side walls, six staggered rows of chrome pegs and eight bins at the bottom made by thin dividers. Twenty-four coloured marbles are released at the top one by one, 0.35 seconds apart, from slightly different x positions.",
      look: "Three-point rig, navy gradient background, warm wood, chrome pegs, glossy marbles.",
      camera: "Portrait 1080 x 1350, 40 degree lens, fixed, framing the whole board.",
      motion: "Use rigid-body physics: pegs, walls and dividers are static bodies; marbles are dynamic with bounce 0.45, low friction and a start time each.",
      details: "Pegs are cylinders rotated to face the camera. Place every body at the top level, not under a moving group. Spread release x positions with a deterministic formula, not Math.random.",
    },
    result: "A 10 second pachinko run that always plays out the same way.",
    features: ["Rigid bodies", "Static colliders", "Per-body start time", "Determinism"], aspect: 1080 / 1350, still: 6,
  },
  {
    id: "memory-tiles", category: "games", title: "Memory tiles",
    summary: "A 4 x 3 grid of face-down tiles that flip when clicked.",
    interactive: "Click a tile to flip it. Press R to flip every tile face down.",
    brief: {
      scene: "Twelve square tiles in a 4 x 3 grid, each with a blue ceramic back and a coloured glossy face. Six colours appear twice in a shuffled order that is fixed in the code. Hint text at the bottom: \"click a tile, press R to flip all back\".",
      look: "Studio soft rig, dark navy radial background.",
      camera: "Landscape 1280 x 720, 40 degree lens, fixed and straight on.",
      motion: "Each tile is a group with a face and a back child, starting rotated 180 degrees about y so the back shows. A state machine per tile flips it to 0 degrees on click with ease-out-back over 0.45 seconds, flips back on another click, and flips back on key R.",
      details: "Mark every tile group interactive. Leave a little gap between the face and back so they do not flicker.",
    },
    result: "A clickable flip-card grid, ready to be extended into a real memory game.",
    features: ["Interactive groups", "Click and key triggers", "Rotation set values"], aspect: 16 / 9, still: 1,
  },

  // Generative art
  {
    id: "phyllotaxis-bloom", category: "generative", title: "Phyllotaxis bloom",
    summary: "300 beads placed by the golden angle with a rainbow sweep.",
    brief: {
      scene: "300 small spheres on a sunflower-seed spiral: bead i sits at radius 0.28 times the square root of i and angle i times the golden angle. Bead size grows slowly from the centre outward. Hue sweeps from red at the centre to violet at the edge.",
      look: "Solid near-black background, studio soft rig, glossy beads with a touch of emission, bloom with a high threshold.",
      camera: "Square 1080 x 1080, 40 degree lens, straight on at distance 11.",
      motion: "The whole spiral turns one full revolution about the viewing axis in 12 seconds, linear, so the loop is seamless.",
      details: "Compute positions and colours in TypeScript (write a small hsl-to-hex helper). Parent every bead to one group and rotate only the group.",
    },
    result: "A hypnotic 12 second loop of a rainbow spiral.",
    features: ["Procedural nodes", "Per-node colour", "Group rotation", "Seamless loop"], aspect: 1, still: 3,
  },
  {
    id: "ring-tunnel", category: "generative", title: "Neon ring tunnel",
    summary: "Forty rings and a camera that flies straight down the middle.",
    brief: {
      scene: "Forty thin neon rings spaced 2.2 units apart along the negative z axis, every one slightly different in radius and alternating cyan and pink, each with a small tick mark on its edge.",
      look: "Almost black, dense fog, neon-rim rig at half strength, strong bloom and a hint of chromatic aberration.",
      camera: "Portrait 1080 x 1350, 70 degree lens. Fly the camera from z = 6 to z = -30 over eight seconds with ease-in-out-sine while its look-at point travels ahead of it.",
      motion: "Rings counter-rotate: odd rings turn +90 degrees and even rings turn -90 degrees over the eight seconds.",
      details: "Rings face the camera, so put each torus on a child node rotated 90 degrees about x and rotate the parent about z. Generate all rings in a loop.",
    },
    result: "A vertical 8 second fly-through that feels like a wormhole.",
    features: ["Camera tracks", "Fog", "Chromatic aberration", "Generated nodes"], aspect: 1080 / 1350, still: 4,
  },
  {
    id: "seeded-skyline", category: "generative", title: "Seeded skyline",
    summary: "A 14 x 14 city of towers from one seed constant, lit at dusk.",
    brief: {
      scene: "A city grid of box towers, 14 x 14 cells, about 18 percent of cells left empty. Towers near the centre are taller. Each tower gets a width between 0.55 and 0.85 and a colour from five muted blue-violet tones.",
      look: "Golden-hour rig, a sky background with light fog, a dark ground plane, ceramic towers, light bloom.",
      camera: "Landscape 1920 x 1080, 36 degree lens, slow orbit.",
      motion: "Only the camera moves. Loop the scene.",
      details: "Use a seeded pseudo-random function with one SEED constant at the top so changing the number gives a new city. Never use Math.random. Put heights in a single calculation so the skyline silhouette is easy to tune.",
    },
    result: "A different, reproducible city for every seed.",
    features: ["Deterministic randomness", "Per-node colour", "Camera orbit", "Sky and fog"], aspect: 16 / 9, still: 3,
  },
  {
    id: "particle-aurora", category: "generative", title: "Particle aurora",
    summary: "Two layers of light curtains over a dark ridge and a starfield.",
    brief: {
      scene: "A dark mountain ridge in the distance under a navy-to-blue gradient sky with a starfield. Two layers of vertical light curtains rise behind the ridge: one green-cyan, one violet-pink.",
      look: "Each curtain is a particle system from a long thin box emitter that shoots particles straight up with a tiny spread, a short stretch and a colour gradient that fades to transparent. Strong bloom, moonlight rig, light fog.",
      camera: "Landscape 1920 x 1080, 55 degree lens, looking slightly up, drifting sideways a metre and back over 10 seconds.",
      motion: "Particles are deterministic and loop with the timeline. Use different seeds for the two layers.",
      details: "Terrain with the ridged option for the ridge. A few thousand particles in total at most.",
    },
    result: "A calm 10 second night sky loop.",
    features: ["Particle emitters", "Colour over life", "Terrain", "Starfield preset"], aspect: 16 / 9, still: 4,
  },

  // Physics
  {
    id: "glass-pane-smash", category: "physics", title: "Glass pane smash",
    summary: "A chrome ball punches through a pane that shatters into chunks.",
    brief: {
      scene: "A glass pane between two dark posts on a brushed-metal floor. A chrome ball flies at it from the camera side. The pane breaks into a 9 x 7 grid of chunks.",
      look: "Glass preset tinted pale blue, dramatic noir rig, bloom, vignette. A burst of orange sparks at the moment of impact.",
      camera: "Landscape 1920 x 1080, 38 degree lens from the front right and close, aimed at the pane.",
      motion: "Ball: dynamic body, 30 kg, initial velocity about 12 m/s toward the pane. Pane: shatter starts at 0.9 seconds, speed 5, bursting away from a point in front of it. Sparks fade in exactly at impact.",
      details: "Use the shatter field on the pane rather than building chunks by hand. Keep posts as static bodies.",
    },
    result: "A 4 second slow-feeling smash with a spark burst.",
    features: ["Shatter", "Rigid bodies", "Sparks preset", "Opacity track"], aspect: 16 / 9, still: 2,
  },
  {
    id: "box-tower-collapse", category: "physics", title: "Block tower collapse",
    summary: "A 4-wide, 6-high tower of blocks takes a chrome ball hit.",
    brief: {
      scene: "A tower of wooden blocks, 4 wide by 6 high, each row offset half a block from the one below. A heavy chrome ball rolls in from the left and hits it. The ground is gravel.",
      look: "Golden-hour rig, sky background, three wood tones chosen by block position, light vignette.",
      camera: "Landscape 1920 x 1080, 40 degree lens from the front right.",
      motion: "Blocks are 1 kg bodies with friction 0.7 and little bounce. The ball is 40 kg, starts at 0.5 seconds with a velocity of 14 m/s along +x.",
      details: "Generate the blocks in two nested loops. Use a single wood material and tint each block with its node colour. Raise ground friction so blocks settle.",
    },
    result: "A 5 second collapse that plays out identically every time.",
    features: ["Rigid-body stacking", "Friction and mass", "Node colour tint"], aspect: 16 / 9, still: 2.5,
  },
  {
    id: "cloth-banner", category: "physics", title: "Banner in the wind",
    summary: "A silk banner pinned to a pole and waving.",
    brief: {
      scene: "A tall metal flagpole with a gold knob on gravel ground. A red banner, 4.2 x 2.4 units, is pinned along its left edge to the pole.",
      look: "Golden-hour rig, sky background, a subtle sheen on the fabric, light bloom.",
      camera: "Landscape 1920 x 1080, 38 degree lens, fixed, framing the pole and the banner with sky behind.",
      motion: "Cloth simulation with the flag preset, a steady 5 m/s wind blowing mostly along +x with some turbulence.",
      details: "Use the cloth field on a node with 28 x 16 segments and a left-edge pin. Make the cloth material double sided. Place the node so the pinned edge touches the pole.",
    },
    result: "A rippling banner for a launch or event card.",
    features: ["Cloth", "Wind", "Pins", "Double-sided material"], aspect: 16 / 9, still: 3,
  },
  {
    id: "flood-harbor", category: "physics", title: "Flooding harbour basin",
    summary: "Water pours into a stone basin and lifts crates and a boat.",
    brief: {
      scene: "A square stone basin (four low walls) on sandy ground. Water pours in from a source in one corner. Five wooden crates and a small red boat with a white cabin sit on the dry floor.",
      look: "Golden-hour rig, sky background, stucco walls, teal reflective water with gentle waves.",
      camera: "Landscape 1920 x 1080, 40 degree lens from above and to one corner.",
      motion: "Use the flood simulation with one source (radius about 1, rate about 7, starting at 0.3 seconds). Crates and the boat are bodies with buoyancy so they lift and drift as the level rises.",
      details: "Walls are static bodies. Give the boat a hull and a cabin as separate bodies with the same buoyancy.",
    },
    result: "An 8 second flood where floating objects rise with the water.",
    features: ["Flood", "Buoyancy", "Static colliders", "Water material"], aspect: 16 / 9, still: 6,
  },

  // Worlds and splats
  {
    id: "lantern-alley-splats", category: "worlds", title: "Lantern alley in splats",
    summary: "A moonlit alley built only from signed-distance splat shapes.",
    brief: {
      scene: "A narrow alley at night: a ground slab, a tall brick-coloured building on the left and a slate building on the right, one glowing window, and two street lamps with warm glowing bulbs.",
      look: "Build everything with splats: box, cylinder and sphere shapes with colours, a subtract shape for the window and emissive shapes for the lamps. Moonlight comes from a blue sun, a violet sky and two warm point lamps. Gradient background, no rig.",
      camera: "Landscape 1920 x 1080, 34 degree lens, slow dolly in.",
      motion: "Only the camera moves.",
      details: "Set tone mapping to none, vignette 0 and msaa 1 as the splat renderer expects. Keep splat spacing near 0.07 and the ground a little coarser.",
    },
    result: "A soft, painterly night street. The splats bake on load, which takes a few seconds in the browser.",
    features: ["Gaussian splats", "SDF shapes", "Splat lighting", "Emissive splats"], aspect: 16 / 9, still: 3, validate: "cli",
  },
  {
    id: "lagoon-atoll", category: "worlds", title: "Lagoon atoll",
    summary: "A ring of dunes around a flat blue lagoon, with a slow orbit.",
    brief: {
      scene: "A terrain ring around a flat lagoon, with a calm reflective sea around it, 140 low rocks and 90 small shrubs scattered by slope.",
      look: "Golden-hour rig, a sky with light cloud, light fog, gravel-textured sand, rock preset, flat-shaded green shrubs, a water material with gentle waves. AgX tone mapping, light bloom.",
      camera: "Landscape 1920 x 1080, 40 degree lens high and far, slow orbit.",
      motion: "Camera orbit only. Loop the scene.",
      details: "Use terrain geometry with a flat area, and on_terrain instances for the rocks and shrubs so each is one draw call. Limit shrubs to gentle slopes.",
    },
    result: "A toy-diorama island you can orbit forever.",
    features: ["Terrain", "Scatter on terrain", "Water", "Sky and clouds"], aspect: 16 / 9, still: 5,
  },
  {
    id: "desert-dusk-flyover", category: "worlds", title: "Desert dusk reveal",
    summary: "Ridged dunes under a glowing sky, a crane-up camera move.",
    brief: {
      scene: "A wide desert of ridged dunes with 260 rock chunks scattered on gentle slopes and a thin haze of drifting dust.",
      look: "Golden-hour rig, a low sun with soft cloud and an orange horizon glow, light fog, sand-coloured gravel and reddish rock. AgX tone mapping, bloom, light grain and vignette.",
      camera: "Landscape 1920 x 1080, 46 degree lens starting near the ground and cranes up over eight seconds with an ease-in-out-sine.",
      motion: "The camera crane-up preset is the only motion.",
      details: "Use one ridged terrain and on_terrain instances for the rocks. Dust is a smoke particle preset with soft sand colours that fade out.",
    },
    result: "An 8 second establishing shot of an endless desert at sunset.",
    features: ["Ridged terrain", "Sky glow", "Crane-up move", "Particles"], aspect: 16 / 9, still: 5,
  },
  {
    id: "lighthouse-night", category: "worlds", title: "Lighthouse in a storm",
    summary: "A lighthouse on a rock, a sweeping beam, spray and light shafts.",
    brief: {
      scene: "A lighthouse (a white tapered cone with a red band) on a grey rock in a dark rolling sea. A glowing lantern sits on top and a translucent beam sweeps around it. Spray hangs around the rock.",
      look: "Moonlight rig, a stormy purple-blue sky, scattering fog, a mirror-like dark sea with larger waves. Strong bloom plus screen-space light rays from the lantern.",
      camera: "Portrait 1080 x 1350, 40 degree lens from slightly right of the tower.",
      motion: "The beam pivots a full 360 degrees in 8 seconds, linear, for a seamless loop.",
      details: "Make the beam an additive, unlit, very faint cone that does not cast shadows, hung off a pivot node at the lantern.",
    },
    result: "A moody portrait loop with a sweeping beam.",
    features: ["Water", "Scatter fog", "Light rays", "Additive material"], aspect: 1080 / 1350, still: 2,
  },

  // Motion graphics and explainers
  {
    id: "kinetic-title-card", category: "motion", title: "Kinetic title card",
    summary: "Three lines of type with different entrance presets.",
    brief: {
      scene: "A flat portrait title card on a deep purple gradient: a small monospace kicker \"NEW FROM THE LAB\", the big line \"Make it\" in white, the bigger word \"move.\" in hot pink, a thin white rule that draws out under it, and a footer line \"typed scenes, rendered by Rust\".",
      look: "Unlit flat colours. Orthographic camera, no lights.",
      camera: "Orthographic, height 12 world units, portrait 1080 x 1350.",
      motion: "Kicker uses the typewriter entrance, \"Make it\" uses split-flip, \"move.\" uses pop-in and the footer fades up. The rule scales from 0 to full width between 1.4 and 2.2 seconds with ease-out-expo.",
      details: "Every line must fit the frame width. Export for X in portrait without a seamless loop.",
    },
    result: "A 4 second animated title card.",
    features: ["Text animate_in presets", "Orthographic 2D", "Typography fonts"], aspect: 1080 / 1350, still: 3,
  },
  {
    id: "pipeline-explainer", category: "motion", title: "Pipeline explainer diagram",
    summary: "Prompt, Scene, Render: boxes light up in order while a packet travels.",
    brief: {
      scene: "A horizontal flow diagram with the title \"How an agent ships a scene\" and three rounded boxes joined by two small arrows: Prompt (plain English), Scene (typed TypeScript) and Render (same frame, every time). Each box has a bold name and a smaller subtitle.",
      look: "Flat unlit colours: blue, violet and mint boxes with dark ink text on a dark gradient. Orthographic camera.",
      camera: "Orthographic, height 10, landscape 1920 x 1080.",
      motion: "Boxes start dim and a little small; they light up and pop with ease-out-back one after another about 1.3 seconds apart. Arrows brighten after each box. A pink packet travels from the first box to the second to the third, pausing briefly in the middle.",
      details: "Generate boxes and tracks from one array of steps. Keep all text inside its box.",
    },
    result: "A 5 second diagram that teaches the flow without narration.",
    features: ["Diagrams from data", "Opacity and scale tracks", "Orthographic 2D"], aspect: 16 / 9, still: 4,
  },
  {
    id: "stat-slide", category: "motion", title: "Big-stat slide",
    summary: "A 16:9 presentation slide with one counting number.",
    brief: {
      scene: "A presentation slide: a small monospace eyebrow \"WHAT CHANGED\", a huge lime stat \"4.2x\" that counts up from 0 with one decimal, a supporting sentence \"faster to first render than hand-written scene graphs\" and a small grey source line.",
      look: "Flat unlit colours on a dark blue diagonal gradient. A short lime rule above the eyebrow.",
      camera: "Orthographic, height 10, 1920 x 1080.",
      motion: "The rule draws in first, the stat counts for 1.6 seconds, the sentence fades up.",
      details: "Left-align all text on a shared left margin. Add an export with the slide_16x9 preset and no seamless loop. Replace the placeholder numbers with your own.",
    },
    result: "A 4 second slide you can export as video or a still.",
    features: ["Counter with decimals", "Slide export preset", "Left-aligned text"], aspect: 16 / 9, still: 3.5,
  },
  {
    id: "loop-logo-sting", category: "motion", title: "Looping logo sting",
    summary: "A chrome mark, a tilted neon halo and sparkles in a perfect loop.",
    brief: {
      scene: "A chrome torus knot as a placeholder logo mark at the centre, a thin pink neon ring tilted around it, a cloud of sparkles and the caption \"built by an agent\".",
      look: "Neon-rim rig, a purple radial-gradient background, strong bloom, vignette.",
      camera: "Square 1080 x 1080, 34 degree lens, fixed.",
      motion: "Six second seamless loop: the mark makes one full turn about y, the ring makes one full turn about z, and the mark breathes between full size and 112 percent size.",
      details: "Export for X as a 1:1 seamless loop. Every track must end where it starts.",
    },
    result: "A looping sting you can put on a profile, a post or the end of a video.",
    features: ["Seamless loop export", "Chrome preset", "Sparkles", "Bloom"], aspect: 1, still: 2,
  },
  // Slides and presentations
  {
    id: "slide-wakes-up", category: "slides", title: "The slide that wakes up",
    summary: "A plain bullet slide that turns out to be a card floating in a 3D world.",
    brief: {
      scene: "A plain off-white 16:9 slide card (8 x 4.5 units, thin rounded box) with the title \"Q3 update\" and three bullet points in dark text, laid out on the card as children of it. Behind it, a glowing blue orb and a field of faint sparkles.",
      look: "Soft studio light rig, a dark navy radial-gradient background, light bloom and vignette, AgX tone mapping. Give the card a little emissive so it reads as a white slide.",
      camera: "16:9, 8 seconds. Start with a narrow 20 degree lens straight on so the card fills the frame like a normal slide. Animate the camera with $camera tracks (position, fov, look_at).",
      motion: "At 2 seconds the bullets drop and fade one after another. From 2.4 to 5.6 seconds the camera pulls back and up to a 36 degree lens while the card tilts away, the orb rises from below and grows, then the extruded chrome headline \"Not another slide.\" drops in above everything with drop_in.",
      details: "Keep the first two seconds a believable, boring slide. Put the headline high enough that it never overlaps the card. Export for X as 16:9, not a loop.",
    },
    result: "An 8 second clip that starts as a dull slide and ends as a 3D scene. Good as a talk opener.",
    features: ["Camera tracks", "Parent groups", "Extruded text", "drop_in", "Sparkles"], aspect: 16 / 9, still: 6.5,
  },
  {
    id: "title-slide-3d-type", category: "slides", title: "3D title slide",
    summary: "An opening slide with extruded metal type, a drawn-on accent line and a slow push in.",
    brief: {
      scene: "A title slide: the words \"Build in 3D\" as extruded 3D text (display_black, depth about 0.3) centred above a thin pink accent line, a subtitle \"Typed scenes your agent can write\" under it, and a small monospace speaker line \"YOUR NAME · DECEMBER 2026\" in the bottom-left corner. A dark matte floor just below the title.",
      look: "Three-point light rig, brushed-metal type, a deep purple radial-gradient background, light bloom and vignette, AgX tone mapping.",
      camera: "16:9, 6 seconds, 30 degree lens, a slow push in with a $camera position track.",
      motion: "The title letters drop in one by one with drop_in. The accent line is a stroked line shape that draws on with a trim_end track from 1 to 1.9 seconds. The subtitle and speaker line fade up after it.",
      details: "Size the title so it sits inside the frame with margin at the start of the push. Use the slide_16x9 export preset.",
    },
    result: "A 6 second title slide to open a deck or a talk recording.",
    features: ["Extruded text", "Text entrances", "Stroke draw-on", "Camera tracks"], aspect: 16 / 9, still: 4,
  },
  {
    id: "product-spec-slide", category: "slides", title: "3D product slide",
    summary: "Copy and counting specs on the left, a turning 3D phone on the right.",
    brief: {
      scene: "A two-column product slide. Left column, left-aligned: a small cyan monospace eyebrow \"INTRODUCING\", the name \"Halo One\", a one-line pitch, and three spec rows (38 h battery, 182 g weight, 4 colours) where each number counts up with a text counter and a dimmer label sits beside it. Right column: a phone built from a brushed-metal rounded box, a slightly emissive dark-blue screen and a glass camera lens, floating above a low ceramic disc.",
      look: "Soft studio light rig, a dark blue-grey linear-gradient background, unlit text so it reads like slide copy, light bloom and vignette, AgX tone mapping.",
      camera: "16:9, 6 seconds, 32 degree lens, fixed. Keep every line of copy inside the frame with a margin.",
      motion: "The name and pitch fade up, the spec counters start one after another, and the phone settles into place with ease_out_back and makes one full turn in 6 seconds.",
      details: "Group the phone parts under one parent so they turn together. Use the slide_16x9 export preset.",
    },
    result: "A product slide for a launch deck, with the product actually in 3D.",
    features: ["Dynamic text counters", "Parent groups", "Material presets", "Unlit text"], aspect: 16 / 9, still: 5.8,
  },
  {
    id: "data-slide-3d-bars", category: "slides", title: "3D data slide",
    summary: "A headline and a counting takeaway in 2D, with 3D bars and a drawn callout.",
    brief: {
      scene: "A data slide. Left: the headline \"Usage grew every quarter\", a big \"+64%\" that counts up from 0, and a small label \"year on year, weekly active teams\". Right: four glossy 3D bars for Q1 to Q4 (values 1.3, 1.9, 2.6, 3.8) on a dark base slab, with quarter labels under them. The Q4 bar is gold, the rest blue. A thin gold callout line with the label \"record quarter\" points at the top of the Q4 bar.",
      look: "Soft studio light rig, a dark navy linear-gradient background, unlit text, light bloom and vignette, AgX tone mapping.",
      camera: "16:9, 6 seconds, 32 degree lens, slightly above the bars, fixed.",
      motion: "Generate the bars and their tracks in a loop from the data. Each bar grows from the base with ease_out_back (scale y with a matching position track so the bottom stays put), staggered by 0.35 seconds. The callout line draws on with trim_end after the last bar lands, and its label fades up.",
      details: "Keep the callout clear of the big number. Use the slide_16x9 export preset.",
    },
    result: "A data slide where the chart is 3D and the copy stays crisp and flat.",
    features: ["Derived tracks", "Dynamic text counters", "Stroke draw-on", "Material presets"], aspect: 16 / 9, still: 5,
  },
  {
    id: "deck-flythrough", category: "slides", title: "Deck fly-through with transitions",
    summary: "Three slides in 3D space, joined by a whip pan, a wipe and a final pull back.",
    brief: {
      scene: "Three slide cards (8 x 4.5 rounded boxes) placed in 3D space in a loose row: a dark title slide \"The plan\", a light slide \"How it works\" with a three-step diagram (Prompt, Scene, Frame as coloured circles linked by lines), and a yellow slide with a big \"3x\" and \"faster reviews\". Every slide's text and diagram are children of its card. A sparse starfield behind them.",
      look: "Soft studio light rig, a dark radial-gradient background, light bloom and vignette, AgX tone mapping.",
      camera: "16:9, 12 seconds, as a shots list: title (3 s, slow push), diagram (3 s, whip pan transition into it), number (2.5 s, a yellow wipe transition into it), then a 3.5 s pull back to a wide shot that shows the whole deck. Keep each slide inside the frame with a margin.",
      motion: "During the diagram shot the circles pop in one by one and the links between them draw on with trim_end. During the number shot the 3x counts up from 1x.",
      details: "Shot durations must add up to the timeline duration and land on whole frames. Export for X as 16:9, not a loop.",
    },
    result: "A 12 second deck trailer that moves between slides like a camera, not a slideshow.",
    features: ["Shots", "Whip and wipe transitions", "Stroke draw-on", "Parent groups"], aspect: 16 / 9, still: 11,
  },
  {
    id: "keynote-reveal", category: "slides", title: "Keynote reveal",
    summary: "\"One more thing.\" on black, a white flash cut, and a product rising into a spotlight.",
    brief: {
      scene: "Shot one: the words \"One more thing.\" on pure black. Shot two: a dark stage with a low plinth, a holographic orb with a thin neon band around it rising from below the plinth, the name \"Orb\" in extruded chrome type behind it, the tagline \"Sees the room. Hears the room.\" in front, and a few sparkles.",
      look: "Dramatic noir light rig plus one white spot light from above on the plinth, a black background, a dark matte floor, bloom and vignette, AgX tone mapping.",
      camera: "16:9, 8 seconds, as a shots list: a 2.5 s static shot of the words (put them somewhere else in the world, away from the stage), then a 5.5 s shot that pushes in on the plinth with a white flash transition into it.",
      motion: "The words fade up. After the cut the orb rises with ease_out_back and turns slowly, the name flips in with flip_in, and the tagline fades up last.",
      details: "Nothing from the stage should be visible in shot one. Export for X as 16:9, not a loop.",
    },
    result: "An 8 second keynote-style reveal for a launch post or the end of a talk.",
    features: ["Shots", "Flash transition", "Spot lights", "Extruded text", "flip_in"], aspect: 16 / 9, still: 6.5,
  },
]

const opening = (p) => `Build "${p.title}" with Motion SDK.

Use the @motion-sdk/scene package (typed TypeScript with defineScene). Start by reading https://motionsdk.dev/llms.txt, and use the motion-sdk skill if you have it. Install with: npm i @motion-sdk/scene @motion-sdk/core`

const closing = (p) => `Finish:
- Save the scene as scene.ts with \`export default scene\`.
- Run \`tsc --noEmit\` and fix every type error.
- ${p.validate === "cli"
    ? "Write the scene to scene.json (JSON.stringify(scene)) and run `motion-sdk validate scene.json --final`. validate() in @motion-sdk/core does not know splats, the CLI does."
    : "Run `validate(scene, { final: true })` from @motion-sdk/core/validate on it."} Fix every issue, using each issue's suggested_fix.
- Look at it before you call it done. With the motion-sdk CLI, write scene.json (JSON.stringify(scene)) and render stills near the start, middle and end (\`motion-sdk render scene.json -t 2 -o frame.png\`); without it, play the scene with createPlayer from @motion-sdk/core in a browser. Fix one problem per pass.
- Do not add features I did not ask for.`

/** The full text a user copies: shared opening, the brief, shared closing. */
export function promptText(p) {
  const b = p.brief
  const lines = [
    `Scene: ${b.scene}`,
    b.look && `Look: ${b.look}`,
    b.camera && `Camera: ${b.camera}`,
    b.motion && `Motion: ${b.motion}`,
    b.details && `Details: ${b.details}`,
  ].filter(Boolean)
  return `${opening(p)}\n\n${lines.join("\n\n")}\n\n${closing(p)}`
}

/** Text prefilled in the share-to-X dialog. No handles. */
export function shareText(p) {
  return `${p.title}: a copy-paste prompt that makes an agent build this 3D scene as typed TypeScript with Motion SDK.`
}

export const siteUrl = "https://motionsdk.dev"
