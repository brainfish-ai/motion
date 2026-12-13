// Turning the hand's distance field into an even, dense triangle mesh: surface nets on a fine grid
// (evaluated only in blocks near the surface), every vertex pulled onto the zero level, then
// quadric-error decimation down to a triangle budget (spending more triangles where `importance`
// says, the nails and fingertips) and a few rounds of tangential relaxation to even out the triangles.

/** Signed distance in mm from a point in mm. */
export type FieldMm = (x: number, y: number, z: number) => number;

export interface TriMesh {
  /** Vertex positions, mm. */
  pos: Float64Array;
  tris: Uint32Array;
}

export interface NetsOptions {
  min: [number, number, number];
  max: [number, number, number];
  /** Cell size, mm. */
  cell: number;
}

const BLOCK = 8;

/** Surface nets over `f`, with every vertex projected onto the surface. */
export function surfaceNetsMm(f: FieldMm, o: NetsOptions): TriMesh {
  const h = o.cell;
  const nx = Math.ceil((o.max[0] - o.min[0]) / h) + 1;
  const ny = Math.ceil((o.max[1] - o.min[1]) / h) + 1;
  const nz = Math.ceil((o.max[2] - o.min[2]) / h) + 1;
  const [x0, y0, z0] = o.min;
  const field = new Float32Array(nx * ny * nz).fill(1e3);
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  // Blocks whose corner values say the surface may pass through them get every point evaluated.
  const reach = BLOCK * h * Math.sqrt(3) * 0.75 + 1.5;
  for (let bk = 0; bk < nz - 1; bk += BLOCK)
    for (let bj = 0; bj < ny - 1; bj += BLOCK)
      for (let bi = 0; bi < nx - 1; bi += BLOCK) {
        const cx = x0 + (bi + BLOCK / 2) * h;
        const cy = y0 + (bj + BLOCK / 2) * h;
        const cz = z0 + (bk + BLOCK / 2) * h;
        const dc = f(cx, cy, cz);
        if (Math.abs(dc) > reach) {
          // Inside or outside throughout: keep the sign so cells don't flip.
          if (dc < 0)
            for (let k = bk; k <= Math.min(bk + BLOCK, nz - 1); k++)
              for (let j = bj; j <= Math.min(bj + BLOCK, ny - 1); j++)
                for (let i = bi; i <= Math.min(bi + BLOCK, nx - 1); i++) if (field[at(i, j, k)] === 1e3) field[at(i, j, k)] = -1e3;
          continue;
        }
        for (let k = bk; k <= Math.min(bk + BLOCK, nz - 1); k++)
          for (let j = bj; j <= Math.min(bj + BLOCK, ny - 1); j++)
            for (let i = bi; i <= Math.min(bi + BLOCK, nx - 1); i++) {
              const id = at(i, j, k);
              if (field[id] === 1e3 || field[id] === -1e3) field[id] = f(x0 + i * h, y0 + j * h, z0 + k * h);
            }
      }

  const vid = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cellAt = (i: number, j: number, k: number) => i + (nx - 1) * (j + (ny - 1) * k);
  const pos: number[] = [];
  const corner = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [1, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [0, 1, 1],
    [1, 1, 1],
  ];
  const edges = [
    [0, 1],
    [2, 3],
    [4, 5],
    [6, 7],
    [0, 2],
    [1, 3],
    [4, 6],
    [5, 7],
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
  ];
  const edgeOf = new Int8Array(64).fill(-1);
  edges.forEach(([a, b], e) => {
    edgeOf[a * 8 + b] = e;
    edgeOf[b * 8 + a] = e;
  });
  const faces = [
    [0, 2, 6, 4],
    [1, 3, 7, 5],
    [0, 1, 5, 4],
    [2, 3, 7, 6],
    [0, 1, 3, 2],
    [4, 5, 7, 6],
  ];
  // A cell can hold more than one piece of surface. One vertex per piece keeps the mesh manifold
  // where two sheets pass through a cell; a face with all four sides crossed is split by its
  // bilinear saddle, which both cells sharing it see alike.
  const comp = new Uint32Array((nx - 1) * (ny - 1) * (nz - 1));
  const parent = new Int8Array(12);
  const find = (e: number): number => (parent[e] === e ? e : (parent[e] = find(parent[e])));
  const join = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };
  const label = new Int8Array(12);
  const acc = new Float64Array(16);
  const v = new Float64Array(8);
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          v[c] = field[at(i + corner[c][0], j + corner[c][1], k + corner[c][2])];
          if (v[c] < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        for (let e = 0; e < 12; e++) parent[e] = e;
        for (const f of faces) {
          const cut: number[] = [];
          for (let s = 0; s < 4; s++) {
            const a = f[s];
            const b = f[(s + 1) % 4];
            if (v[a] < 0 !== v[b] < 0) cut.push(edgeOf[a * 8 + b]);
          }
          if (cut.length === 2) join(cut[0], cut[1]);
          else if (cut.length === 4) {
            const [p0, p1, p2, p3] = f.map((c) => v[c]);
            const saddle = (p0 * p2 - p1 * p3) / (p0 + p2 - p1 - p3);
            // Corners 0 and 2 joined through the face leave 1 and 3 cut off, each by its own two sides.
            if (saddle < 0 === p0 < 0) {
              join(cut[0], cut[1]);
              join(cut[2], cut[3]);
            } else {
              join(cut[1], cut[2]);
              join(cut[3], cut[0]);
            }
          }
        }
        label.fill(-1);
        acc.fill(0);
        let pieces = 0;
        let code = 0;
        for (let e = 0; e < 12; e++) {
          const [a, b] = edges[e];
          if (v[a] < 0 === v[b] < 0) continue;
          const r = find(e);
          if (label[r] < 0) label[r] = pieces++;
          const p = label[r];
          code |= p << (2 * e);
          const t = v[a] / (v[a] - v[b]);
          acc[p * 4] += corner[a][0] + (corner[b][0] - corner[a][0]) * t;
          acc[p * 4 + 1] += corner[a][1] + (corner[b][1] - corner[a][1]) * t;
          acc[p * 4 + 2] += corner[a][2] + (corner[b][2] - corner[a][2]) * t;
          acc[p * 4 + 3]++;
        }
        const cell = cellAt(i, j, k);
        vid[cell] = pos.length / 3;
        comp[cell] = code;
        for (let p = 0; p < pieces; p++) {
          const n = acc[p * 4 + 3];
          pos.push(x0 + (i + acc[p * 4] / n) * h, y0 + (j + acc[p * 4 + 1] / n) * h, z0 + (k + acc[p * 4 + 2] / n) * h);
        }
      }
  // The vertex of the piece of a cell that the grid edge `e` (local index) crosses.
  const vert = (i: number, j: number, k: number, e: number) => {
    const c = cellAt(i, j, k);
    return vid[c] < 0 ? -1 : vid[c] + ((comp[c] >> (2 * e)) & 3);
  };

  const tris: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) [b, d] = [d, b];
    // Split along the shorter diagonal.
    const dac = dist2(pos, a, c);
    const dbd = dist2(pos, b, d);
    if (dac < dbd) tris.push(a, b, c, a, c, d);
    else tris.push(a, b, d, b, c, d);
  };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const s = field[at(i, j, k)] < 0;
        if (i < nx - 1 && s !== field[at(i + 1, j, k)] < 0) quad(vert(i, j - 1, k - 1, 3), vert(i, j, k - 1, 2), vert(i, j, k, 0), vert(i, j - 1, k, 1), !s);
        if (j < ny - 1 && s !== field[at(i, j + 1, k)] < 0) quad(vert(i - 1, j, k - 1, 7), vert(i - 1, j, k, 5), vert(i, j, k, 4), vert(i, j, k - 1, 6), !s);
        if (k < nz - 1 && s !== field[at(i, j, k + 1)] < 0) quad(vert(i - 1, j - 1, k, 11), vert(i, j - 1, k, 10), vert(i, j, k, 8), vert(i - 1, j, k, 9), !s);
      }
  const out = { pos: Float64Array.from(pos), tris: Uint32Array.from(tris) };
  project(f, out.pos, 3);
  return out;
}

const dist2 = (p: ArrayLike<number>, a: number, b: number) => (p[a * 3] - p[b * 3]) ** 2 + (p[a * 3 + 1] - p[b * 3 + 1]) ** 2 + (p[a * 3 + 2] - p[b * 3 + 2]) ** 2;

/** Field gradient by central differences (unnormalised), into `g`. */
export function gradient(f: FieldMm, x: number, y: number, z: number, g: Float64Array | number[], e = 0.04): void {
  g[0] = (f(x + e, y, z) - f(x - e, y, z)) / (2 * e);
  g[1] = (f(x, y + e, z) - f(x, y - e, z)) / (2 * e);
  g[2] = (f(x, y, z + e) - f(x, y, z - e)) / (2 * e);
}

/** Pull points onto the zero level with Newton steps along the gradient. */
export function project(f: FieldMm, pos: Float64Array, steps = 2): void {
  const g = new Float64Array(3);
  for (let i = 0; i < pos.length; i += 3) {
    for (let s = 0; s < steps; s++) {
      const d = f(pos[i], pos[i + 1], pos[i + 2]);
      if (Math.abs(d) < 1e-4) break;
      gradient(f, pos[i], pos[i + 1], pos[i + 2], g);
      const gg = g[0] * g[0] + g[1] * g[1] + g[2] * g[2];
      if (gg < 1e-8) break;
      const k = Math.max(-0.5, Math.min(0.5, d / gg));
      pos[i] -= g[0] * k;
      pos[i + 1] -= g[1] * k;
      pos[i + 2] -= g[2] * k;
    }
  }
}

/** Unit normals from the field's gradient. */
export function fieldNormals(f: FieldMm, pos: Float64Array): Float32Array {
  const n = new Float32Array(pos.length);
  const g = new Float64Array(3);
  for (let i = 0; i < pos.length; i += 3) {
    gradient(f, pos[i], pos[i + 1], pos[i + 2], g, 0.12);
    const l = Math.hypot(g[0], g[1], g[2]) || 1;
    n[i] = g[0] / l;
    n[i + 1] = g[1] / l;
    n[i + 2] = g[2] / l;
  }
  return n;
}

class Heap {
  cost: number[] = [];
  a: number[] = [];
  b: number[] = [];
  stamp: number[] = [];
  get size(): number {
    return this.cost.length;
  }
  push(c: number, a: number, b: number, s: number): void {
    this.cost.push(c);
    this.a.push(a);
    this.b.push(b);
    this.stamp.push(s);
    let i = this.cost.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.cost[p] <= this.cost[i]) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop(): [number, number, number, number] {
    const top: [number, number, number, number] = [this.cost[0], this.a[0], this.b[0], this.stamp[0]];
    const last = this.cost.length - 1;
    this.swap(0, last);
    this.cost.pop();
    this.a.pop();
    this.b.pop();
    this.stamp.pop();
    let i = 0;
    const n = this.cost.length;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let m = i;
      if (l < n && this.cost[l] < this.cost[m]) m = l;
      if (r < n && this.cost[r] < this.cost[m]) m = r;
      if (m === i) break;
      this.swap(i, m);
      i = m;
    }
    return top;
  }
  private swap(i: number, j: number): void {
    [this.cost[i], this.cost[j]] = [this.cost[j], this.cost[i]];
    [this.a[i], this.a[j]] = [this.a[j], this.a[i]];
    [this.b[i], this.b[j]] = [this.b[j], this.b[i]];
    [this.stamp[i], this.stamp[j]] = [this.stamp[j], this.stamp[i]];
  }
}

export interface DecimateOptions {
  /** Triangles to keep. */
  target: number;
  /** Error multiplier at a point (mm): above 1 keeps more triangles there. */
  importance?: (x: number, y: number, z: number) => number;
  /** Keeps a collapsed vertex on the surface. */
  field?: FieldMm;
  /** Longest edge a collapse may make, mm. */
  maxEdge?: number;
}

/** Quadric-error edge collapse (Garland and Heckbert) on a closed triangle mesh. */
export function decimate(m: TriMesh, o: DecimateOptions): TriMesh {
  const nv = m.pos.length / 3;
  const pos = Float64Array.from(m.pos);
  const tris = Int32Array.from(m.tris);
  const nt = tris.length / 3;
  const alive = new Uint8Array(nt).fill(1);
  const vfaces: number[][] = Array.from({ length: nv }, () => []);
  for (let t = 0; t < nt; t++) for (let c = 0; c < 3; c++) vfaces[tris[t * 3 + c]].push(t);
  const Q = new Float64Array(nv * 10);
  const imp = new Float64Array(nv).fill(1);
  if (o.importance) for (let v = 0; v < nv; v++) imp[v] = o.importance(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
  const fn = new Float64Array(3);
  const faceNormal = (t: number, out: Float64Array, pa = -1, pnew?: number[]): number => {
    const ia = tris[t * 3];
    const ib = tris[t * 3 + 1];
    const ic = tris[t * 3 + 2];
    const P = (i: number, c: number) => (i === pa && pnew ? pnew[c] : pos[i * 3 + c]);
    const ux = P(ib, 0) - P(ia, 0);
    const uy = P(ib, 1) - P(ia, 1);
    const uz = P(ib, 2) - P(ia, 2);
    const vx = P(ic, 0) - P(ia, 0);
    const vy = P(ic, 1) - P(ia, 1);
    const vz = P(ic, 2) - P(ia, 2);
    out[0] = uy * vz - uz * vy;
    out[1] = uz * vx - ux * vz;
    out[2] = ux * vy - uy * vx;
    const l = Math.hypot(out[0], out[1], out[2]);
    if (l > 0) {
      out[0] /= l;
      out[1] /= l;
      out[2] /= l;
    }
    return l / 2;
  };
  for (let t = 0; t < nt; t++) {
    const area = faceNormal(t, fn);
    const [a, b, c] = fn;
    const d = -(a * pos[tris[t * 3] * 3] + b * pos[tris[t * 3] * 3 + 1] + c * pos[tris[t * 3] * 3 + 2]);
    const q = [a * a, a * b, a * c, a * d, b * b, b * c, b * d, c * c, c * d, d * d];
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k];
      for (let i = 0; i < 10; i++) Q[v * 10 + i] += q[i] * area;
    }
  }
  const stamp = new Uint32Array(nv);
  const merged = new Int32Array(nv).fill(-1);
  const qerr = (q: Float64Array, x: number, y: number, z: number) =>
    q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9];
  const qs = new Float64Array(10);
  const g = new Float64Array(3);
  const place = (a: number, b: number): [number, number, number, number] => {
    for (let i = 0; i < 10; i++) qs[i] = Q[a * 10 + i] + Q[b * 10 + i];
    const [q0, q1, q2, q3, q4, q5, q6, q7, q8] = qs;
    const det = q0 * (q4 * q7 - q5 * q5) - q1 * (q1 * q7 - q5 * q2) + q2 * (q1 * q5 - q4 * q2);
    let x: number;
    let y: number;
    let z: number;
    const mx = (pos[a * 3] + pos[b * 3]) / 2;
    const my = (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2;
    const mz = (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2;
    const scale = q0 + q4 + q7;
    if (Math.abs(det) > 1e-9 * scale * scale * scale) {
      x = -(q3 * (q4 * q7 - q5 * q5) - q1 * (q6 * q7 - q5 * q8) + q2 * (q6 * q5 - q4 * q8)) / det;
      y = -(q0 * (q6 * q7 - q8 * q5) - q3 * (q1 * q7 - q5 * q2) + q2 * (q1 * q8 - q6 * q2)) / det;
      z = -(q0 * (q4 * q8 - q5 * q6) - q1 * (q1 * q8 - q6 * q2) + q3 * (q1 * q5 - q4 * q2)) / det;
      // Stay near the edge: an optimum far from it is a near-singular quadric, not a better point.
      const r2 = dist2(pos, a, b);
      if ((x - mx) ** 2 + (y - my) ** 2 + (z - mz) ** 2 > r2 * 1.5) {
        x = mx;
        y = my;
        z = mz;
      }
    } else {
      x = mx;
      y = my;
      z = mz;
    }
    if (o.field) {
      for (let s = 0; s < 2; s++) {
        const d = o.field(x, y, z);
        gradient(o.field, x, y, z, g);
        const gg = g[0] * g[0] + g[1] * g[1] + g[2] * g[2] || 1;
        x -= (g[0] * d) / gg;
        y -= (g[1] * d) / gg;
        z -= (g[2] * d) / gg;
      }
    }
    const e = Math.max(0, qerr(qs, x, y, z)) * Math.max(imp[a], imp[b]);
    return [x, y, z, e];
  };
  const heap = new Heap();
  const pushEdges = (v: number) => {
    const seen = new Set<number>();
    for (const t of vfaces[v]) {
      if (!alive[t]) continue;
      for (let c = 0; c < 3; c++) {
        const u = tris[t * 3 + c];
        if (u === v || seen.has(u)) continue;
        seen.add(u);
        const [, , , e] = place(v, u);
        heap.push(e, v, u, stamp[v] + stamp[u] * 65536);
      }
    }
  };
  for (let t = 0; t < nt; t++)
    for (let c = 0; c < 3; c++) {
      const a = tris[t * 3 + c];
      const b = tris[t * 3 + ((c + 1) % 3)];
      if (a < b) heap.push(place(a, b)[3], a, b, 0);
    }
  let faces = nt;
  const maxEdge2 = (o.maxEdge ?? Infinity) ** 2;
  const n0 = new Float64Array(3);
  const n1 = new Float64Array(3);
  const neighbours = (v: number, out: Set<number>) => {
    out.clear();
    for (const t of vfaces[v]) if (alive[t]) for (let c = 0; c < 3; c++) if (tris[t * 3 + c] !== v) out.add(tris[t * 3 + c]);
  };
  const na = new Set<number>();
  const nb = new Set<number>();
  while (faces > o.target && heap.size) {
    const [, a, b, s] = heap.pop();
    if (merged[a] >= 0 || merged[b] >= 0 || s !== stamp[a] + stamp[b] * 65536) continue;
    neighbours(a, na);
    neighbours(b, nb);
    if (!na.has(b)) continue;
    let shared = 0;
    for (const x of na) if (nb.has(x)) shared++;
    if (shared !== 2) continue;
    const [x, y, z] = place(a, b);
    const p = [x, y, z];
    let ok = true;
    for (const v of [a, b]) {
      for (const t of vfaces[v]) {
        if (!alive[t]) continue;
        const has = (tris[t * 3] === a || tris[t * 3 + 1] === a || tris[t * 3 + 2] === a) && (tris[t * 3] === b || tris[t * 3 + 1] === b || tris[t * 3 + 2] === b);
        if (has) continue;
        faceNormal(t, n0);
        const area = faceNormal(t, n1, v, p);
        if (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2] < 0.3 || area < 1e-6) {
          ok = false;
          break;
        }
        for (let c = 0; c < 3; c++) {
          const u = tris[t * 3 + c];
          if (u === v) continue;
          if ((pos[u * 3] - x) ** 2 + (pos[u * 3 + 1] - y) ** 2 + (pos[u * 3 + 2] - z) ** 2 > maxEdge2) ok = false;
        }
        if (!ok) break;
      }
      if (!ok) break;
    }
    if (!ok) continue;
    pos[a * 3] = x;
    pos[a * 3 + 1] = y;
    pos[a * 3 + 2] = z;
    for (let i = 0; i < 10; i++) Q[a * 10 + i] += Q[b * 10 + i];
    imp[a] = Math.max(imp[a], imp[b]);
    merged[b] = a;
    for (const t of vfaces[b]) {
      if (!alive[t]) continue;
      let hasA = false;
      for (let c = 0; c < 3; c++) if (tris[t * 3 + c] === a) hasA = true;
      if (hasA) {
        alive[t] = 0;
        faces--;
        continue;
      }
      for (let c = 0; c < 3; c++) if (tris[t * 3 + c] === b) tris[t * 3 + c] = a;
      vfaces[a].push(t);
    }
    vfaces[a] = vfaces[a].filter((t) => alive[t]);
    vfaces[b] = [];
    stamp[a]++;
    pushEdges(a);
  }
  // Compact.
  const remap = new Int32Array(nv).fill(-1);
  const outPos: number[] = [];
  const outTris: number[] = [];
  for (let t = 0; t < nt; t++) {
    if (!alive[t]) continue;
    for (let c = 0; c < 3; c++) {
      const v = tris[t * 3 + c];
      if (remap[v] < 0) {
        remap[v] = outPos.length / 3;
        outPos.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
      }
      outTris.push(remap[v]);
    }
  }
  return { pos: Float64Array.from(outPos), tris: Uint32Array.from(outTris) };
}

/** Vertex neighbour lists. */
export function adjacency(m: TriMesh): Int32Array[] {
  const n = m.pos.length / 3;
  const sets: Set<number>[] = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < m.tris.length; t += 3)
    for (let c = 0; c < 3; c++) {
      const a = m.tris[t + c];
      const b = m.tris[t + ((c + 1) % 3)];
      sets[a].add(b);
      sets[b].add(a);
    }
  return sets.map((s) => Int32Array.from(s));
}

/** Even out triangle sizes: move each vertex toward its neighbours within its tangent plane, then back onto the surface. */
export function relax(m: TriMesh, f: FieldMm, iterations = 3, amount = 0.5): void {
  const adj = adjacency(m);
  const n = adj.length;
  const g = new Float64Array(3);
  const next = new Float64Array(m.pos.length);
  for (let it = 0; it < iterations; it++) {
    for (let v = 0; v < n; v++) {
      const px = m.pos[v * 3];
      const py = m.pos[v * 3 + 1];
      const pz = m.pos[v * 3 + 2];
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (const u of adj[v]) {
        cx += m.pos[u * 3];
        cy += m.pos[u * 3 + 1];
        cz += m.pos[u * 3 + 2];
      }
      const k = adj[v].length || 1;
      let dx = cx / k - px;
      let dy = cy / k - py;
      let dz = cz / k - pz;
      gradient(f, px, py, pz, g);
      const l = Math.hypot(g[0], g[1], g[2]) || 1;
      const d = (dx * g[0] + dy * g[1] + dz * g[2]) / l;
      dx -= (g[0] / l) * d;
      dy -= (g[1] / l) * d;
      dz -= (g[2] / l) * d;
      next[v * 3] = px + dx * amount;
      next[v * 3 + 1] = py + dy * amount;
      next[v * 3 + 2] = pz + dz * amount;
    }
    m.pos.set(next);
    project(f, m.pos, 2);
  }
}
