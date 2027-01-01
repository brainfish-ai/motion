// Merged procedural scatter mesh builder for pebbles, boulders, displaced sedimentary strata,
// branching coral, swaying kelp blades, contoured 3D fish, and mechanical fasteners.

import type { Mesh } from "@motion-sdk/scene/model";
import type { ScatterItem, ScatterShape, Vec3 } from "../engine/types";

interface Buffers {
  pos: number[];
  norm: number[];
  uv: number[];
  idx: number[];
}

function hash(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 0xffffffff;
}

function noise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const w = zf * zf * (3 - 2 * zf);
  const h = (dx: number, dy: number, dz: number) =>
    hash(Math.imul(xi + dx, 374761393) + Math.imul(yi + dy, 668265263) + Math.imul(zi + dz, 2147483647) + Math.imul(seed, 1274126177));
  const c000 = h(0, 0, 0);
  const c100 = h(1, 0, 0);
  const c010 = h(0, 1, 0);
  const c110 = h(1, 1, 0);
  const c001 = h(0, 0, 1);
  const c101 = h(1, 0, 1);
  const c011 = h(0, 1, 1);
  const c111 = h(1, 1, 1);
  const x00 = c000 + (c100 - c000) * u;
  const x10 = c010 + (c110 - c010) * u;
  const x01 = c001 + (c101 - c001) * u;
  const x11 = c011 + (c111 - c011) * u;
  const y0 = x00 + (x10 - x00) * v;
  const y1 = x01 + (x11 - x01) * v;
  return (y0 + (y1 - y0) * w) * 2 - 1;
}

function fbm3(x: number, y: number, z: number, seed: number): number {
  return (
    0.58 * noise3(x, y, z, seed) +
    0.28 * noise3(x * 2.07, y * 2.13, z * 2.01, seed + 17) +
    0.14 * noise3(x * 4.19, y * 4.03, z * 4.31, seed + 53)
  );
}

/** Euler XYZ degrees -> 3x3 rotation matrix (row-major). */
function rotMatrix(rx: number, ry: number, rz: number): number[] {
  const d = Math.PI / 180;
  const [cx, sx] = [Math.cos(rx * d), Math.sin(rx * d)];
  const [cy, sy] = [Math.cos(ry * d), Math.sin(ry * d)];
  const [cz, sz] = [Math.cos(rz * d), Math.sin(rz * d)];
  return [
    cy * cz,
    cz * sx * sy - cx * sz,
    cx * cz * sy + sx * sz,
    cy * sz,
    cx * cz + sx * sy * sz,
    cx * sy * sz - cz * sx,
    -sy,
    cy * sx,
    cx * cy,
  ];
}

function pushTransformed(
  out: Buffers,
  localPos: number[],
  localIdx: number[],
  localUv: number[],
  item: ScatterItem,
  recomputeFlatNormals = false,
) {
  const [tx, ty, tz, rx, ry, rz, sx, sy, sz] = item;
  const R = rotMatrix(rx, ry, rz);
  const base = out.pos.length / 3;
  const vCount = localPos.length / 3;
  const wPos = new Float32Array(vCount * 3);

  for (let i = 0; i < vCount; i++) {
    const px = localPos[i * 3] * sx;
    const py = localPos[i * 3 + 1] * sy;
    const pz = localPos[i * 3 + 2] * sz;
    wPos[i * 3] = R[0] * px + R[1] * py + R[2] * pz + tx;
    wPos[i * 3 + 1] = R[3] * px + R[4] * py + R[5] * pz + ty;
    wPos[i * 3 + 2] = R[6] * px + R[7] * py + R[8] * pz + tz;
  }

  const accN = new Float32Array(vCount * 3);
  for (let t = 0; t < localIdx.length; t += 3) {
    const a = localIdx[t];
    const b = localIdx[t + 1];
    const c = localIdx[t + 2];
    const e1x = wPos[b * 3] - wPos[a * 3];
    const e1y = wPos[b * 3 + 1] - wPos[a * 3 + 1];
    const e1z = wPos[b * 3 + 2] - wPos[a * 3 + 2];
    const e2x = wPos[c * 3] - wPos[a * 3];
    const e2y = wPos[c * 3 + 1] - wPos[a * 3 + 1];
    const e2z = wPos[c * 3 + 2] - wPos[a * 3 + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    if (recomputeFlatNormals) {
      const len = Math.hypot(nx, ny, nz) || 1;
      const fx = nx / len;
      const fy = ny / len;
      const fz = nz / len;
      const vb = out.pos.length / 3;
      for (const vi of [a, b, c]) {
        out.pos.push(wPos[vi * 3], wPos[vi * 3 + 1], wPos[vi * 3 + 2]);
        out.norm.push(fx, fy, fz);
        out.uv.push(localUv[vi * 2], localUv[vi * 2 + 1]);
      }
      out.idx.push(vb, vb + 1, vb + 2);
      continue;
    }
    accN[a * 3] += nx;
    accN[a * 3 + 1] += ny;
    accN[a * 3 + 2] += nz;
    accN[b * 3] += nx;
    accN[b * 3 + 1] += ny;
    accN[b * 3 + 2] += nz;
    accN[c * 3] += nx;
    accN[c * 3 + 1] += ny;
    accN[c * 3 + 2] += nz;
  }

  if (recomputeFlatNormals) return;

  for (let i = 0; i < vCount; i++) {
    out.pos.push(wPos[i * 3], wPos[i * 3 + 1], wPos[i * 3 + 2]);
    const nx = accN[i * 3];
    const ny = accN[i * 3 + 1];
    const nz = accN[i * 3 + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    out.norm.push(nx / len, ny / len, nz / len);
    out.uv.push(localUv[i * 2], localUv[i * 2 + 1]);
  }
  for (let t = 0; t < localIdx.length; t++) out.idx.push(base + localIdx[t]);
}

function buildSphereLike(
  rings: number,
  segs: number,
  displace: (dx: number, dy: number, dz: number) => Vec3,
): { pos: number[]; idx: number[]; uv: number[] } {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let r = 0; r <= rings; r++) {
    const v = r / rings;
    const phi = v * Math.PI;
    const sp = Math.sin(phi);
    const cp = Math.cos(phi);
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const th = u * Math.PI * 2;
      const dx = sp * Math.cos(th);
      const dy = cp;
      const dz = sp * Math.sin(th);
      const [x, y, z] = displace(dx, dy, dz);
      pos.push(x, y, z);
      uv.push(u, v);
    }
  }
  const cols = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * cols + s;
      const b = a + cols;
      if (r > 0) idx.push(a, a + 1, b);
      if (r < rings - 1) idx.push(a + 1, b + 1, b);
    }
  }
  return { pos, idx, uv };
}

function pebbleTemplate(seed: number) {
  return buildSphereLike(5, 8, (dx, dy, dz) => {
    const n = fbm3(dx * 1.4, dy * 1.4, dz * 1.4, seed);
    const flat = dy < 0 ? 0.55 : 0.78;
    const r = 0.5 * (1 + n * 0.28);
    return [dx * r, dy * r * flat, dz * r * (0.9 + (hash(seed + 3) - 0.5) * 0.2)];
  });
}

function rockTemplate(seed: number) {
  return buildSphereLike(8, 12, (dx, dy, dz) => {
    const n = fbm3(dx * 1.8, dy * 2.4, dz * 1.8, seed);
    const strata = Math.sin((dy * 3.8 + n * 0.7) * Math.PI) * 0.06;
    const flatten = dy < -0.2 ? 0.68 : 1.0;
    const r = 0.55 * (1 + n * 0.34 + strata);
    return [dx * r, (dy * r + 0.14) * flatten, dz * r];
  });
}

/** Tall displaced sedimentary canyon cliff / rock tower with stepped bedding planes. */
function strataTemplate(seed: number) {
  const rings = 14;
  const segs = 16;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let r = 0; r <= rings; r++) {
    const v = r / rings;
    // Slight inward taper towards the cap with flared talus skirt at base.
    const baseFlare = Math.max(0, 1 - v * 2.6) * 0.34;
    const capTaper = v > 0.88 ? 1 - ((v - 0.88) / 0.12) * 0.72 : 1.0 - v * 0.24;
    const layerPhase = v * (6.5 + hash(seed + 2) * 2.5);
    const shelf = Math.sin(layerPhase * Math.PI * 2) * 0.07 + Math.sin(layerPhase * Math.PI * 4) * 0.03;
    const radBase = (0.5 + baseFlare + shelf) * capTaper;
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const th = u * Math.PI * 2;
      const cx = Math.cos(th);
      const sz = Math.sin(th);
      const n = fbm3(cx * 1.6, v * 3.2, sz * 1.6, seed);
      const flute = Math.sin(th * 5 + n * 2.2) * 0.06;
      const rad = Math.max(0.03, radBase * (1 + n * 0.24 + flute));
      pos.push(cx * rad, v, sz * rad * (0.82 + hash(seed + 5) * 0.3));
      uv.push(u, v);
    }
  }
  const cols = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * cols + s;
      const b = a + cols;
      idx.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
  // Cap top.
  const topCenter = pos.length / 3;
  pos.push(0, 1.02, 0);
  uv.push(0.5, 0.5);
  const topRow = rings * cols;
  for (let s = 0; s < segs; s++) idx.push(topRow + s, topCenter, topRow + s + 1);
  return { pos, idx, uv };
}

function pushTube(
  pos: number[],
  uv: number[],
  idx: number[],
  pts: Vec3[],
  radii: number[],
  segs = 6,
) {
  const base = pos.length / 3;
  const cols = segs + 1;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const next = pts[Math.min(i + 1, pts.length - 1)];
    const prev = pts[Math.max(i - 1, 0)];
    let tx = next[0] - prev[0];
    let ty = next[1] - prev[1];
    let tz = next[2] - prev[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl;
    ty /= tl;
    tz /= tl;
    // Arbitrary perpendicular basis.
    const upx = Math.abs(ty) > 0.9 ? 1 : 0;
    const upy = Math.abs(ty) > 0.9 ? 0 : 1;
    let bx = ty * 0 - tz * upy;
    let by = tz * upx - tx * 0;
    let bz = tx * upy - ty * upx;
    const bl = Math.hypot(bx, by, bz) || 1;
    bx /= bl;
    by /= bl;
    bz /= bl;
    const nx = ty * bz - tz * by;
    const ny = tz * bx - tx * bz;
    const nz = tx * by - ty * bx;
    const r = radii[i];
    const v = i / (pts.length - 1);
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const a = u * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      pos.push(p[0] + (bx * ca + nx * sa) * r, p[1] + (by * ca + ny * sa) * r, p[2] + (bz * ca + nz * sa) * r);
      uv.push(u, v);
    }
  }
  for (let i = 0; i < pts.length - 1; i++) {
    for (let s = 0; s < segs; s++) {
      const a = base + i * cols + s;
      const b = a + cols;
      idx.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
}

/** Branching staghorn coral cluster built from tapered organic tubes. */
function coralTemplate(seed: number) {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const arms = 5 + (seed % 4);
  for (let i = 0; i < arms; i++) {
    const a = (i / arms) * Math.PI * 2 + (hash(seed + i * 7) - 0.5) * 0.55;
    const lean = 0.28 + hash(seed + i * 11) * 0.45;
    const h = 0.55 + hash(seed + i * 13) * 0.55;
    const curl = (hash(seed + i * 17) - 0.5) * 0.25;
    const pts: Vec3[] = [
      [0, 0, 0],
      [Math.cos(a) * lean * 0.35, h * 0.32, Math.sin(a) * lean * 0.35],
      [Math.cos(a + curl) * lean * 0.72, h * 0.68, Math.sin(a + curl) * lean * 0.72],
      [Math.cos(a + curl * 1.4) * lean, h, Math.sin(a + curl * 1.4) * lean],
    ];
    pushTube(pos, uv, idx, pts, [0.09, 0.068, 0.048, 0.022], 6);
    // Secondary fork off the middle of the branch.
    const fa = a + (hash(seed + i * 23) > 0.5 ? 0.55 : -0.55);
    const fh = h * 0.38;
    const forkPts: Vec3[] = [
      pts[1],
      [pts[1][0] + Math.cos(fa) * 0.16, pts[1][1] + fh * 0.55, pts[1][2] + Math.sin(fa) * 0.16],
      [pts[1][0] + Math.cos(fa) * 0.28, pts[1][1] + fh, pts[1][2] + Math.sin(fa) * 0.28],
    ];
    pushTube(pos, uv, idx, forkPts, [0.052, 0.036, 0.018], 5);
  }
  return { pos, idx, uv };
}

/** Gently ruffled swaying kelp ribbon along +Y. */
function kelpTemplate(seed: number) {
  const rows = 14;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const phase = hash(seed) * Math.PI * 2;
  const waves = 1.6 + hash(seed + 3) * 1.2;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const cx = Math.sin(t * waves * Math.PI * 2 + phase) * 0.14 * t;
    const cz = Math.cos(t * waves * Math.PI * 1.4 + phase) * 0.08 * t;
    const w = 0.085 * (0.4 + 0.65 * Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.08)));
    const twist = t * 1.4 + Math.sin(t * 9 + phase) * 0.25;
    const dx = Math.cos(twist) * w;
    const dz = Math.sin(twist) * w;
    pos.push(cx - dx, t, cz - dz, cx + dx, t, cz + dz);
    uv.push(0, t, 1, t);
  }
  for (let i = 0; i < rows; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
  return { pos, idx, uv };
}

/** Contoured 3D fish oriented along +X with flared forked caudal tail. */
function fishTemplate(seed: number) {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const segs = 8;
  const bend = (hash(seed) - 0.5) * 0.09;
  // Stations: [x, halfHeight, halfWidth]
  const stations: [number, number, number][] = [
    [0.5, 0.012, 0.01],
    [0.36, 0.11, 0.052],
    [0.14, 0.165, 0.072],
    [-0.1, 0.135, 0.058],
    [-0.28, 0.055, 0.025],
    [-0.4, 0.032, 0.014],
    [-0.56, 0.175, 0.01],
  ];
  const cols = segs + 1;
  for (let i = 0; i < stations.length; i++) {
    const [x, hh, hw] = stations[i];
    const zOff = bend * (1 - Math.abs(x * 1.4));
    const u = i / (stations.length - 1);
    for (let s = 0; s <= segs; s++) {
      const v = s / segs;
      const a = v * Math.PI * 2;
      pos.push(x, Math.sin(a) * hh, Math.cos(a) * hw + zOff);
      uv.push(u, v);
    }
  }
  for (let i = 0; i < stations.length - 1; i++) {
    for (let s = 0; s < segs; s++) {
      const a = i * cols + s;
      const b = a + cols;
      idx.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
  return { pos, idx, uv };
}

/** Recessed hex/collared fastener cap. */
function fastenerTemplate() {
  const segs = 8;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const rings: [number, number][] = [
    [0.52, 0],
    [0.52, 0.28],
    [0.4, 0.42],
    [0.18, 0.42],
    [0.16, 0.18],
    [0.01, 0.18],
  ];
  const cols = segs + 1;
  for (let r = 0; r < rings.length; r++) {
    const [rad, y] = rings[r];
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const a = u * Math.PI * 2;
      pos.push(Math.cos(a) * rad, y, Math.sin(a) * rad);
      uv.push(u, r / (rings.length - 1));
    }
  }
  for (let r = 0; r < rings.length - 1; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * cols + s;
      const b = a + cols;
      idx.push(a, b + 1, a + 1, a, b, b + 1);
    }
  }
  return { pos, idx, uv };
}

function templateFor(shape: ScatterShape, seed: number) {
  switch (shape) {
    case "pebble":
      return pebbleTemplate(seed);
    case "rock":
      return rockTemplate(seed);
    case "strata":
      return strataTemplate(seed);
    case "coral":
      return coralTemplate(seed);
    case "kelp":
      return kelpTemplate(seed);
    case "fish":
      return fishTemplate(seed);
    case "fastener":
      return fastenerTemplate();
  }
}

/** Merges all scattered items into one indexed mesh. */
export function scatterMesh(shape: ScatterShape, items: ScatterItem[]): Mesh {
  const out: Buffers = { pos: [], norm: [], uv: [], idx: [] };
  const flat = shape === "fastener" || shape === "rock";
  // Pool a few deterministic shape variants so thousands of pebbles build instantaneously.
  const variantCount = shape === "fastener" ? 1 : shape === "pebble" ? 10 : shape === "fish" ? 6 : shape === "kelp" ? 8 : shape === "coral" ? 8 : 6;
  const variants = new Map<number, { pos: number[]; idx: number[]; uv: number[] }>();
  for (const item of items) {
    const rawSeed = Math.floor(Math.abs(item[9] ?? 0));
    const slot = rawSeed % variantCount;
    let tpl = variants.get(slot);
    if (!tpl) {
      tpl = templateFor(shape, slot * 31 + 7);
      variants.set(slot, tpl);
    }
    pushTransformed(out, tpl.pos, tpl.idx, tpl.uv, item, flat);
  }
  return {
    positions: new Float32Array(out.pos),
    normals: new Float32Array(out.norm),
    uvs: new Float32Array(out.uv),
    indices: new Uint32Array(out.idx),
  };
}

export function scatterRange(items: ScatterItem[]): [[number, number, number], [number, number, number]] {
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const [x, y, z, , , , sx, sy, sz] of items) {
    const rx = Math.abs(sx) + 0.01;
    const ry = Math.abs(sy) + 0.01;
    const rz = Math.abs(sz) + 0.01;
    lo[0] = Math.min(lo[0], x - rx);
    lo[1] = Math.min(lo[1], y - ry);
    lo[2] = Math.min(lo[2], z - rz);
    hi[0] = Math.max(hi[0], x + rx);
    hi[1] = Math.max(hi[1], y + ry);
    hi[2] = Math.max(hi[2], z + rz);
  }
  if (!Number.isFinite(lo[0])) return [[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]];
  return [lo, hi];
}

export function scatterTriangles(shape: ScatterShape, count: number): number {
  const per = shape === "pebble" ? 80 : shape === "rock" ? 192 : shape === "strata" ? 464 : shape === "coral" ? 300 : shape === "kelp" ? 28 : shape === "fish" ? 96 : 80;
  return per * count;
}
