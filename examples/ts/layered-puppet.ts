/**
 * HAND-AUTHORED scene (written with an AI assistant; not output of the
 * Motion scene model). The character was generated with Nano Banana 3 and
 * then drawn as separate parts by asking it to edit the full picture down to
 * one part at a time; see apps/docs/public/showcase/layered-puppet/LICENSE.md
 * for the prompts and how the parts were keyed and cropped.
 *
 * Layered puppet: one generated character, split into five flat parts on
 * planes at different depths and hung on a five-bone rig.
 *
 * - Parts (the `<part>_layer` nodes), back to front: the long back hair, the body (torso and legs), the
 *   two arms and the head (face, fringe and neck). Every part was drawn on
 *   the same 1752 x 2336 canvas, so each plane sits at its crop box (PARTS)
 *   and together they make the full picture from the front.
 * - Bones: `hips` (the root), `chest`, `head` and the two shoulders. Each part
 *   is a child of its bone, so turning a bone carries its parts: the chest
 *   rises and widens a little on every breath, the head tilts and turns, and
 *   the hair, a child of the head, follows it with a small lagging sway.
 * - The camera arcs 50 degrees around her (25 each way) and back, so the
 *   layers slide past each other. Halfway through, the layers also move four
 *   times further apart in depth and back, so you see they are separate.
 *   Everything is unlit, as drawn.
 *
 *   node examples/ts/layered-puppet.ts > layered-puppet.json
 *   motion-sdk render layered-puppet.json --export film
 *
 * The texture paths are site-absolute (/showcase/...): the docs serve them
 * from apps/docs/public. To render with the CLI from the repo root, point them
 * at that folder, e.g. `sed 's#"/showcase/#"apps/docs/public/showcase/#'`.
 */
import { defineScene, key, track, type Node, type Track, type Vec3 } from "@motion-sdk/scene";

export const ASSETS = "/showcase/layered-puppet";

const DURATION = 12;
const BREATH = 3; // seconds per breath (four per loop)
const smooth = { curve: "smooth" as const };

// Canvas pixels to scene units: 1000 px per unit, x centred on her, y = 0 at her soles.
const PX = 1000;
const CENTRE_X = 876;
const SOLES_Y = 2260;
const world = (px: number, py: number): [number, number] => [(px - CENTRE_X) / PX, (SOLES_Y - py) / PX];

/** Each part's crop box on the canvas (left, top, right, bottom), from examples/gen/gen_layered_puppet_parts.py. */
const PARTS = {
  hair: [415, 161, 1337, 1289],
  body: [597, 538, 1155, 2273],
  arm_r: [409, 613, 736, 1372],
  arm_l: [1015, 612, 1343, 1372],
  head: [661, 161, 1091, 698],
} as const;
type Part = keyof typeof PARTS;

// Bones: pivot on the canvas, parent, and how far in front of the body its part sits.
const BONES = {
  hips: { pivot: [876, 1060], parent: undefined },
  chest: { pivot: [876, 900], parent: "hips" },
  head: { pivot: [876, 590], parent: "chest" },
  shoulder_r: { pivot: [690, 640], parent: "chest" },
  shoulder_l: { pivot: [1060, 640], parent: "chest" },
} as const;
type Bone = keyof typeof BONES;

const LAYOUT: Record<Part, { bone: Bone; z: number }> = {
  hair: { bone: "head", z: -0.14 },
  body: { bone: "hips", z: 0 },
  arm_r: { bone: "shoulder_r", z: 0.045 },
  arm_l: { bone: "shoulder_l", z: 0.045 },
  head: { bone: "head", z: 0.09 },
};

const pivotWorld = (bone: Bone) => world(BONES[bone].pivot[0], BONES[bone].pivot[1]);
const r3 = (v: number) => +v.toFixed(4);

const nodes: Record<string, Node> = {
  // A soft contact shadow under her feet.
  shadow: { transform: { position: [0, 0.002, 0], rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [1.5, 0.55] } }, material: "shadow", cast_shadows: false } },
};
for (const [bone, { parent }] of Object.entries(BONES) as [Bone, (typeof BONES)[Bone]][]) {
  const [x, y] = pivotWorld(bone);
  const [px, py] = parent ? pivotWorld(parent) : [0, 0];
  nodes[bone] = { ...(parent ? { parent } : {}), transform: { position: [r3(x - px), r3(y - py), 0] } };
}
// Mid-loop the layers slide EXPLODE times further apart in depth and back.
const EXPLODE = 4;
const explode: Record<string, Track> = {};
for (const [part, [l, t, r, b]] of Object.entries(PARTS) as [Part, (typeof PARTS)[Part]][]) {
  const { bone, z } = LAYOUT[part];
  const [cx, cy] = world((l + r) / 2, (t + b) / 2);
  const [bx, by] = pivotWorld(bone);
  const rest: Vec3 = [r3(cx - bx), r3(cy - by), z];
  const apart: Vec3 = [rest[0], rest[1], r3(z * EXPLODE)];
  explode[`${part}_apart`] = track(`${part}_layer`, "position", [key(0, rest), key(4, rest, "ease_in_out_cubic"), key(5.5, apart), key(7, apart, "ease_in_out_cubic"), key(8.5, rest), key(DURATION, rest)]);
  nodes[`${part}_layer`] = {
    parent: bone,
    transform: { position: rest },
    mesh: { geometry: { plane: { size: [(r - l) / PX, (b - t) / PX] } }, material: part, cast_shadows: false, receive_shadows: false },
  };
}

// Camera: a 50 degree arc around her framed from the thighs up, as one cosine cycle so it loops.
const FOCUS: Vec3 = [0, 1.46, 0];
const RADIUS = 3.2;
const ARC = 25;
const STEPS = 12;
const camKeys = Array.from({ length: STEPS + 1 }, (_, i) => {
  const phase = (i / STEPS) * 2 * Math.PI;
  const yaw = (-ARC * Math.cos(phase) * Math.PI) / 180;
  return key((i / STEPS) * DURATION, [r3(RADIUS * Math.sin(yaw)), r3(1.56 + 0.1 * Math.sin(phase)), r3(RADIUS * Math.cos(yaw))] as Vec3);
});

// Breathing: four breaths per loop; the chest rises 6 mm and widens 0.8 %.
const sine = "ease_in_out_sine" as const;
const inhale = (rest: Vec3, full: Vec3) =>
  Array.from({ length: DURATION / BREATH }, (_, i) => [key(i * BREATH, rest, sine), key(i * BREATH + BREATH / 2, full, sine)]).flat().concat(key(DURATION, rest));
const [chestX, chestY] = [r3(pivotWorld("chest")[0] - pivotWorld("hips")[0]), r3(pivotWorld("chest")[1] - pivotWorld("hips")[1])];

const scene = defineScene({
  seed: 9,
  meta: {
    title: "Layered puppet",
    description: "One Nano Banana 3 character drawn as five separate parts on planes at different depths, on a five-bone rig: it breathes and tilts its head while the camera arcs around it.",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  environment: { background: { radial_gradient: { inner: "#f3ead9", outer: "#9fb0c4" } }, reflections: "none" },
  textures: {
    ...Object.fromEntries((Object.keys(PARTS) as Part[]).map((part) => [part, { src: `${ASSETS}/${part}.png`, size: 2048 }])),
    shadow: { src: "radial-gradient(at 50% 50%, #3a3f5299, #3a3f5200 70%)", size: 256 },
  },
  materials: {
    ...Object.fromEntries((Object.keys(PARTS) as Part[]).map((part) => [part, { map: { texture: part }, unlit: true, double_sided: true }])),
    shadow: { map: { texture: "shadow" }, unlit: true, double_sided: true },
  },
  nodes,
  // Everything is unlit; the ambient only keeps the validator from flagging an unlit-looking scene.
  lighting: { rig: null, lights: { fill: { ambient: { intensity: 1 } } } },
  camera: { position: camKeys[0].value, target: FOCUS, fov: 30 },
  post: { vignette: 0.25, msaa: 4, grain: 0.02 },
  timeline: {
    duration: DURATION,
    loop: "loop",
    tracks: {
      arc: track("$camera", "position", camKeys, smooth),
      aim: track("$camera", "look_at", [key(0, FOCUS), key(DURATION, FOCUS)]),
      breathe: track("chest", "position", inhale([chestX, chestY, 0], [chestX, r3(chestY + 0.006), 0])),
      widen: track("chest", "scale", inhale([1, 1, 1], [1.008, 1.004, 1])),
      // Head: a tilt one way, a look to the side, a tilt the other way, back to centre.
      head: track("head", "rotation", [key(0, [0, 0, 0]), key(3, [-2, 7, 9]), key(6, [1, -9, 0]), key(9, [-1, 5, -8]), key(12, [0, 0, 0])], smooth),
      // The hair lags the head a little and swings back.
      hair: track("hair_layer", "rotation", [key(0, [0, 0, 0]), key(3.6, [0, 0, -3]), key(6.6, [0, 0, 0]), key(9.6, [0, 0, 2.5]), key(12, [0, 0, 0])], smooth),
      arm_r: track("shoulder_r", "rotation", [key(0, [0, 0, 0]), key(4, [0, 0, -4]), key(8, [0, 0, 2]), key(12, [0, 0, 0])], smooth),
      ...explode,
      arm_l: track("shoulder_l", "rotation", [key(0, [0, 0, 0]), key(4, [0, 0, 3]), key(8, [0, 0, -3]), key(12, [0, 0, 0])], smooth),
    },
  },
  exports: {
    film: { preset: "x_16x9", format: "mp4", fps: 30, width: 1920, height: 1080 },
    poster: { format: "png", frame_time: 3, width: 1920, height: 1080 },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;
