import type { Poly } from "./mesh.ts";

import type { M4, V3 } from "./vec.ts";
import { add, clamp, dot, len, mul, sub } from "./vec.ts";

/** Signed distance: negative inside, positive outside, in metres. */
export type SDF = (x: number, y: number, z: number) => number;

export const sdSphere = (c: V3, r: number): SDF => (x, y, z) => Math.hypot(x - c[0], y - c[1], z - c[2]) - r;

/** Capsule from `a` to `b` whose radius runs from `ra` to `rb` (a tapered limb segment). */
export function sdCapsule(a: V3, b: V3, ra: number, rb = ra): SDF {
  const ba = sub(b, a);
  const l2 = dot(ba, ba) || 1e-12;
  return (x, y, z) => {
    const pa = [x - a[0], y - a[1], z - a[2]];
    const h = clamp((pa[0] * ba[0] + pa[1] * ba[1] + pa[2] * ba[2]) / l2, 0, 1);
    return Math.hypot(pa[0] - ba[0] * h, pa[1] - ba[1] * h, pa[2] - ba[2] * h) - (ra + (rb - ra) * h);
  };
}

/** Ellipsoid with radii `r` at `c` (a close distance estimate, exact on the surface). */
export const sdEllipsoid = (c: V3, r: V3): SDF => (x, y, z) => {
  const p = [(x - c[0]) / r[0], (y - c[1]) / r[1], (z - c[2]) / r[2]];
  const k0 = Math.hypot(...p);
  const k1 = Math.hypot(p[0] / r[0], p[1] / r[1], p[2] / r[2]);
  return k1 < 1e-9 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1;
};

/** Box with half sizes `h` at `c`, corners rounded by `r`. */
export const sdBox = (c: V3, h: V3, r = 0): SDF => (x, y, z) => {
  const q = [Math.abs(x - c[0]) - h[0] + r, Math.abs(y - c[1]) - h[1] + r, Math.abs(z - c[2]) - h[2] + r];
  return Math.hypot(Math.max(q[0], 0), Math.max(q[1], 0), Math.max(q[2], 0)) + Math.min(Math.max(q[0], q[1], q[2]), 0) - r;
};

/** Smooth minimum (polynomial): union that blends within `k` metres. */
export const smin = (a: number, b: number, k: number): number => {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
export const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);

/** Blend shapes together; `k` is the blend radius (0 = hard union). */
export const sdUnion = (k: number, ...fs: SDF[]): SDF => (x, y, z) => {
  let d = fs[0](x, y, z);
  for (let i = 1; i < fs.length; i++) d = smin(d, fs[i](x, y, z), k);
  return d;
};
/** `a` with `b` carved out; `k` softens the cut rim. */
export const sdSubtract = (a: SDF, b: SDF, k = 0): SDF => (x, y, z) => smax(a(x, y, z), -b(x, y, z), k);
export const sdIntersect = (a: SDF, b: SDF, k = 0): SDF => (x, y, z) => smax(a(x, y, z), b(x, y, z), k);
/** Grow (positive) or shrink (negative) a shape: shells for clothes and hair. */
export const sdOffset = (f: SDF, d: number): SDF => (x, y, z) => f(x, y, z) - d;
/** Move a shape by transforming the space: `m` is the matrix that places the shape. */
export function sdPlace(f: SDF, m: M4): SDF {
  // Inverse of a rigid (rotation + translation + uniform scale-free) matrix.
  const r = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
  const t: V3 = [m[12], m[13], m[14]];
  return (x, y, z) => {
    const d = sub([x, y, z], t);
    return f(r[0] * d[0] + r[1] * d[1] + r[2] * d[2], r[3] * d[0] + r[4] * d[1] + r[5] * d[2], r[6] * d[0] + r[7] * d[1] + r[8] * d[2]);
  };
}
/** Add small deterministic surface detail (wrinkles, folds, fabric): `f(x,y,z)` in metres is added to the distance. */
export const sdDisplace = (f: SDF, amount: (x: number, y: number, z: number) => number): SDF => (x, y, z) => f(x, y, z) + amount(x, y, z);

export interface SurfaceNetsOptions {
  min: V3;
  max: V3;
  /** Cell size in metres (smaller = more detail, more triangles). */
  voxel: number;
}

/**
 * Polygonise the zero level set with naive surface nets: a smooth all-quad
 * mesh of an implicit shape, welded and watertight. The vertices are pulled
 * onto the surface with one Newton step, which keeps blended joints crisp.
 */
export function surfaceNets(f: SDF, o: SurfaceNetsOptions): Poly {
  const v = o.voxel;
  const n: V3 = [Math.ceil((o.max[0] - o.min[0]) / v) + 1, Math.ceil((o.max[1] - o.min[1]) / v) + 1, Math.ceil((o.max[2] - o.min[2]) / v) + 1];
  const [nx, ny, nz] = n;
  const field = new Float32Array(nx * ny * nz);
  const at = (i: number, j: number, k: number) => (k * ny + j) * nx + i;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) field[at(i, j, k)] = f(o.min[0] + i * v, o.min[1] + j * v, o.min[2] + k * v);
  const cell = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cat = (i: number, j: number, k: number) => (k * (ny - 1) + j) * (nx - 1) + i;
  const verts: V3[] = [];
  const corner = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const e = v * 0.25;
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const s = corner.map(([a, b, c]) => field[at(i + a, j + b, k + c)]);
        const neg = s.filter((x) => x < 0).length;
        if (neg === 0 || neg === 8) continue;
        let px = 0;
        let py = 0;
        let pz = 0;
        let cnt = 0;
        for (const [a, b] of edges) {
          if (s[a] < 0 === s[b] < 0) continue;
          const t = s[a] / (s[a] - s[b]);
          px += corner[a][0] + (corner[b][0] - corner[a][0]) * t;
          py += corner[a][1] + (corner[b][1] - corner[a][1]) * t;
          pz += corner[a][2] + (corner[b][2] - corner[a][2]) * t;
          cnt++;
        }
        let p: V3 = [o.min[0] + (i + px / cnt) * v, o.min[1] + (j + py / cnt) * v, o.min[2] + (k + pz / cnt) * v];
        // One Newton step toward the surface, kept inside the cell.
        const d0 = f(p[0], p[1], p[2]);
        const g: V3 = [f(p[0] + e, p[1], p[2]) - f(p[0] - e, p[1], p[2]), f(p[0], p[1] + e, p[2]) - f(p[0], p[1] - e, p[2]), f(p[0], p[1], p[2] + e) - f(p[0], p[1], p[2] - e)];
        const gl = len(g);
        if (gl > 1e-9) {
          const q = sub(p, mul(g, d0 / (gl * gl) * 2 * e));
          const lo: V3 = [o.min[0] + i * v, o.min[1] + j * v, o.min[2] + k * v];
          p = [clamp(q[0], lo[0], lo[0] + v), clamp(q[1], lo[1], lo[1] + v), clamp(q[2], lo[2], lo[2] + v)];
        }
        cell[cat(i, j, k)] = verts.length;
        verts.push(p);
      }
  const faces: number[][] = [];
  const quad = (c: [number, number, number][], flip: boolean) => {
    const ids = c.map(([i, j, k]) => (i < 0 || j < 0 || k < 0 || i >= nx - 1 || j >= ny - 1 || k >= nz - 1 ? -1 : cell[cat(i, j, k)]));
    if (ids.some((x) => x < 0)) return;
    faces.push(flip ? ids.reverse() : ids);
  };
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const s0 = field[at(i, j, k)];
        if (i + 1 < nx && s0 < 0 !== field[at(i + 1, j, k)] < 0)
          quad([[i, j - 1, k - 1], [i, j, k - 1], [i, j, k], [i, j - 1, k]], s0 >= 0);
        if (j + 1 < ny && s0 < 0 !== field[at(i, j + 1, k)] < 0)
          quad([[i - 1, j, k - 1], [i - 1, j, k], [i, j, k], [i, j, k - 1]], s0 >= 0);
        if (k + 1 < nz && s0 < 0 !== field[at(i, j, k + 1)] < 0)
          quad([[i - 1, j - 1, k], [i, j - 1, k], [i, j, k], [i - 1, j, k]], s0 >= 0);
      }
  return { verts, faces };
}

/**
 * Taubin smoothing: relax the surface without shrinking it. Good for
 * removing the faint voxel stepping from {@link surfaceNets}. `lock`
 * returns true for vertices that must not move.
 */
export function smooth(p: Poly, iterations = 2, o: { lambda?: number; mu?: number; lock?: (v: V3) => boolean } = {}): Poly {
  const lambda = o.lambda ?? 0.5;
  const mu = o.mu ?? -0.53;
  const nb: Set<number>[] = p.verts.map(() => new Set());
  for (const f of p.faces)
    for (let i = 0; i < f.length; i++) {
      nb[f[i]].add(f[(i + 1) % f.length]);
      nb[f[(i + 1) % f.length]].add(f[i]);
    }
  let verts = p.verts;
  const locked = o.lock ? verts.map((v) => o.lock!(v)) : null;
  for (let it = 0; it < iterations * 2; it++) {
    const k = it % 2 === 0 ? lambda : mu;
    const next = verts.map((v, i) => {
      if (!nb[i].size || locked?.[i]) return v;
      let s: V3 = [0, 0, 0];
      for (const j of nb[i]) s = add(s, verts[j]);
      const m = mul(s, 1 / nb[i].size);
      return add(v, mul(sub(m, v), k));
    });
    verts = next;
  }
  return { ...p, verts };
}

