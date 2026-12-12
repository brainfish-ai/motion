/**
 * HAND-AUTHORED model (written by a person with an AI assistant in an
 * editor; not output of the Motion scene model).
 *
 * Pip the fox: a small, round, plush fox cub built entirely in TypeScript
 * with `@motion-sdk/scene/model`, exported as rigged glTF. An original
 * character: no scanned, traced or third-party source. It replaces the toy
 * Pip in "Pip and the Little Star" and keeps Pip's file layout and names, so
 * scenes written for one work with the other:
 *
 * - `foxBody()`: one skinned glTF. Torso, cream chest, arms, dark paws, legs,
 *   dark feet, a bushy tail with a cream tip, and a little blue backpack with
 *   straps, bound to one skeleton. Clips (all seamless loops): `idle`,
 *   `wave`, `cheer`, `shrug` (arms and tail) and `walk` (legs, arms, tail
 *   and a bob in the hips).
 * - `foxHead()`: the head, origin at the neck. Pointed ears with dark tips
 *   and pink insides, a cream muzzle and cheek ruff, a glossy nose. The
 *   mouth has shape keys `smile`, `open`, `oh`; the brows `raise`, `worry`.
 * - `foxEyes()`: big glossy eyes plus their catchlights (`eyes`, `shine`),
 *   origin at the middle of the head. Both parts have the shape keys
 *   `blink`, `happy` and `wide`, and a `blink` clip that blinks now and then.
 *
 *   node examples/ts/fox-character.ts   # apps/docs/public/showcase/fox/{body,head,eyes}.glb
 */
import { mkdirSync, writeFileSync } from "node:fs";
import type { Material } from "@motion-sdk/scene";
import {
  deform,
  ellipsoid,
  lathe,
  merge,
  quat,
  rotationBetween,
  skinWeights,
  toGlb,
  toMesh,
  transform,
  translation,
  mat4Mul,
  weld,
  sdCapsule,
  sdEllipsoid,
  sdUnion,
  smooth as relax,
  surfaceNets,
  type SDF,
  type GlbJoint,
  type GlbJointKeys,
  type GlbSkin,
  type Mesh,
  type Poly,
  type V3,
} from "@motion-sdk/scene/model";

const smooth = { crease: 180, uv: "box" as const };
/** Fur UVs: a flat projection from the front, one tile of the fur normal map every 8 cm (strands run down the body). */
const FUR_TILE = 0.08;
const withUv = (m: Mesh): Mesh => {
  const n = m.positions.length / 3;
  const uvs = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    uvs[i * 2] = m.positions[i * 3] / FUR_TILE + 0.37;
    uvs[i * 2 + 1] = -m.positions[i * 3 + 1] / FUR_TILE + 0.21;
  }
  return { ...m, uvs };
};
const mesh = (p: Poly): Mesh => withUv(toMesh(p, smooth));
const shape = (base: Poly, name: string, fn: (v: V3) => V3) => {
  const m = mesh(deform(base, fn));
  return { name, positions: m.positions, normals: m.normals };
};
const blob = (r: V3, c: V3, div = 8): Poly => {
  const p = weld(ellipsoid(r[0], r[1], r[2], div));
  return { ...p, verts: p.verts.map((v) => [v[0] + c[0], v[1] + c[1], v[2] + c[2]] as V3) };
};
/** A rounded box (a superellipsoid): `k` near 1 is a sphere, smaller is boxier. */
const pillow = (r: V3, c: V3, k = 0.45, div = 10): Poly => {
  const p = weld(ellipsoid(1, 1, 1, div));
  const f = (x: number) => Math.sign(x) * Math.abs(x) ** k;
  return { ...p, verts: p.verts.map(([x, y, z]) => [f(x) * r[0] + c[0], f(y) * r[1] + c[1], f(z) * r[2] + c[2]] as V3) };
};
/** Mesh an implicit shape (smooth unions blend like clay) into a smooth surface. */
const sculpt = (f: SDF, min: V3, max: V3, voxel = 0.011): Poly => relax(surfaceNets(f, { min, max, voxel }), 3);
/**
 * Split one surface into two parts by face, where `g` (a smooth mask, negative inside) is
 * negative at the face's centre, and the rest. The boundary vertices are slid along the
 * surface `f` onto `g = 0`, so the colours meet on a smooth line instead of voxel steps.
 */
function split(p: Poly, f: SDF, g: (x: number, y: number, z: number) => number): [Poly, Poly] {
  const a: number[][] = [];
  const b: number[][] = [];
  const side = new Map<number, number>();
  for (const face of p.faces) {
    let cx = 0, cy = 0, cz = 0;
    for (const i of face) {
      cx += p.verts[i][0] / face.length;
      cy += p.verts[i][1] / face.length;
      cz += p.verts[i][2] / face.length;
    }
    const inside = g(cx, cy, cz) < 0;
    (inside ? a : b).push(face);
    for (const i of face) side.set(i, (side.get(i) ?? 0) | (inside ? 1 : 2));
  }
  const e = 1e-3;
  const grad = (h: SDF, v: V3): V3 => [
    (h(v[0] + e, v[1], v[2]) - h(v[0] - e, v[1], v[2])) / (2 * e),
    (h(v[0], v[1] + e, v[2]) - h(v[0], v[1] - e, v[2])) / (2 * e),
    (h(v[0], v[1], v[2] + e) - h(v[0], v[1], v[2] - e)) / (2 * e),
  ];
  const verts = p.verts.map((v, i) => {
    if (side.get(i) !== 3) return v;
    let q: V3 = [...v];
    for (let it = 0; it < 6; it++) {
      const n = grad(f, q);
      const nl = Math.hypot(...n) || 1;
      const nn: V3 = [n[0] / nl, n[1] / nl, n[2] / nl];
      const gg = grad(g, q);
      const d = gg[0] * nn[0] + gg[1] * nn[1] + gg[2] * nn[2];
      const t: V3 = [gg[0] - d * nn[0], gg[1] - d * nn[1], gg[2] - d * nn[2]];
      const t2 = t[0] * t[0] + t[1] * t[1] + t[2] * t[2];
      if (t2 < 1e-12) break;
      let k = -g(...q) / t2;
      const step = Math.abs(k) * Math.sqrt(t2);
      if (step > 0.008) k *= 0.008 / step;
      q = [q[0] + t[0] * k, q[1] + t[1] * k, q[2] + t[2] * k];
      const fd = f(...q);
      q = [q[0] - nn[0] * fd, q[1] - nn[1] * fd, q[2] - nn[2] * fd];
    }
    return q;
  });
  return [{ verts, faces: a }, { verts, faces: b }];
}
const at = (o: V3, d: V3, k: number): V3 => [o[0] + d[0] * k, o[1] + d[1] * k, o[2] + d[2] * k];

function capsule(a: V3, b: V3, r: number, r2 = r, rings = 6, segments = 18): Poly {
  const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = Math.hypot(...d);
  const prof: [number, number][] = [[0, -r]];
  for (let i = 1; i <= rings; i++) {
    const t = (i / rings) * (Math.PI / 2);
    prof.push([Math.sin(t) * r, -Math.cos(t) * r]);
  }
  for (let i = 1; i <= 3; i++) prof.push([r + ((r2 - r) * i) / 4, (l * i) / 4]);
  for (let i = 0; i < rings; i++) {
    const t = (i / rings) * (Math.PI / 2);
    prof.push([Math.cos(t) * r2, l + Math.sin(t) * r2]);
  }
  prof.push([0, l + r2]);
  return transform(lathe(prof, { segments }), mat4Mul(translation(a), rotationBetween([0, 1, 0], [d[0] / l, d[1] / l, d[2] / l])));
}

// ------------------------------------------------------------------ body

/** Where the neck meets the torso: put the head node here. */
export const NECK: V3 = [0, 0.6, 0];

const ARM_OUT = (16 * Math.PI) / 180;
const DOWN: V3 = [Math.sin(ARM_OUT), -Math.cos(ARM_OUT), 0];
const UPPER = 0.11;
const FORE = 0.1;
const arm = (s: number): V3 => [DOWN[0] * s, DOWN[1], 0];
const SHOULDER_L: V3 = [0.15, 0.53, 0.01];

export const skeleton: GlbJoint[] = [
  { name: "root", offset: [0, 0, 0] },
  { name: "hips", parent: "root", offset: [0, 0.3, 0] },
  { name: "spine", parent: "hips", offset: [0, 0.13, 0] },
  { name: "neck", parent: "spine", offset: [0, 0.17, 0] },
  { name: "shoulder_l", parent: "spine", offset: [0.15, 0.1, 0.01] },
  { name: "elbow_l", parent: "shoulder_l", offset: arm(1).map((x) => x * UPPER) as V3 },
  { name: "wrist_l", parent: "elbow_l", offset: arm(1).map((x) => x * FORE) as V3 },
  { name: "shoulder_r", parent: "spine", offset: [-0.15, 0.1, 0.01] },
  { name: "elbow_r", parent: "shoulder_r", offset: arm(-1).map((x) => x * UPPER) as V3 },
  { name: "wrist_r", parent: "elbow_r", offset: arm(-1).map((x) => x * FORE) as V3 },
  { name: "leg_l", parent: "hips", offset: [0.085, 0, 0] },
  { name: "foot_l", parent: "leg_l", offset: [0, -0.24, 0] },
  { name: "leg_r", parent: "hips", offset: [-0.085, 0, 0] },
  { name: "foot_r", parent: "leg_r", offset: [0, -0.24, 0] },
  { name: "tail1", parent: "hips", offset: [0, -0.06, -0.15] },
  { name: "tail2", parent: "tail1", offset: [0, 0.07, -0.15] },
  { name: "tail3", parent: "tail2", offset: [0, 0.15, -0.06] },
  { name: "tail4", parent: "tail3", offset: [0, 0.12, 0.04] },
];

/** The torso as one soft shape, and the cream bib down its front. */
function torsoAndChest(): [Poly, Poly, Poly] {
  const core = sdUnion(0.08, sdEllipsoid([0, 0.37, 0], [0.19, 0.15, 0.17]), sdEllipsoid([0, 0.5, 0.005], [0.14, 0.13, 0.13]), sdCapsule([0, 0.5, 0], [0, 0.64, 0], 0.08));
  // A ruff of little fur tufts at the top of the chest.
  const ruff: SDF[] = [
    sdCapsule([0, 0.585, 0.1], [0, 0.53, 0.15], 0.036, 0.022),
    ...[1, -1].flatMap((s) => [sdCapsule([0.045 * s, 0.59, 0.095], [0.065 * s, 0.54, 0.14], 0.03, 0.02), sdCapsule([0.08 * s, 0.6, 0.075], [0.105 * s, 0.56, 0.11], 0.026, 0.018)]),
  ];
  const f = sdUnion(0.035, core, ...ruff);
  const body = sculpt(f, [-0.25, 0.18, -0.24], [0.25, 0.7, 0.24], 0.012);
  const [bib, furAll] = split(body, f, (x, y, z) => Math.max((x / 0.11) ** 2 + ((y - 0.43) / (y < 0.43 ? 0.15 : 0.19)) ** 2 - 1, (0.05 - z) * 10));
  // A slightly deeper orange down the back.
  const [back, fur] = split(furAll, f, (x, y, z) => z + 0.07);
  return [fur, bib, back];
}

function arms(): Poly {
  const parts: Poly[] = [];
  for (const s of [1, -1]) {
    const sh: V3 = [SHOULDER_L[0] * s, SHOULDER_L[1], SHOULDER_L[2]];
    const d: V3 = [DOWN[0] * s, DOWN[1], 0];
    const el = at(sh, d, UPPER);
    parts.push(capsule(sh, el, 0.055, 0.05), capsule(el, at(el, d, FORE - 0.01), 0.05, 0.047));
  }
  return merge(...parts);
}

function paws(): Poly {
  const parts: Poly[] = [];
  for (const s of [1, -1]) {
    const d: V3 = [DOWN[0] * s, DOWN[1], 0];
    const c = at([SHOULDER_L[0] * s, SHOULDER_L[1], SHOULDER_L[2]], d, UPPER + FORE + 0.025);
    // An open mitten paw: a flattened pad with three round toes at the end.
    parts.push(blob([0.052, 0.056, 0.04], c, 7));
    const side: V3 = [-d[1], d[0], 0];
    for (const k of [-1, 0, 1]) parts.push(blob([0.021, 0.022, 0.024], [c[0] + d[0] * 0.045 + side[0] * 0.03 * k, c[1] + d[1] * 0.045 + side[1] * 0.03 * k - Math.abs(k) * d[1] * -0.008, c[2] + 0.006], 5));
  }
  return merge(...parts);
}

/** Short legs that narrow to a little ankle above the feet. */
const legs = (): Poly => merge(capsule([0.085, 0.085, 0.005], [0.085, 0.3, 0], 0.048, 0.076, 6, 20), capsule([-0.085, 0.085, 0.005], [-0.085, 0.3, 0], 0.048, 0.076, 6, 20));

const feet = (): Poly =>
  merge(...[1, -1].map((s) => deform(blob([0.072, 0.06, 0.095], [0.085 * s, 0.055, 0.03], 8), ([x, y, z]) => [x, Math.max(y, 0.004), z])));

/** Points along the tail's curve, from the hips out to the tip. */
const TAIL: V3[] = [[0, 0.24, -0.13], [-0.06, 0.25, -0.26], [-0.15, 0.32, -0.33], [-0.24, 0.43, -0.33], [-0.3, 0.55, -0.28], [-0.31, 0.63, -0.22]];
const TAIL_R = [0.05, 0.115, 0.15, 0.145, 0.105, 0.035];
/** The bushy tail as one soft shape, and its cream tip. */
function tailAndTip(): [Poly, Poly] {
  const segs: SDF[] = [];
  for (let i = 0; i < TAIL.length - 1; i++) segs.push(sdCapsule(TAIL[i], TAIL[i + 1], TAIL_R[i], TAIL_R[i + 1]));
  // Spiky clumps of fur fan out around the tip.
  const t4 = TAIL[TAIL.length - 2];
  const t5 = TAIL[TAIL.length - 1];
  const tufts: SDF[] = [
    [0, 0.07, 0.05],
    [0.05, 0.05, 0.03],
    [-0.06, 0.05, 0.02],
    [0.02, 0.04, 0.08],
    [-0.03, 0.08, 0.0],
  ].map(([x, y, z]) => sdCapsule([t4[0] + x * 0.3, t4[1] + y * 0.3, t4[2] + z * 0.3], [t5[0] + x, t5[1] + y, t5[2] + z], 0.055, 0.03));
  const f = sdUnion(0.045, sdUnion(0.06, ...segs), ...tufts);
  const tail = sculpt(f, [-0.5, 0.1, -0.65], [0.2, 0.95, 0.0], 0.013);
  const tip = TAIL[TAIL.length - 2];
  const [cream, fur] = split(tail, f, (x, y, z) => Math.hypot(x - tip[0], y - tip[1], z - tip[2]) - 0.13);
  return [fur, cream];
}

const PACK_C: V3 = [0, 0.43, -0.235];
const pack = (): Poly => merge(pillow([0.13, 0.135, 0.075], PACK_C, 0.42, 12), pillow([0.085, 0.06, 0.03], [0, 0.39, -0.31], 0.45, 8));
const packFlap = (): Poly => pillow([0.135, 0.05, 0.08], [0, 0.545, -0.235], 0.4, 10);
function straps(): Poly {
  const parts: Poly[] = [];
  for (const s of [1, -1]) {
    const a: V3 = [0.075 * s, 0.56, -0.17];
    const b: V3 = [0.1 * s, 0.615, -0.02];
    const c: V3 = [0.105 * s, 0.57, 0.1];
    const d: V3 = [0.115 * s, 0.42, 0.155];
    parts.push(capsule(a, b, 0.018, 0.018, 3, 10), capsule(b, c, 0.018, 0.018, 3, 10), capsule(c, d, 0.018, 0.018, 3, 10));
  }
  // A buckle on the flap.
  parts.push(pillow([0.025, 0.02, 0.012], [0, 0.505, -0.315], 0.4, 6));
  return merge(...parts);
}

type Keys = Record<string, GlbJointKeys>;
const rot = (...eulers: V3[]): GlbJointKeys => ({ rotation: eulers.map(quat) });
const tailSway = (deg: number, n = 3): Keys => ({
  tail1: rot(...Array.from({ length: n }, (_, i) => [0, ((i % 2 ? -1 : 1) * deg) / 2, 0] as V3)),
  tail2: rot(...Array.from({ length: n }, (_, i) => [0, (i % 2 ? -1 : 1) * deg, 0] as V3)),
  tail3: rot(...Array.from({ length: n }, (_, i) => [0, (i % 2 ? -1 : 1) * deg * 1.2, (i % 2 ? 1 : -1) * 4] as V3)),
});

function clips() {
  const idle: Keys = {
    shoulder_l: rot([0, 0, 2], [-4, 0, 4], [0, 0, 2]),
    shoulder_r: rot([0, 0, -2], [3, 0, -4], [0, 0, -2]),
    elbow_l: rot([-8, 0, 0], [-12, 0, 0], [-8, 0, 0]),
    elbow_r: rot([-8, 0, 0], [-12, 0, 0], [-8, 0, 0]),
    ...tailSway(9),
  };
  // The tail sways at half the arm rate in idle; keys at 0, 1.6, 3.2 s.
  idle.tail1 = rot([0, 5, 0], [0, -5, 0], [0, 5, 0]);
  const wave: Keys = {
    shoulder_l: rot([0, 0, 3], [-3, 0, 5], [0, 0, 3]),
    shoulder_r: rot([-44, 0, -166], [-46, 0, -172], [-44, 0, -166]),
    elbow_r: rot([0, 0, -12], [0, 0, 16], [0, 0, -12]),
    wrist_r: rot([0, 0, -14], [0, 0, 16], [0, 0, -14]),
    elbow_l: rot([-8, 0, 0], [-12, 0, 0], [-8, 0, 0]),
    ...tailSway(14),
  };
  const cheer: Keys = {
    shoulder_l: rot([-10, 0, 124], [-16, 0, 138], [-10, 0, 124]),
    shoulder_r: rot([-10, 0, -124], [-16, 0, -138], [-10, 0, -124]),
    elbow_l: rot([0, 0, 18], [0, 0, 4], [0, 0, 18]),
    elbow_r: rot([0, 0, -18], [0, 0, -4], [0, 0, -18]),
    ...tailSway(20),
  };
  const shrug: Keys = {
    shoulder_l: { ...rot([-10, 0, 20], [-14, 0, 26], [-10, 0, 20]), translation: [[0.15, 0.1, 0.01], [0.15, 0.12, 0.01], [0.15, 0.1, 0.01]] },
    shoulder_r: { ...rot([-10, 0, -20], [-14, 0, -26], [-10, 0, -20]), translation: [[-0.15, 0.1, 0.01], [-0.15, 0.12, 0.01], [-0.15, 0.1, 0.01]] },
    elbow_l: rot([-70, -10, 48], [-74, -14, 56], [-70, -10, 48]),
    elbow_r: rot([-70, 10, -48], [-74, 14, -56], [-70, 10, -48]),
    wrist_l: rot([0, 0, 20], [0, 0, 28], [0, 0, 20]),
    wrist_r: rot([0, 0, -20], [0, 0, -28], [0, 0, -20]),
    tail1: rot([0, 0, 0], [8, 0, 0], [0, 0, 0]),
  };
  // walk: a 0.8 s stride, keys every 0.2 s (contact, pass, contact, pass, contact). The hips stay put, so the
  // head (its own node at the neck) never drifts off the body.
  const walk: Keys = {
    leg_l: rot([-26, 0, 0], [0, 0, 0], [26, 0, 0], [0, 0, 0], [-26, 0, 0]),
    leg_r: rot([26, 0, 0], [0, 0, 0], [-26, 0, 0], [0, 0, 0], [26, 0, 0]),
    foot_l: rot([10, 0, 0], [-20, 0, 0], [0, 0, 0], [10, 0, 0], [10, 0, 0]),
    foot_r: rot([0, 0, 0], [10, 0, 0], [10, 0, 0], [-20, 0, 0], [0, 0, 0]),
    shoulder_l: rot([22, 0, 6], [0, 0, 6], [-22, 0, 6], [0, 0, 6], [22, 0, 6]),
    shoulder_r: rot([-22, 0, -6], [0, 0, -6], [22, 0, -6], [0, 0, -6], [-22, 0, -6]),
    tail1: rot([0, -10, 0], [0, 0, 0], [0, 10, 0], [0, 0, 0], [0, -10, 0]),
    tail2: rot([0, -14, 0], [0, 0, 0], [0, 14, 0], [0, 0, 0], [0, -14, 0]),
    tail3: rot([0, -16, 0], [0, 0, 0], [0, 16, 0], [0, 0, 0], [0, -16, 0]),
  };
  return [
    { name: "idle", times: [0, 1.6, 3.2], joints: idle },
    { name: "wave", times: [0, 0.6, 1.2], joints: wave },
    { name: "cheer", times: [0, 0.45, 0.9], joints: cheer },
    { name: "shrug", times: [0, 0.8, 1.6], joints: shrug },
    { name: "walk", times: [0, 0.2, 0.4, 0.6, 0.8], joints: walk },
  ];
}

/** Body parts and the material each one wears. */
export const BODY_PARTS = {
  fur: "fur",
  fur_dark: "fur_dark",
  cream: "cream",
  socks: "socks",
  pack: "pack",
  pack_trim: "pack_dark",
} as const;

type Part = { name: string; mesh: Mesh; skin: GlbSkin };

/** One part from several that wear the same material, so a take is a handful of draws, not one per limb. */
function combine(name: string, parts: Part[]): Part {
  const cat = <T extends Float32Array | Uint8Array>(make: (n: number) => T, get: (q: Part) => T): T => {
    const out = make(parts.reduce((n, q) => n + get(q).length, 0));
    let o = 0;
    for (const q of parts) (out.set(get(q), o), (o += get(q).length));
    return out;
  };
  const indices = new Uint32Array(parts.reduce((n, q) => n + q.mesh.indices.length, 0));
  let o = 0;
  let base = 0;
  for (const q of parts) {
    for (let i = 0; i < q.mesh.indices.length; i++) indices[o + i] = q.mesh.indices[i] + base;
    o += q.mesh.indices.length;
    base += q.mesh.positions.length / 3;
  }
  const f32 = (n: number) => new Float32Array(n);
  return {
    name,
    mesh: { positions: cat(f32, (q) => q.mesh.positions), normals: cat(f32, (q) => q.mesh.normals), uvs: cat(f32, (q) => q.mesh.uvs), indices },
    skin: { joints: cat((n) => new Uint8Array(n), (q) => q.skin.joints as Uint8Array), weights: cat(f32, (q) => q.skin.weights) },
  };
}

/** The body: parts in `BODY_PARTS`; clips `idle`, `wave`, `cheer`, `shrug`, `walk`. */
export function foxBody(): Uint8Array {
  const part = (name: string, p: Poly, bones: string[], blend = 0.05): Part => {
    const m = mesh(p);
    return { name, mesh: m, skin: skinWeights(m, skeleton, bones, blend) };
  };
  const armBones = ["shoulder_l", "elbow_l", "wrist_l", "shoulder_r", "elbow_r", "wrist_r"];
  const tailBones = ["tail1", "tail2", "tail3"];
  const [torsoFur, bib, torsoBack] = torsoAndChest();
  const [tailFur, tailCream] = tailAndTip();
  return toGlb(
    [
      combine("fur", [part("torso", torsoFur, ["spine"]), part("arms", arms(), armBones, 0.03), part("legs", legs(), ["leg_l", "leg_r"]), part("tail", tailFur, tailBones, 0.08)]),
      part("fur_dark", torsoBack, ["spine"]),
      combine("cream", [part("chest", bib, ["spine"]), part("tail_tip", tailCream, tailBones, 0.08)]),
      combine("socks", [part("paws", paws(), ["wrist_l", "wrist_r"]), part("feet", feet(), ["foot_l", "foot_r"])]),
      part("pack", pack(), ["spine"]),
      combine("pack_trim", [part("pack_flap", packFlap(), ["spine"]), part("straps", straps(), ["spine"])]),
    ],
    { skeleton, clips: clips() },
  );
}

// ------------------------------------------------------------------ head

/** Middle of the head, relative to the neck: put the eyes node here. */
export const HEAD_CENTER: V3 = [0, 0.28, 0];
const HEAD: V3 = [0.3, 0.27, 0.26];
const onFace = (x: number, y: number, lift = 0): V3 => {
  const k = 1 - (x / HEAD[0]) ** 2 - (y / HEAD[1]) ** 2;
  return [x, y + HEAD_CENTER[1], HEAD[2] * Math.sqrt(Math.max(0, k)) + lift];
};

/** Ear placement: a flattened cone stands on +y, tilted out and a little back. */
/** The ears stand on top of the head, pointing up and a little out; their lower part is buried in the skull, so there is no gap. */
const earMat = (s: number, dz = 0) =>
  mat4Mul(translation([0.14 * s, 0.44, -0.03]), mat4Mul(rotationBetween([0, 1, 0], [0.24 * s, 1, 0.03]), translation([0, 0, dz])));
const EAR_H = 0.4;
/** A tall, softly pointed ear. `grow` thickens it, `from` keeps only the part above that height (0 to 1). */
function ear(s: number, grow = 0, from = 0, flat = 0.42, dz = 0, width = 0.108): Poly {
  const prof: [number, number][] = [];
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const t = from + ((1 - from) * i) / n;
    // Round at the base, straight sides, a soft rounded point at the top.
    // Full width through the buried base, then straight sides to a soft point.
    const r = width * Math.sin(Math.min(1, (1 - t) * 1.25) * (Math.PI / 2)) ** 0.8 * (1 - 0.25 * Math.max(0, t - 0.2)) + grow;
    prof.push([Math.max(0.002, r), t * EAR_H]);
  }
  if (from > 0) prof.unshift([0, from * EAR_H]);
  prof.push([0, EAR_H + grow]);
  return transform(deform(lathe(prof, { segments: 28 }), ([x, y, z]) => [x, y, z * flat]), earMat(s, dz));
}
/** Fluffy cream tufts poking out of the inner ear, in ear space (y up the ear, z out the front). */
function earTufts(s: number): Poly {
  // Soft, rounded clumps (no needles), starting just above where the ear leaves the head.
  const t = (a: V3, b: V3, r: number) => capsule(a, b, r, r * 0.55, 4, 10);
  const local = merge(
    t([0, 0.1, 0.028], [0.025, 0.2, 0.05], 0.03),
    t([-0.025, 0.1, 0.028], [-0.04, 0.18, 0.045], 0.024),
    t([0.03, 0.09, 0.028], [0.055, 0.16, 0.045], 0.022),
    t([0.005, 0.14, 0.03], [0.0, 0.24, 0.045], 0.02),
  );
  return transform(local, earMat(s));
}

export const HEAD_PARTS = {
  fur: "fur",
  cream: "cream",
  dark: "socks",
  nose: "nose",
  mouth: "mouth",
  tongue: "tongue",
} as const;

/** Snout axis, from where it leaves the face to its tip. */
const SNOUT_A: V3 = [0, HEAD_CENTER[1] - 0.085, 0.13];
const SNOUT_B: V3 = [0, HEAD_CENTER[1] - 0.105, 0.3];
/** Mouth centre on the face plane (x, y); the decals below are projected onto the head. */
const MOUTH: [number, number] = [0, HEAD_CENTER[1] - 0.165];

/** The head shape: skull, jaw, a pointed snout, flaring cheek tufts and a crown tuft, blended like clay. */
function headField(): SDF {
  const c = HEAD_CENTER;
  // Soft, fluffy cheeks: a few rounded clumps flaring out at jaw level (no needle points).
  const cheeks: SDF[] = [1, -1].flatMap((s) => [
    sdCapsule([0.18 * s, c[1] - 0.08, 0.07], [0.35 * s, c[1] - 0.12, 0.0], 0.09, 0.062),
    sdCapsule([0.16 * s, c[1] - 0.14, 0.08], [0.31 * s, c[1] - 0.2, 0.02], 0.075, 0.056),
    sdCapsule([0.19 * s, c[1] - 0.03, 0.03], [0.33 * s, c[1] - 0.05, -0.03], 0.065, 0.05),
  ]);
  const cheekBlend = sdUnion(0.11, ...cheeks);
  // A soft little tuft on the crown.
  const crown: SDF[] = [
    sdCapsule([0, c[1] + 0.2, 0.08], [0.01, c[1] + 0.275, 0.115], 0.06, 0.04),
    sdCapsule([0.05, c[1] + 0.2, 0.08], [0.07, c[1] + 0.25, 0.105], 0.045, 0.034),
    sdCapsule([-0.045, c[1] + 0.2, 0.08], [-0.065, c[1] + 0.25, 0.105], 0.042, 0.032),
  ];
  const crownBlend = sdUnion(0.09, ...crown);
  const chin = sdCapsule([0, c[1] - 0.2, 0.1], [0, c[1] - 0.26, 0.12], 0.05, 0.03);
  const skull = sdUnion(0.07, sdEllipsoid(c, HEAD), sdEllipsoid([0, c[1] - 0.09, 0.03], [0.26, 0.17, 0.22]), sdCapsule(SNOUT_A, SNOUT_B, 0.095, 0.05));
  return sdUnion(0.06, skull, cheekBlend, crownBlend, chin);
}

/** Where the ray along -z at (x, y) meets the head, and the surface normal there. */
function onHead(f: SDF, x: number, y: number): { p: V3; n: V3 } {
  let lo = -0.1;
  let hi = 0.6;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (f(x, y, mid) > 0) hi = mid;
    else lo = mid;
  }
  const z = (lo + hi) / 2;
  const e = 1e-3;
  const n: V3 = [f(x + e, y, z) - f(x - e, y, z), f(x, y + e, z) - f(x, y - e, z), f(x, y, z + e) - f(x, y, z - e)];
  const l = Math.hypot(...n) || 1;
  return { p: [x, y, z], n: [n[0] / l, n[1] / l, n[2] / l] };
}
/** A decal: a thin flat blob drawn in the face plane (x, y) and laid onto the head `off` above the surface. */
function decal(f: SDF, base: Poly, off: number, fn: (x: number, y: number, z: number) => [number, number, number] = (x, y, z) => [x, y, z]): Poly {
  return deform(base, ([x, y, z]) => {
    const [X, Y, Z] = fn(x, y, z);
    const { p, n } = onHead(f, X, Y);
    const k = off + Z;
    return [p[0] + n[0] * k, p[1] + n[1] * k, p[2] + n[2] * k];
  });
}

/** The head: parts in `HEAD_PARTS`; `mouth` and `tongue` have shape keys `smile`, `open`, `oh`; `dark` (brows) `raise`, `worry`. */
export function foxHead(): Uint8Array {
  const c = HEAD_CENTER;
  const f = headField();
  const headPoly = sculpt(f, [-0.5, -0.1, -0.35], [0.5, 0.7, 0.45], 0.012);
  // Cream wraps the snout and rises to a point between the eyes, curves under them and out
  // along the lower half of the cheek tufts (orange tops), and down over the chin.
  const [mask, skull] = split(headPoly, f, (x, y, z) => {
    const u = Math.abs(x);
    const w = y - c[1];
    const h = -0.05 - 0.12 * u + 0.122 * Math.exp(-((u / 0.07) ** 2)) - 0.2 * Math.max(0, u - 0.2);
    return Math.max(w - h, (-0.03 - z) * 2);
  });

  // Dark brown: rounded ear tips, short brows.
  const earTips = merge(ear(1, 0.004, 0.66), ear(-1, 0.004, 0.66));
  const browBase = (s: number) => {
    const b = weld(ellipsoid(0.03, 0.008, 0.006, 5));
    // Short and slightly arched, a little higher at the outer end.
    return deform(b, ([x, y, z]) => [x + 0.115 * s, y + c[1] + 0.145 - 4 * x * x + 0.12 * x * s, z]);
  };
  const browsFlat = merge(browBase(1), browBase(-1));
  const brows = decal(f, browsFlat, 0.003);
  const darkPoly = merge(earTips, brows, lids());
  const nEar = earTips.verts.length;
  const nBrow = brows.verts.length;
  // Shape keys move only the brow vertices (they come after the ear tips).
  const keyed = (name: string, fn: (x: number, y: number) => [number, number]) => {
    const moved = decal(f, browsFlat, 0.003, (x, y, z) => [...fn(x, y), z]);
    const p = { ...darkPoly, verts: darkPoly.verts.map((v, i) => (i < nEar || i >= nEar + nBrow ? v : moved.verts[i - nEar])) };
    const m = mesh(p);
    return { name, positions: m.positions, normals: m.normals };
  };
  const raise = keyed("raise", (x, y) => [x, y + 0.025]);
  const worry = keyed("worry", (x, y) => [x, y + 0.01 + (0.15 - Math.abs(x)) * 0.3]);

  // Pale inner ears with cream tufts, and the upper teeth (a cream strip that only shows when the mouth opens).
  const earInner = merge(...[1, -1].map((s) => ear(s, -0.035, 0.22, 0.16, 0.036)), earTufts(1), earTufts(-1));
  const teeth = decal(f, weld(ellipsoid(0.034, 0.0075, 0.002, 6)), 0.0045, (x, y, z) => [x + MOUTH[0], y + MOUTH[1] + 0.0075 + 5.8 * x * x, z]);

  // A small, rounded nose on the snout tip.
  const tip = onHead(f, 0, SNOUT_B[1] + 0.022).p;
  const nose = blob([0.04, 0.03, 0.03], [0, tip[1], tip[2] - 0.006], 7);

  // The mouth: a closed smile line at rest; `smile` opens it into a wide D with the corners
  // turned up into the cheeks, `open` drops the jaw, `oh` makes a small round "o".
  const A = 0.05;
  const B = 0.007;
  const mouthBase = weld(ellipsoid(A, B, 0.002, 8));
  const mouthAt = (fn: (xn: number, yn: number) => [number, number]) => (x: number, y: number, z: number): [number, number, number] => {
    const [X, Y] = fn(x / A, y / B);
    return [X + MOUTH[0], Y + MOUTH[1], z];
  };
  const rest = mouthAt((xn, yn) => [xn * A, yn * B + 9 * (xn * A) ** 2]);
  const smileFn = mouthAt((xn, yn) => {
    const X = xn * 0.078;
    return [X, (yn >= 0 ? 0.004 * yn : 0.044 * yn * (1 - 0.25 * xn * xn)) + 5.8 * X * X];
  });
  const openFn = mouthAt((xn, yn) => {
    const X = xn * 0.062;
    return [X, (yn >= 0 ? 0.004 * yn : 0.07 * yn) + 3 * X * X];
  });
  const ohFn = mouthAt((xn, yn) => [xn * 0.028, yn * 0.034 - 0.006]);
  const mouth = decal(f, mouthBase, 0.002, rest);
  const mkey = (name: string, base: Poly, off: number, fn: (x: number, y: number, z: number) => [number, number, number]) => {
    const m = mesh(decal(f, base, off, fn));
    return { name, positions: m.positions, normals: m.normals };
  };
  // The tongue sits in the lower half of the open mouth and hides inside the head otherwise.
  const TA = 0.032;
  const TB = 0.016;
  const tongueBase = weld(ellipsoid(TA, TB, 0.004, 7));
  const tongueAt = (sx: number, sy: number, dy: number, hide: number) => (x: number, y: number, z: number): [number, number, number] =>
    [x * sx + MOUTH[0], y * sy + MOUTH[1] + dy, z - hide];
  const tongue = decal(f, tongueBase, 0.003, tongueAt(0.2, 0.2, -0.004, 0.02));

  const headParts = [
    { name: "fur", mesh: mesh(merge(skull, ear(1), ear(-1))) },
    { name: "cream", mesh: mesh(merge(mask, earInner, teeth)) },
    { name: "dark", mesh: mesh(darkPoly), targets: [raise, worry] },
    { name: "nose", mesh: mesh(nose) },
    {
      name: "mouth",
      mesh: mesh(mouth),
      targets: [mkey("smile", mouthBase, 0.002, smileFn), mkey("open", mouthBase, 0.002, openFn), mkey("oh", mouthBase, 0.002, ohFn)],
    },
    {
      name: "tongue",
      mesh: mesh(tongue),
      targets: [
        mkey("smile", tongueBase, 0.003, tongueAt(1, 1, -0.026, 0)),
        mkey("open", tongueBase, 0.003, tongueAt(0.2, 0.2, -0.03, 0.02)),
        mkey("oh", tongueBase, 0.003, tongueAt(0.2, 0.2, -0.004, 0.02)),
      ],
    },
  ];
  return toGlb(headParts);
}

/**
 * Big, round and shallow eyes, each turned to face along the head's surface normal and partly
 * sunk into it, so they sit on the face instead of bulging out in profile. Positions are relative
 * to the middle of the head (the eyes node).
 */
function eyeFrames() {
  const R: V3 = [0.074, 0.084, 0.026];
  const frames = [1, -1].map((s) => {
    const x = 0.13 * s;
    const y = 0.035;
    const p = onFace(x, y);
    const n0: V3 = [x / HEAD[0] ** 2, y / HEAD[1] ** 2, p[2] / HEAD[2] ** 2];
    const nl = Math.hypot(...n0);
    const n: V3 = [n0[0] / nl, n0[1] / nl, n0[2] / nl];
    const xl = Math.hypot(n[2], n[0]);
    const ax: V3 = [n[2] / xl, 0, -n[0] / xl];
    const ay: V3 = [n[1] * ax[2] - n[2] * ax[1], n[2] * ax[0] - n[0] * ax[2], n[0] * ax[1] - n[1] * ax[0]];
    const c: V3 = [p[0] - n[0] * R[2] * 0.7, p[1] - HEAD_CENTER[1] - n[1] * R[2] * 0.7, p[2] - n[2] * R[2] * 0.7];
    return { c, ax, ay, n };
  });
  /** From an eye's own frame (x across, y up, z out of the face) to the eyes node. */
  const toEye = (i: number, [x, y, z]: V3): V3 => {
    const { c, ax, ay, n } = frames[i];
    return [c[0] + ax[0] * x + ay[0] * y + n[0] * z, c[1] + ax[1] * x + ay[1] * y + n[1] * z, c[2] + ax[2] * x + ay[2] * y + n[2] * z];
  };
  return { R, frames, toEye };
}

/** The upper-lid line over each eye: a thin dark arc (drawn with the brows, so it stays matte). */
function lids(): Poly {
  const { R, toEye } = eyeFrames();
  const parts: Poly[] = [];
  for (const [e, s] of [[0, 1], [1, -1]]) {
    const n = 7;
    let prev: V3 | null = null;
    for (let i = 0; i <= n; i++) {
      const a = Math.PI * (0.12 + (0.76 * i) / n);
      const q = toEye(e, [Math.cos(a) * R[0] * 1.03 * s, Math.sin(a) * R[1] * 1.02, R[2] * 0.3]);
      const w = 0.006 + 0.003 * Math.sin((Math.PI * i) / n);
      if (prev) parts.push(capsule([prev[0], prev[1] + HEAD_CENTER[1], prev[2]], [q[0], q[1] + HEAD_CENTER[1], q[2]], w, w, 2, 8));
      prev = q;
    }
  }
  return merge(...parts);
}

/** Eye parts and their materials. */
export const EYE_PARTS = { eyes: "eyes", shine: "shine" } as const;

/** The eyes (warm dark brown, with a darker upper-lid line) and catchlights, origin at the middle of the head. */
export function foxEyes(): Uint8Array {
  const { R, frames, toEye } = eyeFrames();
  const centres = frames.map((f) => f.c);
  const place = (i: number, p: Poly): Poly => deform(p, (v) => toEye(i, v));
  const eyes = merge(...frames.map((_, i) => place(i, blob(R, [0, 0, 0], 8))));
  const near = (v: V3) => centres[v[0] > 0 ? 0 : 1];
  const rel = (v: V3, fn: (x: number, y: number, z: number) => V3): V3 => {
    const c = near(v);
    const [x, y, z] = fn(v[0] - c[0], v[1] - c[1], v[2] - c[2]);
    return [x + c[0], y + c[1], z + c[2]];
  };
  const blinkFn = (x: number, y: number, z: number): V3 => [x * 1.1, y * 0.1 - 0.02, z * 0.9];
  const happyFn = (x: number, y: number, z: number): V3 => [x * 1.12, y * 0.28 - 0.01 - 8 * x * x + 0.012, z * 0.9];
  const wideFn = (x: number, y: number, z: number): V3 => [x * 1.15, y * 1.15 + 0.006, z * 1.04];
  // Catchlights: a big one up and out, a small one down and in, on the front of each eye.
  const shine = merge(
    ...frames.flatMap((_, i) => {
      const s = i ? -1 : 1;
      return [
        place(i, blob([0.024, 0.028, 0.006], [0.02 * s, 0.03, R[2] * 0.82], 5)),
        place(i, blob([0.011, 0.011, 0.004], [-0.026 * s, -0.032, R[2] * 0.8], 4)),
      ];
    }),
  );
  const target = (p: Poly, name: string, fn: typeof blinkFn, shrink = 1) =>
    shape(p, name, (v) => rel(v, (x, y, z) => {
      const [a, b, c] = fn(x, y, z);
      return [a * shrink, b * shrink, c];
    }));
  // The iris gradient (pupil in the middle) maps across each eye from the front.
  const eyeUv = (m: Mesh): Mesh => {
    const uvs = new Float32Array((m.positions.length / 3) * 2);
    for (let i = 0; i < m.positions.length / 3; i++) {
      const v: V3 = [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]];
      const f = frames[v[0] > 0 ? 0 : 1];
      const d: V3 = [v[0] - f.c[0], v[1] - f.c[1], v[2] - f.c[2]];
      const lx = (d[0] * f.ax[0] + d[1] * f.ax[1] + d[2] * f.ax[2]) * (v[0] > 0 ? 1 : -1);
      const ly = d[0] * f.ay[0] + d[1] * f.ay[1] + d[2] * f.ay[2];
      uvs[i * 2] = Math.min(1, Math.max(0, lx / (2 * R[0]) + 0.5));
      uvs[i * 2 + 1] = Math.min(1, Math.max(0, 0.5 - ly / (2 * R[1])));
    }
    return { ...m, uvs };
  };
  const k = (b: number): number[] => [b, 0, 0];
  const times = [0, 2.3, 2.38, 2.46, 2.54, 4.6, 4.68, 4.76, 4.84, 4.95, 5.03, 5.11, 6];
  const w = [k(0), k(0), k(1), k(1), k(0), k(0), k(1), k(1), k(0), k(0.9), k(0.9), k(0), k(0)];
  return toGlb(
    [
      { name: "eyes", mesh: eyeUv(mesh(eyes)), targets: [target(eyes, "blink", blinkFn), target(eyes, "happy", happyFn), target(eyes, "wide", wideFn)] },
      // The catchlights shrink away when the lids close.
      { name: "shine", mesh: mesh(shine), targets: [target(shine, "blink", blinkFn, 0.05), target(shine, "happy", happyFn, 0.4), target(shine, "wide", wideFn)] },
    ],
    { clips: [{ name: "blink", times, weights: { eyes: w, shine: w } }] },
  );
}

/** Where the docs site serves the files (apps/docs/public/showcase/fox). */
export const FOX = "/showcase/fox";

/**
 * Textures the fox materials use: put these in the scene's `textures`. `fox_fur` is a tileable
 * fur-strand normal map made by examples/ts/fox-fur-normal.py (procedural, no source images);
 * `fox_iris` is a generated gradient: a dark pupil, then warm browns out to a dark rim.
 */
export const foxTextures = {
  fox_fur: { src: `${FOX}/fur-normal.jpg` },
  fox_iris: { src: "radial-gradient(#0c0503, #0c0503 32%, #22100a 40%, #42200e 56%, #64321a 74%, #74401f 85%, #1c0b04 98%)" },
  fur_orange: { src: "/showcase/pip-nb3/tex/512/fur_orange_albedo.jpg" },
  fur_cream: { src: "/showcase/pip-nb3/tex/512/fur_cream_albedo.jpg" },
};

/** Plush, clay-soft materials with NB3 fur textures: orange/cream fur from the asset pack. */
export const foxMaterials: Record<string, Material> = {
  fur: { color: "#ffffff", roughness: 0.82, specular: 0.12, sheen: 1, sheen_color: "#ffffff", sheen_roughness: 0.3, map: { texture: "fur_orange", repeat: [1, 1] }, normal_map: { texture: "fox_fur" }, normal_scale: 0.5, surface: { pattern: "noise", scale: 0.02, bump: 0, contrast: 0.12, roughness_variation: 0.1, color: "#cc6026" } },
  fur_dark: { color: "#d2662b", roughness: 0.84, specular: 0.12, sheen: 1, sheen_color: "#ffbe86", sheen_roughness: 0.32, map: { texture: "fur_orange", repeat: [1, 1] }, normal_map: { texture: "fox_fur" }, normal_scale: 0.5, surface: { pattern: "noise", scale: 0.02, bump: 0, contrast: 0.12, roughness_variation: 0.1, color: "#b9541f" } },
  cream: { color: "#ffffff", roughness: 0.84, specular: 0.12, sheen: 1, sheen_color: "#ffffff", sheen_roughness: 0.3, map: { texture: "fur_cream", repeat: [1, 1] }, normal_map: { texture: "fox_fur" }, normal_scale: 0.6, surface: { pattern: "noise", scale: 0.02, bump: 0, contrast: 0.08, roughness_variation: 0.1, color: "#eadac4" } },
  socks: { color: "#4a2d22", roughness: 0.86, specular: 0.12, sheen: 0.9, sheen_color: "#b08474", sheen_roughness: 0.4, map: { texture: "fur_orange", repeat: [1, 1] }, normal_map: { texture: "fox_fur" }, normal_scale: 0.5 },
  nose: { color: "#3a2219", roughness: 0.45, clearcoat: 0.3, clearcoat_roughness: 0.25 },
  mouth: { color: "#5a1c24", roughness: 0.6, specular: 0.2 },
  tongue: { color: "#ee8794", roughness: 0.5, clearcoat: 0.3, clearcoat_roughness: 0.3 },
  eyes: { color: "#ffffff", map: { texture: "fox_iris" }, roughness: 0.18, specular: 0.4, clearcoat: 0.8, clearcoat_roughness: 0.04 },
  shine: { color: "#ffffff", emissive: "#ffffff", emissive_intensity: 1.6, roughness: 1 },
  pack: { color: "#ffffff", roughness: 0.7, sheen: 0.7, sheen_color: "#ffffff", sheen_roughness: 0.5, map: { texture: "canvas_backpack_albedo", repeat: [2, 2] } },
  pack_dark: { color: "#2a5fae", roughness: 0.65, sheen: 0.5, sheen_color: "#a8c8ff" },
};

if (import.meta.main) {
  const dir = new URL("../../apps/docs/public/showcase/fox/", import.meta.url);
  mkdirSync(dir, { recursive: true });
  for (const [name, glb] of [["body", foxBody()], ["head", foxHead()], ["eyes", foxEyes()]] as const) {
    writeFileSync(new URL(`${name}.glb`, dir), glb);
    console.log(`${name}.glb ${glb.length} bytes`);
  }
}
