// The Domino Puzzler scene: three tabletops side by side, each a level group
// with its dominoes, chalk line, goal and props.
//
//   node scripts/generate-seed.mjs domino-puzzler

import type { Vec3 } from "@motion-sdk/game";

import type { SceneObject } from "../../src/engine/types.ts";
import { at, box, glow, seedBuilder, type Extra } from "../seed-builder.ts";

export const SEED_ID = "domino-puzzler";
export const SCRIPT_FILES = ["game.ts", "config.ts", "puzzle.ts", "ui.ts"] as const;

const HEIGHT = 0.8;
const THICK = 0.12;
const WIDE = 0.36;
const SPACING = 0.5;
const FELT = { halfX: 5.7, z: 0.3, halfZ: 3.5 };
const TRAY_Z = 3.05;
/** Lying flat, length away from the player, pips up. */
const LYING: Vec3 = [-90, -90, 0];

type Point = [number, number];

interface LevelPlan {
  id: string;
  name: string;
  x: number;
  pins: Point[];
  /** Distances along the line where a domino stands. */
  stands: number[];
  /** Stands left empty for the player to fill. */
  gaps: number[];
  /** Stands whose domino has been knocked out of line. */
  gates: number[];
  spares: number;
  /** Height of the surface at a place on this table. */
  ground: (x: number, z: number) => number;
}

const lengthTo = (pins: Point[], i: number) =>
  pins.slice(1, i + 1).reduce((total, p, k) => total + Math.hypot(p[0] - pins[k]![0], p[1] - pins[k]![1]), 0);

const lengthOf = (pins: Point[]) => lengthTo(pins, pins.length - 1);

function along(pins: Point[], s: number): { x: number; z: number; yaw: number } {
  let i = 1;
  while (i < pins.length - 1 && lengthTo(pins, i) < s) i++;
  const [ax, az] = pins[i - 1]!;
  const [bx, bz] = pins[i]!;
  const from = lengthTo(pins, i - 1);
  const t = (s - from) / (lengthTo(pins, i) - from);
  return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, yaw: (Math.atan2(az - bz, bx - ax) * 180) / Math.PI };
}

const every = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step + 1e-6) + 1 }, (_, i) => from + i * step);

const RUNG = (h: number) => Math.round(h * 100) / 100;

const L1_PINS: Point[] = [
  [-4.6, 0.9],
  [-2, 0.9],
  [0, 0.1],
  [1.6, -0.4],
  [3.5, -0.4],
];

const L2_PINS: Point[] = [
  [-4.4, 1.8],
  [0.6, 1.8],
  ...[30, 60, 90, 120, 150].map((d): Point => [RUNG(0.6 + 1.3 * Math.sin((d * Math.PI) / 180)), RUNG(0.5 + 1.3 * Math.cos((d * Math.PI) / 180))]),
  [0.6, -0.8],
  [-4.4, -0.8],
];

const STEPS = [
  { from: 0.5, to: 1.4, top: 0.12 },
  { from: 1.4, to: 2.3, top: 0.24 },
  { from: 2.3, to: 3.54, top: 0.36 },
];
const STAIR_Z = -0.4;
const RAMP = { from: 3.54, to: 5.1, top: 0.36 };
const MARBLE = { x: 3.5, radius: 0.3 };

const L3_PINS: Point[] = [
  [-4.8, 1.4],
  [-2.8, 1.4],
  [-2, 1.15],
  [-1.4, 0.55],
  [-1.05, -0.05],
  [-0.55, -0.35],
  [0, STAIR_Z],
  [MARBLE.x, STAIR_Z],
];
/** Where the straight run up the stairs begins, as a distance along the line. */
const L3_EAST = lengthTo(L3_PINS, 6);

const LEVELS: LevelPlan[] = [
  {
    id: "l1",
    name: "Ring the Bell",
    x: 0,
    pins: L1_PINS,
    stands: every(0, 8, SPACING),
    gaps: [2.5, 5, 5.5, 6],
    gates: [],
    spares: 4,
    ground: () => 0,
  },
  {
    id: "l2",
    name: "Round the Bend",
    x: 15,
    pins: L2_PINS,
    stands: every(0, lengthOf(L2_PINS) - 0.2, SPACING),
    gaps: [2, 2.5, 6.5, 11, 11.5],
    gates: [8],
    spares: 4,
    ground: () => 0,
  },
  {
    id: "l3",
    name: "Marble Run",
    x: -15,
    pins: L3_PINS,
    stands: [...every(0, 4.7, 0.47), ...[-0.3, 0.15, 0.68, 1.15, 1.65, 2.1, 2.52, 2.95].map((x) => L3_EAST + x)],
    gaps: [2.35, 2.82, L3_EAST + 0.68, L3_EAST + 1.15],
    gates: [4.23],
    spares: 3,
    ground: (x, z) => (Math.abs(z - STAIR_Z) < 0.6 ? (STEPS.find((s) => x >= s.from && x < s.to)?.top ?? 0) : 0),
  },
];

const near = (list: number[], s: number) => list.some((v) => Math.abs(v - s) < 0.05);

/** Exported scene values are keyed by object name, so every name has to differ. */
function uniqueNames(objects: SceneObject[]): void {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const levelOf = (o: SceneObject) => {
    for (let at: SceneObject | undefined = o; at; at = byId.get(at.parent ?? "")) {
      if (at.components?.level) return `L${at.components.level.order} `;
    }
    return "";
  };
  const taken = new Set<string>();
  for (const o of objects) {
    if (o.kind === "root" || o.kind === "group") continue;
    const base = levelOf(o) + o.name;
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
    taken.add(name);
    o.name = name;
  }
}

export function build(scripts: Record<string, string>) {
  const seed = seedBuilder();
  const { material, mesh, group } = seed;

  material("floor", "Floorboards", "#2b1d15", { roughness: 0.85 });
  material("walnut", "Walnut", "#5a3620", { roughness: 0.45, clearcoat: 0.4, clearcoat_roughness: 0.3 });
  material("oak", "Oak", "#b07a45", { roughness: 0.55 });
  material("felt", "Green Felt", "#28573f", { roughness: 0.96 });
  material("chalk", "Chalk", "#e9e2c9", { roughness: 0.9, ...glow("#e9e2c9", 0.18) });
  material("brass", "Brass", "#d2a85a", { metallic: 1, roughness: 0.32 });
  material("ivory", "Ivory", "#f1e8d4", { roughness: 0.32, clearcoat: 0.6, clearcoat_roughness: 0.2 });
  material("amber", "Honey Resin", "#eda732", { roughness: 0.22, clearcoat: 0.8, clearcoat_roughness: 0.15 });
  material("cherry", "Cherry Red", "#c0392b", { roughness: 0.28, clearcoat: 0.8, clearcoat_roughness: 0.15 });
  material("teal", "Teal Lacquer", "#2f8f92", { roughness: 0.28, clearcoat: 0.8, clearcoat_roughness: 0.15 });
  material("ink", "Ink", "#231b17", { roughness: 0.4 });
  material("cream", "Cream", "#fbf6e8", { roughness: 0.4 });
  material("pennant", "Pennant Red", "#d9452f", { roughness: 0.7, ...glow("#d9452f", 0.12) });
  material("ghost", "Placing Guide", "#ffd873", { roughness: 0.3, opacity: 0.5, ...glow("#ffc94d", 0.5) });
  material("ghost_bad", "No Room", "#ff5a48", { roughness: 0.3, opacity: 0.45, ...glow("#ff4330", 0.5) });
  material("ring", "Cursor Ring", "#ffe6a3", { roughness: 0.4, ...glow("#ffd36a", 0.9) });
  material("skin", "Fingertip", "#d79b7a", { roughness: 0.6 });
  material("book_blue", "Blue Cloth", "#35557c", { roughness: 0.85 });
  material("book_red", "Red Cloth", "#8c3a34", { roughness: 0.85 });
  material("mug", "Glazed Mug", "#e8dcc6", { roughness: 0.2, clearcoat: 0.8, clearcoat_roughness: 0.1 });
  material("coffee", "Coffee", "#3a2012", { roughness: 0.15 });
  material("leaf", "Cactus Green", "#5f8c4a", { roughness: 0.75 });
  material("clay", "Terracotta", "#b5633f", { roughness: 0.85 });

  mesh("floor", "Floor", box([52, 0.1, 22]), "floor", { position: [0, -2.4, 0], cast: false });

  const solid = (friction = 0.6, restitution = 0.15) => ({ type: "static" as const, friction, restitution });

  function domino(
    id: string,
    name: string,
    parent: string,
    position: Vec3,
    rotation: Vec3,
    skin: string,
    role: string | null,
    face: [number, number],
  ): void {
    mesh(id, name, box([THICK, HEIGHT, WIDE], 0.018), skin, {
      ...at(position, rotation),
      parent,
      components: {
        rigid_body: { type: "dynamic", mass: 1, friction: 0.6, restitution: 0.08 },
        collider: { shape: "box", size: [THICK, HEIGHT, WIDE] },
        ...(role && { controller: { type: role, params: {} } }),
        ...(role === "starter" && { script: { file: "game.ts" } }),
      },
    });
    const mark = skin === "cherry" || skin === "teal" ? "cream" : "ink";
    // Bars and pips run right through the piece, so one mesh marks both faces.
    mesh(`${id}_bar`, `${name} line`, box([THICK + 0.006, 0.018, WIDE - 0.07]), "brass", { parent: id, cast: false });
    const pips: NonNullable<SceneObject["instances"]> = [];
    face.forEach((count, half) => {
      const middle = half === 0 ? HEIGHT / 4 : -HEIGHT / 4;
      const spots: Point[] = [
        [0, 0],
        [-1, 1],
        [1, -1],
        [1, 1],
        [-1, -1],
        [-1, 0],
        [1, 0],
      ];
      const use = [[], [0], [1, 2], [0, 1, 2], [1, 2, 3, 4], [0, 1, 2, 3, 4], [1, 2, 3, 4, 5, 6]][count]!;
      for (const i of use) {
        const [col, row] = spots[i]!;
        pips.push({ position: [0, RUNG(middle + row * 0.1), RUNG(col * 0.09)], rotation: [0, 0, 90] });
      }
    });
    mesh(`${id}_pips`, `${name} pips`, { type: "cylinder", radius: 0.034, height: THICK + 0.008 }, mark, { parent: id, instances: pips, cast: false });
  }

  function table(level: LevelPlan): void {
    const { id } = level;
    const set = `${id}_table`;
    group(set, "Table", { parent: id });
    mesh(`${id}_felt`, "Felt", box([FELT.halfX * 2, 0.04, FELT.halfZ * 2]), "felt", {
      parent: set,
      position: [0, -0.02, FELT.z],
      components: { rigid_body: solid(0.7, 0.1), collider: { shape: "plane" } },
    });
    mesh(`${id}_slab`, "Table Top", box([FELT.halfX * 2 + 0.8, 0.34, FELT.halfZ * 2 + 0.8], 0.06), "walnut", { parent: set, position: [0, -0.22, FELT.z] });
    const rail = (key: string, name: string, size: Vec3, position: Vec3) => mesh(`${id}_rail_${key}`, name, box(size, 0.05), "walnut", { parent: set, position });
    const edge = FELT.halfZ + 0.22;
    rail("far", "Far Rail", [FELT.halfX * 2 + 0.8, 0.22, 0.36], [0, 0, FELT.z - edge]);
    rail("near", "Near Rail", [FELT.halfX * 2 + 0.8, 0.22, 0.36], [0, 0, FELT.z + edge]);
    rail("left", "Left Rail", [0.36, 0.22, FELT.halfZ * 2 + 0.08], [-FELT.halfX - 0.22, 0, FELT.z]);
    rail("right", "Right Rail", [0.36, 0.22, FELT.halfZ * 2 + 0.08], [FELT.halfX + 0.22, 0, FELT.z]);
    for (const [i, sx, sz] of [
      [1, -1, -1],
      [2, 1, -1],
      [3, -1, 1],
      [4, 1, 1],
    ] as const) {
      mesh(`${id}_corner_${i}`, `Brass Corner ${i}`, box([0.46, 0.05, 0.46], 0.02), "brass", {
        parent: set,
        position: [sx * (FELT.halfX + 0.2), 0.12, FELT.z + sz * (FELT.halfZ + 0.2)],
      });
    }
    for (const [i, x] of [-FELT.halfX + 0.4, FELT.halfX - 0.4].entries()) {
      mesh(`${id}_leg_${i}`, `Table Leg ${i + 1}`, { type: "cylinder", radius: 0.22, height: 2 }, "walnut", { parent: set, position: [x, -1.38, FELT.z + FELT.halfZ - 0.3] });
    }
  }

  function tray(level: LevelPlan): void {
    const { id, spares } = level;
    const set = `${id}_tray`;
    const width = spares * 0.46 + 0.24;
    group(set, "Spare Tray", { parent: id });
    mesh(`${id}_tray_base`, "Tray", box([width, 0.05, 0.98], 0.02), "oak", { parent: set, position: [0, 0.025, TRAY_Z] });
    for (const [key, size, position] of [
      ["far", [width, 0.07, 0.06], [0, 0.07, TRAY_Z - 0.49]],
      ["near", [width, 0.07, 0.06], [0, 0.07, TRAY_Z + 0.49]],
      ["left", [0.06, 0.07, 0.98], [-width / 2, 0.07, TRAY_Z]],
      ["right", [0.06, 0.07, 0.98], [width / 2, 0.07, TRAY_Z]],
    ] as [string, Vec3, Vec3][]) {
      mesh(`${id}_tray_${key}`, "Tray Lip", box(size, 0.018), "brass", { parent: set, position });
    }
    for (let i = 0; i < spares; i++) {
      const x = (i - (spares - 1) / 2) * 0.46;
      domino(`${id}_spare_${i + 1}`, `Spare Domino ${i + 1}`, id, [x, 0.05 + THICK / 2, TRAY_Z], LYING, "amber", "spare", [(i % 4) + 1, ((i + 2) % 5) + 1]);
    }
  }

  function run(level: LevelPlan): void {
    const { id, pins, ground } = level;
    const set = `${id}_run`;
    group(set, "Domino Run", { parent: id });
    let number = 0;
    for (const s of level.stands) {
      number++;
      if (near(level.gaps, s)) continue;
      const on = along(pins, s);
      const starter = number === 1;
      const gate = near(level.gates, s);
      let { x, z, yaw } = on;
      if (gate) {
        const a = (yaw * Math.PI) / 180;
        x += Math.sin(a) * 0.72;
        z += Math.cos(a) * 0.72;
        yaw += 55;
      }
      // A piece that straddles a step edge would start the level already falling.
      const heights = [-THICK / 2, THICK / 2].map((d) => ground(x + d, z));
      if (heights[0] !== heights[1]) throw new Error(`${id}: domino ${number} straddles a step at x ${x.toFixed(2)}`);
      const name = starter ? "Starter Domino" : gate ? "Knocked Domino" : `Domino ${number}`;
      domino(
        `${id}_d${String(number).padStart(2, "0")}`,
        name,
        set,
        [x, heights[0]! + HEIGHT / 2, z],
        [0, yaw, 0],
        starter ? "cherry" : gate ? "teal" : "ivory",
        starter ? "starter" : gate ? "gate" : null,
        [((number * 3) % 5) + 1, ((number * 7 + 2) % 4) + 1],
      );
    }
  }

  function chalk(level: LevelPlan): void {
    const { id, pins, ground } = level;
    group(`${id}_chalk`, "Chalk Line", { parent: id });
    const length = lengthOf(pins);
    const count = Math.round(length / 0.26);
    for (let i = 0; i < count; i++) {
      const on = along(pins, ((i + 0.5) * length) / count);
      mesh(`${id}_chalk_${String(i).padStart(2, "0")}`, `Chalk ${i + 1}`, box([0.13, 0.006, 0.034]), "chalk", {
        ...at([on.x, ground(on.x, on.z) + 0.004, on.z], [0, on.yaw, 0]),
        parent: `${id}_chalk`,
        cast: false,
        components: { controller: { type: "chalk", params: {} } },
      });
    }
    group(`${id}_pins`, "Chalk Pins", { parent: id });
    pins.forEach(([x, z], order) => {
      mesh(`${id}_pin_${order}`, `Pin ${order + 1}`, { type: "cylinder", radius: 0.04, height: 0.012 }, "brass", {
        parent: `${id}_pins`,
        position: [x, ground(x, z) + 0.006, z],
        cast: false,
        components: { controller: { type: "route", params: { order } } },
      });
    });
  }

  function part(id: string, name: string, geometry: Parameters<typeof mesh>[2], skin: string, extra: Extra) {
    return mesh(id, name, geometry, skin, extra);
  }

  /** A brass bell hung between two posts, across the end of the run. */
  function bell(level: LevelPlan, x: number, z: number, y: number, marble: 0 | 1): void {
    const { id } = level;
    const goal = `${id}_bell`;
    const pivot = y + 0.41;
    const stand = `${id}_gallows`;
    group(stand, "Bell Stand", { parent: id });
    for (const side of [-1, 1]) {
      part(`${id}_post_${side > 0 ? "a" : "b"}`, "Bell Post", box([0.09, pivot + 0.04, 0.09], 0.02), "walnut", { parent: stand, position: [x, (pivot + 0.04) / 2, z + side * 0.46] });
      part(`${id}_foot_${side > 0 ? "a" : "b"}`, "Bell Foot", box([0.34, 0.05, 0.14], 0.018), "brass", { parent: stand, position: [x, 0.025, z + side * 0.46] });
    }
    part(`${id}_beam`, "Bell Beam", box([0.1, 0.08, 1.08], 0.02), "walnut", { parent: stand, position: [x, pivot + 0.07, z] });
    mesh(goal, "Bell", { type: "cylinder", radius: 0.175, height: 0.22 }, "brass", {
      parent: id,
      position: [x, y, z],
      components: {
        rigid_body: solid(0.5, 0.1),
        collider: { shape: "box", size: [0.36, 0.42, 0.36] },
        controller: { type: "goal", params: { marble } },
        script: { file: "game.ts" },
      },
    });
    part(`${goal}_dome`, "Bell Crown", { type: "sphere", radius: 0.172 }, "brass", { parent: goal, position: [0, 0.11, 0], scale: [1, 0.72, 1] });
    part(`${goal}_lip`, "Bell Lip", { type: "torus", radius: 0.185, tube: 0.028 }, "brass", { parent: goal, position: [0, -0.11, 0] });
    part(`${goal}_strap`, "Bell Strap", { type: "cylinder", radius: 0.028, height: 0.2 }, "ink", { parent: goal, position: [0, 0.3, 0] });
    part(`${goal}_clapper`, "Clapper", { type: "cylinder", radius: 0.045, height: 0.1 }, "ink", { parent: goal, position: [0, -0.15, 0] });
  }

  /** A push block that sends the pennant up its pole. */
  function flag(level: LevelPlan, x: number, z: number): void {
    const { id } = level;
    const goal = `${id}_flag`;
    mesh(goal, "Flag Block", box([0.2, 0.52, 0.42], 0.04), "walnut", {
      parent: id,
      position: [x, 0.26, z],
      components: {
        rigid_body: solid(0.6, 0.05),
        collider: { shape: "box", size: [0.2, 0.52, 0.42] },
        controller: { type: "goal", params: { marble: 0 } },
        script: { file: "game.ts" },
      },
    });
    part(`${goal}_button`, "Brass Button", { type: "cylinder", radius: 0.09, height: 0.03 }, "brass", { parent: goal, position: [0.108, 0.1, 0], rotation: [0, 0, 90] });
    part(`${goal}_cap`, "Brass Cap", box([0.24, 0.05, 0.46], 0.018), "brass", { parent: goal, position: [0, 0.28, 0] });
    part(`${id}_pole`, "Flag Pole", { type: "cylinder", radius: 0.028, height: 1.75 }, "brass", { parent: id, position: [x - 0.26, 0.875, z] });
    part(`${id}_finial`, "Flag Finial", { type: "cone", radius: 0.07, height: 0.14 }, "brass", { parent: id, position: [x - 0.26, 1.82, z] });
    part(`${goal}_cloth`, "Pennant", box([0.56, 0.34, 0.018], 0.006), "pennant", { parent: id, position: [x - 0.55, 0.52, z] });
    part(`${goal}_cloth_star`, "Pennant Badge", { type: "cylinder", radius: 0.085, height: 0.026 }, "cream", { parent: `${goal}_cloth`, rotation: [90, 0, 0] });
  }

  function stairs(level: LevelPlan): void {
    const { id } = level;
    const set = `${id}_stairs`;
    group(set, "Stairs and Ramp", { parent: id });
    STEPS.forEach((step, i) => {
      const size: Vec3 = [step.to - step.from, step.top, 1.16];
      mesh(`${id}_step_${i + 1}`, `Step ${i + 1}`, box(size, 0.008), "oak", {
        parent: set,
        position: [(step.from + step.to) / 2, step.top / 2, STAIR_Z],
        components: { rigid_body: solid(0.6, 0.1), collider: { shape: "box", size } },
      });
    });
    const run = RAMP.to - RAMP.from;
    const length = Math.hypot(run, RAMP.top);
    const angle = (Math.atan2(RAMP.top, run) * 180) / Math.PI;
    const [sin, cos] = [RAMP.top / length, run / length];
    const middle = (RAMP.from + RAMP.to) / 2;
    const slab: Vec3 = [length, 0.06, 0.86];
    mesh(`${id}_ramp`, "Marble Ramp", box(slab), "oak", {
      parent: set,
      ...at([middle - sin * 0.03, RAMP.top / 2 - cos * 0.03, STAIR_Z], [0, 0, -angle]),
      components: { rigid_body: solid(0.4, 0.2), collider: { shape: "box", size: slab } },
    });
    for (const side of [-1, 1]) {
      const rail: Vec3 = [length, 0.08, 0.05];
      mesh(`${id}_rail_ramp_${side > 0 ? "a" : "b"}`, "Ramp Rail", box(rail, 0.015), "brass", {
        parent: set,
        ...at([middle + sin * 0.04, RAMP.top / 2 + cos * 0.04, STAIR_Z + side * 0.43], [0, 0, -angle]),
        components: { rigid_body: solid(0.3, 0.2), collider: { shape: "box", size: rail } },
      });
    }
    mesh(`${id}_marble`, "Wooden Marble", { type: "sphere", radius: MARBLE.radius }, "cherry", {
      parent: id,
      position: [MARBLE.x, RAMP.top + MARBLE.radius, STAIR_Z],
      components: {
        rigid_body: { type: "dynamic", mass: 0.35, friction: 0.45, restitution: 0.25 },
        collider: { shape: "sphere" },
      },
    });
    // Bands show that it rolls rather than slides.
    for (const [key, rotation] of [
      ["a", [90, 0, 0]],
      ["b", [0, 0, 90]],
    ] as [string, Vec3][]) {
      part(`${id}_marble_band_${key}`, "Marble Band", { type: "torus", radius: MARBLE.radius - 0.004, tube: 0.014 }, "brass", { parent: `${id}_marble`, rotation });
    }
  }

  function mugSet(id: string, x: number, z: number): void {
    const set = `${id}_mug`;
    group(set, "Coffee Mug", { parent: id, position: [x, 0, z] });
    part(`${set}_body`, "Mug", { type: "cylinder", radius: 0.3, height: 0.56 }, "mug", { parent: set, position: [0, 0.28, 0] });
    part(`${set}_coffee`, "Coffee", { type: "cylinder", radius: 0.26, height: 0.012 }, "coffee", { parent: set, position: [0, 0.562, 0] });
    part(`${set}_handle`, "Handle", { type: "torus", radius: 0.16, tube: 0.04 }, "mug", { parent: set, position: [0.32, 0.29, 0], rotation: [90, 0, 0] });
  }

  function books(id: string, x: number, z: number, turn: number): void {
    const set = `${id}_books`;
    group(set, "Books", { parent: id, position: [x, 0, z], rotation: [0, turn, 0] });
    part(`${set}_1`, "Blue Book", box([1.2, 0.18, 0.82], 0.025), "book_blue", { parent: set, position: [0, 0.09, 0] });
    part(`${set}_1_pages`, "Pages", box([1.14, 0.13, 0.8]), "cream", { parent: set, position: [0.05, 0.09, 0.02] });
    part(`${set}_2`, "Red Book", box([1, 0.15, 0.7], 0.025), "book_red", { parent: set, position: [0.04, 0.255, -0.02], rotation: [0, 14, 0] });
  }

  function cactus(id: string, x: number, z: number): void {
    const set = `${id}_cactus`;
    group(set, "Cactus Pot", { parent: id, position: [x, 0, z] });
    part(`${set}_pot`, "Pot", { type: "cylinder", radius: 0.3, height: 0.36 }, "clay", { parent: set, position: [0, 0.18, 0] });
    part(`${set}_rim`, "Pot Rim", { type: "torus", radius: 0.3, tube: 0.04 }, "clay", { parent: set, position: [0, 0.36, 0] });
    part(`${set}_stem`, "Cactus", { type: "capsule", radius: 0.14, length: 0.5 }, "leaf", { parent: set, position: [0, 0.66, 0] });
    part(`${set}_arm`, "Cactus Arm", { type: "capsule", radius: 0.08, length: 0.2 }, "leaf", { parent: set, position: [0.19, 0.7, 0], rotation: [0, 0, -35] });
  }

  function pencil(id: string, x: number, z: number, turn: number): void {
    const set = `${id}_pencil`;
    group(set, "Pencil", { parent: id, position: [x, 0.05, z], rotation: [0, turn, 0] });
    part(`${set}_shaft`, "Shaft", { type: "cylinder", radius: 0.045, height: 1.3 }, "amber", { parent: set, rotation: [0, 0, 90] });
    part(`${set}_tip`, "Point", { type: "cone", radius: 0.045, height: 0.16 }, "oak", { parent: set, position: [0.73, 0, 0], rotation: [0, 0, -90] });
    part(`${set}_end`, "Eraser", { type: "cylinder", radius: 0.047, height: 0.14 }, "cherry", { parent: set, position: [-0.72, 0, 0], rotation: [0, 0, 90] });
  }

  LEVELS.forEach((level, i) => {
    group(level.id, level.name, { position: [level.x, 0, 0], components: { level: { order: i + 1 } } });
    table(level);
    tray(level);
    chalk(level);
    run(level);
  });

  const [first, second, third] = LEVELS as [LevelPlan, LevelPlan, LevelPlan];
  const endOf = (level: LevelPlan) => along(level.pins, level.stands.at(-1)!);
  bell(first, RUNG(endOf(first).x + 0.62), endOf(first).z, 0.5, 0);
  flag(second, RUNG(endOf(second).x - 0.56), endOf(second).z);
  stairs(third);
  bell(third, 5.36, STAIR_Z, 0.34, 1);

  mugSet("l1", -4.4, -2.1);
  books("l1", 3.9, -2.2, -12);
  pencil("l1", -2.2, -2.5, 16);
  cactus("l2", 4.5, -1.9);
  books("l2", 4.2, 2.6, 20);
  mugSet("l3", 4.4, 2.2);
  cactus("l3", -4.6, -2.2);
  pencil("l3", -1.6, -2.4, -10);

  // The finger that starts the run, and the guide for setting pieces down.
  group("finger", "Starting Finger", { position: [-5.3, 0.62, 0.9] });
  part("finger_tip", "Fingertip", { type: "capsule", radius: 0.062, length: 0.36 }, "skin", { parent: "finger", position: [-0.24, 0, 0], rotation: [0, 0, 90] });
  part("finger_nail", "Nail", box([0.1, 0.022, 0.07], 0.01), "cream", { parent: "finger", position: [-0.07, 0.056, 0] });
  part("finger_cuff", "Cuff", { type: "cylinder", radius: 0.086, height: 0.18 }, "book_blue", { parent: "finger", position: [-0.54, 0, 0], rotation: [0, 0, 90] });

  const guide = (id: string, name: string, skin: string) =>
    mesh(id, name, box([THICK, HEIGHT, WIDE], 0.018), skin, { position: [-0.4, HEIGHT / 2, 1.4], cast: false });
  guide("cursor", "Placing Guide", "ghost");
  guide("cursor_bad", "No Room Guide", "ghost_bad");
  mesh("cursor_ring", "Cursor Ring", { type: "torus", radius: 0.29, tube: 0.018 }, "ring", {
    position: [-0.4, 0.02, 1.4],
    cast: false,
    components: { controller: { type: "cursor", params: { speed: 3.2 } }, script: { file: "game.ts" } },
  });
  mesh("cursor_arrow", "Fall Arrow", { type: "cone", radius: 0.08, height: 0.2 }, "ring", { position: [-0.06, 0.05, 1.4], rotation: [0, 0, -90], cast: false });

  seed.camera("camera_play", "Play Camera", [-2.3, 10.4, 8.6], [0, -0.25, 0.4], 40);
  seed.light("softbox_key", "Window Light", [-6, 9, 5], { kind: "directional", intensity: 2.1, kelvin: 4300, color: "#ffe2bd", target: [0, 0, 0] });
  seed.light("fill", "Room Fill", [7, 5, -3], { kind: "directional", intensity: 0.5, kelvin: 7000, color: "#bcd0ff", target: [0, 0, 0] });

  uniqueNames(seed.objects);

  return seed.file({
    id: SEED_ID,
    name: "Domino Puzzler",
    scripts,
    order: SCRIPT_FILES,
    activeCamera: "camera_play",
    post: { ao: 0, ao_enabled: false, exposure_ev: 0.1, tonemap: "neutral" },
    environment: {
      intensity: 0.9,
      rotation: 0,
      reflections: "studio",
      cyclorama_color: "#241813",
      sky: { zenith: "#6d5846", horizon: "#ecd9bd", ground: "#33241b" },
    },
  });
}
