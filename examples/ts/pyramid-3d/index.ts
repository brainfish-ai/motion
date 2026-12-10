/**
 * HAND-AUTHORED: Great Pyramid 3D walkable world (STREAM A).
 * 
 * ONE continuous connected interior: exterior -> Descending Passage -> 
 * Ascending Passage -> Grand Gallery -> Antechamber -> King's Chamber.
 * GPU-instanced masonry (one shared block mesh, <100 draw calls).
 * First-person controller with collision, slopes, gravity.
 * 
 * Integration with STREAM B's look system for PBR materials/lighting.
 */

import { defineScene, key, track, wiggle, type Node, type Vec3, type Scene } from "@motion-sdk/scene";
import { modelMesh } from "@motion-sdk/scene/model";
import {
  createBlockMesh,
  buildPassageInstanced,
  buildGalleryInstanced,
  buildChamberInstanced,
  buildEndWall,
} from "./geometry-instanced.ts";
import { buildExterior, ENTRANCE_TORCHES } from "./exterior.ts";
import { batchInstances } from "./geometry-batched.ts";
import { createCorridorSegmentMesh, createCorbelledGallerySegmentMesh } from "./geometry-corridor.ts";
import { instancesToBoxNodes } from "./geometry-boxes.ts";
import { WORLD_LAYOUT, getCollisionBoxes } from "./world-layout.ts";
import { applyPyramidLook, type PyramidLookContext } from "./look.ts";
import {
  createScarabMesh,
  generateBeetlePositions,
  createBeetleMaterial,
  batchBeetles,
  type BeetleInstance,
} from "./beetles.ts";

const D2R = Math.PI / 180;

// Helper to convert object Vec3 to array
const v3 = (v: { x: number; y: number; z: number }): Vec3 => [v.x, v.y, v.z];

// Vector helper functions
const normalize = (v: Vec3): Vec3 => {
  const len = Math.hypot(...v);
  return len > 0 ? v.map(x => x / len) as Vec3 : v;
};

const computeAxis = (start: Vec3, end: Vec3): Vec3 => {
  return normalize([end[0] - start[0], end[1] - start[1], end[2] - start[2]]);
};

const computeLength = (start: Vec3, end: Vec3): number => {
  return Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
};

// Create shared block mesh (used for batching)
const sharedBlockMesh = createBlockMesh();

// Track instances by material/section for batching
const batches: Record<string, any[]> = {
  limestone_descend: [],
  floor_descend: [],
  ceiling_descend: [],
  limestone_ascend: [],
  floor_ascend: [],
  ceiling_ascend: [],
  limestone_gallery: [],
  floor_gallery: [],
  ceiling_gallery: [],
  granite_ante: [],
  floor_ante: [],
  ceiling_ante: [],
  granite_kings: [],
  floor_kings: [],
  ceiling_kings: [],
  limestone_entrance: [],
};

const surfaceGroups = {
  limestone: [] as string[],
  granite: [] as string[],
  floor: [] as string[],
  ceiling: [] as string[],
  exterior: [] as string[],
};

// Build exterior (ground plane + entrance blocks)
// Convert object Vec3 to array for walk path calculations
const exteriorStart = v3(WORLD_LAYOUT.exterior.start);
const entrance = v3(WORLD_LAYOUT.exterior.end);

// Build all passages in continuous layout  
const passages = WORLD_LAYOUT.passages;

// Descending Passage
const descend = buildPassageInstanced(
  v3(passages[0].start),
  v3(passages[0].end),
  passages[0].width,
  passages[0].height,
  0.5,
  "limestone",
  1000
);
descend.instances.forEach((inst, i) => {
  const id = descend.nodeIds[i];
  if (id.startsWith("limestone")) batches.limestone_descend.push(inst);
  else if (id.startsWith("floor")) batches.floor_descend.push(inst);
  else if (id.startsWith("ceiling")) batches.ceiling_descend.push(inst);
});

// Ascending Passage
const ascend = buildPassageInstanced(
  v3(passages[1].start),
  v3(passages[1].end),
  passages[1].width,
  passages[1].height,
  0.5,
  "limestone",
  2000
);
ascend.instances.forEach((inst, i) => {
  const id = ascend.nodeIds[i];
  if (id.startsWith("limestone")) batches.limestone_ascend.push(inst);
  else if (id.startsWith("floor")) batches.floor_ascend.push(inst);
  else if (id.startsWith("ceiling")) batches.ceiling_ascend.push(inst);
});

// Grand Gallery (corbelled)
const gallery = buildGalleryInstanced(
  v3(passages[2].start),
  v3(passages[2].end),
  2.1,
  8.6,
  7, // 7 corbel courses
  0.5,
  3000,
  {
    start: { width: passages[1].width, height: passages[1].height },
    end: { width: passages[3].width, height: passages[3].height },
  }
);
gallery.instances.forEach((inst, i) => {
  const id = gallery.nodeIds[i];
  if (id.startsWith("limestone")) batches.limestone_gallery.push(inst);
  else if (id.startsWith("floor")) batches.floor_gallery.push(inst);
  else if (id.startsWith("ceiling")) batches.ceiling_gallery.push(inst);
});

// Antechamber
const ante = buildPassageInstanced(
  v3(passages[3].start),
  v3(passages[3].end),
  passages[3].width,
  passages[3].height,
  0.6,
  "granite",
  4000
);
ante.instances.forEach((inst, i) => {
  const id = ante.nodeIds[i];
  if (id.startsWith("granite")) batches.granite_ante.push(inst);
  else if (id.startsWith("floor")) batches.floor_ante.push(inst);
  else if (id.startsWith("ceiling")) batches.ceiling_ante.push(inst);
});

// South wall of the Antechamber, open into the low passage
const anteEnd = buildEndWall(
  v3(passages[3].end),
  passages[3].width + 1.2,
  passages[3].height + 0.6,
  { width: passages[4].width, height: passages[4].height },
  0.6,
  "granite"
);
batches.granite_ante.push(...anteEnd.instances);

// Low granite passage from the Antechamber into the King's Chamber
const kpass = buildPassageInstanced(
  v3(passages[4].start),
  v3(passages[4].end),
  passages[4].width,
  passages[4].height,
  0.55,
  "granite",
  4500
);
kpass.instances.forEach((inst, i) => {
  const id = kpass.nodeIds[i];
  if (id.startsWith("granite")) batches.granite_ante.push(inst);
  else if (id.startsWith("floor")) batches.floor_ante.push(inst);
  else if (id.startsWith("ceiling")) batches.ceiling_ante.push(inst);
});

// King's Chamber
const kingsRoom = WORLD_LAYOUT.rooms[0];
const kings = buildChamberInstanced(
  v3(kingsRoom.center),
  kingsRoom.width,
  kingsRoom.height,
  kingsRoom.depth,
  0.6,
  "granite",
  5000,
  { x: 0, width: passages[4].width + 0.1, height: 1.2 }
);
kings.instances.forEach((inst, i) => {
  const id = kings.nodeIds[i];
  if (id.startsWith("granite")) batches.granite_kings.push(inst);
  else if (id.startsWith("floor")) batches.floor_kings.push(inst);
  else if (id.startsWith("ceiling")) batches.ceiling_kings.push(inst);
});

// Batch all instances into merged meshes
const nodes: Record<string, Node> = {};

// Batch each section
Object.entries(batches).forEach(([batchName, instances]) => {
  if (instances.length === 0) return;
  
  // The Antechamber and King's Chamber are granite floor to ceiling.
  const material = batchName.includes("granite") || batchName.endsWith("_ante") || batchName.endsWith("_kings")
    ? "granite"
    : batchName.includes("floor") ? "floor"
    : "limestone";
  
  // Limestone and floor blocks each take one of the four block faces in the
  // limestone atlas, so neighbouring blocks never repeat.
  const variant = (i: number) => (Math.imul(i + 1, 2654435761) >>> 0) >>> 30;
  const boxNodes = material === "granite"
    ? instancesToBoxNodes(instances, material, batchName)
    : instancesToBoxNodes(instances, (i) => `${material}_${variant(i)}`, batchName);
  Object.assign(nodes, boxNodes);
  
  // Track for surface groups (add all individual box node IDs)
  const boxNodeIds = Object.keys(boxNodes);
  if (material === "limestone") surfaceGroups.limestone.push(...boxNodeIds);
  else if (material === "granite") surfaceGroups.granite.push(...boxNodeIds);
  else if (material === "floor") surfaceGroups.floor.push(...boxNodeIds);
  else surfaceGroups.ceiling.push(...boxNodeIds);
});

// Exterior: pyramid faces, entrance portal and torches, sand, stars
const exterior = buildExterior();
Object.assign(nodes, exterior.nodes);
surfaceGroups.exterior.push(...Object.keys(exterior.nodes));

// Scarab beetles scuttling in the torch pool ahead of the walk, feet just
// clear of the floor so they never flicker into it.
const BEETLE_LIFT = 0.004;

// Floor height at `z` on the Descending Passage (and the platform outside it)
// or on the Ascending Passage, which climbs back over the same z range.
const floorAt = (z: number, ascending: boolean): number => {
  const [d0, d1, a1] = [passages[0].start, passages[0].end, passages[1].end];
  if (!ascending) {
    if (z >= d0.z) return d0.y;
    return d0.y + ((z - d0.z) / (d1.z - d0.z)) * (d1.y - d0.y);
  }
  return d1.y + ((z - d1.z) / (a1.z - d1.z)) * (a1.y - d1.y);
};

// Two groups in the torch pool ahead of the walk: down the Descending
// Passage around t=15 and up the Ascending Passage around t=32.
const beetleGroups = [
  { ascending: false, from: passages[0].start, to: passages[0].end, along: [6.0, 9.0] },
  { ascending: true, from: passages[1].start, to: passages[1].end, along: [9.9, 12.0] },
];
const beetleInstances: Array<{ position: Vec3; ascending: boolean; axis: Vec3 }> = [];
for (const g of beetleGroups) {
  const axis = computeAxis(v3(g.from), v3(g.to));
  for (let i = 0; i < 6; i++) {
    const along = g.along[0] + ((g.along[1] - g.along[0]) * i) / 5;
    const z = g.from.z + axis[2] * along;
    const x = Math.sin(i * 2.1 + (g.ascending ? 1 : 0)) * 0.3;
    beetleInstances.push({ position: [x, floorAt(z, g.ascending) + BEETLE_LIFT, z], ascending: g.ascending, axis });
  }
}

// Beetle nodes; their scuttle tracks are built once the walk is known.
const scarab = createScarabMesh();
const beetleScuttles: Array<{ id: string; position: Vec3; loop: number; at: (u: number) => Vec3 }> = [];
beetleInstances.forEach((beetle, i) => {
  const beetleId = `beetle_${i}`;
  // Scuttle mostly along the passage and a little across it, staying on the
  // floor and clear of the walls: 0.35-0.6 m over 0.8-1.1 s.
  const run = (0.35 + (i % 3) * 0.12) * (i % 2 ? 1 : -1);
  const across = Math.max(-0.38, Math.min(0.38, beetle.position[0] + Math.cos(i * 1.3) * 0.3)) - beetle.position[0];
  const dz = beetle.axis[2] * run;
  // Head first along the run, body tilted flat onto the sloping floor.
  const yaw = Math.atan2(-across, -dz) / D2R;
  const slope = (floorAt(beetle.position[2] + 1, beetle.ascending) - floorAt(beetle.position[2], beetle.ascending)) / 1;
  nodes[beetleId] = {
    transform: {
      position: beetle.position,
      rotation: [Math.round(-Math.atan(slope) / D2R * 100) / 100, Math.round(yaw * 100) / 100, 0] as Vec3,
    },
    mesh: modelMesh(scarab, {
      material: "beetle",
      cast_shadows: true,
      receive_shadows: true,
      quantize: true,
    }),
  };
  beetleScuttles.push({
    id: beetleId,
    position: beetle.position,
    loop: 0.8 + (i % 4) * 0.1,
    at: (u: number): Vec3 => {
      const z = beetle.position[2] + dz * u;
      return [beetle.position[0] + across * u, floorAt(z, beetle.ascending) + BEETLE_LIFT, z];
    },
  });
});

// Coffer: an open granite box at the west end, resting on the floor
const kingsCenter = v3(kingsRoom.center);
const kingsFloor = kingsCenter[1] - kingsRoom.height / 2;
export const COFFER: Vec3 = [kingsCenter[0] - kingsRoom.width / 2 + 1.5, kingsFloor, kingsCenter[2]];
const coffer = { l: 2.28, w: 0.98, h: 1.05, t: 0.16 };
const cofferPart = (id: string, size: Vec3, at: Vec3) => {
  nodes[id] = {
    transform: { position: [COFFER[0] + at[0], COFFER[1] + at[1], COFFER[2] + at[2]] },
    mesh: { geometry: { box: { size } }, material: "granite", cast_shadows: true, receive_shadows: true },
  };
};
cofferPart("coffer_base", [coffer.l, coffer.t, coffer.w], [0, coffer.t / 2, 0]);
cofferPart("coffer_side_n", [coffer.l, coffer.h, coffer.t], [0, coffer.h / 2, coffer.w / 2 - coffer.t / 2]);
cofferPart("coffer_side_s", [coffer.l, coffer.h, coffer.t], [0, coffer.h / 2, -coffer.w / 2 + coffer.t / 2]);
cofferPart("coffer_end_e", [coffer.t, coffer.h, coffer.w - 2 * coffer.t], [coffer.l / 2 - coffer.t / 2, coffer.h / 2, 0]);
cofferPart("coffer_end_w", [coffer.t, coffer.h, coffer.w - 2 * coffer.t], [-coffer.l / 2 + coffer.t / 2, coffer.h / 2, 0]);

/** A point `along` metres up a passage, `side` across it and `up` above its floor. */
function floorPoint(p: { start: { x: number; y: number; z: number }; end: { x: number; y: number; z: number } }, along: number, side: number, up: number): Vec3 {
  const a = v3(p.start);
  const d = computeAxis(a, v3(p.end));
  return [a[0] + d[0] * along + side, a[1] + d[1] * along + up, a[2] + d[2] * along];
}

// Scripted guided walk (must reach t=90). The camera and the torch-bearing
// player node share one path so the torch always rides in the right hand.
const DURATION = 90;
const RATE = 10;

type V3 = [number, number, number];
const lerp3 = (a: V3, b: V3, u: number): V3 => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
const smooth = (u: number) => u * u * (3 - 2 * u);

/** Cubic Hermite through timed points (Catmull-Rom tangents): smooth, no overshoot at ends. */
function pathCurve(points: Array<[number, V3]>, t: number): V3 {
  if (t <= points[0][0]) return points[0][1];
  const last = points[points.length - 1];
  if (t >= last[0]) return last[1];
  let i = 0;
  while (t > points[i + 1][0]) i++;
  const [t0, p0] = points[i];
  const [t1, p1] = points[i + 1];
  const tangent = (j: number): V3 => {
    const a = points[Math.max(0, j - 1)];
    const b = points[Math.min(points.length - 1, j + 1)];
    const dt = b[0] - a[0] || 1;
    return [0, 1, 2].map((k) => (b[1][k] - a[1][k]) / dt) as V3;
  };
  const m0 = tangent(i);
  const m1 = tangent(i + 1);
  const h = t1 - t0;
  const u = (t - t0) / h;
  const h00 = 2 * u ** 3 - 3 * u ** 2 + 1;
  const h10 = u ** 3 - 2 * u ** 2 + u;
  const h01 = -2 * u ** 3 + 3 * u ** 2;
  const h11 = u ** 3 - u ** 2;
  return [0, 1, 2].map((k) => h00 * p0[k] + h10 * h * m0[k] + h01 * p1[k] + h11 * h * m1[k]) as V3;
}

// Exterior: a wide low establishing shot ~55 m off the north-east corner, so
// both the moonlit east face and the dark north face show, then a fly-in to
// the torch-lit entrance and up the steps.
const entranceEye: V3 = [entrance[0], entrance[1] + 1.0, entrance[2]];
const descendDir = computeAxis(v3(passages[0].start), v3(passages[0].end));
const exteriorEye: Array<[number, V3]> = [
  [0, [104, 2.2, 48]],
  [2.5, [100, 2.4, 44]],
  [5, [8, 2.6, 24]],
  [7.5, [0.6, 2.3, 7.5]],
  [9, [0, 3.1, 2.4]],
  [10, entranceEye],
];
const exteriorLook: Array<[number, V3]> = [
  [0, [0, 24, -62]],
  [2.5, [0, 23, -62]],
  [5, [0, 4.2, -2]],
  [7.5, [0, 3.4, -3]],
  [9, [0, 2.6, -4]],
  [10, lerp3(entranceEye, [entranceEye[0] + descendDir[0], entranceEye[1] + descendDir[1], entranceEye[2] + descendDir[2]], 3)],
];

// Interior: the eye follows the passage floors at stooping height in the low
// passages and standing height in the Gallery and granite rooms; the look
// target is always 3 m further along the same route, so it can never sit on
// the eye.
const P = passages.map((p) => ({ start: v3(p.start), end: v3(p.end) }));
const route: Array<[number, V3]> = [
  [10, entranceEye],
  [25, [P[0].end[0], P[0].end[1] + 1.0, P[0].end[2]]],
  [40, [P[1].end[0], P[1].end[1] + 1.0, P[1].end[2]]],
  [60, [P[2].end[0], P[2].end[1] + 1.6, P[2].end[2]]],
  // Linger just inside the Antechamber, facing the low granite doorway.
  [65, [P[3].start[0], P[3].start[1] + 1.6, P[3].start[2] - 0.6]],
  [67, [P[3].end[0], P[3].end[1] + 1.6, P[3].end[2]]],
  [68.5, [P[4].start[0], P[4].start[1] + 0.9, P[4].start[2] - 0.6]],
  [71, [P[4].end[0], P[4].end[1] + 0.9, P[4].end[2] - 0.2]],
  [73, [0.3, kingsFloor + 1.7, P[4].end[2] - 1.0]],
  // Up to the coffer, close enough for the hand torch to light it.
  [80, [-1.5, kingsFloor + 1.7, kingsCenter[2] + 0.7]],
  [90, [-1.9, kingsFloor + 1.7, kingsCenter[2] - 0.4]],
];
const routeLen: number[] = [0];
for (let i = 1; i < route.length; i++) {
  const [a, b] = [route[i - 1][1], route[i][1]];
  routeLen.push(routeLen[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
}
const routeAt = (t: number): number => {
  if (t <= route[0][0]) return 0;
  for (let i = 1; i < route.length; i++) {
    if (t <= route[i][0]) {
      const u = (t - route[i - 1][0]) / (route[i][0] - route[i - 1][0]);
      return routeLen[i - 1] + (routeLen[i] - routeLen[i - 1]) * u;
    }
  }
  return routeLen[routeLen.length - 1];
};
const pointAt = (s: number): V3 => {
  for (let i = 1; i < route.length; i++) {
    if (s <= routeLen[i]) {
      const u = (s - routeLen[i - 1]) / (routeLen[i] - routeLen[i - 1] || 1);
      return lerp3(route[i - 1][1], route[i][1], u);
    }
  }
  const a = route[route.length - 2][1];
  const b = route[route.length - 1][1];
  const extra = s - routeLen[routeLen.length - 1];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1;
  return [0, 1, 2].map((k) => b[k] + ((b[k] - a[k]) / len) * extra) as V3;
};
// In the King's Chamber the gaze settles on the coffer.
const cofferTarget: V3 = [COFFER[0] + 0.3, COFFER[1] + 0.7, COFFER[2]];

function walkAt(t: number): { eye: V3; look: V3 } {
  if (t < 10) return { eye: pathCurve(exteriorEye, t), look: pathCurve(exteriorLook, t) };
  const s = routeAt(t);
  const eye = pointAt(s);
  let look = pointAt(s + 3);
  if (t > 71) look = lerp3(look, cofferTarget, smooth(Math.min(1, (t - 71) / 4)));
  return { eye, look };
}

const eyeKeys: ReturnType<typeof key<Vec3>>[] = [];
const lookKeys: ReturnType<typeof key<Vec3>>[] = [];
const playerPos: ReturnType<typeof key<Vec3>>[] = [];
const playerRot: ReturnType<typeof key<Vec3>>[] = [];
const round = (v: V3): Vec3 => v.map((x) => Math.round(x * 1000) / 1000) as Vec3;
for (let i = 0; i <= DURATION * RATE; i++) {
  const t = Math.min(i / RATE, DURATION - 0.001);
  const { eye, look } = walkAt(t);
  const d: V3 = [look[0] - eye[0], look[1] - eye[1], look[2] - eye[2]];
  // Same convention as the docs walk stage: [pitch, yaw, 0] in degrees.
  const yaw = Math.atan2(-d[0], -d[2]) / D2R;
  const pitch = Math.max(-28, Math.min(28, Math.atan2(d[1], Math.hypot(d[0], d[2])) / D2R));
  eyeKeys.push(key(t, round(eye), "linear"));
  lookKeys.push(key(t, round(look), "linear"));
  playerPos.push(key(t, round(eye), "linear"));
  playerRot.push(key(t, [Math.round(pitch * 100) / 100, Math.round(yaw * 100) / 100, 0] as Vec3, "linear"));
}

// Tracks do not repeat on their own, so each beetle's loop is written out
// for the stretch of the walk when the camera is within 12 m of it, and the
// beetle rests at its start outside that.
const beetleTracks: Record<string, ReturnType<typeof track>> = {};
for (const b of beetleScuttles) {
  const near = eyeKeys.filter((k) => Math.hypot(...([0, 1, 2].map((c) => k.value[c] - b.position[c]) as V3)) < 12);
  const rest = round(b.at(0));
  const keys = [key(0, rest, "linear")];
  if (near.length) {
    const from = Math.max(0.1, near[0].t - 1);
    const to = Math.min(DURATION - 0.1, near[near.length - 1].t + 1);
    for (let t0 = from; t0 + b.loop <= to; t0 += b.loop) {
      const t = (u: number) => Math.round((t0 + b.loop * u) * 1000) / 1000;
      keys.push(key(t(0), rest, "linear"), key(t(0.33), round(b.at(0.5)), "linear"), key(t(0.67), round(b.at(1)), "linear"));
    }
    keys.push(key(Math.round((keys[keys.length - 1].t + b.loop * 0.33) * 1000) / 1000, rest, "linear"));
  }
  beetleTracks[`${b.id}_scuttle`] = track(b.id, "position", keys);
}

// Player/hand node for torch attachment
nodes.player = {
  transform: { position: eyeKeys[0].value },
};

// Base scene (before look is applied)
let scene: Scene = defineScene({
  seed: 42,
  meta: {
    title: "Pyramid 3D Walk",
    description: "Walk through the Great Pyramid interior as one continuous 3D world. GPU-instanced masonry, first-person controls.",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  environment: {
    background: { solid: "#050a15" },
    reflections: "none",
  },
  materials: {
    // Stub materials - look system will enhance
    limestone: { color: "#c8b89a", roughness: 0.85, metalness: 0 },
    granite: { color: "#6b5248", roughness: 0.7, metalness: 0 },
    beetle: createBeetleMaterial(),
  },
  nodes,
  lighting: {
    rig: null,
    lights: {},
  },
  camera: {
    position: eyeKeys[0].value,
    target: lookKeys[0].value,
    fov: 60,
    near: 0.05,
    far: 600,
  },
  post: {
    bloom: 0.15,
    vignette: 0.3,
    grain: 0.06,
    msaa: 4,
  },
  timeline: {
    duration: DURATION,
    loop: "loop",
    tracks: {
      eye: track("$camera", "position", eyeKeys),
      look: track("$camera", "look_at", lookKeys),
      player_position: track("player", "position", playerPos),
      player_rotation: track("player", "rotation", playerRot),
      ...beetleTracks,
    },
  },
});

// Apply STREAM B's look system
const ctx: PyramidLookContext = {
  scene,
  surfaceGroups,
  playerNode: "player",
  quality: "high", // TODO: detect from device
  faceRepeat: exterior.faceRepeat,
  ground: exterior.ground,
  entranceTorches: ENTRANCE_TORCHES,
  sconces: [
    // At the foot of the Grand Gallery, so the top of the Ascending Passage
    // opens onto lit stone instead of a fragment floating in the dark
    { id: "sconce_gallery_foot", position: floorPoint(passages[2], 2.2, 0.95, 1.7), yaw: -90, intensity: 0.65 },
    // Halfway up the Grand Gallery, on the west wall
    { id: "sconce_gallery", position: floorPoint(passages[2], 18, -0.95, 1.9), yaw: 90, intensity: 0.35 },
    // Dark granite needs more light than pale limestone to read at all.
    { id: "sconce_ante", position: floorPoint(passages[3], 1.6, -(passages[3].width / 2 - 0.12), 1.9), yaw: 90, intensity: 0.5 },
    // Behind the coffer, on the King's Chamber west wall
    { id: "sconce_kings", position: [kingsCenter[0] - kingsRoom.width / 2 + 0.12, kingsFloor + 1.9, kingsCenter[2] + 1.3], yaw: 90, intensity: 1.1 },
  ],
};

scene = applyPyramidLook(ctx);

// Export collision boxes for first-person controller
export const collisionBoxes = getCollisionBoxes();

// Export controller config (used by demo stage)
export const controllerConfig = {
  collisionBoxes,
  startPos: { x: 0, y: 0, z: exteriorStart[2] },
  handNode: "player",
  fov: 70,
};

// Export walk configuration for docs site (/demos stage)
// Based on pyramid-torch-walk pattern
export const walk = {
  hand: "player",
  veil: null, // No veil/dip card in this scene
  hide: [], // No nodes to hide
  fov: 70,
  speed: 1.2, // Default walking speed
  yaw: 40, // Max yaw deviation from route
  pitch: 35, // Max pitch deviation from passage slope (absolute pitch stays reasonable)
  stages: [
    // Exterior approach
    {
      origin: exteriorStart,
      axis: computeAxis(exteriorStart, entrance),
      length: computeLength(exteriorStart, entrance),
      side: 3.0, // Wide open area
      time: [0, 10] as [number, number],
      label: "Exterior approach",
      height: 10.0, // Open sky
    },
    // Descending Passage
    {
      origin: v3(passages[0].start),
      axis: computeAxis(v3(passages[0].start), v3(passages[0].end)),
      length: computeLength(v3(passages[0].start), v3(passages[0].end)),
      side: passages[0].width / 2 - 0.1, // Stay within passage
      time: [10, 25] as [number, number],
      label: "Descending Passage",
      height: passages[0].height, // 1.2m
    },
    // Ascending Passage
    {
      origin: v3(passages[1].start),
      axis: computeAxis(v3(passages[1].start), v3(passages[1].end)),
      length: computeLength(v3(passages[1].start), v3(passages[1].end)),
      side: passages[1].width / 2 - 0.1,
      time: [25, 40] as [number, number],
      label: "Ascending Passage",
      height: passages[1].height, // 1.2m
    },
    // Grand Gallery
    {
      origin: v3(passages[2].start),
      axis: computeAxis(v3(passages[2].start), v3(passages[2].end)),
      length: computeLength(v3(passages[2].start), v3(passages[2].end)),
      side: 0.8, // Wider gallery
      time: [40, 60] as [number, number],
      label: "Grand Gallery",
      height: passages[2].height, // 8.6m
    },
    // Antechamber (portcullis slabs visible)
    {
      origin: [0, passages[3].start.y + 0.3, passages[3].start.z + 1.0] as Vec3, // Positioned to view portcullis
      axis: [0, 0, -1] as Vec3,
      length: computeLength(v3(passages[3].start), v3(passages[3].end)) - 1.0, // End before King's entrance
      side: passages[3].width / 2 - 0.1,
      time: [60, 67] as [number, number],
      label: "Antechamber",
      height: passages[3].height, // 3.8m
    },
    // Low granite passage into the King's Chamber
    {
      origin: v3(passages[4].start),
      axis: computeAxis(v3(passages[4].start), v3(passages[4].end)),
      length: computeLength(v3(passages[4].start), v3(passages[4].end)),
      side: passages[4].width / 2 - 0.1,
      time: [67, 71] as [number, number],
      label: "King's Chamber passage",
      height: passages[4].height,
    },
    // King's Chamber (granite chamber and sarcophagus visible) - positioned well inside the chamber
    {
      origin: [0, kingsFloor + 0.7, kingsRoom.center.z + kingsRoom.depth / 2 - 0.3] as Vec3, // Just inside the door, looking in
      axis: [0, 0, -1] as Vec3,
      length: kingsRoom.depth - 1.5, // Walk into the chamber toward sarcophagus
      side: kingsRoom.width / 2 - 1.0,
      time: [71, 90] as [number, number],
      label: "King's Chamber",
      height: kingsRoom.height, // 5.8m
    }
  ]
};

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;
