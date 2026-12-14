// The fingernails: a thin, gently domed plate per nail, its own mesh and material. Each plate is its
// own surface (`plateTop`): the finger's centre line, arched across more flatly than the finger, so
// it never wraps around a narrow fingertip. It lies in the bed the shape sinks under it, its root
// tucked under the cuticle fold and its sides under the lateral folds, so no edge shows but the free
// one, which runs on just past the fingertip. UVs lay the five nails side by side, root at the top:
// across the nail, then along it.
import type { V3 } from "../../model/vec.ts";
import type { NailFrame } from "./shape.ts";
import { bedU, cuticle, NAIL_THICK, nailHalf, plateTop, sstep } from "./shape.ts";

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
  /** Plate thickness, mm (default `NAIL_THICK`, which the bed is sunk for). */
  thickness?: number;
  /** Grid rows along each plate and columns across it (default 28 by 18). */
  rows?: number;
  cols?: number;
}

export const NAIL_COLUMNS = 5;

export function nailPlates(frames: NailFrame[], o: NailOptions = {}): NailMesh {
  const thick = o.thickness ?? NAIL_THICK;
  const R = o.rows ?? 28;
  const C = o.cols ?? 18;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const tris: number[] = [];
  const freeEdge: number[] = [];
  const size: [number, number][] = [];
  frames.forEach((n, k) => {
    const half = (u: number) => nailHalf(n, bedU(n, u));
    const top = (u: number, a: number): V3 => {
      const h = plateTop(n, u, a);
      return [n.a[0] + n.u[0] * u + n.v[0] * a + n.w[0] * h, n.a[1] + n.u[1] * u + n.v[1] * a + n.w[1] * h, n.a[2] + n.u[2] * u + n.v[2] * a + n.w[2] * h];
    };
    // Tucked under the fold, deeper at the corners.
    const rootAt = (a: number) => cuticle(n, a) - 1.1 - 0.6 * a * a;
    // A rounded free edge: the corners fall back from the centre in one arc.
    const endAt = (a: number) => n.tip - 1.2 * a * a;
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
    freeEdge.push(Math.min(1, Math.max(0, (n.attach + 0.3 - rootAt(0)) / (endAt(0) - rootAt(0)))));
    size.push([endAt(0) - rootAt(0), 2 * half((n.base + n.end) / 2)]);
    // Normals of the top from the grid.
    const topN: V3[][] = grid.map((row, r) =>
      row.map((_, c) => {
        const du = sub(grid[Math.min(R, r + 1)][c], grid[Math.max(0, r - 1)][c]);
        const dv = sub(row[Math.min(C, c + 1)], row[Math.max(0, c - 1)]);
        const nn = norm(cross(dv, du));
        // Face out of the finger, the frame's `w`.
        return dot(nn, n.w) < 0 ? mul(nn, -1) : nn;
      }),
    );
    // The free edge thins toward its tip.
    const fe = freeEdge[freeEdge.length - 1];
    const thickAt = (r: number) => thick * (1 - 0.6 * sstep(fe, 1, r / R));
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
          const off = sheet ? -thickAt(r) : 0;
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
        const off = sheet ? -thickAt(r) : 0;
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
