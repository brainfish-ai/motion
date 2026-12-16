/**
 * HAND-AUTHORED sets (written by a person with an AI assistant in an editor;
 * not output of the Motion scene model).
 *
 * The storybook world of "Pip and the Little Star": a little pastel school
 * with a garden, and the meadow hill above it. Original designs, built from
 * the engine's rounded primitives with dense, seeded detail (bushes in
 * bloom, grass tufts, stepping stones, bunting, lamps, a picket fence).
 * Repeated detail is instanced, one draw per kind, so the sets stay light.
 *
 * Every function returns plain nodes for `set()` from @motion-sdk/scene/film,
 * and `storybookMaterials` the soft, clay-like materials they use.
 */
import type { Instance, Material, Node, Vec3 } from "@motion-sdk/scene";

/** A small seeded random generator (mulberry32), so the detail is the same every run. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length) % xs.length];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** Soft, clay-like materials with NB3 textures: grass, stone, stucco, wood from the asset pack. */
export const storybookMaterials: Record<string, Material> = {
  lawn: { color: "#ffffff", roughness: 0.98, sheen: 0.68, sheen_color: "#ffffff", sheen_roughness: 0.58, map: { texture: "grass_ground_albedo", repeat: [12, 12] }, normal_map: { texture: "grass_ground_normal", repeat: [12, 12] }, normal_scale: 0.5, occlusion_map: { texture: "grass_ground_ao", repeat: [12, 12] } },
  tuft: { color: "#ffffff", roughness: 0.92, sheen: 0.58, sheen_color: "#f0ffd0" },
  leaf: { color: "#ffffff", roughness: 0.88, sheen: 0.75, sheen_color: "#dcffc4", sheen_roughness: 0.52 },
  bloom: { color: "#ffffff", roughness: 0.72, sheen: 0.68, sheen_color: "#ffffff", emissive: "#fff8f0", emissive_intensity: 0.15 },
  stone: { color: "#ffffff", roughness: 0.92, sheen: 0.25, sheen_color: "#ffffff", map: { texture: "path_stone_albedo", repeat: [1, 1] }, normal_map: { texture: "path_stone_normal", repeat: [1, 1] }, normal_scale: 0.6, occlusion_map: { texture: "path_stone_ao", repeat: [1, 1] } },
  plaster: { color: "#ffffff", roughness: 0.94, sheen: 0.4, sheen_color: "#ffffff", map: { texture: "stucco_cream_albedo", repeat: [3, 3] }, normal_map: { texture: "stucco_cream_normal", repeat: [3, 3] }, normal_scale: 0.7, occlusion_map: { texture: "stucco_cream_ao", repeat: [3, 3] } },
  brick: { color: "#f8e8cc", roughness: 0.92 },
  mint: { color: "#c2ebd4", roughness: 0.92, sheen: 0.4, sheen_color: "#f2fff8" },
  peach: { color: "#ffd4b8", roughness: 0.92, sheen: 0.4, sheen_color: "#fff4ea" },
  roof_blue: { color: "#ffffff", roughness: 0.52, clearcoat: 0.7, clearcoat_roughness: 0.28, sheen: 0.35, sheen_color: "#ffffff", map: { texture: "roof_dome_albedo", repeat: [2, 2] }, normal_map: { texture: "roof_dome_normal", repeat: [2, 2] }, normal_scale: 0.5 },
  roof_green: { color: "#6ac060", roughness: 0.52, clearcoat: 0.7, clearcoat_roughness: 0.28 },
  roof_purple: { color: "#a686dc", roughness: 0.52, clearcoat: 0.7, clearcoat_roughness: 0.28 },
  trim_green: { color: "#52ae5e", roughness: 0.48, clearcoat: 0.75, clearcoat_roughness: 0.18 },
  trim_purple: { color: "#9070ce", roughness: 0.48, clearcoat: 0.75, clearcoat_roughness: 0.18 },
  trim_cream: { color: "#fff6e0", roughness: 0.72, clearcoat: 0.3, clearcoat_roughness: 0.4 },
  door: { color: "#ffffff", roughness: 0.48, clearcoat: 0.85, clearcoat_roughness: 0.18, map: { texture: "wood_door_painted_albedo", repeat: [1, 2] }, normal_map: { texture: "wood_door_painted_normal", repeat: [1, 2] }, normal_scale: 0.6 },
  doorway: { color: "#5e3628", roughness: 0.92, emissive: "#ffb478", emissive_intensity: 0.32 },
  glass: { color: "#c2e6ff", roughness: 0.08, clearcoat: 1, clearcoat_roughness: 0.05, emissive: "#ffe4b0", emissive_intensity: 0.42 },
  gold: { color: "#e8b44a", metalness: 0.8, roughness: 0.3 },
  clock: { color: "#fff8ea", roughness: 0.6 },
  ink: { color: "#3b2a2a", roughness: 0.6 },
  wood_paint: { color: "#fff6ea", roughness: 0.6, clearcoat: 0.4 },
  bark: { color: "#7a5236", roughness: 0.95, sheen: 0.2, sheen_color: "#c09070" },
  lamp: { color: "#2f5a4a", roughness: 0.5, clearcoat: 0.6 },
  bulb: { color: "#fff2c8", emissive: "#ffd98a", emissive_intensity: 3, roughness: 0.4 },
  pennant: { color: "#ffffff", roughness: 0.8, double_sided: true },
  string: { color: "#efe2cc", roughness: 0.8 },
  cap: { color: "#e2503e", roughness: 0.5, clearcoat: 0.5 },
  stem_pale: { color: "#f3e8d4", roughness: 0.8 },
  pot: { color: "#d9774a", roughness: 0.75 },
};

const LEAVES = ["#4f9a4a", "#5aa84f", "#69b65a", "#478f45", "#7cc06a"] as const;
const BLOOMS = ["#ffb3c7", "#ffffff", "#fff0a0", "#c8b4ff", "#ff9fb0", "#ffd2e0"] as const;
const STONES = ["#cfc6bb", "#d8cfc4", "#bfb6aa", "#e2dacf"] as const;
const GREENS = ["#5fa83e", "#6fb848", "#4f9a38", "#7cc254", "#88cc5a"] as const;

/** A bush: a cluster of leafy spheres, plus flowers dotted over its top. */
function bushes(prefix: string, spots: { at: Vec3; size: number }[], seed: number): Record<string, Node> {
  const r = rng(seed);
  const balls: Instance[] = [];
  const flowers: Instance[] = [];
  for (const { at, size } of spots) {
    const n = 4 + Math.floor(r() * 3);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const d = size * lerp(0.2, 0.55, r());
      const s = size * lerp(0.45, 0.7, r());
      const c = add(at, [Math.cos(a) * d, s * 0.75 + r() * size * 0.25, Math.sin(a) * d * 0.7]);
      balls.push({ position: c, scale: [s, s * 0.9, s], color: pick(r, LEAVES) });
      // Flowers on the upper, front half of each ball.
      const fc = pick(r, BLOOMS);
      for (let k = 0; k < 7; k++) {
        const u = r() * Math.PI * 2;
        const v = lerp(0.15, 1.2, r());
        const p: Vec3 = [Math.cos(u) * Math.sin(v), Math.cos(v), Math.sin(u) * Math.sin(v)];
        flowers.push({ position: add(c, [p[0] * s * 0.98, p[1] * s * 0.88, p[2] * s * 0.98]), scale: [1, 0.7, 1].map((x) => x * lerp(0.7, 1.2, r())) as Vec3, color: r() < 0.75 ? fc : pick(r, BLOOMS) });
      }
    }
  }
  return {
    [`${prefix}bush`]: { mesh: { geometry: { sphere: { radius: 1, segments: 24 } }, material: "leaf", instances: { list: balls } } },
    [`${prefix}bush_bloom`]: { mesh: { geometry: { sphere: { radius: 0.035, segments: 8 } }, material: "bloom", instances: { list: flowers }, cast_shadows: false } },
  };
}

/** Grass tufts and loose flowers scattered on the lawn, kept clear of `clear` circles. */
function lawnDetail(prefix: string, area: { x: [number, number]; z: [number, number] }, count: number, seed: number, clear: { at: [number, number]; r: number }[] = [], ground = (_x: number, _z: number) => 0): Record<string, Node> {
  const r = rng(seed);
  const tufts: Instance[] = [];
  const stems: Instance[] = [];
  const heads: Instance[] = [];
  for (let i = 0; i < count; i++) {
    const x = lerp(area.x[0], area.x[1], r());
    const z = lerp(area.z[0], area.z[1], r());
    if (clear.some((c) => Math.hypot(x - c.at[0], z - c.at[1]) < c.r)) continue;
    const y = ground(x, z);
    const s = lerp(0.6, 1.3, r());
    tufts.push({ position: [x, y + 0.05 * s, z], rotation: [lerp(-12, 12, r()), r() * 360, lerp(-12, 12, r())], scale: [s, s, s], color: pick(r, GREENS) });
    if (r() < 0.14) {
      const h = lerp(0.08, 0.17, r());
      stems.push({ position: [x + 0.05, y + h / 2, z], scale: [1, h / 0.2, 1] });
      heads.push({ position: [x + 0.05, y + h, z], scale: [1, 0.65, 1], color: pick(r, BLOOMS) });
    }
  }
  return {
    [`${prefix}tufts`]: { mesh: { geometry: { cone: { radius: 0.035, height: 0.085, segments: 5 } }, material: "tuft", instances: { list: tufts }, cast_shadows: false } },
    [`${prefix}stems`]: { mesh: { geometry: { cylinder: { radius: 0.007, height: 0.2, segments: 5 } }, material: "leaf", instances: { list: stems.map((s) => ({ ...s, color: "#4f8f42" })) }, cast_shadows: false } },
    [`${prefix}flowers`]: { mesh: { geometry: { sphere: { radius: 0.04, segments: 10 } }, material: "bloom", instances: { list: heads }, cast_shadows: false } },
  };
}

/** Round, soft trees (a trunk and a cluster of crowns), for the background. */
function trees(prefix: string, spots: { at: Vec3; size: number }[], seed: number): Record<string, Node> {
  const r = rng(seed);
  const trunks: Instance[] = [];
  const crowns: Instance[] = [];
  for (const { at, size } of spots) {
    trunks.push({ position: add(at, [0, size * 0.9, 0]), scale: [size, size * 1.8, size] });
    for (let i = 0; i < 4; i++) {
      const a = r() * Math.PI * 2;
      const s = size * lerp(0.75, 1.05, r());
      crowns.push({ position: add(at, [Math.cos(a) * size * 0.45, size * lerp(2.1, 2.7, r()), Math.sin(a) * size * 0.35]), scale: [s, s * 0.92, s], color: pick(r, LEAVES) });
    }
  }
  return {
    [`${prefix}trunks`]: { mesh: { geometry: { cylinder: { radius: 0.14, height: 1, segments: 10 } }, material: "bark", instances: { list: trunks } } },
    [`${prefix}crowns`]: { mesh: { geometry: { sphere: { radius: 1, segments: 24 } }, material: "leaf", instances: { list: crowns } } },
  };
}

/** A round window: a coloured frame ring, glass and a cross bar. Faces +z. */
function roundWindow(prefix: string, at: Vec3, r: number, trim: string): Record<string, Node> {
  return {
    [`${prefix}frame`]: { transform: { position: at, rotation: [90, 0, 0] }, mesh: { geometry: { torus: { radius: r, tube: r * 0.2 } }, material: trim } },
    [`${prefix}glass`]: { transform: { position: add(at, [0, 0, -0.02]), rotation: [90, 0, 0] }, mesh: { geometry: { cylinder: { radius: r, height: 0.04, segments: 32 } }, material: "glass" } },
    [`${prefix}bar`]: { transform: { position: add(at, [0, 0, 0.01]) }, mesh: { geometry: { rounded_box: { size: [r * 2, r * 0.14, 0.04], radius: r * 0.05 } }, material: trim } },
    [`${prefix}sill`]: { transform: { position: add(at, [0, -r * 1.25, 0.05]) }, mesh: { geometry: { rounded_box: { size: [r * 2.2, 0.08, 0.2], radius: 0.035 } }, material: "trim_cream" } },
  };
}

/**
 * The little school: a cream tower with exposed bricks, an arched doorway with open doors,
 * a round blue roof and a clock; mint and peach wings with chunky roofs and round windows;
 * bunting, lamps, bushes in bloom and a stepping-stone path. Centred at `at`, facing +z.
 */
export function school(prefix: string, at: Vec3, pathTo: [number, number]): Record<string, Node> {
  const p = (v: Vec3): Vec3 => add(at, v);
  const n: Record<string, Node> = {};
  const r = rng(11);
  // Tower.
  n[`${prefix}tower`] = { transform: { position: p([0, 1.7, 0]) }, mesh: { geometry: { rounded_box: { size: [2.4, 3.4, 2.0], radius: 0.28 } }, material: "plaster" } };
  n[`${prefix}roof`] = { transform: { position: p([0, 3.32, 0]), scale: [1.42, 0.82, 1.2] }, mesh: { geometry: { sphere: { radius: 1, segments: 48 } }, material: "roof_blue" } };
  n[`${prefix}roof_rim`] = { transform: { position: p([0, 3.36, 0]) }, mesh: { geometry: { rounded_box: { size: [2.75, 0.2, 2.35], radius: 0.08 } }, material: "trim_cream" } };
  n[`${prefix}finial`] = { transform: { position: p([0, 4.32, 0]) }, mesh: { geometry: { sphere: { radius: 0.13, segments: 20 } }, material: "gold" } };
  n[`${prefix}spire`] = { transform: { position: p([0, 4.6, 0]) }, mesh: { geometry: { cone: { radius: 0.06, height: 0.42, segments: 12 } }, material: "gold" } };
  // Bricks showing through the plaster, in three patches.
  const bricks: Instance[] = [];
  for (const [cx, cy, cols, rows] of [[-0.85, 2.85, 3, 2], [0.8, 0.45, 2, 3], [0.95, 2.1, 2, 1]] as const)
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        if (r() < 0.2) continue;
        bricks.push({ position: p([cx + i * 0.25 + (j % 2) * 0.12, cy + j * 0.12, 1.0]), color: pick(r, ["#c8694a", "#d77a55", "#b85f43", "#de8a62"]) });
      }
  n[`${prefix}bricks`] = { mesh: { geometry: { rounded_box: { size: [0.22, 0.09, 0.06], radius: 0.02 } }, material: "brick", instances: { list: bricks } } };
  // The arched doorway, its trim, and two open doors.
  n[`${prefix}arch_trim`] = { transform: { position: p([0, 1.3, 1.0]), rotation: [90, 0, 0] }, mesh: { geometry: { cylinder: { radius: 0.62, height: 0.08, segments: 40 } }, material: "trim_cream" } };
  for (const s of [1, -1]) n[`${prefix}pillar${s > 0 ? "R" : "L"}`] = { transform: { position: p([0.56 * s, 0.65, 1.02]) }, mesh: { geometry: { rounded_box: { size: [0.14, 1.3, 0.12], radius: 0.04 } }, material: "trim_cream" } };
  n[`${prefix}doorway`] = { transform: { position: p([0, 0.65, 1.03]) }, mesh: { geometry: { rounded_box: { size: [1.0, 1.3, 0.06], radius: 0.02 } }, material: "doorway" } };
  n[`${prefix}doorway_top`] = { transform: { position: p([0, 1.3, 1.035]), rotation: [90, 0, 0] }, mesh: { geometry: { cylinder: { radius: 0.5, height: 0.06, segments: 40 } }, material: "doorway" } };
  const ang = 70;
  for (const s of [1, -1]) {
    const dx = 0.24 * Math.cos((ang * Math.PI) / 180);
    const dz = 0.24 * Math.sin((ang * Math.PI) / 180);
    n[`${prefix}door${s > 0 ? "R" : "L"}`] = { transform: { position: p([s * (0.5 + dx), 0.63, 1.06 + dz]), rotation: [0, -s * ang, 0] }, mesh: { geometry: { rounded_box: { size: [0.48, 1.24, 0.06], radius: 0.025 } }, material: "door" } };
    n[`${prefix}knob${s > 0 ? "R" : "L"}`] = { transform: { position: p([s * (0.5 + dx * 1.7), 0.62, 1.06 + dz * 1.7 + 0.04]) }, mesh: { geometry: { sphere: { radius: 0.03, segments: 10 } }, material: "gold" } };
  }
  n[`${prefix}step`] = { transform: { position: p([0, 0.05, 1.25]) }, mesh: { geometry: { rounded_box: { size: [1.5, 0.1, 0.5], radius: 0.04 } }, material: "stone" } };
  // A clock where a crest might go (our own design).
  n[`${prefix}clock_rim`] = { transform: { position: p([0, 2.55, 1.02]), rotation: [90, 0, 0] }, mesh: { geometry: { torus: { radius: 0.36, tube: 0.05 } }, material: "gold" } };
  n[`${prefix}clock`] = { transform: { position: p([0, 2.55, 1.0]), rotation: [90, 0, 0] }, mesh: { geometry: { cylinder: { radius: 0.36, height: 0.05, segments: 40 } }, material: "clock" } };
  n[`${prefix}hand_h`] = { transform: { position: p([0.06, 2.6, 1.04]), rotation: [0, 0, -60] }, mesh: { geometry: { rounded_box: { size: [0.04, 0.17, 0.02], radius: 0.008 } }, material: "ink" } };
  n[`${prefix}hand_m`] = { transform: { position: p([0, 2.66, 1.045]) }, mesh: { geometry: { rounded_box: { size: [0.03, 0.24, 0.02], radius: 0.008 } }, material: "ink" } };
  Object.assign(n, roundWindow(`${prefix}twl_`, p([-0.75, 1.95, 1.02]), 0.17, "trim_green"), roundWindow(`${prefix}twr_`, p([0.75, 1.95, 1.02]), 0.17, "trim_purple"));
  // Wings.
  for (const [s, wall, roof, trim] of [[-1, "mint", "roof_green", "trim_purple"], [1, "peach", "roof_purple", "trim_green"]] as const) {
    const w = s < 0 ? "L" : "R";
    n[`${prefix}wing${w}`] = { transform: { position: p([2.15 * s, 1.0, -0.2]) }, mesh: { geometry: { rounded_box: { size: [2.1, 2.0, 1.7], radius: 0.24 } }, material: wall } };
    n[`${prefix}wing${w}_roof`] = { transform: { position: p([2.2 * s, 2.15, -0.2]), rotation: [0, 0, 90], scale: [1, 1, 1.75] }, mesh: { geometry: { capsule: { radius: 0.6, length: 1.5 } }, material: roof } };
    for (const k of [-1, 1]) Object.assign(n, roundWindow(`${prefix}w${w}${k > 0 ? "a" : "b"}_`, p([2.15 * s + 0.5 * k, 1.05, 0.66]), 0.27, trim));
    // A flower box under the windows.
    n[`${prefix}wing${w}_box`] = { transform: { position: p([2.15 * s, 0.6, 0.78]) }, mesh: { geometry: { rounded_box: { size: [1.6, 0.18, 0.22], radius: 0.05 } }, material: "wood_paint" } };
  }
  // Bunting from the tower to each wing roof.
  const flags: Instance[] = [];
  const string: Instance[] = [];
  for (const s of [1, -1]) {
    const a: Vec3 = [1.1 * s, 3.05, 1.05];
    const b: Vec3 = [3.1 * s, 2.45, 0.75];
    const N = 9;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const q: Vec3 = [lerp(a[0], b[0], t), lerp(a[1], b[1], t) - Math.sin(t * Math.PI) * 0.28, lerp(a[2], b[2], t)];
      if (i < N) flags.push({ position: p(add(q, [0, -0.07, 0])), rotation: [180, 0, 0], color: pick(r, ["#ff8a8a", "#ffd166", "#7fd1ff", "#a88bff", "#8ee08e"]) });
      string.push({ position: p(q) });
    }
  }
  n[`${prefix}flags`] = { mesh: { geometry: { cone: { radius: 0.07, height: 0.15, segments: 3 } }, material: "pennant", instances: { list: flags }, cast_shadows: false } };
  n[`${prefix}string`] = { mesh: { geometry: { sphere: { radius: 0.012, segments: 6 } }, material: "string", instances: { list: string }, cast_shadows: false } };
  // Bushes in bloom along the front, and in the flower boxes.
  Object.assign(
    n,
    bushes(`${prefix}front_`, [
      ...[-3.4, -2.6, -1.8, -1.1].map((x) => ({ at: p([x, 0, 1.15]), size: 0.55 + r() * 0.12 })),
      ...[1.1, 1.8, 2.6, 3.4].map((x) => ({ at: p([x, 0, 1.15]), size: 0.55 + r() * 0.12 })),
      ...[-2.6, -1.7, 1.7, 2.6].map((x) => ({ at: p([x, 0.62, 0.78]), size: 0.18 })),
    ], 21),
  );
  // Lamps either side of the path.
  for (const s of [1, -1]) {
    const lp = p([1.0 * s, 0, 2.3]);
    n[`${prefix}lamp${s > 0 ? "R" : "L"}`] = { transform: { position: add(lp, [0, 0.7, 0]) }, mesh: { geometry: { cylinder: { radius: 0.04, height: 1.4, segments: 12 } }, material: "lamp" } };
    n[`${prefix}lamp${s > 0 ? "R" : "L"}_cap`] = { transform: { position: add(lp, [0, 1.55, 0]) }, mesh: { geometry: { cone: { radius: 0.13, height: 0.12, segments: 16 } }, material: "lamp" } };
    n[`${prefix}lamp${s > 0 ? "R" : "L"}_bulb`] = { transform: { position: add(lp, [0, 1.44, 0]) }, mesh: { geometry: { sphere: { radius: 0.08, segments: 16 } }, material: "bulb", cast_shadows: false } };
  }
  // Stepping stones from the door down to `pathTo`.
  const stones: Instance[] = [];
  const start = p([0, 0, 1.6]);
  const steps = Math.max(4, Math.round(Math.hypot(pathTo[0] - start[0], pathTo[1] - start[2]) / 0.48));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = lerp(start[0], pathTo[0], t) + Math.sin(t * 5) * 0.18;
    const z = lerp(start[2], pathTo[1], t);
    const s = lerp(0.85, 1.15, r());
    stones.push({ position: [x, 0.02, z], rotation: [0, r() * 360, 0], scale: [s * 1.25, 1, s], color: pick(r, STONES) });
  }
  n[`${prefix}stones`] = { mesh: { geometry: { cylinder: { radius: 0.2, height: 0.05, segments: 20 } }, material: "stone", instances: { list: stones } } };
  return n;
}

/** A white picket fence: one instanced row of pickets and two rails, from `a` to `b`. */
export function fence(prefix: string, a: Vec3, b: Vec3): Record<string, Node> {
  const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const yaw = (-Math.atan2(b[2] - a[2], b[0] - a[0]) * 180) / Math.PI;
  const k = Math.max(2, Math.round(l / 0.22));
  const pickets: Instance[] = [];
  for (let i = 0; i <= k; i++) {
    const t = i / k;
    pickets.push({ position: [lerp(a[0], b[0], t), a[1] + 0.32, lerp(a[2], b[2], t)], rotation: [0, yaw, 0] });
  }
  const mid: Vec3 = [(a[0] + b[0]) / 2, a[1], (a[2] + b[2]) / 2];
  return {
    [`${prefix}pickets`]: { mesh: { geometry: { rounded_box: { size: [0.09, 0.64, 0.04], radius: 0.018 } }, material: "wood_paint", instances: { list: pickets } } },
    [`${prefix}rail0`]: { transform: { position: add(mid, [0, 0.2, -0.03]), rotation: [0, yaw, 0] }, mesh: { geometry: { rounded_box: { size: [l, 0.06, 0.03], radius: 0.012 } }, material: "wood_paint" } },
    [`${prefix}rail1`]: { transform: { position: add(mid, [0, 0.46, -0.03]), rotation: [0, yaw, 0] }, mesh: { geometry: { rounded_box: { size: [l, 0.06, 0.03], radius: 0.012 } }, material: "wood_paint" } },
  };
}

/** The school garden: lawn, the school behind, the old tree, bushes, flowers, a fence and soft trees. */
export function gardenSet(prefix: string): Record<string, Node> {
  return {
    [`${prefix}ground`]: { transform: { position: [0, -0.05, 0] }, mesh: { geometry: { cylinder: { radius: 40, height: 0.1, segments: 64 } }, material: "lawn", cast_shadows: false } },
    ...school(`${prefix}school_`, [0.9, 0, -7.2], [0.3, 0.9]),
    ...fence(`${prefix}fenceL_`, [-6.5, 0, -3.6], [-1.2, 0, -3.3]),
    ...fence(`${prefix}fenceR_`, [2.4, 0, -3.3], [7.5, 0, -3.7]),
    // The old tree, on the left.
    [`${prefix}trunk`]: { transform: { position: [-2.6, 1.1, -2.6], rotation: [0, 0, 6] }, mesh: { geometry: { cylinder: { radius: 0.28, height: 2.4, segments: 20 } }, material: "bark" } },
    [`${prefix}root`]: { transform: { position: [-2.6, 0.1, -2.6], scale: [1, 0.35, 1] }, mesh: { geometry: { sphere: { radius: 0.55, segments: 24 } }, material: "bark" } },
    ...trees(`${prefix}old_`, [{ at: [-2.75, 0.2, -2.7], size: 1.15 }], 3),
    // Mushrooms and stones by the tree.
    [`${prefix}mush0`]: { transform: { position: [1.5, 0.08, -0.6] }, mesh: { geometry: { cylinder: { radius: 0.03, height: 0.16, segments: 8 } }, material: "stem_pale" } },
    [`${prefix}cap0`]: { transform: { position: [1.5, 0.17, -0.6], scale: [1, 0.55, 1] }, mesh: { geometry: { sphere: { radius: 0.09, segments: 16 } }, material: "cap" } },
    [`${prefix}mush1`]: { transform: { position: [1.75, 0.05, -0.35] }, mesh: { geometry: { cylinder: { radius: 0.02, height: 0.1, segments: 8 } }, material: "stem_pale" } },
    [`${prefix}cap1`]: { transform: { position: [1.75, 0.11, -0.35], scale: [1, 0.55, 1] }, mesh: { geometry: { sphere: { radius: 0.06, segments: 16 } }, material: "cap" } },
    // Flower pots by the path.
    [`${prefix}pot0`]: { transform: { position: [-0.75, 0.13, -1.6] }, mesh: { geometry: { cylinder: { radius: 0.13, height: 0.26, segments: 20 } }, material: "pot" } },
    [`${prefix}pot1`]: { transform: { position: [1.5, 0.11, -2.3] }, mesh: { geometry: { cylinder: { radius: 0.11, height: 0.22, segments: 20 } }, material: "pot" } },
    ...bushes(`${prefix}pots_`, [{ at: [-0.75, 0.24, -1.6], size: 0.17 }, { at: [1.5, 0.2, -2.3], size: 0.15 }], 5),
    ...bushes(`${prefix}side_`, [{ at: [-4.6, 0, -1.6], size: 0.8 }, { at: [4.4, 0, -1.2], size: 0.75 }, { at: [-3.6, 0, 1.4], size: 0.6 }, { at: [3.8, 0, 1.6], size: 0.55 }, { at: [5.8, 0, -2.6], size: 0.7 }, { at: [-6.2, 0, -2.4], size: 0.75 }], 9),
    ...lawnDetail(`${prefix}lawn_`, { x: [-7, 7], z: [-3.2, 4] }, 1500, 13, [{ at: [0, 0], r: 0.9 }, { at: [0.6, 0], r: 0.5 }]),
    ...trees(`${prefix}far_`, [
      { at: [-8, 0, -10], size: 1.4 }, { at: [-5.5, 0, -12], size: 1.6 }, { at: [6.5, 0, -11], size: 1.5 }, { at: [9.5, 0, -9], size: 1.3 },
      { at: [-11, 0, -7], size: 1.2 }, { at: [12, 0, -13], size: 1.7 }, { at: [3.5, 0, -14], size: 1.8 }, { at: [-2, 0, -15], size: 1.9 },
    ], 17),
  };
}

/** The meadow hill above the school: a soft rise with bushes, rocks, flowers, a fence and trees below. */
export function hillSet(prefix: string): Record<string, Node> {
  // The hill top sits at y = 0 under Pip; it falls away on every side (a flattened sphere, radius 20, scale y 0.18).
  const ground = (x: number, z: number) => -3.6 + 0.18 * Math.sqrt(Math.max(0, 400 - x * x - z * z));
  return {
    [`${prefix}ground`]: { transform: { position: [0, -3.6, 0], scale: [1, 0.18, 1] }, mesh: { geometry: { sphere: { radius: 20, segments: 96 } }, material: "lawn", cast_shadows: false } },
    [`${prefix}rock`]: { transform: { position: [-1.1, 0.05, -0.6], scale: [1.3, 0.7, 1] }, mesh: { geometry: { icosahedron: { radius: 0.38, detail: 2 } }, material: "stone" } },
    ...fence(`${prefix}fence_`, [2.4, ground(2.4, -2.4) - 0.02, -2.4], [4.6, ground(4.6, -1.6) - 0.02, -1.6]),
    ...bushes(`${prefix}b_`, [{ at: [-2.4, ground(-2.4, -1.8), -1.8], size: 0.6 }, { at: [2.0, ground(2, 1.2), 1.2], size: 0.45 }, { at: [-3.4, ground(-3.4, 1.4), 1.4], size: 0.5 }, { at: [3.6, ground(3.6, -3.4), -3.4], size: 0.65 }], 31),
    ...lawnDetail(`${prefix}lawn_`, { x: [-6, 6], z: [-6, 5] }, 1300, 37, [{ at: [0, 0], r: 0.7 }], ground),
    ...trees(`${prefix}far_`, [
      { at: [-9, ground(-9, -9) - 0.3, -9], size: 1.3 }, { at: [-6, ground(-6, -12) - 0.3, -12], size: 1.5 }, { at: [7, ground(7, -10) - 0.3, -10], size: 1.4 },
      { at: [11, ground(11, -6) - 0.3, -6], size: 1.2 }, { at: [2, ground(2, -15) - 0.3, -15], size: 1.7 }, { at: [-12, ground(-12, -3) - 0.3, -3], size: 1.2 },
    ], 41),
  };
}
