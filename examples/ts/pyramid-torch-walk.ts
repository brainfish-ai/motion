/**
 * HAND-AUTHORED scene (written with an AI assistant; not output of the
 * Motion scene model). The six photographic plates, their depth maps and
 * their normal maps were generated with Nano Banana 3 (except the
 * Antechamber's depth and normal maps, which are a procedural box room of
 * the chamber's size; see LICENSE.md), the flame sprite too,
 * and the soundtrack with Eleven Music (ElevenLabs); see
 * apps/docs/public/showcase/pyramid-torch-walk/LICENSE.md for every prompt.
 *
 * Pyramid torch walk: a first-person walk, holding a torch, from the night
 * desert into the Great Pyramid of Giza and up to the King's Chamber, as it
 * stood in Khufu's reign (4th Dynasty, about 2560 BCE), newly finished and
 * not yet sealed for the burial. On /demos you can take over: drag to look,
 * arrow keys or WASD to walk the route (the `walk` export).
 *
 * How it is made (the relit room technique, on depth meshes):
 * - Each stage is one generated photograph, prompted as a film still lit
 *   only by a hand-held torch. Nano Banana 3 then drew a depth map and a
 *   tangent-space normal map from each, and examples/gen/gen_pyramid_plates.py
 *   turned the depth into a mesh (a 160 x 90 grid pushed out along the
 *   capture camera's rays, as in depth lane) with the normals renormalised
 *   (as in relit room). The night exterior is a single flat plane.
 * - The plate's photo is both its colour map and a dim self-lit layer, so
 *   the deep shadows of the photograph stay; the torch you carry is a real
 *   point light on top, so as you walk the walls near you brighten, every
 *   joint and chisel mark picks up the normal map, and the light flickers
 *   (the light jitters and the self-lit layer breathes).
 * - The camera walks along each plate's own axis (the direction from the
 *   capture camera to the dark far end of the passage), so it stays inside.
 *   A depth mesh only holds what its photo saw, so each stage moves a few
 *   metres and then the walk dips to black and goes on in the next stage.
 *
 * The route and the sizes the prompts ask for (Wikipedia's "Great Pyramid of
 * Giza", after Petrie 1883, Maragioglio & Rinaldi 1965 and Lehner 1997):
 * 1. Outside: 230.3 m base, 146.6 m high, faces at 51.84 degrees, in an
 *    unbroken casing of polished white Tura limestone, under the stars. The
 *    original entrance is about 17 m up the north face, east of centre.
 * 2. Descending Passage: 1.05 m wide, 1.20 m high, down at 26.5 degrees.
 * 3. Ascending Passage: same section, up at 26.1 degrees for 39.3 m. It is
 *    open: the granite plugs were slid down only when the burial was
 *    sealed, so this is the pre-burial state.
 * 4. Grand Gallery (the hero): 46.7 m long, 8.6 m high, ramps with their
 *    slots either side of a 1 m channel, seven corbelled courses.
 * 5. Antechamber: 2.95 x 1.65 x 3.8 m, granite, three portcullis slabs
 *    hanging raised on ropes over logs.
 * 6. King's Chamber: red Aswan granite, 10.47 x 5.23 x 5.84 m, with the
 *    granite coffer (2.28 x 0.98 x 1.05 m) at the west end and its lid
 *    beside it on timber blocks.
 *
 * Choices and licence, stated honestly:
 * - Freshly dressed stone; no robbers' tunnel, no modern lights, rails,
 *   walkways, signs or graffiti (all asked for in every prompt).
 * - The plates are generated, not surveyed: they follow the prompts' sizes
 *   and features but are an image model's reading of them, and the depth is
 *   the model's estimate (scaled here to plausible metres).
 * - Each stage is a few metres of its passage; the cuts skip the rest (the
 *   whole route is about 130 m).
 *
 *   node examples/ts/pyramid-torch-walk.ts > pyramid-torch-walk.json
 *   motion-sdk render pyramid-torch-walk.json --export film
 *   ffmpeg -i pyramid-torch-walk.mp4 -i soundtrack.mp3 -c:v copy -shortest out.mp4
 *
 * The asset paths are site-absolute (/showcase/...): the docs serve them from
 * apps/docs/public. To render with the CLI from the repo root, point them at
 * that folder, e.g. `sed 's#"/showcase/#"apps/docs/public/showcase/#'`.
 */
import { defineScene, flipbook, key, track, wiggle, type Material, type Node, type Vec3 } from "@motion-sdk/scene";

export const ASSETS = "/showcase/pyramid-torch-walk";
/** The Eleven Music score, timed to this walk (58 s). The site plays it in step with the scene. */
export const MUSIC = `${ASSETS}/soundtrack.mp3`;

const DURATION = 58;
const D = Math.PI / 180;
/** The capture camera's vertical field of view (FOV in examples/gen/gen_pyramid_plates.py). */
export const CAPTURE_FOV = 50;
const FOV = 40; // narrower than the capture, so the meshes' edges and stretched sides stay out of frame

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const round = (v: Vec3): Vec3 => v.map((x) => +x.toFixed(3)) as Vec3;

// ------------------------------------------------------------------ stages
// `axis` and `far` come from gen_pyramid_plates.py (the direction to the far
// end of the plate, and how far that is); `walk` is how far the stage
// walks along it, `side` the room either side for the interactive walk.
// Each plate sits at its own place in the world, 300 m apart.
type Plate = { id: string; time: [number, number]; axis: Vec3; walk: number; side: number; rough: number; label: string };
const PLATES: Plate[] = [
  { id: "face", time: [0, 7], axis: [0, 0, -1], walk: 5, side: 1.5, rough: 0.9, label: "North face" },
  { id: "descend", time: [7, 16], axis: [0, -0.014, -1], walk: 0.45, side: 0.08, rough: 0.85, label: "Descending Passage" },
  { id: "ascend", time: [16, 25], axis: [-0.004, 0.029, -1], walk: 0.5, side: 0.08, rough: 0.85, label: "Ascending Passage" },
  { id: "gallery", time: [25, 41], axis: [0.001, 0.036, -1], walk: 1.4, side: 0.25, rough: 0.85, label: "Grand Gallery" },
  { id: "ante", time: [41, 48], axis: [0, 0, -1], walk: 0.5, side: 0.15, rough: 0.6, label: "Antechamber" },
  { id: "king", time: [48, 58], axis: [0.05, 0.04, -1], walk: 0.55, side: 0.25, rough: 0.6, label: "King's Chamber" },
];
const SPACING = 300;
/** How bright the photograph itself stays (its self-lit layer); the torch light adds to it. */
const GLOW = 4.2; // the engine needs about 5 for a self-lit map to match the photo
const originOf = (i: number): Vec3 => [i * SPACING, 0, 0];
// The night exterior: one flat plane far enough out that the push-in stays small.
const FACE_DIST = 70;
const FACE_H = 2 * Math.tan((CAPTURE_FOV / 2) * D) * FACE_DIST;

const textures: Record<string, { src: string; size?: number }> = {
  flame: { src: `${ASSETS}/flame.jpg` },
};
const materials: Record<string, Material> = {};
const nodes: Record<string, Node> = {};
PLATES.forEach((p, i) => {
  textures[p.id] = { src: `${ASSETS}/${p.id}.jpg`, size: 2048 };
  const flat = p.id === "face";
  if (!flat) textures[`${p.id}_n`] = { src: `${ASSETS}/${p.id}_n.jpg`, size: 2048 };
  // The photo twice: as the colour the torch lights, and as a dim self-lit
  // layer that keeps the photograph's own firelight and shadows.
  materials[p.id] = {
    color: "#ffffff",
    map: { texture: p.id },
    ...(flat ? {} : { normal_map: { texture: `${p.id}_n` }, normal_scale: 0.7 }),
    emissive: "#ffffff",
    emissive_map: { texture: p.id },
    emissive_intensity: flat ? 4.6 : GLOW,
    roughness: p.rough,
    metalness: 0,
    double_sided: true,
  };
  nodes[`plate_${p.id}`] = flat
    ? { transform: { position: add(originOf(i), [0, 0, -FACE_DIST]) }, mesh: { geometry: { plane: { size: [+(FACE_H * 16 / 9).toFixed(2), +FACE_H.toFixed(2)] } }, material: p.id, cast_shadows: false, receive_shadows: false } }
    : { transform: { position: originOf(i) }, mesh: { geometry: { model: { src: `${ASSETS}/${p.id}.glb` } }, material: p.id, cast_shadows: false, receive_shadows: false } };
});

// -------------------------------------------------------- the scripted walk
// In each stage the eye walks from the capture point along the axis, with a
// slow handheld drift in where it looks.
const RATE = 10; // keys per second
const eyeKeys: ReturnType<typeof key<Vec3>>[] = [];
const lookKeys: ReturnType<typeof key<Vec3>>[] = [];
const handKeys: ReturnType<typeof key<Vec3>>[] = [];
const turnKeys: ReturnType<typeof key<Vec3>>[] = [];
const norm = (v: Vec3): Vec3 => mul(v, 1 / (Math.hypot(...v) || 1));
// Where each stage looks, as yaw/pitch offsets (degrees) over its time: a
// look up the gallery's corbels, a turn to the coffer.
const GLANCE: Record<string, [number, number, number][]> = {
  face: [[0, 0, 0], [1, 0, 1.5]],
  descend: [[0, 0, 0], [0.5, 2.5, -1.5], [1, -1.5, 0]],
  ascend: [[0, 0, 1], [0.5, -2.5, 2], [1, 1.5, 1]],
  gallery: [[0, 0, 0], [0.3, 2.5, 4], [0.65, -3, 8], [1, 0, 3]],
  ante: [[0, 0, 1], [0.5, 4, 5], [1, -1.5, 1]],
  king: [[0, 0, 0], [0.5, 2, -2], [1, 3.5, -3.5]],
};
const glance = (id: string, u: number): [number, number] => {
  const g = GLANCE[id];
  let i = 0;
  while (i < g.length - 2 && u > g[i + 1][0]) i++;
  const [a, b] = [g[i], g[i + 1]];
  const k = Math.max(0, Math.min(1, (u - a[0]) / (b[0] - a[0])));
  const e = (1 - Math.cos(Math.PI * k)) / 2;
  return [a[1] + (b[1] - a[1]) * e, a[2] + (b[2] - a[2]) * e];
};
PLATES.forEach((p, i) => {
  const [t0, t1] = p.time;
  const ax = norm(p.axis);
  const baseYaw = Math.atan2(-ax[0], -ax[2]) / D;
  const basePitch = Math.asin(ax[1]) / D;
  const last = i === PLATES.length - 1;
  for (let t = t0; t <= t1 - (last ? 0 : 0.01) + 1e-6; t = +(t + 1 / RATE).toFixed(4)) {
    const u = (t - t0) / (t1 - t0);
    // Ease in and out of a slow walk; a gentle step bob.
    const s = p.walk * (u - Math.sin(2 * Math.PI * u) / (2 * Math.PI));
    const bob = 0.012 * Math.sin(t * 1.7 * 2 * Math.PI) * Math.sin(Math.PI * u);
    const eye = add(add(originOf(i), mul(ax, s)), [0, bob, 0]);
    const [gy, gp] = glance(p.id, u);
    const yw = (baseYaw + gy) * D, pt = (basePitch + gp) * D;
    const dir: Vec3 = [-Math.sin(yw) * Math.cos(pt), Math.sin(pt), -Math.cos(yw) * Math.cos(pt)];
    const tt = last && u >= 1 ? DURATION : +t.toFixed(3);
    eyeKeys.push(key(tt, round(eye), "linear"));
    lookKeys.push(key(tt, round(add(eye, mul(dir, 4))), "linear"));
    handKeys.push(key(tt, round(eye), "linear"));
    turnKeys.push(key(tt, [+Math.max(-28, Math.min(28, pt / D)).toFixed(2), +(yw / D).toFixed(2), 0], "linear"));
  }
});

// ---------------------------------------------------------------- the torch
// `hand` rides with the eye; the torch, its flame, its light, embers and the
// black cards for the cuts are its children.
const TORCH: Vec3 = [0.17, -0.1, -0.3]; // close in, so the walls never pass in front of it
nodes.hand = { transform: { position: eyeKeys[0].value } };
nodes.torch = { parent: "hand", transform: { position: TORCH, rotation: [-12, 0, -16], scale: [0.49, 0.49, 0.49] } };
nodes.stick = { parent: "torch", transform: { position: [0, -0.26, 0] }, mesh: { geometry: { cylinder: { radius: 0.014, height: 0.42, segments: 10 } }, material: "stick" } };
nodes.wrap = { parent: "torch", transform: { position: [0, -0.04, 0] }, mesh: { geometry: { cylinder: { radius: 0.024, height: 0.1, segments: 12 } }, material: "wrap" } };
nodes.flame = { parent: "torch", transform: { position: [0, 0.075, 0] }, mesh: { geometry: { plane: { size: [0.24, 0.24] } }, material: "flame", billboard: "spherical", cast_shadows: false } };
nodes.flicker = { parent: "torch", transform: { position: [0, 0.09, 0] } };
nodes.embers = { parent: "torch", transform: { position: [0, 0.11, 0] }, particles: { preset: "embers", count: 16, size: 0.004, lifetime: 0.9, speed: 0.25, emitter: { sphere: { radius: 0.025 } }, direction: [0, 1, 0], spread: 25, gravity: [0, 0.3, 0], seed: 4 } };
// Dips to black between stages (scripted), and the walk's cut card.
nodes.dip = { parent: "hand", transform: { position: [0, 0, -0.07] }, mesh: { geometry: { plane: { size: [0.4, 0.25] } }, material: "black", cast_shadows: false } };
nodes.veil = { parent: "hand", transform: { position: [0, 0, -0.06], scale: [0.001, 0.001, 0.001] }, mesh: { geometry: { plane: { size: [0.4, 0.25] } }, material: "black", cast_shadows: false } };

const dipKeys = [key(0, 1), key(1.0, 0)];
for (const p of PLATES.slice(1)) {
  const t = p.time[0];
  dipKeys.push(key(t - 0.6, 0), key(t - 0.05, 1), key(t + 0.05, 1), key(t + 0.7, 0));
}
dipKeys.push(key(DURATION - 1.6, 0), key(DURATION - 0.05, 1));
// The card is shrunk away between dips: even fully transparent it would hide
// the flame and embers (drawn after it) behind its depth.
const OFF: Vec3 = [0.001, 0.001, 0.001];
const ON: Vec3 = [1, 1, 1];
const snap = (t: number, from: Vec3, to: Vec3) => [key(t, from, "linear"), key(t + 0.01, to, "linear")];
const dipScale = [key(0, ON, "linear"), ...snap(1.05, ON, OFF)];
for (const p of PLATES.slice(1)) dipScale.push(...snap(p.time[0] - 0.66, OFF, ON), ...snap(p.time[0] + 0.75, ON, OFF));
dipScale.push(...snap(DURATION - 1.66, OFF, ON));

/** The interactive walk on /demos (apps/docs/lib/walk.ts): one straight stretch per stage. */
export const walk = {
  hand: "hand",
  veil: "veil",
  hide: ["dip"],
  fov: FOV,
  speed: 0.6,
  // A plate only holds what its photo saw (50 degree capture, 40 degree view),
  // so looking around is kept to the margin that is still inside the photo.
  yaw: 12,
  pitch: 8,
  stages: PLATES.map((p, i) => ({ origin: originOf(i), axis: round(norm(p.axis)), length: p.walk, side: p.side, time: p.time, label: p.label })),
};

const scene = defineScene({
  seed: 26,
  meta: {
    title: "Pyramid torch walk",
    description:
      "A torch-lit walk into the newly finished Great Pyramid of Giza, about 2560 BCE: six photographic Nano Banana 3 plates made into depth meshes with normal maps, relit by the torch you carry, from the north face at night to the coffer in the King's Chamber.",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  environment: { background: { solid: "#000000" }, reflections: "none" },
  textures,
  materials: {
    ...materials,
    flame: { color: "#000000", roughness: 1, metalness: 0, emissive: "#ffffff", emissive_intensity: 3.2, emissive_map: flipbook("flame", 2, 2, { fps: 9 }), blend: "add", double_sided: true },
    stick: { color: "#1a110a", roughness: 0.95, metalness: 0 },
    wrap: { color: "#1c130c", roughness: 1, metalness: 0, emissive: "#ff6a20", emissive_intensity: 0.18 },
    black: { color: "#000000", unlit: true },
  },
  nodes,
  lighting: {
    rig: null,
    lights: {
      // The torch: a warm point light that flickers (its node jitters).
      torch: { point: { parent: "flicker", position: [0, 0, 0], color: "#ffc58a", intensity: 1.2, range: 6 } },
    },
  },
  camera: { position: eyeKeys[0].value, target: lookKeys[0].value, fov: FOV, near: 0.03, far: 400 },
  // No bloom: in this renderer it spreads a hot pixel at the flame into a white dot.
  // A touch more contrast so the stone reads like the photographs, not a wash of orange.
  post: { bloom: 0, vignette: 0.42, grain: 0.06, msaa: 4, grade: { contrast: 1.15, saturation: 1, temperature: 0, tint: 0, split: 0 } },
  timeline: {
    duration: DURATION,
    loop: "loop",
    tracks: {
      eye: track("$camera", "position", eyeKeys),
      look: track("$camera", "look_at", lookKeys),
      hand: track("hand", "position", handKeys),
      turn: track("hand", "rotation", turnKeys),
      // Flicker: the light jitters, the flame sprite breathes, and every
      // plate's self-lit layer wavers with it.
      flicker: track("flicker", "position", [key(0, [0, 0, 0] as Vec3)], { wiggle: wiggle([0.04, 0.05, 0.04], { frequency: 7, seed: 3 }) }),
      flame_size: track("flame", "scale", [key(0, [1, 1, 1] as Vec3)], { wiggle: wiggle([0.12, 0.18, 0.12], { frequency: 5, seed: 7 }) }),
      ...Object.fromEntries(
        PLATES.filter((p) => p.id !== "face").map((p, i) => [
          `glow_${p.id}`,
          track(`plate_${p.id}`, "emissive_intensity", [key(0, GLOW)], { wiggle: wiggle(0.45, { frequency: 6, seed: 11 + i }) }),
        ]),
      ),
      dip: track("dip", "opacity", dipKeys),
      dip_size: track("dip", "scale", dipScale),
    },
  },
  exports: {
    film: { preset: "x_16x9", format: "mp4", fps: 30, width: 1920, height: 1080 },
    poster: { format: "png", frame_time: 33, width: 1920, height: 1080 },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;
