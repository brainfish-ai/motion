// Builds the `tower-siege` seed: a catapult on a summer meadow and three castles
// of loose blocks. Every block is its own object with a rigid body, so each
// castle can be rebuilt in Studio.
//
//   node scripts/generate-seed.mjs tower-siege

import { rng, type Vec3 } from "@motion-sdk/game";

import { ARM, cupAt } from "../../crates/studio-db/seeds/tower-siege/siege.ts";
import type { SceneObject } from "../../src/engine/types.ts";
import { at, box, glow, seedBuilder, type Extra } from "../seed-builder.ts";

export const SEED_ID = "tower-siege";
export const SCRIPT_FILES = ["game.ts", "config.ts", "siege.ts", "ui.ts"] as const;

/** Where each castle stands. Far enough apart that one never crowds another's view. */
const CASTLE_X = [0, 60, 120] as const;
const CATAPULT_X = -12;
const PIVOT = 1.5;
const STONE = 0.36;
const DUST = 0.1;

let seed = seedBuilder();
const material: ReturnType<typeof seedBuilder>["material"] = (...args) => seed.material(...args);
const mesh: ReturnType<typeof seedBuilder>["mesh"] = (...args) => seed.mesh(...args);
const group: ReturnType<typeof seedBuilder>["group"] = (...args) => seed.group(...args);

function palette() {
  material("grass", "Meadow Grass", "#6f9a45", { roughness: 0.96 });
  material("grass_dark", "Deep Grass", "#54793a", { roughness: 0.96 });
  material("dirt", "Packed Earth", "#b99565", { roughness: 0.95 });
  material("hill", "Far Hills", "#7ba068", { roughness: 1 });
  material("hill_blue", "Distant Ridge", "#8ea7b4", { roughness: 1 });
  material("cloud", "Cloud", "#fff6ea", { roughness: 1, ...glow("#ffe8cc", 0.28) });
  material("leaf", "Leaves", "#4f8f4a", { roughness: 0.9 });
  material("leaf_warm", "Autumn Leaves", "#d98a3d", { roughness: 0.9 });
  material("trunk", "Bark", "#6b4a32", { roughness: 0.95 });
  material("rock", "Field Stone", "#8f8a84", { roughness: 0.92 });
  material("hay", "Hay", "#e3bb55", { roughness: 0.95 });
  material("flower_a", "Poppies", "#e8574a", { roughness: 0.8, ...glow("#e8574a", 0.15) });
  material("flower_b", "Daisies", "#fdf3c9", { roughness: 0.8, ...glow("#fdf3c9", 0.15) });

  material("wood", "Timber", "#c98c4b", { roughness: 0.72 });
  material("wood_dark", "Dark Timber", "#96603a", { roughness: 0.75 });
  material("crate", "Crate Pine", "#dca865", { roughness: 0.78 });
  material("masonry", "Castle Stone", "#9ba6b8", { roughness: 0.88 });
  material("masonry_dark", "Keep Stone", "#74809a", { roughness: 0.9 });
  material("roof", "Terracotta", "#c2593f", { roughness: 0.7 });
  material("iron", "Forged Iron", "#3c3f4a", { metallic: 0.75, roughness: 0.45 });
  material("gold", "Crown Gold", "#ffc531", { metallic: 0.55, roughness: 0.28, ...glow("#c98a00", 0.35) });
  material("velvet", "Royal Velvet", "#b6304a", { roughness: 0.85 });
  material("ruby", "Ruby", "#ff5470", { roughness: 0.2, ...glow("#ff2f55", 0.6) });
  material("banner_blue", "Blue Banner", "#3f6fd8", { roughness: 0.8 });
  material("banner_red", "Red Banner", "#d2463c", { roughness: 0.8 });
  material("banner_plum", "Plum Banner", "#7b4bb0", { roughness: 0.8 });
  material("cloth", "Cream Cloth", "#f4ead2", { roughness: 0.85 });
  material("rope", "Rope", "#c9b083", { roughness: 0.95 });
  material("boulder", "Siege Stone", "#646a76", { roughness: 0.82 });

  material("aim", "Aim Guide", "#fff7d6", { unlit: true });
  material("trail", "Last Shot", "#ffd98a", { unlit: true, opacity: 0.55 });
  material("dust", "Dust", "#d9c3a0", { roughness: 1, opacity: 0.55, ...glow("#c9ac80", 0.2) });
  material("spark", "Spark", "#ffe27a", { unlit: true });
}

// Blocks -----------------------------------------------------------------------

interface BlockSpec {
  name: string;
  /** Centre, relative to the castle. */
  at: [number, number];
  size: Vec3;
  mass: number;
  material: string;
  /** A target: lose it and the castle falls. */
  crown?: boolean;
}

const pillar = (name: string, x: number, bottom: number, height: number, mass: number, mat = "wood", width = 0.4, depth = 1): BlockSpec => ({
  name,
  at: [x, bottom + height / 2],
  size: [width, height, depth],
  mass,
  material: mat,
});
const beam = (name: string, x: number, bottom: number, width: number, mass: number, mat = "wood_dark", height = 0.32, depth = 1.2): BlockSpec => ({
  name,
  at: [x, bottom + height / 2],
  size: [width, height, depth],
  mass,
  material: mat,
});
const crown = (name: string, x: number, bottom: number): BlockSpec => ({ name, at: [x, bottom + 0.3], size: [0.7, 0.6, 0.7], mass: 3, material: "velvet", crown: true });

const watchtower: BlockSpec[] = [
  { name: "Crate Left", at: [-1.05, 0.35], size: [0.7, 0.7, 0.8], mass: 2.5, material: "crate" },
  { name: "Crate Right", at: [-0.25, 0.35], size: [0.7, 0.7, 0.8], mass: 2.5, material: "crate" },
  { name: "Crate Top", at: [-0.65, 1.05], size: [0.7, 0.7, 0.8], mass: 2.5, material: "crate" },
  pillar("Lower Pillar Left", 1.2, 0, 1.5, 6, "wood", 0.42),
  pillar("Lower Pillar Right", 3, 0, 1.5, 6, "wood", 0.42),
  beam("Lower Floor", 2.1, 1.5, 2.4, 6),
  pillar("Upper Pillar Left", 1.45, 1.82, 1.2, 4, "wood", 0.36, 0.9),
  pillar("Upper Pillar Right", 2.75, 1.82, 1.2, 4, "wood", 0.36, 0.9),
  beam("Upper Floor", 2.1, 3.02, 1.9, 4.5, "roof", 0.3, 1.1),
  crown("Tower Crown", 2.1, 3.32),
  pillar("Marker Post", 5.6, 0, 1.2, 10, "masonry", 0.7, 0.9),
  crown("Post Crown", 5.6, 1.2),
];

const twinTower = (label: string, x: number): BlockSpec[] => [
  pillar(`${label} Pillar Left`, x - 0.9, 0, 1.4, 6),
  pillar(`${label} Pillar Right`, x + 0.9, 0, 1.4, 6),
  beam(`${label} Floor`, x, 1.4, 2.3, 6),
  pillar(`${label} Upper Left`, x - 0.55, 1.72, 1.1, 3.5, "wood", 0.34, 0.9),
  pillar(`${label} Upper Right`, x + 0.55, 1.72, 1.1, 3.5, "wood", 0.34, 0.9),
  beam(`${label} Roof`, x, 2.82, 1.6, 4, "roof", 0.3, 1.1),
  crown(`${label} Crown`, x, 3.12),
];

const gates: BlockSpec[] = [
  beam("Wall Base", -0.6, 0, 0.8, 9, "masonry_dark", 0.5, 1.4),
  beam("Wall Middle", -0.6, 0.5, 0.8, 9, "masonry", 0.5, 1.4),
  beam("Wall Top", -0.6, 1, 0.8, 9, "masonry", 0.5, 1.4),
  ...twinTower("West Gate", 2.2),
  ...twinTower("East Gate", 6.4),
  beam("Bridge Plank", 4.3, 1.72, 2.4, 3, "crate", 0.24, 0.9),
  crown("Bridge Crown", 4.3, 1.96),
];

const turret = (label: string, x: number): BlockSpec[] => [
  beam(`${label} Footing`, x, 1, 0.8, 10, "masonry_dark", 0.8, 1),
  pillar(`${label} Timber`, x, 1.8, 0.8, 4, "wood", 0.6, 0.8),
  crown(`${label} Crown`, x, 2.6),
];

const keep: BlockSpec[] = [
  beam("Gate Stone Base", 1.4, 0, 0.8, 10, "masonry_dark", 0.55, 1.4),
  beam("Gate Stone Middle", 1.4, 0.55, 0.8, 10, "masonry", 0.55, 1.4),
  beam("Gate Stone Top", 1.4, 1.1, 0.8, 10, "masonry", 0.55, 1.4),
  ...turret("West Turret", 4),
  pillar("Keep Wall Left", 5.9, 1, 1.4, 5, "masonry", 0.5, 1.2),
  pillar("Keep Wall Right", 8.1, 1, 1.4, 5, "masonry", 0.5, 1.2),
  beam("Keep Lintel", 7, 2.4, 2.9, 5, "masonry_dark", 0.3, 1.3),
  { name: "Treasure Chest", at: [7, 1.2], size: [0.7, 0.4, 0.8], mass: 3, material: "crate" },
  crown("Vault Crown", 7, 1.4),
  pillar("Keep Upper Left", 6.25, 2.7, 1.2, 4, "wood", 0.38, 0.9),
  pillar("Keep Upper Right", 7.75, 2.7, 1.2, 4, "wood", 0.38, 0.9),
  beam("Keep Roof", 7, 3.9, 2.1, 5, "roof", 0.3, 1.1),
  crown("Keep Crown", 7, 4.2),
  ...turret("East Turret", 10.2),
];

const slug = (name: string) => name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "_");

/** Trim that rides along with a block; only the block itself collides. */
function dress(id: string, spec: BlockSpec) {
  const [w, h, d] = spec.size;
  const child = (suffix: string, name: string, geometry: Parameters<typeof mesh>[2], mat: string, extra: Extra) =>
    mesh(`${id}_${suffix}`, `${spec.name.replace(/ Crown$/, "")} ${name}`, geometry, mat, { parent: id, ...extra });
  if (spec.crown) {
    child("band", "Crown Band", { type: "cylinder", radius: 0.27, height: 0.2 }, "gold", { position: [0, h / 2 + 0.1, 0] });
    child("points", "Crown Points", { type: "cone", radius: 0.085, height: 0.26 }, "gold", {
      instances: Array.from({ length: 6 }, (_, i) => {
        const a = (i / 6) * Math.PI * 2 + 0.5;
        return at([Math.cos(a) * 0.21, h / 2 + 0.32, Math.sin(a) * 0.21]);
      }),
    });
    child("jewel", "Jewel", { type: "sphere", radius: 0.065 }, "ruby", { position: [0, h / 2 + 0.1, 0.27], cast: false });
    child("trim", "Gold Trim", box([w + 0.04, 0.08, d + 0.04]), "gold", { instances: [at([0, h / 2 - 0.08, 0]), at([0, -h / 2 + 0.08, 0])], cast: false });
    child("pole", "Flag Pole", { type: "cylinder", radius: 0.025, height: 0.85 }, "iron", { position: [0, h / 2 + 0.62, -0.2], cast: false });
    child("flag", "Pennant", box([0.5, 0.28, 0.03]), "banner_red", { position: [0.27, h / 2 + 0.9, -0.2] });
  } else if (spec.material.startsWith("masonry")) {
    const y = h / 2 - 0.02;
    child("joint", "Mortar", box([w * 0.92, 0.035, 0.02]), "masonry_dark", { position: [0, 0, d / 2 + 0.005], cast: false });
    child("cap", "Cap Stone", box([w * 0.86, 0.04, d * 0.86]), "masonry", { position: [0, y, 0], cast: false });
  } else if (spec.material === "crate") {
    child("frame", "Crate Brace", box([Math.hypot(w, h) * 0.86, 0.07, 0.04]), "wood_dark", {
      position: [0, 0, d / 2 + 0.01],
      rotation: [0, 0, (Math.atan2(h, w) * 180) / Math.PI],
      cast: false,
    });
  } else if (spec.material === "wood" && h > w) {
    child("straps", "Iron Bands", box([w + 0.03, 0.08, d + 0.03]), "iron", { instances: [at([0, h / 2 - 0.16, 0]), at([0, -h / 2 + 0.16, 0])], cast: false });
  } else if (spec.material === "roof") {
    child("tiles", "Roof Tiles", box([w * 0.16, 0.07, d + 0.06]), "velvet", { instances: [-0.32, 0, 0.32].map((f) => at([f * w, h / 2 - 0.01, 0])), cast: false });
  }
}

function castle(index: number, name: string, blocks: BlockSpec[]) {
  const level = `level_${index + 1}`;
  group(level, name, { position: [CASTLE_X[index]!, 0, 0], components: { level: { order: index + 1 } } });
  for (const spec of blocks) {
    const id = `l${index + 1}_${slug(spec.name)}`;
    mesh(id, spec.name, box(spec.size, spec.crown ? 0.1 : spec.material.startsWith("masonry") ? 0.07 : 0.045), spec.material, {
      parent: level,
      position: [spec.at[0], spec.at[1], 0],
      components: {
        rigid_body: { type: "dynamic", mass: spec.mass, friction: 0.6, restitution: 0.1 },
        collider: { shape: "box", size: spec.size },
        ...(spec.crown && { controller: { type: "crown" }, script: { file: "siege.ts" } }),
      },
    });
    dress(id, spec);
  }
}

/** Standing banners behind a castle, in that castle's colour. */
function banners(index: number, colour: string, xs: number[]) {
  const level = `level_${index + 1}`;
  xs.forEach((x, i) => {
    const id = `${level}_banner_${i + 1}`;
    // Names are unique across the scene: the exported module is keyed by them.
    const label = `Castle ${index + 1} Banner ${i + 1}`;
    group(id, label, { parent: level, position: [x, 0, -2.4] });
    mesh(`${id}_pole`, `${label} Pole`, { type: "cylinder", radius: 0.07, height: 5 }, "wood_dark", { parent: id, position: [0, 2.5, 0] });
    mesh(`${id}_knob`, `${label} Finial`, { type: "sphere", radius: 0.14 }, "gold", { parent: id, position: [0, 5.08, 0], cast: false });
    mesh(`${id}_cloth`, `${label} Cloth`, box([0.9, 1.6, 0.05], 0.02), colour, { parent: id, position: [0.5, 4.05, 0] });
    mesh(`${id}_stripe`, `${label} Stripe`, box([0.92, 0.22, 0.06]), "cloth", { parent: id, position: [0.5, 4.35, 0], cast: false });
    mesh(`${id}_tail`, `${label} Tails`, { type: "cone", radius: 0.22, height: 0.5 }, colour, {
      parent: id,
      instances: [at([0.27, 3.0, 0], [180, 0, 0], [1, 1, 0.12]), at([0.73, 3.0, 0], [180, 0, 0], [1, 1, 0.12])],
      cast: false,
    });
  });
}

function castles() {
  castle(0, "Level 1: Watchtower", watchtower);
  banners(0, "banner_blue", [-0.8, 7.2]);
  castle(1, "Level 2: Twin Gates", gates);
  banners(1, "banner_red", [-0.2, 4.3, 8.6]);
  castle(2, "Level 3: Stone Keep", keep);
  banners(2, "banner_plum", [2.6, 11.8]);
  mesh("l3_ledge", "Rock Ledge", box([8, 1, 2.4], 0.16), "rock", {
    parent: "level_3",
    position: [7, 0.5, 0],
    components: { rigid_body: { type: "static", friction: 0.7, restitution: 0.15 }, collider: { shape: "box", size: [8, 1, 2.4] } },
  });
  mesh("l3_ledge_moss", "Ledge Moss", box([8.05, 0.1, 2.45], 0.04), "grass_dark", { parent: "level_3", position: [7, 0.95, 0], cast: false });
  mesh("l3_boulders", "Boulders", { type: "sphere", radius: 0.1 }, "rock", {
    parent: "level_3",
    instances: [at([2.9, 0.22, 0.9], [0, 20, 8], [5, 3.6, 4]), at([11.25, 0.3, 0.7], [0, -30, 0], [6.2, 4.5, 5]), at([5.2, 0.12, 1.45], [0, 0, 0], [3.5, 2.2, 2.5])],
  });
}

// The catapult -------------------------------------------------------------------

function catapult() {
  group("catapult", "Catapult", {
    position: [CATAPULT_X, 0, 0],
    components: {
      controller: { type: "catapult", params: { stones: 4, stones_level_1: 3, stones_level_2: 3, stones_level_3: 5, power: 20, min_power: 8, min_angle: 20, max_angle: 62 } },
      script: { file: "game.ts" },
    },
  });
  const part = (id: string, name: string, geometry: Parameters<typeof mesh>[2], mat: string, extra: Extra) =>
    mesh(id, name, geometry, mat, { parent: "catapult", ...extra });
  part("catapult_rails", "Chassis Rails", box([2.9, 0.24, 0.22], 0.05), "wood_dark", { instances: [at([0, 0.5, -0.62]), at([0, 0.5, 0.62])] });
  part("catapult_ties", "Cross Ties", box([0.24, 0.18, 1.46], 0.04), "wood_dark", { instances: [at([-1.2, 0.5, 0]), at([0.15, 0.4, 0]), at([1.2, 0.5, 0])] });
  const wheels = [-1.05, 1.05].flatMap((x) => [-0.86, 0.86].map((z): [number, number] => [x, z]));
  part("catapult_wheels", "Wheels", { type: "cylinder", radius: 0.44, height: 0.18 }, "wood", { instances: wheels.map(([x, z]) => at([x, 0.44, z], [90, 0, 0])) });
  part("catapult_tyres", "Iron Tyres", { type: "torus", radius: 0.44, tube: 0.05 }, "iron", { instances: wheels.map(([x, z]) => at([x, 0.44, z], [90, 0, 0])) });
  part("catapult_hubs", "Hubs", { type: "cylinder", radius: 0.11, height: 0.3 }, "gold", { instances: wheels.map(([x, z]) => at([x, 0.44, z], [90, 0, 0])), cast: false });
  part("catapult_posts", "Uprights", box([0.22, 1.25, 0.18], 0.04), "wood", { instances: [at([0, 1.12, -0.42]), at([0, 1.12, 0.42])] });
  part("catapult_braces", "Braces", box([1.2, 0.14, 0.12], 0.03), "wood", {
    instances: [-0.42, 0.42].map((z) => at([0.48, 0.94, z], [0, 0, -46])),
  });
  part("catapult_axle", "Axle", { type: "cylinder", radius: 0.1, height: 1.2 }, "iron", { position: [0, PIVOT, 0], rotation: [90, 0, 0] });
  part("catapult_pennant_pole", "Pennant Pole", { type: "cylinder", radius: 0.035, height: 1.7 }, "iron", { position: [1.3, 1.45, -0.62], cast: false });
  part("catapult_pennant", "Siege Pennant", box([0.62, 0.34, 0.03]), "banner_blue", { position: [1.63, 2.12, -0.62] });

  const drawn = ((ARM.loaded + ARM.drawn) / 2) | 0;
  group("catapult_arm", "Throwing Arm", {
    parent: "catapult",
    position: [0, PIVOT, 0],
    rotation: [0, 0, drawn],
    components: { controller: { type: "arm" }, script: { file: "siege.ts" } },
  });
  const arm = (id: string, name: string, geometry: Parameters<typeof mesh>[2], mat: string, extra: Extra) =>
    mesh(id, name, geometry, mat, { parent: "catapult_arm", ...extra });
  const reach = ARM.length;
  arm("arm_beam", "Arm Beam", box([reach + 0.5, 0.2, 0.26], 0.05), "wood", { position: [-reach / 2 + 0.15, 0, 0] });
  arm("arm_straps", "Arm Straps", box([0.1, 0.25, 0.31], 0.02), "iron", { instances: [at([-0.25, 0, 0]), at([-reach + 0.42, 0, 0])], cast: false });
  arm("arm_cup", "Sling Cup", { type: "cylinder", radius: 0.34, height: 0.12 }, "wood_dark", { position: [-reach, 0, 0] });
  arm("arm_cup_rim", "Cup Rim", { type: "torus", radius: 0.34, tube: 0.055 }, "rope", { position: [-reach, 0.07, 0] });
  arm("arm_weight", "Counterweight", box([0.55, 0.55, 0.62], 0.08), "iron", { position: [0.62, -0.06, 0] });
  arm("arm_weight_band", "Counterweight Band", box([0.14, 0.58, 0.65]), "gold", { position: [0.62, -0.06, 0], cast: false });

  // The ammunition: the first rides in the cup, the rest wait beside the machine.
  const cup = cupAt(drawn);
  const pile: Vec3[] = [
    [CATAPULT_X + cup[0], PIVOT + cup[1] + STONE * 0.75, 0],
    [CATAPULT_X - 1.95, STONE, 1.35],
    [CATAPULT_X - 2.7, STONE, 1.3],
    [CATAPULT_X - 2.32, STONE + 0.6, 1.33],
    [CATAPULT_X - 3.45, STONE, 1.25],
    [CATAPULT_X - 3.08, STONE + 0.6, 1.28],
    [CATAPULT_X - 2.7, STONE + 1.2, 1.3],
    [CATAPULT_X - 4.2, STONE, 1.2],
  ];
  pile.forEach((position, i) => {
    mesh(`stone_${i + 1}`, `Stone ${i + 1}`, { type: "sphere", radius: STONE }, "boulder", {
      position,
      components: {
        rigid_body: { type: "dynamic", mass: 9, friction: 0.7, restitution: 0.2 },
        collider: { shape: "sphere", size: [STONE * 2, STONE * 2, STONE * 2] },
        controller: { type: "stone" },
        script: { file: "siege.ts" },
      },
    });
  });
}

// Scenery ------------------------------------------------------------------------

/** Round scenery is a small sphere scaled up: the renderer picks its sides from the radius. */
const orb = (radius: number): Parameters<typeof mesh>[2] => ({ type: "sphere", radius });
const scaled = (position: Vec3, by: number, scale: Vec3 = [1, 1, 1], rotation: Vec3 = [0, 0, 0]) =>
  at(position, rotation, [scale[0] * by, scale[1] * by, scale[2] * by]);

function meadow() {
  const middle = (CASTLE_X[0] + CASTLE_X[2]) / 2;
  mesh("ground", "Meadow", box([240, 1, 110]), "grass", {
    position: [middle, -0.5, -10],
    cast: false,
    components: { rigid_body: { type: "static", friction: 0.8, restitution: 0.2 }, collider: { shape: "plane" }, script: { file: "siege.ts" } },
  });
  // One set of scenery, around the first castle. The game carries it to whichever castle is in play.
  group("scenery", "Scenery");
  const r = rng(12);
  const field = (id: string, name: string, geometry: Parameters<typeof mesh>[2], mat: string, instances: ReturnType<typeof at>[], cast = false) =>
    mesh(id, name, geometry, mat, { parent: "scenery", instances, cast });

  // A worn track from the catapult to the castle.
  mesh("paths", "Siege Track", box([30, 0.02, 3.4]), "dirt", { parent: "scenery", position: [-3, 0.005, 0.1], cast: false });
  const patches: ReturnType<typeof at>[] = [];
  for (let i = 0; i < 34; i++) {
    const x = r.range(-30, 30);
    const z = r.next() < 0.6 ? r.range(-22, -3) : r.range(3, 11);
    patches.push(at([x, 0.006 + (i % 7) * 0.0006, z], [0, r.range(0, 360), 0], [r.range(0.6, 2.2), 1, r.range(0.4, 1.4)]));
  }
  field("patches", "Grass Patches", { type: "cylinder", radius: 1, height: 0.01 }, "grass_dark", patches);

  const flowers: Record<string, ReturnType<typeof at>[]> = { flower_a: [], flower_b: [] };
  for (let i = 0; i < 28; i++) {
    const cx = r.range(-24, 20);
    const cz = r.next() < 0.5 ? r.range(-9, -3.4) : r.range(2.8, 8);
    const kind = r.next() < 0.5 ? "flower_a" : "flower_b";
    for (let k = 0; k < 3; k++) flowers[kind]!.push(at([cx + r.range(-0.5, 0.5), 0.09, cz + r.range(-0.4, 0.4)], [45, r.range(0, 90), 45]));
  }
  field("flowers_red", "Poppies", box([0.1, 0.1, 0.1]), "flower_a", flowers.flower_a!);
  field("flowers_white", "Daisies", box([0.1, 0.1, 0.1]), "flower_b", flowers.flower_b!);

  const hills: ReturnType<typeof at>[] = [];
  const ridge: ReturnType<typeof at>[] = [];
  for (let x = -40; x <= 45; x += 17) {
    hills.push(scaled([x + r.range(-5, 5), -2.2, r.range(-34, -28)], 7, [r.range(11, 15), r.range(4.6, 7), 7]));
    ridge.push(scaled([x + 8 + r.range(-4, 4), -3, r.range(-54, -48)], 8, [r.range(14, 18), r.range(9, 13), 7]));
  }
  field("hills", "Hills", orb(1 / 7), "hill", hills);
  field("ridge", "Distant Ridge", orb(1 / 8), "hill_blue", ridge);

  // Only the trees beside the field throw shadows, so the sun's shadow map stays sharp on the castle.
  const trees = { trunks: [[], []] as ReturnType<typeof at>[][], leaves: [[], []] as ReturnType<typeof at>[][] };
  const autumn: ReturnType<typeof at>[] = [];
  const pines: ReturnType<typeof at>[] = [];
  const tree = (x: number, z: number, size: number, kind: number) => {
    const near = z > -10 && Math.abs(x + 3) < 18 ? 0 : 1;
    trees.trunks[near]!.push(at([x, 0.8 * size, z], [0, 0, 0], [size, size, size]));
    if (kind === 2) {
      pines.push(at([x, 2.3 * size, z], [0, 0, 0], [size, size, size]), at([x, 3.2 * size, z], [0, 0, 0], [size * 0.72, size * 0.8, size * 0.72]));
    } else {
      const into = kind === 1 ? autumn : trees.leaves[near]!;
      into.push(scaled([x, 2.2 * size, z], 10, [size, size * 0.92, size]));
      into.push(scaled([x + 0.55 * size, 1.85 * size, z + 0.3], 10, [size * 0.65, size * 0.6, size * 0.65]));
      into.push(scaled([x - 0.5 * size, 1.95 * size, z + 0.2], 10, [size * 0.6, size * 0.55, size * 0.6]));
    }
  };
  tree(-22, -9, 1.35, 0);
  tree(-18.5, -6, 1, 2);
  tree(-8, -12, 1.2, 1);
  tree(-4, -15, 1.5, 2);
  tree(11, -9, 1.25, 0);
  tree(14.5, -6.5, 0.9, 1);
  tree(5, -17, 1.4, 0);
  tree(20, -13, 1.5, 2);
  tree(-28, -14, 1.5, 0);
  tree(27, -8, 1.1, 0);
  const trunk: Parameters<typeof mesh>[2] = { type: "cylinder", radius: 0.2, height: 1.6 };
  field("tree_trunks", "Tree Trunks", trunk, "trunk", trees.trunks[0]!, true);
  field("tree_trunks_far", "Far Tree Trunks", trunk, "trunk", trees.trunks[1]!);
  field("tree_crowns", "Tree Canopies", orb(0.105), "leaf", trees.leaves[0]!, true);
  field("tree_crowns_far", "Far Tree Canopies", orb(0.105), "leaf", trees.leaves[1]!);
  field("tree_autumn", "Autumn Canopies", orb(0.105), "leaf_warm", autumn);
  field("tree_pines", "Pines", { type: "cone", radius: 0.95, height: 1.9 }, "leaf", pines);

  const rocks = ([[-17, 2.6, 0.9], [-6.5, -3.6, 0.7], [-5.9, -3.1, 0.4], [9.6, -3.8, 1], [13, 2.2, 0.6]] as const).map(([x, z, s]) =>
    scaled([x, 0.18 * s, z], 7, [s, s * 0.6, s * 0.85], [r.range(-10, 10), r.range(0, 360), 0]),
  );
  field("rocks", "Rocks", orb(0.55 / 7), "rock", rocks, true);
  field("bales", "Hay Bales", { type: "cylinder", radius: 0.55, height: 1 }, "hay", [at([-16.4, 0.55, -6.6], [90, 0, 0]), at([-15.2, 0.55, -7.2], [90, 25, 0]), at([-15.8, 1.45, -6.9], [90, 10, 0])], true);

  // The besiegers' tent, behind the firing line.
  mesh("tent", "Tent", { type: "cone", radius: 1.7, height: 1.9 }, "cloth", { parent: "scenery", position: [-21, 1.75, -5] });
  mesh("tent_wall", "Tent Wall", { type: "cylinder", radius: 1.4, height: 0.9 }, "cloth", { parent: "scenery", position: [-21, 0.45, -5] });
  mesh("tent_trim", "Tent Trim", { type: "torus", radius: 1.55, tube: 0.07 }, "banner_blue", { parent: "scenery", position: [-21, 0.9, -5] });
  mesh("tent_knob", "Tent Finial", { type: "sphere", radius: 0.08 }, "gold", { parent: "scenery", position: [-21, 2.76, -5], scale: [2, 2, 2] });

  const puffs: [number, number, number][] = [[0, 0, 1.5], [1.5, -0.2, 1.05], [-1.5, -0.25, 1], [0.5, 0.55, 1], [2.6, -0.45, 0.65]];
  [
    [-26, 10.5, -40],
    [-8, 13.5, -44],
    [12, 11, -38],
    [31, 13, -44],
  ].forEach(([x, y, z], i) => {
    mesh(`cloud_${i + 1}`, `Cloud ${i + 1}`, orb(0.1), "cloud", {
      parent: "scenery",
      position: [x!, y!, z!],
      instances: puffs.map(([px, py, s]) => scaled([px * 1.3, py, 0], 10, [s * 1.25, s * 0.78, s])),
      cast: false,
    });
  });
}

// Guides and effects -------------------------------------------------------------

function effects() {
  group("effects", "Guides & Effects");
  const hidden: Vec3 = [CATAPULT_X, -2, 0];
  const pool = (prefix: string, name: string, count: number, geometry: Parameters<typeof mesh>[2], mat: string) => {
    for (let i = 1; i <= count; i++) mesh(`${prefix}_${i}`, `${name} ${i}`, geometry, mat, { parent: "effects", position: hidden, cast: false });
  };
  pool("aim_dot", "Aim Dot", 16, { type: "sphere", radius: 0.11 }, "aim");
  pool("trail_dot", "Shot Trail", 22, { type: "sphere", radius: 0.065 }, "trail");
  pool("dust", "Dust", 18, orb(DUST), "dust");
  pool("spark", "Spark", 36, box([0.14, 0.14, 0.04]), "spark");
}

function lighting() {
  const light = (id: string, name: string, position: Vec3, props: SceneObject["light"]) => seed.light(id, name, position, props);
  light("softbox_key", "Afternoon Sun", [-12, 16, 13], { kind: "directional", intensity: 1.05, kelvin: 4600, color: "#ffe2b8", target: [0, 0, 0] });
  light("sky_fill", "Sky Fill", [12, 9, -3], { kind: "directional", intensity: 0.32, kelvin: 9000, color: "#a9c4ff", target: [0, 0, 0] });
  light("front_fill", "Front Fill", [4, 5, 20], { kind: "directional", intensity: 0.22, kelvin: 5600, color: "#fff0dc", target: [0, 1, 0] });
  // Vertical field of view of 32 degrees, matching the game's camera.
  seed.camera("camera_play", "Play Camera", [-7, 6.6, 23.5], [-3.6, 3.4, 0], 41.85);
}

export function build(scripts: Record<string, string>) {
  seed = seedBuilder();
  palette();
  meadow();
  castles();
  catapult();
  effects();
  lighting();
  return seed.file({
    id: SEED_ID,
    name: "Tower Siege",
    scripts,
    order: SCRIPT_FILES,
    activeCamera: "camera_play",
    post: { ao: 0, ao_enabled: false, exposure_ev: 0.5, tonemap: "neutral" },
    environment: {
      intensity: 1,
      rotation: 0,
      reflections: "studio",
      cyclorama_color: "#9cc4e8",
      sky: { zenith: "#4f8bd8", horizon: "#ffe2b6", ground: "#7d8a52" },
    },
  });
}
