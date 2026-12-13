// Corrective blend shape for a curled grip. Linear blend skinning loses volume across a bent joint:
// the knuckle flattens on the outside and the flesh collapses on the palm side. The `grip` target
// puts it back in the rest pose, so that skinned into a fist it reads right: the knuckles stand
// out, the palm-side crease folds in and the pads on either side of it bulge. It peaks where a
// vertex is shared half and half between the two bones of a joint, which is where skinning loses
// the most.
import type { GlbSkin } from "../../model/glb.ts";
import type { HandShape } from "./shape.ts";
import { type DigitName, HAND_JOINTS, type HandJointName, sectionAt } from "./skeleton.ts";

export interface MorphTarget {
  name: string;
  /** Positions in mm. */
  pos: Float64Array;
  normals?: Float32Array;
}

interface JointSpec {
  /** The two joints whose bones meet here (the proximal one first). */
  a: number;
  b: number;
  /** Outward push on the back (mm), inward at the crease (mm), bulge of the pads either side (mm). */
  knuckle: number;
  crease: number;
  pads: number;
  /** The bone frame's out-of-the-back axis there. */
  back: [number, number, number];
}

export function curlTargets(shape: HandShape, pos: Float64Array, normals: Float32Array, skin: GlbSkin): MorphTarget[] {
  const specs: JointSpec[] = [];
  const J = (n: HandJointName) => HAND_JOINTS.indexOf(n);
  for (const [name, dg] of Object.entries(shape.skeleton.digits) as [DigitName, (typeof shape.skeleton.digits)["thumb"]][]) {
    const thumb = name === "thumb";
    for (let i = 1; i < dg.names.length - 1; i++) {
      const r = sectionAt(dg.sections, dg.stations[i - 1])[0];
      const mcp = i === 1;
      specs.push({
        a: J(dg.names[i - 1]),
        b: J(dg.names[i]),
        knuckle: mcp && !thumb ? 1.3 : r * 0.13,
        crease: mcp ? r * 0.06 : r * 0.1,
        pads: r * 0.07,
        back: dg.bones[i].w,
      });
    }
  }
  const n = pos.length / 3;
  const out = Float64Array.from(pos);
  for (let v = 0; v < n; v++) {
    const w = new Map<number, number>();
    for (let c = 0; c < 4; c++) w.set(skin.joints[v * 4 + c], (w.get(skin.joints[v * 4 + c]) ?? 0) + skin.weights[v * 4 + c]);
    const nx = normals[v * 3];
    const ny = normals[v * 3 + 1];
    const nz = normals[v * 3 + 2];
    let push = 0;
    for (const s of specs) {
      const wa = w.get(s.a) ?? 0;
      const wb = w.get(s.b) ?? 0;
      if (wa <= 0 || wb <= 0) continue;
      // 1 at an even split, falling to 0 at either bone.
      const m = 4 * wa * wb;
      const facing = nx * s.back[0] + ny * s.back[1] + nz * s.back[2];
      if (facing > 0) push += s.knuckle * m * Math.min(1, facing * 1.6);
      else {
        const centre = m ** 6;
        push += (-s.crease * centre + s.pads * (m - centre)) * Math.min(1, -facing * 1.6);
      }
    }
    out[v * 3] += nx * push;
    out[v * 3 + 1] += ny * push;
    out[v * 3 + 2] += nz * push;
  }
  return [{ name: "grip", pos: out }];
}
