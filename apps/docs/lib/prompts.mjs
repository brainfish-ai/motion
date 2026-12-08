// The prompt library on /prompts. Every prompt has a reference scene in
// examples/ts/prompts/<id>.ts (typed TypeScript, the kind of file an agent
// should produce from the prompt). scripts/prepare.mjs serializes each one to
// public/prompts/<id>.json for the live preview; scripts/check-prompts.mjs
// fails the build when a scene no longer validates or a prompt is incomplete.
//
// A prompt's `brief` is the part that changes; `promptText()` wraps it in the
// shared opening, the shared art direction and the shared closing, so every
// prompt asks the agent for typed TypeScript with @motion-sdk/scene, one
// consistent look, and a validate/render loop.

/**
 * @typedef {{ id: string, title: string, blurb: string }} Category
 * @typedef {{ scene: string, look?: string, camera?: string, motion?: string, details?: string, avoid?: string }} Brief
 * @typedef {{ id: string, category: string, title: string, summary: string, brief: Brief, result: string, features: string[], aspect: number, still: number, interactive?: string, validate?: "cli" }} Prompt
 */

/** @type {Category[]} */
export const categories = [
  { id: "product", title: "Product showcase", blurb: "One hero object, a real floor, one light and one accent. Shot like a catalogue, not a screensaver." },
  { id: "data", title: "Data visualisation", blurb: "Numbers set like editorial type: one big figure, hairline rules, a single highlighted value." },
  { id: "games", title: "Game prototypes", blurb: "Playable toys with a designed frame: keyboard and pointer input through state machines and baked physics." },
  { id: "generative", title: "Generative art", blurb: "Seeded, deterministic systems in two neutrals and one accent. Restraint makes the pattern read." },
  { id: "physics", title: "Physics", blurb: "Shatter, collapse, cloth and water in a calm studio. Simulated once, then scrubbable." },
  { id: "worlds", title: "Worlds and splats", blurb: "Terrain, water, fog and splats treated like architectural models in haze or at night." },
  { id: "motion", title: "Motion graphics and explainers", blurb: "Kinetic type, diagrams and loops on a grid, flush left, with one eased move." },
  { id: "slides", title: "Slides and presentations", blurb: "Slides that mix editorial 2D layout with real 3D objects, cuts and one choreographed camera." },
]

/**
 * The shared art direction every prompt bakes in. examples/ts/prompts/_art.ts
 * holds the same values as code; keep the two in step.
 */
export const artDirection = {
  palette: [
    { name: "Ink", hex: "#0e0e0c", use: "dark backgrounds" },
    { name: "Ink 2", hex: "#1b1a17", use: "dark surfaces" },
    { name: "Bone", hex: "#ece7dd", use: "light backgrounds, type on ink" },
    { name: "Stone", hex: "#8c877e", use: "secondary type, labels" },
    { name: "Hairline", hex: "#3a3833", use: "rules on ink" },
    { name: "Vermilion", hex: "#ff4a1c", use: "the one accent" },
  ],
  text: `Art direction (shared by every prompt in this library; follow it unless the brief overrides a value):
- Palette: ink #0e0e0c for dark backgrounds, ink-2 #1b1a17 for dark surfaces, bone #ece7dd for light backgrounds and type on ink, stone #8c877e for secondary type, hairline #3a3833 for rules. One accent, vermilion #ff4a1c, on one thing per frame. No other hues and no gradients: backgrounds are solid.
- Type: display_black for the one big idea, tracked tight (letter_spacing -0.03 to -0.05); inter for copy; jetbrains_mono in capitals with letter_spacing 0.14 for small labels. Few sizes with big jumps: in an orthographic frame 10 units tall use display 2.2, headline 0.8, body 0.3, label 0.18 (scale them with the visible frame height in perspective shots). Text is flush left on the margin, never centred by default, and uses unlit materials.
- Grid: a 6 percent margin on every side. A small mono tag sits top left and an index or date top right. Leave at least 40 percent of the frame empty.
- Light (3D): build your own lights (they replace the default studio rig): a warm key #fff1e2 from the upper left that casts soft shadows, a cool rim #d6e0ff from behind, ambient around 0.15. Objects stand on a real floor and cast a shadow. Give the floor a low specular (about 0.12) and fog the same colour as the background so the floor melts into it.
- Camera: 28 to 34 degree lenses. One eased move per shot (ease_in_out_quart, or ease_out_expo for arrivals) with a hold at each end. No constant orbits.
- Post: neutral tone mapping so the hex values render as written, grain about 0.05, vignette under 0.2, bloom only for real light sources.
- Avoid: neon, glow orbs, sparkles or particles as filler, rainbow palettes or a second accent, gradients, chrome by default, centred mid-size text, objects floating with no ground, emoji, generic copy ("Welcome", "Lorem ipsum"), chromatic aberration, lens flares.`,
}

/** @type {Prompt[]} */
export const prompts = [
  // Product showcase
  {
    id: "gold-knot-turntable", category: "product", title: "Gold object on a plinth",
    summary: "One gold object turning on an ink plinth in a bone studio. Locked camera, seamless loop.",
    brief: {
      scene: "A polished gold torus knot (radius 0.55, tube 0.19) resting just above a matte ink plinth (#1b1a17, a cylinder 1.1 wide and 0.7 tall) on a bone floor. A mono tag top left reads \"OBJECT 01 / 18K GOLD\" with a small vermilion dot under it; \"01\" sits top right in stone.",
      look: "Bone background #ece7dd with bone fog so floor and backdrop read as one seamless cyc. Warm key and cool rim from the shared rig, soft shadow under the plinth. Gold preset with roughness about 0.2, studio reflections for the gold only. Shallow depth of field focused on the knot.",
      camera: "Square 1080 x 1080, 30 degree lens, slightly above the object, locked off. The knot sits in the middle third with clear air above it.",
      motion: "The knot turns exactly 360 degrees in 8 seconds, linear, so the loop is seamless. Nothing else moves.",
      details: "Three objects in total. Export for X as a seamless 1:1 loop.",
      avoid: "Bobbing, orbiting cameras, gradient backdrops, sparkles, a second accent colour.",
    },
    result: "An 8 second seamless loop: a gold knot on an ink plinth in a warm bone studio, with a mono tag on the grid.",
    features: ["Custom light rig", "Seamless cyc with fog", "Depth of field", "Seamless loop"], aspect: 1, still: 2,
  },
  {
    id: "glass-bottle-spotlight", category: "product", title: "Glass bottle in a spotlight",
    summary: "A clear bottle with vermilion liquid under one overhead spot, a cool rim on the glass, a slow push-in.",
    brief: {
      scene: "A clear glass bottle built from cylinders (body, neck, an ink cap #1b1a17) holding a vermilion liquid (#d23d17), standing right of centre on an ink floor. Top left, flush on the margin: a vermilion mono tag \"NO. 04 / EAU DE PARFUM\", the name \"Ember\" in display_black bone, and a stone line \"Smoke, citrus, cedar.\"",
      look: "Ink background #0e0e0c with matching fog. One warm overhead spot (#fff2e4, 24 degree cone, soft penumbra) makes a pool of light on the floor, and a cool rim (#d6e0ff) from behind traces the glass edges. Very low ambient. Glass preset tinted #f4f1ea.",
      camera: "Portrait 1080 x 1350, 28 degree lens, almost level with the bottle. Slow push-in from 13 to 12.2 units with ease_in_out_quart.",
      motion: "The bottle turns from -20 to +15 degrees over 6 seconds with ease_in_out_quart. The name fades up at 0.6 seconds.",
      details: "Keep the copy inside the 6 percent margin for the whole push-in.",
      avoid: "Sparkles, blue tints, bloom on the glass, a gold cap, text over the bottle.",
    },
    result: "A 6 second portrait product shot: glass edges in a cool rim, a red core, a pool of warm light and quiet type.",
    features: ["Glass", "Custom spot light", "Shots with easing", "Editorial copy block"], aspect: 1080 / 1350, still: 3,
  },
  {
    id: "smart-speaker-launch", category: "product", title: "Speaker launch with a light ring",
    summary: "A fabric speaker in a bone studio, a vermilion ring that breathes, the headline flush left.",
    brief: {
      scene: "A cylindrical charcoal fabric speaker (#2a2925, velvet) with an ink top plate and a thin vermilion ring on top, standing on the right third of a bone floor. Flush left on the margin: a mono tag \"MODEL S / HOME SPEAKER\", a two-line display_black headline \"Hear everything.\" in ink, a short stone hairline, then \"Room-filling sound. One light ring.\" in stone inter. \"01\" top right.",
      look: "Bone background with bone fog (a seamless cyc). Shared warm key and cool rim with a soft shadow. The ring is vermilion with a low emissive glow, not neon.",
      camera: "Landscape 1920 x 1080, 30 degree lens, a little above the top plate so the ring reads. One push-in over 6 seconds with ease_in_out_quart.",
      motion: "The speaker turns from -20 to +10 degrees. The ring's emissive_intensity breathes from 0.3 to 1.4 and back once. The headline fades up line by line from 0.5 seconds.",
      details: "Animate emissive_intensity rather than adding lights. The headline must never overlap the speaker.",
      avoid: "Purple gradients, cyan neon, strong bloom, centred text, a rising bounce.",
    },
    result: "A 6 second launch shot: a calm studio, a speaker turning into its light, a confident headline.",
    features: ["Velvet material", "Animate emissive_intensity", "Flush-left headline", "Shots with easing"], aspect: 16 / 9, still: 2.5,
  },
  {
    id: "unboxing-lid-reveal", category: "product", title: "Unboxing lid reveal",
    summary: "A bone box on ink; the lid lifts away and a gloss-black puck rises out of a vermilion liner.",
    brief: {
      scene: "A bone box (#e4ded2, matte) with a vermilion liner on an ink floor. The lid lifts straight up and out of frame. A gloss-black puck (#1b1a17, roughness 0.3, a short cylinder) rises out of the box and turns slowly.",
      look: "Ink background and fog, the shared warm key and cool rim, a soft shadow beside the box. The liner is the only colour.",
      camera: "Square 1080 x 1080, 30 degree lens, a high three-quarter view. One slow settle toward the box over 6 seconds with ease_in_out_quart.",
      motion: "Lid: 0.4 to 1.8 seconds, ease_in_out_quart, rising and turning a little. Puck: rises from 1.6 to 3.2 seconds with ease_out_expo, then turns until the end.",
      details: "The lid must never intersect the puck. Keep the liner just below the rim so surfaces do not flicker.",
      avoid: "Holographic gems, sparkles, glow, purple backdrops, bouncy overshoot.",
    },
    result: "A 6 second reveal: lid away, a black object rises from a red liner and holds.",
    features: ["Position and rotation tracks", "Shots with easing", "Ink set"], aspect: 1, still: 3.4,
  },

  // Data visualisation
  {
    id: "bar-chart-rise", category: "data", title: "Bars that grow in",
    summary: "Six matte bars rise one after another on ink. Only the latest month is vermilion.",
    brief: {
      scene: "Six bars for Jan to Jun with values 32, 41, 38, 56, 63 and 79 on an ink floor, set in the right two thirds of the frame. Bars are matte bone (#cfc9bd), the last one vermilion. Above each bar a mono month label in stone and its value in mono bone (the June value in vermilion). Flush left: a mono tag \"MONTHLY ACTIVE USERS / 2026\", the two-line display_black headline \"Up 2.5x since January.\" in bone and a small \"THOUSANDS\" unit label.",
      look: "Ink background with ink fog, the shared rig, soft shadows from the bars onto the floor.",
      camera: "Landscape 1920 x 1080, 30 degree lens, slightly above the chart. A slow settle over 5 seconds with ease_in_out_quart.",
      motion: "Each bar grows from the floor with ease_out_expo, 0.22 seconds after the previous one. Its labels fade in as it tops out and the value counts up from 0.",
      details: "Keep the data in one array at the top of the file and generate every node and track from it. Scale each bar from a parent group on the floor so it grows upward.",
      avoid: "Blue bars, amber highlights, gradients, labels lying flat on the floor, a centred title.",
    },
    result: "A 5 second chart: a confident headline on the left, bars rising on the right, one red month.",
    features: ["Typed TypeScript loops", "Staggered tracks", "Counter text", "Scale from a base group"], aspect: 16 / 9, still: 4,
  },
  {
    id: "radial-equalizer", category: "data", title: "Radial equalizer ring",
    summary: "48 thin bone bars breathe in a travelling wave around a vermilion ring. Seamless loop.",
    brief: {
      scene: "48 thin bone bars (0.1 wide, #d9d3c7) standing on a circle of radius 3 on an ink floor. Inside them a thin vermilion ring lies on the floor (radius 1.7), and inside that the number \"128\" in display_black bone with \"BPM / LIVE\" in mono stone under it, both lying flat on the floor.",
      look: "Ink background and fog, the shared rig, soft shadows from the bars.",
      camera: "Square 1080 x 1080, 30 degree lens, high and in front, locked off.",
      motion: "A 4 second loop. Each bar's height is 0.3 + 1.1 x (0.5 + 0.5 sin(2 pi t / 4 + phase))^2 with phase = 4 pi i / 48, so a wave travels round the ring twice. Sample at every 0.5 seconds and key with ease_in_out_sine so the last frame equals the first.",
      details: "Generate the bars with a for loop and put each on a small group so it scales up from the floor. Export a seamless X loop.",
      avoid: "Neon, alternating cyan and pink, bloom, an orbiting camera.",
    },
    result: "A looping visualiser that reads as a designed object, not a screensaver.",
    features: ["Generated nodes and tracks", "Seamless loop", "Text on the floor", "Custom light rig"], aspect: 1, still: 1,
  },
  {
    id: "kpi-counter-wall", category: "data", title: "KPI counter wall",
    summary: "Three numbers count up in an editorial three-column layout on bone. No cards.",
    brief: {
      scene: "A flat bone page. Top left a mono tag \"Q4 SNAPSHOT / 2026\" with a small vermilion dot, \"04\" top right. A two-line display_black headline in ink: \"Every number moved the right way.\" Under it an ink rule across the full grid, then three columns: a mono label (\"01 / REVENUE\", \"02 / ACTIVE USERS\", \"03 / RETENTION\"), a huge display_black figure ($128,400, 48,210, 94%) and a small stone delta line (\"+18% vs Q3\" and so on). Thin vertical rules separate the columns. Only the retention figure is vermilion.",
      look: "Solid bone #ece7dd, unlit materials only, a touch of grain.",
      camera: "Orthographic, height 10 world units, 1920 x 1080.",
      motion: "The headline fades up line by line. The columns fade and rise 0.3 units into place, 0.25 seconds apart, with ease_out_quart. Each figure counts from 0 over 1.8 seconds with a thousands separator, keeping its prefix and suffix.",
      details: "Keep the data in one array and lay the columns out from the 12-column grid. Every figure must fit its column at full value.",
      avoid: "Cards, rounded boxes, navy gradients, three accent colours, centred text.",
    },
    result: "A 4 second KPI page that looks like an annual report spread.",
    features: ["Orthographic 2D layout", "Dynamic counter text", "Editorial grid", "Opacity and position tracks"], aspect: 16 / 9, still: 3.5,
  },
  {
    id: "leaderboard-race", category: "data", title: "Leaderboard race",
    summary: "Five thin bars trade places on ink; the eventual winner is the only vermilion bar.",
    brief: {
      scene: "A horizontal bar race on ink for Atlas, Borealis, Cirrus, Delta and Ember. A fixed mono rank column (01 to 05) on the left margin, each name in mono caps right-aligned just left of its bar, bars 0.42 tall in bone (#d9d3c7). Cirrus, the eventual winner, is vermilion. A mono tag \"WEEKLY RACE / POINTS\" top left, \"WEEK 14\" top right, a hairline under the header, and the headline \"Cirrus takes the lead.\" in display_black bone that fades in near the end.",
      look: "Solid ink, unlit materials, a touch of grain.",
      camera: "Orthographic, height 10 world units, 1920 x 1080.",
      motion: "Scores are listed at 0, 2, 4 and 6 seconds. At each point every row moves to its rank's slot and every bar stretches to its score, all with ease_in_out_quart. Bars grow from their left edge.",
      details: "Put the score table in TypeScript and derive ranks, row positions and bar lengths from it. One group per row holds the bar and the name.",
      avoid: "Five colours, a centred title, gradients, rounded bars.",
    },
    result: "A 6 second ranking race with quiet type and one red winner.",
    features: ["Derived tracks", "Parent groups", "Orthographic camera"], aspect: 16 / 9, still: 5.9,
  },

  // Game prototypes
  {
    id: "lane-runner", category: "games", title: "Three-lane runner",
    summary: "Arrow keys change lane while bone blocks stream toward a vermilion player on an ink road.",
    interactive: "Click the preview, then use the left and right arrow keys.",
    brief: {
      scene: "A long three-lane road running away from the camera on an ink floor, marked by four thin stone lines. The player is a vermilion rounded box near the camera. Matte bone blocks (#d9d3c7) stream toward the player down each lane at different speeds and never stop.",
      look: "Ink background with ink fog so the road dissolves into the distance. The shared rig with soft shadows under every block.",
      camera: "Landscape 1280 x 720, 38 degree lens (wider than usual so the lanes read), behind and above the player, locked.",
      motion: "Blocks are path-follower instances on one looping path per lane. A state machine with states left, mid and right moves the player one lane per ArrowLeft or ArrowRight with a snappy spring.",
      details: "Use state_machines with key triggers, not per-frame code. Keep the player on the same z position. No collision logic is needed.",
      avoid: "Sky gradients, golden-hour lighting, spark trails, green players, orange crates.",
    },
    result: "An endless runner toy in three colours where the arrow keys swap lanes with a springy slide.",
    features: ["State machine key triggers", "Path followers", "Instances", "Fog"], aspect: 16 / 9, still: 3,
  },
  {
    id: "click-orb-collector", category: "games", title: "Click to pop orbs",
    summary: "Nine gloss-ink spheres in front of a bone wall pop when clicked; one vermilion sphere is the prize.",
    interactive: "Hover over a sphere, click to pop it, press R to bring them back.",
    brief: {
      scene: "A 3 x 3 grid of gloss-ink spheres (#1b1a17, roughness 0.28) on the right of the frame, in front of a bone wall. The centre sphere is vermilion. Flush left: a mono tag \"COLLECT / 09 ORBS\", the display_black headline \"Pop them all.\" in ink, and at the bottom left a mono hint \"CLICK AN ORB. PRESS R TO RESET.\" \"ROUND 01\" top right.",
      look: "A bone wall lifted with a little emission so it reads as #ece7dd, a soft frontal key, a cool rim and studio reflections in the spheres.",
      camera: "Landscape 1280 x 720, 30 degree lens, straight on, locked.",
      motion: "Each sphere drifts up 0.12 units and back over 8 seconds. One state machine per sphere with idle, hover and popped: hover swells it to 1.1 with a snappy spring, a click while hovering pops it (scale and opacity to zero), R returns it.",
      details: "Mark every sphere interactive. Generate the spheres, tracks and state machines in one loop.",
      avoid: "Rainbow orbs, glow, bloom, purple backdrops, centred hint text.",
    },
    result: "A tiny pointer game that looks like a poster and needs no runtime code.",
    features: ["Interactive nodes", "Hover and click triggers", "Springs", "Per-node state machines"], aspect: 16 / 9, still: 2,
  },
  {
    id: "marble-pachinko", category: "games", title: "Marble pachinko",
    summary: "Ink marbles fall through ink pegs on a bone board into bins, one vermilion marble among them.",
    brief: {
      scene: "A tall bone board (#e4ded2) in portrait with ink side walls, six staggered rows of ink pegs and eight bins made by thin ink dividers. Twenty-four gloss-ink marbles drop from the top, 0.35 seconds apart, from slightly different x positions; marble 13 is vermilion. Mono labels above the board: \"PACHINKO / 24 DROPS\" left, \"BIN 1-8\" right.",
      look: "Bone background and floor with bone fog, the shared rig, soft peg shadows on the board.",
      camera: "Portrait 1080 x 1350, 32 degree lens, straight on, locked, framing the whole board inside the margin.",
      motion: "Rigid-body physics: pegs, walls and dividers are static; marbles are dynamic with bounce 0.45, low friction and a start time each.",
      details: "Pegs are cylinders rotated to face the camera. Keep every body at the top level. Spread release x positions with a deterministic formula, not Math.random.",
      avoid: "Wood textures, navy panels, chrome pegs, rainbow marbles.",
    },
    result: "A 10 second pachinko run in ink on bone that always plays out the same way.",
    features: ["Rigid bodies", "Static colliders", "Per-body start time", "Determinism"], aspect: 1080 / 1350, still: 6,
  },
  {
    id: "memory-tiles", category: "games", title: "Memory tiles",
    summary: "A 4 x 3 grid of ink tiles that flip to bone faces with big numerals; one vermilion pair.",
    interactive: "Click a tile to flip it. Press R to flip every tile face down.",
    brief: {
      scene: "A 4 x 3 grid of tiles on the right of an ink frame. Backs are dark (#26241f); faces are bone with a big display_black numeral (\"01\" to \"06\") top left and a small mono \"PAIR n\" label. Pair 01 has vermilion faces with bone type. Three tiles start face up so the poster shows the faces. Flush left: a mono tag \"MEMORY / 06 PAIRS\", the headline \"Find the pairs.\" in display_black bone, and a mono hint at the bottom left.",
      look: "Ink background, the shared rig, studio reflections on the tiles.",
      camera: "Landscape 1280 x 720, 30 degree lens, straight on, locked.",
      motion: "One state machine per tile with down and up states that set rotation; a click flips with ease_out_back in 0.45 seconds, R flips everything back with ease_in_out_quart.",
      details: "Build each tile as a group with a face and a back so it can rotate as one. Shuffle with a fixed array, not Math.random.",
      avoid: "Six bright colours, glossy plastic, navy gradients.",
    },
    result: "A clickable memory board with numerals instead of colours.",
    features: ["Interactive groups", "Click and key triggers", "Rotation set values"], aspect: 16 / 9, still: 1,
  },

  // Generative art
  {
    id: "phyllotaxis-bloom", category: "generative", title: "Phyllotaxis bloom",
    summary: "300 matte beads on the golden angle, graded ink to stone on bone, every 21st bead vermilion.",
    brief: {
      scene: "300 small matte spheres placed by the golden angle (r = 0.28 sqrt(i), angle = i x 137.5 degrees), growing from radius 0.05 to 0.15 outward. Colour runs from ink #1b1a17 at the centre to #a39e94 at the edge; every 21st bead is vermilion, which draws a spiral arm. Mono labels: \"PHYLLOTAXIS / 137.5 DEG\" top left, \"N = 300\" top right, \"EVERY 21ST SEED MARKED\" bottom left.",
      look: "Solid bone background, the shared rig at a little above normal strength, matte beads (roughness 0.7).",
      camera: "Square 1080 x 1080, 30 degree lens, straight on, far enough back that the bloom fills about 70 percent of the frame.",
      motion: "The whole bloom turns 360 degrees in 12 seconds, linear, for a seamless loop.",
      details: "Generate all beads in one loop with per-node colour. Export a seamless X loop.",
      avoid: "Rainbow hues, emission, bloom, a black background.",
    },
    result: "A slow, print-like spiral with a single red arm.",
    features: ["Procedural nodes", "Per-node colour", "Group rotation", "Seamless loop"], aspect: 1, still: 3,
  },
  {
    id: "ring-tunnel", category: "generative", title: "Ring tunnel",
    summary: "32 thin bone rings fading into ink fog, every eighth ring vermilion; the camera glides down it.",
    brief: {
      scene: "A tunnel of 32 thin rings (radius 3, tube 0.018) spaced 3 units apart, each with one small tick. Rings are bone; every eighth ring (and its tick) is vermilion and a little thicker.",
      look: "Ink background with ink fog dense enough that the far rings dissolve. Rings are black with a bone (or vermilion) emission so the fog fades them. No bloom.",
      camera: "Portrait 1080 x 1350, 44 degree lens down the axis. One glide from z 6 to z -40 over 8 seconds with ease_in_out_quart.",
      motion: "Alternate rings turn 45 degrees one way or the other over the 8 seconds, ease_in_out_quart.",
      details: "Generate rings and ticks in a loop. Animate the camera with $camera position and look_at tracks.",
      avoid: "Neon cyan and pink, chromatic aberration, heavy bloom, a fast fly-through.",
    },
    result: "A quiet, graphic tunnel with a red pulse every few metres.",
    features: ["Camera tracks", "Fog", "Emissive materials", "Generated nodes"], aspect: 1080 / 1350, still: 4,
  },
  {
    id: "seeded-skyline", category: "generative", title: "Seeded skyline",
    summary: "A seeded city of matte bone towers under a low warm sun, one vermilion tower. Edit SEED for a new city.",
    brief: {
      scene: "A 14 x 14 grid of box towers on a bone ground, with 18 percent of lots left empty and taller towers toward the centre. Towers use four bone tints (#e4ded2, #d9d3c7, #cfc9bd, #ece7dd); the tallest tower is vermilion. A SEED constant at the top drives a small deterministic random function.",
      look: "Bone background with bone fog, a single low warm sun (#ffe6cc) from the side casting long crisp shadows, a weak cool sky fill. Matte towers. It should read like an architect's white model.",
      camera: "Landscape 1920 x 1080, 30 degree lens, high three-quarter view. One slow arc over 10 seconds with ease_in_out_quart.",
      details: "No Math.random: the same SEED must always give the same city.",
      avoid: "Sky gradients, blue and purple towers, constant orbits, window lights.",
    },
    result: "A deterministic white-model city with one red tower and long shadows.",
    features: ["Deterministic randomness", "Per-node colour", "Shots with easing", "Long shadows"], aspect: 16 / 9, still: 3,
  },
  {
    id: "particle-aurora", category: "generative", title: "Aurora in lines",
    summary: "An aurora drawn in hairlines: curtains of thin additive bone lines over a black ridge, one low vermilion band, a slow wave.",
    brief: {
      scene: "A black ridged terrain across the bottom third. Above it, three curtains of thin vertical lines generated in a loop along gentle S-curves: about 150 bone (#ece7dd) lines, about 120 stone (#8c877e) lines further back, and one short low band of 60 vermilion (#ff4a1c) lines. Each line is a 0.02 wide box hung from a parent so it grows downward. A sparse starfield.",
      look: "Ink background (#0e0e0c) with faint ink fog, unlit additive line materials (opacity about 0.3, accent 0.55), a weak cool moonlight on the ridge, bloom 0.3 at most.",
      camera: "Landscape 1920 x 1080, 34 degree lens looking up past the ridge, the curtains in the middle band of the frame with sky above.",
      motion: "Each line's length breathes on a sine with a phase offset along the curtain, so a slow wave runs across it; the camera drifts side to side. Everything returns to its start for a 10 second loop.",
      details: "Keep the lines thin and evenly spaced so the curtains read like an engraving, not noise.",
      avoid: "Green and purple auroras, thousands of glowing particles, gradients, heavy bloom.",
    },
    result: "A calm night sky with an aurora drawn in fine lines over a black ridge.",
    features: ["Generated nodes", "Additive blending", "Terrain", "Starfield preset"], aspect: 16 / 9, still: 4,
  },

  // Physics
  {
    id: "glass-pane-smash", category: "physics", title: "Glass pane smash",
    summary: "A vermilion ball smashes a clear pane between two bone posts on an ink set. No sparks.",
    brief: {
      scene: "A clear glass pane (#f4f1ea) 3.2 x 2.4 between two matte bone posts on an ink floor. A vermilion ball (radius 0.5) flies in from the front and breaks the pane into baked chunks that fall and scatter on the floor.",
      look: "Ink background and fog, the shared rig a little brighter than normal, studio reflections for the glass.",
      camera: "Landscape 1920 x 1080, 30 degree lens, a three-quarter view from the front right, locked.",
      motion: "Shatter starts at 0.9 seconds with pieces [9, 7, 1] pushed from the impact point. The ball is a heavy dynamic body with a forward velocity.",
      details: "Posts are static bodies. Four objects in total.",
      avoid: "Sparks, chrome balls, blue-tinted glass, gradient backdrops.",
    },
    result: "A 4 second break: red ball, clear glass, a quiet dark stage.",
    features: ["Shatter", "Rigid bodies", "Glass", "Custom light rig"], aspect: 16 / 9, still: 2,
  },
  {
    id: "box-tower-collapse", category: "physics", title: "Block tower collapse",
    summary: "A tower of matte bone blocks with one vermilion block takes a hit from a heavy ink ball.",
    brief: {
      scene: "A six-layer, four-wide tower of 1 x 1 x 1 blocks in three bone tints (#e4ded2, #d9d3c7, #cfc9bd), offset by half a block every other layer. One block in the fifth layer is vermilion. A heavy gloss-ink ball comes in from the left at 0.5 seconds and knocks it down.",
      look: "Bone background, floor and fog, the shared rig a little brighter than normal with soft shadows.",
      camera: "Landscape 1920 x 1080, 30 degree lens, a slightly high three-quarter view, locked, with room for the blocks to scatter.",
      motion: "Rigid bodies with mass 1, friction 0.7, low bounce; ball mass 40 with a start time.",
      details: "Generate blocks in a loop with per-node colour tints.",
      avoid: "Wood colours, chrome, gravel floors, sky backgrounds.",
    },
    result: "A 5 second collapse in a calm white studio, the red block tumbling with the rest.",
    features: ["Rigid-body stacking", "Friction and mass", "Node colour tint"], aspect: 16 / 9, still: 2.5,
  },
  {
    id: "cloth-banner", category: "physics", title: "Banner in the wind",
    summary: "A vermilion silk banner pinned to a thin ink pole, waving in a steady wind in a bone studio.",
    brief: {
      scene: "A thin ink pole (radius 0.05, 6 tall) with a small ink ball on top, on a bone floor. A vermilion silk banner 4.2 x 2.4 is pinned along its left edge and waves to the right. Mono labels: \"WIND / 5 M/S, STEADY\" top left in ink, \"SILK, 4.2 X 2.4 M\" top right in stone.",
      look: "Bone background with bone fog, the shared rig a little brighter than normal. Silk: roughness 0.5, a little sheen, double-sided. The banner's shadow falls on the floor.",
      camera: "Landscape 1920 x 1080, 30 degree lens, near eye level, locked.",
      motion: "Cloth flag preset with wind strength 5 toward +x with a little turbulence.",
      details: "The banner is the only colour in the frame.",
      avoid: "Golden-hour skies, gravel, a gold finial, brushed metal.",
    },
    result: "A 6 second cloth study: one red shape moving against a still white room.",
    features: ["Cloth", "Wind", "Pins", "Double-sided material"], aspect: 16 / 9, still: 3,
  },
  {
    id: "flood-harbor", category: "physics", title: "Flooding harbour basin",
    summary: "Black glassy water fills a bone basin and lifts bone crates and a small vermilion boat.",
    brief: {
      scene: "A 14 x 12 bone basin with low walls (#d9d3c7) on a bone ground. Water pours in from one corner and rises, lifting five bone crates and a small boat with a vermilion hull and a bone cabin.",
      look: "Bone background and fog, the shared rig a little brighter than normal, studio reflections. The water is near-black (#1b1a17) and glassy (roughness about 0.08) with small waves. It should read like an architectural model.",
      camera: "Landscape 1920 x 1080, 30 degree lens, high three-quarter view, locked.",
      motion: "A flood source with rate 7 starting at 0.3 seconds. Crates and the boat float with buoyancy.",
      details: "Walls are static bodies.",
      avoid: "Blue water, sand and stucco textures, sky backgrounds.",
    },
    result: "An 8 second model-like flood: black water, white walls, one red boat.",
    features: ["Flood", "Buoyancy", "Static colliders", "Water material"], aspect: 16 / 9, still: 6,
  },

  // Worlds and splats
  {
    id: "lantern-alley-splats", category: "worlds", title: "Lantern alley in splats",
    summary: "A night alley built entirely from signed-distance splats in ink and stone, lit by two warm lanterns.",
    validate: "cli",
    brief: {
      scene: "An alley modelled only with splats: a ground slab (#2a2925), a wall on each side (#4a4741 and #3a3833) with a little noise, a lit doorway cut into the left wall, and two thin lamp posts (#121210) with glowing lantern heads.",
      look: "Solid ink background. Splat lighting with a weak cool sun (#d6e0ff, intensity 0.6), a dark sky and ground colour, and two warm lamps (#ffb27a and #ff8a5a) with radius 6. Tone mapping none, low bloom.",
      camera: "Landscape 1920 x 1080, 30 degree lens at eye level, one slow push down the alley over 6 seconds with ease_in_out_quart.",
      details: "Use splats with SDF shapes only: no meshes.",
      avoid: "Blue gradients, saturated walls, more than two light colours.",
    },
    result: "A 6 second push into a dark, warm alley made of points.",
    features: ["Gaussian splats", "SDF shapes", "Splat lighting", "Emissive splats"], aspect: 16 / 9, still: 3,
  },
  {
    id: "lagoon-atoll", category: "worlds", title: "Lagoon atoll",
    summary: "An atoll treated like an architectural model: bone land, ink shrubs, black water in bone haze, one vermilion buoy.",
    brief: {
      scene: "A ring of terrain around a flat lagoon: bone land (#e4ded2), 140 stone rocks and 90 small ink cones as shrubs scattered on the terrain, and a near-black glassy sea. One small vermilion buoy floats in the lagoon.",
      look: "Bone background with bone fog dense enough to hide the edges of the world. The shared rig at a little under normal strength. Water #1b1a17, roughness 0.35, low reflection so there is no glare.",
      camera: "Landscape 1920 x 1080, 30 degree lens, high view. One slow eased arc over 14 seconds with ease_in_out_quart.",
      details: "Scatter with on_terrain instances, with a max slope for the shrubs.",
      avoid: "Blue-green water, sandy yellows, green palms, clouds, orbits.",
    },
    result: "A 14 second arc over a white model island with a black lagoon and a red point.",
    features: ["Terrain", "Scatter on terrain", "Water", "Fog"], aspect: 16 / 9, still: 5,
  },
  {
    id: "desert-dusk-flyover", category: "worlds", title: "Desert dusk reveal",
    summary: "Bone dunes raked by a low warm sun, ink rocks, a small vermilion sun disc in a bone haze; one crane-up.",
    brief: {
      scene: "Ridged dune terrain (220 x 220, bone #e4ded2) with 260 ink rocks scattered on the flatter slopes. A small vermilion disc hangs low in the haze as the sun.",
      look: "Bone background and fog. A single low warm directional sun (#ffd9b8) from the side, so every ridge throws a long soft shadow, plus a little ambient.",
      camera: "Landscape 1920 x 1080, 30 degree lens. One crane-up from near the ground to a high view over 8 seconds with ease_in_out_quart.",
      details: "The sun disc is an unlit vermilion sphere far away, not a light.",
      avoid: "Orange skies, sky glow, dust smoke, clouds, saturated sand.",
    },
    result: "An 8 second reveal of pale dunes with a red sun, like a print.",
    features: ["Ridged terrain", "Long shadows", "Crane-up shot", "Scatter on terrain"], aspect: 16 / 9, still: 5,
  },
  {
    id: "lighthouse-night", category: "worlds", title: "Lighthouse at night",
    summary: "A bone lighthouse with one vermilion band on a dark rock in an ink sea, a slow rotating beam.",
    brief: {
      scene: "A tapering bone lighthouse with one vermilion band, standing on a dark rock (#2a2925) in an ink sea (#121210). A warm white lantern on top and a faint additive beam cone that sweeps round.",
      look: "Ink background and fog, a weak cool moonlight with shadows and a cool rim. The beam is barely there (additive, opacity about 0.015). Bloom 0.35 at most.",
      camera: "Portrait 1080 x 1350, 30 degree lens, low and locked, lighthouse in the middle third.",
      motion: "The beam pivot turns 360 degrees in 8 seconds, linear, for a seamless loop.",
      details: "Water material with small waves and reflections.",
      avoid: "Purple skies, light rays, spray particles, heavy bloom, a red-and-white candy stripe.",
    },
    result: "An 8 second night loop: a white tower, one red band, a slow sweep of light.",
    features: ["Water", "Additive material", "Seamless loop", "Custom light rig"], aspect: 1080 / 1350, still: 2,
  },

  // Motion graphics
  {
    id: "kinetic-title-card", category: "motion", title: "Kinetic title card",
    summary: "A 4:5 type card on bone: a mono kicker, two display lines flush left, the last word in vermilion, a hairline that draws.",
    brief: {
      scene: "Flush left on the margin: a mono kicker \"NEW FROM THE LAB\" top left and \"01 / 03\" top right; \"Make it\" in display_black ink; \"move.\" larger in vermilion; a thin ink rule; \"Typed scenes, rendered by Rust.\" in stone inter; \"MOTION SDK\" in mono at the bottom left.",
      look: "Solid bone, unlit materials, a touch of grain.",
      camera: "Orthographic, height 12, portrait 1080 x 1350 (x runs from -4.8 to 4.8; the margin is at x -4.2).",
      motion: "The kicker types on. \"Make it\" enters with split_flip at 0.5 seconds, \"move.\" fades up at 1.0 seconds, and the rule draws from left to right between 1.5 and 2.3 seconds with ease_in_out_quart (scale a parent group anchored at the left). The foot fades up, then everything holds.",
      details: "Tight tracking on the display lines (-0.045 to -0.05). Every line must sit inside the margin at full size.",
      avoid: "Centred type, gradients, a pink and cyan palette, pop_in bounces.",
    },
    result: "A 4 second portrait title card that could be a magazine cover.",
    features: ["Text animate_in presets", "Orthographic 2D", "Editorial grid"], aspect: 1080 / 1350, still: 3,
  },
  {
    id: "pipeline-explainer", category: "motion", title: "Pipeline explainer diagram",
    summary: "Prompt, Scene, Render as an editorial three-column layout on ink; a vermilion dot travels the baseline.",
    brief: {
      scene: "On ink: a mono tag \"PIPELINE / 03 STEPS\" top left, \"MOTION SDK\" top right, and a two-line display_black headline \"How an agent ships a scene.\" in bone. Below, a hairline baseline across the grid with a short tick at the start of each of three columns. Each column has a vermilion mono index (01 to 03), a display_black label (Prompt, Scene, Render) in bone and a short stone line (\"Plain English in.\", \"Typed TypeScript.\", \"Same frame, every time.\").",
      look: "Solid ink, unlit materials, a touch of grain.",
      camera: "Orthographic, height 10 world units, 1920 x 1080.",
      motion: "The headline fades up. A small vermilion dot appears on the baseline and travels column to column with ease_in_out_quart; each column fades from 28 percent to full opacity as the dot reaches it.",
      details: "Build the columns from one array of steps.",
      avoid: "Boxes, arrows, three accent colours, centred labels.",
    },
    result: "A 5 second explainer that reads like a printed diagram.",
    features: ["Diagrams from data", "Opacity and position tracks", "Orthographic 2D"], aspect: 16 / 9, still: 4,
  },
  {
    id: "stat-slide", category: "motion", title: "Big-stat slide",
    summary: "One huge ink stat counting up on bone, a short vermilion rule, one supporting line and a source.",
    brief: {
      scene: "On bone: a mono tag \"WHAT CHANGED\" top left and \"02\" top right, a short vermilion rule under the tag, the stat \"4.2x\" in display_black ink filling about half the frame height, flush left, then \"Faster to first render than hand-written scene graphs.\" in inter ink (max width about half the frame) and a mono source note at the bottom left.",
      look: "Solid bone, unlit materials, a touch of grain.",
      camera: "Orthographic, height 10 world units, 1920 x 1080.",
      motion: "The rule draws in from the left with ease_in_out_quart. The stat counts from 0 to 4.2 with one decimal over 1.6 seconds. The line fades up at 1.2 seconds.",
      details: "Export with the slide_16x9 preset.",
      avoid: "Lime green, navy gradients, a centred stat.",
    },
    result: "A 4 second slide with one number that carries the whole page.",
    features: ["Counter with decimals", "Slide export preset", "Editorial grid"], aspect: 16 / 9, still: 3.5,
  },
  {
    id: "loop-logo-sting", category: "motion", title: "Looping logo sting",
    summary: "A bone ceramic mark turning once inside one thin vermilion ring on ink. Seamless loop, no sparkles.",
    brief: {
      scene: "A bone ceramic torus knot as the mark, centred, inside a thin vermilion ring (tube 0.012) tilted 75 degrees. Mono labels at the bottom: \"BUILT BY AN AGENT\" left in bone, \"MOTION SDK\" right in stone.",
      look: "Solid ink, the shared rig, studio reflections on the ceramic.",
      camera: "Square 1080 x 1080, 30 degree lens, straight on, locked.",
      motion: "The mark turns 360 degrees and the ring rolls 360 degrees in 6 seconds, both linear, so the loop is seamless.",
      details: "Export a seamless X loop.",
      avoid: "Sparkles, chrome, neon rings, breathing scale, purple gradients.",
    },
    result: "A 6 second sting that looks like a brand mark, not a demo.",
    features: ["Seamless loop export", "Ceramic material", "Custom light rig"], aspect: 1, still: 2,
  },

  // Slides
  {
    id: "slide-wakes-up", category: "slides", title: "The slide that wakes up",
    summary: "A flat bone slide on an ink floor; the bullets slide away, the camera pulls back and a headline appears.",
    brief: {
      scene: "A bone paper slide (\"03 / QUARTERLY\" mono index, \"Q3 update\" title and three bullets in ink inter, a small vermilion dot top right) standing on an ink floor. After the pull-back, a display_black headline \"Not another slide.\" in bone and a mono line \"THE SAME CONTENT, STAGED IN 3D\" appear flush left beside it.",
      look: "Ink background and fog; the slide is lifted with a little emission so it reads as paper. The shared rig with a soft shadow under the slide.",
      camera: "Landscape 1920 x 1080. It starts square on so the slide fills the frame, then pulls back and to the side to a 30 degree lens view with ease_in_out_quart.",
      motion: "The bullets slide off and fade one by one. The slide turns about -28 degrees as the camera pulls back. The headline fades in at the end and holds.",
      details: "Put the slide content in a parent group so it moves as one.",
      avoid: "Sparkles, drop_in bounces, gradient backgrounds, centred headline.",
    },
    result: "An 8 second opener: a familiar slide becomes a 3D object on a dark stage.",
    features: ["Camera tracks", "Parent groups", "Text entrances", "Custom light rig"], aspect: 16 / 9, still: 6.5,
  },
  {
    id: "title-slide-3d-type", category: "slides", title: "3D title slide",
    summary: "An opening slide on a bone cyc: ink 3D type standing on the floor with real shadows, one vermilion block.",
    brief: {
      scene: "A bone cyclorama (floor plus a back wall). \"Build in 3D\" in extruded display_black ink (size 1.3, depth 0.4) stands on the floor, flush left. A small vermilion block sits after the last letter like a full stop. On the wall, flush left: \"MOTION SDK / LAUNCH DECK\" in mono, \"YOUR NAME / DECEMBER 2026\" in stone mono and \"Typed scenes your agent can write.\" in inter; \"01\" top right.",
      look: "Bone floor and wall with bone fog so the corner disappears. The shared rig a little brighter than normal so the type casts soft shadows forward.",
      camera: "Landscape 1920 x 1080, 28 degree lens, a slow push-in over 6 seconds with ease_in_out_quart.",
      motion: "The title flips in letter by letter from 0.4 seconds; the block grows up from the floor with ease_out_expo at 1.3 seconds; the wall copy fades up after.",
      details: "Text is centre-anchored, so raise it by half its height to stand on the floor.",
      avoid: "Gradients, chrome type, centred copy, glow.",
    },
    result: "A 6 second title slide where the type is a physical object in a white room.",
    features: ["Extruded text", "Text entrances", "Camera tracks", "Seamless cyc"], aspect: 16 / 9, still: 4,
  },
  {
    id: "product-spec-slide", category: "slides", title: "3D product slide",
    summary: "A two-column slide: flush-left copy and specs on hairlines, one phone on a dark floor with a real shadow.",
    brief: {
      scene: "Left column on the margin: a vermilion mono tag \"INTRODUCING\", \"Halo One\" in display_black bone, \"A phone that disappears into your day.\" in stone, then three spec rows on hairlines (38 h battery, 182 g weight, 4 finishes) with figures in inter bold and mono labels. \"02 / PRODUCT\" top right. Right column: a light brushed-metal phone with a black glass front and a vermilion lens ring, standing on an ink floor.",
      look: "Ink background and fog, the shared rig plus a soft overhead pool of light behind the phone so its silhouette reads. Studio reflections on the glass.",
      camera: "Landscape 1920 x 1080, 30 degree lens, locked.",
      motion: "The phone settles and turns slowly from -38 to -14 degrees over 6 seconds. Spec figures count up from 0. Copy fades up in order.",
      details: "Text is unlit so it reads as print. Rounded-box radius must stay under half the thinnest side.",
      avoid: "Gradients, a floating phone, centred copy, coloured spec numbers.",
    },
    result: "A 6 second product slide with the calm of a printed spec sheet.",
    features: ["Dynamic text counters", "Parent groups", "Spot lights", "Unlit text"], aspect: 16 / 9, still: 5.8,
  },
  {
    id: "data-slide-3d-bars", category: "slides", title: "3D data slide",
    summary: "A bone slide with one huge figure and four matte bars standing on the floor; Q4 is vermilion.",
    brief: {
      scene: "A bone set. Flush left: a mono tag \"USAGE / 2026\", \"Usage grew every quarter.\" in inter bold ink, the figure \"+64%\" in display_black ink and a mono caption. On the right, four matte bars (#cfc9bd) standing on the floor for Q1 to Q4, the last one vermilion, with a vertical hairline callout and a right-aligned vermilion label \"RECORD QUARTER\" above it; quarter labels lie on the floor in front.",
      look: "Bone background, floor and fog, the shared rig a little brighter than normal with soft bar shadows.",
      camera: "Landscape 1920 x 1080, 30 degree lens, locked.",
      motion: "The figure counts up while the bars grow from the floor one after another with ease_out_expo. The callout line draws down to Q4 at the end.",
      details: "Derive bar heights and positions from one data array.",
      avoid: "Blue bars, gradients, a centred figure.",
    },
    result: "A 6 second data slide: one number, four bars, one red quarter.",
    features: ["Derived tracks", "Dynamic text counters", "Stroke draw-on", "Custom light rig"], aspect: 16 / 9, still: 5,
  },
  {
    id: "deck-flythrough", category: "slides", title: "Deck fly-through with transitions",
    summary: "Three bone slides on an ink floor; the camera cuts between them with a whip and a wipe, then pulls back.",
    brief: {
      scene: "Three bone panels standing on an ink floor in a loose row. Slide A: mono index \"01 / PLAN\", \"The plan\" in display_black ink, \"Three slides, one camera.\" Slide B: a diagram of three ink rings joined by drawn lines, the last ring filled vermilion, with mono labels. Slide C: \"3x\" in display_black vermilion and \"Faster reviews.\"",
      look: "Ink background and fog; panels lifted with a little emission so they read as paper; the shared rig with soft shadows.",
      camera: "Landscape 1920 x 1080, 30 degree lens. Four shots: a slow push on A, a whip cut to B, a bone wipe to C, then a pull back to show all three (40 degree lens) with ease_in_out_quart.",
      motion: "Each slide's content enters when its shot starts. The diagram lines draw on with trim.",
      details: "Use shots with transitions (whip, wipe), not one long camera track.",
      avoid: "Neon accents, sparkles, more than one accent colour, gradients.",
    },
    result: "A 12 second deck that moves like a short film and ends on the whole set.",
    features: ["Shots", "Whip and wipe transitions", "Stroke draw-on", "Parent groups"], aspect: 16 / 9, still: 11,
  },
  {
    id: "keynote-reveal", category: "slides", title: "Keynote reveal",
    summary: "Two words on ink, a white flash cut, then a ceramic object rises into a single overhead spot.",
    brief: {
      scene: "Shot one: \"One more thing.\" in display_black bone over two lines, flush left, with a mono tag \"KEYNOTE / 2026\" above it. Shot two: a bone ceramic orb with a thin vermilion band rises onto an ink plinth on the right third, under one overhead spot. Flush left: a vermilion mono tag \"NEW / HOME SPEAKER\", the name \"Orb\" in display_black bone and \"Sees the room. Hears the room.\" in stone.",
      look: "Ink background and fog. Rig set to null: one warm spot (#fff2e4, 26 degree cone, soft penumbra) from above, a weak cool rim, very low ambient. The spot leaves a pool on the floor.",
      camera: "Landscape 1920 x 1080, 30 degree lens. Two shots joined by a 0.3 second white flash transition, each with one slow push and ease_in_out_quart.",
      motion: "The teaser fades up. After the flash the orb rises with ease_out_expo and turns slowly; the name and line fade up after it lands.",
      details: "The orb never overlaps the copy.",
      avoid: "Sparkles, bloom on the orb, gradients, centred type.",
    },
    result: "An 8 second keynote beat: a line, a flash, a product in a pool of light.",
    features: ["Shots", "Flash transition", "Spot lights", "Text entrances"], aspect: 16 / 9, still: 6.5,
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
- Look at it before you call it done, and judge it against the art direction: palette, flush-left type on the margin, empty space, a real floor and shadow, one eased move. With the motion-sdk CLI, write scene.json (JSON.stringify(scene)) and render stills near the start, middle and end (\`motion-sdk render scene.json -t 2 -o frame.png\`); without it, play the scene with createPlayer from @motion-sdk/core in a browser. Fix one problem per pass.
- Do not add features I did not ask for.`

/** The full text a user copies: shared opening, the brief, the shared art direction, shared closing. */
export function promptText(p) {
  const b = p.brief
  const lines = [
    `Scene: ${b.scene}`,
    b.look && `Look: ${b.look}`,
    b.camera && `Camera: ${b.camera}`,
    b.motion && `Motion: ${b.motion}`,
    b.details && `Details: ${b.details}`,
    b.avoid && `Avoid in this scene: ${b.avoid}`,
  ].filter(Boolean)
  return `${opening(p)}\n\n${lines.join("\n\n")}\n\n${artDirection.text}\n\n${closing(p)}`
}

/** Text prefilled in the share-to-X dialog. No handles. */
export function shareText(p) {
  return `${p.title}: a copy-paste prompt that makes an agent build this 3D scene as typed TypeScript with Motion SDK.`
}

export const siteUrl = "https://motionsdk.dev"
