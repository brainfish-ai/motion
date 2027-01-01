// Jointed limbs: spider legs, stilt legs and the three-fingered claw.

import type { Vec3 } from "../../../src/engine/types.ts";
import { type Kit, lathe, mesh, sphere } from "../../storybook/kit.ts";
import { add, aim, mix, normalize, orient, scale, strut, sub } from "../math.ts";
import { M } from "../materials.ts";
import { gear } from "../shapes.ts";

/** A toothed joint with its axle cap, turned to face `facing`. */
export function joint(k: Kit, id: string, parent: string, at: Vec3, radius: number, facing: Vec3, phase = 0) {
  const axis = normalize(facing);
  const turn = orient([Math.sin(phase), Math.cos(phase), 0], axis);
  mesh(k, `${id}_gear`, M.brass, gear(radius, 16, radius * 0.42), { parent, at, turn });
  mesh(k, `${id}_cap`, M.gold, lathe([[radius * 0.34, 0], [radius * 0.3, radius * 0.16], [radius * 0.14, radius * 0.26], [0, radius * 0.28]], 24), {
    parent,
    at: add(at, scale(axis, radius * 0.2)),
    turn: aim(axis),
  });
}

/** A brass sleeve around the middle of a shaft. */
function sleeve(k: Kit, id: string, parent: string, from: Vec3, to: Vec3, radius: number, material: string = M.brass) {
  strut(k, id, material, mix(from, to, 0.24), mix(from, to, 0.7), radius, parent);
}

export function spiderLeg(k: Kit, id: string, parent: string, hip: Vec3, knee: Vec3, foot: Vec3, facing: Vec3) {
  const offset: Vec3 = [0, 0.055, 0];
  strut(k, `${id}_femur`, M.steel, hip, knee, 0.026, parent);
  sleeve(k, `${id}_femur_sleeve`, parent, hip, knee, 0.044);
  strut(k, `${id}_piston`, M.gunmetal, add(hip, offset), add(mix(hip, knee, 0.86), offset), 0.012, parent);
  strut(k, `${id}_tibia`, M.steel, knee, foot, 0.02, parent);
  sleeve(k, `${id}_tibia_sleeve`, parent, knee, foot, 0.036, M.bronze);
  joint(k, `${id}_hip`, parent, hip, 0.095, facing, 0.1);
  joint(k, `${id}_knee`, parent, knee, 0.085, facing, 0.3);
  mesh(k, `${id}_toe`, M.gold, lathe([[0, 0], [0.028, 0.035], [0.05, 0.1], [0.03, 0.13], [0, 0.135]], 20), {
    parent,
    at: foot,
    turn: aim(sub(knee, foot)),
  });
}

/** A long two-stage landing leg with a three-toed foot, collared struts, hydraulic pistons, and clamps. */
export function stiltLeg(k: Kit, id: string, parent: string, side: number, hip: Vec3, knee: Vec3, ankle: Vec3) {
  strut(k, `${id}_thigh`, M.steel, hip, knee, 0.042, parent);
  sleeve(k, `${id}_thigh_shell`, parent, hip, knee, 0.088, M.ceramic);
  // Collared brass clamps along the thigh and shin armor.
  strut(k, `${id}_thigh_collar_a`, M.brass, mix(hip, knee, 0.22), mix(hip, knee, 0.27), 0.096, parent);
  strut(k, `${id}_thigh_collar_b`, M.brass, mix(hip, knee, 0.68), mix(hip, knee, 0.73), 0.096, parent);
  strut(k, `${id}_thigh_barrel`, M.gunmetal, add(hip, [side * 0.095, -0.02, -0.045]), add(mix(hip, knee, 0.56), [side * 0.075, 0.04, -0.045]), 0.026, parent);
  strut(k, `${id}_thigh_rod`, M.steel, add(hip, [side * 0.095, -0.02, -0.045]), add(knee, [side * 0.06, 0.08, -0.04]), 0.015, parent);
  // Rear hydraulic hose run.
  strut(k, `${id}_hose_a`, M.rubber, add(hip, [-side * 0.055, -0.06, -0.08]), add(mix(hip, knee, 0.52), [-side * 0.09, -0.02, -0.1]), 0.012, parent);
  strut(k, `${id}_hose_b`, M.rubber, add(mix(hip, knee, 0.52), [-side * 0.09, -0.02, -0.1]), add(knee, [-side * 0.06, 0.02, -0.09]), 0.012, parent);
  strut(k, `${id}_shin`, M.steel, knee, ankle, 0.032, parent);
  sleeve(k, `${id}_shin_shell`, parent, knee, ankle, 0.064);
  strut(k, `${id}_shin_collar_a`, M.gold, mix(knee, ankle, 0.2), mix(knee, ankle, 0.24), 0.072, parent);
  strut(k, `${id}_shin_collar_b`, M.gunmetal, mix(knee, ankle, 0.68), mix(knee, ankle, 0.72), 0.072, parent);
  strut(k, `${id}_shin_rod`, M.gunmetal, add(knee, [-side * 0.07, -0.06, -0.05]), add(ankle, [-side * 0.04, 0.08, -0.02]), 0.014, parent);
  joint(k, `${id}_hip`, parent, hip, 0.125, [side * 0.35, 0, 1]);
  joint(k, `${id}_knee`, parent, knee, 0.148, [side * 0.35, 0, 1], 0.2);
  mesh(k, `${id}_ankle`, M.gunmetal, sphere(0.068), { parent, at: ankle });
  const sole: Vec3 = [ankle[0], 0.04, ankle[2]];
  const toes: Vec3[] = [
    [side * 0.2, 0, 0.14],
    [-side * 0.06, 0, 0.24],
    [side * 0.02, 0, -0.2],
  ];
  toes.forEach((reach, i) => {
    const tip = add(sole, reach);
    strut(k, `${id}_toe_${i}`, M.brass, ankle, tip, 0.028, parent);
  });
}

/** An arm ending in three curled fingers around a stone at `grip`. */
export function claw(k: Kit, id: string, parent: string, shoulder: Vec3, elbow: Vec3, grip: Vec3) {
  const reach = normalize(sub(grip, elbow));
  const wrist = sub(grip, scale(reach, 0.17));
  strut(k, `${id}_upper`, M.steel, shoulder, elbow, 0.03, parent);
  sleeve(k, `${id}_upper_sleeve`, parent, shoulder, elbow, 0.052, M.ceramic);
  strut(k, `${id}_fore`, M.steel, elbow, wrist, 0.026, parent);
  sleeve(k, `${id}_fore_sleeve`, parent, elbow, wrist, 0.045);
  joint(k, `${id}_elbow`, parent, elbow, 0.08, [0.35, 0.1, 1]);
  mesh(k, `${id}_palm`, M.gold, lathe([[0.03, 0], [0.066, 0.03], [0.07, 0.06], [0.03, 0.075], [0, 0.076]], 32), {
    parent,
    at: sub(wrist, scale(reach, 0.035)),
    turn: aim(reach),
  });

  const side = normalize([reach[2], 0, -reach[0]]);
  const lift: Vec3 = [
    side[1] * reach[2] - side[2] * reach[1],
    side[2] * reach[0] - side[0] * reach[2],
    side[0] * reach[1] - side[1] * reach[0],
  ];
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2 + Math.PI / 2;
    const out = add(scale(side, Math.cos(angle)), scale(lift, Math.sin(angle)));
    const base = add(wrist, scale(out, 0.055));
    const bend = add(add(grip, scale(out, 0.14)), scale(reach, -0.045));
    const tip = add(add(grip, scale(out, 0.075)), scale(reach, 0.085));
    strut(k, `${id}_finger_${i}_a`, M.steel, base, bend, 0.019, parent);
    mesh(k, `${id}_finger_${i}_knuckle`, M.gunmetal, sphere(0.024), { parent, at: bend });
    strut(k, `${id}_finger_${i}_b`, M.gold, bend, tip, 0.014, parent);
    mesh(k, `${id}_finger_${i}_tip`, M.rubber, sphere(0.018), { parent, at: tip });
  }
  mesh(k, `${id}_stone`, M.ochre, { type: "box", size: [0.18, 0.15, 0.16], bevel: 0.055, irregularity: 1, seed: 11 }, {
    parent,
    at: grip,
    turn: [18, 34, 12],
  });
}
