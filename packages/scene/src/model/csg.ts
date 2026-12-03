import type { Poly } from "./mesh.ts";
import { weld } from "./mesh.ts";
import { triangulate3 } from "./triangulate.ts";
import type { V3 } from "./vec.ts";
import { cross, dot, lerp, norm, sub } from "./vec.ts";

const EPS = 1e-6;

interface Plane {
  n: V3;
  w: number;
}
type Polygon = V3[];

function planeOf(p: Polygon): Plane | null {
  const n = norm(cross(sub(p[1], p[0]), sub(p[2], p[0])));
  if (n[0] === 0 && n[1] === 0 && n[2] === 0) return null;
  return { n, w: dot(n, p[0]) };
}

// Split `poly` by `plane` into the four buckets BSP clipping needs.
function split(plane: Plane, poly: Polygon, coplanarFront: Polygon[], coplanarBack: Polygon[], front: Polygon[], back: Polygon[]): void {
  const types = poly.map((v) => {
    const t = dot(plane.n, v) - plane.w;
    return (t < -EPS ? 2 : t > EPS ? 1 : 0) as number;
  });
  const all = types.reduce((a, b) => a | b, 0);
  if (all === 0) {
    const pl = planeOf(poly);
    (pl && dot(plane.n, pl.n) > 0 ? coplanarFront : coplanarBack).push(poly);
  } else if (all === 1) front.push(poly);
  else if (all === 2) back.push(poly);
  else {
    const f: V3[] = [];
    const b: V3[] = [];
    for (let i = 0; i < poly.length; i++) {
      const j = (i + 1) % poly.length;
      const [ti, tj] = [types[i], types[j]];
      const [vi, vj] = [poly[i], poly[j]];
      if (ti !== 2) f.push(vi);
      if (ti !== 1) b.push(vi);
      if ((ti | tj) === 3) {
        const t = (plane.w - dot(plane.n, vi)) / dot(plane.n, sub(vj, vi));
        const v = lerp(vi, vj, t);
        f.push(v);
        b.push(v);
      }
    }
    if (f.length >= 3) front.push(f);
    if (b.length >= 3) back.push(b);
  }
}

class Bsp {
  plane: Plane | null = null;
  front: Bsp | null = null;
  back: Bsp | null = null;
  polys: Polygon[] = [];
  constructor(polys?: Polygon[]) {
    if (polys) this.build(polys);
  }
  clone(): Bsp {
    const b = new Bsp();
    b.plane = this.plane;
    b.front = this.front?.clone() ?? null;
    b.back = this.back?.clone() ?? null;
    b.polys = [...this.polys];
    return b;
  }
  invert(): void {
    this.polys = this.polys.map((p) => [...p].reverse());
    if (this.plane) this.plane = { n: [-this.plane.n[0], -this.plane.n[1], -this.plane.n[2]], w: -this.plane.w };
    this.front?.invert();
    this.back?.invert();
    [this.front, this.back] = [this.back, this.front];
  }
  clipPolygons(polys: Polygon[]): Polygon[] {
    if (!this.plane) return [...polys];
    let front: Polygon[] = [];
    let back: Polygon[] = [];
    for (const p of polys) split(this.plane, p, front, back, front, back);
    front = this.front ? this.front.clipPolygons(front) : front;
    back = this.back ? this.back.clipPolygons(back) : [];
    return front.concat(back);
  }
  clipTo(other: Bsp): void {
    this.polys = other.clipPolygons(this.polys);
    this.front?.clipTo(other);
    this.back?.clipTo(other);
  }
  all(): Polygon[] {
    return this.polys.concat(this.front?.all() ?? [], this.back?.all() ?? []);
  }
  build(polys: Polygon[]): void {
    if (!polys.length) return;
    if (!this.plane) {
      // A mid-list splitter keeps the tree shallower than always taking the first.
      for (let k = Math.floor(polys.length / 2); k < polys.length + Math.floor(polys.length / 2); k++) {
        this.plane = planeOf(polys[k % polys.length]);
        if (this.plane) break;
      }
      if (!this.plane) return;
    }
    const front: Polygon[] = [];
    const back: Polygon[] = [];
    for (const p of polys) split(this.plane, p, this.polys, this.polys, front, back);
    if (front.length) (this.front ??= new Bsp()).build(front);
    if (back.length) (this.back ??= new Bsp()).build(back);
  }
}

function toPolygons(p: Poly): Polygon[] {
  const out: Polygon[] = [];
  for (const f of p.faces) {
    const pts = f.map((i) => p.verts[i]);
    const tri = f.length === 3 ? [0, 1, 2] : triangulate3(pts);
    for (let t = 0; t < tri.length; t += 3) out.push([pts[tri[t]], pts[tri[t + 1]], pts[tri[t + 2]]]);
  }
  return out;
}

function fromPolygons(polys: Polygon[]): Poly {
  const verts: V3[] = [];
  const faces: number[][] = [];
  for (const pg of polys) {
    faces.push(pg.map((v) => (verts.push(v), verts.length - 1)));
  }
  return weld({ verts, faces }, 1e-5);
}

/**
 * Boolean union / subtraction / intersection of two closed, outward-wound
 * solids (BSP clipping). Use it to cut wheel arches, windows, holes and
 * slots. It splits faces where the solids cross, so keep the inputs
 * modest (a few thousand faces); heavy cuts belong in the profile.
 */
export function union(a: Poly, b: Poly): Poly {
  const A = new Bsp(toPolygons(a));
  const B = new Bsp(toPolygons(b));
  A.clipTo(B);
  B.clipTo(A);
  B.invert();
  B.clipTo(A);
  B.invert();
  A.build(B.all());
  return fromPolygons(A.all());
}

export function subtract(a: Poly, b: Poly): Poly {
  const A = new Bsp(toPolygons(a));
  const B = new Bsp(toPolygons(b));
  A.invert();
  A.clipTo(B);
  B.clipTo(A);
  B.invert();
  B.clipTo(A);
  B.invert();
  A.build(B.all());
  A.invert();
  return fromPolygons(A.all());
}

export function intersect(a: Poly, b: Poly): Poly {
  const A = new Bsp(toPolygons(a));
  const B = new Bsp(toPolygons(b));
  A.invert();
  B.clipTo(A);
  B.invert();
  A.clipTo(B);
  B.clipTo(A);
  A.build(B.all());
  A.invert();
  return fromPolygons(A.all());
}
