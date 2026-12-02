import type { Poly, SDF, V3 } from "../model/index.ts";
import {
  add,
  axisAngle,
  clamp,
  cross,
  dot,
  eulerDeg,
  len,
  lathe,
  mat4Mul,
  mul,
  norm,
  sdBox,
  sdCapsule,
  sdEllipsoid,
  sdOffset,
  sdPlace,
  sdSphere,
  sdSubtract,
  sdUnion,
  smooth,
  sub,
  surfaceNets,
  transform,
  translation,
  xformPoint,
  type M4,
} from "../model/index.ts";
import type { Part } from "./part.ts";
import { part } from "./part.ts";

// Facing +z, y up, origin on the ground between the feet. A person's left is +x.

export type Sex = "female" | "male";

export interface Limb {
  /** Where the wrist (arms) or ankle (legs) goes, in model space. */
  end: V3;
  /** Which way the elbow or knee bends toward (a direction or a point): default sensible per limb. */
  pole?: V3;
}

export interface Pose {
  /** Pelvis centre. */
  pelvis: V3;
  /** Euler degrees `[pitch, yaw, roll]`: pitch tips the body forward (+) or back (-). */
  pelvisRot?: V3;
  /** Bend of the spine relative to the pelvis (applied to the chest). */
  spine?: V3;
  neck?: V3;
  head?: V3;
  armL: Limb;
  armR: Limb;
  legL: Limb;
  legR: Limb;
  /** 0 open hand .. 1 fist. */
  gripL?: number;
  gripR?: number;
  /** Where each palm faces (default: toward the body). */
  palmL?: V3;
  palmR?: V3;
  /** Foot turn around y, degrees (default 0 = toes forward). */
  footYawL?: number;
  footYawR?: number;
  /** Toe-up tilt in degrees. */
  footPitchL?: number;
  footPitchR?: number;
}

export interface Outfit {
  top?: "none" | "tee" | "jacket" | "dress" | "coat";
  bottom?: "none" | "jeans" | "skirt" | "shorts";
  shoes?: "none" | "boots" | "sneakers";
  hair?: "none" | "short" | "bun" | "long" | "ponytail";
}

export interface HumanoidOptions {
  sex?: Sex;
  /** Standing height in metres (default 1.68 female, 1.78 male). */
  height?: number;
  pose?: Pose;
  outfit?: Outfit;
  /** Surface-net cell size for the body in metres (default 0.014; head, hands and hair use finer ones). */
  voxel?: number;
  /** A cigarette between the right-hand fingers. */
  cigarette?: boolean;
}

export interface Humanoid {
  parts: Part[];
  joints: Record<string, V3>;
  /** Mouth centre and the cigarette tip, if any: where smoke and embers go. */
  mouth: V3;
  cigaretteTip?: V3;
}

// ------------------------------------------------------------------ geometry helpers

const rot = (m: M4, v: V3): V3 => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2], m[1] * v[0] + m[5] * v[1] + m[9] * v[2], m[2] * v[0] + m[6] * v[1] + m[10] * v[2]];

function ik2(root: V3, target: V3, l1: number, l2: number, pole: V3): { mid: V3; end: V3 } {
  const d = sub(target, root);
  const dist = clamp(len(d), Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3);
  const dir = norm(d);
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  let p = sub(pole, mul(dir, dot(pole, dir)));
  if (len(p) < 1e-6) p = cross(dir, [1, 0, 0]);
  p = norm(p);
  return { mid: add(add(root, mul(dir, a)), mul(p, h)), end: add(root, mul(dir, dist)) };
}

/** A frame at `origin` whose y axis points along `y`, with z as close to `zHint` as possible. */
function frame(origin: V3, y: V3, zHint: V3): M4 {
  const yy = norm(y);
  let x = cross(yy, zHint);
  if (len(x) < 1e-6) x = cross(yy, [1, 0, 0]);
  x = norm(x);
  const z = cross(x, yy);
  return [x[0], x[1], x[2], 0, yy[0], yy[1], yy[2], 0, z[0], z[1], z[2], 0, origin[0], origin[1], origin[2], 1];
}

/** Slab of space along the segment a->b between fractions t0 and t1 (intersect to clip a shape). */
function slab(a: V3, b: V3, t0: number, t1: number): SDF {
  const d = sub(b, a);
  const l = len(d);
  const u = mul(d, 1 / l);
  return (x, y, z) => {
    const t = (x - a[0]) * u[0] + (y - a[1]) * u[1] + (z - a[2]) * u[2];
    return Math.max(t0 * l - t, t - t1 * l);
  };
}
const clip = (f: SDF, g: SDF): SDF => (x, y, z) => Math.max(f(x, y, z), g(x, y, z));

/** Soft, deterministic wrinkles for cloth: amplitude in metres. */
const wrinkle = (amp: number, freq: number, seed = 0): ((x: number, y: number, z: number) => number) => (x, y, z) =>
  amp * (Math.sin(x * freq + seed) * Math.sin(y * freq * 1.3 + seed * 2) * 0.6 + Math.sin(z * freq * 0.9 + x * freq * 0.5 + seed * 3) * Math.sin(y * freq * 0.7) * 0.4);

// ------------------------------------------------------------------ the body

export const poses = {
  /** Standing at ease, arms hanging. */
  standing(o: { sex?: Sex; height?: number } = {}): Pose {
    const k = (o.height ?? ((o.sex ?? "female") === "male" ? 1.78 : 1.68)) / 1.68;
    const hipW = (o.sex ?? "female") === "male" ? 0.09 : 0.092;
    return {
      pelvis: [0, 0.97 * k, 0],
      armL: { end: [0.215 * k, 0.78 * k, 0.02], pole: [0, -0.2, -1] },
      armR: { end: [-0.215 * k, 0.78 * k, 0.02], pole: [0, -0.2, -1] },
      legL: { end: [hipW * k + 0.015, 0.08, 0], pole: [0, 0, 1] },
      legR: { end: [-hipW * k - 0.015, 0.08, 0], pole: [0, 0, 1] },
    };
  },
  /**
   * Sitting on something `seatHeight` high (a bench or step), facing +z, back
   * a little upright, feet on the ground, hands in the lap.
   */
  seated(o: { sex?: Sex; height?: number; seatHeight?: number; lean?: number } = {}): Pose {
    const k = (o.height ?? ((o.sex ?? "female") === "male" ? 1.78 : 1.68)) / 1.68;
    const seat = o.seatHeight ?? 0.46;
    const hipH = seat + 0.1 * k;
    return {
      pelvis: [0, hipH, -0.04],
      pelvisRot: [0, 0, 0],
      spine: [-(o.lean ?? 3), 0, 0],
      armL: { end: [0.12, hipH + 0.06, 0.34 * k], pole: [0.6, -0.3, -0.5] },
      armR: { end: [-0.1, hipH + 0.02, 0.32 * k], pole: [-0.6, -0.3, -0.5] },
      legL: { end: [0.11, 0.08, 0.5 * k + 0.02], pole: [0.1, 0.4, 1] },
      legR: { end: [-0.11, 0.08, 0.5 * k - 0.02], pole: [-0.1, 0.4, 1] },
    };
  },
  /** Seated, right hand up at the mouth with a cigarette, left arm resting on the lap, head tipped slightly back. */
  smoking(o: { sex?: Sex; height?: number; seatHeight?: number } = {}): Pose {
    const base = poses.seated(o);
    const k = (o.height ?? ((o.sex ?? "female") === "male" ? 1.78 : 1.68)) / 1.68;
    return {
      ...base,
      head: [-2, -10, 0],
      neck: [-2, 0, 0],
      // Wrist a hand-length below and to the side of the lips; solved against the real mouth in humanoid().
      armR: { end: [-0.07 * k, base.pelvis[1] + 0.62 * k, 0.14 * k], pole: [-0.5, -1, -0.3] },
      gripR: 0.55,
      palmR: [0.4, 0, 1],
    };
  },
  /** Mid-stride walk, arms swinging. `phase` 0..1 is the step cycle. */
  walking(o: { sex?: Sex; height?: number; phase?: number } = {}): Pose {
    const base = poses.standing(o);
    const k = (o.height ?? ((o.sex ?? "female") === "male" ? 1.78 : 1.68)) / 1.68;
    const a = (o.phase ?? 0) * Math.PI * 2;
    const swing = Math.sin(a);
    const lift = (ph: number) => Math.max(0, Math.sin(a + ph)) * 0.09;
    return {
      ...base,
      pelvis: [0, base.pelvis[1] - 0.01 + Math.abs(Math.cos(a)) * 0.015, 0],
      pelvisRot: [3, swing * 8, 0],
      armL: { end: [0.2 * k, 0.8 * k, -swing * 0.28], pole: [0, -0.2, -1] },
      armR: { end: [-0.2 * k, 0.8 * k, swing * 0.28], pole: [0, -0.2, -1] },
      legL: { end: [0.1 * k, 0.08 + lift(Math.PI), swing * 0.3], pole: [0, 0, 1] },
      legR: { end: [-0.1 * k, 0.08 + lift(0), -swing * 0.3], pole: [0, 0, 1] },
    };
  },
};

interface Rig {
  k: number;
  sex: Sex;
  J: Record<string, V3>;
  Mpelvis: M4;
  Mchest: M4;
  Mhead: M4;
  Mneck: M4;
  hands: Record<"L" | "R", M4>;
  feet: Record<"L" | "R", M4>;
  grip: Record<"L" | "R", number>;
}

function solve(o: HumanoidOptions): Rig {
  const sex = o.sex ?? "female";
  const height = o.height ?? (sex === "male" ? 1.78 : 1.68);
  const k = height / 1.68;
  const pose = o.pose ?? poses.standing({ sex, height });
  const Mp = mat4Mul(translation(pose.pelvis), eulerDeg(pose.pelvisRot ?? [0, 0, 0]));
  const Mc = mat4Mul(mat4Mul(Mp, translation([0, 0.28 * k, 0])), eulerDeg(pose.spine ?? [0, 0, 0]));
  const Mn = mat4Mul(mat4Mul(Mc, translation([0, 0.2 * k, 0.0])), eulerDeg(pose.neck ?? [0, 0, 0]));
  const Mh = mat4Mul(mat4Mul(Mn, translation([0, 0.115 * k, 0.012])), eulerDeg(pose.head ?? [0, 0, 0]));
  const sh = (sex === "male" ? 0.19 : 0.168) * k;
  const hip = (sex === "male" ? 0.09 : 0.092) * k;
  const J: Record<string, V3> = {
    pelvis: pose.pelvis,
    chest: xformPoint(Mc, [0, 0, 0]),
    neck: xformPoint(Mn, [0, 0, 0]),
    head: xformPoint(Mh, [0, 0, 0]),
  };
  const upperArm = 0.285 * k;
  const foreArm = 0.25 * k;
  const thigh = 0.43 * k;
  const shin = 0.42 * k;
  const hands = {} as Rig["hands"];
  const feet = {} as Rig["feet"];
  const grip = { L: pose.gripL ?? 0.25, R: pose.gripR ?? 0.25 };
  for (const [side, sgn] of [["L", 1], ["R", -1]] as const) {
    const shoulder = xformPoint(Mc, [sgn * sh, 0.14 * k, 0]);
    const arm = side === "L" ? pose.armL : pose.armR;
    const a = ik2(shoulder, arm.end, upperArm, foreArm, arm.pole ?? [sgn * 0.5, -0.3, -1]);
    J[`shoulder${side}`] = shoulder;
    J[`elbow${side}`] = a.mid;
    J[`wrist${side}`] = a.end;
    const palm = (side === "L" ? pose.palmL : pose.palmR) ?? [-sgn, -0.2, 0.3];
    hands[side] = frame(a.end, sub(a.end, a.mid), palm);
    const hipP = xformPoint(Mp, [sgn * hip, -0.045 * k, 0]);
    const leg = side === "L" ? pose.legL : pose.legR;
    const l = ik2(hipP, leg.end, thigh, shin, leg.pole ?? [0, 0.1, 1]);
    J[`hip${side}`] = hipP;
    J[`knee${side}`] = l.mid;
    J[`ankle${side}`] = l.end;
    const yaw = ((side === "L" ? pose.footYawL : pose.footYawR) ?? 0) * (Math.PI / 180);
    const pitch = ((side === "L" ? pose.footPitchL : pose.footPitchR) ?? 0) * (Math.PI / 180);
    feet[side] = mat4Mul(translation(l.end), mat4Mul(axisAngle([0, 1, 0], yaw), axisAngle([1, 0, 0], -pitch)));
  }
  return { k, sex, J, Mpelvis: Mp, Mchest: Mc, Mhead: Mh, Mneck: Mn, hands, feet, grip };
}

const place = (f: SDF, m: M4): SDF => sdPlace(f, m);

function skinSdf(r: Rig): { body: SDF; head: SDF; hands: [SDF, SDF]; feet: [SDF, SDF] } {
  const { k, sex, J } = r;
  const fem = sex === "female";
  const cap = (a: V3, b: V3, ra: number, rb: number) => sdCapsule(a, b, ra * k, rb * k);
  // Torso: pelvis, belly, chest, shoulders, blended.
  const pelvis = place(sdEllipsoid([0, 0, 0], [(fem ? 0.158 : 0.145) * k, 0.1 * k, 0.1 * k]), r.Mpelvis);
  const belly = place(sdEllipsoid([0, 0.1 * k, 0.005], [(fem ? 0.118 : 0.135) * k, 0.12 * k, 0.088 * k]), r.Mpelvis);
  const chest = place(sdEllipsoid([0, 0.02 * k, 0], [(fem ? 0.14 : 0.17) * k, 0.165 * k, (fem ? 0.092 : 0.105) * k]), r.Mchest);
  const upper = place(sdEllipsoid([0, 0.1 * k, -0.005], [(fem ? 0.158 : 0.19) * k, 0.07 * k, 0.082 * k]), r.Mchest);
  const bust: SDF[] = fem
    ? [1, -1].map((s) => place(sdEllipsoid([s * 0.07 * k, 0.015 * k, 0.07 * k], [0.052 * k, 0.05 * k, 0.05 * k]), r.Mchest))
    : [place(sdEllipsoid([0, 0.04 * k, 0.07 * k], [0.12 * k, 0.07 * k, 0.04 * k]), r.Mchest)];
  const glutes = [1, -1].map((s) => place(sdEllipsoid([s * 0.07 * k, -0.02 * k, -0.045 * k], [0.08 * k, 0.085 * k, 0.07 * k]), r.Mpelvis));
  const neck = sdCapsule(J.neck, add(J.neck, rot(r.Mneck, [0, 0.07 * k, 0.005])), (fem ? 0.047 : 0.057) * k, (fem ? 0.044 : 0.054) * k);
  let body: SDF = sdUnion(0.07 * k, pelvis, belly, chest, upper, ...glutes, neck);
  const limbs: SDF[] = [];
  for (const s of ["L", "R"] as const) {
    limbs.push(
      cap(J[`shoulder${s}`], J[`elbow${s}`], 0.047, 0.037),
      cap(J[`elbow${s}`], J[`wrist${s}`], 0.037, 0.026),
      cap(J[`hip${s}`], J[`knee${s}`], fem ? 0.088 : 0.092, 0.054),
      cap(J[`knee${s}`], J[`ankle${s}`], 0.052, 0.033),
      sdSphere(J[`shoulder${s}`], 0.056 * k),
    );
    // Calf muscle: a bulge on the back of the shin, upper third.
    const kn = J[`knee${s}`];
    const an = J[`ankle${s}`];
    const calf = add(kn, mul(sub(an, kn), 0.3));
    limbs.push(sdEllipsoid(add(calf, [0, -0.01, -0.025 * k]), [0.05 * k, 0.1 * k, 0.05 * k]));
  }
  body = sdUnion(0.045 * k, body, ...limbs);
  // Head: skull, jaw, nose, brow, ears, with eye sockets and a mouth line cut.
  const h = r.Mhead;
  const skull = place(sdEllipsoid([0, 0.025 * k, -0.005 * k], [0.078 * k, 0.098 * k, 0.092 * k]), h);
  const jaw = place(sdEllipsoid([0, -0.052 * k, 0.018 * k], [0.058 * k, 0.06 * k, 0.07 * k]), h);
  const chin = place(sdEllipsoid([0, -0.092 * k, 0.045 * k], [0.03 * k, 0.025 * k, 0.03 * k]), h);
  const nose = place(sdCapsule([0, 0.004 * k, 0.083 * k], [0, -0.022 * k, 0.095 * k], 0.009 * k, 0.0125 * k), h);
  const brow = place(sdEllipsoid([0, 0.03 * k, 0.07 * k], [0.06 * k, 0.012 * k, 0.025 * k]), h);
  const cheeks = [1, -1].map((s) => place(sdEllipsoid([s * 0.042 * k, -0.02 * k, 0.058 * k], [0.02 * k, 0.02 * k, 0.018 * k]), h));
  const ears = [1, -1].map((s) => place(sdEllipsoid([s * 0.08 * k, 0.0, -0.005 * k], [0.008 * k, 0.026 * k, 0.017 * k]), h));
  const lips = place(sdEllipsoid([0, -0.054 * k, 0.072 * k], [0.027 * k, 0.011 * k, 0.014 * k]), h);
  let head: SDF = sdUnion(0.016 * k, skull, jaw, chin, nose, brow, lips, ...cheeks, ...ears);
  const sockets = [1, -1].map((s) => place(sdEllipsoid([s * 0.032 * k, 0.016 * k, 0.083 * k], [0.015 * k, 0.01 * k, 0.014 * k]), h));
  head = sdSubtract(head, sdUnion(0, ...sockets), 0.006 * k);
  head = sdUnion(0.03 * k, head, neck);
  // Hands.
  const handSdf = (side: "L" | "R"): SDF => {
    const m = r.hands[side];
    const g = r.grip[side];
    const sg = side === "L" ? 1 : -1;
    const pieces: SDF[] = [place(sdEllipsoid([0, 0.045 * k, 0], [0.036 * k, 0.05 * k, 0.014 * k]), m)];
    const fingers: [number, number][] = [[-0.027, 0.07], [-0.009, 0.077], [0.009, 0.075], [0.027, 0.062]];
    for (const [fx, fl] of fingers) {
      const base: V3 = [sg * fx * k, 0.088 * k, 0];
      let at = base;
      let ang = 0;
      for (const seg of [1, 0.62, 0.45]) {
        // Curl toward the palm (+z in hand space) by `grip`.
        ang += g * 0.55 + 0.04;
        const l = fl * k * 0.5 * seg;
        const next: V3 = [at[0], at[1] + Math.cos(ang) * l, at[2] + Math.sin(ang) * l];
        pieces.push(place(sdCapsule(at, next, 0.0085 * k * (1 - 0.1 * seg), 0.0078 * k), m));
        at = next;
      }
    }
    const t0: V3 = [sg * 0.028 * k, 0.025 * k, 0.004 * k];
    const t1: V3 = [sg * (0.05 - 0.02 * g) * k, 0.06 * k, 0.012 * k + g * 0.025 * k];
    const t2: V3 = [sg * (0.056 - 0.03 * g) * k, 0.092 * k - g * 0.01 * k, 0.018 * k + g * 0.045 * k];
    pieces.push(place(sdCapsule(t0, t1, 0.012 * k, 0.0105 * k), m), place(sdCapsule(t1, t2, 0.0105 * k, 0.009 * k), m));
    return sdUnion(0.008 * k, ...pieces);
  };
  const footSdf = (side: "L" | "R"): SDF => {
    const m = r.feet[side];
    const heel = sdEllipsoid([0, -0.038 * k, -0.025 * k], [0.037 * k, 0.037 * k, 0.05 * k]);
    const ball = sdEllipsoid([0, -0.052 * k, 0.07 * k], [0.043 * k, 0.026 * k, 0.07 * k]);
    const toes = sdCapsule([0, -0.058 * k, 0.12 * k], [0, -0.056 * k, 0.17 * k], 0.02 * k, 0.016 * k);
    const ankle = sdCapsule([0, 0, 0], [0, -0.03 * k, 0], 0.033 * k, 0.036 * k);
    return place(sdUnion(0.03 * k, heel, ball, toes, ankle), m);
  };
  return { body, head, hands: [handSdf("L"), handSdf("R")], feet: [footSdf("L"), footSdf("R")] };
}

function boundsOf(pts: V3[], pad: number): { min: V3; max: V3 } {
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) for (let c = 0; c < 3; c++) {
    min[c] = Math.min(min[c], p[c] - pad);
    max[c] = Math.max(max[c], p[c] + pad);
  }
  return { min, max };
}

/**
 * A person: smooth-blended skin from signed distance fields (limb capsules,
 * torso, head and hand shapes melted together), with hair, clothes and shoes
 * as separate shells so each gets its own material. Posed with
 * `poses.*` or your own `Pose`, by joint targets (hands and feet go where you
 * say; elbows and knees follow through two-bone IK), then meshed with surface
 * nets. Roles: `skin`, `hair`, `top`, `bottom`, `shoes`, `eye`, `cigarette`, `ember`.
 */
export function humanoid(o: HumanoidOptions = {}): Humanoid {
  const sex = o.sex ?? "female";
  const outfit: Required<Outfit> = { top: "tee", bottom: "jeans", shoes: "sneakers", hair: sex === "male" ? "short" : "long", ...o.outfit };
  let pose = o.pose;
  const height = o.height ?? (sex === "male" ? 1.78 : 1.68);
  const k = height / 1.68;
  // The hand-to-mouth pose needs the mouth: do a first solve, then aim the wrist.
  let rig = solve({ ...o, pose });
  const mouth = (m: M4): V3 => xformPoint(m, [0, -0.056 * k, 0.088 * k]);
  let mouthP = mouth(rig.Mhead);
  if (o.cigarette && pose) {
    // The fingers' tip is ~0.17 from the wrist along the forearm: put the cigarette end near the lips.
    const dirIn = norm(sub(mouthP, rig.J.elbowR));
    const wrist = sub(mouthP, mul(dirIn, 0.15 * k));
    pose = { ...pose, armR: { ...pose.armR, end: add(wrist, [0.0, -0.01, -0.0]) } };
    rig = solve({ ...o, pose });
    mouthP = mouth(rig.Mhead);
  }
  const { J } = rig;
  const sk = skinSdf(rig);
  const parts: Part[] = [];
  const vox = o.voxel ?? 0.014;
  // Hands, feet, hair and shoes are meshed finer than the body, coarser when the body is.
  const fine = Math.max(1, vox / 0.02);
  const mesh = (f: SDF, pts: V3[], pad: number, voxel: number, smoothIt = 1): Poly => {
    const b = boundsOf(pts, pad);
    return smooth(surfaceNets(f, { min: b.min, max: b.max, voxel }), smoothIt);
  };
  const bodyPts = Object.values(J);
  parts.push(part("body", "skin", mesh(sk.body, bodyPts, 0.16 * k, vox), { crease: 120 }));
  parts.push(part("head", "skin", mesh(sk.head, [J.head, J.neck], 0.2 * k, vox * 0.4, 1), { crease: 120 }));
  for (const sg of [1, -1]) {
    const c = xformPoint(rig.Mhead, [sg * 0.032 * k, 0.016 * k, 0.07 * k]);
    parts.push(part(sg > 0 ? "eyeL" : "eyeR", "eye", transform(lathe(Array.from({ length: 9 }, (_, i) => [Math.sin((i / 8) * Math.PI) * 0.0095 * k, -Math.cos((i / 8) * Math.PI) * 0.0095 * k] as [number, number]), { segments: 10 }), translation(c)), { crease: 120 }));
  }
  for (const [i, s] of (["L", "R"] as const).entries()) {
    parts.push(part(`hand${s}`, "skin", mesh(sk.hands[i], [J[`wrist${s}`]], 0.2 * k, 0.006 * fine, 1), { crease: 120 }));
    parts.push(part(`foot${s}`, "skin", mesh(sk.feet[i], [J[`ankle${s}`]], 0.18 * k, 0.009 * fine, 1), { crease: 120 }));
  }
  // ---- Hair ----
  const h = rig.Mhead;
  const hairSdf = (style: Outfit["hair"]): SDF | null => {
    if (!style || style === "none") return null;
    const cap = place(sdEllipsoid([0, 0.03 * k, -0.012 * k], [0.088 * k, 0.103 * k, 0.1 * k]), h);
    // Everything in front of the ears and below the hairline is face, not hair.
    const face = place(sdBox([0, -0.066 * k, 0.106 * k], [0.1 * k, 0.126 * k, 0.094 * k], 0.01), h);
    const scalp = sdSubtract(cap, face, 0.006 * k);
    const nape = place(sdEllipsoid([0, -0.05 * k, -0.045 * k], [0.07 * k, 0.07 * k, 0.06 * k]), h);
    const bits: SDF[] = [scalp, nape];
    if (style === "bun") bits.push(place(sdSphere([0, 0.075 * k, -0.105 * k], 0.045 * k), h));
    if (style === "ponytail") bits.push(sdCapsule(xformPoint(h, [0, 0.03 * k, -0.095 * k]), xformPoint(h, [0, -0.1 * k, -0.15 * k]), 0.03 * k, 0.012 * k));
    if (style === "long") bits.push(sdCapsule(xformPoint(h, [0, 0.0, -0.085 * k]), xformPoint(h, [0, -0.2 * k, -0.095 * k]), 0.075 * k, 0.07 * k));
    return sdUnion(0.02 * k, ...bits);
  };
  const hs = hairSdf(outfit.hair);
  if (hs) parts.push(part("hair", "hair", mesh(hs, [J.head, add(J.head, [0, -0.25 * k, 0])], 0.22 * k, 0.0085 * fine, 2), { crease: 100 }));

  // ---- Clothes ----
  const th = 0.011 * k;
  const fem = sex === "female";
  const torsoShell = (grow: number): SDF =>
    sdUnion(
      0.07 * k,
      place(sdEllipsoid([0, 0, 0], [(fem ? 0.158 : 0.145) * k + grow, 0.1 * k + grow, 0.1 * k + grow]), rig.Mpelvis),
      place(sdEllipsoid([0, 0.1 * k, 0.005], [(fem ? 0.118 : 0.135) * k + grow, 0.12 * k, 0.088 * k + grow]), rig.Mpelvis),
      place(sdEllipsoid([0, 0.02 * k, 0], [(fem ? 0.14 : 0.17) * k + grow, 0.165 * k, (fem ? 0.092 : 0.105) * k + grow]), rig.Mchest),
      place(sdEllipsoid([0, 0.1 * k, -0.005], [(fem ? 0.158 : 0.19) * k + grow, 0.07 * k, 0.082 * k + grow]), rig.Mchest),
      ...(fem ? [1, -1].map((sg) => place(sdEllipsoid([sg * 0.07 * k, 0.015 * k, 0.07 * k], [0.052 * k + grow, 0.05 * k + grow, 0.05 * k + grow]), rig.Mchest)) : []),
      ...[1, -1].map((sg) => place(sdEllipsoid([sg * 0.07 * k, -0.02 * k, -0.045 * k], [0.08 * k + grow, 0.085 * k + grow, 0.07 * k + grow]), rig.Mpelvis)),
    );
  const sleeve = (side: "L" | "R", length: number, grow: number): SDF =>
    clip(
      sdUnion(
        0.03 * k,
        sdCapsule(J[`shoulder${side}`], J[`elbow${side}`], 0.047 * k + grow, 0.037 * k + grow),
        sdCapsule(J[`elbow${side}`], J[`wrist${side}`], 0.037 * k + grow, 0.026 * k + grow),
        sdSphere(J[`shoulder${side}`], 0.056 * k + grow),
      ),
      slab(J[`shoulder${side}`], J[`wrist${side}`], -0.2, length),
    );
  // A leg's shell between fractions `from` and `to` of the way hip -> knee -> ankle.
  const legShell = (side: "L" | "R", from: number, to: number, grow: number): SDF => {
    const f = sdUnion(0.02 * k, sdCapsule(J[`hip${side}`], J[`knee${side}`], 0.088 * k + grow, 0.054 * k + grow), sdCapsule(J[`knee${side}`], J[`ankle${side}`], 0.052 * k + grow, 0.033 * k + grow));
    const a = J[`hip${side}`];
    const b = J[`knee${side}`];
    const c = J[`ankle${side}`];
    const ab = sub(b, a);
    const bc = sub(c, b);
    const total = len(ab) + len(bc);
    const along = (x: number, y: number, z: number): number => {
      const p: V3 = [x, y, z];
      const s1 = clamp(dot(sub(p, a), ab) / dot(ab, ab), 0, 1);
      const s2 = clamp(dot(sub(p, b), bc) / dot(bc, bc), 0, 1);
      const d1 = len(sub(p, add(a, mul(ab, s1))));
      const d2 = len(sub(p, add(b, mul(bc, s2))));
      return d1 <= d2 ? s1 * len(ab) : len(ab) + s2 * len(bc);
    };
    return (x, y, z) => Math.max(f(x, y, z), from * total - along(x, y, z), along(x, y, z) - to * total);
  };
  const top = outfit.top;
  const longTop = top === "dress" || top === "coat";
  if (top !== "none") {
    const grow = top === "coat" ? 0.03 * k : top === "jacket" ? 0.018 * k : th;
    const inv = invRigid(rig.Mpelvis);
    // Tee and jacket end at the hip; a dress or coat carries on over the thighs.
    const hem: SDF = longTop ? () => -1 : (x, y, z) => -(xformPoint(inv, [x, y, z])[1] + 0.07 * k);
    const sleeves = top === "tee" ? 0.38 : top === "dress" ? 0 : 1.0;
    let shell: SDF = clip(torsoShell(grow), hem);
    const pieces: SDF[] = [shell];
    if (sleeves > 0) pieces.push(sleeve("L", sleeves, grow), sleeve("R", sleeves, grow));
    if (longTop) {
      const len2 = top === "coat" ? 0.8 : 0.62;
      // One skirt volume: both thighs melted together with the hips.
      pieces.push(sdUnion(0.11 * k, legShell("L", 0.0, len2, grow + 0.014 * k), legShell("R", 0.0, len2, grow + 0.014 * k), place(sdEllipsoid([0, 0, 0], [0.17 * k, 0.1 * k, 0.11 * k]), rig.Mpelvis)));
    }
    shell = sdUnion(0.03 * k, ...pieces);
    shell = sdSubtract(shell, sdCapsule(J.neck, add(J.neck, rot(rig.Mneck, [0, 0.12 * k, 0])), 0.058 * k, 0.058 * k), 0.01 * k);
    parts.push(part("top", "top", mesh(sdDisp(shell, wrinkle(0.003 * k, top === "dress" ? 55 : 70, 1)), bodyPts, 0.18 * k, vox * 0.8, 1), { crease: 110 }));
  }
  const bottom = outfit.bottom;
  if (bottom !== "none" && !longTop) {
    const grow = th * 1.2;
    const end = bottom === "shorts" ? 0.4 : bottom === "skirt" ? 0.5 : 0.985;
    const legs = sdUnion(0.03 * k, legShell("L", 0.0, end, grow), legShell("R", 0.0, end, grow));
    const inv = invRigid(rig.Mpelvis);
    const hips = clip(
      place(sdEllipsoid([0, 0.0, 0], [(fem ? 0.158 : 0.145) * k + grow, 0.1 * k + grow, 0.1 * k + grow]), rig.Mpelvis),
      (x, y, z) => xformPoint(inv, [x, y, z])[1] - 0.05 * k,
    );
    parts.push(part("bottom", "bottom", mesh(sdDisp(sdUnion(0.03 * k, legs, hips), wrinkle(0.003 * k, 60, 3)), bodyPts, 0.18 * k, vox * 0.8, 1), { crease: 110 }));
  }
  if (outfit.shoes !== "none") {
    const boot = outfit.shoes === "boots";
    for (const s of ["L", "R"] as const) {
      const sole = place(
        sdUnion(
          0.02 * k,
          sdEllipsoid([0, -0.044 * k, -0.01 * k], [0.05 * k, 0.052 * k, 0.078 * k]),
          sdEllipsoid([0, -0.056 * k, 0.07 * k], [0.054 * k, 0.04 * k, 0.092 * k]),
          sdCapsule([0, -0.06 * k, 0.13 * k], [0, -0.058 * k, 0.17 * k], 0.026 * k, 0.02 * k),
        ),
        rig.feet[s],
      );
      const a = J[`ankle${s}`];
      const kn = J[`knee${s}`];
      const shaft = sdCapsule(a, add(a, mul(sub(kn, a), boot ? 0.4 : 0.08)), (boot ? 0.043 : 0.04) * k, (boot ? 0.047 : 0.04) * k);
      parts.push(part(`shoe${s}`, "shoes", mesh(sdUnion(0.02 * k, sole, shaft), [a], 0.25 * k, 0.008 * fine, 1), { crease: 100 }));
    }
  }

  // ---- Cigarette ----
  let tip: V3 | undefined;
  if (o.cigarette) {
    const m = rig.hands.R;
    const from = xformPoint(m, [0.0, 0.1 * k, 0.0]);
    const dir = norm(sub(mouthP, from));
    const a = sub(from, mul(dir, 0.02));
    const b = add(from, mul(dir, 0.085));
    tip = b;
    const stick = (p: V3, q: V3, r: number): Poly => {
      const d = sub(q, p);
      const y = norm(d);
      const base = frame(p, y, [0, 0, 1]);
      return transform(lathe([[0, 0], [r, 0], [r, len(d)], [0, len(d)]], { segments: 8 }), base);
    };
    parts.push(part("cigarette", "cigarette", stick(a, sub(b, mul(dir, 0.008)), 0.0042), { crease: 60 }));
    parts.push(part("ember", "ember", stick(sub(b, mul(dir, 0.008)), b, 0.0044), { crease: 60 }));
  }

  return { parts, joints: J, mouth: mouthP, cigaretteTip: tip };
}

/** Inverse of a rigid transform (rotation + translation). */
function invRigid(m: M4): M4 {
  const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0];
  const t: V3 = [m[12], m[13], m[14]];
  const it = rot([r[0], r[1], r[2], 0, r[4], r[5], r[6], 0, r[8], r[9], r[10], 0, 0, 0, 0, 1], t);
  return [r[0], r[1], r[2], 0, r[4], r[5], r[6], 0, r[8], r[9], r[10], 0, -it[0], -it[1], -it[2], 1];
}

const sdDisp = (f: SDF, g: (x: number, y: number, z: number) => number): SDF => (x, y, z) => f(x, y, z) + g(x, y, z);
