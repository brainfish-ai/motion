// The automaton's heart: a gunmetal ball under ceramic plates, with a brass bezel around a
// glowing iris. It faces +z and is carried, unchanged, through every form.

import type { Vec3 } from "../../../src/engine/types.ts";
import { group, type Kit, lathe, mesh, sphere, torus } from "../../storybook/kit.ts";
import { aim, normalize, polar, scale } from "../math.ts";
import { M } from "../materials.ts";
import { gear, plate } from "../shapes.ts";

export const R = 0.42;

/** Plate direction, half-angle, radius factor and whether it survives the lighter build. */
const PLATES: [string, Vec3, number, number, boolean][] = [
  ["crown", [0, 1, -0.12], 47, 1, true],
  ["left", [-1, 0.06, -0.05], 45, 1, true],
  ["right", [1, 0.06, -0.05], 45, 1, true],
  ["back", [0, 0.1, -1], 38, 1, false],
  ["belly", [0, -0.85, -0.52], 45, 1, true],
  ["cheek_left", [-0.72, -0.5, 0.48], 22, 1.02, false],
  ["cheek_right", [0.72, -0.5, 0.48], 22, 1.02, false],
];

export interface CoreOptions {
  at: Vec3;
  turn?: Vec3;
  parent: string;
  /** Screws, every plate and side gears, for close-ups. */
  detail?: boolean;
  size?: number;
}

export function buildCore(k: Kit, id: string, options: CoreOptions): string {
  const { at, turn, parent, detail = false, size = 1 } = options;
  const root = `${id}_core`;
  group(k, root, { at, turn, parent, size: [size, size, size] });
  const part = (name: string) => `${id}_${name}`;
  const front: Vec3 = [90, 0, 0];

  mesh(k, part("heart"), M.gunmetal, sphere(R * 0.9), { parent: root });
  for (const [name, direction, angle, bulge, always] of PLATES) {
    if (!always && !detail) continue;
    const axis = normalize(direction);
    const radius = R * bulge;
    mesh(k, part(`plate_${name}`), M.ceramic, plate(radius, R * 0.9, angle), { parent: root, turn: aim(axis) });
    const rim = (angle + 0.6) * (Math.PI / 180);
    mesh(k, part(`rim_${name}`), M.brass, torus(radius * 0.97 * Math.sin(rim), R * 0.022), {
      parent: root,
      at: scale(axis, radius * 0.97 * Math.cos(rim)),
      turn: aim(axis),
    });
  }

  const housing: [number, number][] = [
    [0.62, 0.55],
    [0.67, 0.9],
    [0.64, 1.01],
    [0.56, 1.04],
    [0.5, 0.96],
    [0.44, 0.98],
    [0.39, 0.9],
    [0, 0.9],
  ];
  mesh(k, part("bezel"), M.brass, lathe(housing.map(([r, y]) => [r * R, y * R]), 56), { parent: root, turn: front });
  const ring = (name: string, material: string, radius: number, tube: number, z: number) =>
    mesh(k, part(name), material, torus(R * radius, R * tube), { parent: root, at: [0, 0, R * z], turn: front });
  ring("bezel_outer", M.gold, 0.645, 0.036, 0.97);
  ring("bezel_middle", M.gold, 0.475, 0.032, 0.99);
  ring("bezel_inner", M.gunmetal, 0.355, 0.03, 0.94);

  const dome = (radius: number, height: number): [number, number][] => [
    [R * radius, 0],
    [R * radius * 0.88, R * height * 0.5],
    [R * radius * 0.55, R * height * 0.86],
    [0, R * height],
  ];
  mesh(k, part("iris"), M.iris, lathe(dome(0.335, 0.11), 48), { parent: root, at: [0, 0, R * 0.9], turn: front });
  mesh(k, part("iris_ring"), M.ember, torus(R * 0.17, R * 0.014), { parent: root, at: [0, 0, R * 1.0], turn: front });
  mesh(k, part("pupil"), M.lens, lathe(dome(0.135, 0.07), 32), { parent: root, at: [0, 0, R * 0.985], turn: front });
  const blades = detail ? 9 : 6;
  for (let i = 0; i < blades; i++) {
    const angle = (i / blades) * 360;
    mesh(k, part(`blade_${i}`), M.gunmetal, { type: "box", size: [R * 0.17, R * 0.036, R * 0.014] }, {
      parent: root,
      at: polar(R * 0.245, angle, R * 0.995),
      turn: [0, 0, angle + 28],
    });
  }

  if (detail) {
    mesh(k, part("glass"), M.glass, lathe(dome(0.355, 0.17), 48), { parent: root, at: [0, 0, R * 0.94], turn: front });
    const fasteners: [number, number, number, number, number, number, number, number, number, number][] = [];
    for (let i = 0; i < 12; i++) {
      const p = polar(R * 0.565, i * 30 + 15, R * 1.03);
      fasteners.push([p[0], p[1], p[2], 90, 0, i * 30, 0.022, 0.022, 0.022, i]);
    }
    for (let i = 0; i < 12; i++) {
      const p = polar(R * 0.655, i * 30, R * 0.92);
      fasteners.push([p[0], p[1], p[2], 90, 0, i * 30 + 12, 0.018, 0.018, 0.018, i + 20]);
    }
    mesh(k, part("fasteners"), M.gunmetal, { type: "scatter", shape: "fastener", items: fasteners }, { parent: root });
    for (const side of [-1, 1]) {
      const name = side < 0 ? "left" : "right";
      mesh(k, part(`hub_${name}`), M.gold, lathe([[R * 0.2, 0], [R * 0.19, R * 0.07], [R * 0.1, R * 0.1], [0, R * 0.11]], 32), {
        parent: root,
        at: [side * R * 0.98, 0, 0],
        turn: aim([side, 0, 0]),
      });
      mesh(k, part(`hub_gear_${name}`), M.brass, gear(R * 0.3, 18, R * 0.06), {
        parent: root,
        at: [side * R * 1.0, 0, 0],
        turn: [0, side * 90, 0],
      });
    }
  }
  return root;
}
