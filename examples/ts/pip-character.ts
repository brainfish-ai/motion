/**
 * HAND-AUTHORED model (written by a person with an AI assistant in an
 * editor; not output of the Motion scene model).
 *
 * Pip: a small toy character built entirely in TypeScript with
 * `@motion-sdk/scene/model`, exported as glTF the way Blender would export a
 * rigged character. Shared by the Pip showcase on /demos and the clip,
 * shape key and splat examples in the docs.
 *
 * - `pipBody()`: the body as one skinned glTF. Torso, sleeves, hands, legs
 *   and shoes are separate parts (one material each) bound to one skeleton,
 *   with four looping clips that key the joints: `idle`, `wave`, `cheer`
 *   and `shrug`. The clips move the arms only, so a head that is a separate
 *   scene node stays on the neck whichever clip plays.
 * - `pipHead()`: the head, with its origin at the neck so it turns like a
 *   head. The mouth and brows have shape keys (`smile`, `open`, `oh`;
 *   `raise`, `worry`).
 * - `pipEyes()`: the eyes, with their origin at the middle of the head, so a
 *   node holding them can turn them across the face. Shape keys `blink`,
 *   `happy` and `wide`, and a `blink` clip that blinks now and then.
 *
 * Nothing here is a scene: see examples/ts/pip.ts. Run it to write the
 * three files the scenes load:
 *
 *   node examples/ts/pip-character.ts   # apps/docs/public/showcase/pip/{body,head,eyes}.glb
 */
import { mkdirSync, writeFileSync } from "node:fs";
import type { Material, ModelAnimation, Node } from "@motion-sdk/scene";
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
  type GlbJoint,
  type GlbJointKeys,
  type Mesh,
  type Poly,
  type V3,
} from "@motion-sdk/scene/model";

const smooth = { crease: 180, uv: "box" as const };
const mesh = (p: Poly): Mesh => toMesh(p, smooth);
/** A shape key: `base` moved vertex by vertex. */
const shape = (base: Poly, name: string, fn: (v: V3) => V3) => {
  const m = mesh(deform(base, fn));
  return { name, positions: m.positions, normals: m.normals };
};
const blob = (r: V3, c: V3, div = 8): Poly => {
  const p = weld(ellipsoid(r[0], r[1], r[2], div));
  return { ...p, verts: p.verts.map((v) => [v[0] + c[0], v[1] + c[1], v[2] + c[2]] as V3) };
};

/** A capsule from `a` to `b`: a lathe along y, turned onto the segment. */
function capsule(a: V3, b: V3, r: number, rings = 6, segments = 16): Poly {
  const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = Math.hypot(...d);
  const prof: [number, number][] = [[0, -r]];
  for (let i = 1; i <= rings; i++) {
    const t = (i / rings) * (Math.PI / 2);
    prof.push([Math.sin(t) * r, -Math.cos(t) * r]);
  }
  for (let i = 1; i <= 3; i++) prof.push([r, (l * i) / 4]);
  for (let i = 0; i < rings; i++) {
    const t = (i / rings) * (Math.PI / 2);
    prof.push([Math.cos(t) * r, l + Math.sin(t) * r]);
  }
  prof.push([0, l + r]);
  const p = lathe(prof, { segments });
  return transform(p, mat4Mul(translation(a), rotationBetween([0, 1, 0], [d[0] / l, d[1] / l, d[2] / l])));
}

// ------------------------------------------------------------------ body

/** Where the neck meets the torso: put the head node here. */
export const NECK: V3 = [0, 0.93, 0];

const ARM_OUT = (12 * Math.PI) / 180;
const DOWN: V3 = [Math.sin(ARM_OUT), -Math.cos(ARM_OUT), 0];
const UPPER = 0.17;
const FORE = 0.15;
const arm = (s: number): V3 => [DOWN[0] * s, DOWN[1], 0];

export const skeleton: GlbJoint[] = [
  { name: "root", offset: [0, 0, 0] },
  { name: "hips", parent: "root", offset: [0, 0.5, 0] },
  { name: "spine", parent: "hips", offset: [0, 0.2, 0] },
  { name: "neck", parent: "spine", offset: [0, 0.23, 0] },
  { name: "shoulder_l", parent: "spine", offset: [0.2, 0.14, 0] },
  { name: "elbow_l", parent: "shoulder_l", offset: arm(1).map((x) => x * UPPER) as V3 },
  { name: "wrist_l", parent: "elbow_l", offset: arm(1).map((x) => x * FORE) as V3 },
  { name: "shoulder_r", parent: "spine", offset: [-0.2, 0.14, 0] },
  { name: "elbow_r", parent: "shoulder_r", offset: arm(-1).map((x) => x * UPPER) as V3 },
  { name: "wrist_r", parent: "elbow_r", offset: arm(-1).map((x) => x * FORE) as V3 },
  { name: "leg_l", parent: "hips", offset: [0.095, 0, 0] },
  { name: "leg_r", parent: "hips", offset: [-0.095, 0, 0] },
];

const SHOULDER_L: V3 = [0.2, 0.84, 0];
const at = (o: V3, d: V3, k: number): V3 => [o[0] + d[0] * k, o[1] + d[1] * k, o[2] + d[2] * k];

function torso(): Poly {
  const prof: [number, number][] = [
    [0, 0.46], [0.15, 0.465], [0.215, 0.5], [0.245, 0.57], [0.25, 0.65], [0.238, 0.74],
    [0.21, 0.82], [0.165, 0.885], [0.11, 0.918], [0, 0.93],
  ];
  return deform(lathe(prof, { segments: 40 }), ([x, y, z]) => [x, y, z * 0.84]);
}

function sleeves(): Poly {
  const parts: Poly[] = [];
  for (const s of [1, -1]) {
    const sh: V3 = [SHOULDER_L[0] * s, SHOULDER_L[1], 0];
    const d: V3 = [DOWN[0] * s, DOWN[1], 0];
    const el = at(sh, d, UPPER);
    const wr = at(el, d, FORE);
    parts.push(capsule(sh, el, 0.064), capsule(el, at(wr, d, -0.01), 0.058));
  }
  return merge(...parts);
}

function hands(): Poly {
  const parts: Poly[] = [];
  for (const s of [1, -1]) {
    const d: V3 = [DOWN[0] * s, DOWN[1], 0];
    const c = at([SHOULDER_L[0] * s, SHOULDER_L[1], 0], d, UPPER + FORE + 0.045);
    parts.push(blob([0.056, 0.062, 0.05], c, 6));
    // A thumb, toward the front.
    parts.push(blob([0.022, 0.03, 0.022], [c[0] - 0.02 * s, c[1] + 0.012, c[2] + 0.04], 4));
  }
  return merge(...parts);
}

const legs = (): Poly => merge(capsule([0.095, 0.1, 0], [0.095, 0.48, 0], 0.074), capsule([-0.095, 0.1, 0], [-0.095, 0.48, 0], 0.074));

const shoes = (): Poly =>
  merge(
    ...[1, -1].map((s) =>
      deform(blob([0.085, 0.07, 0.125], [0.095 * s, 0.06, 0.03], 8), ([x, y, z]) => [x, Math.max(y, 0.004), z]),
    ),
  );

const neck = (): Poly => capsule([0, 0.86, 0], [0, 0.97, 0], 0.07, 4, 16);

type Keys = Record<string, GlbJointKeys>;
/** Joint keys from XYZ Euler degrees per key. */
const rot = (...eulers: V3[]): GlbJointKeys => ({ rotation: eulers.map(quat) });

/** Clips: arms only, every one a seamless loop. */
function clips() {
  // idle: a slow breath in the arms, 3.2 s.
  const idle: Keys = {
    shoulder_l: rot([0, 0, 2], [-4, 0, 4], [0, 0, 2]),
    shoulder_r: rot([0, 0, -2], [3, 0, -4], [0, 0, -2]),
    elbow_l: rot([-6, 0, 0], [-10, 0, 0], [-6, 0, 0]),
    elbow_r: rot([-6, 0, 0], [-10, 0, 0], [-6, 0, 0]),
  };
  // wave: the right arm up, the forearm swinging side to side, 1.2 s.
  const wave: Keys = {
    shoulder_l: rot([0, 0, 3], [-3, 0, 5], [0, 0, 3]),
    shoulder_r: rot([-14, 0, -112], [-16, 0, -118], [-14, 0, -112]),
    elbow_r: rot([0, 0, -52], [0, 0, 4], [0, 0, -52]),
    wrist_r: rot([0, 0, -12], [0, 0, 14], [0, 0, -12]),
    elbow_l: rot([-8, 0, 0], [-12, 0, 0], [-8, 0, 0]),
  };
  // cheer: both arms up in a V, pumping, 0.9 s.
  const cheer: Keys = {
    shoulder_l: rot([-10, 0, 122], [-16, 0, 136], [-10, 0, 122]),
    shoulder_r: rot([-10, 0, -122], [-16, 0, -136], [-10, 0, -122]),
    elbow_l: rot([0, 0, 18], [0, 0, 4], [0, 0, 18]),
    elbow_r: rot([0, 0, -18], [0, 0, -4], [0, 0, -18]),
  };
  // shrug: elbows in, forearms out, palms up, a lift of the shoulders, 1.6 s.
  const shrug: Keys = {
    shoulder_l: { ...rot([-10, 0, 20], [-14, 0, 26], [-10, 0, 20]), translation: [[0.2, 0.14, 0], [0.2, 0.165, 0], [0.2, 0.14, 0]] },
    shoulder_r: { ...rot([-10, 0, -20], [-14, 0, -26], [-10, 0, -20]), translation: [[-0.2, 0.14, 0], [-0.2, 0.165, 0], [-0.2, 0.14, 0]] },
    elbow_l: rot([-70, -10, 48], [-74, -14, 56], [-70, -10, 48]),
    elbow_r: rot([-70, 10, -48], [-74, 14, -56], [-70, 10, -48]),
    wrist_l: rot([0, 0, 20], [0, 0, 28], [0, 0, 20]),
    wrist_r: rot([0, 0, -20], [0, 0, -28], [0, 0, -20]),
  };
  return [
    { name: "idle", times: [0, 1.6, 3.2], joints: idle },
    { name: "wave", times: [0, 0.6, 1.2], joints: wave },
    { name: "cheer", times: [0, 0.45, 0.9], joints: cheer },
    { name: "shrug", times: [0, 0.8, 1.6], joints: shrug },
  ];
}

/** The body: parts `torso`, `neck`, `sleeves`, `hands`, `legs`, `shoes`; clips `idle`, `wave`, `cheer`, `shrug`. */
export function pipBody(): Uint8Array {
  const part = (name: string, p: Poly, bones: string[], blend = 0.05) => {
    const m = mesh(p);
    return { name, mesh: m, skin: skinWeights(m, skeleton, bones, blend) };
  };
  return toGlb(
    [
      part("torso", torso(), ["spine"]),
      part("neck", neck(), ["spine"]),
      part("sleeves", sleeves(), ["shoulder_l", "elbow_l", "wrist_l", "shoulder_r", "elbow_r", "wrist_r"], 0.035),
      part("hands", hands(), ["wrist_l", "wrist_r"]),
      part("legs", legs(), ["leg_l", "leg_r"]),
      part("shoes", shoes(), ["leg_l", "leg_r"]),
    ],
    { skeleton, clips: clips() },
  );
}

// ------------------------------------------------------------------ head

/** Middle of the head, relative to the neck: put the eyes node here. */
export const HEAD_CENTER: V3 = [0, 0.27, 0];
const HEAD: V3 = [0.3, 0.27, 0.27];
/** A point on the front of the head at `x`, `y` (relative to its centre), `lift` out from the surface. */
const onFace = (x: number, y: number, lift = 0): V3 => {
  const k = 1 - (x / HEAD[0]) ** 2 - (y / HEAD[1]) ** 2;
  return [x, y + HEAD_CENTER[1], HEAD[2] * Math.sqrt(Math.max(0, k)) + lift];
};

/** The head: parts `head` (with ears), `nose`, `cheeks`, `mouth` (shape keys `smile`, `open`, `oh`), `brows` (`raise`, `worry`), `hat`, `pom`. */
export function pipHead(): Uint8Array {
  const skull = merge(
    blob(HEAD, HEAD_CENTER, 12),
    blob([0.045, 0.06, 0.035], [0.295, 0.26, -0.01], 6),
    blob([0.045, 0.06, 0.035], [-0.295, 0.26, -0.01], 6),
  );
  const nose = blob([0.026, 0.021, 0.02], onFace(0, -0.035, -0.006), 4);
  const cheeks = merge(blob([0.042, 0.026, 0.01], onFace(0.165, -0.075, -0.006), 4), blob([0.042, 0.026, 0.01], onFace(-0.165, -0.075, -0.006), 4));

  const mc = onFace(0, -0.12, -0.012);
  const mouth = blob([0.058, 0.012, 0.02], mc, 6);
  const local = (v: V3): V3 => [v[0] - mc[0], v[1] - mc[1], v[2] - mc[2]];
  const back = (v: V3): V3 => [v[0] + mc[0], v[1] + mc[1], v[2] + mc[2]];
  const smile = shape(mouth, "smile", (v) => {
    const [x, y, z] = local(v);
    return back([x * 1.18, y * 1.3 + 9 * x * x - 0.006, z]);
  });
  const open = shape(mouth, "open", (v) => {
    const [x, y, z] = local(v);
    return back([x * 0.92, y * 4.6 - 0.018, z]);
  });
  const oh = shape(mouth, "oh", (v) => {
    const [x, y, z] = local(v);
    return back([x * 0.5, y * 3.1 - 0.01, z * 1.1]);
  });

  const browAt = (s: number) => onFace(0.1 * s, 0.11, -0.004);
  const brows = merge(blob([0.042, 0.011, 0.012], browAt(1), 4), blob([0.042, 0.011, 0.012], browAt(-1), 4));
  const raise = shape(brows, "raise", ([x, y, z]) => [x, y + 0.032, z + 0.004]);
  // Inner ends up, outer ends down.
  const worry = shape(brows, "worry", ([x, y, z]) => [x, y + 0.012 + (0.1 - Math.abs(x)) * 0.35, z]);

  const hat = lathe(
    [
      [0.302, 0.335], [0.318, 0.34], [0.322, 0.37], [0.318, 0.405], [0.296, 0.41],
      [0.29, 0.45], [0.262, 0.51], [0.212, 0.565], [0.14, 0.6], [0.06, 0.615], [0, 0.617],
    ],
    { segments: 40 },
  );
  const tilted = transform(hat, mat4Mul(translation([0, 0.02, -0.015]), rotationBetween([0, 1, 0], [0, 0.99, -0.12])));
  const pom = blob([0.068, 0.064, 0.068], [0, 0.66, -0.09], 6);

  return toGlb([
    { name: "head", mesh: mesh(skull) },
    { name: "nose", mesh: mesh(nose) },
    { name: "cheeks", mesh: mesh(cheeks) },
    { name: "mouth", mesh: mesh(mouth), targets: [smile, open, oh] },
    { name: "brows", mesh: mesh(brows), targets: [raise, worry] },
    { name: "hat", mesh: mesh(tilted) },
    { name: "pom", mesh: mesh(pom) },
  ]);
}

/** The eyes, origin at the middle of the head: part `eyes`, shape keys `blink`, `happy`, `wide`, clip `blink` (6 s). */
export function pipEyes(): Uint8Array {
  const R: V3 = [0.044, 0.064, 0.03];
  const centres = [1, -1].map((s) => {
    const p = onFace(0.098 * s, 0.025, -0.022);
    return [p[0], p[1] - HEAD_CENTER[1], p[2]] as V3;
  });
  const eyes = merge(...centres.map((c) => blob(R, c, 6)));
  const near = (v: V3) => centres[v[0] > 0 ? 0 : 1];
  const rel = (v: V3, fn: (x: number, y: number, z: number) => V3): V3 => {
    const c = near(v);
    const [x, y, z] = fn(v[0] - c[0], v[1] - c[1], v[2] - c[2]);
    return [x + c[0], y + c[1], z + c[2]];
  };
  const blink = shape(eyes, "blink", (v) => rel(v, (x, y, z) => [x * 1.12, y * 0.1 - 0.018, z * 0.9]));
  // Upturned crescents: a smile with the eyes.
  const happy = shape(eyes, "happy", (v) => rel(v, (x, y, z) => [x * 1.15, y * 0.28 - 0.01 - 9 * x * x + 0.012, z * 0.9]));
  const wide = shape(eyes, "wide", (v) => rel(v, (x, y, z) => [x * 1.22, y * 1.22 + 0.006, z * 1.05]));
  const k = (b: number): number[] => [b, 0, 0];
  return toGlb([{ name: "eyes", mesh: mesh(eyes), targets: [blink, happy, wide] }], {
    clips: [
      {
        name: "blink",
        times: [0, 2.3, 2.38, 2.46, 2.54, 4.6, 4.68, 4.76, 4.84, 4.95, 5.03, 5.11, 6],
        weights: { eyes: [k(0), k(0), k(1), k(1), k(0), k(0), k(1), k(1), k(0), k(0.9), k(0.9), k(0), k(0)] },
      },
    ],
  });
}

/** Where the docs site serves the files (apps/docs/public/showcase/pip). */
export const PIP = "/showcase/pip";

/** Pip's materials with NB3 textures: knit, denim, vinyl from the asset pack. */
export const pipMaterials: Record<string, Material> = {
  skin: { color: "#f2b894", roughness: 0.52, sheen: 0.42, sheen_color: "#ffdcc8", sheen_roughness: 0.58, metalness: 0.02 },
  nose: { color: "#ed9f80", roughness: 0.48, sheen: 0.38, sheen_color: "#ffdcc8", metalness: 0.02 },
  blush: { color: "#fa9b90", roughness: 0.72, sheen: 0.25, sheen_color: "#ffc4b8" },
  mouth: { color: "#52182a", roughness: 0.42, clearcoat: 0.3, clearcoat_roughness: 0.35 },
  brows: { color: "#52302a", roughness: 0.82, sheen: 0.15, sheen_color: "#8a6a5a" },
  eyes: { color: "#4a3228", roughness: 0.16, clearcoat: 1, clearcoat_roughness: 0.04, metalness: 0.02 },
  knit: { color: "#2f8f94", roughness: 0.98, sheen: 1, sheen_color: "#ffffff", sheen_roughness: 0.42, map: { texture: "knit_teal_albedo", repeat: [8, 8] }, normal_map: { texture: "knit_teal_normal", repeat: [8, 8] }, normal_scale: 0.6, occlusion_map: { texture: "knit_teal_ao", repeat: [8, 8] } },
  hat: { color: "#144d55", roughness: 0.98, sheen: 0.4, sheen_color: "#88ccdd", sheen_roughness: 0.65, normal_map: { texture: "knit_teal_normal", repeat: [8, 8] }, normal_scale: 0.6 },
  pom: { color: "#f8ead0", roughness: 1, sheen: 1, sheen_color: "#ffffff", sheen_roughness: 0.32 },
  sweater: { color: "#ffffff", roughness: 0.94, sheen: 0.88, sheen_color: "#ffffff", sheen_roughness: 0.48, map: { texture: "knit_orange_albedo", repeat: [6, 6] }, normal_map: { texture: "knit_orange_normal", repeat: [6, 6] }, normal_scale: 0.7, occlusion_map: { texture: "knit_orange_ao", repeat: [6, 6] } },
  denim: { color: "#ffffff", roughness: 0.88, sheen: 0.42, sheen_color: "#ffffff", sheen_roughness: 0.65, map: { texture: "denim_blue_albedo", repeat: [5, 5] }, normal_map: { texture: "denim_blue_normal", repeat: [5, 5] }, normal_scale: 0.5, occlusion_map: { texture: "denim_blue_ao", repeat: [5, 5] } },
  vinyl: { color: "#ffffff", roughness: 0.32, clearcoat: 1, clearcoat_roughness: 0.09, metalness: 0.08, map: { texture: "shoe_yellow_albedo", repeat: [4, 4] }, metallic_roughness_map: { texture: "shoe_yellow_roughness", repeat: [4, 4] } },
};

/** Body parts and the material each one wears. */
export const BODY_PARTS = { torso: "sweater", neck: "skin", sleeves: "sweater", hands: "skin", legs: "denim", shoes: "vinyl" } as const;
/** Head parts and their materials. */
export const HEAD_PARTS = { head: "skin", nose: "nose", cheeks: "blush", mouth: "mouth", brows: "brows", hat: "hat", pom: "pom" } as const;

/** One node per body part (`body_torso`, ...), all playing `animation`, under `parent`. */
export function pipBodyNodes(parent: string, animation: ModelAnimation): Record<string, Node> {
  const out: Record<string, Node> = {};
  for (const [part, material] of Object.entries(BODY_PARTS))
    out[`body_${part}`] = { parent, mesh: { geometry: { model: { src: `${PIP}/body.glb`, mesh: part, animation } }, material } };
  return out;
}

/** One node per head part (`head_mouth`, ...) under `parent`, a node at the neck. */
export function pipHeadNodes(parent: string): Record<string, Node> {
  const out: Record<string, Node> = {};
  for (const [part, material] of Object.entries(HEAD_PARTS))
    out[`head_${part}`] = { parent, mesh: { geometry: { model: { src: `${PIP}/head.glb`, mesh: part } }, material, cast_shadows: false } };
  return out;
}

/** The eyes under `parent` (the head), with their origin at the middle of the head. */
export function pipEyesNode(parent: string, extra: Partial<Node> = {}, animation?: ModelAnimation): Node {
  return { parent, transform: { position: HEAD_CENTER }, mesh: { geometry: { model: { src: `${PIP}/eyes.glb`, ...(animation ? { animation } : {}) } }, material: "eyes" }, ...extra };
}

if (import.meta.main) {
  const dir = new URL("../../apps/docs/public/showcase/pip/", import.meta.url);
  mkdirSync(dir, { recursive: true });
  for (const [name, glb] of [["body", pipBody()], ["head", pipHead()], ["eyes", pipEyes()]] as const) {
    writeFileSync(new URL(`${name}.glb`, dir), glb);
    console.log(`${name}.glb ${glb.length} bytes`);
  }
}
