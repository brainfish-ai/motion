import type { Poly, V3 } from "@motion-sdk/scene/model";

/** Deterministic 32-bit PRNG (Mulberry32) yielding floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashInt3(ix: number, iy: number, iz: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(iz, 2147483647) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp1 = (a: number, b: number, t: number) => a + (b - a) * t;

/** Deterministic smooth 3D value noise in [-1, 1]. */
export function noise3(x: number, y: number, z: number, seed = 1337): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const fz = fade(z - iz);

  const c000 = hashInt3(ix, iy, iz, seed);
  const c100 = hashInt3(ix + 1, iy, iz, seed);
  const c010 = hashInt3(ix, iy + 1, iz, seed);
  const c110 = hashInt3(ix + 1, iy + 1, iz, seed);
  const c001 = hashInt3(ix, iy, iz + 1, seed);
  const c101 = hashInt3(ix + 1, iy, iz + 1, seed);
  const c011 = hashInt3(ix, iy + 1, iz + 1, seed);
  const c111 = hashInt3(ix + 1, iy + 1, iz + 1, seed);

  const x00 = lerp1(c000, c100, fx);
  const x10 = lerp1(c010, c110, fx);
  const x01 = lerp1(c001, c101, fx);
  const x11 = lerp1(c011, c111, fx);
  const y0 = lerp1(x00, x10, fy);
  const y1 = lerp1(x01, x11, fy);
  return lerp1(y0, y1, fz) * 2 - 1;
}

/** Multi-octave fractional Brownian motion in roughly [-1, 1]. */
export function fbm3(x: number, y: number, z: number, octaves = 4, seed = 1337, lacunarity = 2.05, gain = 0.5): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * freq, y * freq, z * freq, seed + i * 97);
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0 ? sum / norm : 0;
}

/** Ridged multifractal noise in [0, 1] for crisp stratified karst ridges & basalt fractures. */
export function ridged3(
  x: number,
  y: number,
  z: number,
  octaves = 4,
  seed = 1337,
  sharpness = 2.0,
): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise3(x * freq, y * freq, z * freq, seed + i * 131));
    sum += amp * Math.pow(Math.max(0, n), sharpness);
    norm += amp;
    freq *= 2.1;
    amp *= 0.48;
  }
  return norm > 0 ? sum / norm : 0;
}

/** Quantize vertex positions to a deterministic grid (default 1e-4) to guarantee cross-platform byte identity. */
export function quantizePoly(p: Poly, step = 1e-4): Poly {
  const inv = 1 / step;
  const q = (v: number) => {
    const n = Math.round(v * inv) / inv;
    return n === 0 ? 0 : n;
  };
  return {
    ...p,
    verts: p.verts.map(([x, y, z]) => [q(x), q(y), q(z)] as V3),
  };
}

/**
 * Shrink-free Taubin smoothing (alternating positive lambda and negative mu Laplacian passes).
 * Preserves silhouette volume while removing Surface Nets stair-stepping on organic characters.
 */
export function taubinSmooth(p: Poly, iterations = 4, lambda = 0.45, mu = -0.48): Poly {
  const n = p.verts.length;
  const adj: number[][] = Array.from({ length: n }, () => []);
  const seen = new Set<string>();
  const addEdge = (a: number, b: number) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    if (seen.has(key)) return;
    seen.add(key);
    adj[a].push(b);
    adj[b].push(a);
  };
  for (const f of p.faces) {
    for (let i = 0; i < f.length; i++) addEdge(f[i], f[(i + 1) % f.length]);
  }

  let cur: V3[] = p.verts.map((v) => [v[0], v[1], v[2]] as V3);
  const stepPass = (w: number) => {
    const next: V3[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const nb = adj[i];
      if (nb.length === 0) {
        next[i] = cur[i];
        continue;
      }
      let ax = 0;
      let ay = 0;
      let az = 0;
      for (let k = 0; k < nb.length; k++) {
        const v = cur[nb[k]];
        ax += v[0];
        ay += v[1];
        az += v[2];
      }
      const inv = 1 / nb.length;
      const c = cur[i];
      next[i] = [
        c[0] + w * (ax * inv - c[0]),
        c[1] + w * (ay * inv - c[1]),
        c[2] + w * (az * inv - c[2]),
      ];
    }
    cur = next;
  };

  for (let it = 0; it < iterations; it++) {
    stepPass(lambda);
    stepPass(mu);
  }
  return { ...p, verts: cur };
}
