// A wing of layered mechanical feathers on a curved, jointed spar, hinged at the shoulder.

import type { Vec3 } from "../../../src/engine/types.ts";
import { group, type Kit, lathe, mesh, sphere } from "../../storybook/kit.ts";
import { add, DEG, mix, orient, strut } from "../math.ts";
import { M } from "../materials.ts";
import { feather } from "../shapes.ts";
import { joint } from "./limbs.ts";

/** The spar from shoulder to tip, for the right wing, relative to the shoulder. */
const SPAR: Vec3[] = [
  [0, 0, 0],
  [0.5, 0.48, -0.08],
  [1.15, 0.78, -0.14],
  [1.85, 0.82, -0.18],
  [2.45, 0.62, -0.2],
];

function along(points: Vec3[], t: number): Vec3 {
  const at = Math.min(points.length - 1.0001, t * (points.length - 1));
  const i = Math.floor(at);
  return mix(points[i], points[i + 1], at - i);
}

const PRIMARIES = 12;
const COVERTS = 7;

export function wing(k: Kit, id: string, parent: string, side: -1 | 1, shoulder: Vec3): string {
  group(k, id, { at: shoulder, parent });
  const spar = SPAR.map(([x, y, z]): Vec3 => [x * side, y, z]);
  for (let i = 0; i < spar.length - 1; i++) {
    strut(k, `${id}_spar_${i}`, M.bronze, spar[i], spar[i + 1], 0.055 - i * 0.008, id);
  }
  joint(k, `${id}_shoulder`, id, spar[0], 0.17, [0, 0, 1]);
  joint(k, `${id}_elbow`, id, add(spar[2], [0, 0, 0.03]), 0.11, [0, 0, 1], 0.2);
  mesh(k, `${id}_wrist`, M.gold, sphere(0.05), { parent: id, at: spar[3] });

  for (let i = 0; i < PRIMARIES; i++) {
    const t = i / (PRIMARIES - 1);
    const fall = (6 + 80 * Math.pow(t, 1.5)) * DEG;
    const length = 0.66 + 0.58 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.72));
    const root = add(along(spar, 0.06 + t * 0.94), [0, 0, -0.05 + (i % 2) * 0.02 - t * 0.012]);
    const down: Vec3 = [side * Math.sin(fall), -Math.cos(fall), -0.06];
    mesh(k, `${id}_primary_${i}`, i % 3 === 0 ? M.bronze : i % 3 === 1 ? M.brass : M.gold, feather(length, 0.25, 0.018), {
      parent: id,
      at: root,
      turn: orient(down, [side * 0.22 * ((i % 3) - 1), 0.12, 1]),
    });
  }
  for (let i = 0; i < COVERTS; i++) {
    const t = i / (COVERTS - 1);
    const fall = (10 + 72 * Math.pow(t, 1.4)) * DEG;
    const root = add(along(spar, 0.04 + t * 0.86), [0, 0.02, 0.045 + (i % 2) * 0.016]);
    const down: Vec3 = [side * Math.sin(fall), -Math.cos(fall), 0.02];
    mesh(k, `${id}_covert_${i}`, i % 2 ? M.gold : M.brass, feather(0.34 + 0.2 * Math.sin(Math.PI * t), 0.2, 0.022, 0.55), {
      parent: id,
      at: root,
      turn: orient(down, [side * 0.18, 0.22, 1]),
    });
  }
  mesh(k, `${id}_pauldron`, M.ceramic, lathe([[0.19, -0.02], [0.17, 0.05], [0.11, 0.1], [0, 0.12]], 32), {
    parent: id,
    at: add(spar[0], [side * 0.12, 0.13, 0.08]),
    turn: [62, 0, -side * 34],
  });
  return id;
}
