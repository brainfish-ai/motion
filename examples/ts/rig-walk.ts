/**
 * examples/rig-walk.json in TypeScript: a spear bearer (examples/svg/soldier.svg)
 * marches toward the camera. `walk()` keys only the foot goals (planted on
 * each contact), the body's bob and sway and one arm's swing; IK bends the
 * legs to reach the goals, so the feet cannot slide. The spear rides along
 * with `attach`, and the right hand holds it by reaching for its grip.
 *
 *   node examples/ts/rig-walk.ts > rig-walk.json
 */
import { attach, checks, defineScene, expect, file, goal, key, lag, limb, svg, track, walk, type Vec2, type Vec3 } from "@motion-sdk/scene";
import type { SoldierIds } from "../svg/soldier.svg.ts";

/** World units per viewBox unit: 240 units wide drawn 2.4 wide. */
const S = 0.01;
/** A viewBox point as an offset from the drawing's origin (its centre, 120 200). */
const at = (x: number, y: number): Vec2 => [(x - 120) * S, (200 - y) * S];

const start: Vec2 = [0, 0.7];
const cadence = 2;
const cycle = 2 / cadence;
const duration = 4 * cycle;

let soldier = svg(file<SoldierIds>("../svg/soldier.svg", import.meta.url), {
  width: 2.4,
  bones: {
    "leg-l": { joints: [[102, 292], [102, 352]] },
    "leg-r": { joints: [[138, 292], [138, 352]] },
    "arm-l": { joints: [[78, 168], [74, 214]] },
    "arm-r": { joints: [[166, 160], [172, 200]] },
    head: {},
  },
  transform: { position: [start[0], start[1], 0] },
});
// Front view: knees bend toward the camera (the poles), so a lifted foot
// foreshortens the leg instead of splaying the knee sideways.
soldier = limb(soldier, "leg-l", { target: "foot-l", pole: "knee-l", soft: 0.04 });
soldier = limb(soldier, "leg-r", { target: "foot-r", pole: "knee-r", soft: 0.04 });
soldier = limb(soldier, "arm-r", { target: "grip", bend: "cw" });

const march = walk({
  feet: ["foot-l", "foot-r"],
  body: "soldier",
  from: start,
  // Below the hips by a little less than the leg's length, so knees stay soft.
  ground: start[1] + at(0, 226)[1] - 1.1,
  duration,
  view: "front",
  stride: 0.4,
  cadence,
  // A march: knees well up (the front-view default is 0.38 x stride).
  lift: 0.34,
  footScale: 1.2,
  arms: ["soldier#arm-l", undefined],
  armSwing: 14,
  ankles: ["soldier#leg-l.joint2", "soldier#leg-r.joint2"],
});

const pole = (x: number): Vec3 => [...at(x, 292), 3] as Vec3;
const grip = at(172, 200);
/** A small turn each step, `deg` either way, over `steps` half cycles. */
const rock = (id: string, deg: number, steps = 8) =>
  track(id, "rotation", Array.from({ length: steps + 1 }, (_, k) => key((k * cycle) / 2, [0, 0, k % 2 ? deg : -deg] as Vec3)), {
    curve: "smooth",
  });
const nod = rock("soldier#head", 2);

export const scene = defineScene({
  version: "0.1",
  meta: { title: "Rig walk: IK legs on planted goals, a hand held to a spear" },
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 5.8, position: [0, 0, 10], target: [0, 0, 0] },
  environment: { background: { solid: "#f1dfbd" } },
  materials: { sand: { color: "#d8b57e", unlit: true }, line: { color: "#b8955f", unlit: true } },
  nodes: {
    field: { transform: { position: [0, -1.6, -1] }, mesh: { geometry: { shape: { rect: [12, 3.6] } }, material: "sand" } },
    horizon: { transform: { position: [0, 0.2, -0.9] }, mesh: { geometry: { shape: { rect: [12, 0.04] } }, material: "line" } },
    soldier,
    "knee-l": { parent: "soldier", transform: { position: pole(102) } },
    "knee-r": { parent: "soldier", transform: { position: pole(138) } },
    ...march.nodes,
    // The spear: carried with the body, tilting a little on each step.
    spear: {
      svg: {
        src: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 400">
  <path id="shaft" d="M15 40 L15 396" stroke="#6b4423" stroke-width="7" stroke-linecap="round"/>
  <path id="tip" d="M15 0 L25 40 L5 40 Z" fill="#9aa4ad" stroke="#2a1c14" stroke-width="3" stroke-linejoin="round"/>
</svg>`,
        width: 0.3,
        anchor: [0.5, 0.625],
      },
      transform: { position: [start[0] + grip[0], start[1] + grip[1], -0.2] },
      constrain: [attach("soldier")],
    },
    grip: goal([0, 0], { parent: "spear" }),
  },
  timeline: {
    duration,
    loop: "once",
    tracks: {
      ...march.tracks,
      tilt: rock("spear", -3),
      nod,
      // The crest trails the nod and overshoots (ends before the timeline does).
      crest: lag(rock("soldier#head", 2, 7), { target: "soldier#crest", delay: 0.1, overshoot: 0.3 }),
    },
  },
  exports: { square: { format: "mp4", width: 1080, height: 1080, fps: 30 } },
});

/** What the walk must do: planted feet, lifted swings, hand on the grip, spear carried. */
export const rigChecks = checks([
  ...march.checks,
  // Each swing lifts the ankle clear on screen: at least 3% of the frame
  // (about 32 px at 1080), so the march reads under the orthographic camera.
  ...march.swings.flatMap((ws, k) =>
    ws.map((during) => expect(k === 0 ? "soldier#leg-l.joint2" : "soldier#leg-r.joint2").lifts({ during, min: 0.03 })),
  ),
  expect("soldier#leg-l.joint2").reaches("foot-l"),
  expect("soldier#leg-r.joint2").reaches("foot-r"),
  expect("soldier#arm-r.joint2").reaches("grip"),
  expect("soldier#arm-r.joint2").attachedTo("spear"),
  expect("spear").attachedTo("soldier"),
]);

export default scene;

if (import.meta.main) console.log(JSON.stringify(process.argv.includes("--checks") ? rigChecks : scene, null, 2));
