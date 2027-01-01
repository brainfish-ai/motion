// Spoked wheels with rubber tyres. A wheel lies in the XY plane and rolls along x.

import type { Vec3 } from "../../../src/engine/types.ts";
import { box, group, type Kit, lathe, mesh, torus } from "../../storybook/kit.ts";
import { polar, strut } from "../math.ts";
import { M } from "../materials.ts";

export interface WheelOptions {
  at: Vec3;
  turn?: Vec3;
  parent: string;
  /** To the middle of the tyre. */
  radius: number;
  tube: number;
  spokes: number;
  /** Chunky blocks around the tyre; 0 leaves it smooth. */
  treads?: number;
  hub?: boolean;
}

export function spokedWheel(k: Kit, id: string, options: WheelOptions): string {
  const { at, turn, parent, radius, tube, spokes, treads = 0, hub = true } = options;
  group(k, id, { at, turn, parent });
  const flat: Vec3 = [90, 0, 0];
  mesh(k, `${id}_tyre`, M.rubber, torus(radius, tube), { parent: id, turn: flat });
  for (let i = 0; i < treads; i++) {
    const angle = (i / treads) * 360;
    const pitch = (Math.PI * 2 * (radius + tube)) / treads;
    mesh(k, `${id}_tread_${i}`, M.rubber, box([pitch * 0.62, tube * 0.75, tube * 2.5], tube * 0.16), {
      parent: id,
      at: polar(radius + tube * 0.94, angle),
      turn: [0, 0, angle - 90],
    });
  }
  const rim = radius - tube * 1.05;
  for (const side of [-1, 1]) {
    mesh(k, `${id}_rim_${side < 0 ? "back" : "front"}`, side < 0 ? M.bronze : M.brass, torus(rim, tube * 0.24), {
      parent: id,
      at: [0, 0, side * tube * 0.62],
      turn: flat,
    });
  }
  mesh(k, `${id}_drum`, M.gunmetal, torus(rim - tube * 0.1, tube * 0.3), { parent: id, turn: flat, size: [1, 2.4, 1] });
  for (let i = 0; i < spokes; i++) {
    const angle = (i / spokes) * 360 + 180 / spokes;
    strut(k, `${id}_spoke_${i}`, M.steel, polar(radius * 0.14, angle), polar(rim, angle), tube * 0.17, id);
  }
  if (hub) {
    const r = radius * 0.2;
    mesh(k, `${id}_hub`, M.gold, lathe([[r, -r * 0.5], [r, r * 0.3], [r * 0.7, r * 0.62], [r * 0.32, r * 0.74], [0, r * 0.76]], 32), {
      parent: id,
      turn: flat,
    });
  }
  return id;
}
