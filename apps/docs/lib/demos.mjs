// The live demos on /demos. Each id is a typed example in examples/ts/ (also
// used by apps/playground); scripts/prepare.mjs serializes it to
// public/demos/<id>.json with its source as <id>.ts.txt.

// `aspect` (width / height) sizes the poster and the stage before the scene
// loads, so portrait demos don't jump; `caption` shows under the stage.
// `poster` is a looping GIF from scripts/render-demos.mjs, or (for `.webp`
// posters) a still at 2x the card size rendered at `still` seconds.
// Showcase demos set `orbit` (the camera starts there and you can orbit,
// zoom and pan it with @motion-sdk/core/controls), `views` (fly-to camera
// buttons), `director` (a button that hands the camera back to the scene's
// shots), `music` (a soundtrack the stage plays in step, behind a sound button) and `credit` (asset attribution shown under the stage). `pointer`
// and `actions` read the example's exports of those names (lib/live.ts):
// empties that follow the pointer, and buttons that patch the scene.
// `scenes` reads a multi-scene `scenes` export (tabs that `player.load` a
// sibling scene without tearing down the GPU device), e.g. inverted-physics.
// Film demos set `video`: a committed MP4 of a scene too heavy for the live
// stage (over the scene budget in lib/scene-budget.mjs), played in a native
// <video> (the engine never loads). `source` links the scene on GitHub, `facts`
// list how it was made, and the card `poster` is a WebP still from the film.
/**
 * @typedef {{ position: [number, number, number], target: [number, number, number], fov?: number }} View
 * @typedef {{ id: string, file?: string, title: string, category: string, description: string, href: string, poster: string, gif?: [number, number], still?: number, aspect?: number, caption?: string,
 *   orbit?: View & { minDistance?: number, maxDistance?: number, maxPolar?: number, bounds?: { min: [number, number, number], max: [number, number, number] } },
 *   views?: (View & { label: string })[], director?: boolean, film?: boolean, fur?: boolean, triptych?: boolean, music?: string, gaze?: boolean, pointer?: boolean, actions?: boolean, walk?: boolean, hint?: string, credit?: { text: string, href: string, author?: { name: string, handle: string, href: string }, license: string, licenseHref: string, note?: string, label?: string },
 *   video?: { src: string, poster: string, width: number, height: number }, source?: string, facts?: [string, string][],
 *   scenes?: boolean }} Demo
 */

// Littlest Tokyo (both showcase demos): camera limits and fly-to views.
const TOKYO_ORBIT = { position: [5, 2, 8], target: [0, 0.7, 0], fov: 40, minDistance: 0.35, maxDistance: 16, maxPolar: 96, bounds: { min: [-2.6, -1.1, -3], max: [2.9, 3.25, 2.5] } }
const TOKYO_VIEWS = [
  { label: "Overview", position: [5, 2, 8], target: [0, 0.7, 0] },
  { label: "Lucky cat", position: [2.3, 3.3, 3.6], target: [0.8, 2.75, 0.5] },
  { label: "Corner shop", position: [1.5, -0.2, 2.9], target: [0.7, -0.45, 1.3] },
  { label: "Street level", position: [1.6, -0.3, 4.0], target: [0.2, -0.4, 1.0] },
  { label: "Rooftop garden", position: [-1.2, 3.6, 3.4], target: [-0.3, 2.4, 0.4] },
  { label: "Back alley", position: [3.4, -0.55, 2.2], target: [1.4, -0.7, 0.6] },
]
const MONA_CREDIT = { text: "Mona Lisa by Leonardo da Vinci", href: "https://commons.wikimedia.org/wiki/File:Mona_Lisa,_by_Leonardo_da_Vinci,_from_C2RMF_retouched.jpg", license: "public domain", licenseHref: "https://creativecommons.org/publicdomain/mark/1.0/", label: "Painting", note: "C2RMF scan via Wikimedia Commons; 3D eyes, eyelids, frame and lighting by Motion SDK." }
const TOKYO_CREDIT = { text: "Littlest Tokyo by Glen Fox", href: "https://artstation.com/artwork/1AGwX", license: "CC BY 4.0", licenseHref: "https://creativecommons.org/licenses/by/4.0/" }
const POLAR_ORBIT = { position: [0.96, 0.98, 2.98], target: [0, 0.90, 0], fov: 36, minDistance: 0.75, maxDistance: 6.5, maxPolar: 98 }
const POLAR_VIEWS = [
  { label: "Hero 3/4", position: [0.96, 0.98, 2.98], target: [0, 0.90, 0], fov: 36 },
  { label: "Hood & fur", position: [0.24, 1.54, 1.12], target: [0, 1.48, 0.04], fov: 34 },
  { label: "Chest & rope", position: [0.30, 1.20, 1.26], target: [0, 1.16, 0.04], fov: 35 },
  { label: "Back & pack", position: [-0.92, 1.02, -2.86], target: [0, 0.92, -0.04], fov: 36 },
]
const POLAR_CREDIT = {
  label: "Assets",
  text: "Z-Image-Turbo (Apache-2.0)",
  href: "https://huggingface.co/Tongyi-MAI/Z-Image-Turbo",
  license: "TRELLIS.2 (MIT)",
  licenseHref: "https://huggingface.co/microsoft/TRELLIS.2-4B",
  note: "Concept image via Tongyi-MAI/Z-Image-Turbo (Apache-2.0); base 3D mesh via microsoft/TRELLIS.2-4B (MIT); retopology, shell/fin fur, 27-bone rig & clips in Blender 5.0; compressed with meshoptimizer (MIT). Full credits in apps/docs/public/showcase/polar-explorer/CREDITS.md.",
}
const DANCE_ORBIT = { position: [1.5, 1.1, 6.2], target: [0, 0.88, 0], fov: 33, minDistance: 2, maxDistance: 11, maxPolar: 95 }
const DANCE_VIEWS = [
  { label: "Front", position: [0, 0.95, 6.4], target: [0, 0.88, 0], fov: 33 },
  { label: "Three-quarter", position: [4.2, 1.15, 4.8], target: [0, 0.88, 0], fov: 33 },
  { label: "Profile", position: [6.2, 0.95, 0.2], target: [0, 0.88, 0], fov: 33 },
  { label: "Low hero", position: [-1.8, 0.55, 6.1], target: [0, 0.9, 0], fov: 34 },
]
const DANCE_CREDIT = {
  label: "Dancers",
  text: "Quaternius mannequins",
  href: "https://quaternius.com",
  license: "CC0 1.0",
  licenseHref: "https://creativecommons.org/publicdomain/zero/1.0/",
  note: "Photorealistic human clips, costume materials, BVH clips (MIT OR Apache-2.0), sets and lighting by Motion SDK. ControlNet passes adapted from misen (MIT).",
}
const CPP_STYLES_CREDIT = {
  label: "Based on",
  text: "cpp-3d-styles",
  href: "https://github.com/petergpt/cpp-3d-styles",
  author: { name: "Peter Gostev", handle: "@petergostev", href: "https://x.com/petergostev" },
  license: "MIT",
  licenseHref: "https://github.com/petergpt/cpp-3d-styles/blob/main/LICENSE",
  note: "Built natively with Motion SDK visual-language primitives; no upstream code or assets were copied.",
}

/** @type {Demo[]} */
export const demos = [
  {
    id: "physics-tower-strike", title: "Tower Strike", category: "Showcase",
    description: "A 10 m medieval keep of 2,182 individual stone blocks on a highland knoll, breached by a 220-tonne granite boulder: the v0.5.0 rigid-body engine with convex-hull and triangle-mesh colliders, islands and sleeping, and sun-lit dust. Every block is a dynamic body, which is more than the live stage holds, so this is the native render of the typed scene.",
    href: "/docs/features/physics", poster: "/renders/demos/physics-tower-strike.webp",
    video: { src: "/renders/demos/physics-tower-strike.mp4", poster: "/renders/demos/physics-tower-strike.jpg", width: 840, height: 472 },
    source: "https://github.com/brainfish-ai/motion/blob/main/examples/ts/physics-tower-strike.ts",
    facts: [
      ["Bodies", "2,182 dynamic box-collider stone blocks at 2,400 kg/m³ and one 220 t granite boulder (`collider: \"convex\"`)"],
      ["Ground", "11 static triangle-mesh colliders (`collider: \"mesh\"`) for the hillside, the knoll and the bedrock outcrops"],
      ["Solver", "Deterministic fixed 120 Hz step with a spatial-hash broadphase, island solver and sleeping: same scene, same rubble"],
      ["Dust", "Five bursts of sun-lit, shadow-receiving dust (`preset: \"dust\"`, `lit: true`) timed to the breach and collapse"],
      ["Textures", "Original tileable PBR sets and a golden-hour sky generated with Nano Banana 3"],
      ["Film", "7.2 s excerpt at 30 fps, rendered on a Mac GPU"],
    ],
  },
  {
    id: "polar-explorer",
    title: "Polar explorer",
    category: "Showcase",
    description: "Real-time 214,798-tri rigged and animated expedition character (2.53 MB meshopt GLB) with baked normal/AO/roughness maps, opt-in shell/fin wind fur, snow particles, and live LIT, CLAY and quad-preserving WIREFRAME passes. Concept image via Z-Image-Turbo (Apache-2.0); base 3D mesh via TRELLIS.2 (MIT).",
    href: "/showcase/polar-explorer",
    poster: "/renders/demos/polar-explorer.webp",
    still: 1.5,
    fur: true,
    orbit: POLAR_ORBIT,
    views: POLAR_VIEWS,
    actions: true,
    hint: "Drag to orbit · Keys 1–3 switch LIT / CLAY / WIREFRAME · Keys 4–5 switch Idle / Wind walk",
    credit: POLAR_CREDIT,
    facts: [
      ["Geometry", "214,798 tris (108,467 verts) across 10 meshes — 95.6% fewer than a 4.91M-tri static sculpt"],
      ["Rig & clips", "27 bones, GPU skinning, looping `blizzard_idle` (4.8 s) and `wind_walk` (2.0 s) + shader wind fur"],
      ["Asset size", "2.53 MB `EXT_meshopt_compression` + `KHR_mesh_quantization` GLB + 7 WebP PBR maps (1.65 MB)"],
      ["Opt-in bundle", "`@motion-sdk/core/fur` (`webgpu-fur` / `webgl-fur`) — 0 bytes added to default bundles"],
      ["Asset credits", "Concept: Tongyi-MAI/Z-Image-Turbo (Apache-2.0) · Base 3D: microsoft/TRELLIS.2-4B (MIT) · Retopo/rig: Blender 5.0 · Compression: meshoptimizer (MIT)"],
    ],
  },
  {
    id: "bharatanatyam",
    title: "Bharatanatyam triptych",
    category: "Showcase",
    description: "One pose-locked 19-bone Bharatanatyam BVH clip driving three panels in frame-exact lockstep: the photorealistic human dancer from the X launch (blurred-pillarbox framed), the live clay mannequin, and the OpenPose COCO-18 skeleton. Switch the mannequin between clay, depth, normal and PBR, toggle the dressed 3D figure, or turn on Record mode for a clean 16:9 capture.",
    href: "/docs/features/models",
    poster: "/renders/demos/bharatanatyam.webp",
    still: 3.21,
    triptych: true,
    orbit: DANCE_ORBIT,
    views: DANCE_VIEWS,
    director: true,
    hint: "Drag any panel to orbit the 3D views · R for Record mode · L hides labels",
    credit: DANCE_CREDIT,
    facts: [
      ["Motion", "Pose-locked 8.0 s (193 frames @ 24 fps) 19-bone Bharatanatyam BVH extracted from human dance video and retargeted live onto the mannequin's skeleton"],
      ["Lockstep", "Shared clock seeks the human MP4 and both ControlNet engines every frame: same `t` across Play, Pause, Scrub, Replay and loop"],
      ["Human panel", "Photorealistic H.264 clip (`showcase/indian-dance/bharatanatyam-human.mp4`) with blurred letterbox fill; optional dressed Quaternius 3D figure toggle"],
      ["Opt-in bundle", "`@motion-sdk/core/controlnet` (`webgpu-controlnet` / `webgl-controlnet`): 0 bytes added to default bundles"],
    ],
  },
  {
    id: "kalaripayattu",
    title: "Kalaripayattu triptych",
    category: "Showcase",
    description: "One pose-locked 19-bone Kalaripayattu BVH clip driving three panels in frame-exact lockstep: the photorealistic human practitioner from the X launch (blurred-pillarbox framed), the live clay mannequin, and the OpenPose COCO-18 skeleton. Switch the mannequin between clay, depth, normal and PBR, toggle the dressed 3D figure, or turn on Record mode for a clean 16:9 capture.",
    href: "/docs/features/models",
    poster: "/renders/demos/kalaripayattu.webp",
    still: 3.29,
    triptych: true,
    orbit: DANCE_ORBIT,
    views: DANCE_VIEWS,
    director: true,
    hint: "Drag any panel to orbit the 3D views · R for Record mode · L hides labels",
    credit: DANCE_CREDIT,
    facts: [
      ["Motion", "Pose-locked 8.0 s (193 frames @ 24 fps) 19-bone Kalaripayattu BVH extracted from human dance video and retargeted live onto the mannequin's skeleton"],
      ["Lockstep", "Shared clock seeks the human MP4 and both ControlNet engines every frame: same `t` across Play, Pause, Scrub, Replay and loop"],
      ["Human panel", "Photorealistic H.264 clip (`showcase/indian-dance/kalaripayattu-human.mp4`) with blurred letterbox fill; optional dressed Quaternius 3D figure toggle"],
      ["Opt-in bundle", "`@motion-sdk/core/controlnet` (`webgpu-controlnet` / `webgl-controlnet`): 0 bytes added to default bundles"],
    ],
  },
  { id: "littlest-tokyo", title: "Littlest Tokyo", category: "Showcase", description: "The three.js keyframe example, ported: a 4K-textured diorama with baked occlusion and its own animation clip. Drag to orbit, scroll or pinch to zoom right in. Model by Glen Fox, CC BY 4.0.", href: "/docs/features/models", poster: "/renders/demos/littlest-tokyo.webp", still: 3, orbit: TOKYO_ORBIT, views: TOKYO_VIEWS, credit: TOKYO_CREDIT },
  { id: "tokyo-after-dark", title: "Tokyo after dark", category: "Showcase", description: "Our night-time take on the same diorama: shops flicker on, neon spills onto wet streets, rain catches the glow, and a three-shot camera plays until you grab the view.", href: "/docs/features/models", poster: "/renders/demos/tokyo-after-dark.webp", still: 5, orbit: TOKYO_ORBIT, views: TOKYO_VIEWS, director: true, credit: TOKYO_CREDIT },
  { id: "mona-lisa-eyes", title: "Mona Lisa", category: "Showcase", description: "The Mona Lisa in a gilded frame, with real 3D eyes that follow your mouse, your finger on a phone, or the phone's tilt. Her eyes lead and her head turns, nods and leans after them; she blinks now and then, and the frame tilts a little toward you.", href: "/docs/reference/player", poster: "/renders/demos/mona-lisa-eyes.webp", still: 0, gaze: true, credit: MONA_CREDIT },
  { id: "pip", title: "Pip says hi", category: "Showcase", description: "A hand-authored toy character, rigged like a Blender export. Its body is a skinned glTF whose clips crossfade when you pick a mood; its mouth, brows and eyes are shape keys; and three look_at constraints turn its eyes, head and body toward your pointer. Knit and fuzz get sheen, the eyes and shoes clearcoat.", href: "/docs/features/models#blending-clips", poster: "/renders/demos/pip.webp", pointer: true, actions: true, hint: "Move your mouse or touch the stage: Pip looks at you. Keys 1 to 4 pick a mood." },
  { id: "film-little-star", title: "Pip and the Little Star", category: "Showcase", description: "A hand-authored one-minute short in a soft storybook style: Pip, a little fox, and a fallen star in his school garden on a golden afternoon. Written with film(): three sequences, 13 shots, beats and four exportable clips on one timeline. Scrub the minute or jump to a shot, beat or clip in the strip under the stage.", href: "/docs/guides/films", poster: "/renders/demos/film-little-star.webp", still: 40, film: true },
  { id: "launch", title: "Launch: sticker laptop", category: "Showcase", description: "A 15-second launch film, live: stickers peel off a sheet onto a laptop lid, then the lid swaps to a dark end card. It is one typed TypeScript scene (textured stickers, shadows, a peel, cut-out lettering) rendered by the engine in your browser, with no video behind it. Scrub it, pause it or replay it.", caption: "Built entirely in Motion, typed TypeScript. No video: this is the live scene.", href: "/docs/features/textures", poster: "/renders/demos/launch.webp", still: 10.3, aspect: 4 / 5 },
  { id: "interactive-state-machine", title: "Interactive CTA orb", category: "Interactive", description: "Hover and click drive a state machine. Try it once the scene is playing.", href: "/docs/features/state-machines", poster: "/renders/demos/interactive-state-machine.gif" },
  { id: "vr-kings-chamber", title: "King's Chamber", category: "VR", description: "Step inside an ancient Egyptian tomb. A 360° panorama you look around by dragging.", href: "/docs/guides/vr-panoramas", poster: "/renders/demos/vr-kings-chamber-poster.jpg", orbit: { position: [0, 1.6, -0.01], target: [0, 1.6, 0], fov: 75, minDistance: 0.01, maxDistance: 0.01, minPolar: 30, maxPolar: 150, rotateSpeed: 0.33 }, hint: "Drag to look around" },
  { id: "vr-giza-night", title: "Giza at Night", category: "VR", description: "Stand before the Great Pyramid under a starlit sky. A 360° panorama you look around by dragging.", href: "/docs/guides/vr-panoramas", poster: "/renders/demos/vr-giza-night-poster.jpg", orbit: { position: [-0.00707, 1.6, -0.00707], target: [0, 1.6, 0], fov: 75, minDistance: 0.01, maxDistance: 0.01, minPolar: 30, maxPolar: 150, rotateSpeed: 0.33 }, hint: "Drag to look around" },
  { id: "vr-rainforest", title: "Rainforest Canyon", category: "VR", description: "Explore a lush tropical gorge with glowing mushrooms. A 360° panorama you look around by dragging.", href: "/docs/guides/vr-panoramas", poster: "/renders/demos/vr-rainforest-poster.jpg", orbit: { position: [0, 1.6, -0.01], target: [0, 1.6, 0], fov: 75, minDistance: 0.01, maxDistance: 0.01, minPolar: 30, maxPolar: 150, rotateSpeed: 0.33 }, hint: "Drag to look around" },
  { id: "vr-orbital-deck", title: "Orbital Deck", category: "VR", description: "Float in a sci-fi space station with Earth below. 360° panorama with AI depth creates an immersive zero-gravity experience.", href: "/docs/guides/vr-panoramas", poster: "/renders/demos/vr-orbital-deck-poster.jpg", orbit: { position: [0, 1.6, -0.01], target: [0, 1.6, 0], fov: 75, minDistance: 0.01, maxDistance: 0.01, minPolar: 30, maxPolar: 150, rotateSpeed: 0.33 }, hint: "Drag to look around" },
  { id: "orbital-booster", title: "Heavy-lift booster", category: "Characters & Worlds", description: "A hand-authored two-stage orbital booster on a dusk launch pad, with a lathed ogive fairing, lathed engine bells and extruded landing legs from the modelling kit. Seven seconds from ignition to climb. Not model output.", href: "/docs/features/modelling", poster: "/renders/demos/orbital-booster.webp", gif: [1.7, 5] },
  { id: "clay-robot-turnaround", title: "Clay robot turnaround", category: "Characters & Worlds", description: "One generated 8-view turnaround sheet becomes a character you can walk around: an angle flipbook on cylindrical billboards picks the view that matches where the camera stands. Eight robots face out on a ring and the one on the pedestal spins. Sprite sheet generated with Nano Banana 3.", href: "/docs/features/textures#billboards", poster: "/renders/demos/clay-robot-turnaround.webp", still: 0.8 },
  { id: "paper-valley", title: "Paper valley", category: "Characters & Worlds", description: "Four generated cut-paper layers at different depths, so the camera's moves turn a flat illustration into a parallax diorama: a push in, a long-lens close-up on the glowing cabin window and a pull back, with drifting mist. Layers generated with Nano Banana 3.", href: "/docs/features/shots", poster: "/renders/demos/paper-valley.webp", still: 2.5 },
  { id: "relit-room", title: "Relit room", category: "Characters & Worlds", description: "One generated photo of a clockmaker's bench on a single flat plane, with the normal map and roughness map the image model drew from it. A warm point light sweeps across the shelves and the bench, so jars, gears and brick pick up their own shading and glints. Images generated with Nano Banana 3; the lighting is the engine's.", href: "/docs/features/lighting#custom-lights", poster: "/renders/demos/relit-room.webp", still: 5.6 },
  { id: "pyramid-torch-walk", title: "Pyramid torch walk", category: "Characters & Worlds", description: "A first-person walk by torchlight into the Great Pyramid of Giza as it stood newly finished, about 2560 BCE, before the burial: the white casing and original north entrance at night, the Descending Passage, the open Ascending Passage, the Grand Gallery, the Antechamber with its raised portcullis slabs, and the granite coffer in the King's Chamber. Each stage is one photographic Nano Banana 3 plate with a derived depth mesh and normal map, relit live by the flickering torch you carry, as in Relit room. Take over at any time and walk the route yourself. Original score by ElevenLabs Music (turn the sound on).", href: "/docs/features/lighting", poster: "/renders/demos/pyramid-torch-walk.webp", still: 33, music: "/showcase/pyramid-torch-walk/soundtrack.mp3", walk: true, hint: "Drag to look · Arrows to walk" },
  { id: "depth-lane", title: "Depth lane", category: "Characters & Worlds", description: "A generated photo of a hillside lane and the depth map drawn from it, turned into a displaced glTF mesh by a small script. The camera drifts and pushes in, so the pots, steps and far houses slide past each other, while a spot light sweeps from the flowers to the door. Photo and depth map generated with Nano Banana 3.", href: "/docs/features/models#gltf-models", poster: "/renders/demos/depth-lane.webp", still: 2.5 },
  { id: "layered-puppet", title: "Layered puppet", category: "Characters & Worlds", description: "One generated character drawn as five separate parts (back hair, body, two arms, head) on planes at different depths, hung on a five-bone rig. She breathes and tilts her head while the camera arcs 50 degrees around her, and halfway through the layers slide apart in depth. Parts drawn with Nano Banana 3, one edit per part.", href: "/docs/features/rigging", poster: "/renders/demos/layered-puppet.webp", still: 3 },
  { id: "asset-sheet-level", title: "Asset sheet level", category: "Physics", description: "One generated asset sheet (a robot, two crate faces, a grass tile, a tree and a boulder) stood up as a small level. The crates are real boxes stacked as rigid bodies; the robot is a billboard on a heavy box body that drives in and knocks the stack over. Sheet drawn with Nano Banana 3.", href: "/docs/features/physics", poster: "/renders/demos/asset-sheet-level.webp", still: 3.4 },
  {
    id: "inverted-physics",
    title: "Inverted physics",
    category: "Physics",
    description: "Four playable inverted-physics vignettes live in WebGL: a cast-iron anvil that shatters on a glass marble, a clay brick that jiggles like gelatin, a water droplet that crystallises on impact, and brass that drapes like warm taffy. Switch scenes, trigger the beat, orbit the camera, and flip PBR / Clay / Wireframe to see it's real-time code — not a film.",
    href: "/docs/features/physics",
    poster: "/renders/demos/inverted-physics.webp",
    still: 0.95,
    scenes: true,
    actions: true,
    orbit: { position: [2.55, 1.7, 4.35], target: [0, 0.55, 0], fov: 36, minDistance: 1.2, maxDistance: 9, maxPolar: 88 },
    views: [
      { label: "Overview", position: [2.55, 1.7, 4.35], target: [0, 0.55, 0], fov: 36 },
      { label: "Hero", position: [1.15, 1.0, 2.55], target: [0, 0.5, 0], fov: 34 },
      { label: "Low", position: [1.7, 0.42, 3.3], target: [0, 0.32, 0], fov: 38 },
      { label: "Side", position: [4.1, 1.05, 0.15], target: [0, 0.5, 0], fov: 36 },
    ],
    hint: "Click the canvas or press Trigger · Keys 1–3 switch PBR / Clay / Wireframe · Tabs swap scenes",
    facts: [
      ["Scenes", "Four deterministic physics vignettes switched live via `player.load` without tearing down the GPU device"],
      ["Solver", "Fixed 120 Hz XPBD bake on the opt-in physics bundle (`webgpu-physics` / `webgl-physics`): shatter, soft jelly pads, cloth melt"],
      ["View modes", "Live PBR · Clay · Wireframe material patches (same pattern as Polar Explorer)"],
      ["Bundle", "Physics is fetched only when the scene needs it — lean / authoring / WebGL2 caps stay +0 bytes"],
    ],
  },
  { id: "three-materials", title: "Three materials, one light", category: "Characters & Worlds", description: "Hammered copper on a sphere, worn leather on a torus knot and painted crate wood on a box, each with a colour, normal and roughness map drawn by Nano Banana 3. One point light circles them, with no environment map, so every dent and highlight comes from the maps.", href: "/docs/features/materials", poster: "/renders/demos/three-materials.webp", still: 1.5 },
  { id: "svg-painter", title: "SVG painter", category: "Characters & Worlds", description: "Vector drawings painted stroke by stroke inside a 3D scene.", href: "/docs/features/svg", poster: "/renders/demos/svg-painter.gif" },
  { id: "rig-octopus", title: "Rigged octopus", category: "Characters & Worlds", description: "IK chains and constraints animate eight tentacles from a few goals.", href: "/docs/guides/walk-cycle", poster: "/renders/demos/rig-octopus.gif" },
  { id: "city-block", title: "City block", category: "Characters & Worlds", description: "Prefabs, paths and a shot list make a small living world.", href: "/docs/features/prefabs", poster: "/renders/demos/city-block.gif" },
  { id: "world-taste-valley", title: "World taste: the valley", category: "Characters & Worlds", description: "A golden-hour mountain valley with a lake, wind in the grass and pines on the slopes. Based on world-taste by Prasenjit (@prasenx), MIT licensed.", href: "/docs/features/terrain", poster: "/renders/demos/world-taste-valley.webp", still: 24.5, director: true, credit: { label: "Based on", text: "world-taste", href: "https://github.com/StarKnightt/world-taste", author: { name: "Prasenjit", handle: "@prasenx", href: "https://x.com/prasenx" }, license: "MIT", licenseHref: "https://github.com/StarKnightt/world-taste/blob/main/LICENSE", note: "Port of the valley template. Procedural geometry only; no upstream assets were copied." } },
  { id: "physics-cloth", title: "Cloth", category: "Physics", description: "A cloth sheet drapes and settles, simulated deterministically.", href: "/docs/features/physics", poster: "/renders/demos/physics-cloth.gif" },
  { id: "physics-flag", title: "Flag in the wind", category: "Physics", description: "Wind forces ripple a pinned flag.", href: "/docs/features/physics", poster: "/renders/demos/physics-flag.gif" },
  { id: "physics-demolition", title: "Demolition", category: "Physics", description: "Rigid bodies tumble when a wall gives way.", href: "/docs/features/physics", poster: "/renders/demos/physics-demolition.gif" },
  { id: "physics-flood", title: "Flash flood", category: "Physics", description: "Water rushes through a scene and carries debris with it.", href: "/docs/features/physics", poster: "/renders/demos/physics-flood.gif" },
  { id: "physics-hand", title: "Articulated hand", category: "Physics", description: "A jointed hand closes and opens with physical contact.", href: "/docs/features/physics", poster: "/renders/demos/physics-hand.gif" },
  { id: "cpp-style-535-isometric-pixel", file: "cpp-styles/535-isometric-pixel", title: "535 · Isometric pixel canal", category: "Visual Language", description: "Orthographic 2:1 dimetric pixel-art diorama with internal depth contours and hue-shifted 3-tone ramps. Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-535-isometric-pixel.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
  { id: "cpp-style-534-one-bit-dither", file: "cpp-styles/534-one-bit-dither", title: "534 · One-bit dither lighthouse", category: "Visual Language", description: "Strictly 2-colour 8×8 Bayer ordered dither with sweeping lighthouse beam and bowing puffins. Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-534-one-bit-dither.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
  { id: "cpp-style-227-low-poly-feast", file: "cpp-styles/227-low-poly-feast", title: "227 · Low-poly feast", category: "Visual Language", description: "Torchlit flat-shaded medieval banquet hall with faceted grapes, royal guests, and a giant roasted turkey. Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-227-low-poly-feast.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
  { id: "cpp-style-536-hidden-line-teapot", file: "cpp-styles/536-hidden-line-teapot", title: "536 · Hidden-line teapot", category: "Visual Language", description: "Depth-occluded glowing cyan wireframe teapot pouring an amber arc into a rising teacup. Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-536-hidden-line-teapot.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
  { id: "cpp-style-449-editorial-halftone", file: "cpp-styles/449-editorial-halftone", title: "449 · Editorial halftone", category: "Visual Language", description: "Light-space halftone dot screen with monochrome ink and spot-red coat, beret, and scarf. Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-449-editorial-halftone.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
  { id: "cpp-style-496-comic-workshop", file: "cpp-styles/496-comic-workshop", title: "496 · Comic workshop", category: "Visual Language", description: "Heavy pressure-varied depth+normal ink lines, cel bands, and object-space halftone in a kinetic workshop. Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-496-comic-workshop.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
  { id: "cpp-style-136-cel-shading-duel", file: "cpp-styles/136-cel-shading-duel", title: "136 · Cel shading duel", category: "Visual Language", description: "Explicit cel diffuse thresholds, sharp specular cutoffs, and cool rim lighting on skinned CC0 plate-armour knights in a gothic hall. Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed; knight mesh derived from Stuffin3D 'Full Plate Medieval Knight' (CC0 1.0 Public Domain).", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-136-cel-shading-duel.webp", still: 3.0, credit: { ...CPP_STYLES_CREDIT, note: "Built natively with Motion SDK cel shaders & glTF skinning; no upstream cpp-3d-styles code or assets were copied. Plate-armour knight mesh (`136-knight.glb`) derived from Stuffin3D 'Full Plate Medieval Knight' (https://stuffin3d.com/en/model/medieval-knight), CC0 1.0 Public Domain." } },
  { id: "cpp-style-526-engineering-blueprint", file: "cpp-styles/526-engineering-blueprint", title: "526 · Engineering blueprint", category: "Visual Language", description: "Reciprocating slider-crank flywheel rendered with white edges, dashed back-lines, and a zero-wasm blueprint grid. Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-526-engineering-blueprint.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
  { id: "cpp-style-475-hand-inked-cel", file: "cpp-styles/475-hand-inked-cel", title: "475 · Hand-inked cel", category: "Visual Language", description: "Animated 8 fps line boil, pressure-varied ink lines, and animate-on-twos timing in a cathedral wedding. Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-475-hand-inked-cel.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
  { id: "cpp-style-553-digital-glitch", file: "cpp-styles/553-digital-glitch", title: "553 · Digital glitch", category: "Visual Language", description: "Time-driven horizontal row slicing and RGB cyan/red channel offsets via zero-wasm glitchPost(). Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-553-digital-glitch.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
  { id: "cpp-style-271-tilt-shift-miniatures", file: "cpp-styles/271-tilt-shift-miniatures", title: "271 · Tilt-shift miniatures", category: "Visual Language", description: "Tilted focus plane depth of field turning a sunlit market street and cyclists into a miniature toy set. Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-271-tilt-shift-miniatures.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
  { id: "cpp-style-533-colour-ascii", file: "cpp-styles/533-colour-ascii", title: "533 · Colour ASCII cat", category: "Visual Language", description: "Full-colour 5×7 procedural bitmap ASCII glyph mapping via zero-wasm asciiPost(). Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-533-colour-ascii.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
  { id: "cpp-style-503-wet-street-night", file: "cpp-styles/503-wet-street-night", title: "503 · Wet street night", category: "Visual Language", description: "Roughness-stretched planar neon reflections and raindrop ripple normals via wetStreet(). Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-503-wet-street-night.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
  { id: "cpp-style-473-ink-wash", file: "cpp-styles/473-ink-wash", title: "473 · Ink wash", category: "Visual Language", description: "Xuan rice-paper fibres, soft sumi-e ink bleed, and pressure-varied brush contours via inkWashPost(). Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-473-ink-wash.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
  { id: "cpp-style-370-claymation", file: "cpp-styles/370-claymation", title: "370 · Claymation strongman", category: "Visual Language", description: "Matte terracotta clay shading and stepped stop-motion playback on twos via onTwos(12). Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-370-claymation.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
  { id: "cpp-style-470-riso", file: "cpp-styles/470-riso", title: "470 · Risograph portrait", category: "Visual Language", description: "Two-drum cobalt and fluorescent-pink spot-colour overprint with independent plate misregistration via riso(). Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.", href: "/docs/features/stylise", poster: "/renders/demos/cpp-style-470-riso.webp", still: 3.0, credit: CPP_STYLES_CREDIT },
]

// Live examples on docs pages: <LiveExample id="..." /> runs
// examples/ts/live/<id>.ts with the controls from its `live` export.
export const liveExamples = ["shape-keys-face", "clip-crossfade", "material-layers-live", "alpha-flipbook", "skinned-splats", "look-at"]
