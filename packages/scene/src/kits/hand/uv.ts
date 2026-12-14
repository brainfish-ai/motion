// UVs for the hand: the surface is cut into charts (the palm and back of the hand and forearm, and
// the front and back of every digit), each flattened with least-squares conformal maps (angle
// preserving, so the baked creases and pores keep their shape), turned upright and packed at one
// texel density. Small charts keep the stretch low that a single conformal map of a whole side
// would put into the fingers.
import type { V3 } from "../../model/vec.ts";
import type { TriMesh } from "./mesh.ts";

export interface Unwrapped {
  /** Positions (mm) with the vertices on the cuts duplicated, one copy per chart. */
  pos: Float64Array;
  tris: Uint32Array;
  /** UV per vertex, 0..1 (v down, like glTF). */
  uv: Float32Array;
  /** The original vertex each one copies. */
  source: Uint32Array;
  /** Chart of each vertex. */
  chart: Uint8Array;
  /** Texels per mm at `size`. */
  density: (size: number) => number;
  /** The box kept free for `reserve`, in UV units (x, y, width, height). */
  reserved?: [number, number, number, number];
}

export interface UnwrapOptions {
  /** Chart of a triangle from its centre and unit normal (mm). */
  chartOf: (centre: V3, normal: V3) => number;
  /** Direction along a chart, turned to point down the image. */
  along: (chart: number) => V3;
  /** Gap around and between the charts, in UV units. */
  margin?: number;
  /** A box (mm at the charts' density) to keep free in the layout, for another atlas. */
  reserve?: [number, number];
}

export function unwrap(m: TriMesh, o: UnwrapOptions): Unwrapped {
  const nt = m.tris.length / 3;
  const nv = m.pos.length / 3;
  const P = (i: number): V3 => [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]];
  let label = new Int32Array(nt);
  for (let t = 0; t < nt; t++) {
    const a = P(m.tris[t * 3]);
    const b = P(m.tris[t * 3 + 1]);
    const c = P(m.tris[t * 3 + 2]);
    const n = cross3(sub3(b, a), sub3(c, a));
    const l = len3(n) || 1;
    label[t] = o.chartOf([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3], [n[0] / l, n[1] / l, n[2] / l]);
  }
  const adj = faceAdjacency(m);
  // Majority filter so the cuts run clean.
  for (let pass = 0; pass < 6; pass++) {
    const next = label.slice();
    for (let t = 0; t < nt; t++) {
      const ns = [adj[t * 3], adj[t * 3 + 1], adj[t * 3 + 2]].filter((u) => u >= 0).map((u) => label[u]);
      for (const l of ns) if (l !== label[t] && ns.filter((k) => k === l).length >= 2) next[t] = l;
    }
    label = next;
  }
  // Islands: a piece that is not the largest of its chart joins the chart it borders most.
  for (let pass = 0; pass < 4; pass++) {
    const comp = new Int32Array(nt).fill(-1);
    const sizes: number[] = [];
    const members: number[][] = [];
    for (let t = 0; t < nt; t++) {
      if (comp[t] >= 0) continue;
      const id = sizes.length;
      const list = [t];
      comp[t] = id;
      for (let k = 0; k < list.length; k++) {
        const f = list[k];
        for (let e = 0; e < 3; e++) {
          const u = adj[f * 3 + e];
          if (u >= 0 && comp[u] < 0 && label[u] === label[t]) {
            comp[u] = id;
            list.push(u);
          }
        }
      }
      sizes.push(list.length);
      members.push(list);
    }
    const best = new Map<number, number>();
    sizes.forEach((s, i) => {
      const l = label[members[i][0]];
      const b = best.get(l);
      if (b === undefined || s > sizes[b]) best.set(l, i);
    });
    let changed = 0;
    members.forEach((list, i) => {
      const l = label[list[0]];
      if (best.get(l) === i) return;
      const votes = new Map<number, number>();
      for (const f of list)
        for (let e = 0; e < 3; e++) {
          const u = adj[f * 3 + e];
          if (u >= 0 && label[u] !== l) votes.set(label[u], (votes.get(label[u]) ?? 0) + 1);
        }
      let to = l;
      let most = 0;
      for (const [k, v] of votes)
        if (v > most) {
          most = v;
          to = k;
        }
      for (const f of list) label[f] = to;
      changed++;
    });
    if (!changed) break;
  }

  // Charts in order, each with its own copy of the vertices it uses.
  const ids = [...new Set(label)].sort((a, b) => a - b);
  const index = new Map(ids.map((l, i) => [l, i]));
  const copy = new Map<number, number>();
  const source: number[] = [];
  const chart: number[] = [];
  const tris = new Uint32Array(nt * 3);
  for (let t = 0; t < nt; t++)
    for (let c = 0; c < 3; c++) {
      const v = m.tris[t * 3 + c];
      const ch = index.get(label[t])!;
      const key = ch * nv + v;
      let i = copy.get(key);
      if (i === undefined) {
        i = source.length;
        copy.set(key, i);
        source.push(v);
        chart.push(ch);
      }
      tris[t * 3 + c] = i;
    }
  const n = source.length;
  const pos = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) pos[i * 3 + c] = m.pos[source[i] * 3 + c];
  const uv = new Float64Array(n * 2);
  const vertsOf: number[][] = ids.map(() => []);
  for (let i = 0; i < n; i++) vertsOf[chart[i]].push(i);
  const facesOf: number[][] = ids.map(() => []);
  for (let t = 0; t < nt; t++) facesOf[index.get(label[t])!].push(t);

  // Flatten, turn upright and scale each chart to mm.
  const boxes: { w: number; h: number; x: number; y: number }[] = [];
  ids.forEach((l, ch) => {
    const verts = vertsOf[ch];
    const faces = facesOf[ch];
    const along = o.along(l);
    lscm(pos, tris, verts, faces, uv, along);
    let su = 0;
    let sv = 0;
    let flip = 0;
    let area = 0;
    let uvArea = 0;
    for (const t of faces) {
      const [a, b, c] = [tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]];
      const e1 = sub3(P3(pos, b), P3(pos, a));
      const e2 = sub3(P3(pos, c), P3(pos, a));
      const du1 = uv[b * 2] - uv[a * 2];
      const dv1 = uv[b * 2 + 1] - uv[a * 2 + 1];
      const du2 = uv[c * 2] - uv[a * 2];
      const dv2 = uv[c * 2 + 1] - uv[a * 2 + 1];
      const det = du1 * dv2 - du2 * dv1;
      flip += det;
      area += len3(cross3(e1, e2)) / 2;
      uvArea += Math.abs(det) / 2;
      // Direction of `along` in the chart: dP/du and dP/dv projected on it.
      const inv = det === 0 ? 0 : 1 / det;
      const w = Math.abs(det);
      for (let k = 0; k < 3; k++) {
        su += (e1[k] * dv2 - e2[k] * dv1) * inv * along[k] * w;
        sv += (e2[k] * du1 - e1[k] * du2) * inv * along[k] * w;
      }
    }
    const mirror = flip < 0 ? -1 : 1;
    if (mirror < 0) su = -su;
    const ang = Math.atan2(su, sv);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const k = Math.sqrt(area / (uvArea || 1));
    let box = [Infinity, -Infinity, Infinity, -Infinity];
    for (const i of verts) {
      const u0 = uv[i * 2] * mirror;
      const v0 = uv[i * 2 + 1];
      const u1 = (u0 * ca - v0 * sa) * k;
      const v1 = (u0 * sa + v0 * ca) * k;
      uv[i * 2] = u1;
      uv[i * 2 + 1] = v1;
      box = [Math.min(box[0], u1), Math.max(box[1], u1), Math.min(box[2], v1), Math.max(box[3], v1)];
    }
    for (const i of verts) {
      uv[i * 2] -= box[0];
      uv[i * 2 + 1] -= box[2];
    }
    boxes.push({ w: box[1] - box[0], h: box[3] - box[2], x: 0, y: 0 });
  });

  if (o.reserve) boxes.push({ w: o.reserve[0], h: o.reserve[1], x: 0, y: 0 });
  // Largest scale at which every chart fits the square.
  const margin = o.margin ?? 0.008;
  let lo = 0;
  let hi = 1;
  while (pack(boxes, hi, margin)) hi *= 2;
  for (let it = 0; it < 30; it++) {
    const mid = (lo + hi) / 2;
    if (pack(boxes, mid, margin)) lo = mid;
    else hi = mid;
  }
  pack(boxes, lo, margin);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const b = boxes[chart[i]];
    out[i * 2] = b.x + uv[i * 2] * lo;
    out[i * 2 + 1] = b.y + uv[i * 2 + 1] * lo;
  }
  const r = o.reserve ? boxes[boxes.length - 1] : undefined;
  return {
    pos,
    tris,
    uv: out,
    source: Uint32Array.from(source),
    chart: Uint8Array.from(chart),
    density: (size) => size * lo,
    reserved: r && [r.x, r.y, r.w * lo, r.h * lo],
  };
}

/** Skyline packing of mm boxes at `scale` into the unit square; writes `x`, `y` and returns whether all fit. */
function pack(boxes: { w: number; h: number; x: number; y: number }[], scale: number, gap: number): boolean {
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[b].h - boxes[a].h || boxes[b].w - boxes[a].w);
  let sky: { x: number; w: number; y: number }[] = [{ x: gap, w: 1 - gap, y: gap }];
  for (const i of order) {
    const w = boxes[i].w * scale + gap;
    const h = boxes[i].h * scale + gap;
    let bestY = Infinity;
    let bestX = 0;
    let bestK = -1;
    for (let k = 0; k < sky.length; k++) {
      const x = sky[k].x;
      if (x + w > 1 + 1e-9) break;
      let y = 0;
      for (let j = k; j < sky.length && sky[j].x < x + w - 1e-12; j++) y = Math.max(y, sky[j].y);
      if (y + h <= 1 + 1e-9 && y < bestY) {
        bestY = y;
        bestX = x;
        bestK = k;
      }
    }
    if (bestK < 0) return false;
    boxes[i].x = bestX;
    boxes[i].y = bestY;
    const next: typeof sky = [];
    for (const s of sky) {
      const e = s.x + s.w;
      if (e <= bestX + 1e-12 || s.x >= bestX + w - 1e-12) next.push(s);
      else {
        if (s.x < bestX) next.push({ x: s.x, w: bestX - s.x, y: s.y });
        if (e > bestX + w) next.push({ x: bestX + w, w: e - bestX - w, y: s.y });
      }
    }
    next.push({ x: bestX, w, y: bestY + h });
    next.sort((a, b) => a.x - b.x);
    sky = [];
    for (const s of next) {
      const last = sky[sky.length - 1];
      if (last && Math.abs(last.y - s.y) < 1e-12 && Math.abs(last.x + last.w - s.x) < 1e-12) last.w += s.w;
      else sky.push({ ...s });
    }
  }
  return true;
}

const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len3 = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const P3 = (p: Float64Array, i: number): V3 => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];

/** For each triangle edge (`t * 3 + k`, from corner k to k + 1), the triangle across it or -1. */
export function faceAdjacency(m: { tris: Uint32Array }): Int32Array {
  const nt = m.tris.length / 3;
  const adj = new Int32Array(nt * 3).fill(-1);
  const edges = new Map<number, number>();
  const key = (a: number, b: number) => a * 4194304 + b;
  for (let t = 0; t < nt; t++)
    for (let k = 0; k < 3; k++) {
      const a = m.tris[t * 3 + k];
      const b = m.tris[t * 3 + ((k + 1) % 3)];
      const other = edges.get(key(b, a));
      if (other !== undefined) {
        adj[t * 3 + k] = Math.floor(other / 3);
        adj[other] = t;
        edges.delete(key(b, a));
      } else edges.set(key(a, b), t * 3 + k);
    }
  return adj;
}

/**
 * Least-squares conformal map (Lévy et al. 2002) of one chart: two real equations per triangle,
 * two far-apart vertices pinned, solved by conjugate gradients on the normal equations from a
 * planar projection. Writes `uv` for `verts`.
 */
function lscm(pos: Float64Array, tris: Uint32Array, verts: number[], faces: number[], uv: Float64Array, along: V3): void {
  const local = new Map<number, number>();
  verts.forEach((v, i) => local.set(v, i));
  const n = verts.length;
  // Planar start: along the hand and across it (a direction perpendicular to `along`).
  const ref: V3 = Math.abs(along[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const ax = cross3(along, ref);
  const lx = len3(ax);
  const across: V3 = [ax[0] / lx, ax[1] / lx, ax[2] / lx];
  const x = new Float64Array(n * 2);
  let lo = 0;
  let hi = 0;
  verts.forEach((v, i) => {
    const p = P3(pos, v);
    x[i * 2] = p[0] * across[0] + p[1] * across[1] + p[2] * across[2];
    x[i * 2 + 1] = p[0] * along[0] + p[1] * along[1] + p[2] * along[2];
    if (x[i * 2 + 1] < x[lo * 2 + 1]) lo = i;
    if (x[i * 2 + 1] > x[hi * 2 + 1]) hi = i;
  });
  // Normal equations, assembled per row.
  const rows: Map<number, number>[] = Array.from({ length: n * 2 }, () => new Map());
  const add = (r: number, c: number, val: number) => rows[r].set(c, (rows[r].get(c) ?? 0) + val);
  for (const t of faces) {
    const ids = [local.get(tris[t * 3])!, local.get(tris[t * 3 + 1])!, local.get(tris[t * 3 + 2])!];
    const p = [P3(pos, tris[t * 3]), P3(pos, tris[t * 3 + 1]), P3(pos, tris[t * 3 + 2])];
    // The triangle in its own plane.
    const e1 = sub3(p[1], p[0]);
    const e2 = sub3(p[2], p[0]);
    const l1 = len3(e1);
    if (l1 === 0) continue;
    const ux: V3 = [e1[0] / l1, e1[1] / l1, e1[2] / l1];
    const nn = cross3(e1, e2);
    const ln = len3(nn);
    if (ln === 0) continue;
    const uy = cross3([nn[0] / ln, nn[1] / ln, nn[2] / ln], ux);
    const q = [
      [0, 0],
      [l1, 0],
      [e2[0] * ux[0] + e2[1] * ux[1] + e2[2] * ux[2], e2[0] * uy[0] + e2[1] * uy[1] + e2[2] * uy[2]],
    ];
    const s = 1 / Math.sqrt(ln);
    const a = [0, 0, 0];
    const b = [0, 0, 0];
    for (let j = 0; j < 3; j++) {
      const k1 = (j + 1) % 3;
      const k2 = (j + 2) % 3;
      a[j] = (q[k2][0] - q[k1][0]) * s;
      b[j] = (q[k2][1] - q[k1][1]) * s;
    }
    // Rows: sum(a u - b v) and sum(b u + a v).
    const r1: [number, number][] = [];
    const r2: [number, number][] = [];
    for (let j = 0; j < 3; j++) {
      r1.push([ids[j] * 2, a[j]], [ids[j] * 2 + 1, -b[j]]);
      r2.push([ids[j] * 2, b[j]], [ids[j] * 2 + 1, a[j]]);
    }
    for (const r of [r1, r2]) for (const [i, vi] of r) for (const [j, vj] of r) add(i, j, vi * vj);
  }
  const pinned = new Uint8Array(n * 2);
  pinned[lo * 2] = pinned[lo * 2 + 1] = pinned[hi * 2] = pinned[hi * 2 + 1] = 1;
  // CSR without the pinned rows and columns (their known values move to the right-hand side).
  const ptr = new Int32Array(n * 2 + 1);
  const cols: number[] = [];
  const vals: number[] = [];
  const rhs = new Float64Array(n * 2);
  const diag = new Float64Array(n * 2).fill(1);
  for (let r = 0; r < n * 2; r++) {
    if (!pinned[r])
      for (const [c, v] of rows[r]) {
        if (pinned[c]) rhs[r] -= v * x[c];
        else {
          cols.push(c);
          vals.push(v);
          if (c === r) diag[r] = v;
        }
      }
    ptr[r + 1] = cols.length;
  }
  const C = Int32Array.from(cols);
  const Vv = Float64Array.from(vals);
  const mul = (src: Float64Array, dst: Float64Array) => {
    for (let r = 0; r < n * 2; r++) {
      if (pinned[r]) {
        dst[r] = 0;
        continue;
      }
      let s = 0;
      for (let k = ptr[r]; k < ptr[r + 1]; k++) s += Vv[k] * src[C[k]];
      dst[r] = s;
    }
  };
  // Preconditioned conjugate gradients on the free unknowns.
  const sol = x.slice();
  const free = (arr: Float64Array) => {
    for (let r = 0; r < n * 2; r++) if (pinned[r]) arr[r] = 0;
  };
  const xs = sol.slice();
  free(xs);
  const r = new Float64Array(n * 2);
  const Ap = new Float64Array(n * 2);
  mul(xs, Ap);
  for (let i = 0; i < n * 2; i++) r[i] = pinned[i] ? 0 : rhs[i] - Ap[i];
  const z = new Float64Array(n * 2);
  for (let i = 0; i < n * 2; i++) z[i] = r[i] / diag[i];
  const p = z.slice();
  let rz = dot(r, z);
  const r0 = Math.sqrt(dot(r, r)) || 1;
  for (let it = 0; it < 6000; it++) {
    mul(p, Ap);
    const pAp = dot(p, Ap);
    if (pAp <= 0) break;
    const alpha = rz / pAp;
    for (let i = 0; i < n * 2; i++) {
      xs[i] += alpha * p[i];
      r[i] -= alpha * Ap[i];
    }
    if (Math.sqrt(dot(r, r)) < r0 * 1e-7) break;
    for (let i = 0; i < n * 2; i++) z[i] = r[i] / diag[i];
    const rz2 = dot(r, z);
    const beta = rz2 / rz;
    rz = rz2;
    for (let i = 0; i < n * 2; i++) p[i] = z[i] + beta * p[i];
  }
  verts.forEach((v, i) => {
    uv[v * 2] = pinned[i * 2] ? x[i * 2] : xs[i * 2];
    uv[v * 2 + 1] = pinned[i * 2 + 1] ? x[i * 2 + 1] : xs[i * 2 + 1];
  });
}

function dot(a: Float64Array, b: Float64Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
