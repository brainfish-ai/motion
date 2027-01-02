// Builds the `street-tennis` seed: a street court at golden hour between brick
// apartment blocks, the two athletes posed by the game's own rig, and the ball.
// Court sizes come from the game's scripts so the painted lines and the line
// calls can't drift apart.
//
//   node scripts/generate-seed.mjs street-tennis

import { eulerFromBasis, Pose, rng, yawVec, type Vec3 } from "@motion-sdk/game";

import { AthleteRig, athleteId, athleteNodes } from "../../crates/studio-db/seeds/street-tennis/characters.ts";
import { PLAYERS } from "../../crates/studio-db/seeds/street-tennis/config.ts";
import { COURT, netHeightAt, receivingSpot, servingSpot, type Side } from "../../crates/studio-db/seeds/street-tennis/court.ts";
import type { Geometry, SceneObject } from "../../src/engine/types.ts";
import { at, box, glow, seedBuilder } from "../seed-builder.ts";
import { athleteParts, type PartSpec } from "./parts.ts";

export const SEED_ID = "street-tennis";
export const SCRIPT_FILES = ["game.ts", "config.ts", "physics.ts", "characters.ts", "ai.ts", "court.ts", "rules.ts", "ui.ts"] as const;

let seed = seedBuilder();
// Material and batch ids are short because the page carries one per node; the
// names are what Studio shows.
const materialIds = new Map<string, string>();
const material: ReturnType<typeof seedBuilder>["material"] = (id, ...rest) => {
  const short = materialIds.size.toString(36);
  materialIds.set(id, short);
  return seed.material(short, ...rest);
};
const mesh: ReturnType<typeof seedBuilder>["mesh"] = (id, name, geometry, mat, extra) => seed.mesh(id, name, geometry, materialIds.get(mat)!, extra);
const group: ReturnType<typeof seedBuilder>["group"] = (...args) => seed.group(...args);
const add: ReturnType<typeof seedBuilder>["add"] = (...args) => seed.add(...args);

// Everything repeated is one instanced mesh per group, shape and material. The
// published page carries every copy's transform, so coordinates are rounded and
// repeated structures are written in their own group's space, where identical
// lists compress to almost nothing. Rounded boxes cost 1728 triangles and tori
// 6144, so both are kept for the few things seen close enough to need them.
const SHAPES = {
  box: box([1, 1, 1]),
  soft: box([1, 1, 1], 0.22),
  drum: { type: "cylinder", radius: 0.5, height: 1 },
  peg: { type: "cylinder", radius: 0.099, height: 0.1 },
  blob: { type: "sphere", radius: 0.06 },
  cone: { type: "cone", radius: 0.5, height: 1 },
  rim: { type: "torus", radius: 0.34, tube: 0.022 },
} satisfies Record<string, Geometry>;

type Shape = keyof typeof SHAPES;
type Instance = ReturnType<typeof at>;

const batches = new Map<string, { parent: string; shape: Shape; material: string; cast: boolean; list: Instance[] }>();
const round = (v: Vec3, k: number): Vec3 => [Math.round(v[0] * k) / k, Math.round(v[1] * k) / k, Math.round(v[2] * k) / k];
/** Random detail lands on a coarse step, which the download hardly notices. */
const snap = (v: number, step: number) => Math.round(Math.round(v / step) * step * 1000) / 1000;

function put(parent: string, shape: Shape, mat: string, position: Vec3, size: Vec3 = [1, 1, 1], rotation?: Vec3, cast = false) {
  const id = `${parent}_${mat}_${shape}${cast ? "_lit" : ""}`;
  let batch = batches.get(id);
  if (!batch) batches.set(id, (batch = { parent, shape, material: mat, cast, list: [] }));
  batch.list.push(at([Math.round(position[0] * 100) / 100, Math.round(position[1] * 1000) / 1000, Math.round(position[2] * 100) / 100], rotation && round(rotation, 1), round(size, 1000)));
}

/** A cylinder `across` wide and `tall` high with twelve sides. */
const peg = (parent: string, mat: string, position: Vec3, across: Vec3, rotation?: Vec3, cast = false) =>
  put(parent, "peg", mat, position, [across[0] / 0.198, across[1] / 0.1, across[2] / 0.198], rotation, cast);

/** An ellipsoid `across` wide. */
const ovoid = (parent: string, mat: string, position: Vec3, across: Vec3, rotation?: Vec3) =>
  put(parent, "blob", mat, position, [across[0] / 0.12, across[1] / 0.12, across[2] / 0.12], rotation);

type Placed = { position?: Vec3; rotation?: Vec3; scale?: Vec3 };
const frames = new Map<string, { name: string; parent: string; transform: Placed }>();

/** A local space to write into, so repeated structures share their numbers. */
function part(id: string, name: string, parent: string, transform: Placed): string {
  frames.set(id, { name, parent, transform });
  return id;
}

/** A local space holding one batch becomes that batch's node; others become groups. */
function flush() {
  const uses = new Map<string, number>();
  for (const b of batches.values()) uses.set(b.parent, (uses.get(b.parent) ?? 0) + 1);
  for (const f of frames.values()) uses.set(f.parent, (uses.get(f.parent) ?? 0) + 2);
  const grouped = new Set<string>();
  const open = (id: string) => {
    const f = frames.get(id);
    if (!f || grouped.has(id)) return;
    open(f.parent);
    group(id, f.name, { parent: f.parent, ...f.transform });
    grouped.add(id);
  };
  let n = 0;
  for (const [id, b] of batches) {
    const alone = uses.get(b.parent) === 1 ? frames.get(b.parent) : undefined;
    const name = alone?.name ?? id.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());
    open(alone ? alone.parent : b.parent);
    mesh(alone ? b.parent : `b${(n++).toString(36)}`, name, SHAPES[b.shape], b.material, { ...alone?.transform, parent: alone?.parent ?? b.parent, instances: b.list, cast: b.cast });
  }
  batches.clear();
  frames.clear();
}

const deg = 180 / Math.PI;

/** A thin bar from `a` to `b`. */
function bar(parent: string, mat: string, a: Vec3, b: Vec3, thick: number, shape: Shape = "box", cast = false) {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const length = Math.hypot(...d);
  const x: Vec3 = [d[0] / length, d[1] / length, d[2] / length];
  const up: Vec3 = Math.abs(x[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
  let z: Vec3 = [x[1] * up[2] - x[2] * up[1], x[2] * up[0] - x[0] * up[2], x[0] * up[1] - x[1] * up[0]];
  const zl = Math.hypot(...z);
  z = [z[0] / zl, z[1] / zl, z[2] / zl];
  const y: Vec3 = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  put(parent, shape, mat, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [snap(length, 0.01), thick, thick], eulerFromBasis(x, y, z), cast);
}

function palette() {
  material("asphalt", "Asphalt", "#454040", { roughness: 0.96 });
  material("court_out", "Terracotta Surround", "#8a5044", { roughness: 0.9 });
  material("court_out_worn", "Worn Terracotta", "#80493e", { roughness: 0.93 });
  material("court_out_pale", "Faded Terracotta", "#945a4c", { roughness: 0.93 });
  material("court_in", "Green Asphalt", "#4f6c56", { roughness: 0.88 });
  material("court_in_worn", "Worn Green", "#48624f", { roughness: 0.92 });
  material("court_in_pale", "Faded Green", "#58765e", { roughness: 0.92 });
  material("line", "Line Paint", "#eee8da", { roughness: 0.75 });
  material("crack", "Crack", "#2b2624", { roughness: 1 });
  material("weed", "Weed", "#5e6e35", { roughness: 0.9 });
  material("concrete", "Concrete", "#8c827a", { roughness: 0.9 });
  material("concrete_dark", "Kerb", "#6f6762", { roughness: 0.9 });

  material("net_cord", "Net Tape", "#f4efe2", { roughness: 0.6 });
  material("net_string", "Net Cord", "#1c1d20", { roughness: 0.9 });
  material("net_post", "Post Paint", "#2f5544", { metallic: 0.4, roughness: 0.45 });
  material("galv", "Galvanised Steel", "#6e6a66", { metallic: 0.55, roughness: 0.42 });
  material("wire", "Chain Link", "#57534f", { metallic: 0.45, roughness: 0.5 });
  material("iron", "Black Iron", "#262021", { metallic: 0.5, roughness: 0.55 });
  material("cable", "Cable", "#1d1a1a", { roughness: 0.8 });
  material("bulb", "String Light", "#ffe2a8", glow("#ffc266", 7));

  material("brick_a", "Red Brick", "#5f3f38", { roughness: 0.95 });
  material("brick_b", "Brown Brick", "#4e362e", { roughness: 0.95 });
  material("brick_c", "Tan Brick", "#6d5346", { roughness: 0.95 });
  material("brick_dark", "Dark Brick", "#452f29", { roughness: 0.95 });
  material("brick_lite", "Pale Brick", "#75594b", { roughness: 0.95 });
  material("stone", "Lintel Stone", "#998a7c", { roughness: 0.85 });
  material("trim", "Window Trim", "#3c2c27", { roughness: 0.75 });
  material("sash", "Window Sash", "#b3a796", { roughness: 0.7 });
  material("glass", "Window Glass", "#2b323c", { metallic: 0.6, roughness: 0.18 });
  material("glass_sky", "Sunlit Glass", "#85807f", { metallic: 0.65, roughness: 0.22 });
  material("glass_lit", "Lit Window", "#d9a46a", glow("#ffad55", 0.55));
  material("ac", "Air Conditioner", "#bdb5a8", { roughness: 0.6 });
  material("awning", "Green Awning", "#365a48", { roughness: 0.8 });
  material("awning_pale", "Awning Stripe", "#547463", { roughness: 0.8 });
  material("shutter", "Shop Shutter", "#6b6461", { metallic: 0.4, roughness: 0.6 });
  material("door", "Green Door", "#33483d", { roughness: 0.7 });
  material("tank", "Tank Wood", "#6d4430", { roughness: 0.9 });
  material("tank_roof", "Tank Roof", "#4b3632", { roughness: 0.85 });
  material("far_a", "Far Block", "#a28580", { roughness: 1 });
  material("far_b", "Far Block Pale", "#b29a8e", { roughness: 1 });
  material("far_glass", "Far Window", "#7c5f62", { roughness: 0.8 });
  material("leaf", "Leaves", "#47552f", { roughness: 0.95 });
  material("leaf_lit", "Sunlit Leaves", "#5f6a36", { roughness: 0.95 });
  material("trunk", "Trunk", "#5a4032", { roughness: 0.9 });

  material("scooter", "Scooter Cream", "#e6d3ae", { metallic: 0.2, roughness: 0.35 });
  material("tyre", "Rubber", "#1c1a1b", { roughness: 0.85 });
  material("seat", "Seat Leather", "#5a3a28", { roughness: 0.6 });
  material("wood", "Bench Wood", "#a06b3e", { roughness: 0.65 });
  material("bin", "Steel Bin", "#6f7470", { metallic: 0.5, roughness: 0.5 });
  material("bin_green", "Green Bin", "#49624e", { metallic: 0.3, roughness: 0.55 });
  material("post_blue", "Mailbox Blue", "#37506e", { metallic: 0.3, roughness: 0.4 });
  material("hydrant", "Hydrant Red", "#a83f2e", { roughness: 0.5 });
  material("crate", "Crate", "#9b7a4d", { roughness: 0.85 });
  material("bag", "Kit Bag", "#2f3a4c", { roughness: 0.75 });
  material("towel", "Towel", "#e8ddc8", { roughness: 0.95 });

  const soft = (color: string, k: number) => glow(color, k);
  material("skin_her", "Nova Skin", "#dfa784", { roughness: 0.62, ...soft("#dfa784", 0.03) });
  material("skin_him", "Rook Skin", "#cd9674", { roughness: 0.64, ...soft("#cd9674", 0.03) });
  material("hair_her", "Nova Hair", "#4d2a1a", { roughness: 0.48 });
  material("hair_light", "Nova Hair Light", "#7a462a", { roughness: 0.45 });
  material("hair_him", "Rook Hair", "#3a281d", { roughness: 0.55 });
  material("hair_tie", "Hair Tie", "#2b2a31", { roughness: 0.6 });
  material("eye_white", "Eye White", "#f8f3ec", { roughness: 0.35, ...soft("#f8f3ec", 0.12) });
  material("eye", "Iris", "#2c1a12", { roughness: 0.2 });
  material("lip", "Lips", "#b45a50", { roughness: 0.5 });
  material("blush", "Blush", "#de8c76", { roughness: 0.7 });
  material("tee", "Mustard Tee", PLAYERS.near.color, { roughness: 0.85, ...soft(PLAYERS.near.color, 0.07) });
  material("tee_shade", "Mustard Seam", "#ac8138", { roughness: 0.85, ...soft("#ac8138", 0.06) });
  material("jacket", "Teal Jacket", PLAYERS.far.color, { roughness: 0.7, ...soft(PLAYERS.far.color, 0.1) });
  material("jacket_rib", "Teal Rib", "#387270", { roughness: 0.85, ...soft("#387270", 0.08) });
  material("zip", "Zip Tape", "#9fc4bc", { roughness: 0.5 });
  material("white", "Cotton White", "#f2eee6", { roughness: 0.8, ...soft("#f2eee6", 0.08) });
  material("jogger", "Grey Joggers", "#908e8d", { roughness: 0.9, ...soft("#908e8d", 0.04) });
  material("jogger_rib", "Jogger Cuffs", "#6d6b6b", { roughness: 0.9 });
  material("shorts", "Black Shorts", "#222128", { roughness: 0.82 });
  material("shoe_grey", "Shoe Grey", "#8f8d8c", { roughness: 0.55 });
  material("sole", "Sole", "#ded8ca", { roughness: 0.65 });
  material("cap", "Charcoal Cap", "#45474d", { roughness: 0.8 });
  material("cap_dark", "Cap Band", "#2d2e33", { roughness: 0.8 });
  material("grip_tape", "Grip Tape", "#2b2522", { roughness: 0.85 });
  material("racket_dark", "Racket Carbon", "#28272d", { metallic: 0.35, roughness: 0.3 });
  material("racket_her", "Nova Racket Trim", "#f1e9d6", { roughness: 0.5 });
  material("racket_him", "Rook Racket Trim", "#79c3ba", { roughness: 0.4 });
  material("strings", "Strings", "#efe8d6", { roughness: 0.5, ...soft("#efe8d6", 0.25) });
  material("string_tint", "String Bed", "#efe8d6", { roughness: 0.6, opacity: 0.16 });

  material("ball", "Felt Ball", "#dcf545", { roughness: 0.9, ...glow("#b4cc00", 0.9) });
  material("ball_shadow", "Ball Shadow", "#05070a", { unlit: true, opacity: 0.45 });
  material("trail", "Ball Trail", "#f4ff9c", { unlit: true, opacity: 0.4 });
  material("ring", "Landing Mark", "#eaff6a", { unlit: true, opacity: 0.65 });
}

function court() {
  group("court", "Court", { parent: "level_centre" });
  const flat = (id: string, name: string, w: number, d: number, y: number, mat: string, z = 0) =>
    mesh(id, name, box([w, 0.02, d]), mat, { parent: "court", position: [0, y - 0.01, z], cast: false });
  flat("asphalt_slab", "Asphalt", 70, 90, -0.004, "asphalt", -16);
  seed.objects.find((o) => o.id === "asphalt_slab")!.components = {
    rigid_body: { type: "static", friction: 0.6, restitution: 0.75 },
    collider: { shape: "plane" },
    script: { file: "court.ts" },
  };
  flat("court_surround", "Surround", COURT.fenceX * 2, COURT.fenceZ + 24, 0.001, "court_out", (24 - COURT.fenceZ) / 2);
  flat("court_paint", "Playing Area", COURT.doublesHalf * 2, COURT.halfLength * 2, 0.003, "court_in");
  const w = COURT.lineWidth * 1.4;
  const line = (x: number, z: number, wide: number, deep: number) => put("court", "box", "line", [x, 0.004, z], [wide, 0.004, deep]);
  for (const s of [-1, 1]) {
    line(0, s * COURT.halfLength, COURT.doublesHalf * 2 + w, w * 1.7);
    line(s * COURT.singlesHalf, 0, w, COURT.halfLength * 2);
    line(s * COURT.doublesHalf, 0, w, COURT.halfLength * 2);
    line(0, s * COURT.serviceLine, COURT.singlesHalf * 2, w);
    line(0, s * (COURT.halfLength - 0.18), w, 0.36);
  }
  line(0, 0, w, COURT.serviceLine * 2);

  const r = rng(23);
  const onCourt = (x: number, z: number) => Math.abs(x) < COURT.doublesHalf && Math.abs(z) < COURT.halfLength;
  // Repairs and fading: blotches a shade off the paint around them.
  for (let i = 0; i < 14; i++) {
    const cx = r.range(-8.6, 8.6);
    const cz = r.range(-11, 16);
    const inside = onCourt(cx, cz);
    const mat = inside ? (r.next() < 0.5 ? "court_in_worn" : "court_in_pale") : r.next() < 0.5 ? "court_out_worn" : "court_out_pale";
    const turn = r.range(0, 180);
    for (let k = 0; k < 3; k++) {
      const x = snap(cx + r.range(-0.5, 0.5), 0.1);
      const z = snap(cz + r.range(-0.3, 0.3), 0.1);
      const size: Vec3 = [snap(r.range(0.4, 0.95), 0.1), 0.01, snap(r.range(0.18, 0.45), 0.1)];
      if (inside && (Math.abs(x) + size[0] / 2 > COURT.doublesHalf || Math.abs(z) + size[0] / 2 > COURT.halfLength)) continue;
      peg("court", mat, [x, inside ? -0.0016 : -0.0034, z], size, [0, snap(turn + r.range(-35, 35), 15), 0]);
    }
  }
  // Grit: one speckled tile, laid down wherever the camera can see it.
  const specks = Array.from({ length: 44 }, () => ({ at: [snap(r.range(-2.2, 2.2), 0.05), 0, snap(r.range(-2.2, 2.2), 0.05)] as Vec3, size: snap(r.range(0.02, 0.05), 0.01) }));
  const grit: [number, number][] = [[-1.8, 11.8], [1.8, 5.6], [-1.6, -7.5], [7.2, 12], [-7.2, 9], [1, 17]];
  grit.forEach(([x, z], i) => {
    const inside = onCourt(x, z);
    const tile = part(`grit_${i}`, `Grit ${i + 1}`, "court", { position: [x, inside ? 0.0036 : 0.0018, z], rotation: [0, i * 90, 0] });
    for (const s of specks) put(tile, "box", inside ? "court_in_pale" : "court_out_worn", s.at, [s.size, 0.001, s.size]);
  });
  // Hairline cracks: a few branching shapes, each laid several times at its own angle.
  const shapes = [12, 9, 15].map((steps) => {
    const pieces: { at: Vec3; size: Vec3; turn: number }[] = [];
    const walk = (x: number, z: number, heading: number, n: number, width: number, branch: boolean) => {
      for (let i = 0; i < n; i++) {
        const len = r.range(0.22, 0.6);
        heading += r.range(-0.75, 0.75);
        const nx = x + Math.cos(heading) * len;
        const nz = z + Math.sin(heading) * len;
        const thick = width * (1 - (i / n) * 0.7);
        pieces.push({ at: [(x + nx) / 2, 0, (z + nz) / 2], size: [snap(len + thick, 0.02), 0.001, snap(thick, 0.002)], turn: Math.round(-heading * deg) });
        if (branch && r.next() < 0.3) walk(nx, nz, heading + (r.next() < 0.5 ? 1.1 : -1.1), 3, thick * 0.7, false);
        [x, z] = [nx, nz];
      }
    };
    walk(0, 0, 0, steps, 0.036, true);
    return pieces;
  });
  (
    [
      [-8.6, 13.5, 0, 10, 1.4], [3.2, 14.6, 1, 165, 1.3], [-4.6, 8.8, 2, 52, 1], [5.4, 7.2, 0, -126, 1.1], [-1.4, 5.1, 1, -29, 1.1],
      [8.4, 11.8, 2, -206, 0.9], [-7.8, 3.5, 1, -17, 1.2], [-3.8, -7.5, 0, -69, 0.9], [1.6, 13.1, 1, -23, 1.5],
      [-2.8, 12.2, 2, -200, 0.9], [7.2, 14.4, 0, 138, 1.2], [-5.2, 14.9, 1, 69, 1.1],     ] as const
  ).forEach(([x, z, shape, yaw, size], i) => {
    const crack = part(`crack_${i}`, `Crack ${i + 1}`, "court", { position: [x, 0.0064, z], rotation: [0, yaw, 0], scale: [size, 1, size] });
    for (const p of shapes[shape]!) put(crack, "box", "crack", p.at, p.size, [0, p.turn, 0]);
  });
  // Weeds where the paint meets the fence.
  for (let i = 0; i < 12; i++) {
    const back = i < 6;
    const x = back ? r.range(-9.2, 9.2) : (r.next() < 0.5 ? -1 : 1) * r.range(9.15, 9.35);
    const z = back ? -COURT.fenceZ + r.range(0.1, 0.3) : r.range(-17, 8);
    const w = r.range(0.12, 0.3);
    const tuft = snap(w, 0.06);
    ovoid("court", "weed", [snap(x, 0.05), 0.02, snap(z, 0.05)], [tuft, tuft / 2, tuft]);
  }
}

function net() {
  group("net", "Net", { parent: "level_centre", components: { rigid_body: { type: "static" }, collider: { shape: "box", size: [COURT.netHalfWidth * 2, COURT.netPost, 0.04] }, script: { file: "court.ts" } } });
  const half = COURT.netHalfWidth;
  for (const s of [-1, 1]) {
    mesh(`net_post_${s < 0 ? "l" : "r"}`, s < 0 ? "Post Left" : "Post Right", { type: "cylinder", radius: 0.065, height: COURT.netPost + 0.1 }, "net_post", {
      parent: "net",
      position: [s * half, (COURT.netPost + 0.1) / 2, 0],
    });
    ovoid("net", "net_post", [s * half, COURT.netPost + 0.11, 0], [0.15, 0.09, 0.15]);
  }
  const pieces = 24;
  const width = (half * 2) / pieces;
  for (let i = 0; i < pieces; i++) {
    const x0 = -half + i * width;
    const h0 = netHeightAt(x0);
    const h1 = netHeightAt(x0 + width);
    const tilt = Math.atan2(h1 - h0, width) * deg;
    const x = x0 + width / 2;
    put("net", "box", "net_cord", [x, (h0 + h1) / 2 - 0.03, 0], [width * 1.02, 0.07, 0.028], [0, 0, tilt], true);
    put("net", "box", "net_cord", [x, 0.04, 0], [width, 0.026, 0.012]);
  }
  // Level cords, as on a real net: only the tape above them sags.
  const cord = (from: number, to: number, y: number) => put("net", "box", "net_string", [(from + to) / 2, y, 0], [to - from, 0.007, 0.007]);
  for (let row = 1; row < 9; row++) cord(-half, half, row * 0.1);
  for (const s of [-1, 1]) cord(Math.min(s * half, s * 3.1), Math.max(s * half, s * 3.1), 0.9);
  for (let x = -half + 0.12; x < half - 0.05; x += 0.14) put("net", "box", "net_string", [x, netHeightAt(x) / 2, 0], [0.008, netHeightAt(x) - 0.05, 0.005]);
  put("net", "box", "net_cord", [0, COURT.netCenter / 2, 0.006], [0.06, COURT.netCenter, 0.014]);
}

const BACK_HEIGHT = 4.1;
const SIDE_HEIGHT = 3.4;
const SIDE_END = 8;

function fence() {
  group("fence", "Fence", { parent: "level_centre" });
  const back = -COURT.fenceZ;
  /** Diagonal wires across one bay. The spacing divides the bay, so bays join. */
  const wires = (id: string, width: number, height: number, across: number) => {
    const spacing = width / across;
    for (const slope of [1, -1]) {
      for (let c = (slope === 1 ? -height : 0) + spacing / 2; c < (slope === 1 ? width : width + height); c += spacing) {
        // The wire u = c + slope * v, for the heights that stay inside the bay.
        const a = Math.max(0, slope === 1 ? -c : c - width);
        const b = Math.min(height, slope === 1 ? width - c : c);
        if (b - a > 0.05) bar(id, "wire", [c + slope * a, a, 0], [c + slope * b, b, 0], 0.011);
      }
    }
  };
  const bay = COURT.fenceX / 3;
  for (let i = 0; i < 6; i++) wires(part(`mesh_back_${i}`, `Chain Link Back ${i + 1}`, "fence", { position: [-COURT.fenceX + i * bay, 0, back] }), bay, BACK_HEIGHT, 10);
  const run = (SIDE_END - back) / 7;
  for (const s of [-1, 1]) {
    for (let i = 0; i < 7; i++) {
      const id = part(`mesh_${s < 0 ? "left" : "right"}_${i}`, `Chain Link ${s < 0 ? "Left" : "Right"} ${i + 1}`, "fence", { position: [s * COURT.fenceX, 0, back + i * run], rotation: [0, -90, 0] });
      wires(id, run, SIDE_HEIGHT, 10);
    }
  }

  const post = (x: number, z: number, height: number) => {
    peg("fence", "galv", [x, height / 2, z], [0.11, height, 0.11], undefined, true);
    ovoid("fence", "galv", [x, height + 0.03, z], [0.14, 0.1, 0.14]);
  };
  for (let i = 0; i <= 6; i++) post(-COURT.fenceX + i * bay, back, BACK_HEIGHT);
  for (const s of [-1, 1]) for (let i = 1; i <= 7; i++) post(s * COURT.fenceX, back + i * run, SIDE_HEIGHT);
  for (const y of [0.3, 2.35, BACK_HEIGHT]) bar("fence", "galv", [-COURT.fenceX, y, back], [COURT.fenceX, y, back], y === BACK_HEIGHT ? 0.065 : 0.045);
  for (const s of [-1, 1]) for (const y of [0.3, SIDE_HEIGHT]) bar("fence", "galv", [s * COURT.fenceX, y, back], [s * COURT.fenceX, y, SIDE_END], 0.05);
  // A gate in the back run.
  for (const x of [-5.2, -3.9]) bar("fence", "galv", [x, 0, back + 0.03], [x, 2.35, back + 0.03], 0.06);
  put("fence", "box", "iron", [-4.02, 1.15, back + 0.06], [0.1, 0.16, 0.05]);
  put("fence", "box", "concrete_dark", [0, 0.09, back - 0.06], [COURT.fenceX * 2 + 0.3, 0.18, 0.2]);
  for (const s of [-1, 1]) put("fence", "box", "concrete_dark", [s * (COURT.fenceX + 0.06), 0.07, (back + SIDE_END) / 2], [0.18, 0.14, SIDE_END - back]);
}

function strings() {
  group("festoon", "String Lights", { parent: "level_centre" });
  const span = (a: Vec3, b: Vec3, sag: number, bulbs: number) => {
    const point = (t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
    for (let i = 0; i < bulbs; i++) {
      const p = point((i + 1) / bulbs);
      bar("festoon", "cable", point(i / bulbs), p, 0.012);
      if (i < bulbs - 1) {
        put("festoon", "box", "bulb", [p[0], p[1] - 0.07, p[2]], [0.09, 0.13, 0.09], [0, 45, 0]);
      }
    }
  };
  const bay = (COURT.fenceX * 2) / 6;
  const z = -COURT.fenceZ + 0.1;
  for (let i = 0; i < 6; i++) span([-COURT.fenceX + i * bay, 3.5, z], [-COURT.fenceX + (i + 1) * bay, 3.5, z], 0.34, 6);
  for (const s of [-1, 1]) {
    const x = s * (COURT.fenceX - 0.08);
    for (let a = -COURT.fenceZ; a + 3.6 <= SIDE_END + 0.01; a += 3.6) span([x, 3.25, a], [x, 3.25, a + 3.6], 0.3, 6);
  }
}

interface Building {
  width: number;
  floors: number;
  brick: "brick_a" | "brick_b" | "brick_c";
  /** Which bays a fire escape covers, from the left. */
  escape?: number;
  ground: "awning" | "shutter" | "door";
  tank?: number;
}

const GROUND = 3.3;
const STOREY = 2.9;

/** Which panes are lit or catch the sky, so no two neighbours match. */
const PANES = ["glass", "glass_sky", "glass", "glass_lit", "glass", "glass", "glass_sky", "glass"];

/** One block, facing local +z with its front on z = 0. */
function building(id: string, b: Building, origin: Vec3, yaw: number) {
  const { width: w, floors, brick } = b;
  const height = GROUND + (floors - 1) * STOREY + 0.35;
  /** A box on the front: `u` along it, `y` up, `d` out from the wall. */
  const on = (mat: string, u: number, y: number, d: number, size: Vec3, rotation?: Vec3) => put(id, "box", mat, [u, y, d], size, rotation);
  /** For the few-of-a-kind: one batch for the whole city instead of one per block. */
  const rare = (mat: string, u: number, y: number, d: number, size: Vec3, tilt = 0) => {
    const p = yawVec([u, y, d], yaw);
    put("city", "box", mat, [origin[0] + p[0], origin[1] + p[1], origin[2] + p[2]], size, tilt || yaw ? [tilt, yaw, 0] : undefined);
  };
  const pane = (mat: string, u: number, y: number, d: number, size: Vec3) => (mat === "glass" ? on(mat, u, y, d, size) : rare(mat, u, y, d, size));

  on(brick, 0, height / 2, -2.5, [w - 0.04, height, 5]);
  // Individual bricks catching the light, which is what reads as brickwork. The
  // same sheet on every block, so it costs the page one copy.
  const r = rng(5);
  for (let i = 0; i < floors * 9; i++) {
    const u = snap(r.range(-w / 2 + 0.3, w / 2 - 0.3), 0.1);
    const y = snap((Math.floor(i / 9) + r.next()) * ((height - 0.6) / floors) + 0.2, 0.14);
    on(i % 5 < 3 ? "brick_dark" : "brick_lite", u, y, 0.004, [snap(r.range(0.26, 0.62), 0.12), 0.1, 0.01]);
  }
  on("stone", 0, height - 0.12, 0.12, [w + 0.16, 0.22, 0.34]);
  on(brick, 0, height + 0.18, -0.12, [w - 0.04, 0.4, 0.28]);
  on("trim", 0, height + 0.42, -0.08, [w + 0.04, 0.09, 0.42]);
  for (let u = -w / 2 + 0.3; u < w / 2 - 0.2; u += 0.5) on("brick_dark", u, height - 0.33, 0.07, [0.2, 0.18, 0.14]);
  on("stone", 0, GROUND - 0.12, 0.05, [w, 0.16, 0.12]);
  rare("cable", w / 2 - 0.14, height / 2, 0.07, [0.08, height, 0.08]);

  const bays = Math.max(2, Math.round(w / 1.9));
  const pitch = (w - 0.3) / bays;
  const centre = (i: number) => -w / 2 + 0.15 + pitch * (i + 0.5);
  const tall = 1.72;
  for (let floor = 1; floor < floors; floor++) {
    const base = GROUND + (floor - 1) * STOREY + 0.62;
    for (let i = 0; i < bays; i++) {
      const u = centre(i);
      const nth = (floor - 1) * bays + i;
      on("trim", u, base + tall / 2, 0.03, [1.08, tall + 0.14, 0.06]);
      pane(PANES[nth % PANES.length]!, u, base + tall / 2, 0.065, [0.9, tall - 0.04, 0.02]);
      on("sash", u, base + tall * 0.52, 0.085, [0.9, 0.06, 0.02]);
      on("sash", u, base + tall * 0.76, 0.085, [0.045, tall * 0.48, 0.02]);
      // A blind half drawn.
      if (nth % 7 === 2) on("sash", u, base + tall - 0.3, 0.078, [0.86, 0.42, 0.012]);
      on("stone", u, base + tall + 0.17, 0.07, [1.24, 0.2, 0.15]);
      on("stone", u, base - 0.09, 0.11, [1.2, 0.11, 0.24]);
      if (nth % 9 === 5 && !(b.escape !== undefined && (i === b.escape || i === b.escape + 1))) {
        rare("ac", u, base + 0.24, 0.22, [0.62, 0.42, 0.36]);
        rare("trim", u, base + 0.22, 0.405, [0.48, 0.14, 0.01]);
      }
    }
  }

  // The shop floor.
  const door = centre(1);
  on("trim", door, 1.2, 0.04, [1.3, 2.4, 0.07]);
  rare("door", door, 1.12, 0.085, [1.04, 2.24, 0.04]);
  on("glass", door, 1.72, 0.11, [0.66, 0.7, 0.02]);
  on("sash", door + 0.38, 1.05, 0.13, [0.07, 0.16, 0.05]);
  for (let i = 0; i < bays; i++) {
    const u = centre(i);
    if (i === 1) continue;
    on("trim", u, 1.4, 0.035, [pitch - 0.22, 2.05, 0.06]);
    if (b.ground === "shutter") {
      rare("shutter", u, 1.35, 0.075, [pitch - 0.38, 1.9, 0.03]);
      for (let y = 0.6; y < 2.25; y += 0.28) on("trim", u, y, 0.095, [pitch - 0.4, 0.028, 0.012]);
    } else {
      pane(i === 2 ? "glass_lit" : "glass", u, 1.42, 0.075, [pitch - 0.42, 1.75, 0.02]);
      on("sash", u, 1.42, 0.095, [0.05, 1.75, 0.02]);
    }
    on("stone", u, 0.3, 0.09, [pitch - 0.2, 0.14, 0.14]);
  }
  if (b.ground === "awning") {
    rare("awning", 0, 2.72, 0.5, [w * 0.72, 0.07, 1.06], 24);
    rare("awning", 0, 2.41, 0.98, [w * 0.72, 0.24, 0.04]);
    for (let u = -w * 0.36 + 0.3; u < w * 0.36; u += 0.72) rare("awning_pale", u, 2.74, 0.52, [0.3, 0.07, 1.02], 24);
  }

  if (b.escape !== undefined) fireEscape(part(`${id}_escape`, `Fire Escape ${id.replace("_", " ")}`, id, { position: [centre(b.escape) + pitch / 2, 0, 0] }), floors, pitch * 2 - 0.1);
  if (b.tank !== undefined) tank(part(`${id}_tank`, `Water Tower ${id.replace("_", " ")}`, id, { position: [b.tank, height + 0.4, -1.6] }));
  // Roof clutter.
  for (const u of [-w * 0.34, w * 0.08, w * 0.37]) {
    on(brick, u, height + 0.75, -0.9, [0.4, 0.8, 0.4]);
    on("trim", u, height + 1.2, -0.9, [0.5, 0.1, 0.5]);
  }
  const mast = -w * 0.18;
  rare("iron", mast, height + 1.3, -0.6, [0.04, 1.8, 0.04]);
  for (let k = 0; k < 3; k++) rare("iron", mast, height + 1.7 + k * 0.22, -0.6, [0.6 - k * 0.14, 0.025, 0.025]);
}

function fireEscape(id: string, floors: number, span: number) {
  const on = (u: number, y: number, d: number, size: Vec3) => put(id, "box", "iron", [u, y, d], size);
  const [left, right] = [-span / 2, span / 2];
  for (let floor = 1; floor < floors; floor++) {
    const y = GROUND + (floor - 1) * STOREY + 0.46;
    on(0, y, 0.46, [span, 0.07, 0.86]);
    on(0, y + 1.0, 0.87, [span, 0.055, 0.055]);
    on(0, y + 0.55, 0.87, [span, 0.03, 0.03]);
    for (let u = left; u <= right + 0.01; u += span / 12) on(u, y + 0.5, 0.87, [0.032, 1.0, 0.032]);
    for (const u of [left, right]) {
      on(u, y + 1.0, 0.45, [0.055, 0.055, 0.86]);
      bar(id, "iron", [u, y - 0.55, 0.02], [u, y, 0.75], 0.05);
    }
    // The stair down to the landing below.
    const from = floor % 2 ? left + 0.3 : right - 0.3;
    const to = floor % 2 ? right - 0.5 : left + 0.5;
    const low = floor === 1 ? y - 1.3 : y - STOREY;
    for (const d of [0.5, 0.78]) {
      bar(id, "iron", [from, low, d], [to, y, d], 0.07);
      bar(id, "iron", [from, low + 0.75, d], [to, y + 0.75, d], 0.035);
    }
    for (let k = 1; k < 8; k++) {
      const t = k / 8;
      on(from + (to - from) * t, low + (y - low) * t, 0.64, [0.26, 0.03, 0.34]);
    }
  }
}

function tank(id: string) {
  const size = 1.02;
  const legs = 1.5 * size;
  for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    bar(id, "iron", [dx * 0.85 * size, 0, dz * 0.85 * size], [dx * 0.7 * size, legs, dz * 0.7 * size], 0.11);
  }
  for (const dz of [-0.8, 0.8]) {
    bar(id, "iron", [-0.8 * size, 0.1, dz * size], [0.74 * size, legs - 0.1, dz * size], 0.055);
    bar(id, "iron", [0.8 * size, 0.1, dz * size], [-0.74 * size, legs - 0.1, dz * size], 0.055);
  }
  put(id, "box", "iron", [0, legs, 0], [2.1 * size, 0.12, 2.1 * size]);
  const tall = 2.1 * size;
  put(id, "drum", "tank", [0, legs + 0.06 + tall / 2, 0], [2.1 * size, tall, 2.1 * size]);
  for (const h of [0.14, 0.4, 0.68, 0.94]) put(id, "drum", "iron", [0, legs + 0.06 + tall * h, 0], [2.16 * size, 0.07, 2.16 * size]);
  for (let a = -90; a <= 90; a += 30) put(id, "box", "iron", yawVec([0, legs + tall / 2, 1.055 * size], a), [0.03, tall, 0.012], [0, a, 0]);
  put(id, "cone", "tank_roof", [0, legs + tall + 0.46 * size, 0], [2.35 * size, 0.85 * size, 2.35 * size]);
}

function city() {
  group("city", "City Backdrop", { parent: "level_centre" });
  const r = rng(41);
  const front = -24.6;
  // Across the back, left to right. A low house in the middle lets the sky in.
  const blocks: [number, Building][] = [
    [-23.8, { width: 8, floors: 3, brick: "brick_b", ground: "shutter", tank: 1 }],
    [-15.6, { width: 8, floors: 4, brick: "brick_a", ground: "door", escape: 1 }],
    [-7.4, { width: 8, floors: 3, brick: "brick_c", ground: "shutter", escape: 2, tank: -2.2 }],
    [0.8, { width: 8, floors: 4, brick: "brick_a", ground: "door", escape: 1 }],
    [7.9, { width: 6, floors: 2, brick: "brick_b", ground: "shutter", tank: 0.4 }],
    [15.1, { width: 8, floors: 3, brick: "brick_a", ground: "awning", escape: 1 }],
    [23.3, { width: 8, floors: 3, brick: "brick_c", ground: "awning", tank: -1 }],
  ];
  blocks.forEach(([x, b], i) => {
    const origin: Vec3 = [x, 0, front + (b.floors % 2 ? 0 : 0.5)];
    building(part(`block_${i}`, `Block ${i + 1}`, "city", { position: origin }), b, origin, 0);
  });
  // Down both sides, turned to face the court.
  const sides: [number, number, Building][] = [
    [-1, -19, { width: 8, floors: 3, brick: "brick_a", ground: "door", escape: 1 }],
    [-1, -11, { width: 8, floors: 3, brick: "brick_c", ground: "shutter" }],
    [-1, -2.6, { width: 8, floors: 3, brick: "brick_b", ground: "shutter" }],
    [1, -19, { width: 8, floors: 3, brick: "brick_b", ground: "awning", tank: 0 }],
    [1, -10.6, { width: 8, floors: 3, brick: "brick_a", ground: "shutter", escape: 1 }],
    [1, -2.2, { width: 8, floors: 3, brick: "brick_c", ground: "shutter", escape: 1 }],
  ];
  sides.forEach(([side, z, b], i) => {
    const origin: Vec3 = [side * 16.2, 0, z];
    building(part(`side_${i}`, `Side Block ${i + 1}`, "city", { position: origin, rotation: [0, -side * 90, 0] }), b, origin, -side * 90);
  });
  // Never in view: a sloped roofline off to the right that lays one long band of
  // evening shadow across the court. Its size keeps it inside the view test.
  put("city", "box", "brick_a", [17.4, 5.5, 5], [0.4, 3, 30], [-7, 0, 0], true);

  // The rest of the city, pale in the haze.
  group("skyline", "Skyline", { parent: "level_centre" });
  for (let x = -52; x < 52; ) {
    const width = Math.round(r.range(4, 9));
    const height = Math.round(r.range(9, 22));
    const z = -48 - Math.round(r.range(0, 14));
    const mat = r.next() < 0.5 ? "far_a" : "far_b";
    put("skyline", "box", mat, [x + width / 2, height / 2, z], [width - 0.5, height, 3]);
    put("skyline", "box", mat, [x + width / 2 + Math.round(r.range(-1, 1)), height + 0.5, z], [width * 0.4, 1, 2]);
    // Floors of windows as broken bands, which is all the haze leaves of them.
    for (let y = 9; y < height - 1; y += 3) put("skyline", "box", "far_glass", [x + width / 2, y, z + 1.52], [width - 1.5, 0.9, 0.02]);
    x += width;
  }

  // Wires strung between the blocks.
  for (const [ax, ay, bx, by, z] of [
    [-24, 9.4, -6, 8.4, -23.6],
    [-9, 7.9, 10, 7.2, -23.2],
    [3, 9.1, 24, 8.8, -23.4],
    [-20, 6.6, 2, 6.9, -22.8],
  ] as const) {
    const point = (t: number): Vec3 => [ax + (bx - ax) * t, ay + (by - ay) * t - 1.8 * t * (1 - t), z];
    for (let i = 0; i < 4; i++) bar("city", "cable", point(i / 4), point((i + 1) / 4), 0.018);
  }
}

function street() {
  group("props", "Street Furniture", { parent: "level_centre" });
  const r = rng(9);
  const pavement = -COURT.fenceZ - 0.16;
  put("props", "box", "concrete", [0, 0.02, (pavement - 25) / 2], [44, 0.04, pavement + 25]);
  for (const s of [-1, 1]) put("props", "box", "concrete", [s * 13, 0.02, -8], [6.6, 0.04, 34]);
  for (let x = -21; x <= 21; x += 1.8) put("props", "box", "concrete_dark", [x, 0.043, (pavement - 25) / 2], [0.035, 0.002, pavement + 25]);

  // A parked scooter, nose to the right.
  const sx = 3.9;
  const sz = -18.5;
  const s = (x: number, y: number, z = 0): Vec3 => [sx + x, y, sz + z];
  for (const x of [-0.62, 0.66]) {
    put("props", "drum", "tyre", s(x, 0.3), [0.62, 0.14, 0.62], [90, 0, 0], true);
    peg("props", "galv", s(x, 0.3), [0.24, 0.16, 0.24], [90, 0, 0]);
  }
  put("props", "soft", "scooter", s(-0.52, 0.6), [0.86, 0.46, 0.42], [0, 0, 5], true);
  put("props", "soft", "scooter", s(0.02, 0.34), [0.6, 0.12, 0.34], undefined, true);
  put("props", "soft", "scooter", s(0.4, 0.68), [0.2, 0.86, 0.42], [0, 0, 12], true);
  put("props", "soft", "scooter", s(0.66, 0.6), [0.46, 0.16, 0.24], [0, 0, -14]);
  put("props", "soft", "seat", s(-0.48, 0.9), [0.72, 0.14, 0.34], [0, 0, 3], true);
  bar("props", "galv", s(0.35, 0.95), s(0.25, 1.24), 0.06);
  peg("props", "iron", s(0.24, 1.25), [0.055, 0.66, 0.055], [90, 0, 0]);
  ovoid("props", "scooter", s(0.29, 1.19), [0.24, 0.22, 0.26]);
  ovoid("props", "glass_lit", s(0.39, 1.19), [0.08, 0.14, 0.14]);
  ovoid("props", "hydrant", s(-0.97, 0.62), [0.08, 0.12, 0.16]);

  // A slatted bench against the shop fronts.
  const bx = -2.6;
  const bz = -19.6;
  for (let k = 0; k < 3; k++) {
    put("props", "box", "wood", [bx, 0.52, bz - 0.16 + k * 0.17], [2.1, 0.055, 0.14], undefined, true);
    put("props", "box", "wood", [bx, 0.74 + k * 0.17, bz - 0.3], [2.1, 0.13, 0.05], [-8, 0, 0], true);
  }
  for (const dx of [-0.92, 0.92]) {
    put("props", "box", "iron", [bx + dx, 0.26, bz - 0.14], [0.08, 0.52, 0.08]);
    put("props", "box", "iron", [bx + dx, 0.26, bz + 0.18], [0.08, 0.52, 0.08]);
    put("props", "box", "iron", [bx + dx, 0.74, bz - 0.33], [0.07, 0.72, 0.06], [-8, 0, 0]);
    put("props", "box", "iron", [bx + dx, 0.68, bz], [0.07, 0.05, 0.5]);
  }

  // Bins, a mailbox, a hydrant, crates and bags.
  const bin = (x: number, z: number, mat: string, tall: number) => {
    peg("props", mat, [x, tall / 2, z], [0.6, tall, 0.6], undefined, true);
    for (const h of [0.25, 0.5, 0.75]) peg("props", mat, [x, tall * h, z], [0.64, 0.035, 0.64]);
    peg("props", mat, [x, tall + 0.05, z], [0.68, 0.1, 0.68]);
    ovoid("props", "iron", [x, tall + 0.14, z], [0.16, 0.1, 0.16]);
  };
  bin(-8.3, -18.3, "bin", 0.96);
  bin(-7.5, -18.9, "bin_green", 1.05);
  bin(8.6, -19.4, "bin", 0.9);
  put("props", "box", "post_blue", [1.1, 0.7, -20.6], [0.62, 0.92, 0.5]);
  peg("props", "post_blue", [1.1, 1.16, -20.6], [0.62, 0.5, 0.62], [90, 0, 0]);
  for (const dx of [-0.24, 0.24]) put("props", "box", "iron", [1.1 + dx, 0.13, -20.6], [0.08, 0.26, 0.4]);
  peg("props", "hydrant", [6.4, 0.34, -18.6], [0.3, 0.6, 0.3]);
  ovoid("props", "hydrant", [6.4, 0.66, -18.6], [0.32, 0.26, 0.32]);
  peg("props", "hydrant", [6.4, 0.46, -18.6], [0.13, 0.48, 0.13], [0, 0, 90]);
  for (const [x, y, z, a] of [[-6.2, 0.2, -18.4, 8], [-6.16, 0.6, -18.4, -6], [-5.7, 0.2, -19.1, 30], [10.4, 0.2, -18.8, 12]] as const) {
    put("props", "box", "crate", [x, y, z], [0.52, 0.38, 0.42], [0, a, 0], true);
    put("props", "box", "trim", [x, y, z + 0.215], [0.44, 0.06, 0.01], [0, a, 0]);
  }
  for (let i = 0; i < 6; i++) ovoid("props", "iron", [r.range(-9.3, -8.9) - (i % 3) * 0.5, 0.22, r.range(-20.2, -19.4)], [r.range(0.48, 0.64), r.range(0.4, 0.56), r.range(0.44, 0.6)]);

  // A bicycle leaning by the gate.
  const cx = -4.9;
  const cz = -18.0;
  const c = (x: number, y: number): Vec3 => [cx + x, y, cz];
  for (const x of [-0.52, 0.52]) {
    put("props", "rim", "tyre", c(x, 0.36), [1, 1, 1], [90, 0, 0]);
    for (let a = 0; a < 180; a += 30) put("props", "box", "galv", c(x, 0.36), [0.66, 0.008, 0.008], [0, 0, a]);
  }
  for (const [a, b] of [
    [c(-0.52, 0.36), c(-0.06, 0.36)], [c(-0.06, 0.36), c(-0.22, 0.86)], [c(-0.52, 0.36), c(-0.2, 0.8)],
    [c(-0.2, 0.8), c(0.34, 0.82)], [c(-0.06, 0.36), c(0.34, 0.8)], [c(0.52, 0.36), c(0.3, 0.96)],
  ] as const) bar("props", "hydrant", a, b, 0.035);
  put("props", "soft", "seat", c(-0.23, 0.9), [0.24, 0.06, 0.1]);
  bar("props", "iron", c(0.3, 0.96), c(0.16, 1.0), 0.04);

  // Trees showing between the blocks: one crown of leaves, turned and scaled.
  const crown = Array.from({ length: 34 }, () => {
    const a = r.range(0, 360);
    const p = yawVec([0, 0, r.range(0, 1.35)], a);
    const q = r.range(0.5, 1.05);
    const s = snap(q, 0.15);
    return { at: [snap(p[0], 0.1), snap(r.range(-1.1, 1), 0.1), snap(p[2] * 0.7, 0.1)] as Vec3, size: [s, snap(s * 0.8, 0.05), s] as Vec3 };
  });
  ([[-19.4, -21.6, 4.2, 0], [4.6, -22.6, 3.4, 40], [19.6, -21.2, 4.6, -30], [-12.4, -22.4, 3, 15]] as const).forEach(([x, z, h, yaw], i) => {
    const tree = part(`tree_${i}`, `Tree ${i + 1}`, "props", { position: [x, h, z], rotation: [0, yaw, 0] });
    peg("props", "trunk", [x, h * 0.4, z], [0.24, h * 0.8, 0.24]);
    for (const c of crown) ovoid(tree, c.at[0] > 0.3 ? "leaf_lit" : "leaf", c.at, c.size);
  });

  // Lamps at the far corners.
  for (const side of [-1, 1]) {
    const x = side * 10.2;
    peg("props", "iron", [x, 2.6, -15.4], [0.16, 5.2, 0.16]);
    put("props", "box", "iron", [x - side * 0.42, 5.18, -15.4], [0.9, 0.08, 0.08]);
    put("props", "box", "bulb", [x - side * 0.85, 5.08, -15.4], [0.46, 0.14, 0.3]);
  }

  // Courtside: your bench, bag and a basket of spares.
  for (let k = 0; k < 3; k++) {
    put("props", "box", "wood", [-7.6 + k * 0.16, 0.47, 2.2], [0.13, 0.055, 2.0], undefined, true);
    put("props", "box", "wood", [-7.86, 0.68 + k * 0.17, 2.2], [0.05, 0.13, 2.0], [0, 0, 8], true);
  }
  for (const z of [1.35, 3.05]) put("props", "box", "iron", [-7.45, 0.23, z], [0.44, 0.46, 0.07], undefined, true);
  put("props", "soft", "towel", [-7.45, 0.53, 2.8], [0.36, 0.08, 0.44], [0, 14, 0]);
  put("props", "soft", "bag", [-7.3, 0.18, 4.2], [0.38, 0.36, 0.95], [0, 14, 0], true);
  put("props", "box", "towel", [-7.3, 0.37, 4.2], [0.08, 0.02, 0.96], [0, 14, 0]);
  peg("props", "bin", [7.6, 0.25, 4.4], [0.6, 0.5, 0.6], undefined, true);
  for (let i = 0; i < 9; i++) ovoid("props", "ball", [7.6 + r.range(-0.2, 0.2), 0.53 + r.range(0, 0.08), 4.4 + r.range(-0.2, 0.2)], [0.13, 0.13, 0.13]);
}

function athletes() {
  const ids = [...athleteNodes("near"), ...athleteNodes("far")];
  const pose = new Pose(ids);
  for (const side of ["near", "far"] as Side[]) {
    const [x, z] = side === "near" ? servingSpot("near", true) : receivingSpot("near", true);
    const rig = new AthleteRig(side);
    const yaw = side === "near" ? 180 : 0;
    const hand = yawVec([0.16, 1.02, 0.44], yaw);
    const frame = {
      x,
      z,
      yaw,
      velocity: [0, 0] as [number, number],
      stroke: null,
      hop: 9,
      holding: false,
      tossing: false,
      relaxed: true,
      look: [x + hand[0], 1, z + hand[2]] as Vec3,
      time: 0,
    };
    rig.step(0, frame);
    rig.pose(pose, frame);
    const root = athleteId(side);
    // Every frame of play reposes these, so the scene only needs them roughly right.
    const rest = (id: string) => {
      const t = pose.get(id)!;
      return { position: t.position && round(t.position, 1000), rotation: t.rotation && round(t.rotation, 10), ...(t.scale !== undefined && { scale: t.scale }) };
    };
    const placed = rest(root);
    group(root, PLAYERS[side].name, {
      ...placed,
      components:
        side === "near"
          ? { controller: { type: "player", params: { speed: 5, acceleration: 24, reach: 1.38 } }, script: { file: "game.ts" } }
          : { controller: { type: "opponent", params: { speed_scale: 1 } }, script: { file: "ai.ts" } },
    });
    /**
     * Copies of one shape and material on one joint share a node, and a joint
     * with no shape of its own draws the first of those itself, which keeps the
     * object count down.
     */
    const attach = (id: string, label: string, part: PartSpec, parent: string, transform: { position?: Vec3; rotation?: Vec3; scale?: Vec3 }) => {
      const alike = new Map<string, PartSpec[]>();
      for (const child of part.children ?? []) {
        const key = child.geometry && !child.children && !child.instances ? JSON.stringify([child.geometry, child.material, child.cast]) : child.part;
        alike.set(key, [...(alike.get(key) ?? []), child]);
      }
      const children = [...alike.values()];
      const own = part.geometry ? -1 : children.findIndex(([first]) => first!.geometry && !first!.children && !first!.instances);
      const drawn = own < 0 ? undefined : children.splice(own, 1)[0]!;
      const look = drawn?.[0] ?? part;
      const instances = drawn ? drawn.map((p) => at(p.position, p.rotation, p.scale)) : part.instances;
      const name = `${PLAYERS[side].name} ${label}`;
      const { position, rotation, scale } = transform;
      const extra = { parent, ...(position && { position }), ...(rotation && { rotation }), ...(scale && { scale }), ...(instances && { instances }), ...(look.cast === false && { cast: false }) };
      if (look.geometry) mesh(id, name, look.geometry as Geometry, look.material!, extra);
      else group(id, name, extra);
      children.forEach(([first, ...rest], n) => {
        const child = rest.length ? { ...first!, position: undefined, rotation: undefined, scale: undefined, instances: [first!, ...rest].map((p) => at(p.position, p.rotation, p.scale)) } : first!;
        attach(`${id}_${n}`, `${label} ${first!.part}`.replaceAll("_", " "), child, id, rest.length ? {} : first!);
      });
    };
    for (const part of athleteParts(side)) {
      const id = `${side}_${part.part}`;
      attach(id, part.part.replaceAll("_", " "), part, root, rest(id));
    }
  }
}

function ball() {
  group("rally", "Ball");
  const server = servingSpot("near", true);
  const hand = yawVec([0.16, 1.02, 0.44], 180);
  const home: Vec3 = [server[0] + hand[0], hand[1], server[1] + hand[2]];
  mesh("ball", "Ball", { type: "sphere", radius: 0.0335 }, "ball", {
    parent: "rally",
    position: home,
    scale: [2.75, 2.75, 2.75],
    components: { rigid_body: { type: "dynamic", mass: 0.058, restitution: 0.75 }, collider: { shape: "sphere", size: [0.067, 0.067, 0.067] }, script: { file: "physics.ts" } },
  });
  mesh("ball_shadow", "Ball Shadow", { type: "cylinder", radius: 0.14, height: 0.004 }, "ball_shadow", { parent: "rally", position: [home[0], 0.012, home[2]], cast: false });
  for (let i = 0; i < 6; i++) {
    mesh(`trail_${i}`, `Trail ${i + 1}`, { type: "cylinder", radius: 0.048, height: 1.036 }, "trail", { parent: "rally", position: [0, -2, 0], cast: false });
  }
  mesh("landing_ring", "Landing Mark", { type: "torus", radius: 0.3, tube: 0.022 }, "ring", { parent: "rally", position: [0, -2, 0], cast: false });
}

function lighting() {
  const light = (id: string, name: string, position: Vec3, props: SceneObject["light"]) => add(id, name, "light", { position }, { light: props });
  // A low sun over the right-hand blocks, cool sky from the left, warm bounce.
  light("softbox_key", "Evening Sun", [15, 8, 6], { kind: "directional", intensity: 2.05, kelvin: 3600, color: "#ffcc9c", target: [0, 0, 0] });
  light("sky_fill", "Sky Fill", [-10, 12, -2], { kind: "directional", intensity: 0.34, kelvin: 9000, color: "#b4c2ee", target: [0, 0, 0] });
  light("front_fill", "Bounce Fill", [-4, 5, 18], { kind: "directional", intensity: 0.22, kelvin: 4500, color: "#ffdcc0", target: [0, 0.8, 0] });
  light("lamp_far_l", "Lamp Far Left", [-9.3, 4.9, -15.4], { kind: "point", intensity: 0.14, kelvin: 2900, color: "#ffb866", target: [-4, 0, -9] });
  light("lamp_far_r", "Lamp Far Right", [9.3, 4.9, -15.4], { kind: "point", intensity: 0.14, kelvin: 2900, color: "#ffb866", target: [4, 0, -9] });
  light("festoon_glow_l", "Festoon Glow Left", [-6, 3.1, -16.4], { kind: "point", intensity: 0.06, kelvin: 2600, color: "#ffac55", target: [-6, 0, -14] });
  light("festoon_glow_r", "Festoon Glow Right", [6, 3.1, -16.4], { kind: "point", intensity: 0.06, kelvin: 2600, color: "#ffac55", target: [6, 0, -14] });
  add("camera_play", "Play Camera", "camera", { position: [2.1, 2.6, 20.5] }, { camera: { focal_mm: 40.6, aperture: 8, iso: 200, target: [-0.15, 0.72, 0], near: 0.5, far: 220 } });
}

export function build(scripts: Record<string, string>) {
  seed = seedBuilder();
  batches.clear();
  frames.clear();
  materialIds.clear();
  palette();
  group("level_centre", "Centre Court", { components: { level: { order: 1 } } });
  court();
  net();
  fence();
  strings();
  city();
  street();
  flush();
  athletes();
  ball();
  lighting();
  return seed.file({
    id: SEED_ID,
    name: "Street Tennis",
    scripts,
    order: SCRIPT_FILES,
    activeCamera: "camera_play",
    post: { ao: 0, ao_enabled: false, exposure_ev: 0.52, tonemap: "agx" },
    environment: {
      intensity: 1,
      rotation: 0,
      cyclorama_color: "#d3a58a",
      sky: { zenith: "#c7876a", horizon: "#ffbc70", ground: "#655c58" },
      haze: { color: "#d6bcad", density: 0.006 },
    },
  });
}
