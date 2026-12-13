// The fingernails: a thin curved plate per nail, its own mesh and material. Each plate takes the
// finger's own curve (the skin without its nail bed) and lies in the bed the shape sinks into the
// skin, its root tucked under the cuticle fold and its sides under the lateral folds, so no edge
// shows but the free one. Past the bed it runs on into the free edge. UVs lay the five nails side by side, root at
// the top: across the nail, then along it.
import type { V3 } from "../../model/vec.ts";
import type { NailFrame } from "./shape.ts";
import { cuticle, NAIL_SINK, sstep } from "./shape.ts";
import type { FieldMm } from "./mesh.ts";
import { gradient } from "./mesh.ts";

export interface NailMesh {
  /** Positions in mm, normals, UVs in the nail atlas. */
  pos: Float64Array;
  normal: Float32Array;
  uv: Float32Array;
  tris: Uint32Array;
  /** Per nail: where along the plate (0 root .. 1 free edge, in its UV v) the bed ends. */
  freeEdge: number[];
  /** Per nail: the plate's length and width in mm. */
  size: [number, number][];
}

export interface NailOptions {
  /** Plate thickness, mm (default 0.42). */
  thickness?: number;
  /** Grid rows along each plate and columns across it (default 28 by 18). */
  rows?: number;
  cols?: number;
}

export const NAIL_COLUMNS = 5;

/** `field` is the skin without any nail bed (`HandShape.bare`). */
export function nailPlates(frames: NailFrame[], field: FieldMm, o: NailOptions = {}): NailMesh {
  const thick = o.thickness ?? 0.42;
  const R = o.rows ?? 28;
  const C = o.cols ?? 18;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const tris: number[] = [];
  const freeEdge: number[] = [];
  const size: [number, number][] = [];
  const g = new Float64Array(3);
  frames.forEach((n, k) => {
    const thumb = n.digit === "thumb";
    const half = (u: number) => n.halfBase + (n.halfTip - n.halfBase) * Math.min(1, Math.max(0, (u - n.base) / ((n.end - n.base) * 0.7)));
    const attach = n.end - (thumb ? 3.4 : 2.9);
    const tipU = n.end - (thumb ? 1.4 : 1.2);
    const point = (u: number, a: number): V3 => [n.a[0] + n.u[0] * u + n.v[0] * a, n.a[1] + n.u[1] * u + n.v[1] * a, n.a[2] + n.u[2] * u + n.v[2] * a];
    // Height of the bed above the bone's axis at (u, across mm), found where the field crosses zero.
    const bed = (u: number, a: number): number => {
      let lo = 0;
      let hi = 16;
      const p0 = point(u, a);
      for (let i = 0; i < 30; i++) {
        const m = (lo + hi) / 2;
        const d = field(p0[0] + n.w[0] * m, p0[1] + n.w[1] * m, p0[2] + n.w[2] * m);
        if (d < 0) lo = m;
        else hi = m;
      }
      return (lo + hi) / 2;
    };
    // The plate's top: its underside on the sunk bed up to where the fingertip curves away, then
    // straight on with a slight droop. Toward the tip the bed rises back to the skin, and the plate
    // with it, a little ahead so the two never cross.
    const top = (u: number, a: number): V3 => {
      const uu = Math.min(u, attach);
      let h = bed(uu, a);
      if (u > attach) {
        const slope = (h - bed(attach - 0.6, a)) / 0.6;
        const run = u - attach;
        h += slope * run * 0.85 - 0.025 * run * run;
      }
      const p = point(u, a);
      const q: V3 = [p[0] + n.w[0] * h, p[1] + n.w[1] * h, p[2] + n.w[2] * h];
      gradient(field, q[0], q[1], q[2], g, 0.1);
      const l = Math.hypot(g[0], g[1], g[2]) || 1;
      const lift = thick - NAIL_SINK + (NAIL_SINK + 0.05) * sstep(n.end - 4.8, n.end - 1.8, uu);
      return [q[0] + (g[0] / l) * lift, q[1] + (g[1] / l) * lift, q[2] + (g[2] / l) * lift];
    };
    const rootAt = (a: number) => cuticle(n, a) - 1.1;
    const endAt = (a: number) => tipU - 1.4 * a ** 4;
    const grid: V3[][] = [];
    for (let r = 0; r <= R; r++) {
      const row: V3[] = [];
      const s = r / R;
      for (let c = 0; c <= C; c++) {
        const a = (c / C) * 2 - 1;
        const u = rootAt(a) + (endAt(a) - rootAt(a)) * s;
        row.push(top(u, a * half(u)));
      }
      grid.push(row);
    }
    freeEdge.push(Math.min(1, Math.max(0, (attach + 0.4 - rootAt(0)) / (endAt(0) - rootAt(0)))));
    size.push([endAt(0) - rootAt(0), 2 * half((n.base + n.end) / 2)]);
    // Normals of the top from the grid.
    const topN: V3[][] = grid.map((row, r) =>
      row.map((_, c) => {
        const du = sub(grid[Math.min(R, r + 1)][c], grid[Math.max(0, r - 1)][c]);
        const dv = sub(row[Math.min(C, c + 1)], row[Math.max(0, c - 1)]);
        let nn = norm(cross(dv, du));
        // Face out of the finger.
        gradient(field, row[c][0], row[c][1], row[c][2], g, 0.1);
        if (nn[0] * g[0] + nn[1] * g[1] + nn[2] * g[2] < 0) nn = [-nn[0], -nn[1], -nn[2]];
        return nn;
      }),
    );
    const u0 = k / NAIL_COLUMNS;
    const cell = 1 / NAIL_COLUMNS;
    const uvOf = (r: number, c: number): [number, number] => [u0 + cell * (0.08 + 0.84 * (c / C)), 0.04 + 0.92 * (r / R)];
    // Top and bottom sheets.
    for (const sheet of [0, 1]) {
      const base = pos.length / 3;
      for (let r = 0; r <= R; r++)
        for (let c = 0; c <= C; c++) {
          const nn = topN[r][c];
          const p = grid[r][c];
          const off = sheet ? -thick : 0;
          pos.push(p[0] + nn[0] * off, p[1] + nn[1] * off, p[2] + nn[2] * off);
          nor.push(sheet ? -nn[0] : nn[0], sheet ? -nn[1] : nn[1], sheet ? -nn[2] : nn[2]);
          uv.push(...uvOf(r, c));
        }
      for (let r = 0; r < R; r++)
        for (let c = 0; c < C; c++) {
          const i = base + r * (C + 1) + c;
          const quad = [i, i + 1, i + C + 2, i + C + 1];
          // Wind the top counter-clockwise seen from outside, the bottom the other way.
          const flip = orient(grid, topN, r, c) !== (sheet === 0);
          if (flip) tris.push(quad[0], quad[2], quad[1], quad[0], quad[3], quad[2]);
          else tris.push(quad[0], quad[1], quad[2], quad[0], quad[2], quad[3]);
        }
    }
    // The rim: a strip around the outline joining the two sheets, with its own (sideways) normals.
    const ring: [number, number][] = [];
    for (let c = 0; c < C; c++) ring.push([0, c]);
    for (let r = 0; r < R; r++) ring.push([r, C]);
    for (let c = C; c > 0; c--) ring.push([R, c]);
    for (let r = R; r > 0; r--) ring.push([r, 0]);
    const base = pos.length / 3;
    const centre = grid[R >> 1][C >> 1];
    ring.forEach(([r, c]) => {
      const p = grid[r][c];
      const nn = topN[r][c];
      let side = sub(p, centre);
      side = norm(sub(side, mul(nn, dot(side, nn))));
      for (const sheet of [0, 1]) {
        const off = sheet ? -thick : 0;
        pos.push(p[0] + nn[0] * off, p[1] + nn[1] * off, p[2] + nn[2] * off);
        nor.push(...side);
        uv.push(...uvOf(r, c));
      }
    });
    const m = ring.length;
    for (let i = 0; i < m; i++) {
      const a = base + i * 2;
      const b = base + ((i + 1) % m) * 2;
      const [r0, c0] = ring[i];
      const [r1, c1] = ring[(i + 1) % m];
      const e = sub(grid[r1][c1], grid[r0][c0]);
      const side = norm(sub(grid[r0][c0], centre));
      const nn = topN[r0][c0];
      // Counter-clockwise from outside: (top_i, bottom_i, bottom_i+1, top_i+1) when going around
      // counter-clockwise seen from above.
      const ccw = dot(cross(e, mul(nn, -1)), side) > 0;
      if (ccw) tris.push(a, a + 1, b + 1, a, b + 1, b);
      else tris.push(a, b + 1, a + 1, a, b, b + 1);
    }
  });
  return { pos: Float64Array.from(pos), normal: Float32Array.from(nor), uv: Float32Array.from(uv), tris: Uint32Array.from(tris), freeEdge, size };
}

/** Whether quad (r, c) of the top sheet, as (i, i+1, i+C+2), winds counter-clockwise around its normal. */
function orient(grid: V3[][], n: V3[][], r: number, c: number): boolean {
  const a = grid[r][c];
  const b = grid[r][c + 1];
  const d = grid[r + 1][c + 1];
  return dot(cross(sub(b, a), sub(d, a)), n[r][c]) > 0;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
