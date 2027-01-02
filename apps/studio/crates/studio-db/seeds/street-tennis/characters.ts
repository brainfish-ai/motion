// The two athletes' rig. Their shapes are built into the scene by
// scripts/street-tennis/parts.ts; here they are posed every frame. Legs and arms use two-bone inverse kinematics, feet stay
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

export const athleteId = (side: Side): string => `athlete_${side}`;

/** Overall height of each player against the rig's own measurements. */
export const STATURE: Record<Side, number> = { near: 0.98, far: 1.09 };
/** Head size against the body: she reads younger with a bigger one, he taller with a smaller one. */
const HEAD: Record<Side, number> = { near: 1.2, far: 1.08 };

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
  /** Between points: let the racket rest. */
  relaxed?: boolean;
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

const REST_HANG = key([-0.25, 0.81, 0.06], [-0.08, -0.9, 0.43], [0.9, 0, 0.4]);
const REST_SHOULDER = key([-0.25, 1.24, 0.25], [0.04, 0.62, -0.78], [0.1, 0.78, 0.62]);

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
  #rest = 0;

  constructor(side: Side) {
    this.side = side;
  }

  reset(): void {
    this.#feet = null;
  }

  /** Move the feet: plant, and step when the body has moved away from them. */
  step(dt: number, frame: AthleteFrame): void {
    const rest = frame.relaxed && !frame.stroke && !frame.holding ? 1 : 0;
    this.#rest = this.#feet ? this.#rest + clamp(rest - this.#rest, -dt * 3.5, dt * 3.5) : rest;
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
    const prefix = this.side;
    const her = this.side === "near";
    const stature = STATURE[this.side];
    const set = (part: string, position: Vec3, rotation: Vec3 = [0, 0, 0], size: Vec3 | number = 1) =>
      out.set(`${prefix}_${part}`, position, rotation, size);
    out.set(athleteId(this.side), [frame.x, 0, frame.z], [0, frame.yaw, 0], stature);
    // Rig space: the athlete's own, before it is scaled to their height, so the
    // strings still meet the ball exactly where it is.
    const toLocal = (p: Vec3): Vec3 => scale(yawVec(sub(p, [frame.x, 0, frame.z]), -frame.yaw), 1 / stature);
    const dirLocal = (d: Vec3): Vec3 => yawVec(d, -frame.yaw);
    const rest = frame.stroke || frame.holding ? 0 : smooth(this.#rest);

    const stroke = frame.stroke;
    const speed = Math.hypot(frame.velocity[0], frame.velocity[1]);
    const vel = dirLocal([frame.velocity[0], 0, frame.velocity[1]]);
    const hop = frame.hop >= 0 && frame.hop < 0.28 ? Math.sin((Math.PI * frame.hop) / 0.28) * 0.09 : 0;
    const landing = frame.hop >= 0.28 && frame.hop < 0.6 ? 0.07 * (1 - (frame.hop - 0.28) / 0.32) : 0;
    const bounce = speed < 0.4 && !stroke ? Math.sin(frame.time * 11.3) * 0.008 * (1 - rest) : 0;
    let hipY = 0.88 - Math.min(0.05, speed * 0.012) - landing + hop + bounce + rest * 0.07;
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

    const lean: Vec3 = [clamp(vel[0] * 0.035, -0.16, 0.16), 1, lerp(0.12, 0.01, rest) + clamp(vel[2] * 0.03, -0.1, 0.14)];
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
    const chest = add(add(pelvis, scale(spine, 0.34)), [lunge[0] * 0.25, 0, lunge[2] * 0.25]);
    // Everything above the hips sits on one pelvis-to-chest line, or the shirt's parts slide apart in a lunge.
    const trunk = normalize(sub(chest, pelvis));
    set("waist", mix(pelvis, chest, 0.47), basis(twist, trunk));
    set("chest", chest, basis(twist, trunk));
    set("neck", add(chest, scale(trunk, 0.22)), basis(twist, trunk));

    const head = add(chest, scale(trunk, 0.355));
    const look = toLocal(frame.look);
    const toward = sub(look, head);
    const headYaw = clamp((Math.atan2(toward[0], Math.max(0.2, toward[2])) * 180) / Math.PI, -50, 50) * (1 - rest);
    const headPitch = clamp(toward[1] / Math.max(1, Math.hypot(toward[0], toward[2])), -0.3, 0.5) * (1 - rest);
    const gaze = normalize(add(yawVec([0, 0, 1], headYaw), [0, headPitch, 0]));
    const headSide = normalize(cross([0, 1, 0], gaze));
    const headUp = cross(gaze, headSide);
    const headRot = eulerFromBasis(headSide, headUp, gaze);
    set("head", head, headRot, HEAD[this.side]);
    if (her) {
      // The ponytail hangs from its tie and swings with her.
      const tie = add(head, scale(add(scale(headUp, 0.11), scale(gaze, -0.11)), HEAD.near));
      const swing = clamp(vel[2] * 7 + speed * 3, -10, 34) + Math.sin(frame.time * 6.3) * (2 + speed);
      const sway = clamp(-vel[0] * 6, -24, 24) + Math.sin(frame.time * 4.1) * 3 - twist * 0.18;
      set("pony", tie, [swing - headPitch * 22, headYaw, sway], HEAD.near);
    }

    const shoulderTop = add(chest, scale(trunk, 0.1));
    const width = her ? 0.188 : 0.206;
    const shoulderR = add(shoulderTop, scale(chestRight, width));
    const shoulderL = add(shoulderTop, scale(chestRight, -width));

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
    // At ease she lets it hang by her side; he rests it over his shoulder.
    if (rest > 0) racket = blendPose(racket, her ? REST_HANG : REST_SHOULDER, rest);

    const elbowPole = (right: boolean): Vec3 => yawVec([(right ? -0.6 : 0.6) * (1 - rest * 0.8), -0.75, -0.5 - rest * 0.4], twist);
    const arm = (s: "l" | "r", shoulder: Vec3, target: Vec3): { end: Vec3; along: Vec3 } => {
      const { mid, end } = solveTwoBone(shoulder, target, ARM.upper, ARM.fore, elbowPole(s === "r"));
      const along = normalize(sub(end, mid));
      set(`shoulder_${s}`, shoulder, basis(twist, trunk));
      set(`arm_up_${s}`, shoulder, alignY(sub(mid, shoulder)));
      set(`arm_lo_${s}`, mid, alignY(along));
      return { end, along };
    };
    const handR = arm("r", shoulderR, racket.grip).end;

    const a = racket.axis;
    const n = normalize(sub(racket.normal, scale(a, dot(racket.normal, a))));
    const bed = eulerFromBasis(cross(a, n), a, n);
    set("racket", handR, bed);
    set("hand_r", handR, bed);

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
    if (rest > 0) handLTarget = mix(handLTarget, [width + 0.06, 0.8, 0.02], rest);
    const left = arm("l", shoulderL, handLTarget);
    set("hand_l", left.end, alignY(left.along));

    const feet = this.#feet;
    for (const [i, s] of (["l", "r"] as const).entries()) {
      const hip = add(pelvis, yawVec([s === "l" ? 0.098 : -0.098, -0.02, 0], hipYaw));
      const planted = feet ? toLocal(feet[i]!.at) : ([s === "l" ? 0.2 : -0.2, 0, 0] as Vec3);
      let ankle: Vec3 = [planted[0] + lunge[0] * (i === (lunge[0] > 0 ? 0 : 1) ? 0.9 : 0.1), 0.085 + planted[1] + hop, planted[2] + lunge[2] * 0.4];
      ankle[0] = lerp(ankle[0], s === "l" ? 0.14 : -0.14, rest);
      const solved = solveTwoBone(hip, ankle, LEG.thigh, LEG.shin, [s === "l" ? 0.12 : -0.12, 0, 1]);
      ankle = solved.end;
      const knee = solved.mid;
      set(`thigh_${s}`, hip, alignY(sub(knee, hip)));
      set(`shin_${s}`, knee, alignY(sub(ankle, knee)));
      const toe = hipYaw * 0.5 + (s === "l" ? 12 : -12);
      set(`shoe_${s}`, ankle, [0, toe, 0]);
    }
  }
}

const LIMB_JOINTS = ["shoulder", "arm_up", "arm_lo", "hand", "thigh", "shin", "shoe"];

/** The posed joints of one athlete, in the order the scene builder hangs them. */
export const athleteJoints = (side: Side): string[] => [
  "hips",
  "waist",
  "chest",
  "neck",
  "head",
  ...(side === "near" ? ["pony"] : []),
  ...["l", "r"].flatMap((s) => LIMB_JOINTS.map((joint) => `${joint}_${s}`)),
  "racket",
];

/** Node ids the athletes drive. */
export const athleteNodes = (side: Side): string[] => [athleteId(side), ...athleteJoints(side).map((joint) => `${side}_${joint}`)];
