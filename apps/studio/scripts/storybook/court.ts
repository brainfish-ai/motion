// The sculpted courtyard. Each group stands where its pop-up cut-out stood, with children
// placed relative to that plane, so scaling a group along z extrudes drawing into stone.

import type { Vec3 } from "../../src/engine/types.ts";
import { CYPRESSES, FOUNTAIN, GATE, HALL, LAYERS, POSTS, SPIRES, TURRET } from "./layout.ts";
import { box, cylinder, group, type Kit, lathe, mesh, plane, polygon, round, seeded, sphere, torus } from "./kit.ts";

type P = [number, number];

const deg = (radians: number) => (radians * 180) / Math.PI;

const arcShape = (w: number, spring: number): P[] => {
  const r = w / 2;
  return [
    [-r, 0],
    ...Array.from({ length: 13 }, (_, i): P => {
      const a = Math.PI - (i / 12) * Math.PI;
      return [Math.cos(a) * r, spring + Math.sin(a) * r];
    }),
    [r, 0],
  ];
};

/** A group for one layer, plus a function that converts world coordinates into it. */
function layerGroup(k: Kit, id: string, z: number) {
  group(k, id, { at: [0, 0, z] });
  return (x: number, y: number, wz: number): Vec3 => [x, y, wz - z];
}

/** A lit pane in a stone surround; `full` adds the leading and a sill. */
function leadedWindow(k: Kit, parent: string, id: string, at: Vec3, w: number, h: number, turn = 0, full = false) {
  const a = (turn * Math.PI) / 180;
  const out = (d: number, y = 0): Vec3 => [at[0] + Math.sin(a) * d, at[1] + y, at[2] + Math.cos(a) * d];
  const rot: Vec3 = [0, turn, 0];
  mesh(k, `${id}_surround`, "weathered_stone", polygon(arcShape(w + 0.08, h - w / 2 + 0.01)), { parent, at: out(0, -0.035), turn: rot });
  mesh(k, `${id}_glass`, "window_glow", polygon(arcShape(w, h - w / 2)), { parent, at: out(0.006), turn: rot });
  mesh(k, `${id}_mullion`, "wrought_iron", box([0.016, h, 0.01], 0), { parent, at: out(0.012, h / 2), turn: rot });
  if (!full) return;
  mesh(k, `${id}_transom`, "wrought_iron", box([w, 0.016, 0.01], 0), { parent, at: out(0.012, h * 0.46), turn: rot });
  mesh(k, `${id}_sill`, "sandstone", box([w + 0.12, 0.035, 0.07]), { parent, at: out(0.02, -0.035), turn: rot });
}

/** A lobed ivy leaf of radius `r`. */
const ivyLeaf = (r: number) =>
  polygon(
    (
      [
        [0, 1], [0.3, 0.62], [0.74, 0.46], [0.66, 0.1], [0.7, -0.3], [0.44, -0.56], [0.14, -0.5],
        [0, -0.68], [-0.14, -0.5], [-0.44, -0.56], [-0.7, -0.3], [-0.66, 0.1], [-0.74, 0.46], [-0.3, 0.62],
      ] as [number, number][]
    ).map(([x, y]) => [x * r, y * r] as [number, number]),
  );

export function buildGround(k: Kit) {
  group(k, "court_ground", { name: "Court_Ground" });
  const rand = seeded(7);
  mesh(k, "grout", "grout_stone", box([5.5, 0.03, 3.72], 0.01), { parent: "court_ground", at: [0, 0.015, 0.22] });
  const cols = 9;
  const rows = 6;
  const dx = 5.4 / cols;
  const dz = 3.6 / rows;
  let n = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = -2.7 + dx * (c + 0.5) + (r % 2 ? dx * 0.18 : -dx * 0.18);
      const z = -1.58 + dz * (r + 0.5);
      if (Math.hypot(x, z - FOUNTAIN.z) < 1.12) continue;
      if (z < -0.75 && Math.abs(x) < 1.1) continue;
      n++;
      mesh(k, `flag_${n}`, rand() > 0.62 ? "weathered_stone" : "sandstone", box([dx * (0.9 + rand() * 0.06), 0.04, dz * (0.9 + rand() * 0.06)], 0.018), {
        parent: "court_ground",
        at: [x, 0.04 + rand() * 0.006, z],
        turn: [0, (rand() - 0.5) * 3, 0],
      });
    }
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    mesh(k, `ring_${i + 1}`, i % 2 ? "sandstone" : "terracotta", box([0.48, 0.045, 0.16], 0.02), {
      parent: "court_ground",
      at: [Math.sin(a) * 1.02, 0.045, FOUNTAIN.z + Math.cos(a) * 1.02],
      turn: [0, deg(a), 0],
    });
  }
}

export function buildGate(k: Kit) {
  const at = layerGroup(k, "court_front", GATE.z);
  const parent = "court_front";
  const inner = GATE.opening / 2;
  const mid = inner + GATE.archWidth / 2;
  const pierX = inner + GATE.pierWidth / 2;
  const rand = seeded(19);

  for (const side of [-1, 1]) {
    const tag = side < 0 ? "left" : "right";
    for (let i = 0; i < 4; i++) {
      mesh(k, `pier_${tag}_${i + 1}`, i % 2 ? "weathered_stone" : "sandstone", box([GATE.pierWidth * (i % 2 ? 0.94 : 1), 0.354, 0.42 - (i % 2) * 0.03], 0.03), {
        parent,
        at: at(side * pierX, 0.182 + i * 0.3625, GATE.z),
      });
    }
    mesh(k, `pier_${tag}_plinth`, "weathered_stone", box([0.52, 0.09, 0.52], 0.02), { parent, at: at(side * pierX, 0.045, GATE.z) });
    mesh(k, `pier_${tag}_cap`, "sandstone", box([0.54, 0.1, 0.52], 0.025), { parent, at: at(side * pierX, GATE.pierHeight + 0.05, GATE.z) });
    mesh(k, `pier_${tag}_lamp_foot`, "lantern_brass", cylinder(0.07, 0.04), { parent, at: at(side * (pierX + 0.05), GATE.pierHeight + 0.12, GATE.z) });
    mesh(k, `pier_${tag}_lamp_glass`, "lantern_glow", box([0.11, 0.14, 0.11], 0.02), { parent, at: at(side * (pierX + 0.05), GATE.pierHeight + 0.21, GATE.z) });
    mesh(k, `pier_${tag}_lamp_roof`, "wrought_iron", lathe([[0.11, 0], [0.06, 0.05], [0, 0.11]], 8), { parent, at: at(side * (pierX + 0.05), GATE.pierHeight + 0.28, GATE.z) });

    const wallStart = inner + GATE.pierWidth;
    const length = GATE.wallReach - wallStart;
    for (let row = 0; row < 2; row++) {
      const count = 3 + (row % 2);
      for (let i = 0; i < count; i++) {
        const w = length / count;
        mesh(k, `wall_${tag}_${row + 1}_${i + 1}`, rand() > 0.6 ? "weathered_stone" : "sandstone", box([w * 0.96, GATE.wallHeight / 2 - 0.012, 0.22], 0.024), {
          parent,
          at: at(side * (wallStart + w * (i + 0.5)), (GATE.wallHeight / 2) * (row + 0.5), GATE.z),
        });
      }
    }
    mesh(k, `wall_${tag}_coping`, "weathered_stone", box([length + 0.04, 0.07, 0.3], 0.025), { parent, at: at(side * (wallStart + length / 2), GATE.wallHeight + 0.035, GATE.z) });
    mesh(k, `wall_${tag}_end`, "sandstone", box([0.24, 0.72, 0.32], 0.03), { parent, at: at(side * GATE.wallReach, 0.36, GATE.z) });
    mesh(k, `wall_${tag}_end_ball`, "weathered_stone", sphere(0.09), { parent, at: at(side * GATE.wallReach, 0.8, GATE.z) });
    mesh(k, `side_wall_${tag}`, "weathered_stone", box([0.18, 0.4, 3.25], 0.025), { parent, at: at(side * (GATE.wallReach + 0.02), 0.2, 0.0) });
    mesh(k, `side_coping_${tag}`, "sandstone", box([0.25, 0.06, 3.3], 0.022), { parent, at: at(side * (GATE.wallReach + 0.02), 0.43, 0.0) });
  }

  const count = 13;
  for (let i = 0; i < count; i++) {
    const a = Math.PI - ((i + 0.5) / count) * Math.PI;
    const key = i === 6;
    const r = key ? mid + 0.03 : mid;
    mesh(k, `voussoir_${i + 1}`, key ? "weathered_stone" : i % 2 ? "sandstone" : "sandstone_warm", box([(mid * Math.PI) / count - 0.012 + (key ? 0.03 : 0), GATE.archWidth + (key ? 0.09 : 0), key ? 0.46 : 0.38], 0.024), {
      parent,
      at: at(Math.cos(a) * r, GATE.spring + Math.sin(a) * r, GATE.z),
      turn: [0, 0, deg(a) - 90],
    });
  }
  for (const side of [-1, 1]) {
    const tag = side < 0 ? "left" : "right";
    const leaf = `gate_leaf_${tag}`;
    group(k, leaf, { parent, at: at(side * inner, 0, GATE.z - 0.05) });
    for (let i = 0; i < 5; i++) {
      const local = -side * (0.07 + i * 0.16);
      const world = side * inner + local;
      const top = GATE.spring + Math.sqrt(Math.max(0.01, inner * inner - world * world)) - 0.16 - (i % 2) * 0.09;
      mesh(k, `${leaf}_bar_${i + 1}`, "wrought_iron", cylinder(0.014, top), { parent: leaf, at: [local, top / 2 + 0.05, 0] });
    }
    for (const [n, y] of [0.14, 0.36, 1.04].entries()) {
      mesh(k, `${leaf}_rail_${n + 1}`, "wrought_iron", box([0.76, 0.03, 0.026], 0.006), { parent: leaf, at: [-side * 0.39, y, 0] });
    }
    for (const [n, x] of [0.23, 0.55].entries()) {
      mesh(k, `${leaf}_curl_${n + 1}`, "wrought_iron", torus(0.11, 0.012), { parent: leaf, at: [-side * x, 0.7, 0], turn: [90, 0, 0] });
    }
  }

  const leaves = seeded(31);
  for (let i = 0; i < 20; i++) {
    const t = leaves();
    const a = Math.PI - leaves() * 1.8;
    const r = inner + GATE.archWidth + (leaves() - 0.55) * 0.14;
    const x = t < 0.3 ? -pierX - 0.18 + leaves() * 0.14 : Math.cos(a) * r;
    const y = t < 0.3 ? 0.35 + leaves() * 1.1 : GATE.spring + Math.sin(a) * r;
    mesh(k, `ivy_${i + 1}`, i % 3 ? "ivy" : "cypress", ivyLeaf(0.085 + leaves() * 0.035), {
      parent,
      at: at(x, y, GATE.z + 0.22 + leaves() * 0.05),
      turn: [(leaves() - 0.5) * 40, (leaves() - 0.5) * 40, leaves() * 360],
    });
  }
}

const CYPRESS_PROFILE: P[] = [
  [0, 0],
  [0.05, 0],
  [0.05, 0.16],
  [0.19, 0.34],
  [0.24, 0.72],
  [0.18, 1.3],
  [0.08, 1.74],
  [0, 1.96],
];

export function buildMid(k: Kit) {
  const at = layerGroup(k, "court_mid", LAYERS.mid.standZ);
  const parent = "court_mid";
  const z = FOUNTAIN.z;

  for (let i = 0; i < 3; i++) {
    const r = 1.2 - i * 0.15;
    mesh(k, `step_${i + 1}`, i % 2 ? "sandstone" : "weathered_stone", lathe([[0, 0], [r, 0], [r, 0.07], [r - 0.025, 0.085], [0, 0.085]], 48), {
      parent,
      at: at(0, i * 0.085, -1.36),
      size: [1, 1, 0.82],
    });
  }

  mesh(k, "fountain_basin", "sandstone", lathe([[0.66, 0], [0.8, 0], [0.87, 0.07], [0.82, 0.28], [0.91, 0.32], [0.91, 0.37], [0.76, 0.375], [0.73, 0.2], [0, 0.2]], 48), { parent, at: at(0, 0.04, z) });
  mesh(k, "basin_water", "fountain_water", cylinder(0.75, 0.02), { parent, at: at(0, 0.33, z) });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    mesh(k, `basin_panel_${i + 1}`, "weathered_stone", polygon(arcShape(0.17, 0.09)), {
      parent,
      at: at(Math.sin(a) * 0.853, 0.1, z + Math.cos(a) * 0.853),
      turn: [-9, deg(a), 0],
    });
  }
  mesh(k, "fountain_pedestal", "weathered_stone", lathe([[0.2, 0], [0.13, 0.07], [0.075, 0.22], [0.11, 0.3], [0.08, 0.36]], 32), { parent, at: at(0, 0.3, z) });
  const bowl: P[] = [[0, 0], [0.12, 0.01], [0.31, 0.055], [0.46, 0.125], [0.49, 0.16], [0.44, 0.17], [0.3, 0.12], [0, 0.11]];
  mesh(k, "fountain_middle", "sandstone", lathe(bowl, 40), { parent, at: at(0, FOUNTAIN.middleY - 0.1, z) });
  mesh(k, "middle_water", "fountain_water", cylinder(0.4, 0.012), { parent, at: at(0, FOUNTAIN.middleY + 0.045, z) });
  mesh(k, "fountain_stem", "weathered_stone", lathe([[0.085, 0], [0.042, 0.1], [0.04, 0.24], [0.07, 0.32]], 28), { parent, at: at(0, FOUNTAIN.middleY + 0.01, z) });
  mesh(k, "fountain_top", "sandstone", lathe(bowl.map(([r, y]): P => [r * 0.5, y * 0.66]), 32), { parent, at: at(0, FOUNTAIN.topY - 0.09, z) });
  mesh(k, "top_water", "fountain_water", cylinder(0.19, 0.01), { parent, at: at(0, FOUNTAIN.topY, z) });
  mesh(k, "fountain_finial", "lantern_brass", lathe([[0, 0], [0.045, 0.02], [0.022, 0.07], [0.055, 0.14], [0.03, 0.2], [0, 0.27]], 24), { parent, at: at(0, FOUNTAIN.topY, z) });

  for (const [i, [x, cz, size]] of CYPRESSES.entries()) {
    mesh(k, `cypress_${i + 1}`, "cypress", lathe(CYPRESS_PROFILE.map(([r, y]): P => [r * size, y * size]), 14), { parent, at: at(x, 0.04, cz) });
    mesh(k, `cypress_urn_${i + 1}`, "terracotta", lathe([[0, 0], [0.12, 0], [0.17, 0.14], [0.19, 0.16], [0, 0.16]].map(([r, y]): P => [r * size, y * size]), 20), { parent, at: at(x, 0.03, cz) });
  }
}

function turret(k: Kit, parent: string, at: (x: number, y: number, z: number) => Vec3, side: number) {
  const tag = side < 0 ? "left" : "right";
  const x = side * TURRET.x;
  const { radius: r, height: h, roof, z } = TURRET;
  mesh(k, `turret_${tag}_body`, "sandstone", lathe([[r + 0.07, 0], [r + 0.07, 0.14], [r + 0.01, 0.18], [r - 0.015, h - 0.2], [r, h - 0.16]], 40), { parent, at: at(x, 0, z) });
  mesh(k, `turret_${tag}_corbel`, "weathered_stone", lathe([[r - 0.02, 0], [r + 0.04, 0.03], [r + 0.09, 0.11], [r + 0.09, 0.17], [0, 0.17]], 40), { parent, at: at(x, h - 0.18, z) });
  for (const [n, y] of [1.02, 1.82].entries()) {
    mesh(k, `turret_${tag}_band_${n + 1}`, "weathered_stone", torus(r + 0.005, 0.028), { parent, at: at(x, y, z) });
  }
  mesh(k, `turret_${tag}_cornice`, "sandstone", torus(r + 0.04, 0.035), { parent, at: at(x, h - 0.2, z) });
  const profile: P[] = [[r + 0.19, 0], [r + 0.12, 0.05], [r * 0.73, roof * 0.34], [r * 0.34, roof * 0.7], [0.03, roof]];
  mesh(k, `turret_${tag}_roof`, "slate_roof", lathe(profile, 40), { parent, at: at(x, h - 0.02, z) });
  for (const [n, y] of [0.05, 0.28, 0.55, 0.85].entries()) {
    const after = profile.findIndex(([, py]) => py > y);
    const [ar, ay] = profile[after - 1];
    const [br, by] = profile[after];
    const radius = ar + ((br - ar) * (y - ay)) / (by - ay);
    mesh(k, `turret_${tag}_tiles_${n + 1}`, "slate_shadow", torus(radius + 0.004, 0.016), { parent, at: at(x, h - 0.02 + y, z) });
  }
  mesh(k, `turret_${tag}_pole`, "wrought_iron", cylinder(0.012, 0.44), { parent, at: at(x, h + roof + 0.2, z) });
  mesh(k, `turret_${tag}_orb`, "lantern_brass", sphere(0.045), { parent, at: at(x, h + roof, z) });
  group(k, `pennant_${tag}`, { parent, at: at(x, h + roof + 0.4, z), turn: [0, side < 0 ? 180 : 0, 0] });
  mesh(k, `pennant_${tag}_cloth`, "terracotta", polygon([[0, 0], [0.18, -0.01], [0.46, -0.08], [0.2, -0.11], [0, -0.18]]), { parent: `pennant_${tag}` });

  const windows: [number, number, number, number][] = [
    [0, 1.3, 0.2, 0.42],
    [34 * side, 0.46, 0.16, 0.32],
  ];
  for (const [i, [angle, y, w, wh]] of windows.entries()) {
    const a = (angle * Math.PI) / 180;
    leadedWindow(k, parent, `turret_${tag}_window_${i + 1}`, at(x + Math.sin(a) * (r + 0.004), y, z + Math.cos(a) * (r + 0.004)), w, wh, angle, i === 0);
  }
}

export function buildBack(k: Kit) {
  const at = layerGroup(k, "court_back", TURRET.z);
  const parent = "court_back";
  const front = HALL.z + HALL.depth / 2;

  mesh(k, "hall_body", "sandstone_warm", box([HALL.width, HALL.height, HALL.depth], 0.02), { parent, at: at(0, HALL.height / 2, HALL.z) });
  mesh(k, "hall_plinth", "weathered_stone", box([HALL.width + 0.08, 0.16, HALL.depth + 0.08], 0.025), { parent, at: at(0, 0.08, HALL.z) });
  mesh(k, "hall_cornice", "weathered_stone", box([HALL.width + 0.14, 0.09, HALL.depth + 0.14], 0.025), { parent, at: at(0, HALL.height, HALL.z) });
  group(k, "hall_roof_frame", { parent, at: at(0, HALL.height + 0.04, HALL.z), size: [1.92, 1, 0.5] });
  mesh(k, "hall_roof", "slate_roof", lathe([[1, 0], [0.04, 0.68]], 4), { parent: "hall_roof_frame", turn: [0, 45, 0] });
  mesh(k, "hall_roof_ridge", "lantern_brass", sphere(0.055), { parent, at: at(0, HALL.height + 0.76, HALL.z) });

  mesh(k, "hall_door", "door_wood", polygon(arcShape(0.52, 0.56)), { parent, at: at(0, 0.24, front + 0.012) });
  mesh(k, "hall_door_seam", "wrought_iron", box([0.016, 0.78, 0.008], 0), { parent, at: at(0, 0.63, front + 0.016) });
  for (const side of [-1, 1]) {
    mesh(k, `hall_door_jamb_${side < 0 ? "left" : "right"}`, "weathered_stone", box([0.09, 0.6, 0.09], 0.018), { parent, at: at(side * 0.31, 0.52, front + 0.02) });
  }
  for (let i = 0; i < 7; i++) {
    const a = Math.PI - ((i + 0.5) / 7) * Math.PI;
    mesh(k, `hall_door_arch_${i + 1}`, i % 2 ? "sandstone" : "weathered_stone", box([0.135, 0.1, 0.1], 0.016), {
      parent,
      at: at(Math.cos(a) * 0.31, 0.8 + Math.sin(a) * 0.31, front + 0.02),
      turn: [0, 0, deg(a) - 90],
    });
  }
  for (const side of [-1, 1]) {
    leadedWindow(k, parent, `hall_window_${side < 0 ? "left" : "right"}`, at(side * 0.76, 0.66, front + 0.008), 0.3, 0.52, 0, true);
  }

  const deck = 1.74;
  const inner = TURRET.x - TURRET.radius + 0.03;
  const bz = TURRET.z + 0.18;
  mesh(k, "bridge_deck", "weathered_stone", box([inner * 2, 0.11, 0.32], 0.022), { parent, at: at(0, deck + 0.04, bz) });
  const posts = 7;
  for (let i = 0; i < posts; i++) {
    const x = -inner + 0.1 + (i * (inner * 2 - 0.2)) / (posts - 1);
    mesh(k, `bridge_post_${i + 1}`, "sandstone", box([0.055, 0.17, 0.06], 0.012), { parent, at: at(x, deck + 0.18, bz + 0.11) });
  }
  mesh(k, "bridge_rail", "sandstone", box([inner * 2, 0.045, 0.09], 0.014), { parent, at: at(0, deck + 0.29, bz + 0.11) });
  const span = Math.acos(inner / 1.5);
  const stones = 11;
  for (let i = 0; i < stones; i++) {
    const a = Math.PI - span - ((i + 0.5) / stones) * (Math.PI - 2 * span);
    mesh(k, `bridge_arch_${i + 1}`, i % 2 ? "sandstone" : "sandstone_warm", box([(1.5 * (Math.PI - 2 * span)) / stones - 0.008, 0.13, 0.24], 0.016), {
      parent,
      at: at(Math.cos(a) * 1.5, 0.2 + Math.sin(a) * 1.5, bz),
      turn: [0, 0, deg(a) - 90],
    });
  }

  turret(k, parent, at, -1);
  turret(k, parent, at, 1);
}

export function buildFar(k: Kit) {
  const z = LAYERS.far.standZ;
  const at = layerGroup(k, "court_far", z);
  const parent = "court_far";
  for (const [i, [x, h, r]] of SPIRES.entries()) {
    const n = i + 1;
    mesh(k, `spire_${n}_body`, "far_stone", lathe([[r + 0.04, 0], [r, 0.2], [r * 0.92, h * 0.68]], 20), { parent, at: at(x, 0, z) });
    mesh(k, `spire_${n}_roof`, "far_slate", lathe([[r + 0.11, 0], [r * 0.7, h * 0.1], [0.02, h * 0.32]], 20), { parent, at: at(x, h * 0.68, z) });
    mesh(k, `spire_${n}_finial`, "lantern_brass", cylinder(0.008, 0.18), { parent, at: at(x, h + 0.08, z) });
    mesh(k, `spire_${n}_window`, "window_glow", polygon(arcShape(0.09, 0.16)), { parent, at: at(x, h * 0.46, z + r + 0.008) });
  }
  const ridge = Array.from({ length: 45 }, (_, i): [number, number] => {
    const x = -3.3 + i * 0.15;
    const rise = 0.55 + 0.22 * Math.sin(x * 2.1) + 0.1 * Math.sin(x * 4.7 + 1);
    return [x, rise * Math.min(1, (3.3 - Math.abs(x)) / 0.9 + 0.12)];
  });
  mesh(k, "far_hills", "far_hills", polygon([[-3.3, 0], ...ridge, [3.3, 0]]), {
    parent,
    at: at(0, 0, z - 0.3),
  });
}

/** Brass lanterns on posts, their glass swinging from a short chain. */
export function buildLanterns(k: Kit) {
  for (const [i, [x, z, h]] of POSTS.entries()) {
    const n = i + 1;
    const front = z > 0;
    const parent = front ? "court_front" : "court_mid";
    const origin = front ? GATE.z : LAYERS.mid.standZ;
    const reach = x < 0 ? 0.2 : -0.2;
    mesh(k, `post_${n}_foot`, "weathered_stone", lathe([[0, 0], [0.11, 0], [0.09, 0.08], [0.05, 0.11], [0, 0.11]], 16), { parent, at: [x, 0.04, z - origin] });
    mesh(k, `post_${n}`, "wrought_iron", cylinder(0.022, h + 0.12), { parent, at: [x, (h + 0.12) / 2 + 0.04, z - origin] });
    mesh(k, `post_${n}_arm`, "wrought_iron", box([Math.abs(reach) + 0.03, 0.022, 0.022], 0.005), { parent, at: [x + reach / 2, h + 0.15, z - origin] });
    const swing = `lantern_${n}`;
    group(k, swing, { parent, at: [x + reach, h + 0.15, z - origin] });
    mesh(k, `${swing}_chain`, "wrought_iron", cylinder(0.006, 0.13), { parent: swing, at: [0, -0.065, 0] });
    mesh(k, `${swing}_roof`, "lantern_brass", lathe([[0.12, 0], [0.07, 0.04], [0.02, 0.09], [0, 0.1]], 6), { parent: swing, at: [0, -0.19, 0] });
    mesh(k, `${swing}_glass`, "lantern_glow", lathe([[0, 0], [0.052, 0], [0.074, 0.15], [0, 0.15]], 6), { parent: swing, at: [0, -0.34, 0] });
    mesh(k, `${swing}_base`, "lantern_brass", cylinder(0.062, 0.022), { parent: swing, at: [0, -0.35, 0] });
    mesh(k, `${swing}_halo`, "lantern_halo", plane(0.85, 0.85), { parent: swing, at: [0, -0.265, 0.09], turn: [90, 0, 0] });
  }
}

export const poolAt = (k: Kit, id: string, x: number, z: number, size: number, y = 0.068) =>
  mesh(k, id, "lamp_pool", plane(round(size), round(size)), { parent: "light_pools", at: [x, y, z] });
