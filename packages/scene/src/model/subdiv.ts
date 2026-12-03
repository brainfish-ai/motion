import type { Poly } from "./mesh.ts";
import { edgeKey } from "./mesh.ts";
import type { V3 } from "./vec.ts";
import { add, mul } from "./vec.ts";

const avg = (ps: V3[]): V3 => mul(ps.reduce((a, b) => add(a, b), [0, 0, 0] as V3), 1 / ps.length);

/**
 * Catmull-Clark subdivision, `levels` times. Every face becomes quads and
 * the surface relaxes toward a smooth limit, like Blender's Subdivision
 * Surface modifier. Open boundaries and creased edges (see `crease`,
 * `creaseHard`) stay sharp; a crease of sharpness `s` stays sharp for `s`
 * levels and then softens, so panels can keep a crisp-but-not-razor edge.
 */
export function subdivide(p: Poly, levels = 1): Poly {
  let cur: Poly = { verts: p.verts, faces: p.faces, creases: p.creases };
  for (let l = 0; l < levels; l++) cur = step(cur);
  return cur;
}

function step(p: Poly): Poly {
  const nv = p.verts.length;
  const facePt = p.faces.map((f) => avg(f.map((i) => p.verts[i])));
  // Edge records.
  const edges = new Map<string, { a: number; b: number; faces: number[]; id: number }>();
  p.faces.forEach((f, fi) => {
    for (let i = 0; i < f.length; i++) {
      const a = f[i];
      const b = f[(i + 1) % f.length];
      const k = edgeKey(a, b);
      let e = edges.get(k);
      if (!e) edges.set(k, (e = { a, b, faces: [], id: -1 }));
      e.faces.push(fi);
    }
  });
  const sharp = (k: string, e: { faces: number[] }): number => (e.faces.length < 2 ? Infinity : (p.creases?.get(k) ?? 0));
  const verts: V3[] = [...p.verts];
  const fid = p.faces.map((_, i) => {
    verts.push(facePt[i]);
    return verts.length - 1;
  });
  const edgePt = new Map<string, number>();
  for (const [k, e] of edges) {
    const mid = avg([p.verts[e.a], p.verts[e.b]]);
    const pt = sharp(k, e) > 0 || e.faces.length !== 2 ? mid : avg([p.verts[e.a], p.verts[e.b], facePt[e.faces[0]], facePt[e.faces[1]]]);
    verts.push(pt);
    edgePt.set(k, verts.length - 1);
  }
  // Move the original vertices.
  const vFaces: number[][] = Array.from({ length: nv }, () => []);
  const vEdges: string[][] = Array.from({ length: nv }, () => []);
  p.faces.forEach((f, fi) => f.forEach((v) => vFaces[v].push(fi)));
  for (const [k, e] of edges) {
    vEdges[e.a].push(k);
    vEdges[e.b].push(k);
  }
  for (let v = 0; v < nv; v++) {
    const P = p.verts[v];
    const creased = vEdges[v].filter((k) => sharp(k, edges.get(k)!) > 0);
    if (creased.length >= 3) continue; // corner: stays put
    if (creased.length === 2) {
      const other = (k: string) => {
        const e = edges.get(k)!;
        return p.verts[e.a === v ? e.b : e.a];
      };
      const [a, b] = [other(creased[0]), other(creased[1])];
      verts[v] = [(6 * P[0] + a[0] + b[0]) / 8, (6 * P[1] + a[1] + b[1]) / 8, (6 * P[2] + a[2] + b[2]) / 8];
      continue;
    }
    const n = vFaces[v].length;
    if (n < 3) continue;
    const F = avg(vFaces[v].map((fi) => facePt[fi]));
    const R = avg(vEdges[v].map((k) => avg([p.verts[edges.get(k)!.a], p.verts[edges.get(k)!.b]])));
    verts[v] = [(F[0] + 2 * R[0] + (n - 3) * P[0]) / n, (F[1] + 2 * R[1] + (n - 3) * P[1]) / n, (F[2] + 2 * R[2] + (n - 3) * P[2]) / n];
  }
  const faces: number[][] = [];
  p.faces.forEach((f, fi) => {
    for (let i = 0; i < f.length; i++) {
      const prev = f[(i + f.length - 1) % f.length];
      const cur = f[i];
      const next = f[(i + 1) % f.length];
      faces.push([cur, edgePt.get(edgeKey(cur, next))!, fid[fi], edgePt.get(edgeKey(prev, cur))!]);
    }
  });
  let creases: Map<string, number> | undefined;
  if (p.creases?.size) {
    creases = new Map();
    for (const [k, s] of p.creases) {
      if (s <= 1) continue;
      const e = edges.get(k);
      if (!e) continue;
      const m = edgePt.get(k)!;
      creases.set(edgeKey(e.a, m), s - 1);
      creases.set(edgeKey(m, e.b), s - 1);
    }
  }
  return { verts, faces, creases };
}
