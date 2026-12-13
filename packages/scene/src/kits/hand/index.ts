// A procedural human hand: one continuous skinned mesh of the right hand and forearm with the 25
// WebXR hand joints, separate fingernail plates, a corrective blend shape for a curled grip, and
// baked 2K skin maps the nails share. Every part is generated here, so the whole asset is original
// and MIT-licensed.
//
//   const hand = humanHand();           // a few minutes in Node at 2K
//   writeFileSync("hand.glb", hand.glb);
//   for (const [name, map] of Object.entries(hand.maps!)) ...  // RGBA pixels to encode
import type { GlbJoint, GlbPart, GlbSkin, GlbTarget } from "../../model/glb.ts";
import { toGlb } from "../../model/glb.ts";
import type { Mesh } from "../../model/mesh.ts";
import type { V3 } from "../../model/vec.ts";
import { adjacency, decimate, fieldNormals, relax, surfaceNetsMm, type TriMesh } from "./mesh.ts";
import { curlTargets } from "./morphs.ts";
import { NAIL_COLUMNS, nailPlates } from "./nails.ts";
import { HandShape } from "./shape.ts";
import { ALONG, type DigitName, HAND_JOINTS, type HandJointName, type HandSkeleton, handSkeleton } from "./skeleton.ts";
import { bakeHandMaps, type HandMaps } from "./textures.ts";
import { type UnwrapOptions, unwrap } from "./uv.ts";
import { handWeights } from "./weights.ts";

export { HAND_JOINTS, handJoints, handSkeleton } from "./skeleton.ts";
export type { DigitName, HandJointName, HandSkeleton } from "./skeleton.ts";
export type { HandMaps, MapImage } from "./textures.ts";

export interface HumanHandOptions {
  /** Grid cell the surface is first meshed at, mm (default 0.7). */
  cell?: number;
  /** Skin triangles after decimation (default 44000). */
  triangles?: number;
  /** Forearm left past the wrist, metres (default 0.09). */
  forearm?: number;
  /** Edge of the baked skin maps in pixels, or 0 to skip baking (default 2048). */
  textureSize?: number;
  /** Raised veins on the back of the hand, 0..1 (default 1). */
  veins?: number;
  /** Seed for the skin's blemishes and fine lines (default 7). */
  seed?: number;
}

export interface HandStats {
  skinVertices: number;
  skinTriangles: number;
  nailVertices: number;
  nailTriangles: number;
  morphTargets: string[];
  textureSize: number;
  /** Texels per mm on the skin. */
  texelsPerMm: number;
}

export interface HumanHand {
  skeleton: HandSkeleton;
  /** The glTF skeleton, root first (rest pose, no rotations). */
  joints: GlbJoint[];
  parts: GlbPart[];
  glb: Uint8Array;
  maps?: HandMaps;
  stats: HandStats;
}

/** Room in the skin atlas for the nails, mm at the skin's texel density: five columns of plates. */
const NAIL_BOX: [number, number] = [80, 20];

const DIGIT_ORDER: DigitName[] = ["thumb", "index", "middle", "ring", "pinky"];

/**
 * Charts: 0/1 the palm and back of the hand and forearm, then 2 + 2k / 3 + 2k the front and back of
 * digit k, cut a little past its knuckle so the webs stay on the hand.
 */
function handCharts(skeleton: HandSkeleton, shape: HandShape): UnwrapOptions {
  const phalanges = DIGIT_ORDER.map((d) => skeleton.digits[d].bones.slice(1).map((b) => ({ ...b, a: [b.from[0] * 1000, b.from[1] * 1000, b.from[2] * 1000] as V3, len: b.length * 1000 })));
  const cut = [4, 9, 9, 9, 9];
  const reach = [17, 15, 15, 15, 14];
  const hit = (p: V3, k: number): { r: number; t: number; w: V3; u: V3 } => {
    let best = { r: Infinity, t: 0, w: phalanges[k][0].w, u: phalanges[k][0].u };
    for (const b of phalanges[k]) {
      const q: V3 = [p[0] - b.a[0], p[1] - b.a[1], p[2] - b.a[2]];
      const s = Math.min(Math.max(q[0] * b.u[0] + q[1] * b.u[1] + q[2] * b.u[2], 0), b.len);
      const r = Math.hypot(q[0] - b.u[0] * s, q[1] - b.u[1] * s, q[2] - b.u[2] * s);
      if (r < best.r) best = { r, t: b.t0 + s, w: b.w, u: b.u };
    }
    return best;
  };
  return {
    chartOf: (c, n) => {
      let digit = -1;
      let w: V3 = [0, 0, 0];
      let r = Infinity;
      for (let k = 0; k < 5; k++) {
        const h = hit(c, k);
        if (h.t > cut[k] && h.r < reach[k] && h.r < r) {
          r = h.r;
          digit = k;
          w = h.w;
        }
      }
      if (digit < 0) w = shape.backAt(c[0], c[1], c[2]);
      const back = n[0] * w[0] + n[1] * w[1] + n[2] * w[2] > 0 ? 1 : 0;
      return digit < 0 ? back : 2 + digit * 2 + back;
    },
    along: (chart) => (chart < 2 ? ALONG : phalanges[(chart - 2) >> 1][0].u),
  };
}

const toMetres = (pos: Float64Array): Float32Array => {
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i++) out[i] = pos[i] / 1000;
  return out;
};

export function humanHand(o: HumanHandOptions = {}): HumanHand {
  const skeleton = handSkeleton();
  const forearm = o.forearm ?? 0.09;
  const shape = new HandShape(skeleton, { forearm, veins: o.veins });
  const field = (x: number, y: number, z: number) => shape.mm(x, y, z);

  // Surface, mm. The box holds the open hand and the forearm stump.
  let tri: TriMesh = surfaceNetsMm(field, { min: [-42, -152, -90], max: [70, 56 + forearm * 1000 + 22, 90], cell: o.cell ?? 0.7 });
  const nailFrames = shape.nails;
  const importance = (x: number, y: number, z: number): number => {
    let k = 1;
    for (const n of nailFrames) {
      const d = Math.hypot(x - (n.a[0] + n.u[0] * n.end * 0.7), y - (n.a[1] + n.u[1] * n.end * 0.7), z - (n.a[2] + n.u[2] * n.end * 0.7));
      k = Math.max(k, 1 + 5 * Math.exp(-((d / 9) ** 2)));
    }
    return k;
  };
  const target = o.triangles ?? 44000;
  // Edges grow as the budget shrinks; the cap only stops long slivers at the default density.
  tri = decimate(tri, { target, field, importance, maxEdge: 3.2 * Math.sqrt(Math.max(1, 44000 / target)) });
  relax(tri, field, 3, 0.45);
  const adj = adjacency(tri);
  const welded = handWeights(shape, tri.pos, adj);

  const flat = unwrap(tri, { ...handCharts(skeleton, shape), reserve: NAIL_BOX });
  const n = flat.source.length;
  const normals = fieldNormals(field, flat.pos);
  const skinW: GlbSkin = { joints: new Uint8Array(n * 4), weights: new Float32Array(n * 4) };
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 4; c++) {
      skinW.joints[i * 4 + c] = welded.joints[flat.source[i] * 4 + c];
      skinW.weights[i * 4 + c] = welded.weights[flat.source[i] * 4 + c];
    }
  const skinMesh: Mesh = { positions: toMetres(flat.pos), normals, uvs: flat.uv, indices: flat.tris };
  const targets: GlbTarget[] = curlTargets(shape, flat.pos, normals, skinW).map((t) => ({ name: t.name, positions: toMetres(t.pos), normals: t.normals }));

  const nails = nailPlates(nailFrames, (x, y, z) => shape.bare(x, y, z));
  const nn = nails.pos.length / 3;
  const nailSkin: GlbSkin = { joints: new Uint8Array(nn * 4), weights: new Float32Array(nn * 4) };
  const perNail = nn / nailFrames.length;
  nailFrames.forEach((f, k) => {
    const joint = HAND_JOINTS.indexOf(f.digit === "thumb" ? "thumb-phalanx-distal" : (`${f.digit}-finger-phalanx-distal` as HandJointName));
    for (let i = k * perNail; i < (k + 1) * perNail; i++) {
      nailSkin.joints[i * 4] = joint;
      nailSkin.weights[i * 4] = 1;
    }
  });
  const [bx, by, bw, bh] = flat.reserved!;
  const nailUv = new Float32Array(nails.uv.length);
  for (let i = 0; i < nailUv.length; i += 2) {
    nailUv[i] = bx + nails.uv[i] * bw;
    nailUv[i + 1] = by + nails.uv[i + 1] * bh;
  }
  const nailMesh: Mesh = { positions: toMetres(nails.pos), normals: nails.normal, uvs: nailUv, indices: nails.tris };

  const joints: GlbJoint[] = HAND_JOINTS.map((name) => {
    const p = skeleton.parent[name];
    const at = skeleton.joints[name];
    const base: V3 = p ? skeleton.joints[p] : [0, 0, 0];
    return { name, ...(p ? { parent: p } : {}), offset: [at[0] - base[0], at[1] - base[1], at[2] - base[2]] };
  });
  const parts: GlbPart[] = [
    { name: "skin", mesh: skinMesh, skin: skinW, targets },
    { name: "nails", mesh: nailMesh, skin: nailSkin },
  ];
  const glb = toGlb(parts, { skeleton: joints });

  const size = o.textureSize ?? 2048;
  const maps = size > 0 ? bakeHandMaps(shape, flat, normals, nails, { size, seed: o.seed ?? 7, nailColumns: NAIL_COLUMNS }) : undefined;
  return {
    skeleton,
    joints,
    parts,
    glb,
    maps,
    stats: {
      skinVertices: n,
      skinTriangles: flat.tris.length / 3,
      nailVertices: nn,
      nailTriangles: nails.tris.length / 3,
      morphTargets: targets.map((t) => t.name),
      textureSize: size,
      texelsPerMm: flat.density(size || 2048),
    },
  };
}
