import type { Poly } from "./mesh.ts";
import type { V3 } from "./vec.ts";
import { add, clamp, cross, mul, norm, sub } from "./vec.ts";

/**
 * A sampled parametric surface: a grid of points (`rows` along a spine,
 * `cols` around a closed or open ring) that can be queried anywhere with
 * bilinear interpolation. Paint panels, glass, lamps, trim strips and panel
 * lines are built on the surface of a body this way, so they follow its
 * curvature exactly instead of floating off it.
 */
export class Surface {
  readonly rows: number;
  readonly cols: number;
  readonly grid: V3[][];
  readonly closed: boolean;
  constructor(grid: V3[][], closed = true) {
    this.grid = grid;
    this.closed = closed;
    this.rows = grid.length;
    this.cols = grid[0].length;
  }

  private col(c: number): number {
    return this.closed ? ((c % this.cols) + this.cols) % this.cols : clamp(c, 0, this.cols - 1);
  }

  /** Point at fractional row `s` (0..rows-1) and column `r`. */
  at(s: number, r: number): V3 {
    s = clamp(s, 0, this.rows - 1);
    const s0 = Math.min(Math.floor(s), this.rows - 2);
    const ts = s - s0;
    const r0 = Math.floor(r);
    const tr = r - r0;
    const a = this.grid[s0][this.col(r0)];
    const b = this.grid[s0][this.col(r0 + 1)];
    const c = this.grid[s0 + 1][this.col(r0)];
    const d = this.grid[s0 + 1][this.col(r0 + 1)];
    const lo = add(mul(a, 1 - tr), mul(b, tr));
    const hi = add(mul(c, 1 - tr), mul(d, tr));
    return add(mul(lo, 1 - ts), mul(hi, ts));
  }

  /** Unit normal at (s, r), pointing away from `inside` (a point inside the solid, per row via `spine`). */
  normal(s: number, r: number, spine: (s: number) => V3): V3 {
    const e = 0.35;
    const ds = sub(this.at(s + e, r), this.at(s - e, r));
    const dr = sub(this.at(s, r + e), this.at(s, r - e));
    let n = norm(cross(ds, dr));
    const out = sub(this.at(s, r), spine(s));
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) n = mul(n, -1);
    return n;
  }
}

export interface PatchOptions {
  /** Grid cells across and up. */
  nu?: number;
  nv?: number;
  /** Push the patch off the surface along its normal (metres). */
  lift?: number;
}

/**
 * A panel on a surface: `region(u, v)` maps the unit square to a surface
 * parameter `[s, r]`. Windows, lamps, grilles and badges are patches whose
 * edges are curves you choose, e.g. a slanted pillar line.
 */
export function patch(surf: Surface, spine: (s: number) => V3, region: (u: number, v: number) => [number, number], o: PatchOptions = {}): Poly {
  const nu = o.nu ?? 10;
  const nv = o.nv ?? 8;
  const lift = o.lift ?? 0.004;
  const verts: V3[] = [];
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i <= nu; i++) {
      const [s, r] = region(i / nu, j / nv);
      verts.push(add(surf.at(s, r), mul(surf.normal(s, r, spine), lift)));
    }
  const faces: number[][] = [];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) faces.push([j * (nu + 1) + i, j * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i]);
  return orientOutward({ verts, faces }, surf, spine, region(0.5, 0.5));
}

/** Flip the patch if its normal points into the body. */
function orientOutward(p: Poly, surf: Surface, spine: (s: number) => V3, mid: [number, number]): Poly {
  const f = p.faces[Math.floor(p.faces.length / 2)];
  const [a, b, c] = [p.verts[f[0]], p.verts[f[1]], p.verts[f[2]]];
  const n = cross(sub(b, a), sub(c, a));
  const want = surf.normal(mid[0], mid[1], spine);
  const dotp = n[0] * want[0] + n[1] * want[1] + n[2] * want[2];
  return dotp < 0 ? { ...p, faces: p.faces.map((q) => [...q].reverse()) } : p;
}

/**
 * A thin ribbon lying on a surface along `curve` (a list of `[s, r]`), `width`
 * wide and lifted `lift` off it: panel gaps, belt-line trim, piping.
 */
export function ribbon(surf: Surface, spine: (s: number) => V3, curve: [number, number][], width: number, lift = 0.002): Poly {
  const verts: V3[] = [];
  const pts = curve.map(([s, r]) => ({ p: surf.at(s, r), n: surf.normal(s, r, spine) }));
  for (let i = 0; i < pts.length; i++) {
    const t = norm(sub(pts[Math.min(pts.length - 1, i + 1)].p, pts[Math.max(0, i - 1)].p));
    const side = norm(cross(pts[i].n, t));
    const base = add(pts[i].p, mul(pts[i].n, lift));
    verts.push(add(base, mul(side, width / 2)), sub(base, mul(side, width / 2)));
  }
  const faces: number[][] = [];
  for (let i = 0; i < pts.length - 1; i++) faces.push([2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2]);
  const p: Poly = { verts, faces };
  const f = p.faces[Math.floor(faces.length / 2)];
  const nrm = cross(sub(p.verts[f[1]], p.verts[f[0]]), sub(p.verts[f[2]], p.verts[f[0]]));
  const mid = pts[Math.floor(pts.length / 2)].n;
  return nrm[0] * mid[0] + nrm[1] * mid[1] + nrm[2] * mid[2] < 0 ? { ...p, faces: p.faces.map((q) => [...q].reverse()) } : p;
}
