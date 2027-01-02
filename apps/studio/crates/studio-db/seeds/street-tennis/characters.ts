// The two athletes: original stylised characters built from simple solids and
// posed every frame. Legs and arms use two-bone inverse kinematics, feet stay
// planted until they have to step, and each stroke is keyframed around the
// predicted contact point so the string bed meets the ball where it will be.
//
// Athlete space: +y up, +z forward, -x toward the racket (right) hand.

import type { Pose, Vec3 } from "@motion-sdk/game";
import { add, alignY, clamp, cross, dot, eulerFromBasis, length, lerp, mix, normalize, scale, smooth, solveTwoBone, sub, yawVec } from "@motion-sdk/game";

import type { Side } from "./court";

export const ARM = { upper: 0.3, fore: 0.28 };
export const LEG = { thigh: 0.44, shin: 0.44 };
/** Grip to the middle of the strings. */
export const RACKET_REACH = 0.47;

export interface PartSpec {
  part: string;
  geometry:
    | { type: "sphere"; radius: number }
    | { type: "capsule"; radius: number; length: number }
    | { type: "cylinder"; radius: number; height: number }
    | { type: "box"; size: Vec3; bevel?: number }
    | { type: "torus"; radius: number; tube: number };
  material: string;
}

export const athleteId = (side: Side): string => `athlete_${side}`;

/** Every solid of one athlete; the scene builder and the game both read this. */
export function athleteParts(side: Side): PartSpec[] {
  const kit = side === "near" ? "teal" : "coral";
  const skin = side === "near" ? "skin_warm" : "skin_deep";
  const hair = side === "near" ? "hair_auburn" : "hair_black";
  const capsule = (radius: number, len: number) => ({ type: "capsule" as const, radius, length: len });
  const ball = (radius: number) => ({ type: "sphere" as const, radius });
  const block = (size: Vec3, bevel: number) => ({ type: "box" as const, size, bevel });
  const parts: PartSpec[] = [
    { part: "hips", geometry: block([0.3, 0.17, 0.2], 0.07), material: "shorts" },
    { part: "waist", geometry: capsule(0.125, 0.12), material: `shirt_${kit}` },
    { part: "chest", geometry: block([0.4, 0.34, 0.24], 0.11), material: `shirt_${kit}` },
    { part: "stripe", geometry: block([0.41, 0.05, 0.25], 0.02), material: "shirt_trim" },
    { part: "neck", geometry: { type: "cylinder", radius: 0.052, height: 0.11 }, material: skin },
    { part: "head", geometry: ball(0.125), material: skin },
    { part: "hair", geometry: ball(0.131), material: hair },
    { part: "band", geometry: { type: "torus", radius: 0.119, tube: 0.019 }, material: `shirt_${kit}` },
    { part: "eye_l", geometry: ball(0.017), material: "eye" },
    { part: "eye_r", geometry: ball(0.017), material: "eye" },
  ];
  if (side === "far") parts.push({ part: "knot", geometry: ball(0.07), material: hair });
  else parts.push({ part: "fringe", geometry: block([0.17, 0.05, 0.08], 0.022), material: hair });
  for (const s of ["l", "r"]) {
    parts.push(
      { part: `shoulder_${s}`, geometry: ball(0.076), material: `shirt_${kit}` },
      { part: `arm_up_${s}`, geometry: capsule(0.054, 0.23), material: skin },
      { part: `arm_lo_${s}`, geometry: capsule(0.044, 0.21), material: skin },
      { part: `hand_${s}`, geometry: ball(0.052), material: skin },
      { part: `wrist_${s}`, geometry: { type: "cylinder", radius: 0.052, height: 0.07 }, material: "shirt_trim" },
      { part: `shorts_${s}`, geometry: capsule(0.094, 0.14), material: "shorts" },
      { part: `thigh_${s}`, geometry: capsule(0.074, 0.31), material: skin },
      { part: `shin_${s}`, geometry: capsule(0.056, 0.33), material: skin },
      { part: `sock_${s}`, geometry: { type: "cylinder", radius: 0.062, height: 0.15 }, material: "sock" },
      { part: `shoe_${s}`, geometry: block([0.13, 0.085, 0.27], 0.04), material: `shoe_${kit}` },
      { part: `sole_${s}`, geometry: block([0.14, 0.03, 0.285], 0.012), material: "sole" },
    );
  }
  parts.push(
    { part: "grip", geometry: capsule(0.021, 0.18), material: "grip_tape" },
    { part: "throat", geometry: block([0.15, 0.13, 0.016], 0.007), material: `frame_${kit}` },
    { part: "frame", geometry: { type: "torus", radius: 0.135, tube: 0.015 }, material: `frame_${kit}` },
    { part: "strings", geometry: { type: "cylinder", radius: 0.128, height: 0.004 }, material: "strings" },
  );
  return parts;
}

export type StrokeKind = "forehand" | "backhand" | "serve" | "volley";

export interface Stroke {
  kind: StrokeKind;
  /** Which side of the body a volley is played on. */
  forehand: boolean;
  /** Seconds relative to the contact: negative before it. */
  t: number;
  /** World position of the ball at contact. */
  contact: Vec3;
  /** World normal of the string bed at contact. */
  normal: Vec3;
}

export interface AthleteFrame {
  x: number;
  z: number;
  /** Degrees about +y; 0 faces +z. */
  yaw: number;
  velocity: [number, number];
  stroke: Stroke | null;
  /** Seconds since a split step began. */
  hop: number;
  /** Holding the ball before a serve. */
  holding: boolean;
  /** Tossing it. */
  tossing: boolean;
  /** World position the head follows. */
  look: Vec3;
  time: number;
}

interface Foot {
  at: Vec3;
  from: Vec3;
  to: Vec3;
  /** 1 when planted, below 1 mid step. */
  t: number;
  duration: number;
}

interface RacketPose {
  grip: Vec3;
  axis: Vec3;
  normal: Vec3;
}

const key = (grip: Vec3, axis: Vec3, normal: Vec3): RacketPose => ({ grip, axis: normalize(axis), normal: normalize(normal) });

const READY = key([-0.1, 1.0, 0.36], [0.3, 0.55, 0.78], [1, 0, -0.2]);
const STROKES: Record<StrokeKind, { back: RacketPose; follow: RacketPose; twist: [number, number] }> = {
  forehand: {
    back: key([-0.58, 1.14, -0.24], [-0.55, 0.4, -0.75], [0.2, -0.2, 1]),
    follow: key([0.2, 1.52, 0.24], [0.72, 0.5, -0.4], [0.35, -0.55, 0.7]),
    twist: [-55, 42],
  },
  backhand: {
    back: key([0.34, 1.08, -0.2], [0.75, 0.25, -0.6], [-0.2, -0.2, 1]),
    follow: key([-0.5, 1.48, 0.16], [-0.72, 0.55, -0.4], [-0.35, -0.5, 0.75]),
    twist: [55, -38],
  },
  serve: {
    back: key([-0.38, 1.72, -0.14], [0.15, -0.62, -0.76], [1, 0.1, 0]),
    follow: key([0.2, 0.92, 0.32], [0.5, -0.8, 0.2], [0.3, 0.2, 1]),
    twist: [-48, 36],
  },
  volley: {
    back: key([-0.42, 1.3, 0.12], [-0.45, 0.85, 0.1], [0, 0, 1]),
    follow: key([-0.22, 1.12, 0.5], [-0.35, 0.65, 0.65], [0, 0.35, 1]),
    twist: [-22, 8],
  },
};

const blendPose = (a: RacketPose, b: RacketPose, t: number): RacketPose => ({
  grip: mix(a.grip, b.grip, t),
  axis: normalize(mix(a.axis, b.axis, t)),
  normal: normalize(mix(a.normal, b.normal, t)),
});

const mirrorPose = (p: RacketPose): RacketPose => ({
  grip: [-p.grip[0], p.grip[1], p.grip[2]],
  axis: [-p.axis[0], p.axis[1], p.axis[2]],
  normal: [-p.normal[0], p.normal[1], p.normal[2]],
});

/** Seconds before contact a stroke starts preparing. */
export const STROKE_LEAD = 0.55;
export const STROKE_TAIL = 0.52;

export class AthleteRig {
  readonly side: Side;
  #feet: [Foot, Foot] | null = null;

  constructor(side: Side) {
    this.side = side;
  }

  reset(): void {
    this.#feet = null;
  }

  /** Move the feet: plant, and step when the body has moved away from them. */
  step(dt: number, frame: AthleteFrame): void {
    const speed = Math.hypot(frame.velocity[0], frame.velocity[1]);
    const ideal = (left: boolean): Vec3 => {
      const local: Vec3 = [left ? 0.2 : -0.2, 0, left ? 0.08 : -0.04];
      const w = yawVec(local, frame.yaw);
      return [frame.x + w[0] + frame.velocity[0] * 0.13, 0, frame.z + w[2] + frame.velocity[1] * 0.13];
    };
    if (!this.#feet) {
      this.#feet = [true, false].map((left) => {
        const at = ideal(left);
        return { at, from: at, to: at, t: 1, duration: 0.15 };
      }) as [Foot, Foot];
    }
    const [l, r] = this.#feet;
    for (const foot of this.#feet) {
      if (foot.t < 1) {
        foot.t = Math.min(1, foot.t + dt / foot.duration);
        foot.at = mix(foot.from, foot.to, smooth(foot.t));
        foot.at[1] = Math.sin(Math.PI * foot.t) * (0.06 + Math.min(0.1, speed * 0.025));
      }
    }
    const limit = speed > 0.6 ? 0.3 : 0.14;
    const off = [l, r].map((f, i) => (f.t >= 1 ? length(sub(ideal(i === 0), f.at)) : 0));
    const pick = off[0]! >= off[1]! ? 0 : 1;
    const other = this.#feet[1 - pick]!;
    const foot = this.#feet[pick]!;
    const force = off[pick]! > 0.75;
    if (off[pick]! > limit && (other.t >= 0.6 || force)) {
      foot.from = [...foot.at];
      foot.to = ideal(pick === 0);
      foot.to = add(foot.to, [frame.velocity[0] * 0.07, 0, frame.velocity[1] * 0.07]);
      foot.duration = speed > 3 ? 0.12 : 0.16;
      foot.t = 0;
    }
  }

  pose(out: Pose, frame: AthleteFrame): void {
    const prefix = this.side === "near" ? "near" : "far";
    const set = (part: string, position: Vec3, rotation: Vec3 = [0, 0, 0], size: Vec3 | number = 1) =>
      out.set(`${prefix}_${part}`, position, rotation, size);
    out.set(athleteId(this.side), [frame.x, 0, frame.z], [0, frame.yaw, 0]);
    const toLocal = (p: Vec3): Vec3 => yawVec(sub(p, [frame.x, 0, frame.z]), -frame.yaw);
    const dirLocal = (d: Vec3): Vec3 => yawVec(d, -frame.yaw);

    const stroke = frame.stroke;
    const speed = Math.hypot(frame.velocity[0], frame.velocity[1]);
    const vel = dirLocal([frame.velocity[0], 0, frame.velocity[1]]);
    const hop = frame.hop >= 0 && frame.hop < 0.28 ? Math.sin((Math.PI * frame.hop) / 0.28) * 0.09 : 0;
    const landing = frame.hop >= 0.28 && frame.hop < 0.6 ? 0.07 * (1 - (frame.hop - 0.28) / 0.32) : 0;
    const bounce = speed < 0.4 && !stroke ? Math.sin(frame.time * 11.3) * 0.008 : 0;
    let hipY = 0.88 - Math.min(0.05, speed * 0.012) - landing + hop + bounce;
    if (frame.holding) hipY = 0.92;

    // Where the stroke is, and how much the shoulders turn with it.
    let twist = 0;
    let lunge: Vec3 = [0, 0, 0];
    let contact: Vec3 = [0, 0, 0];
    let contactNormal: Vec3 = [0, 0, 1];
    let reachUp = 0;
    let shape: (typeof STROKES)[StrokeKind] | null = null;
    if (stroke) {
      shape = STROKES[stroke.kind];
      if (stroke.kind === "volley" && !stroke.forehand) {
        shape = { back: mirrorPose(shape.back), follow: mirrorPose(shape.follow), twist: [-shape.twist[0], -shape.twist[1]] };
      }
      contact = toLocal(stroke.contact);
      contactNormal = dirLocal(stroke.normal);
      const t = stroke.t;
      const [back, through] = shape.twist;
      if (t < -0.3) twist = back * smooth((t + STROKE_LEAD) / 0.25);
      else if (t < -0.16) twist = back;
      else if (t < 0.18) twist = lerp(back, through, smooth((t + 0.16) / 0.34));
      else twist = through * (1 - smooth((t - 0.18) / 0.32));
      const near = clamp(1 - Math.abs(t) / 0.3, 0, 1);
      // Lunge when the ball is past arm's length, and rise to meet high ones.
      const flat: Vec3 = [contact[0], 0, contact[2]];
      const over = Math.max(0, length(flat) - 0.86);
      lunge = scale(normalize(flat), Math.min(0.55, over) * smooth(near));
      reachUp = clamp(contact[1] - 2.15, 0, 0.35) * near;
      if (stroke.kind === "serve") {
        hipY += t < -0.16 ? -0.09 * smooth((t + STROKE_LEAD) / 0.3) : reachUp;
      } else {
        hipY += reachUp - clamp(0.75 - contact[1], 0, 0.35) * near * 0.6 - 0.03 * near;
      }
    }

    const lean: Vec3 = [clamp(vel[0] * 0.035, -0.16, 0.16), 1, 0.12 + clamp(vel[2] * 0.03, -0.1, 0.14)];
    const spine = normalize(lean);
    const pelvis: Vec3 = [lunge[0] * 0.55, hipY, lunge[2] * 0.55];
    const hipYaw = twist * 0.35;
    const chestRight = yawVec([-1, 0, 0], twist);
    const basis = (yawDeg: number, up: Vec3): Vec3 => {
      const f = yawVec([0, 0, 1], yawDeg);
      const x = normalize(cross(up, f));
      return eulerFromBasis(x, up, cross(x, up));
    };
    set("hips", add(pelvis, [0, 0.02, 0]), [0, hipYaw, 0]);
    set("waist", add(pelvis, scale(spine, 0.15)), basis(twist * 0.6, spine));
    const chest = add(add(pelvis, scale(spine, 0.34)), [lunge[0] * 0.25, 0, lunge[2] * 0.25]);
    const chestRot = basis(twist, spine);
    set("chest", chest, chestRot);
    set("stripe", add(chest, scale(spine, 0.03)), chestRot);
    const neck = add(chest, scale(spine, 0.2));
    set("neck", neck, basis(twist, spine));

    const head = add(chest, scale(spine, 0.34));
    const look = toLocal(frame.look);
    const toward = sub(look, head);
    const headYaw = clamp((Math.atan2(toward[0], Math.max(0.2, toward[2])) * 180) / Math.PI, -50, 50);
    const headPitch = clamp(toward[1] / Math.max(1, Math.hypot(toward[0], toward[2])), -0.3, 0.5);
    const face = normalize(add(yawVec([0, 0, 1], headYaw), [0, headPitch, 0]));
    const headSide = normalize(cross([0, 1, 0], face));
    const headUp = cross(face, headSide);
    const headRot = eulerFromBasis(headSide, headUp, face);
    const onHead = (x: number, y: number, z: number): Vec3 =>
      add(head, add(scale(headSide, x), add(scale(headUp, y), scale(face, z))));
    set("head", head, headRot);
    set("hair", onHead(0, 0.035, -0.022), headRot, [1.03, 0.9, 1.03]);
    set("band", onHead(0, 0.048, 0.002), headRot);
    set("eye_l", onHead(0.044, 0.004, 0.112), headRot, [0.8, 1.15, 0.6]);
    set("eye_r", onHead(-0.044, 0.004, 0.112), headRot, [0.8, 1.15, 0.6]);
    if (this.side === "far") set("knot", onHead(0, 0.13, -0.06), headRot);
    else set("fringe", onHead(0.02, 0.085, 0.085), headRot);

    const shoulderTop = add(chest, scale(spine, 0.11));
    const shoulderR = add(shoulderTop, scale(chestRight, 0.235));
    const shoulderL = add(shoulderTop, scale(chestRight, -0.235));

    // The racket: keyframes around the contact, which comes from the ball.
    let racket: RacketPose = READY;
    let twoHands = !stroke;
    if (stroke && shape) {
      const axis = normalize(add(sub(contact, shoulderR), [0, stroke.kind === "serve" ? 0.6 : 0.05, 0]));
      let normal = sub(contactNormal, scale(axis, dot(contactNormal, axis)));
      if (length(normal) < 0.1) normal = [0, 0, 1];
      const hit: RacketPose = { grip: sub(contact, scale(axis, RACKET_REACH)), axis, normal: normalize(normal) };
      const t = stroke.t;
      const prepare = stroke.kind === "serve" ? -0.34 : -0.3;
      if (t < prepare) racket = blendPose(READY, shape.back, smooth((t + STROKE_LEAD) / (STROKE_LEAD + prepare)));
      else if (t < -0.14) racket = shape.back;
      else if (t <= 0) {
        const s = clamp((t + 0.14) / 0.14, 0, 1);
        racket = blendPose(shape.back, hit, s * s);
        // Dip under the ball on the way through.
        if (stroke.kind === "forehand" || stroke.kind === "backhand") racket.grip[1] -= Math.sin(Math.PI * s) * 0.1;
      } else if (t < 0.2) {
        const s = t / 0.2;
        racket = blendPose(hit, shape.follow, 1 - (1 - s) * (1 - s));
      } else racket = blendPose(shape.follow, READY, smooth((t - 0.2) / 0.32));
      twoHands = stroke.kind === "backhand" && t > -0.35 && t < 0.18;
    }
    if (frame.holding && !stroke) racket = key([-0.24, 1.02, 0.34], [0.35, 0.15, 0.9], [1, 0, 0]);

    const elbowPole = (right: boolean): Vec3 => yawVec([right ? -0.6 : 0.6, -0.75, -0.5], twist);
    const arm = (s: "l" | "r", shoulder: Vec3, target: Vec3): Vec3 => {
      const { mid, end } = solveTwoBone(shoulder, target, ARM.upper, ARM.fore, elbowPole(s === "r"));
      set(`shoulder_${s}`, shoulder);
      set(`arm_up_${s}`, mix(shoulder, mid, 0.52), alignY(sub(mid, shoulder)));
      set(`arm_lo_${s}`, mix(mid, end, 0.48), alignY(sub(end, mid)));
      set(`wrist_${s}`, mix(mid, end, 0.82), alignY(sub(end, mid)));
      set(`hand_${s}`, end);
      return end;
    };
    const handR = arm("r", shoulderR, racket.grip);

    const a = racket.axis;
    const n = normalize(sub(racket.normal, scale(a, dot(racket.normal, a))));
    const along = (d: number): Vec3 => add(handR, scale(a, d));
    set("grip", along(0.04), alignY(a, n));
    set("throat", along(0.25), eulerFromBasis(cross(a, n), a, n));
    // The string bed lies in the torus's XZ plane, long along the handle.
    const bed = eulerFromBasis(a, n, cross(a, n));
    set("frame", along(RACKET_REACH), bed, [1.16, 1, 1]);
    set("strings", along(RACKET_REACH), bed, [1.16, 1, 1]);

    let handLTarget: Vec3 = add(handR, scale(a, twoHands ? 0.09 : 0.24));
    if (stroke && !twoHands) {
      if (stroke.kind === "serve") {
        const up: Vec3 = [0.14, 2.08, 0.28];
        const down: Vec3 = [0.16, 1.05, 0.2];
        handLTarget = stroke.t < -0.2 ? up : mix(up, down, smooth((stroke.t + 0.2) / 0.25));
      } else if (stroke.kind === "forehand") {
        handLTarget = stroke.t < -0.08 ? [0.22, 1.24, 0.46] : mix([0.22, 1.24, 0.46], [0.34, 1.18, 0.1], smooth((stroke.t + 0.08) / 0.25));
      } else handLTarget = [0.46, 1.1, -0.12];
    }
    if (frame.holding) handLTarget = [0.16, 1.0, 0.42];
    if (frame.tossing && (!stroke || stroke.t < -0.25)) handLTarget = [0.12, 2.06, 0.3];
    arm("l", shoulderL, handLTarget);

    const feet = this.#feet;
    for (const [i, s] of (["l", "r"] as const).entries()) {
      const hip = add(pelvis, yawVec([s === "l" ? 0.105 : -0.105, -0.02, 0], hipYaw));
      const planted = feet ? toLocal(feet[i]!.at) : ([s === "l" ? 0.2 : -0.2, 0, 0] as Vec3);
      let ankle: Vec3 = [planted[0] + lunge[0] * (i === (lunge[0] > 0 ? 0 : 1) ? 0.9 : 0.1), 0.085 + planted[1] + hop, planted[2] + lunge[2] * 0.4];
      const solved = solveTwoBone(hip, ankle, LEG.thigh, LEG.shin, [s === "l" ? 0.12 : -0.12, 0, 1]);
      ankle = solved.end;
      const knee = solved.mid;
      set(`shorts_${s}`, mix(hip, knee, 0.22), alignY(sub(knee, hip)));
      set(`thigh_${s}`, mix(hip, knee, 0.5), alignY(sub(knee, hip)));
      set(`shin_${s}`, mix(knee, ankle, 0.46), alignY(sub(ankle, knee)));
      set(`sock_${s}`, mix(knee, ankle, 0.82), alignY(sub(ankle, knee)));
      const toe = hipYaw * 0.5 + (s === "l" ? 12 : -12);
      set(`shoe_${s}`, add(ankle, yawVec([0, -0.028, 0.055], toe)), [0, toe, 0]);
      set(`sole_${s}`, add(ankle, yawVec([0, -0.07, 0.057], toe)), [0, toe, 0]);
    }
  }
}

/** Node ids the athletes drive. */
export const athleteNodes = (side: Side): string[] => [athleteId(side), ...athleteParts(side).map((p) => `${side}_${p.part}`)];
