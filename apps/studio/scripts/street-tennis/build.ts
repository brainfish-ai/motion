// Builds the `street-tennis` seed: a floodlit street court, the two athletes
// posed by the game's own rig, and the ball. Court sizes come from the game's
// scripts so the painted lines and the line calls can't drift apart.
//
//   node scripts/street-tennis/generate.mjs

import { Pose, rng, yawVec, type Vec3 } from "@motion-sdk/game";

import { AthleteRig, athleteId, athleteNodes, athleteParts } from "../../crates/studio-db/seeds/street-tennis/characters.ts";
import { PLAYERS } from "../../crates/studio-db/seeds/street-tennis/config.ts";
import { COURT, netHeightAt, receivingSpot, servingSpot, type Side } from "../../crates/studio-db/seeds/street-tennis/court.ts";
import { lineCount } from "../../src/engine/script.ts";
import type { Geometry, Material, SceneDocument, SceneObject } from "../../src/engine/types.ts";
import { triangles } from "../../src/viewport3d/geometry.ts";

export const SEED_ID = "street-tennis";
export const SCRIPT_FILES = ["game.ts", "config.ts", "physics.ts", "characters.ts", "ai.ts", "court.ts", "rules.ts", "ui.ts"] as const;

const round = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
const vec = (v: Vec3): Vec3 => [round(v[0]), round(v[1]), round(v[2])];

const materials: Material[] = [];
function material(id: string, name: string, color: string, extra: Partial<Material> = {}): string {
  materials.push({ id, name, kind: "standard", base_color: color, metallic: 0, roughness: 0.8, anisotropy: 0, ...extra });
  return id;
}
const glow = (color: string, intensity: number): Partial<Material> => ({ emissive: color, emissive_intensity: intensity });

material("asphalt", "Asphalt", "#2f3037", { roughness: 0.94 });
material("court_out", "Court Surround", "#2f6157", { roughness: 0.86 });
material("court_in", "Court Paint", "#2d5c8f", { roughness: 0.82 });
material("line", "Line Paint", "#ece8dc", { roughness: 0.7 });
material("net_cord", "Net Tape", "#f1ece0", { roughness: 0.6 });
material("net_string", "Net Cord", "#15161a", { roughness: 0.9 });
material("steel", "Dark Steel", "#3a3d45", { metallic: 0.7, roughness: 0.42 });
material("fence", "Chain Link", "#8d929c", { metallic: 0.65, roughness: 0.45 });
material("tower_a", "Brick Dusk", "#5a3a55", { roughness: 0.95 });
material("tower_b", "Slate Dusk", "#35426b", { roughness: 0.95 });
material("tower_c", "Plum Dusk", "#463965", { roughness: 0.95 });
material("window_warm", "Warm Window", "#ffcb77", { unlit: true });
material("window_cool", "Cool Window", "#9fd2ff", { unlit: true });
material("wall", "Court Wall", "#3b3946", { roughness: 0.9 });
material("paint_coral", "Coral Paint", "#f0654f", { roughness: 0.75 });
material("paint_teal", "Teal Paint", "#26b5a5", { roughness: 0.75 });
material("paint_gold", "Gold Paint", "#f5b942", { roughness: 0.75 });
material("paint_sky", "Sky Paint", "#6ea8ff", { roughness: 0.75 });
material("lamp_glow", "Lamp Glow", "#ffe0ae", glow("#ffc978", 2.2));
material("wood", "Bench Wood", "#8c5a34", { roughness: 0.65 });
material("cone", "Cone Orange", "#f4782c", { roughness: 0.6 });

material("skin_warm", "Skin Warm", "#d29a72", { roughness: 0.62 });
material("skin_deep", "Skin Deep", "#8d5b40", { roughness: 0.6 });
material("hair_auburn", "Hair Auburn", "#6a2f1f", { roughness: 0.55 });
material("hair_black", "Hair Black", "#17141c", { roughness: 0.5 });
material("shirt_teal", "Shirt Teal", PLAYERS.near.color, { roughness: 0.75, ...glow(PLAYERS.near.color, 0.06) });
material("shirt_coral", "Shirt Coral", PLAYERS.far.color, { roughness: 0.75, ...glow(PLAYERS.far.color, 0.08) });
material("shirt_trim", "Kit Trim", "#f5f1e8", { roughness: 0.7 });
material("shorts", "Shorts", "#222736", { roughness: 0.8 });
material("eye", "Eye", "#181419", { roughness: 0.3 });
material("sock", "Sock", "#f3efe6", { roughness: 0.85 });
material("shoe_teal", "Shoe Teal", "#eaf7f5", { roughness: 0.45 });
material("shoe_coral", "Shoe Coral", "#fff0ec", { roughness: 0.45 });
material("sole", "Sole", "#c9c4b8", { roughness: 0.7 });
material("grip_tape", "Grip Tape", "#17181c", { roughness: 0.85 });
material("frame_teal", "Racket Teal", "#35e0cd", { metallic: 0.3, roughness: 0.3 });
material("frame_coral", "Racket Coral", "#ff7d6a", { metallic: 0.3, roughness: 0.3 });
material("strings", "Strings", "#f5f1da", { roughness: 0.5, opacity: 0.4 });

material("ball", "Felt Ball", "#dcf545", { roughness: 0.9, ...glow("#a8c400", 0.75) });
material("ball_shadow", "Ball Shadow", "#05070a", { unlit: true, opacity: 0.45 });
material("trail", "Ball Trail", "#eaff8a", { unlit: true, opacity: 0.45 });
material("ring", "Landing Mark", "#e4ff5c", { unlit: true, opacity: 0.7 });

const objects: SceneObject[] = [];

interface Extra {
  parent?: string;
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
  instances?: SceneObject["instances"];
  cast?: boolean;
  components?: SceneObject["components"];
}

function add(id: string, name: string, kind: SceneObject["kind"], extra: Extra = {}, more: Partial<SceneObject> = {}): SceneObject {
  const object: SceneObject = {
    id,
    name,
    kind,
    parent: extra.parent ?? "scene_root",
    visible: true,
    locked: false,
    transform: { position: vec(extra.position ?? [0, 0, 0]), rotation: vec(extra.rotation ?? [0, 0, 0]), scale: vec(extra.scale ?? [1, 1, 1]) },
    ...(extra.instances && { instances: extra.instances }),
    ...(extra.cast === false && { cast_shadows: false }),
    ...(extra.components && { components: extra.components }),
    ...more,
  };
  objects.push(object);
  return object;
}

const mesh = (id: string, name: string, geometry: Geometry, mat: string, extra: Extra = {}) =>
  add(id, name, "mesh", extra, { material: mat, geometry });
const group = (id: string, name: string, extra: Extra = {}) => add(id, name, "group", extra);
const box = (size: Vec3, bevel?: number): Geometry => ({ type: "box", size: vec(size), ...(bevel && { bevel }) });
const at = (position: Vec3, rotation?: Vec3, scale?: Vec3) => ({
  position: vec(position),
  ...(rotation && { rotation: vec(rotation) }),
  ...(scale && { scale: vec(scale) }),
});

function court() {
  group("court", "Court", { parent: "level_centre" });
  const flat = (id: string, name: string, w: number, d: number, y: number, mat: string, z = 0) =>
    mesh(id, name, box([w, 0.02, d]), mat, { parent: "court", position: [0, y - 0.01, z], cast: false });
  flat("asphalt_slab", "Asphalt", 44, 52, -0.004, "asphalt", -6);
  objects.find((o) => o.id === "asphalt_slab")!.components = {
    rigid_body: { type: "static", friction: 0.6, restitution: 0.75 },
    collider: { shape: "plane" },
    script: { file: "court.ts" },
  };
  flat("court_surround", "Surround", 16.4, 31, 0.001, "court_out");
  flat("court_paint", "Playing Area", COURT.doublesHalf * 2, COURT.halfLength * 2, 0.003, "court_in");
  const w = COURT.lineWidth * 1.35;
  const strips: ReturnType<typeof at>[] = [];
  const line = (x: number, z: number, wide: number, deep: number) => strips.push(at([x, 0.004, z], undefined, [wide, 1, deep]));
  for (const s of [-1, 1]) {
    line(0, s * COURT.halfLength, COURT.doublesHalf * 2 + w, w * 1.6);
    line(s * COURT.singlesHalf, 0, w, COURT.halfLength * 2);
    line(s * COURT.doublesHalf, 0, w, COURT.halfLength * 2);
    line(0, s * COURT.serviceLine, COURT.singlesHalf * 2, w);
    line(0, s * (COURT.halfLength - 0.18), w, 0.36);
  }
  line(0, 0, w, COURT.serviceLine * 2);
  mesh("court_lines", "Court Lines", box([1, 0.004, 1]), "line", { parent: "court", instances: strips, cast: false });
}

function net() {
  group("net", "Net", { parent: "level_centre", components: { rigid_body: { type: "static" }, collider: { shape: "box", size: [COURT.netHalfWidth * 2, COURT.netPost, 0.04] }, script: { file: "court.ts" } } });
  const half = COURT.netHalfWidth;
  for (const s of [-1, 1]) {
    mesh(`net_post_${s < 0 ? "l" : "r"}`, s < 0 ? "Post Left" : "Post Right", { type: "cylinder", radius: 0.05, height: COURT.netPost + 0.04 }, "steel", {
      parent: "net",
      position: [s * half, (COURT.netPost + 0.04) / 2, 0],
    });
  }
  const pieces = 24;
  const width = (half * 2) / pieces;
  const tape: ReturnType<typeof at>[] = [];
  const across: ReturnType<typeof at>[] = [];
  for (let i = 0; i < pieces; i++) {
    const x0 = -half + i * width;
    const x1 = x0 + width;
    const h0 = netHeightAt(x0);
    const h1 = netHeightAt(x1);
    const tilt = (Math.atan2(h1 - h0, width) * 180) / Math.PI;
    const x = (x0 + x1) / 2;
    tape.push(at([x, (h0 + h1) / 2 - 0.025, 0], [0, 0, tilt], [width * 1.02, 1, 1]));
    for (let row = 1; row < 7; row++) across.push(at([x, ((h0 + h1) / 2) * (row / 7), 0], [0, 0, tilt * (row / 7)], [width, 1, 1]));
  }
  const strings: ReturnType<typeof at>[] = [];
  for (let x = -half + 0.16; x < half - 0.05; x += 0.16) strings.push(at([x, netHeightAt(x) / 2, 0], undefined, [1, netHeightAt(x) - 0.04, 1]));
  mesh("net_tape", "Net Tape", box([1, 0.06, 0.03]), "net_cord", { parent: "net", instances: tape });
  mesh("net_rows", "Net Rows", box([1, 0.009, 0.006]), "net_string", { parent: "net", instances: across, cast: false });
  mesh("net_strings", "Net Strings", box([0.009, 1, 0.006]), "net_string", { parent: "net", instances: strings, cast: false });
  mesh("net_strap", "Centre Strap", box([0.07, COURT.netCenter, 0.02]), "net_cord", { parent: "net", position: [0, COURT.netCenter / 2, 0] });
}

/** Diagonals of a chain-link panel, clipped to `u0..u1` by `0..height`. */
function chain(u0: number, u1: number, height: number, spacing: number): { u: number; v: number; length: number; slope: 1 | -1 }[] {
  const out: { u: number; v: number; length: number; slope: 1 | -1 }[] = [];
  for (const slope of [1, -1] as const) {
    const from = slope === 1 ? u0 - height : u0;
    const to = slope === 1 ? u1 : u1 + height;
    for (let c = from + spacing / 2; c < to; c += spacing) {
      // The line u = c + slope * v, for the heights that stay inside the panel.
      const a = slope === 1 ? Math.max(0, u0 - c) : Math.max(0, c - u1);
      const b = slope === 1 ? Math.min(height, u1 - c) : Math.min(height, c - u0);
      if (b - a < 0.05) continue;
      const v = (a + b) / 2;
      out.push({ u: c + slope * v, v, length: (b - a) * Math.SQRT2, slope });
    }
  }
  return out;
}

function fence() {
  group("fence", "Fence", { parent: "level_centre" });
  const height = 3.2;
  const spacing = 0.36;
  const back = -COURT.fenceZ;
  mesh("fence_back", "Back Fence Mesh", box([0.014, 1, 0.01]), "fence", {
    parent: "fence",
    cast: false,
    instances: chain(-COURT.fenceX, COURT.fenceX, height, spacing).map((d) => at([d.u, d.v, back], [0, 0, -45 * d.slope], [1, d.length, 1])),
  });
  for (const s of [-1, 1]) {
    mesh(`fence_side_${s < 0 ? "l" : "r"}`, s < 0 ? "Left Fence Mesh" : "Right Fence Mesh", box([0.01, 1, 0.014]), "fence", {
      parent: "fence",
      cast: false,
      instances: chain(back, 6, height, spacing).map((d) => at([s * COURT.fenceX, d.v, d.u], [45 * d.slope, 0, 0], [1, d.length, 1])),
    });
  }
  const posts: ReturnType<typeof at>[] = [];
  for (let x = -COURT.fenceX; x <= COURT.fenceX + 0.01; x += (COURT.fenceX * 2) / 6) posts.push(at([x, height / 2, back]));
  for (const s of [-1, 1]) for (let z = back + 3.9; z < 7; z += 3.9) posts.push(at([s * COURT.fenceX, height / 2, z]));
  mesh("fence_posts", "Fence Posts", { type: "cylinder", radius: 0.045, height }, "steel", { parent: "fence", instances: posts });
  const rails = [at([0, height, back], [0, 0, 90], [1, COURT.fenceX * 2, 1])];
  for (const s of [-1, 1]) rails.push(at([s * COURT.fenceX, height, (back + 6) / 2], [90, 0, 0], [1, 6 - back, 1]));
  mesh("fence_rails", "Top Rails", { type: "cylinder", radius: 0.03, height: 1 }, "steel", { parent: "fence", instances: rails, cast: false });
}

function wall() {
  group("mural", "Mural Wall", { parent: "level_centre" });
  const z = -COURT.fenceZ - 0.7;
  mesh("mural_wall", "Wall", box([22, 1.5, 0.4]), "wall", { parent: "mural", position: [0, 0.75, z], cast: false });
  const front = z + 0.215;
  const block = (id: string, mat: string, x: number, y: number, w: number, h: number, angle = 0) =>
    mesh(id, id.replace("_", " "), box([w, h, 0.02]), mat, { parent: "mural", position: [x, y, front], rotation: [0, 0, angle], cast: false });
  block("mural_1", "paint_coral", -7.4, 0.62, 2.6, 0.5, 12);
  block("mural_2", "paint_gold", -5.3, 0.8, 0.5, 1.0, 12);
  block("mural_3", "paint_teal", -2.6, 0.5, 3.2, 0.34, -8);
  block("mural_4", "paint_sky", 1.9, 0.9, 2.2, 0.26, 9);
  block("mural_5", "paint_coral", 4.4, 0.55, 0.42, 0.9, -14);
  block("mural_6", "paint_teal", 6.9, 0.72, 2.8, 0.55, -10);
  mesh("mural_sun", "Painted Ball", { type: "cylinder", radius: 0.52, height: 0.02 }, "paint_gold", {
    parent: "mural",
    position: [-0.2, 0.78, front + 0.01],
    rotation: [90, 0, 0],
    cast: false,
  });
}

function city() {
  group("city", "City Backdrop", { parent: "level_centre" });
  const r = rng(41);
  const warm: ReturnType<typeof at>[] = [];
  const cool: ReturnType<typeof at>[] = [];
  const mats = ["tower_a", "tower_b", "tower_c"];
  let n = 0;
  for (const [z, low, high, step] of [
    [-25, 2.6, 6.4, 5.6],
    [-36, 4.8, 10.4, 6.4],
  ] as const) {
    for (let x = -33; x < 33; ) {
      const width = r.range(step * 0.7, step * 1.15);
      const height = r.range(low, high);
      const cx = x + width / 2;
      n++;
      mesh(`tower_${n}`, `Tower ${n}`, box([width - 0.25, height, 4]), mats[(n * 7) % 3]!, { parent: "city", position: [cx, height / 2, z], cast: false });
      for (let wy = 1.9; wy < height - 0.5; wy += 1.15) {
        for (let wx = cx - width / 2 + 0.75; wx < cx + width / 2 - 0.6; wx += 0.95) {
          const roll = r.next();
          if (roll < 0.22) warm.push(at([wx, wy, z + 2.02]));
          else if (roll < 0.28) cool.push(at([wx, wy, z + 2.02]));
        }
      }
      x += width;
    }
  }
  mesh("windows_warm", "Warm Windows", box([0.4, 0.55, 0.02]), "window_warm", { parent: "city", instances: warm, cast: false });
  mesh("windows_cool", "Cool Windows", box([0.4, 0.55, 0.02]), "window_cool", { parent: "city", instances: cool, cast: false });
}

function street() {
  group("props", "Courtside", { parent: "level_centre" });
  const lamps: [number, number][] = [
    [-9.9, -14],
    [9.9, -14],
    [-9.9, 2],
    [9.9, 2],
  ];
  mesh("lamp_poles", "Lamp Posts", { type: "cylinder", radius: 0.075, height: 5.2 }, "steel", {
    parent: "props",
    instances: lamps.map(([x, z]) => at([x, 2.6, z])),
    cast: false,
  });
  mesh("lamp_arms", "Lamp Arms", box([0.9, 0.08, 0.08]), "steel", { parent: "props", instances: lamps.map(([x, z]) => at([x - Math.sign(x) * 0.4, 5.18, z])), cast: false });
  mesh("lamp_heads", "Lamp Heads", box([0.46, 0.14, 0.3], 0.05), "lamp_glow", { parent: "props", instances: lamps.map(([x, z]) => at([x - Math.sign(x) * 0.85, 5.1, z])), cast: false });

  mesh("bench_seat", "Bench Seat", box([0.45, 0.07, 2.2], 0.02), "wood", { parent: "props", position: [-7.4, 0.46, 2.4] });
  mesh("bench_back", "Bench Back", box([0.07, 0.42, 2.2], 0.02), "wood", { parent: "props", position: [-7.66, 0.82, 2.4], rotation: [0, 0, 8] });
  mesh("bench_legs", "Bench Legs", box([0.4, 0.44, 0.07]), "steel", { parent: "props", instances: [at([-7.4, 0.22, 1.45]), at([-7.4, 0.22, 3.35])] });
  mesh("kit_bag", "Kit Bag", box([0.36, 0.34, 0.9], 0.14), "paint_coral", { parent: "props", position: [-7.35, 0.17, 4.4], rotation: [0, 12, 0] });
  mesh("towel", "Towel", box([0.34, 0.05, 0.46], 0.02), "paint_sky", { parent: "props", position: [-7.4, 0.52, 3.1] });
  mesh("basket", "Ball Basket", { type: "cylinder", radius: 0.3, height: 0.5 }, "steel", { parent: "props", position: [7.6, 0.25, 8.4] });
  const r = rng(9);
  mesh("basket_balls", "Spare Balls", { type: "sphere", radius: 0.062 }, "ball", {
    parent: "props",
    instances: Array.from({ length: 14 }, () => at([7.6 + r.range(-0.2, 0.2), 0.53 + r.range(0, 0.08), 8.4 + r.range(-0.2, 0.2)])),
    cast: false,
  });
  mesh("cones", "Cones", { type: "cone", radius: 0.14, height: 0.34 }, "cone", {
    parent: "props",
    instances: [at([7.2, 0.17, -3.4]), at([7.5, 0.17, -4.2]), at([-7.1, 0.17, -8.6])],
  });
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
      holding: side === "near",
      tossing: false,
      look: [x + hand[0], 1, z + hand[2]] as Vec3,
      time: 0,
    };
    rig.step(0, frame);
    rig.pose(pose, frame);
    const root = athleteId(side);
    const placed = pose.get(root)!;
    group(root, PLAYERS[side].name, {
      position: placed.position,
      rotation: placed.rotation,
      components:
        side === "near"
          ? { controller: { type: "player", params: { speed: 5, acceleration: 24, reach: 1.38 } }, script: { file: "game.ts" } }
          : { controller: { type: "opponent", params: { speed_scale: 1 } }, script: { file: "ai.ts" } },
    });
    for (const part of athleteParts(side)) {
      const id = `${side}_${part.part}`;
      const t = pose.get(id)!;
      const name = `${PLAYERS[side].name} ${part.part.replaceAll("_", " ")}`;
      mesh(id, name, part.geometry as Geometry, part.material, { parent: root, ...t });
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
    mesh(`trail_${i}`, `Trail ${i + 1}`, { type: "capsule", radius: 0.048, length: 0.94 }, "trail", { parent: "rally", position: [0, -2, 0], cast: false });
  }
  mesh("landing_ring", "Landing Mark", { type: "torus", radius: 0.3, tube: 0.022 }, "ring", { parent: "rally", position: [0, -2, 0], cast: false });
}

function lighting() {
  const light = (id: string, name: string, position: Vec3, props: SceneObject["light"]) =>
    add(id, name, "light", { position }, { light: props });
  light("softbox_key", "Evening Sun", [-13, 11, 10], { kind: "directional", intensity: 0.92, kelvin: 3400, color: "#ffc08a", target: [0, 0, 0] });
  light("sky_fill", "Sky Fill", [9, 10, -2], { kind: "directional", intensity: 0.34, kelvin: 9000, color: "#8ea4ff", target: [0, 0, 0] });
  light("front_fill", "Court Fill", [4, 7, 20], { kind: "directional", intensity: 0.2, kelvin: 5600, color: "#fff1e0", target: [0, 0.8, 0] });
  light("lamp_far_l", "Lamp Far Left", [-9, 4.9, -14], { kind: "point", intensity: 0.16, kelvin: 2900, color: "#ffb866", target: [-4, 0, -9] });
  light("lamp_far_r", "Lamp Far Right", [9, 4.9, -14], { kind: "point", intensity: 0.16, kelvin: 2900, color: "#ffb866", target: [4, 0, -9] });
  add("camera_play", "Play Camera", "camera", { position: [0, 7.6, 23.4] }, { camera: { focal_mm: 29.4, aperture: 8, iso: 200, target: [0, 0.2, 0.8] } });
}

export function buildStreetTennis(scripts: Record<string, string>) {
  objects.length = 0;
  add("scene_root", "Scene Root", "root").parent = null;
  group("level_centre", "Centre Court", { components: { level: { order: 1 } } });
  court();
  net();
  fence();
  wall();
  city();
  street();
  athletes();
  ball();
  lighting();

  const used = new Set(objects.map((o) => o.material));
  const document: SceneDocument = {
    id: SEED_ID,
    name: "Street Tennis",
    template: "game",
    render_asset: null,
    verify_asset: null,
    thumb_position: "50% 50%",
    updated: "now",
    loc: 0,
    tris: Math.round(objects.reduce((total, o) => total + (o.geometry ? triangles(o.geometry) * (o.instances?.length ?? 1) : 0), 0)),
    default_selection: null,
    main_script: "game.ts",
    graph_file: "scene.dag",
    scripts: SCRIPT_FILES.map((name) => ({ name, source: scripts[name]! })),
    objects,
    materials: materials.filter((m) => used.has(m.id)),
    post: { ao: 0, ao_enabled: false, exposure_ev: 0.72, tonemap: "neutral" },
    render: { path_tracer: false, shading: "path_trace", spp: 32, max_spp: 128, bounces: 4 },
    timeline: { fps: 30, frames: 30, markers: [], tracks: [] },
    bindings: [],
    graph: { nodes: [], edges: [] },
    environment: {
      intensity: 1,
      rotation: 0,
      reflections: "studio",
      cyclorama_color: "#2a2740",
      sky: { zenith: "#1c2450", horizon: "#f2936a", ground: "#3a3040" },
    },
    active_camera: "camera_play",
  };
  document.loc = lineCount(document);
  return {
    branch: "main",
    script_files: [...SCRIPT_FILES],
    main_branch_script: null,
    document: { ...document, scripts: [] },
    threads: [{ id: "play", title: "Play-testing" }],
    turns: [],
  };
}
