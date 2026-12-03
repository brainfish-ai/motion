import type { V2, V3 } from "./vec.ts";
import { cross, norm, sub } from "./vec.ts";

/** Signed area of a 2D ring (positive = counter-clockwise). */
export function area2(p: V2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i];
    const [x1, y1] = p[(i + 1) % p.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

const cross2 = (o: V2, a: V2, b: V2): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

function inTri(p: V2, a: V2, b: V2, c: V2): boolean {
  const d1 = cross2(a, b, p);
  const d2 = cross2(b, c, p);
  const d3 = cross2(c, a, p);
  return d1 >= -1e-12 && d2 >= -1e-12 && d3 >= -1e-12;
}

function segCross(a: V2, b: V2, c: V2, d: V2): boolean {
  const d1 = cross2(a, b, c);
  const d2 = cross2(a, b, d);
  const d3 = cross2(c, d, a);
  const d4 = cross2(c, d, b);
  return ((d1 > 1e-12 && d2 < -1e-12) || (d1 < -1e-12 && d2 > 1e-12)) && ((d3 > 1e-12 && d4 < -1e-12) || (d3 < -1e-12 && d4 > 1e-12));
}

/**
 * Triangulate a polygon with optional holes (ear clipping with hole
 * bridging). `outer` is made counter-clockwise and `holes` clockwise
 * internally. Returns triangles as indices into `[...outer, ...holes[0], ...]`
 * (counter-clockwise), whatever the input winding.
 */
export function triangulate(outer: V2[], holes: V2[][] = []): number[] {
  const all: V2[] = [...outer];
  const ranges: [number, number][] = [[0, outer.length]];
  for (const h of holes) {
    ranges.push([all.length, all.length + h.length]);
    all.push(...h);
  }
  // Ring of vertex indices: outer CCW, then bridge each hole in (CW).
  const ring: number[] = [];
  const ccw = area2(outer) >= 0;
  for (let i = 0; i < outer.length; i++) ring.push(ccw ? i : outer.length - 1 - i);
  const hs = holes
    .map((h, k) => {
      const [s, e] = ranges[k + 1];
      const idx: number[] = [];
      for (let i = s; i < e; i++) idx.push(i);
      if (area2(h) > 0) idx.reverse();
      return idx;
    })
    // Bridge the hole with the right-most vertex first.
    .sort((a, b) => Math.max(...b.map((i) => all[i][0])) - Math.max(...a.map((i) => all[i][0])));
  for (const hole of hs) {
    // Closest visible pair (outer ring vertex, hole vertex).
    let best = Infinity;
    let bi = 0;
    let bh = 0;
    for (let hi = 0; hi < hole.length; hi++) {
      for (let ri = 0; ri < ring.length; ri++) {
        const p = all[hole[hi]];
        const q = all[ring[ri]];
        const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
        if (d >= best) continue;
        let ok = true;
        for (let k = 0; k < ring.length && ok; k++) {
          const a = all[ring[k]];
          const b = all[ring[(k + 1) % ring.length]];
          if (a !== q && b !== q && segCross(p, q, a, b)) ok = false;
        }
        for (const other of hs) {
          for (let k = 0; k < other.length && ok; k++) {
            const a = all[other[k]];
            const b = all[other[(k + 1) % other.length]];
            if (a !== p && b !== p && segCross(p, q, a, b)) ok = false;
          }
        }
        if (ok) {
          best = d;
          bi = ri;
          bh = hi;
        }
      }
    }
    const rot = [...hole.slice(bh), ...hole.slice(0, bh)];
    ring.splice(bi + 1, 0, ...rot, rot[0], ring[bi]);
  }
  return earClip(all, ring);
}

function earClip(pts: V2[], ring: number[]): number[] {
  const out: number[] = [];
  const idx = [...ring];
  let guard = idx.length * idx.length + 10;
  let i = 0;
  while (idx.length > 3 && guard-- > 0) {
    const n = idx.length;
    const ia = idx[(i + n - 1) % n];
    const ib = idx[i % n];
    const ic = idx[(i + 1) % n];
    const [a, b, c] = [pts[ia], pts[ib], pts[ic]];
    let ear = cross2(a, b, c) > 1e-14;
    if (ear) {
      for (const j of idx) {
        if (j === ia || j === ib || j === ic) continue;
        const p = pts[j];
        // Bridge duplicates coincide with ear corners; they are not blockers.
        if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === b[0] && p[1] === b[1]) || (p[0] === c[0] && p[1] === c[1])) continue;
        if (inTri(p, a, b, c)) {
          ear = false;
          break;
        }
      }
    }
    if (ear) {
      out.push(ia, ib, ic);
      idx.splice(i % n, 1);
      i = Math.max(0, (i % n) - 1);
    } else {
      i++;
      if (i >= idx.length * 2) {
        // Degenerate remainder (collinear): drop the flattest vertex.
        let k = 0;
        let m = Infinity;
        for (let j = 0; j < idx.length; j++) {
          const q = Math.abs(cross2(pts[idx[(j + idx.length - 1) % idx.length]], pts[idx[j]], pts[idx[(j + 1) % idx.length]]));
          if (q < m) {
            m = q;
            k = j;
          }
        }
        idx.splice(k, 1);
        i = 0;
      }
    }
  }
  if (idx.length === 3 && cross2(pts[idx[0]], pts[idx[1]], pts[idx[2]]) > 1e-14) out.push(idx[0], idx[1], idx[2]);
  return out;
}

/** Newell normal of a 3D polygon (area-weighted, not unit). */
export function newell(poly: V3[]): V3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    x += (a[1] - b[1]) * (a[2] + b[2]);
    y += (a[2] - b[2]) * (a[0] + b[0]);
    z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return [x, y, z];
}

/** Triangulate a planar 3D polygon (any vertex count); indices into `poly`. */
export function triangulate3(poly: V3[]): number[] {
  if (poly.length === 3) return [0, 1, 2];
  const n = norm(newell(poly));
  const u = norm(Math.abs(n[0]) < 0.9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0]));
  const v = cross(n, u);
  const o = poly[0];
  const p2: V2[] = poly.map((p) => {
    const d = sub(p, o);
    return [d[0] * u[0] + d[1] * u[1] + d[2] * u[2], d[0] * v[0] + d[1] * v[1] + d[2] * v[2]];
  });
  return triangulate(p2);
}
