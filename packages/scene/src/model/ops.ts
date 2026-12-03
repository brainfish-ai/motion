import { offsetContour } from "./curves.ts";
import type { Poly } from "./mesh.ts";
import { edgeKey, faceNormal, merge, poly, weld } from "./mesh.ts";
import { area2, triangulate } from "./triangulate.ts";
import type { V2, V3 } from "./vec.ts";
import { add, cross, dot, len, lerp, mul, norm, sub } from "./vec.ts";

// ---------------------------------------------------------------- primitives

/** Axis-aligned box of quads, `div` cuts per side (more cuts subdivide better). */
export function box(size: V3 = [1, 1, 1], o: { div?: number | V3; center?: V3 } = {}): Poly {
  const [dx, dy, dz] = typeof o.div === "number" ? [o.div, o.div, o.div] : (o.div ?? [1, 1, 1]);
  const [w, h, d] = size.map((s) => s / 2);
  const c = o.center ?? [0, 0, 0];
  const p = poly();
  const face = (origin: V3, u: V3, v: V3, nu: number, nv: number) => {
    const base = p.verts.length;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) p.verts.push(add(add(origin, mul(u, i / nu)), mul(v, j / nv)));
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) p.faces.push([base + j * (nu + 1) + i, base + j * (nu + 1) + i + 1, base + (j + 1) * (nu + 1) + i + 1, base + (j + 1) * (nu + 1) + i]);
  };
  face([-w, -h, d], [2 * w, 0, 0], [0, 2 * h, 0], dx, dy); // +z
  face([w, -h, -d], [-2 * w, 0, 0], [0, 2 * h, 0], dx, dy); // -z
  face([w, -h, d], [0, 0, -2 * d], [0, 2 * h, 0], dz, dy); // +x
  face([-w, -h, -d], [0, 0, 2 * d], [0, 2 * h, 0], dz, dy); // -x
  face([-w, h, d], [2 * w, 0, 0], [0, 0, -2 * d], dx, dz); // +y
  face([-w, -h, -d], [2 * w, 0, 0], [0, 0, 2 * d], dx, dz); // -y
  const q = weld(p, 1e-6);
  return { ...q, verts: q.verts.map((v) => add(v, c)) };
}

/** A sphere made from a cube pushed out onto the sphere: all quads, even poles, ideal for subdivision. */
export function quadSphere(radius = 1, div = 8): Poly {
  const b = box([2, 2, 2], { div });
  return { ...b, verts: b.verts.map((v) => mul(norm(v), radius)) };
}

export function ellipsoid(rx: number, ry: number, rz: number, div = 8): Poly {
  const s = quadSphere(1, div);
  return { ...s, verts: s.verts.map((v) => [v[0] * rx, v[1] * ry, v[2] * rz] as V3) };
}

/** A flat grid in the XY plane facing +z. */
export function grid(w: number, h: number, nx = 1, ny = 1): Poly {
  const p = poly();
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) p.verts.push([(i / nx - 0.5) * w, (j / ny - 0.5) * h, 0]);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) p.faces.push([j * (nx + 1) + i, j * (nx + 1) + i + 1, (j + 1) * (nx + 1) + i + 1, (j + 1) * (nx + 1) + i]);
  return p;
}

// ---------------------------------------------------------------- lathe

/**
 * Revolve a profile around the Y axis. `profile` is `[radius, y]` points
 * walked from bottom to top with the outside on the +radius side. Points on
 * the axis (radius 0) close into a pole, so a profile starting and ending at
 * radius 0 makes a closed solid. `sweep` is degrees (360 = full turn).
 */
export function lathe(profile: V2[], o: { segments?: number; sweep?: number } = {}): Poly {
  const seg = Math.max(3, o.segments ?? 32);
  const sweep = ((o.sweep ?? 360) * Math.PI) / 180;
  const full = Math.abs(sweep - Math.PI * 2) < 1e-6;
  const cols = full ? seg : seg + 1;
  const p = poly();
  const rowStart: number[] = [];
  const onAxis: boolean[] = [];
  profile.forEach(([r, y]) => {
    const axis = Math.abs(r) < 1e-9;
    onAxis.push(axis);
    rowStart.push(p.verts.length);
    if (axis) p.verts.push([0, y, 0]);
    else
      for (let j = 0; j < cols; j++) {
        const a = (j / seg) * sweep;
        p.verts.push([Math.cos(a) * r, y, -Math.sin(a) * r]);
      }
  });
  const at = (row: number, j: number): number => (onAxis[row] ? rowStart[row] : rowStart[row] + (j % cols));
  const spans = full ? seg : seg;
  for (let i = 0; i < profile.length - 1; i++)
    for (let j = 0; j < spans; j++) {
      const f = [at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)];
      const g = f.filter((v, k) => v !== f[(k + 1) % 4]);
      if (g.length >= 3) p.faces.push(g);
    }
  return p;
}

// ---------------------------------------------------------------- loft and sweep

function ringCentroid(r: V3[]): V3 {
  return mul(r.reduce((a, b) => add(a, b), [0, 0, 0] as V3), 1 / r.length);
}

/**
 * Skin a surface through `rings`: lists of the same number of points
 * (cross-sections along a spine). Rings wind so that, looking back along the
 * spine from the end, they run counter-clockwise; the result is flipped
 * automatically if it faces inwards. With `caps` the open ends are closed
 * with flat polygons. `closed: false` leaves the ring seam open (a ribbon).
 */
export function loft(rings: V3[][], o: { closed?: boolean; caps?: boolean | "start" | "end"; uv?: boolean } = {}): Poly {
  const n = rings[0].length;
  const closed = o.closed ?? true;
  const p = poly();
  for (const r of rings) {
    if (r.length !== n) throw new Error(`loft: every ring needs ${n} points (got ${r.length})`);
    p.verts.push(...r);
  }
  if (o.uv) {
    p.uv = [];
    rings.forEach((_, i) => {
      for (let j = 0; j < n; j++) p.uv!.push([j / (closed ? n : n - 1), i / (rings.length - 1)]);
    });
  }
  const cols = closed ? n : n - 1;
  for (let i = 0; i < rings.length - 1; i++)
    for (let j = 0; j < cols; j++) {
      const a = i * n + j;
      const b = i * n + ((j + 1) % n);
      const f = [a, b, b + n, a + n];
      const g = f.filter((v, k) => v !== f[(k + 1) % 4] && p.verts[v] !== p.verts[f[(k + 1) % 4]]);
      if (g.length >= 3) p.faces.push(g);
    }
  // Face the normals outward from the spine.
  const c = ringCentroid(p.verts.slice(0, n * rings.length));
  let score = 0;
  p.faces.forEach((f, fi) => {
    const fc = mul(f.map((i) => p.verts[i]).reduce((a, b) => add(a, b), [0, 0, 0] as V3), 1 / f.length);
    const spine = ringCentroid(rings[Math.min(rings.length - 1, Math.floor(f[0] / n))]);
    score += dot(faceNormal(p, fi), sub(fc, spine));
  });
  void c;
  const out = score < 0 ? { ...p, faces: p.faces.map((f) => [...f].reverse()) } : p;
  if (o.caps && closed) {
    const first = Array.from({ length: n }, (_, j) => j);
    const last = Array.from({ length: n }, (_, j) => (rings.length - 1) * n + j);
    // Cap normals point away from the loft (start: backwards, end: forwards).
    const capStart = o.caps === true || o.caps === "start";
    const capEnd = o.caps === true || o.caps === "end";
    const side = (ring: number[], wantAway: V3) => {
      const f = ring.map((i) => out.verts[i]);
      const nrm = faceNormalOf(f);
      return dot(nrm, wantAway) >= 0 ? ring : [...ring].reverse();
    };
    const axisIn = sub(ringCentroid(rings[rings.length - 1]), ringCentroid(rings[0]));
    const ax = len(axisIn) > 1e-9 ? axisIn : [0, 0, 1];
    if (capStart) out.faces.push(side(first, mul(ax as V3, -1)));
    if (capEnd) out.faces.push(side(last, ax as V3));
  }
  return out;
}

function faceNormalOf(f: V3[]): V3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < f.length; i++) {
    const a = f[i];
    const b = f[(i + 1) % f.length];
    x += (a[1] - b[1]) * (a[2] + b[2]);
    y += (a[2] - b[2]) * (a[0] + b[0]);
    z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return norm([x, y, z]);
}

export interface SweepOptions {
  /** Close the profile into a ring (default true). */
  closed?: boolean;
  /** The path loops back on itself. */
  loop?: boolean;
  /** Profile scale along the path, `t` in 0..1: a number, or `[sx, sy]`. */
  scale?: (t: number) => number | V2;
  /** Extra roll around the path, radians. */
  twist?: (t: number) => number;
  /** Fixes the starting orientation: the profile's +y points toward this (default world up, or +x on vertical paths). */
  up?: V3;
  caps?: boolean;
}

/**
 * Pull a 2D `profile` along a 3D `path` (a polyline, e.g. from `catmullRom`)
 * using rotation-minimising frames, so tubes, rails, cables, pipes and trim
 * follow curves without twisting. The profile's x runs along the frame's
 * normal, y along its binormal.
 */
export function sweep(profile: V2[], path: V3[], o: SweepOptions = {}): Poly {
  const m = path.length;
  const tang: V3[] = path.map((_, i) => {
    const a = path[o.loop ? (i + m - 1) % m : Math.max(0, i - 1)];
    const b = path[o.loop ? (i + 1) % m : Math.min(m - 1, i + 1)];
    return norm(sub(b, a));
  });
  const up = o.up ?? (Math.abs(tang[0][1]) > 0.95 ? [1, 0, 0] : [0, 1, 0]);
  let nrm = norm(sub(up, mul(tang[0], dot(up, tang[0]))));
  const rings: V3[][] = [];
  for (let i = 0; i < m; i++) {
    if (i > 0) nrm = norm(sub(nrm, mul(tang[i], dot(nrm, tang[i]))));
    const t = i / Math.max(1, o.loop ? m : m - 1);
    const bin = cross(tang[i], nrm);
    const sc = o.scale?.(t) ?? 1;
    const [sx, sy] = typeof sc === "number" ? [sc, sc] : sc;
    const tw = o.twist?.(t) ?? 0;
    const c = Math.cos(tw);
    const s = Math.sin(tw);
    rings.push(
      profile.map(([x, y]) => {
        const px = (x * c - y * s) * sx;
        const py = (x * s + y * c) * sy;
        return add(path[i], add(mul(nrm, px), mul(bin, py)));
      }),
    );
  }
  if (o.loop) rings.push(rings[0]);
  return loft(rings, { closed: o.closed ?? true, caps: o.caps ?? !o.loop });
}

// ---------------------------------------------------------------- extrude

export interface Shape2D {
  outer: V2[];
  holes?: V2[][];
}

export interface ExtrudeOptions {
  /** Bevel width in the profile's units (0 = sharp). Clamped to half the depth. */
  bevel?: number;
  /** Rounding steps in the bevel (1 = chamfer, 3+ = round). */
  bevelSegments?: number;
  /** Cuts along the depth (for later bending). */
  steps?: number;
  /** Centre the depth on z = 0 (default: z from 0 to `depth`). */
  center?: boolean;
  caps?: boolean;
}

/**
 * Push a 2D shape (counter-clockwise outline plus optional holes) along +z.
 * A bevel rounds both rims like Blender's bevel modifier, with the inset
 * following the outline, so lettering, panels, lamp lenses and window
 * frames get soft edges that catch the light.
 */
export function extrude(shape: V2[] | Shape2D, depth: number, o: ExtrudeOptions = {}): Poly {
  const sh = Array.isArray(shape) ? { outer: shape, holes: [] as V2[][] } : { outer: shape.outer, holes: shape.holes ?? [] };
  const outer = area2(sh.outer) >= 0 ? sh.outer : [...sh.outer].reverse();
  const holes = sh.holes.map((h) => (area2(h) <= 0 ? h : [...h].reverse()));
  const contours = [outer, ...holes];
  const b = Math.min(o.bevel ?? 0, depth / 2 - 1e-6, ...contours.map((c) => minEdge(c) * 0.9));
  const bs = Math.max(1, o.bevelSegments ?? 3);
  const steps = Math.max(1, o.steps ?? 1);
  // Layers from the front face (z = 0) to the back face: [inset, z].
  const layers: [number, number][] = [];
  if (b > 1e-9) {
    for (let k = 0; k <= bs; k++) {
      const a = (k / bs) * (Math.PI / 2);
      layers.push([b * (1 - Math.sin(a)), b * (1 - Math.cos(a))]);
    }
    const inner = depth - 2 * b;
    for (let s = 1; s < steps; s++) layers.push([0, b + (inner * s) / steps]);
    for (let k = bs; k >= 0; k--) {
      const a = (k / bs) * (Math.PI / 2);
      layers.push([b * (1 - Math.sin(a)), depth - b * (1 - Math.cos(a))]);
    }
  } else for (let s = 0; s <= steps; s++) layers.push([0, (depth * s) / steps]);
  const p = poly();
  const layerStart: number[][] = [];
  const z0 = o.center ? -depth / 2 : 0;
  for (const [inset, z] of layers) {
    const starts: number[] = [];
    for (const c of contours) {
      starts.push(p.verts.length);
      for (const q of inset > 1e-9 ? offsetContour(c, inset) : c) p.verts.push([q[0], q[1], z0 + z]);
    }
    layerStart.push(starts);
  }
  for (let li = 0; li < layers.length - 1; li++)
    contours.forEach((c, ci) => {
      const n = c.length;
      for (let j = 0; j < n; j++) {
        const a = layerStart[li][ci] + j;
        const bb = layerStart[li][ci] + ((j + 1) % n);
        p.faces.push([a, bb, layerStart[li + 1][ci] + ((j + 1) % n), layerStart[li + 1][ci] + j]);
      }
    });
  if (o.caps !== false) {
    const cap = (li: number, front: boolean) => {
      const rings = contours.map((c, ci) => p.verts.slice(layerStart[li][ci], layerStart[li][ci] + c.length).map((v) => [v[0], v[1]] as V2));
      const tri = triangulate(rings[0], rings.slice(1));
      const base = layerStart[li][0];
      // Vertices of all contours are contiguous in this order only when each contour starts where the previous ends.
      const map = (i: number) => base + i;
      for (let t = 0; t < tri.length; t += 3) {
        const f = [map(tri[t]), map(tri[t + 1]), map(tri[t + 2])];
        p.faces.push(front ? [f[0], f[2], f[1]] : f);
      }
    };
    cap(0, true);
    cap(layers.length - 1, false);
  }
  return p;
}

function minEdge(c: V2[]): number {
  let m = Infinity;
  for (let i = 0; i < c.length; i++) m = Math.min(m, Math.hypot(c[i][0] - c[(i + 1) % c.length][0], c[i][1] - c[(i + 1) % c.length][1]));
  return m * 2.2;
}

// ---------------------------------------------------------------- face operations

/** Push `faces` (indices) out along their normals by `distance`, optionally shrinking them by `inset` first. Neighbours stretch, like Blender's E. */
export function extrudeFaces(p: Poly, faces: number[], distance: number, inset = 0): Poly {
  const sel = new Set(faces);
  const verts = [...p.verts];
  const copy = new Map<number, number>();
  const vn = new Map<number, V3>();
  const vc = new Map<number, V3[]>();
  for (const fi of sel) {
    const nrm = faceNormal(p, fi);
    const cen = mul(p.faces[fi].map((i) => p.verts[i]).reduce((a, b) => add(a, b), [0, 0, 0] as V3), 1 / p.faces[fi].length);
    for (const v of p.faces[fi]) {
      vn.set(v, add(vn.get(v) ?? [0, 0, 0], nrm));
      (vc.get(v) ?? vc.set(v, []).get(v)!).push(cen);
    }
  }
  for (const [v, n] of vn) {
    const cens = vc.get(v)!;
    const c = mul(cens.reduce((a, b) => add(a, b), [0, 0, 0] as V3), 1 / cens.length);
    const moved = add(p.verts[v], mul(norm(n), distance));
    copy.set(v, verts.length);
    verts.push(inset ? lerp(moved, add(c, mul(norm(n), distance)), inset) : moved);
  }
  const faceList: number[][] = [];
  const owners = new Map<string, number[]>();
  p.faces.forEach((f, fi) => {
    for (let i = 0; i < f.length; i++) {
      const k = edgeKey(f[i], f[(i + 1) % f.length]);
      (owners.get(k) ?? owners.set(k, []).get(k)!).push(fi);
    }
  });
  p.faces.forEach((f, fi) => {
    if (sel.has(fi)) {
      faceList.push(f.map((v) => copy.get(v)!));
      for (let i = 0; i < f.length; i++) {
        const a = f[i];
        const b = f[(i + 1) % f.length];
        const os = owners.get(edgeKey(a, b))!;
        if (os.some((o) => !sel.has(o)) || os.length === 1) faceList.push([a, b, copy.get(b)!, copy.get(a)!]);
      }
    } else faceList.push(f);
  });
  return { verts, faces: faceList, creases: p.creases };
}

/** Shrink each listed face toward its centre by `amount` (0..1), leaving a ring of quads: Blender's I. */
export function insetFaces(p: Poly, faces: number[], amount = 0.2): Poly {
  const verts = [...p.verts];
  const out: number[][] = [];
  const sel = new Set(faces);
  p.faces.forEach((f, fi) => {
    if (!sel.has(fi)) return void out.push(f);
    const pts = f.map((i) => p.verts[i]);
    const c = mul(pts.reduce((a, b) => add(a, b), [0, 0, 0] as V3), 1 / pts.length);
    const ni = f.map((_, k) => {
      verts.push(lerp(pts[k], c, amount));
      return verts.length - 1;
    });
    out.push(ni);
    for (let i = 0; i < f.length; i++) out.push([f[i], f[(i + 1) % f.length], ni[(i + 1) % f.length], ni[i]]);
  });
  return { verts, faces: out, creases: p.creases };
}

/** Indices of faces whose centre passes `test(centre, normal)`: pick faces to extrude or inset. */
export function selectFaces(p: Poly, test: (centre: V3, normal: V3, index: number) => boolean): number[] {
  const out: number[] = [];
  p.faces.forEach((f, fi) => {
    const c = mul(f.map((i) => p.verts[i]).reduce((a, b) => add(a, b), [0, 0, 0] as V3), 1 / f.length);
    if (test(c, faceNormal(p, fi), fi)) out.push(fi);
  });
  return out;
}

export { merge };
