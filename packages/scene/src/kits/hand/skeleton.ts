// The hand's skeleton: the 25 WebXR hand joints (`wrist`, `thumb-metacarpal`..`pinky-finger-tip`) at
// adult proportions, and each bone's frame (along the bone, across it toward the little finger, and
// out of the back of the hand) that the shape, the skin weights and the textures are measured in.
//
// Model space is glTF's, in metres, laid out like a WebXR right hand: the fingers point down -Y, the
// back of the hand faces +X and the thumb is on the -Z side.
import type { V3 } from "../../model/vec.ts";
import { add, cross, dot, len, mul, norm, sub } from "../../model/vec.ts";

export const HAND_JOINTS = [
  "wrist",
  "thumb-metacarpal",
  "thumb-phalanx-proximal",
  "thumb-phalanx-distal",
  "thumb-tip",
  "index-finger-metacarpal",
  "index-finger-phalanx-proximal",
  "index-finger-phalanx-intermediate",
  "index-finger-phalanx-distal",
  "index-finger-tip",
  "middle-finger-metacarpal",
  "middle-finger-phalanx-proximal",
  "middle-finger-phalanx-intermediate",
  "middle-finger-phalanx-distal",
  "middle-finger-tip",
  "ring-finger-metacarpal",
  "ring-finger-phalanx-proximal",
  "ring-finger-phalanx-intermediate",
  "ring-finger-phalanx-distal",
  "ring-finger-tip",
  "pinky-finger-metacarpal",
  "pinky-finger-phalanx-proximal",
  "pinky-finger-phalanx-intermediate",
  "pinky-finger-phalanx-distal",
  "pinky-finger-tip",
] as const;

export type HandJointName = (typeof HAND_JOINTS)[number];
export type DigitName = "thumb" | "index" | "middle" | "ring" | "pinky";

/** Toward the fingertips. */
export const ALONG: V3 = [0, -1, 0];
/** Across the palm, from the thumb toward the little finger. */
export const ACROSS: V3 = [0, 0, 1];
/** Out of the back of the hand. */
export const BACK: V3 = [1, 0, 0];
/** The wrist joint. */
export const WRIST: V3 = [0.031, 0.056, 0.008];

/** A point `s` mm along the hand, `a` mm across it and `h` mm out of its back, from the wrist joint. */
export function handPoint(s: number, a: number, h: number): V3 {
  return add(WRIST, add(mul(ALONG, s / 1000), add(mul(ACROSS, a / 1000), mul(BACK, h / 1000))));
}

/** A point's hand coordinates in mm: along, across and out of the back, from the wrist joint. */
export function handCoords(p: V3): [number, number, number] {
  const q = sub(p, WRIST);
  return [dot(q, ALONG) * 1000, dot(q, ACROSS) * 1000, dot(q, BACK) * 1000];
}

/** Half-width across, and the flesh's reach toward the back and the palm, from the bone's axis (mm). */
export interface Section {
  /** Mm along the digit from its first phalanx joint (the knuckle). */
  t: number;
  across: number;
  back: number;
  palm: number;
}

export interface Bone {
  /** The joint the bone hangs from (its vertices follow this joint). */
  joint: HandJointName;
  from: V3;
  to: V3;
  length: number;
  /** Unit axes: along the bone, across it toward the little finger, out of its back. */
  u: V3;
  v: V3;
  w: V3;
  /** Mm along the digit at `from` (0 at the knuckle; negative on the metacarpal). */
  t0: number;
}

export interface Digit {
  name: DigitName;
  /** Joints from the metacarpal to the tip, in model space. */
  joints: V3[];
  names: HandJointName[];
  /** Metacarpal, then each phalanx; the last ends at the tip joint. */
  bones: Bone[];
  /** Flesh around the phalanges, by `t`. */
  sections: Section[];
  /** Mm the rounded fingertip reaches past the tip joint. */
  cap: number;
  /** Mm along the digit of each phalanx joint (knuckle first) and the tip joint. */
  stations: number[];
}

export interface HandSkeleton {
  joints: Record<HandJointName, V3>;
  /** Parent joint of each (the wrist is the root). */
  parent: Partial<Record<HandJointName, HandJointName>>;
  digits: Record<DigitName, Digit>;
}

const rad = Math.PI / 180;

interface FingerSpec {
  cmc: [number, number, number];
  mcp: [number, number, number];
  /** Spread from straight ahead toward the little finger, degrees. */
  splay: number;
  /** Rest flexion at the knuckle, middle and end joints, degrees. */
  flex: [number, number, number];
  /** Proximal, middle and distal phalanx (to the tip joint), mm. */
  lengths: [number, number, number];
  /** Flesh thickness relative to the middle finger. */
  scale: number;
  cap: number;
}

// Joint positions in hand mm (along, across, back). Bone lengths follow adult anthropometry (hand
// length about 188 mm from the wrist crease to the middle fingertip); the knuckles drop toward the
// little finger along the transverse arch.
const FINGERS: Record<Exclude<DigitName, "thumb">, FingerSpec> = {
  index: { cmc: [31, -5, 3], mcp: [89, -15.5, 2.5], splay: -3, flex: [8, 12, 6], lengths: [42, 25, 15], scale: 0.97, cap: 6.8 },
  middle: { cmc: [32, 5, 4], mcp: [92, 4.5, 3], splay: 0, flex: [8, 12, 6], lengths: [46, 28.5, 16], scale: 1, cap: 7 },
  ring: { cmc: [30, 14.5, 3], mcp: [87.5, 23.5, 1], splay: 3.5, flex: [9, 13, 7], lengths: [43, 27, 15.5], scale: 0.94, cap: 6.7 },
  pinky: { cmc: [28, 23.5, 1], mcp: [79, 40.5, -2.5], splay: 8, flex: [10, 14, 8], lengths: [34, 20.5, 14], scale: 0.81, cap: 6 },
};

// The middle finger's flesh; the others scale it.
const FINGER_SECTIONS = (L: [number, number, number]): Section[] => {
  const pip = L[0];
  const dip = L[0] + L[1];
  const tip = dip + L[2];
  return [
    { t: -6, across: 10.6, back: 8.8, palm: 12 },
    { t: 0, across: 10.4, back: 8.6, palm: 10.6 },
    // Shafts narrow between the joints, the joints broaden over the condyles.
    { t: pip * 0.55, across: 9.15, back: 6.7, palm: 9.4 },
    { t: pip, across: 9.85, back: 7.95, palm: 7.6 },
    { t: pip + L[1] * 0.5, across: 8.35, back: 6.0, palm: 8.0 },
    { t: dip, across: 8.65, back: 6.65, palm: 6.8 },
    { t: dip + L[2] * 0.45, across: 8.2, back: 5.5, palm: 7.9 },
    { t: tip, across: 7.0, back: 5.0, palm: 7.0 },
  ];
};

const THUMB = {
  cmc: [30, -20, -9] as [number, number, number],
  // Directions of the metacarpal, proximal and distal phalanx (along, across, back), and lengths (mm).
  dirs: [
    [0.74, -0.5, -0.45],
    [0.84, -0.45, -0.3],
    [0.87, -0.4, -0.28],
  ] as [number, number, number][],
  lengths: [41, 31, 18.5],
  // Out of the thumbnail: the thumb is turned about 70 degrees from the back of the hand.
  back: [0.05, -0.8, 0.6] as [number, number, number],
  cap: 7.8,
};

const THUMB_SECTIONS = (L: number[]): Section[] => {
  const mcp = 0;
  const ip = L[1];
  const tip = L[1] + L[2];
  return [
    { t: -L[0], across: 12.5, back: 10.5, palm: 14 },
    { t: -L[0] * 0.5, across: 12, back: 9.5, palm: 13.5 },
    { t: mcp, across: 11.6, back: 9.2, palm: 10.8 },
    { t: ip * 0.5, across: 10.3, back: 7.3, palm: 9.8 },
    { t: ip, across: 11.2, back: 8.6, palm: 8.4 },
    { t: ip + L[2] * 0.45, across: 10.6, back: 7.0, palm: 10.0 },
    { t: tip, across: 9.2, back: 6.2, palm: 9.0 },
  ];
};

function bonesOf(names: HandJointName[], joints: V3[], back: (u: V3) => V3, t0: number): Bone[] {
  const bones: Bone[] = [];
  let t = t0;
  for (let i = 0; i + 1 < joints.length; i++) {
    const d = sub(joints[i + 1], joints[i]);
    const length = len(d);
    const u = norm(d);
    const w0 = back(u);
    const w = norm(sub(w0, mul(u, dot(w0, u))));
    const v = norm(cross(u, w));
    bones.push({ joint: names[i], from: joints[i], to: joints[i + 1], length, u, v, w, t0: t });
    t += length * 1000;
  }
  return bones;
}

/** The hand's rest skeleton, in model space. */
export function handSkeleton(): HandSkeleton {
  const joints = {} as Record<HandJointName, V3>;
  const parent: Partial<Record<HandJointName, HandJointName>> = {};
  const digits = {} as Record<DigitName, Digit>;
  joints.wrist = WRIST;

  for (const [name, f] of Object.entries(FINGERS) as [Exclude<DigitName, "thumb">, FingerSpec][]) {
    const prefix = `${name}-finger` as const;
    const names = [`${prefix}-metacarpal`, `${prefix}-phalanx-proximal`, `${prefix}-phalanx-intermediate`, `${prefix}-phalanx-distal`, `${prefix}-tip`] as HandJointName[];
    const cmc = handPoint(...f.cmc);
    const mcp = handPoint(...f.mcp);
    const ahead = norm(add(mul(ALONG, Math.cos(f.splay * rad)), mul(ACROSS, Math.sin(f.splay * rad))));
    const pts: V3[] = [cmc, mcp];
    let bend = 0;
    let at = mcp;
    for (let k = 0; k < 3; k++) {
      bend += f.flex[k];
      const d = norm(add(mul(ahead, Math.cos(bend * rad)), mul(BACK, -Math.sin(bend * rad))));
      at = add(at, mul(d, f.lengths[k] / 1000));
      pts.push(at);
    }
    names.forEach((n, i) => {
      joints[n] = pts[i];
      parent[n] = i === 0 ? "wrist" : names[i - 1];
    });
    const metaLen = len(sub(mcp, cmc)) * 1000;
    const sections = FINGER_SECTIONS(f.lengths).map((s) => ({ t: s.t, across: s.across * f.scale, back: s.back * f.scale, palm: s.palm * f.scale }));
    const stations = [0, f.lengths[0], f.lengths[0] + f.lengths[1], f.lengths[0] + f.lengths[1] + f.lengths[2]];
    digits[name] = { name, joints: pts, names, bones: bonesOf(names, pts, () => BACK, -metaLen), sections, cap: f.cap, stations };
  }

  const tn = ["thumb-metacarpal", "thumb-phalanx-proximal", "thumb-phalanx-distal", "thumb-tip"] as HandJointName[];
  const tp: V3[] = [handPoint(...THUMB.cmc)];
  const toModel = (d: [number, number, number]) => norm(add(mul(ALONG, d[0]), add(mul(ACROSS, d[1]), mul(BACK, d[2]))));
  THUMB.dirs.forEach((d, i) => tp.push(add(tp[i], mul(toModel(d), THUMB.lengths[i] / 1000))));
  tn.forEach((n, i) => {
    joints[n] = tp[i];
    parent[n] = i === 0 ? "wrist" : tn[i - 1];
  });
  const thumbBack = toModel(THUMB.back);
  digits.thumb = {
    name: "thumb",
    joints: tp,
    names: tn,
    bones: bonesOf(tn, tp, () => thumbBack, -THUMB.lengths[0]),
    sections: THUMB_SECTIONS(THUMB.lengths),
    cap: THUMB.cap,
    stations: [0, THUMB.lengths[1], THUMB.lengths[1] + THUMB.lengths[2]],
  };
  return { joints, parent, digits };
}

/** Rest positions of the 25 joints in model space (metres): what `model.bones` drives. */
export function handJoints(): Record<HandJointName, V3> {
  return handSkeleton().joints;
}

const KEYS = ["across", "back", "palm"] as const;
const sectionOut: [number, number, number] = [0, 0, 0];

/**
 * Flesh at `t` mm along a digit: a cubic through the sections (slopes averaged across each one, so
 * the surface has no flat bands at the keys). Returns a shared array; copy it to keep it.
 */
export function sectionAt(sections: Section[], t: number): [number, number, number] {
  const n = sections.length;
  if (t <= sections[0].t || t >= sections[n - 1].t) {
    const s = t <= sections[0].t ? sections[0] : sections[n - 1];
    sectionOut[0] = s.across;
    sectionOut[1] = s.back;
    sectionOut[2] = s.palm;
    return sectionOut;
  }
  let i = 0;
  while (t > sections[i + 1].t) i++;
  let slopes = slopeCache.get(sections);
  if (!slopes) {
    slopes = new Float64Array(n * 3);
    for (let j = 1; j < n - 1; j++)
      for (let c = 0; c < 3; c++) {
        const k = KEYS[c];
        const l = sections[j - 1];
        const r = sections[j + 1];
        const m = sections[j];
        slopes[j * 3 + c] = 0.5 * ((m[k] - l[k]) / (m.t - l.t) + (r[k] - m[k]) / (r.t - m.t));
      }
    slopeCache.set(sections, slopes);
  }
  const a = sections[i];
  const b = sections[i + 1];
  const h = b.t - a.t;
  const x = (t - a.t) / h;
  const x2 = x * x;
  const x3 = x2 * x;
  const h00 = 2 * x3 - 3 * x2 + 1;
  const h10 = (x3 - 2 * x2 + x) * h;
  const h01 = -2 * x3 + 3 * x2;
  const h11 = (x3 - x2) * h;
  sectionOut[0] = h00 * a.across + h10 * slopes[i * 3] + h01 * b.across + h11 * slopes[i * 3 + 3];
  sectionOut[1] = h00 * a.back + h10 * slopes[i * 3 + 1] + h01 * b.back + h11 * slopes[i * 3 + 4];
  sectionOut[2] = h00 * a.palm + h10 * slopes[i * 3 + 2] + h01 * b.palm + h11 * slopes[i * 3 + 5];
  return sectionOut;
}

const slopeCache = new WeakMap<Section[], Float64Array>();
