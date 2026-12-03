import { triangulate3 } from "./triangulate.ts";
import type { M4, V2, V3 } from "./vec.ts";
import { add, cross, det3, dot, mul, norm, sub, xformNormal, xformPoint } from "./vec.ts";

/**
 * A polygon mesh: shared vertices and faces of any size, wound
 * counter-clockwise seen from outside. This is what the modelling ops make
 * and take. Faces may be quads, which is what subdivision wants.
 */
export interface Poly {
  verts: V3[];
  faces: number[][];
  /** Optional UV per vertex (kept by lathe, loft, sweep; dropped by subdivision). */
  uv?: V2[];
  /** Edge sharpness for subdivision, keyed `"min,max"` (see {@link crease}). */
  creases?: Map<string, number>;
}

/** Final render triangles: what the glTF writer and the engine take. */
export interface Mesh {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

export const edgeKey = (a: number, b: number): string => (a < b ? `${a},${b}` : `${b},${a}`);

export function poly(verts: V3[] = [], faces: number[][] = []): Poly {
  return { verts, faces };
}

/** Mark edges (pairs of vertex indices) as creases for {@link subdivide}: `sharpness` levels stay sharp. */
export function crease(p: Poly, edges: [number, number][], sharpness = 2): Poly {
  const creases = new Map(p.creases ?? []);
  for (const [a, b] of edges) creases.set(edgeKey(a, b), sharpness);
  return { ...p, creases };
}

/** Crease every edge between faces whose normals differ by more than `degrees`, plus open boundaries. */
export function creaseHard(p: Poly, degrees = 40, sharpness = 2): Poly {
  const fn = p.faces.map((f) => norm(newellN(p.verts, f)));
  const owners = new Map<string, number[]>();
  p.faces.forEach((f, fi) => {
    for (let i = 0; i < f.length; i++) {
      const k = edgeKey(f[i], f[(i + 1) % f.length]);
      (owners.get(k) ?? owners.set(k, []).get(k)!).push(fi);
    }
  });
  const creases = new Map(p.creases ?? []);
  const cos = Math.cos((degrees * Math.PI) / 180);
  for (const [k, fs] of owners) if (fs.length === 2 && dot(fn[fs[0]], fn[fs[1]]) < cos) creases.set(k, sharpness);
  return { ...p, creases };
}

function newellN(v: V3[], f: number[]): V3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < f.length; i++) {
    const a = v[f[i]];
    const b = v[f[(i + 1) % f.length]];
    x += (a[1] - b[1]) * (a[2] + b[2]);
    y += (a[2] - b[2]) * (a[0] + b[0]);
    z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return [x, y, z];
}

export const faceNormal = (p: Poly, fi: number): V3 => norm(newellN(p.verts, p.faces[fi]));

/** Merge several polys into one (vertices are not welded; see {@link weld}). */
export function merge(...ps: Poly[]): Poly {
  const out: Poly = { verts: [], faces: [] };
  const anyUv = ps.some((p) => p.uv);
  if (anyUv) out.uv = [];
  for (const p of ps) {
    const base = out.verts.length;
    for (const v of p.verts) out.verts.push(v);
    for (const f of p.faces) out.faces.push(f.map((i) => i + base));
    if (anyUv) for (let i = 0; i < p.verts.length; i++) out.uv!.push(p.uv?.[i] ?? [0, 0]);
    if (p.creases) {
      out.creases ??= new Map();
      for (const [k, s] of p.creases) {
        const [a, b] = k.split(",").map(Number);
        out.creases.set(edgeKey(a + base, b + base), s);
      }
    }
  }
  return out;
}

/** Join vertices closer than `eps`, drop faces that collapse, keep creases. */
export function weld(p: Poly, eps = 1e-5): Poly {
  const cell = new Map<string, number>();
  const map: number[] = [];
  const verts: V3[] = [];
  const uv: V2[] | undefined = p.uv ? [] : undefined;
  const q = (x: number) => Math.round(x / eps);
  p.verts.forEach((v, i) => {
    const key = `${q(v[0])},${q(v[1])},${q(v[2])}`;
    let id = cell.get(key);
    if (id === undefined) {
      id = verts.length;
      cell.set(key, id);
      verts.push(v);
      uv?.push(p.uv![i]);
    }
    map.push(id);
  });
  const faces: number[][] = [];
  for (const f of p.faces) {
    const g: number[] = [];
    for (const i of f) {
      const m = map[i];
      if (g[g.length - 1] !== m) g.push(m);
    }
    while (g.length > 1 && g[0] === g[g.length - 1]) g.pop();
    if (g.length >= 3 && new Set(g).size === g.length) faces.push(g);
  }
  let creases: Map<string, number> | undefined;
  if (p.creases) {
    creases = new Map();
    for (const [k, s] of p.creases) {
      const [a, b] = k.split(",").map(Number);
      if (map[a] !== map[b]) creases.set(edgeKey(map[a], map[b]), s);
    }
  }
  return { verts, faces, uv, creases };
}

/** Apply a 4x4 matrix. Mirroring matrices flip the winding so faces stay outward. */
export function transform(p: Poly, m: M4): Poly {
  const flip = det3(m) < 0;
  return {
    ...p,
    verts: p.verts.map((v) => xformPoint(m, v)),
    faces: flip ? p.faces.map((f) => [...f].reverse()) : p.faces,
  };
}

export const translate = (p: Poly, t: V3): Poly => ({ ...p, verts: p.verts.map((v) => add(v, t)) });

/** Move every vertex with `fn(position, index)`. */
export function deform(p: Poly, fn: (v: V3, i: number) => V3): Poly {
  return { ...p, verts: p.verts.map((v, i) => fn(v, i)) };
}

/** Mirror across the YZ plane (x -> -x) and keep both halves (a symmetric model from one side). */
export function mirrorX(p: Poly, opts: { weldSeam?: boolean } = {}): Poly {
  const m = transform(p, [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const both = merge(p, m);
  return opts.weldSeam === false ? both : weld(both, 1e-4);
}

export function flip(p: Poly): Poly {
  return { ...p, faces: p.faces.map((f) => [...f].reverse()) };
}

export interface Bounds {
  min: V3;
  max: V3;
  center: V3;
  size: V3;
}

export function bounds(p: Poly | Mesh): Bounds {
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  const each = (x: number, y: number, z: number) => {
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  };
  if ("verts" in p) for (const v of p.verts) each(v[0], v[1], v[2]);
  else for (let i = 0; i < p.positions.length; i += 3) each(p.positions[i], p.positions[i + 1], p.positions[i + 2]);
  return { min, max, center: mul(add(min, max), 0.5), size: sub(max, min) };
}

/** Surface area and enclosed volume (volume is meaningful for closed, outward-wound meshes). */
export function measure(p: Poly): { area: number; volume: number } {
  let area = 0;
  let volume = 0;
  for (const f of p.faces) {
    const idx = f.length === 3 ? [0, 1, 2] : triangulate3(f.map((i) => p.verts[i]));
    for (let t = 0; t < idx.length; t += 3) {
      const a = p.verts[f[idx[t]]];
      const b = p.verts[f[idx[t + 1]]];
      const c = p.verts[f[idx[t + 2]]];
      area += Math.hypot(...cross(sub(b, a), sub(c, a))) / 2;
      volume += dot(a, cross(b, c)) / 6;
    }
  }
  return { area, volume };
}

/** Every edge shared by exactly two faces, traversed in opposite directions. */
export function isWatertight(p: Poly): boolean {
  const e = new Map<string, number>();
  for (const f of p.faces)
    for (let i = 0; i < f.length; i++) {
      const a = f[i];
      const b = f[(i + 1) % f.length];
      e.set(`${a}>${b}`, (e.get(`${a}>${b}`) ?? 0) + 1);
    }
  for (const [k, n] of e) {
    const [a, b] = k.split(">");
    if (n !== 1 || e.get(`${b}>${a}`) !== 1) return false;
  }
  return e.size > 0;
}

export interface MeshOptions {
  /** Edges between faces bending more than this many degrees stay sharp (default 40). */
  crease?: number;
  /** Generate UVs when the poly has none: `box` projects each face along its dominant axis (1 uv unit per metre). */
  uv?: "box" | false;
}

/**
 * Triangulate into render buffers. Vertices are shared between faces that
 * meet at less than `crease` degrees (smooth shading) and split where the
 * angle is sharper, so a bevelled box shades like Blender's auto-smooth.
 */
export function toMesh(p: Poly, o: MeshOptions = {}): Mesh {
  const cosC = Math.cos(((o.crease ?? 40) * Math.PI) / 180);
  const fn = p.faces.map((f) => newellN(p.verts, f));
  const fu = fn.map((n) => norm(n));
  const corners: number[][] = p.verts.map(() => []);
  p.faces.forEach((f, fi) => f.forEach((v) => corners[v].push(fi)));
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  // (vertex, cluster rep face) -> output index
  const out = new Map<string, number>();
  const emit = (v: number, fi: number): number => {
    // Cluster = faces around v within the crease angle of this face; the key
    // is the lowest face id in the cluster so all its corners share a vertex.
    const group = corners[v].filter((g) => dot(fu[g], fu[fi]) >= cosC);
    const key = `${v}:${Math.min(...group)}`;
    let id = out.get(key);
    if (id !== undefined) return id;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (const g of group) {
      nx += fn[g][0];
      ny += fn[g][1];
      nz += fn[g][2];
    }
    const n = norm([nx, ny, nz]);
    id = positions.length / 3;
    out.set(key, id);
    const pos = p.verts[v];
    positions.push(pos[0], pos[1], pos[2]);
    normals.push(n[0], n[1], n[2]);
    if (p.uv) uvs.push(p.uv[v][0], p.uv[v][1]);
    else if (o.uv === "box") {
      const a = n.map(Math.abs);
      if (a[0] >= a[1] && a[0] >= a[2]) uvs.push(pos[2], pos[1]);
      else if (a[1] >= a[2]) uvs.push(pos[0], pos[2]);
      else uvs.push(pos[0], pos[1]);
    } else uvs.push(0, 0);
    return id;
  };
  p.faces.forEach((f, fi) => {
    if (f.length < 3 || Math.hypot(...fn[fi]) < 1e-14) return;
    let tri: number[];
    if (f.length === 3) tri = [0, 1, 2];
    else if (f.length === 4) {
      const [a, b, c, d] = f.map((i) => p.verts[i]);
      // Split along the shorter diagonal: fewer slivers on warped quads.
      tri = Math.hypot(...sub(a, c)) <= Math.hypot(...sub(b, d)) ? [0, 1, 2, 0, 2, 3] : [0, 1, 3, 1, 2, 3];
    } else tri = triangulate3(f.map((i) => p.verts[i]));
    for (const t of tri) indices.push(emit(f[t], fi));
  });
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}

/** Transform render buffers (positions, normals); mirrors flip winding. */
export function transformMesh(m: Mesh, mat: M4): Mesh {
  const positions = new Float32Array(m.positions.length);
  const normals = new Float32Array(m.normals.length);
  const sgn = det3(mat) < 0 ? -1 : 1;
  for (let i = 0; i < m.positions.length; i += 3) {
    const p = xformPoint(mat, [m.positions[i], m.positions[i + 1], m.positions[i + 2]]);
    positions.set(p, i);
    const n = norm(xformNormal(mat, [m.normals[i], m.normals[i + 1], m.normals[i + 2]]));
    normals.set([n[0] * sgn, n[1] * sgn, n[2] * sgn], i);
  }
  const indices = new Uint32Array(m.indices);
  if (sgn < 0) for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
  return { positions, normals, uvs: m.uvs, indices };
}

export function mergeMeshes(...ms: Mesh[]): Mesh {
  const pos = ms.reduce((n, m) => n + m.positions.length, 0);
  const idx = ms.reduce((n, m) => n + m.indices.length, 0);
  const out: Mesh = { positions: new Float32Array(pos), normals: new Float32Array(pos), uvs: new Float32Array((pos / 3) * 2), indices: new Uint32Array(idx) };
  let po = 0;
  let io = 0;
  for (const m of ms) {
    out.positions.set(m.positions, po);
    out.normals.set(m.normals, po);
    out.uvs.set(m.uvs, (po / 3) * 2);
    for (let i = 0; i < m.indices.length; i++) out.indices[io + i] = m.indices[i] + po / 3;
    po += m.positions.length;
    io += m.indices.length;
  }
  return out;
}

/** Turn render triangles back into a poly (to subdivide, boolean or deform a imported mesh). */
export function fromMesh(m: Mesh): Poly {
  const verts: V3[] = [];
  for (let i = 0; i < m.positions.length; i += 3) verts.push([m.positions[i], m.positions[i + 1], m.positions[i + 2]]);
  const faces: number[][] = [];
  for (let i = 0; i < m.indices.length; i += 3) faces.push([m.indices[i], m.indices[i + 1], m.indices[i + 2]]);
  const uv: V2[] = [];
  for (let i = 0; i < m.uvs.length; i += 2) uv.push([m.uvs[i], m.uvs[i + 1]]);
  return weld({ verts, faces, uv: uv.length === verts.length ? uv : undefined }, 1e-6);
}


/** A copy of `m` with box-projected UVs (each vertex projects along its normal's dominant axis, `scale` uv units per metre). */
export function boxUv(m: Mesh, scale = 1): Mesh {
  const uvs = new Float32Array((m.positions.length / 3) * 2);
  for (let i = 0; i < m.positions.length / 3; i++) {
    const p = [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]];
    const a = [Math.abs(m.normals[i * 3]), Math.abs(m.normals[i * 3 + 1]), Math.abs(m.normals[i * 3 + 2])];
    const [u, v] = a[0] >= a[1] && a[0] >= a[2] ? [p[2], p[1]] : a[1] >= a[2] ? [p[0], p[2]] : [p[0], p[1]];
    uvs[i * 2] = u * scale + 0.001;
    uvs[i * 2 + 1] = v * scale + 0.001;
  }
  return { ...m, uvs };
}
