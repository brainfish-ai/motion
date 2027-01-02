// The two athletes as scaled solids. The game's rig (characters.ts) poses the
// joints these hang from; the shapes only need to exist in the scene.

import type { Vec3 } from "@motion-sdk/game";

import { athleteJoints, RACKET_REACH } from "../../crates/studio-db/seeds/street-tennis/characters.ts";
import type { Side } from "../../crates/studio-db/seeds/street-tennis/court.ts";

export type Shape =
  | { type: "sphere"; radius: number }
  | { type: "cylinder"; radius: number; height: number }
  | { type: "box"; size: Vec3; bevel?: number }
  | { type: "torus"; radius: number; tube: number };

/**
 * One node of a character. The top level parts are posed every frame; their
 * children are fixed to them, which is where faces and clothing detail live.
 * A part with no geometry is a joint.
 */
export interface PartSpec {
  part: string;
  geometry?: Shape;
  material?: string;
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
  instances?: { position: Vec3; rotation?: Vec3; scale?: Vec3 }[];
  cast?: boolean;
  children?: PartSpec[];
}

// A few unit shapes scaled into everything, so the whole cast draws in a handful of
// calls and parts of one material on one joint share a node. Play mode gives a
// sphere 200 sides per metre of base radius, so the ball below has 16.
const BALL: Shape = { type: "sphere", radius: 0.08 };
const DRUM: Shape = { type: "cylinder", radius: 0.1, height: 0.1 };
const SOFT: Shape = { type: "box", size: [0.2, 0.2, 0.2], bevel: 0.07 };
const EDGE: Shape = { type: "box", size: [0.2, 0.2, 0.2] };

type Extra = Partial<Pick<PartSpec, "rotation" | "cast" | "children">>;

const shape = (geometry: Shape, part: string, material: string, position: Vec3, scale: Vec3, extra: Extra = {}): PartSpec => ({
  part,
  geometry,
  material,
  position,
  scale,
  ...extra,
});
/** An ellipsoid given by its radii. */
const oval = (part: string, material: string, position: Vec3, radii: Vec3, extra?: Extra) =>
  shape(BALL, part, material, position, [radii[0] / 0.08, radii[1] / 0.08, radii[2] / 0.08], extra);
/** An elliptic cylinder: radii across, and its full height. */
const tube = (part: string, material: string, position: Vec3, rx: number, height: number, rz: number, extra?: Extra) =>
  shape(DRUM, part, material, position, [rx / 0.1, height / 0.1, rz / 0.1], extra);
const soft = (part: string, material: string, position: Vec3, size: Vec3, extra?: Extra) =>
  shape(SOFT, part, material, position, [size[0] / 0.2, size[1] / 0.2, size[2] / 0.2], extra);
const slab = (part: string, material: string, position: Vec3, size: Vec3, extra?: Extra) =>
  shape(EDGE, part, material, position, [size[0] / 0.2, size[1] / 0.2, size[2] / 0.2], extra);
/** A hem or cuff band, proud of the cylinder it finishes. */
const ring = (part: string, material: string, position: Vec3, rx: number, rz: number, extra?: Extra) =>
  tube(part, material, position, rx + 0.004, 0.022, rz + 0.004, extra);
const joint = (part: string, children: PartSpec[]): PartSpec => ({ part, children });
/** A limb segment from `from` to `to` along its joint; the joint balls round its ends. */
const bone = (part: string, material: string, from: number, to: number, radius: number, extra?: Extra) =>
  tube(part, material, [0, (from + to) / 2, 0], radius, to - from + radius * 0.5, radius, extra);

function face(side: Side): PartSpec[] {
  const her = side === "near";
  const skin = her ? "skin_her" : "skin_him";
  const eye = (s: number, n: string): PartSpec[] => [
    oval(`white_${n}`, "eye_white", [s * 0.043, 0.004, 0.1055], [0.023, 0.0165, 0.012]),
    oval(`iris_${n}`, "eye", [s * 0.042, 0.002, 0.1145], [0.0125, 0.0148, 0.0055]),
    oval(`glint_${n}`, "eye_white", [s * 0.038, 0.008, 0.1197], [0.0038, 0.0038, 0.002]),
    oval(`lid_${n}`, her ? "hair_her" : "skin_him", [s * 0.043, 0.0185, 0.108], [0.026, her ? 0.0048 : 0.0062, 0.012], { rotation: [0, 0, -s * 7] }),
    oval(`brow_${n}`, her ? "hair_her" : "hair_him", [s * 0.045, her ? 0.042 : 0.038, 0.11], [0.028, her ? 0.0052 : 0.0074, 0.008], { rotation: [0, 0, s * (her ? 8 : 3)] }),
    oval(`ear_${n}`, skin, [s * 0.116, -0.008, -0.004], [0.017, 0.03, 0.02]),
  ];
  return [
    oval("skull", skin, [0, 0.008, -0.004], [0.115, 0.128, 0.116]),
    oval("jaw", skin, [0, -0.045, 0.018], [her ? 0.082 : 0.086, her ? 0.07 : 0.084, 0.088]),
    ...eye(1, "l"),
    ...eye(-1, "r"),
    oval("nose", skin, [0, -0.024, 0.112], [her ? 0.0125 : 0.015, her ? 0.019 : 0.027, 0.017]),
    oval("smile_l", "lip", [0.013, -0.058, 0.104], [0.019, 0.0056, 0.008], { rotation: [0, 12, 16] }),
    oval("smile_r", "lip", [-0.013, -0.058, 0.104], [0.019, 0.0056, 0.008], { rotation: [0, -12, -16] }),
    ...(her
      ? [
          oval("blush_l", "blush", [0.063, -0.028, 0.089], [0.018, 0.012, 0.007], { rotation: [0, 34, 0] }),
          oval("blush_r", "blush", [-0.063, -0.028, 0.089], [0.018, 0.012, 0.007], { rotation: [0, -34, 0] }),
        ]
      : []),
  ];
}

function headwear(side: Side): PartSpec[] {
  if (side === "near") {
    return [
      oval("hair_top", "hair_her", [0, 0.034, -0.018], [0.129, 0.119, 0.132]),
      oval("hair_back", "hair_her", [0, -0.012, -0.05], [0.112, 0.103, 0.092]),
      oval("fringe_a", "hair_her", [0.036, 0.094, 0.074], [0.07, 0.026, 0.044], { rotation: [22, 0, -20] }),
      oval("fringe_b", "hair_her", [-0.052, 0.087, 0.07], [0.056, 0.022, 0.04], { rotation: [22, 0, 30] }),
      oval("sweep", "hair_light", [0.012, 0.116, 0.052], [0.075, 0.02, 0.056], { rotation: [14, 0, -12] }),
      oval("strand_l", "hair_her", [0.111, -0.016, 0.05], [0.013, 0.082, 0.017], { rotation: [6, 0, 5] }),
      oval("strand_r", "hair_her", [-0.111, -0.008, 0.048], [0.012, 0.072, 0.016], { rotation: [6, 0, -6] }),
      ring("tie", "hair_tie", [0, 0.105, -0.108], 0.032, 0.032, { rotation: [-52, 0, 0] }),
    ];
  }
  return [
    oval("hair_back", "hair_him", [0, 0.012, -0.022], [0.122, 0.1, 0.116]),
    oval("burn_l", "hair_him", [0.108, 0.004, 0.032], [0.012, 0.046, 0.022]),
    oval("burn_r", "hair_him", [-0.108, 0.004, 0.032], [0.012, 0.046, 0.022]),
    oval("cap", "cap", [0, 0.062, -0.008], [0.122, 0.098, 0.126]),
    oval("cap_panel", "cap", [0, 0.052, -0.032], [0.123, 0.09, 0.106]),
    oval("cap_gap", "hair_him", [0, 0.066, 0.113], [0.028, 0.017, 0.009]),
    slab("cap_strap", "cap_dark", [0, 0.055, 0.12], [0.064, 0.008, 0.007]),
    oval("brim", "cap", [0, 0.028, -0.146], [0.074, 0.011, 0.07], { rotation: [-22, 0, 0] }),
    oval("cap_button", "cap_dark", [0, 0.16, -0.01], [0.012, 0.007, 0.012]),
  ];
}

function torso(side: Side): PartSpec[] {
  if (side === "near") {
    return [
      joint("waist", [
        tube("tee_belly", "tee", [0, -0.042, 0], 0.17, 0.245, 0.118),
        tube("tee_skirt", "tee", [0, -0.135, 0], 0.182, 0.066, 0.13),
        ring("tee_hem", "tee_shade", [0, -0.168, 0], 0.179, 0.129),
      ]),
      joint("chest", [
        tube("tee_chest", "tee", [0, -0.062, 0], 0.173, 0.24, 0.115),
        oval("tee_yoke", "tee", [0, 0.056, -0.004], [0.216, 0.1, 0.105]),
        ring("collar", "tee_shade", [0, 0.152, 0.008], 0.056, 0.052),
        tube("neckline", "skin_her", [0, 0.149, 0.008], 0.048, 0.016, 0.044),
      ]),
    ];
  }
  return [
    joint("waist", [
      tube("jacket_belly", "jacket", [0, -0.03, 0], 0.166, 0.21, 0.111),
      tube("jacket_hem", "jacket_rib", [0, -0.125, 0], 0.148, 0.055, 0.103),
      slab("tee_low", "white", [0, -0.01, 0.108], [0.098, 0.2, 0.014]),
      slab("zip_low_l", "zip", [0.054, -0.01, 0.11], [0.007, 0.2, 0.016]),
      slab("zip_low_r", "zip", [-0.054, -0.01, 0.11], [0.007, 0.2, 0.016]),
    ]),
    joint("chest", [
      tube("jacket_chest", "jacket", [0, -0.055, 0], 0.176, 0.25, 0.113),
      oval("jacket_yoke", "jacket", [0, 0.076, -0.004], [0.228, 0.084, 0.106]),
      slab("tee_high", "white", [0, -0.025, 0.107], [0.104, 0.25, 0.016]),
      slab("zip_l", "zip", [0.058, -0.03, 0.109], [0.007, 0.25, 0.018], { rotation: [0, 0, -3] }),
      slab("zip_r", "zip", [-0.058, -0.03, 0.109], [0.007, 0.25, 0.018], { rotation: [0, 0, 3] }),
      oval("lapel_l", "jacket_rib", [0.066, 0.11, 0.096], [0.017, 0.064, 0.012], { rotation: [-12, 0, -18] }),
      oval("lapel_r", "jacket_rib", [-0.066, 0.11, 0.096], [0.017, 0.064, 0.012], { rotation: [-12, 0, 18] }),
      tube("collar", "jacket", [0, 0.166, -0.01], 0.066, 0.05, 0.06),
    ]),
  ];
}

function limbs(side: Side, s: "l" | "r"): PartSpec[] {
  const her = side === "near";
  const skin = her ? "skin_her" : "skin_him";
  const out = s === "l" ? 1 : -1;
  // Bones run along each joint's +y, from the joint toward the next one.
  const armUp = her
    ? [
        bone("sleeve", "tee", 0.025, 0.125, 0.058),
        ring("sleeve_hem", "tee_shade", [0, 0.163, 0], 0.055, 0.055),
        bone("upper", skin, 0.06, 0.29, 0.034),
        oval("bicep", skin, [0, 0.17, 0], [0.039, 0.11, 0.039]),
      ]
    : [
        bone("sleeve", "jacket", 0.01, 0.29, 0.05),
        oval("bicep", "jacket", [0, 0.1, 0], [0.056, 0.15, 0.055]),
        slab("piping", "zip", [out * 0.055, 0.12, 0], [0.008, 0.18, 0.014], { rotation: [0, 0, out * 3] }),
      ];
  const armLo = her
    ? [
        bone("fore", skin, 0.005, 0.275, 0.029),
        oval("elbow", skin, [0, 0, 0], [0.033, 0.033, 0.033]),
        oval("fore_muscle", skin, [0, 0.08, 0], [0.035, 0.12, 0.034]),
        ...(s === "r" ? [tube("wristband", "white", [0, 0.238, 0], 0.032, 0.056, 0.031)] : []),
      ]
    : [
        bone("fore", "jacket", 0, 0.21, 0.046),
        oval("elbow", "jacket", [0, 0, 0], [0.049, 0.05, 0.049]),
        oval("fore_muscle", "jacket", [0, 0.09, 0], [0.049, 0.12, 0.049]),
        tube("cuff", "jacket_rib", [0, 0.232, 0], 0.037, 0.052, 0.036),
        bone("wrist_skin", skin, 0.25, 0.275, 0.022),
      ];
  const thigh = her
    ? [
        bone("short_leg", "shorts", 0.01, 0.1, 0.075),
        tube("short_end", "shorts", [0, 0.128, 0], 0.073, 0.08, 0.075),
        bone("upper", skin, 0.06, 0.43, 0.047),
        oval("quad", skin, [0, 0.19, 0], [0.058, 0.18, 0.06]),
      ]
    : [
        bone("upper", "jogger", 0.005, 0.435, 0.067),
        oval("quad", "jogger", [0, 0.1, 0], [0.07, 0.24, 0.072]),
      ];
  const shin = her
    ? [
        bone("shin", skin, 0, 0.42, 0.036),
        oval("knee", skin, [0, 0.0, 0.0], [0.039, 0.08, 0.041]),
        oval("calf", skin, [0, 0.12, -0.008], [0.048, 0.14, 0.052]),
        tube("sock", "white", [0, 0.355, 0], 0.038, 0.15, 0.039),
        ring("sock_top", "white", [0, 0.282, 0], 0.038, 0.039),
      ]
    : [
        bone("shin", "jogger", 0, 0.345, 0.063),
        oval("knee", "jogger", [0, 0, 0], [0.065, 0.075, 0.065]),
        tube("cuff", "jogger_rib", [0, 0.385, 0], 0.046, 0.05, 0.047),
        bone("ankle_skin", "white", 0.39, 0.43, 0.03),
      ];
  // The shoe sits on the ankle, toes along +z.
  const sneaker = her
    ? [
        soft("sole", "sole", [0, -0.06, 0.047], [0.128, 0.05, 0.285]),
        oval("toe", "white", [0, -0.037, 0.118], [0.059, 0.043, 0.082]),
        oval("upper", "white", [0, -0.019, 0.008], [0.062, 0.062, 0.096]),
        oval("heel", "shoe_grey", [0, -0.024, -0.062], [0.05, 0.048, 0.03]),
        oval("side", "shoe_grey", [out * 0.052, -0.036, 0.05], [0.015, 0.022, 0.08]),
        oval("tongue", "white", [0, 0.028, 0.048], [0.036, 0.024, 0.045], { rotation: [24, 0, 0] }),
        slab("lace_a", "shoe_grey", [0, 0.026, 0.081], [0.052, 0.009, 0.012], { rotation: [24, 0, 0] }),
        slab("lace_b", "shoe_grey", [0, 0.012, 0.11], [0.048, 0.009, 0.012], { rotation: [24, 0, 0] }),
      ]
    : [
        soft("sole", "sole", [0, -0.06, 0.047], [0.128, 0.05, 0.292]),
        oval("toe", "shoe_grey", [0, -0.037, 0.12], [0.058, 0.042, 0.083]),
        oval("upper", "shoe_grey", [0, -0.017, 0.008], [0.062, 0.062, 0.096]),
        tube("collar", "shoe_grey", [0, 0.028, -0.014], 0.054, 0.08, 0.058),
        ring("collar_trim", "white", [0, 0.068, -0.014], 0.054, 0.058),
        oval("panel", "white", [out * 0.05, -0.026, 0.012], [0.017, 0.028, 0.07]),
        oval("heel", "white", [0, -0.026, -0.064], [0.048, 0.042, 0.026]),
        oval("toe_cap", "white", [0, -0.043, 0.174], [0.046, 0.027, 0.028]),
        slab("lace_a", "white", [0, 0.032, 0.062], [0.05, 0.009, 0.012], { rotation: [28, 0, 0] }),
        slab("lace_b", "white", [0, 0.014, 0.095], [0.05, 0.009, 0.012], { rotation: [28, 0, 0] }),
      ];
  return [
    oval(`shoulder_${s}`, her ? "tee" : "jacket", [-out * 0.022, -0.008, 0], her ? [0.056, 0.05, 0.056] : [0.06, 0.054, 0.06]),
    joint(`arm_up_${s}`, armUp),
    joint(`arm_lo_${s}`, armLo),
    joint(`hand_${s}`, hand(side, s)),
    joint(`thigh_${s}`, thigh),
    joint(`shin_${s}`, shin),
    joint(`shoe_${s}`, sneaker),
  ];
}

function hand(side: Side, s: "l" | "r"): PartSpec[] {
  const skin = side === "near" ? "skin_her" : "skin_him";
  if (s === "r") {
    // Wrapped round the grip, which runs along +y through the joint.
    return [
      oval("palm", skin, [-0.014, 0.004, -0.016], [0.028, 0.043, 0.03]),
      oval("finger_a", skin, [0, 0.026, 0], [0.031, 0.012, 0.031]),
      oval("finger_b", skin, [0, 0.004, 0], [0.032, 0.012, 0.032]),
      oval("finger_c", skin, [0, -0.019, 0], [0.031, 0.012, 0.031]),
      oval("thumb", skin, [0.016, 0.028, 0.022], [0.014, 0.032, 0.015], { rotation: [0, 0, -28] }),
    ];
  }
  return [
    oval("palm", skin, [0, 0.022, 0], [0.032, 0.043, 0.02]),
    oval("fingers", skin, [0, 0.068, 0.006], [0.028, 0.034, 0.016], { rotation: [16, 0, 0] }),
    oval("thumb", skin, [-0.028, 0.026, 0.012], [0.012, 0.03, 0.012], { rotation: [0, 0, 34] }),
  ];
}

/** Grip at the joint, handle along +y, string bed facing +z. */
function racket(side: Side): PartSpec {
  const HEAD_Y = RACKET_REACH;
  const rx = 0.128;
  const ry = 0.162;
  const strings: NonNullable<PartSpec["instances"]> = [];
  for (let x = -0.09; x <= 0.091; x += 0.03) strings.push({ position: [x, 0, 0], scale: [0.011, (2 * ry * Math.sqrt(1 - (x / rx) ** 2)) / 0.2, 0.012] });
  for (let y = -0.12; y <= 0.121; y += 0.03) strings.push({ position: [0, y, 0], scale: [(2 * rx * Math.sqrt(1 - (y / ry) ** 2)) / 0.2, 0.011, 0.012] });
  const accent = side === "near" ? "racket_her" : "racket_him";
  return joint("racket", [
    tube("handle", "grip_tape", [0, 0.03, 0], 0.019, 0.2, 0.019),
    tube("cap_end", "racket_dark", [0, -0.077, 0], 0.023, 0.018, 0.023),
    tube("wrap", accent, [0, 0.112, 0], 0.0205, 0.046, 0.0205),
    slab("throat_l", "racket_dark", [0.034, 0.222, 0], [0.017, 0.19, 0.016], { rotation: [0, 0, -19] }),
    slab("throat_r", "racket_dark", [-0.034, 0.222, 0], [0.017, 0.19, 0.016], { rotation: [0, 0, 19] }),
    slab("bridge", "racket_dark", [0, 0.31, 0], [0.11, 0.018, 0.016]),
    { part: "hoop", geometry: { type: "torus", radius: 0.135, tube: 0.014 }, material: "racket_dark", position: [0, HEAD_Y, 0], rotation: [90, 0, 0], scale: [rx / 0.135, 1, ry / 0.135] },
    { part: "bumper", geometry: { type: "torus", radius: 0.135, tube: 0.006 }, material: accent, position: [0, HEAD_Y, 0], rotation: [90, 0, 0], scale: [(rx + 0.012) / 0.135, 1.4, (ry + 0.012) / 0.135] },
    { part: "bed", geometry: EDGE, material: "strings", position: [0, HEAD_Y, 0], instances: strings, cast: false },
    tube("tint", "string_tint", [0, HEAD_Y, 0], rx, 0.003, ry, { rotation: [90, 0, 0], cast: false }),
  ]);
}

/** Every posed part of one athlete with what hangs on it; the scene builder and the game both read this. */
export function athleteParts(side: Side): PartSpec[] {
  const her = side === "near";
  const hips = her
    ? [soft("seat", "shorts", [0, -0.014, -0.004], [0.27, 0.18, 0.186]), tube("waistband", "shorts", [0, 0.06, 0], 0.122, 0.05, 0.092)]
    : [
        soft("seat", "jogger", [0, 0.002, -0.004], [0.27, 0.17, 0.182]),
        tube("waistband", "jogger_rib", [0, 0.068, 0], 0.122, 0.042, 0.09),
        slab("cord", "white", [0.012, 0.035, 0.096], [0.008, 0.06, 0.006]),
      ];
  const neck = tube("neck", her ? "skin_her" : "skin_him", [0, 0, 0], her ? 0.043 : 0.048, 0.14, her ? 0.042 : 0.047);
  const pony = joint("pony", [
    oval("base", "hair_her", [0, 0.012, -0.038], [0.044, 0.046, 0.07], { rotation: [28, 0, 0] }),
    oval("fall", "hair_her", [0, -0.045, -0.092], [0.056, 0.105, 0.052], { rotation: [32, 0, 0] }),
    oval("body", "hair_her", [0.006, -0.15, -0.121], [0.05, 0.11, 0.043], { rotation: [6, 0, 4] }),
    oval("tail", "hair_light", [0.012, -0.24, -0.112], [0.028, 0.075, 0.025], { rotation: [-14, 0, 8] }),
    oval("wisp", "hair_her", [-0.026, -0.17, -0.102], [0.016, 0.09, 0.016], { rotation: [2, 0, -10] }),
  ]);
  const parts = [
    joint("hips", hips),
    ...torso(side),
    neck,
    joint("head", [...face(side), ...headwear(side)]),
    ...(her ? [pony] : []),
    ...limbs(side, "l"),
    ...limbs(side, "r"),
    racket(side),
  ];
  // Posing replaces a node's whole transform, so a posed part is always a bare joint.
  const posed = parts.map((p) => (p.geometry ? joint(p.part, [{ ...p, part: "form" }]) : p));
  if (posed.map((p) => p.part).join() !== athleteJoints(side).join()) throw new Error(`the ${side} athlete's parts and rig joints differ`);
  return posed;
}
