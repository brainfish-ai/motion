// Builds the `kart-arena` seed: two circuits with their scenery, four karts on
// the grid and the pools of effects. The road comes from the game's own track
// maths, so the checkpoints placed here draw the same road Play shows.
//
//   node scripts/generate-seed.mjs kart-arena

import { rng, type Rng, type Vec3 } from "@motion-sdk/game";

import { PLAYER, RIVALS } from "../../crates/studio-db/seeds/kart-arena/config.ts";
import {
  Circuit,
  CIRCUITS,
  GANTRY_HEIGHT,
  KART_RIG,
  pieceId,
  POOLS,
  ROAD_LAYERS,
  roadPieces,
  type CircuitPlan,
  type RoadPieces,
} from "../../crates/studio-db/seeds/kart-arena/track.ts";
import type { Geometry, Material, MeshInstance, SceneObject } from "../../src/engine/types.ts";
import { at, box, glow, seedBuilder, vec } from "../seed-builder.ts";

export const SEED_ID = "kart-arena";
export const SCRIPT_FILES = ["game.ts", "config.ts", "track.ts", "ui.ts"] as const;

const DEG = 180 / Math.PI;

let seed = seedBuilder();
const material: ReturnType<typeof seedBuilder>["material"] = (...args) => seed.material(...args);
const mesh: ReturnType<typeof seedBuilder>["mesh"] = (...args) => seed.mesh(...args);
const group: ReturnType<typeof seedBuilder>["group"] = (...args) => seed.group(...args);
const add: ReturnType<typeof seedBuilder>["add"] = (...args) => seed.add(...args);

const cylinder = (radius: number, height: number): Geometry => ({ type: "cylinder", radius, height });
const cone = (radius: number, height: number): Geometry => ({ type: "cone", radius, height });
const ball = (radius: number): Geometry => ({ type: "sphere", radius });
// Small primitives get few sides, so scenery is scaled up from tiny ones.
const TINY = 0.09;

const CONFETTI = ["#ffd23f", "#ff5747", "#19c6d6", "#9a6bff"];
const CROWD = ["#ff5747", "#ffd23f", "#19c6d6", "#f4efe2", "#9a6bff"];

function palette() {
  const paint = (id: string, name: string, color: string, roughness = 0.75, extra: Partial<Material> = {}) => material(id, name, color, { roughness, ...extra });
  paint("grass", "Meadow Grass", "#63a83f", 0.95);
  paint("grass_dark", "Deep Grass", "#4e9036", 0.95);
  paint("sand", "Canyon Sand", "#d99a5b", 0.95);
  paint("sand_dark", "Dry Gravel", "#c07f46", 0.95);
  paint("asphalt", "Asphalt", "#4a4d59", 0.9);
  paint("asphalt_warm", "Dusty Asphalt", "#57494a", 0.9);
  paint("kerb_red", "Kerb Red", "#e8453c", 0.6);
  paint("kerb_white", "Kerb White", "#f4f1e8", 0.6);
  paint("kerb_gold", "Kerb Gold", "#f6b73c", 0.6);
  paint("line", "Line Paint", "#e9e6da", 0.7);
  paint("ink", "Check Black", "#1b1c22", 0.6);
  paint("post", "Gate Post", "#30343f", 0.45, { metallic: 0.5 });
  paint("banner", "Gantry Blue", "#2457d6", 0.55);
  paint("flag_meadow", "Flag Gold", "#ffd23f", 0.6);
  paint("flag_canyon", "Flag Teal", "#22c3c9", 0.6);
  paint("pad", "Boost Pad", "#1c2033", 0.5);
  paint("chevron", "Boost Chevron", "#ffd23f", 0.4, glow("#ffb300", 1.6));
  paint("barrier_red", "Barrier Red", "#e8453c", 0.5);
  paint("barrier_white", "Barrier White", "#f4f1e8", 0.5);
  paint("tyre", "Tyre Rubber", "#23242b", 0.92);
  paint("hay", "Hay Bale", "#e6bf55", 0.95);
  paint("hay_band", "Bale Twine", "#9a6a2f", 0.9);
  paint("cone", "Cone Orange", "#ff7a1a", 0.55);
  paint("trunk", "Tree Trunk", "#7a5234", 0.95);
  paint("leaf_a", "Leaf Green", "#3f8f3a", 0.9);
  paint("leaf_b", "Leaf Lime", "#7dbb45", 0.9);
  paint("leaf_c", "Pine Green", "#2f6e4a", 0.9);
  paint("blossom", "Blossom", "#f59bb5", 0.9);
  paint("water", "Pond Water", "#3aa9e0", 0.15, { metallic: 0.2 });
  paint("shore", "Pond Shore", "#e4d39a", 0.95);
  paint("concrete", "Stand Concrete", "#b9b4ab", 0.9);
  paint("roof", "Stand Roof", "#e8453c", 0.55);
  CROWD.forEach((color, i) => paint(`crowd_${i}`, `Crowd ${i + 1}`, color, 0.85));
  paint("skin", "Skin", "#d89a72", 0.7);
  paint("cloud", "Cloud", "#ffffff", 1, glow("#dfeaff", 0.28));
  paint("hill", "Far Hill", "#6fae68", 1);
  paint("mesa_a", "Red Rock", "#b9573a", 0.95);
  paint("mesa_b", "Banded Rock", "#d3794a", 0.95);
  paint("mesa_c", "Cap Rock", "#8f4434", 0.95);
  paint("cactus", "Cactus", "#3f8c52", 0.85);
  paint("balloon_a", "Balloon Coral", "#ff6a55", 0.4);
  paint("balloon_b", "Balloon Gold", "#ffd23f", 0.4);

  for (const k of [PLAYER, ...RIVALS]) paint(`body_${k.id}`, `${k.name} Paint`, k.color, 0.32, { metallic: 0.15, clearcoat: 0.6, clearcoat_roughness: 0.2 });
  paint("trim", "Kart Trim", "#f6f3ea", 0.4);
  paint("chassis", "Kart Chassis", "#262a34", 0.45, { metallic: 0.5 });
  paint("rubber", "Kart Tyre", "#17181d", 0.85);
  paint("hub", "Wheel Hub", "#d9dde6", 0.25, { metallic: 0.85 });
  paint("visor", "Visor", "#10131c", 0.08, { metallic: 0.6 });

  paint("flame", "Boost Flame", "#ffb02e", 1, { unlit: true });
  paint("dust", "Dust Grit", "#c9ad7f", 1);
  paint("spark_blue", "Blue Spark", "#5fd8ff", 1, { unlit: true });
  paint("spark_orange", "Orange Spark", "#ff9d2e", 1, { unlit: true });
  paint("streak", "Speed Line", "#ffffff", 1, { unlit: true, opacity: 0.4 });
  paint("lamp_red", "Start Lamp Red", "#ff3b30", 0.4, glow("#ff2018", 2.4));
  paint("lamp_green", "Start Lamp Green", "#37e06a", 0.4, glow("#18d050", 2.4));
  CONFETTI.forEach((color, i) => paint(`confetti_${i}`, `Confetti ${i + 1}`, color, 1, { unlit: true }));
}

// Circuits -------------------------------------------------------------------

interface Place {
  plan: CircuitPlan;
  circuit: Circuit;
  /** World to level-local. */
  local: (x: number, y: number, z: number) => Vec3;
  /** Metres from the nearest edge of the road. */
  clear: (x: number, z: number) => number;
}

function place(plan: CircuitPlan): Place {
  const [ox, oz] = plan.origin;
  const circuit = new Circuit(
    plan.points.map(([x, z]) => ({ x: x + ox, z: z + oz, width: plan.width })),
    plan.pieces,
  );
  return {
    plan,
    circuit,
    local: (x, y, z) => [x - ox, y, z - oz],
    clear: (x, z) => Math.min(...circuit.samples.map((s) => Math.hypot(s.x - x - ox, s.z - z - oz) - s.half)),
  };
}

function road(p: Place, asphalt: string, kerbs: [string, string]) {
  const id = `${p.plan.id}_road`;
  group(id, "Road", { parent: p.plan.id }).locked = true;
  const pieces = roadPieces(p.circuit);
  const names: Record<keyof RoadPieces, string> = { road: "Road", left: "Left kerb", right: "Right kerb", dash: "Centre dash" };
  for (const kind of ["road", "left", "right", "dash"] as const) {
    pieces[kind].forEach((piece, i) => {
      const layer = ROAD_LAYERS[kind];
      const paint = kind === "road" ? asphalt : kind === "dash" ? "line" : kerbs[i % 2]!;
      mesh(pieceId(p.plan.id, kind, i), `${names[kind]} ${i + 1}`, box([1, 1, 1]), paint, {
        parent: id,
        position: p.local(piece.x, layer.y, piece.z),
        rotation: [0, piece.yaw, 0],
        scale: [piece.width, layer.height, piece.length],
        cast: false,
      });
    });
  }
}

/** Checkpoints in driving order; moving one bends the road in Play. */
function checkpoints(p: Place, flag: string) {
  const { plan, circuit } = p;
  plan.points.forEach(([px, pz], i) => {
    const x = px + plan.origin[0];
    const z = pz + plan.origin[1];
    const near = circuit.locate(x, z);
    const sample = circuit.sample(near.s);
    const id = `${plan.id}_cp_${String(i).padStart(2, "0")}`;
    group(id, i === 0 ? "Start and finish" : `Checkpoint ${i}`, {
      parent: plan.id,
      position: p.local(x, 0, z),
      rotation: [0, Math.atan2(sample.tx, sample.tz) * DEG, 0],
      components: { controller: { type: "checkpoint", params: { order: i, width: plan.width } }, script: { file: "track.ts" } },
    });
    if (i === 0) return startGate(id, plan.width / 2);
    // Every other gate flies flags, so the course reads without becoming a fence.
    if (i % 2) return;
    const side = plan.width / 2 + 1.35;
    mesh(`${id}_poles`, "Flag poles", cylinder(0.06, 2.2), "post", { parent: id, instances: [at([-side, 1.1, 0]), at([side, 1.1, 0])] });
    mesh(`${id}_flags`, "Flags", box([0.62, 0.4, 0.05]), flag, { parent: id, instances: [at([-side + 0.34, 1.95, 0]), at([side - 0.34, 1.95, 0])] });
  });
}

function startGate(parent: string, half: number) {
  const side = half + 1.2;
  const id = parent.split("_")[0]!;
  mesh(`${id}_gantry_legs`, "Gantry legs", box([0.45, GANTRY_HEIGHT, 0.45], 0.12), "post", {
    parent,
    instances: [at([-side, GANTRY_HEIGHT / 2, 0]), at([side, GANTRY_HEIGHT / 2, 0])],
  });
  mesh(`${id}_gantry_beam`, "Gantry beam", box([side * 2 + 0.6, 0.75, 0.5], 0.14), "banner", { parent, position: [0, GANTRY_HEIGHT + 0.02, 0] });
  const black: MeshInstance[] = [];
  const white: MeshInstance[] = [];
  const cell = (half * 2) / 16;
  for (let i = 0; i < 16; i++) {
    for (let row = 0; row < 2; row++) {
      ((i + row) % 2 ? black : white).push(at([-half + cell * (i + 0.5), 0.022, (row - 0.5) * cell]));
    }
  }
  const trim: MeshInstance[] = [];
  const dark: MeshInstance[] = [];
  for (let i = 0; i < 20; i++) {
    for (let row = 0; row < 2; row++) {
      ((i + row) % 2 ? dark : trim).push(at([-side + 0.31 + i * ((side * 2 - 0.62) / 19), GANTRY_HEIGHT + 0.54 + row * 0.24, 0]));
    }
  }
  mesh(`${id}_line_black`, "Start line dark", box([cell, 0.012, cell]), "ink", { parent, instances: black, cast: false });
  mesh(`${id}_line_white`, "Start line light", box([cell, 0.012, cell]), "kerb_white", { parent, instances: white, cast: false });
  mesh(`${id}_check_black`, "Banner checks dark", box([(side * 2) / 20, 0.24, 0.16]), "ink", { parent, instances: dark, cast: false });
  mesh(`${id}_check_white`, "Banner checks light", box([(side * 2) / 20, 0.24, 0.16]), "kerb_white", { parent, instances: trim, cast: false });
  mesh(`${id}_lamp_panel`, "Lamp panel", box([2.6, 0.5, 0.12], 0.05), "ink", { parent, position: [0, GANTRY_HEIGHT - 0.55, -0.2] });
}

/** A pad `along` metres round the lap and `lat` metres right of the middle. */
function boostPad(p: Place, n: number, along: number, lat: number) {
  const spot = p.circuit.point(along, lat);
  const id = `${p.plan.id}_pad_${n}`;
  group(id, `Boost pad ${n}`, {
    parent: p.plan.id,
    position: p.local(spot.x, 0, spot.z),
    rotation: [0, spot.yaw * DEG, 0],
    components: { controller: { type: "boost_pad", params: { boost: 1 } }, collider: { shape: "box", size: [2.6, 0.2, 2.6] }, script: { file: "track.ts" } },
  });
  mesh(`${id}_base`, "Pad", box([2.6, 0.02, 2.6]), "pad", { parent: id, position: [0, 0.028, 0], cast: false });
  const arms: MeshInstance[] = [];
  for (const z of [-0.75, 0.05, 0.85]) {
    for (const s of [-1, 1]) arms.push(at([s * 0.44, 0.045, z - 0.18], [0, s * 34, 0]));
  }
  mesh(`${id}_arrows`, "Pad chevrons", box([1.06, 0.02, 0.26]), "chevron", { parent: id, instances: arms, cast: false });
}

const solid = (size: Vec3) => ({ rigid_body: { type: "static" as const }, collider: { shape: "box" as const, size }, script: { file: "track.ts" } });

/** A run of red and white blocks along the road. */
function barrier(p: Place, n: number, along: number, lat: number) {
  const spot = p.circuit.point(along, lat);
  const id = `${p.plan.id}_barrier_${n}`;
  group(id, `Barrier ${n}`, { parent: p.plan.id, position: p.local(spot.x, 0, spot.z), rotation: [0, spot.yaw * DEG, 0], components: solid([0.6, 0.75, 3.2]) });
  const block = box([0.6, 0.7, 0.78], 0.12);
  mesh(`${id}_red`, "Red blocks", block, "barrier_red", { parent: id, instances: [at([0, 0.36, -1.2]), at([0, 0.36, 0.4])] });
  mesh(`${id}_white`, "White blocks", block, "barrier_white", { parent: id, instances: [at([0, 0.36, -0.4]), at([0, 0.36, 1.2])] });
}

function tyres(p: Place, n: number, along: number, lat: number) {
  const spot = p.circuit.point(along, lat);
  const id = `${p.plan.id}_tyres_${n}`;
  group(id, `Tyre stack ${n}`, { parent: p.plan.id, position: p.local(spot.x, 0, spot.z), components: solid([0.9, 0.9, 0.9]) });
  const disc = cylinder(0.46, 0.27);
  mesh(`${id}_rubber`, "Tyres", disc, "tyre", { parent: id, instances: [at([0, 0.15, 0]), at([0, 0.73, 0])] });
  mesh(`${id}_paint`, "Painted tyre", disc, "barrier_white", { parent: id, position: [0, 0.44, 0] });
}

function hayBale(p: Place, n: number, along: number, lat: number) {
  const spot = p.circuit.point(along, lat);
  const id = `${p.plan.id}_hay_${n}`;
  group(id, `Hay bale ${n}`, { parent: p.plan.id, position: p.local(spot.x, 0, spot.z), rotation: [0, spot.yaw * DEG, 0], components: solid([1.3, 0.8, 0.8]) });
  mesh(`${id}_bale`, "Bale", box([1.3, 0.72, 0.8], 0.14), "hay", { parent: id, position: [0, 0.38, 0] });
  mesh(`${id}_twine`, "Twine", box([0.07, 0.75, 0.83], 0.02), "hay_band", { parent: id, instances: [at([-0.33, 0.38, 0]), at([0.33, 0.38, 0])] });
}

/** Loose cones a kart can send flying. */
function cones(p: Place, spots: [number, number][]) {
  spots.forEach(([along, lat], i) => {
    const spot = p.circuit.point(along, lat);
    const id = `${p.plan.id}_cone_${i + 1}`;
    mesh(id, `Cone ${i + 1}`, cone(0.24, 0.66), "cone", {
      parent: p.plan.id,
      position: p.local(spot.x, 0.34, spot.z),
      components: { rigid_body: { type: "dynamic", mass: 3 }, collider: { shape: "sphere", size: [0.5, 0.5, 0.5] }, script: { file: "game.ts" } },
    });
    mesh(`${id}_foot`, "Cone foot", box([0.5, 0.06, 0.5], 0.02), "ink", { parent: id, position: [0, -0.31, 0] });
  });
}

// Scenery --------------------------------------------------------------------

/** Random places in a rectangle around the level, well clear of the road. */
function scatter(p: Place, r: Rng, count: number, halfX: number, halfZ: number, margin: number, apart: number, avoid: (x: number, z: number) => boolean = () => false) {
  const out: [number, number][] = [];
  for (let tries = 0; out.length < count && tries < count * 60; tries++) {
    const x = r.range(-halfX, halfX);
    const z = r.range(-halfZ, halfZ);
    if (avoid(x, z) || p.clear(x, z) < margin || out.some(([ax, az]) => Math.hypot(ax - x, az - z) < apart)) continue;
    out.push([x, z]);
  }
  return out;
}

function stand(parent: string, id: string, x: number, z: number, yaw: number, width: number, r: Rng) {
  const root = `${id}_stand`;
  group(root, "Grandstand", { parent, position: [x, 0, z], rotation: [0, yaw, 0] });
  const tiers: MeshInstance[] = [];
  const people: MeshInstance[][] = CROWD.map(() => []);
  const heads: MeshInstance[] = [];
  for (let row = 0; row < 4; row++) {
    const y = 0.35 + row * 0.55;
    tiers.push(at([0, y, -row * 1.0], undefined, [width, 0.7 + row * 0.0, 1.0]));
    for (let sx = -width / 2 + 0.5; sx < width / 2 - 0.3; sx += 0.72) {
      if (r.next() < 0.18) continue;
      const jx = sx + r.range(-0.1, 0.1);
      r.pick(people).push(at([jx, y + 0.62, -row * 1.0]));
      heads.push(at([jx, y + 1.04, -row * 1.0], [0, r.range(-20, 20), 0]));
    }
  }
  mesh(`${root}_tiers`, "Tiers", box([1, 1, 1]), "concrete", { parent: root, instances: tiers });
  people.forEach((list, i) => list.length && mesh(`${root}_crowd_${i}`, `Crowd ${i + 1}`, box([0.42, 0.55, 0.32]), `crowd_${i}`, { parent: root, instances: list, cast: false }));
  mesh(`${root}_heads`, "Heads", box([0.28, 0.28, 0.28]), "skin", { parent: root, instances: heads, cast: false });
  mesh(`${root}_posts`, "Roof posts", cylinder(0.08, 4.6), "post", {
    parent: root,
    instances: [-width / 2 + 0.2, 0, width / 2 - 0.2].map((px) => at([px, 2.3, -3.65])),
  });
  mesh(`${root}_roof`, "Roof", box([width + 0.8, 0.18, 3.6], 0.07), "roof", { parent: root, position: [0, 4.55, -2.5], rotation: [9, 0, 0] });
}

function clouds(parent: string, r: Rng) {
  const puffs: MeshInstance[] = [];
  for (let i = 0; i < 11; i++) {
    const angle = (i / 11) * Math.PI * 2 + r.range(-0.2, 0.2);
    const far = r.range(85, 125);
    const x = Math.sin(angle) * far;
    const z = Math.cos(angle) * far;
    const y = r.range(17, 30);
    for (let j = 0; j < 4; j++) {
      const s = r.range(28, 52) * (j === 0 ? 1.25 : 0.85);
      puffs.push(at([x + Math.cos(angle) * (j - 1.5) * 4.2, y + r.range(-0.5, 1), z - Math.sin(angle) * (j - 1.5) * 4.2], undefined, [s, s * 0.52, s * 0.8]));
    }
  }
  mesh(`${parent}_clouds`, "Clouds", ball(TINY), "cloud", { parent, instances: puffs, cast: false });
}

/** Bunting of balloons on the gantry side of the start. */
function balloons(p: Place, r: Rng) {
  const a: MeshInstance[] = [];
  const b: MeshInstance[] = [];
  const strings: MeshInstance[] = [];
  for (const side of [-1, 1]) {
    const spot = p.circuit.point(0, side * (p.plan.width / 2 + 2.6));
    const [x, , z] = p.local(spot.x, 0, spot.z);
    for (let i = 0; i < 5; i++) {
      const bx = x + r.range(-0.9, 0.9);
      const bz = z + r.range(-0.9, 0.9);
      const by = r.range(2.6, 4.4);
      (i % 2 ? a : b).push(at([bx, by, bz], undefined, [4, 4.8, 4]));
      strings.push(at([bx, by / 2, bz], undefined, [1, by, 1]));
    }
  }
  mesh(`${p.plan.id}_balloons_a`, "Coral balloons", ball(TINY), "balloon_a", { parent: p.plan.id, instances: a });
  mesh(`${p.plan.id}_balloons_b`, "Gold balloons", ball(TINY), "balloon_b", { parent: p.plan.id, instances: b });
  mesh(`${p.plan.id}_balloon_strings`, "Balloon strings", box([0.02, 1, 0.02]), "post", { parent: p.plan.id, instances: strings, cast: false });
}

function meadow() {
  const p = place(CIRCUITS[0]!);
  const r = rng(12);
  const id = p.plan.id;
  group(id, "Meadow Loop", { components: { level: { order: 1 } } });
  mesh(`${id}_ground`, "Meadow ground", box([300, 0.4, 260]), "grass", { parent: id, position: [0, -0.215, 0], cast: false });
  road(p, "asphalt", ["kerb_red", "kerb_white"]);
  checkpoints(p, "flag_meadow");

  const lap = p.circuit.length;
  boostPad(p, 1, 25, -1.6);
  boostPad(p, 2, lap * 0.45, 1.5);
  boostPad(p, 3, lap * 0.72, -1.2);
  const half = p.plan.width / 2;
  barrier(p, 1, 38, -(half + 1.5));
  barrier(p, 2, 43, -(half + 1.5));
  barrier(p, 3, lap * 0.56, half + 1.5);
  barrier(p, 4, lap * 0.84, -(half + 1.5));
  tyres(p, 1, 36, half + 1.2);
  tyres(p, 2, lap * 0.35, -(half + 1.1));
  tyres(p, 3, lap * 0.65, half + 1.1);
  hayBale(p, 1, lap * 0.3, half - 0.9);
  hayBale(p, 2, lap * 0.9, -(half - 0.9));
  cones(p, [
    [lap * 0.2, -half + 0.7],
    [lap * 0.2 + 2.2, -half + 1.3],
    [lap * 0.61, 0.4],
    [lap * 0.77, half - 0.7],
    [lap * 0.77 + 2.2, half - 1.4],
  ]);

  // The pond fills the middle of the loop.
  const pond = [at([1, 0, 8], undefined, [15, 1, 9]), at([9, 0, 5], undefined, [8, 1, 7]), at([-7, 0, 10], undefined, [8, 1, 6])];
  mesh(`${id}_shore`, "Pond shore", cylinder(1, 0.05), "shore", { parent: id, instances: pond.map((i) => at([i.position[0], 0.0, i.position[2]], undefined, [i.scale![0] * 1.14, 1, i.scale![2] * 1.14])), cast: false });
  mesh(`${id}_pond`, "Pond", cylinder(1, 0.07), "water", { parent: id, instances: pond, cast: false });
  const inPond = (x: number, z: number) => Math.hypot((x - 1) / 20, (z - 8) / 12) < 1;
  const inStand = (x: number, z: number) => Math.abs(x - 4) < 16 && z > 31 && z < 42;

  const patches = scatter(p, r, 46, 60, 52, 2.5, 5, inPond).map(([x, z]) => at([x, 0, z], [0, r.range(0, 180), 0], [r.range(1.4, 3.6), 1, r.range(1.2, 2.8)]));
  mesh(`${id}_patches`, "Grass patches", cylinder(1, 0.008), "grass_dark", { parent: id, instances: patches, cast: false });

  const trees = [...scatter(p, r, 70, 56, 46, 4.2, 4.4, (x, z) => inPond(x, z) || inStand(x, z)), ...scatter(p, r, 60, 88, 74, 24, 5.5)];
  const trunks: MeshInstance[] = [];
  const crowns: MeshInstance[][] = [[], [], []];
  const pines: MeshInstance[] = [];
  trees.forEach(([x, z], i) => {
    const s = r.range(0.8, 1.3);
    trunks.push(at([x, 0.7 * s, z], undefined, [2.4 * s, 1.4 * s, 2.4 * s]));
    if (i % 3 === 0) {
      pines.push(at([x, 2.0 * s, z], undefined, [15 * s, 2.2 * s, 15 * s]), at([x, 3.1 * s, z], undefined, [11 * s, 1.9 * s, 11 * s]));
    } else {
      const kind = i % 11 === 1 ? 2 : i % 2;
      const d = 14 * s;
      crowns[kind]!.push(at([x, 2.15 * s, z], undefined, [d, d * 0.92, d]), at([x + 0.5 * s, 2.75 * s, z + 0.2], undefined, [d * 0.62, d * 0.6, d * 0.62]));
    }
  });
  mesh(`${id}_trunks`, "Trunks", cylinder(TINY, 1), "trunk", { parent: id, instances: trunks });
  mesh(`${id}_crowns_a`, "Green crowns", ball(TINY), "leaf_a", { parent: id, instances: crowns[0]! });
  mesh(`${id}_crowns_b`, "Lime crowns", ball(TINY), "leaf_b", { parent: id, instances: crowns[1]! });
  mesh(`${id}_crowns_c`, "Blossom crowns", ball(TINY), "blossom", { parent: id, instances: crowns[2]! });
  mesh(`${id}_pines`, "Pines", cone(TINY, 1), "leaf_c", { parent: id, instances: pines });

  const flowers: MeshInstance[][] = [[], [], []];
  scatter(p, r, 150, 48, 40, 1.2, 1.2, inPond).forEach(([x, z], i) => flowers[i % 3]!.push(at([x, 0.09, z], [0, (i * 37) % 90, 0])));
  ["kerb_white", "flag_meadow", "blossom"].forEach((paint, i) => mesh(`${id}_flowers_${i}`, "Flowers", box([0.17, 0.16, 0.17]), paint, { parent: id, instances: flowers[i]!, cast: false }));

  const hills: MeshInstance[] = [];
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2;
    const w = r.range(230, 380);
    hills.push(at([Math.sin(angle) * 118, -1, Math.cos(angle) * 104], [0, angle * DEG, 0], [w, r.range(80, 150), w * 0.5]));
  }
  mesh(`${id}_hills`, "Far hills", ball(TINY), "hill", { parent: id, instances: hills, cast: false });
  stand(id, id, 4, p.plan.points[0]![1] + half + 4.2, 180, 24, r);
  balloons(p, r);
  clouds(id, r);
}

function canyon() {
  const p = place(CIRCUITS[1]!);
  const r = rng(27);
  const id = p.plan.id;
  const [ox, oz] = p.plan.origin;
  group(id, "Canyon Dash", { position: [ox, 0, oz], components: { level: { order: 2 } } });
  mesh(`${id}_ground`, "Canyon floor", box([300, 0.4, 260]), "sand", { parent: id, position: [0, -0.215, 0], cast: false });
  road(p, "asphalt_warm", ["kerb_gold", "kerb_white"]);
  checkpoints(p, "flag_canyon");

  const lap = p.circuit.length;
  const half = p.plan.width / 2;
  boostPad(p, 1, 27, 1.4);
  boostPad(p, 2, lap * 0.4, -1.3);
  boostPad(p, 3, lap * 0.66, 0);
  boostPad(p, 4, lap * 0.86, 1.2);
  barrier(p, 1, 40, -(half + 1.4));
  barrier(p, 2, 45, -(half + 1.4));
  barrier(p, 3, lap * 0.33, half + 1.4);
  barrier(p, 4, lap * 0.55, -(half + 1.4));
  barrier(p, 5, lap * 0.76, half + 1.4);
  tyres(p, 1, lap * 0.22, half + 1.1);
  tyres(p, 2, lap * 0.48, -(half + 1.1));
  tyres(p, 3, lap * 0.81, -(half + 1.1));
  hayBale(p, 1, lap * 0.18, -(half - 0.9));
  hayBale(p, 2, lap * 0.61, half - 0.9);
  hayBale(p, 3, lap * 0.93, -(half - 0.9));
  cones(p, [
    [lap * 0.29, half - 0.7],
    [lap * 0.29 + 2, half - 1.3],
    [lap * 0.52, 0],
    [lap * 0.72, -half + 0.7],
    [lap * 0.72 + 2, -half + 1.3],
  ]);

  const inStand = (x: number, z: number) => Math.abs(x - 4) < 13 && z > 31 && z < 42;
  const patches = scatter(p, r, 55, 60, 52, 2.5, 5).map(([x, z]) => at([x, 0, z], [0, r.range(0, 180), 0], [r.range(1.5, 4), 1, r.range(1, 2.4)]));
  mesh(`${id}_patches`, "Gravel patches", cylinder(1, 0.008), "sand_dark", { parent: id, instances: patches, cast: false });

  const base: MeshInstance[] = [];
  const bands: MeshInstance[] = [];
  const caps: MeshInstance[] = [];
  const mesas = [...scatter(p, r, 9, 54, 46, 7.5, 16, inStand), ...scatter(p, r, 22, 100, 86, 30, 15)];
  mesas.forEach(([x, z]) => {
    const w = r.range(3, 5.6);
    const h = r.range(3.5, 9);
    const yaw = r.range(0, 90);
    base.push(at([x, h * 0.3, z], [0, yaw, 0], [w, h * 0.6, w * 0.8]));
    bands.push(at([x, h * 0.72, z], [0, yaw + 12, 0], [w * 0.82, h * 0.24, w * 0.68]));
    caps.push(at([x, h * 0.92, z], [0, yaw - 7, 0], [w * 0.72, h * 0.16, w * 0.6]));
  });
  const block = cylinder(1, 1);
  mesh(`${id}_mesa_base`, "Mesa feet", block, "mesa_a", { parent: id, instances: base });
  mesh(`${id}_mesa_band`, "Mesa bands", block, "mesa_b", { parent: id, instances: bands });
  mesh(`${id}_mesa_cap`, "Mesa caps", block, "mesa_c", { parent: id, instances: caps });

  const spires = scatter(p, r, 40, 52, 44, 4, 5, inStand).map(([x, z]) => {
    const h = r.range(1.4, 4);
    return at([x, h / 2, z], [0, r.range(0, 90), r.range(-5, 5)], [r.range(9, 16), h, r.range(9, 16)]);
  });
  mesh(`${id}_spires`, "Rock spires", cone(TINY, 1), "mesa_b", { parent: id, instances: spires });

  const trunks: MeshInstance[] = [];
  const tips: MeshInstance[] = [];
  scatter(p, r, 44, 50, 42, 2.6, 4, inStand).forEach(([x, z]) => {
    const h = r.range(1.3, 2.6);
    const yaw = r.range(0, 360);
    const ax = Math.cos((yaw * Math.PI) / 180) * 0.45;
    const az = -Math.sin((yaw * Math.PI) / 180) * 0.45;
    trunks.push(at([x, h / 2, z], undefined, [2.4, h, 2.4]));
    tips.push(at([x, h + 0.09, z], undefined, [2.4, 0.18, 2.4]));
    trunks.push(at([x + ax * 0.6, h * 0.55, z + az * 0.6], [0, yaw, 90], [1.5, 0.5, 1.5]), at([x + ax, h * 0.72, z + az], undefined, [1.5, h * 0.4, 1.5]));
    tips.push(at([x + ax, h * 0.92 + 0.06, z + az], undefined, [1.5, 0.12, 1.5]));
  });
  mesh(`${id}_cacti`, "Cacti", cylinder(TINY, 1), "cactus", { parent: id, instances: trunks });
  mesh(`${id}_cactus_tips`, "Cactus tips", cone(TINY, 1), "cactus", { parent: id, instances: tips });

  const pebbles = scatter(p, r, 130, 50, 42, 1.2, 1.5).map(([x, z]) => at([x, 0.06, z], [0, r.range(0, 360), 0], [r.range(0.6, 1.7), r.range(0.5, 1), r.range(0.6, 1.5)]));
  mesh(`${id}_pebbles`, "Pebbles", box([0.2, 0.16, 0.2]), "mesa_c", { parent: id, instances: pebbles, cast: false });
  stand(id, id, 4, p.plan.points[0]![1] + half + 4.4, 180, 18, r);
  balloons(p, r);
  clouds(id, r);
}

// Karts, effects and lights --------------------------------------------------

function kart(driver: { id: string; name: string }, slot: number, heavy: boolean) {
  const p = place(CIRCUITS[0]!);
  const [back, side] = (
    [
      [-2.4, -1.8],
      [-3.6, 1.8],
      [-5.6, -1.8],
      [-6.8, 1.8],
    ] as const
  )[slot]!;
  const spot = p.circuit.point(back, side);
  const { id, name } = driver;
  const body = `body_${id}`;
  group(id, `${id === PLAYER.id ? "Your" : `${name}'s`} kart`, {
    position: [spot.x, KART_RIG.ride, spot.z],
    rotation: [0, spot.yaw * DEG, 0],
    components: {
      controller: { type: "kart", params: { topSpeed: 17, acceleration: heavy ? 10 : 11, grip: heavy ? 9 : 8, handling: 2.5 } },
      rigid_body: { type: "kinematic", mass: heavy ? 210 : 150 },
      collider: { shape: "sphere", size: [1.45, 1.45, 1.45] },
      script: { file: "game.ts" },
    },
  });
  const whose = id === PLAYER.id ? "Your" : `${name}'s`;
  const part = (key: string, label: string, geometry: Geometry, paint: string, position: Vec3, rotation?: Vec3, extra: Partial<Parameters<typeof mesh>[4]> = {}) =>
    mesh(`${id}_${key}`, `${whose} ${label}`, geometry, paint, { parent: id, position, rotation, ...extra });
  part("chassis", "chassis", box([0.94, 0.2, 1.5], 0.08), body, [0, 0.27, 0]);
  part("bumper", "bumper", box([1.08, 0.13, 0.22], 0.05), "chassis", [0, 0.2, 0.84]);
  part("nose", "nose", box([0.6, 0.17, 0.52], 0.08), body, [0, 0.42, 0.55], [6, 0, 0]);
  part("plate", "number plate", box([0.28, 0.02, 0.24]), "trim", [0, 0.52, 0.58], [6, 0, 0]);
  part("pods", "side pods", box([0.25, 0.23, 0.66], 0.09), "trim", [0, 0.31, -0.02], undefined, { instances: [at([-0.5, 0, 0]), at([0.5, 0, 0])] });
  part("engine", "engine", box([0.58, 0.28, 0.34], 0.07), "chassis", [0, 0.48, -0.6]);
  part("struts", "wing struts", box([0.07, 0.34, 0.12]), "chassis", [0, 0.68, -0.76], undefined, { instances: [at([-0.36, 0, 0]), at([0.36, 0, 0])] });
  part("wing", "rear wing", box([1.16, 0.08, 0.32], 0.035), body, [0, 0.86, -0.8], [-6, 0, 0]);
  part("wing_tips", "wing tips", box([0.07, 0.2, 0.36], 0.025), "trim", [0, 0.86, -0.8], undefined, { instances: [at([-0.6, 0, 0]), at([0.6, 0, 0])] });
  part("pipes", "exhausts", cylinder(0.07, 0.22), "hub", [0, KART_RIG.flameY, -0.8], [90, 0, 0], {
    instances: [at([-KART_RIG.flameX, 0, 0]), at([KART_RIG.flameX, 0, 0])],
  });
  part("seat", "seat", box([0.48, 0.44, 0.13], 0.05), "chassis", [0, 0.58, -0.4], [-8, 0, 0]);
  part("torso", "driver", box([0.4, 0.42, 0.28], 0.12), "chassis", [0, 0.66, -0.22], [-6, 0, 0]);
  part("scarf", "collar", box([0.42, 0.09, 0.3], 0.04), "trim", [0, 0.85, -0.22]);
  part("arms", "arms", box([0.11, 0.11, 0.42], 0.045), "chassis", [0, 0.68, 0.02], [14, 0, 0], { instances: [at([-0.22, 0, 0]), at([0.22, 0, 0])] });
  part("wheel", "steering wheel", cylinder(0.14, 0.045), "rubber", [0, 0.66, 0.24], [62, 0, 0]);
  part("helmet", "helmet", ball(0.1), body, [0, 1.08, -0.2], undefined, { scale: [2.45, 2.35, 2.45] });
  part("visor", "visor", box([0.35, 0.13, 0.1], 0.045), "visor", [0, 1.09, 0.02]);
  part("stripe", "helmet stripe", box([0.09, 0.05, 0.36], 0.02), "trim", [0, 1.31, -0.2]);

  const { wheelX, wheelY, frontZ, rearZ, flameX, flameY, flameZ } = KART_RIG;
  for (const [key, label, x] of [
    ["wheel_fl", "front left wheel", wheelX],
    ["wheel_fr", "front right wheel", -wheelX],
  ] as const) {
    part(key, label, cylinder(0.25, 0.27), "rubber", [x, wheelY, frontZ], [0, 0, 90]);
    mesh(`${id}_${key}_hub`, `${whose} ${label} hub`, cylinder(0.11, 0.29), "hub", { parent: `${id}_${key}` });
  }
  part("rear_wheels", "rear wheels", cylinder(0.29, 0.32), "rubber", [0, 0.29, rearZ], [0, 0, 90], { instances: [at([0, wheelX + 0.02, 0]), at([0, -wheelX - 0.02, 0])] });
  part("rear_hubs", "rear hubs", cylinder(0.13, 0.34), "hub", [0, 0.29, rearZ], [0, 0, 90], { instances: [at([0, wheelX + 0.02, 0]), at([0, -wheelX - 0.02, 0])] });
  for (const [key, side2] of [
    ["flame_l", 1],
    ["flame_r", -1],
  ] as const) {
    part(key, "boost flame", cone(0.1, KART_RIG.flameLength), "flame", [side2 * flameX, flameY, flameZ], [-90, 0, 0], { scale: [0.01, 0.01, 0.01], cast: false });
  }
}

function effects() {
  group("fx", "Effects").locked = true;
  const pool = (name: keyof typeof POOLS, label: string, geometry: Geometry, paint: (i: number) => string) => {
    for (let i = 0; i < POOLS[name]; i++) mesh(`${name}_${i}`, `${label} ${i + 1}`, geometry, paint(i), { parent: "fx", position: [0, -5, 0], cast: false });
  };
  pool("dust", "Dust", box([0.13, 0.11, 0.13]), () => "dust");
  pool("spark_blue", "Drift spark", box([0.1, 0.1, 0.1]), () => "spark_blue");
  pool("spark_orange", "Super spark", box([0.12, 0.12, 0.12]), () => "spark_orange");
  pool("streak", "Speed line", box([0.018, 0.018, 1.5]), () => "streak");
  pool("confetti", "Confetti", box([0.15, 0.02, 0.1]), (i) => `confetti_${i % CONFETTI.length}`);
  pool("lamp_red", "Red lamp", cylinder(0.22, 0.14), () => "lamp_red");
  pool("lamp_green", "Green lamp", cylinder(0.22, 0.14), () => "lamp_green");
}

function lighting() {
  const light = (id: string, name: string, position: Vec3, props: SceneObject["light"]) => add(id, name, "light", { position }, { light: props });
  light("softbox_key", "Sun", [-26, 40, 18], { kind: "directional", intensity: 0.95, kelvin: 5000, color: "#fff0d6", target: [0, 0, 0] });
  light("sky_fill", "Sky Fill", [24, 22, -20], { kind: "directional", intensity: 0.22, kelvin: 9000, color: "#a8ccff", target: [0, 0, 0] });
  light("bounce_fill", "Ground Bounce", [10, 8, 34], { kind: "directional", intensity: 0.16, kelvin: 5200, color: "#ffe6c2", target: [0, 0, 0] });
  add("camera_play", "Play Camera", "camera", { position: vec([0, 52, 60]) }, { camera: { focal_mm: 34, aperture: 8, iso: 200, target: [0, 0, 0], near: 0.1, far: 320 } });
}

/** Scene exports key objects by name, so repeats are told apart by level and number. */
function uniqueNames() {
  const byId = new Map(seed.objects.map((o) => [o.id, o]));
  const level = (o: SceneObject): string => {
    for (let at: SceneObject | undefined = o; at?.parent; at = byId.get(at.parent)) if (at.components?.level) return at.name.split(" ")[0]!;
    return "";
  };
  const times = new Map<string, number>();
  for (const o of seed.objects) times.set(o.name, (times.get(o.name) ?? 0) + 1);
  const used = new Map<string, number>();
  for (const o of seed.objects.map((object) => ({ object, home: level(object) }))) {
    const { object, home } = o;
    const name = times.get(object.name)! > 1 && home ? `${home} ${object.name.toLowerCase()}` : object.name;
    const n = (used.get(name) ?? 0) + 1;
    used.set(name, n);
    object.name = n > 1 ? `${name} ${n}` : name;
  }
}

export function build(scripts: Record<string, string>) {
  seed = seedBuilder();
  palette();
  meadow();
  canyon();
  RIVALS.forEach((r, i) => kart(r, [2, 0, 1][i]!, r.name === "Bramble"));
  kart(PLAYER, 3, false);
  effects();
  lighting();
  uniqueNames();
  return seed.file({
    id: SEED_ID,
    name: "Kart Arena",
    scripts,
    order: SCRIPT_FILES,
    activeCamera: "camera_play",
    post: { ao: 0, ao_enabled: false, exposure_ev: 0.5, tonemap: "neutral" },
    environment: {
      intensity: 1,
      rotation: 0,
      reflections: "studio",
      cyclorama_color: "#8fc0f0",
      sky: { zenith: "#3f86e0", horizon: "#cfe8ff", ground: "#8a7a5a" },
    },
  });
}
