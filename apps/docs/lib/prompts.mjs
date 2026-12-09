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
  { id: "product", title: "Product showcase", blurb: "One hero object in believable materials, a real floor, one light. Shot like a catalogue, not a screensaver." },
  { id: "data", title: "Data visualisation", blurb: "Numbers set like editorial type: one big figure, hairline rules, a single highlighted value." },
  { id: "games", title: "Game prototypes", blurb: "Playable toys with a designed frame: keyboard and pointer input through state machines and baked physics." },
  { id: "generative", title: "Generative art", blurb: "Seeded, deterministic systems in two neutrals and one accent. Restraint makes the pattern read." },
  { id: "physics", title: "Physics", blurb: "Shatter, collapse, cloth and water with real materials: glass, wood, steel, cloth, water. Simulated once, then scrubbable." },
  { id: "worlds", title: "Worlds and splats", blurb: "Terrain, water, sky and splats with natural colour: sand, sea, grass, dusk and night." },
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
  /** Real-world colours for objects that exist in the world. sRGB hex from measured reflectance. */
  materials: [
    { name: "Paperboard", hex: "#e6e2d8", use: "white box, never #fff (albedo 0.7 to 0.85)" },
    { name: "Black plastic, foam", hex: "#2a2a2b", use: "never #000 (albedo 0.02 to 0.06)" },
    { name: "Aluminium", hex: "#dcdee0", use: "metalness 1, roughness 0.3 to 0.45" },
    { name: "Amber liquid", hex: "#9c5617", use: "perfume, whisky, honey" },
    { name: "Maple", hex: "#d9b27c", use: "toy blocks, wood (albedo 0.3 to 0.45)" },
    { name: "Concrete", hex: "#9b9992", use: "walls, quays (albedo 0.25 to 0.4)" },
    { name: "Dry sand", hex: "#d2a872", use: "dunes, beaches" },
    { name: "Grass", hex: "#68884a", use: "lawn, foliage (albedo 0.1 to 0.2)" },
    { name: "Shallow sea", hex: "#0f7d92", use: "lagoons; deep night sea #0b1d34" },
    { name: "Painted red", hex: "#b3261e", use: "flags, hulls, rubber (never #ff0000)" },
  ],
  text: `Art direction (shared by every prompt in this library; follow it unless the brief overrides a value). It has two halves: a brand palette for graphics, and real-world colour for physical subjects. Do not mix them up.

GRAPHICS (type, slides, data, UI, abstract and generative pieces, and any label or tag on top of a 3D shot):
- Palette: ink #0e0e0c for dark backgrounds, ink-2 #1b1a17 for dark surfaces, bone #ece7dd for light backgrounds and type on ink, stone #8c877e for secondary type, hairline #3a3833 for rules. One accent, vermilion #ff4a1c, on one thing per frame. Backgrounds are solid.
- Type: display_black for the one big idea, tracked tight (letter_spacing -0.03 to -0.05); inter for copy; jetbrains_mono in capitals with letter_spacing 0.14 for small labels. Few sizes with big jumps: in an orthographic frame 10 units tall use display 2.2, headline 0.8, body 0.3, label 0.18 (scale them with the visible frame height in perspective shots). Text is flush left on the margin, never centred by default, and uses unlit materials.
- Grid: a 6 percent margin on every side. A small mono tag sits top left and an index or date top right. Leave at least 40 percent of the frame empty.

PHYSICAL SUBJECTS (products, packaging, terrain, water, sky, buildings, physics props): colour what the object really is. The brand palette does not apply to the object itself; it only styles the type around it.
- Albedo is what the surface reflects, so keep it plausible: white paper and paperboard 0.7 to 0.85 (about #e6e2d8, never #ffffff), black plastic, rubber and foam 0.02 to 0.06 (about #2a2a2b, never #000000), kraft cardboard about #b08a5e, wood #d9b27c (maple) to #4a3323 (walnut), concrete 0.25 to 0.4 (#8f8e89 to #a3a19a), dry sand #d2a872, grass and foliage 0.1 to 0.2 (#43632e to #68884a), red paint or cloth #b3261e (never #ff0000). A fully saturated or #fff albedo always reads as plastic or CGI.
- Metals take their F0 colour with metalness 1 and a roughness from 0.3 (brushed) to 0.15 (polished): aluminium #dcdee0, steel #c3c5c7, titanium #a39d92, brass #e0c070, gold from the gold preset. Glass is nearly colourless (#e8f2ee) with roughness under 0.1; liquids carry the colour (amber #9c5617). Water is blue-green, never black: #0f7d92 shallow, #1d6178 harbour, #0b1d34 at night.
- The background must belong to the subject: a warm grey studio sweep (#b7b1a6 with a floor of #8a867d) for a product on a table, a sky for anything outdoors (background sky with zenith, horizon and ground colours; sun null unless the sun is in shot), blue-hour or night blue (#050a1a to #16284a) for night, never a flat black unless the object is lit like a stage.
- Light temperature tells the time: midday #fff4e6, golden hour #ffb877, tungsten lamps #ffb36b, moon or blue hour #9fb6ec, sky fill #a9c4e6. Shadows are the colour of the sky fill, not black.
- Emissive colour is for things that really glow (lamps, an LED ring #ffc98a, a screen). Never use the accent as the colour of a whole object unless the object is genuinely that colour (a flag, a hull, a ball).

LIGHT, CAMERA AND POST (both):
- Light (3D): build your own lights; the default studio rig steps aside once a scene has lights (rig defaults to auto). A key from the upper left that casts soft shadows, a cool rim from behind, ambient around 0.15 to 0.5 outdoors. Objects stand on a real floor and cast a shadow. Dark floors use specular 0.1 to 0.2; plain materials default to specular 0.5.
- Fog: at most 0.012 density in a studio or product shot, matching the background. Heavier fog greys and flattens the subject; use it only for a tunnel or a distant horizon.
- Camera: 28 to 34 degree lenses. One eased move per shot (ease_in_out_quart, or ease_out_expo for arrivals) with a hold at each end. No constant orbits.
- Post: neutral tone mapping so the hex values render as written, grain about 0.05, vignette under 0.2, bloom only for real light sources.
- Avoid: neon, glow orbs, sparkles or particles as filler, rainbow palettes, a second accent, chrome by default, pure black and pure white surfaces, black water, grey cardboard, objects floating with no ground, emoji, generic copy ("Welcome", "Lorem ipsum"), chromatic aberration, lens flares.`,
}

/** @type {Prompt[]} */
export const prompts = [
  // Product showcase
  {
    id: "gold-knot-turntable", category: "product", title: "Gold object on a plinth",
    summary: "One gold object turning on an ink plinth in a bone studio. Locked camera, seamless loop.",
    brief: {
      scene: "A polished gold torus knot (radius 0.55, tube 0.19) resting just above a matte ink plinth (#1b1a17, a cylinder 1.1 wide and 0.7 tall) on a bone floor. A mono tag top left reads \"OBJECT 01 / 18K GOLD\" with a small vermilion dot under it; \"01\" sits top right in stone.",
      look: "Bone background #ece7dd with bone fog at density 0.01 so floor and backdrop read as one seamless cyc (heavier fog turns the gold milky). Warm key and cool rim from the shared rig, soft shadow under the plinth. Gold preset with roughness about 0.2, studio reflections for the gold only. Shallow depth of field focused on the knot.",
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
    summary: "A clear bottle of amber liquid under one overhead spot, a cool rim on the glass, a slow push-in.",
    brief: {
      scene: "A clear glass bottle built from cylinders (body, neck, a dark grey plastic cap #2a2a2b) holding amber liquid (#9c5617, roughness 0.12, a faint emissive #6a3406 at 0.18 so it glows like light through whisky), standing right of centre on a dark floor. Top left, flush on the margin: a vermilion mono tag \"NO. 04 / EAU DE PARFUM\", the name \"Ember\" in display_black bone, and a stone line \"Smoke, citrus, cedar.\"",
      look: "Near-black stage background #0e0e0c with matching fog at density 0.01 (heavier fog dims the glass). One warm overhead spot (#fff2e4, 24 degree cone, soft penumbra) makes a pool of light on the floor, and a cool rim (#d6e0ff) from behind traces the glass edges. Very low ambient. Glass preset tinted #f4f1ea.",
      camera: "Portrait 1080 x 1350, 28 degree lens, almost level with the bottle. Slow push-in from 13 to 12.2 units with ease_in_out_quart.",
      motion: "The bottle turns from -20 to +15 degrees over 6 seconds with ease_in_out_quart. The name fades up at 0.6 seconds.",
      details: "Keep the copy inside the 6 percent margin for the whole push-in.",
      avoid: "Sparkles, blue tints, bloom on the glass, a red or neon liquid, a gold cap, text over the bottle.",
    },
    result: "A 6 second portrait product shot: glass edges in a cool rim, an amber core, a pool of warm light and quiet type.",
    features: ["Glass", "Custom spot light", "Shots with easing", "Editorial copy block"], aspect: 1080 / 1350, still: 3,
  },
  {
    id: "smart-speaker-launch", category: "product", title: "Speaker launch with a light ring",
    summary: "A fabric speaker in a warm studio, a warm-white light ring that breathes, the headline flush left.",
    brief: {
      scene: "A cylindrical speaker wrapped in mid-grey knit fabric (#5a5750, velvet preset, roughness 0.95) with a dark plastic top plate (#2c2c2e) and a thin warm-white LED ring on top (#ffe6c4, emissive #ffc98a), standing on the right third of a bone floor. Flush left on the margin: a mono tag \"MODEL S / HOME SPEAKER\", a two-line display_black headline \"Hear everything.\" in ink, a short stone hairline, then \"Room-filling sound. One light ring.\" in stone inter. \"01\" top right.",
      look: "Bone background with bone fog at density 0.01 (a seamless cyc). Shared warm key and cool rim with a soft shadow. The ring is a real LED: warm white, low emissive, not neon and not the accent colour.",
      camera: "Landscape 1920 x 1080, 30 degree lens, high enough (about 3.6 above the floor) to see the top plate and the ring. One push-in over 6 seconds with ease_in_out_quart.",
      motion: "The speaker turns from -20 to +10 degrees. The ring's emissive_intensity breathes from 0.3 to 1.4 and back once. The headline fades up line by line from 0.5 seconds.",
      details: "Animate emissive_intensity rather than adding lights. The headline must never overlap the speaker.",
      avoid: "Purple gradients, cyan neon, a black fabric that swallows the shape, strong bloom, centred text, a rising bounce.",
    },
    result: "A 6 second launch shot: a calm studio, a speaker turning into its light, a confident headline.",
    features: ["Velvet material", "Animate emissive_intensity", "Flush-left headline", "Shots with easing"], aspect: 16 / 9, still: 2.5,
  },
  {
    id: "unboxing-lid-reveal", category: "product", title: "Unboxing lid reveal",
    summary: "A white paperboard box on a warm grey sweep; the lid lifts away and an aluminium hub rises out of a charcoal foam tray.",
    brief: {
      scene: "An open white paperboard box (#e6e2d8, roughness 0.8) 2.4 x 1 x 2.4 built from a floor and four thin walls, so the cavity is real. Inside, a charcoal foam tray (#38383a, roughness 0.97) made of four strips around a 1.3 square slot, with a short red pull ribbon (#c0361f) across the front strip. A brushed aluminium hub (rounded box 1.2 x 0.3 x 1.2, #dcdee0, metalness 1, roughness 0.38) with a small black glass disc on top sits in the slot, below the foam surface. A separate 2.5 wide lid rests on the box and lifts away.",
      look: "Warm grey paper sweep #b7b1a6 as background and fog (density 0.012) over a floor of #8a867d, one continuous surface with no horizon line. The shared warm key at about 0.95 so the white box never clips to #fff, a cool rim, studio reflections for the metal and glass. Only the ribbon is colour.",
      camera: "Square 1080 x 1080, 30 degree lens, a high three-quarter view looking into the box. One slow settle toward it over 6 seconds with ease_in_out_quart.",
      motion: "Lid: 0.4 to 1.8 seconds, ease_in_out_quart, rising straight up and turning a little. Hub: rises from 1.6 to 3.2 seconds with ease_out_expo, then turns until the end.",
      details: "The lid must never intersect the hub. Keep the foam top below the box rim and the hub below the foam top at rest so nothing flickers. Use a 240 unit floor so the edge never shows.",
      avoid: "A red or coloured box, flat slabs for liners, a puck floating at an angle, pure white or pure black surfaces, holographic gems, sparkles, glow, bouncy overshoot.",
    },
    result: "A 6 second reveal: lid away, a metal hub rising out of a foam tray, a quiet grey studio.",
    features: ["Position and rotation tracks", "Shots with easing", "Built-up geometry", "Metal and glass materials"], aspect: 1, still: 3.4,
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
    summary: "Arrow keys change lane to dodge bone blocks streaming toward a vermilion player; a block that reaches it costs one of three lives.",
    interactive: "Click the preview, then use the left and right arrow keys to dodge. Three hits end the run; press Enter to restart.",
    brief: {
      scene: "A long three-lane road running away from the camera on an ink floor, marked by four thin stone lines. The player is a vermilion rounded box near the camera. Matte bone blocks (#d9d3c7) stream toward the player down each lane at different speeds and never stop.",
      look: "Ink background with ink fog so the road dissolves into the distance. The shared rig with soft shadows under every block.",
      camera: "Landscape 1280 x 720, 38 degree lens (wider than usual so the lanes read), behind and above the player, locked.",
      motion: "Blocks are path-follower instances on one looping path per lane, each copy with a 1.2 m box collider (instances.path.collider). A state machine with states left, mid and right moves the player one lane per ArrowLeft or ArrowRight with a snappy spring.",
      details: "Use state_machines, not per-frame code. Keep the player on the same z position. Hits: a second machine counts three lives with states run3, hit2, run2, hit1, run1 and over; an overlap trigger between the player and the crates group (the three lane nodes parented under it) moves it to the next hit state, an after trigger of 1 second returns to running (no second hit while it shows), and the third hit goes to over. Hit states squash the player and tint it bone with a centred HIT label; mono labels show the lives top right and GAME OVER / PRESS ENTER at the end; Enter restarts at run3.",
      avoid: "Sky gradients, golden-hour lighting, spark trails, green players, orange crates.",
    },
    result: "An endless runner in three colours: the arrow keys swap lanes with a springy slide, blocks that reach the player cost a life, and three hits end the run.",
    features: ["State machine key triggers", "Overlap triggers", "Path colliders", "Path followers", "Instances", "Fog"], aspect: 16 / 9, still: 3,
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
    summary: "Steel marbles fall through brass pegs on a birch board into bins, one red glass marble among them.",
    brief: {
      scene: "A tall birch plywood board (#e6cc9c, roughness 0.75) in portrait with dark walnut side walls (#4a3323), six staggered rows of brass pegs (#e0c070, metalness 1, roughness 0.3) and eight bins made by thin brass dividers. Twenty-four polished steel marbles (#c9ccce, metalness 1, roughness 0.15) drop from the top, 0.35 seconds apart, from slightly different x positions; marble 13 is red glass (#b3261e). Mono labels above the board: \"PACHINKO / 24 DROPS\" left, \"BIN 1-8\" right.",
      look: "Warm grey sweep background and floor (#b7b1a6, floor #8a867d) with matching fog at density 0.01, the shared rig, soft peg shadows on the board, studio reflections for the metal.",
      camera: "Portrait 1080 x 1350, 32 degree lens, straight on, locked, framing the whole board inside the margin.",
      motion: "Rigid-body physics: pegs, walls and dividers are static; marbles are dynamic with bounce 0.45, low friction and a start time each.",
      details: "Pegs are cylinders rotated to face the camera, each with a capsule collider so marbles roll off them. Keep every body at the top level. Add an invisible static box pane in front of the walls so no marble can leave the board towards the camera. Marbles hang above the board until their start time, so give each a spot of its own (eight columns 0.9 apart, three rows 0.5 apart, in a fixed shuffled order) and never let two overlap, or they are thrown apart at the start. No Math.random.",
      avoid: "Ink-black pegs and marbles, grey cardboard boards, navy panels, rainbow marbles.",
    },
    result: "A 10 second pachinko run in wood, brass and steel that always plays out the same way.",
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
    summary: "A seeded city of concrete, stone and glass towers on a hazy evening sky, one taller glass tower. Edit SEED for a new city.",
    brief: {
      scene: "A 14 x 14 grid of box towers on a concrete ground (#8d8c88), with 18 percent of lots left empty and taller towers toward the centre. Towers take six real facade colours (concrete #8f8e89, #a3a19a, pale stone #b5b0a4, grey #7d8083, glass blue-greys #6d8090 and #56697a); the tallest tower is a glass curtain wall (#7f9fb8, metalness 0.6, roughness 0.12). A SEED constant at the top drives a small deterministic random function.",
      look: "A procedural sky background: zenith #4d74a8, horizon #f1cfa8, no sun disc, no clouds, haze 0.5, with fog #e4c8a8 at density 0.012. A low warm sun (#ffcf9e) from the side casting long shadows, a strong cool sky fill (#b4c4de, ambient 0.9) so the shadow sides stay blue-grey, not black. Sky reflections for the glass.",
      camera: "Landscape 1920 x 1080, 30 degree lens, high three-quarter view. One slow arc over 10 seconds with ease_in_out_quart.",
      details: "No Math.random: the same SEED must always give the same city.",
      avoid: "Pure white or bone towers, red or vermilion towers, flat black ground, neon, constant orbits, window lights.",
    },
    result: "A deterministic evening city with one glass tower and long blue shadows.",
    features: ["Deterministic randomness", "Per-node colour", "Sky background", "Long shadows"], aspect: 16 / 9, still: 3,
  },
  {
    id: "particle-aurora", category: "generative", title: "Aurora in lines",
    summary: "An aurora drawn in hairlines: green curtains with a rose fringe over a dark ridge under a deep blue night sky.",
    brief: {
      scene: "A dark blue-grey ridged terrain (#1a2233) across the bottom third. Above it, curtains of thin vertical lines generated in a loop along gentle S-curves: about 150 green (#5dffa6) lines, about 120 teal (#2fc9b0) lines further back, and a higher rose fringe of 90 lines (#e0509f). Each line is a 0.02 wide box hung from a parent so it grows downward. A sparse starfield.",
      look: "A night gradient background from #0a1a33 to #02060f with fog #050c1a at density 0.008, unlit additive line materials (opacity about 0.3 to 0.55), a cool moonlight (#9fb6ec) on the ridge, bloom 0.3 at most.",
      camera: "Landscape 1920 x 1080, 34 degree lens looking up past the ridge, the curtains in the middle band of the frame with sky above.",
      motion: "Each line's length breathes on a sine with a phase offset along the curtain, so a slow wave runs across it; the camera drifts side to side. Everything returns to its start for a 10 second loop.",
      details: "Keep the lines thin and evenly spaced so the curtains read like an engraving, not noise.",
      avoid: "A red or orange sky, grey lines that read as a barcode, thousands of glowing particles, heavy bloom.",
    },
    result: "A calm night sky with an aurora drawn in fine green and rose lines over a dark ridge.",
    features: ["Generated nodes", "Additive blending", "Terrain", "Starfield preset"], aspect: 16 / 9, still: 4,
  },

  // Physics
  {
    id: "glass-pane-smash", category: "physics", title: "Glass pane smash",
    summary: "A red rubber ball smashes a clear pane held between two steel posts in a dark concrete studio. No sparks.",
    brief: {
      scene: "A clear glass pane (#e8f2ee) 3.2 x 2.4 between two steel posts (#c3c5c7, metalness 1, roughness 0.4) on a concrete floor (#5a5955). A red rubber ball (#b3261e, radius 0.5, roughness 0.5) flies in from the front and breaks the pane into baked chunks that fall and scatter on the floor.",
      look: "Dark grey studio background #1c1d1f with matching fog at density 0.012, the shared rig a little brighter than normal, studio reflections for the glass and steel.",
      camera: "Landscape 1920 x 1080, 30 degree lens, a three-quarter view from the front right, locked.",
      motion: "Shatter starts at 0.9 seconds with pieces [9, 7, 1] pushed from the impact point. The ball is a heavy dynamic body with a forward velocity.",
      details: "Posts are static bodies. Four objects in total.",
      avoid: "Sparks, chrome balls, blue-tinted glass, bone-white posts, gradient backdrops.",
    },
    result: "A 4 second break: red ball, clear glass, steel and concrete in a quiet dark studio.",
    features: ["Shatter", "Rigid bodies", "Glass", "Custom light rig"], aspect: 16 / 9, still: 2,
  },
  {
    id: "box-tower-collapse", category: "physics", title: "Block tower collapse",
    summary: "A tower of maple toy blocks with one red painted block takes a hit from a heavy iron ball.",
    brief: {
      scene: "A six-layer, four-wide tower of 1 x 1 x 1 blocks in three maple and beech tones (#d9b27c, #cda26a, #e0bc8a), offset by half a block every other layer. One block in the fifth layer is painted red (#b3261e). A heavy dark iron ball (#55585c, metalness 1, roughness 0.35) comes in from the left at 0.5 seconds and knocks it down.",
      look: "Warm grey studio sweep (background and fog #b7b1a6 at density 0.012, floor #8a867d), the shared rig a little brighter than normal with soft shadows, studio reflections for the ball.",
      camera: "Landscape 1920 x 1080, 30 degree lens, a slightly high three-quarter view, locked, with room for the blocks to scatter.",
      motion: "Rigid bodies with mass 1, friction 0.7, low bounce; ball mass 40 with a start time.",
      details: "Generate blocks in a loop with per-node colour tints.",
      avoid: "Grey or bone-white blocks that read as plaster, chrome, gravel floors, sky backgrounds.",
    },
    result: "A 5 second collapse of wooden toy blocks on a calm grey sweep, the red block tumbling with the rest.",
    features: ["Rigid-body stacking", "Friction and mass", "Node colour tint"], aspect: 16 / 9, still: 2.5,
  },
  {
    id: "cloth-banner", category: "physics", title: "Banner in the wind",
    summary: "A red cloth banner pinned to a steel pole on a lawn, waving in a steady wind under a clear sky.",
    brief: {
      scene: "A thin steel pole (#c9ccce, metalness 1, radius 0.05, 6 tall) with a small steel ball on top, standing on a lawn (#68884a, specular 0). A red cloth banner (#b3281d) 4.2 x 2.4 is pinned along its left edge and waves to the right. Mono labels: \"WIND / 5 M/S, STEADY\" top left and \"SILK, 4.2 X 2.4 M\" top right, both in ink.",
      look: "A sky background: zenith #4f86c6, horizon #d3e4f0, ground #58763a, no sun disc, no clouds, haze 0.35, with fog #cfe0ec at density 0.008. A warm sun (#fff1dc, 2.6) from the upper left with soft shadows and a blue sky fill (#a9c4e6, ambient 0.5). Cloth: roughness 0.6, a little sheen, double-sided. Sky reflections.",
      camera: "Landscape 1920 x 1080, 30 degree lens, near eye level, locked.",
      motion: "Cloth flag preset with wind strength 5 toward +x with a little turbulence.",
      details: "The banner is the only colour in the frame.",
      avoid: "A bone studio, black poles, golden-hour glare, gravel, a gold finial.",
    },
    result: "A 6 second cloth study: one red flag moving against a clear blue sky.",
    features: ["Cloth", "Wind", "Pins", "Double-sided material"], aspect: 16 / 9, still: 3,
  },
  {
    id: "flood-harbor", category: "physics", title: "Flooding harbour basin",
    summary: "Dark teal water fills a concrete basin and lifts pine crates and a small red-and-white boat.",
    brief: {
      scene: "A 14 x 12 basin with low concrete walls (#9b9992) on a concrete quay (#8b8a85). Water pours in from one corner and rises, lifting five pine crates (#b98d58) and a small boat with a red hull (#b3261e) and a white cabin (#e6e2d8).",
      look: "A grey overcast sky background (zenith #94a8bb, horizon #dde4e8, ground #8b8a85, haze 0.5, no sun disc) with fog #d6dde2 at density 0.01, a soft sun (#f6f1e8, 2.0) and a cool ambient (#c3d0dc, 0.7). The water is dark harbour teal (#1d6178), glassy (roughness about 0.08) with small waves. Sky reflections.",
      camera: "Landscape 1920 x 1080, 30 degree lens, high three-quarter view, locked.",
      motion: "A flood source with rate 7 starting at 0.3 seconds. Crates and the boat float with buoyancy.",
      details: "Walls are static bodies.",
      avoid: "Black water, bone-white crates, sand and stucco textures, a flat studio background.",
    },
    result: "An 8 second flood in believable materials: teal water, concrete, pine, one red boat.",
    features: ["Flood", "Buoyancy", "Static colliders", "Water material"], aspect: 16 / 9, still: 6,
  },

  // Worlds and splats
  {
    id: "lantern-alley-splats", category: "worlds", title: "Lantern alley in splats",
    summary: "A blue-hour alley built entirely from signed-distance splats, with warm plaster walls and two warm lanterns.",
    validate: "cli",
    brief: {
      scene: "An alley modelled only with splats: a cobbled ground slab (#5a5048), a warm plaster wall on each side (#a8896a and #8a6a52) with a little noise, a lit doorway cut into the left wall, and two thin dark lamp posts (#2a2623) with glowing lantern heads.",
      look: "A blue-hour background #0f1a38. Splat lighting with a cool moon or dusk sun (#9db4ea, intensity 1.0), a dusk sky (#33466f) and a dark warm ground (#1f1915), and two warm lamps (#ffb27a and #ff8a5a) with radius 7 and intensity about 4 and 3.4. Tone mapping none, low bloom.",
      camera: "Landscape 1920 x 1080, 30 degree lens at eye level, one slow push down the alley over 6 seconds with ease_in_out_quart.",
      details: "Use splats with SDF shapes only: no meshes.",
      avoid: "Black or grey-neutral walls that eat the lamp light, saturated walls, more than two lamp colours.",
    },
    result: "A 6 second push into a blue-hour alley with warm walls and two lanterns, made of points.",
    features: ["Gaussian splats", "SDF shapes", "Splat lighting", "Emissive splats"], aspect: 16 / 9, still: 3,
  },
  {
    id: "lagoon-atoll", category: "worlds", title: "Lagoon atoll",
    summary: "An atoll in daylight: pale coral sand, green shrubs, turquoise water under a clear tropical sky, one red buoy.",
    brief: {
      scene: "A ring of terrain around a flat lagoon: coral sand (#c9b58a), 140 grey-brown rocks (#7b7367, #8f8679) and 90 small green cones (#43632e) as shrubs scattered on the terrain, and a turquoise sea (#0f7d92, roughness 0.25, small waves). One small red buoy (#c8321e) floats in the lagoon.",
      look: "A clear sky background (zenith #4f8fd0, horizon #d4e7f1, ground #7fb7c4, no sun disc, no clouds, haze 0.45) with fog #cfe3ec at density 0.006. A warm sun (#fff1dc, 2.0) and a blue sky fill (#a9c4e6, 0.45). Water reflections from the sky at 0.3.",
      camera: "Landscape 1920 x 1080, 30 degree lens, high view. One slow eased arc over 14 seconds with ease_in_out_quart.",
      details: "Scatter with on_terrain instances, with a max slope for the shrubs.",
      avoid: "Black water, bone-white land, a flat studio background, orbits.",
    },
    result: "A 14 second arc over a sunlit atoll with a turquoise lagoon and a red point.",
    features: ["Terrain", "Scatter on terrain", "Water", "Sky background"], aspect: 16 / 9, still: 5,
  },
  {
    id: "desert-dusk-flyover", category: "worlds", title: "Desert dusk reveal",
    summary: "Tan dunes raked by a low orange sun, long blue shadows, dark sandstone rocks and a real sunset sky; one crane-up.",
    brief: {
      scene: "Ridged dune terrain (220 x 220, sand #d2a872, roughness 0.95) with 260 dark sandstone rocks (#4a3a2e) scattered on the flatter slopes. The sun sits low in the sky, to the left of the camera's view.",
      look: "A sunset sky background: zenith #2a3a68, horizon #f3a96f, ground #6b5240, sun at azimuth -60 and elevation 9 (#ffd9a8), no clouds, haze 0.55, fog #d9a27a at density 0.008. A matching directional sun (#ffb877, intensity 3.2, direction [0.855, -0.156, 0.494]) so every ridge throws a long shadow, and a strong blue ambient fill (#a3b3e0, 0.9) so shadows read blue, not black.",
      camera: "Landscape 1920 x 1080, 30 degree lens. One crane-up from near the ground to a high view over 8 seconds with ease_in_out_quart.",
      details: "Match the light's direction to the sky sun: the light travels opposite to the sun's position.",
      avoid: "Grey or bone-coloured sand, a flat red disc as the sun, black shadows, dust smoke, clouds.",
    },
    result: "An 8 second reveal of warm dunes at sunset with long blue shadows.",
    features: ["Ridged terrain", "Sky with a sun", "Crane-up shot", "Scatter on terrain"], aspect: 16 / 9, still: 5,
  },
  {
    id: "lighthouse-night", category: "worlds", title: "Lighthouse at night",
    summary: "A white lighthouse with one red band on a dark rock in a deep blue night sea, a slow rotating beam.",
    brief: {
      scene: "A tapering white lighthouse (#e6e2d8) with one red band (#c3301f), standing on a dark grey rock (#4a4743) in a deep blue sea (#0b1d34). A warm lantern on top (#ffe2b0, emissive #ffd9a0 at 3) and a faint additive beam cone that sweeps round.",
      look: "A night sky background (zenith #050a1a, horizon #16284a, ground #0a1426, no sun, no clouds) with fog #0f1d38 at density 0.02. A cool moonlight (#b9c9f0, 1.8) with shadows, a cool rim (#8aa2dc) and a blue ambient (#8aa0d0, 0.3). The beam is barely there (additive, opacity about 0.015). Bloom 0.35 at most.",
      camera: "Portrait 1080 x 1350, 30 degree lens, low and locked, lighthouse in the middle third.",
      motion: "The beam pivot turns 360 degrees in 8 seconds, linear, for a seamless loop.",
      details: "Water material with small waves and reflections.",
      avoid: "A black void, purple skies, light rays, spray particles, heavy bloom, a candy stripe.",
    },
    result: "An 8 second night loop: a moonlit white tower, one red band, a slow sweep of light.",
    features: ["Water", "Sky background", "Seamless loop", "Custom light rig"], aspect: 1080 / 1350, still: 2,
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
    summary: "A flat white slide on a dark floor; the bullets slide away, the camera pulls back and a headline appears.",
    brief: {
      scene: "A paper slide (card #e6e2d8 with an unlit printed face #f3efe7; \"03 / QUARTERLY\" mono index, \"Q3 update\" title and three bullets in ink inter, a small vermilion dot top right) standing on a dark floor. After the pull-back, a display_black headline \"Not another slide.\" in bone and a mono line \"THE SAME CONTENT, STAGED IN 3D\" appear flush left beside it.",
      look: "Ink background and fog at density 0.01 (heavier fog turns the slide grey). The printed face is a thin unlit plane just in front of the card, so the slide reads as white paper under any light; the card edge stays lit. The shared rig with a soft shadow under the slide.",
      camera: "Landscape 1920 x 1080. It starts square on so the slide fills the frame, then pulls back and to the side to a 30 degree lens view with ease_in_out_quart.",
      motion: "The bullets slide off and fade one by one. The slide turns about -28 degrees as the camera pulls back. The headline fades in at the end and holds.",
      details: "Put the slide content in a parent group so it moves as one.",
      avoid: "A grey or taupe slide, emissive tricks that tone map to grey, sparkles, drop_in bounces, gradient backgrounds, centred headline.",
    },
    result: "An 8 second opener: a bright, familiar slide becomes a 3D object on a dark stage.",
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
    summary: "A two-column slide: flush-left copy and specs on hairlines, one titanium phone on a dark graphite floor with a real shadow.",
    brief: {
      scene: "Left column on the margin: a vermilion mono tag \"INTRODUCING\", \"Halo One\" in display_black bone, \"A phone that disappears into your day.\" in stone, then three spec rows on hairlines (38 h battery, 182 g weight, 4 finishes) with figures in inter bold and mono labels. \"02 / PRODUCT\" top right. Right column: a phone with a natural titanium frame (#a39d92, metalness 1, roughness 0.32) and a black glass front (#0b0c0e, faint emissive #1c2230), a titanium camera ring, standing on a graphite floor (#3a3b3e).",
      look: "Graphite background #2a2b2e and fog at density 0.01 so a black phone still has a silhouette (on an ink background it vanishes), the shared rig plus a soft overhead pool of light behind the phone. Studio reflections on the glass and frame.",
      camera: "Landscape 1920 x 1080, 30 degree lens, locked.",
      motion: "The phone settles and turns slowly from -38 to -14 degrees over 6 seconds. Spec figures count up from 0. Copy fades up in order.",
      details: "Text is unlit so it reads as print. Rounded-box radius must stay under half the thinnest side.",
      avoid: "A pure black phone on a pure black set, gradients, a floating phone, centred copy, coloured spec numbers.",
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
    summary: "Three white slides on a dark floor; the camera cuts between them with a whip and a wipe, then pulls back.",
    brief: {
      scene: "Three paper panels (card #e6e2d8 with an unlit printed face #f3efe7) standing on a dark floor in a loose row. Slide A: mono index \"01 / PLAN\", \"The plan\" in display_black ink, \"Three slides, one camera.\" Slide B: a diagram of three ink rings joined by drawn lines, the last ring filled vermilion, with mono labels. Slide C: \"3x\" in display_black vermilion and \"Faster reviews.\"",
      look: "Ink background and fog at density 0.01. The printed faces are thin unlit planes in front of each card so the slides stay white from every angle; the shared rig with soft shadows.",
      camera: "Landscape 1920 x 1080, 30 degree lens. Four shots: a slow push on A, a whip cut to B, a bone wipe to C, then a pull back to show all three (40 degree lens) with ease_in_out_quart.",
      motion: "Each slide's content enters when its shot starts. The diagram lines draw on with trim.",
      details: "Use shots with transitions (whip, wipe), not one long camera track.",
      avoid: "Grey slides, neon accents, sparkles, more than one accent colour, gradients.",
    },
    result: "A 12 second deck that moves like a short film and ends on the whole set.",
    features: ["Shots", "Whip and wipe transitions", "Stroke draw-on", "Parent groups"], aspect: 16 / 9, still: 11,
  },
  {
    id: "keynote-reveal", category: "slides", title: "Keynote reveal",
    summary: "Two words on ink, a white flash cut, then a ceramic object rises into a single overhead spot.",
    brief: {
      scene: "Shot one: \"One more thing.\" in display_black bone over two lines, flush left, with a mono tag \"KEYNOTE / 2026\" above it. Shot two: a bone ceramic orb with a thin vermilion band rises onto an ink plinth on the right third, under one overhead spot. Flush left: a vermilion mono tag \"NEW / HOME SPEAKER\", the name \"Orb\" in display_black bone and \"Sees the room. Hears the room.\" in stone.",
      look: "Ink background and fog at density 0.01. Custom lights only (the default rig steps aside): one warm spot (#fff2e4, 26 degree cone, soft penumbra) from above, a weak cool rim, very low ambient. The spot leaves a pool on the floor.",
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
