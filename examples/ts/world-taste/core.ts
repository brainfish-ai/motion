/**
 * Exact math, deterministic RNG, simplex noise and valley world functions
 * ported from world-taste by Prasenjit (@prasenx, https://x.com/prasenx) —
 * https://github.com/StarKnightt/world-taste (MIT License, Copyright (c) 2026 Prasenjit Nayak)
 * so terrain, shoreline, cameras, grass and tree positions match 1:1.
 */

export const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
export const saturate = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, v: number): number => {
  const t = saturate((v - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/** sRGB 24-bit hex to linear RGB triple. */
export const lin = (hex: number): [number, number, number] => {
  const c = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((v) => v / 255);
  return c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
};

/** Linear RGB triple to sRGB `#rrggbb`. */
export const linToHex = (r: number, g: number, b: number): `#${string}` => {
  const enc = (v: number) => {
    const c = clamp(v, 0, 1);
    const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
    return Math.round(clamp(s, 0, 1) * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${enc(r)}${enc(g)}${enc(b)}`;
};

export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Rng {
  next: () => number;
  constructor(seed: number) {
    this.next = mulberry32(seed);
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(list: T[]): T {
    return list[Math.floor(this.next() * list.length)];
  }
}

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const GRAD = [1, 1, -1, 1, 1, -1, -1, -1, 1, 0, -1, 0, 0, 1, 0, -1];

export interface SimplexNoise {
  noise2(x: number, y: number): number;
  fbm(x: number, y: number, octaves?: number, gain?: number, lacunarity?: number): number;
  ridged(x: number, y: number, octaves?: number): number;
}

export function createNoise(seed: number): SimplexNoise {
  const rand = mulberry32(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  const perm = new Uint8Array(512);
  const permMod8 = new Uint8Array(512);
  for (let i = 0; i < 512; i++) {
    perm[i] = p[i & 255];
    permMod8[i] = (perm[i] & 7) * 2;
  }

  function noise2(xin: number, yin: number): number {
    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const t = (i + j) * G2;
    const x0 = xin - i + t;
    const y0 = yin - j + t;
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    let n = 0;
    let a = 0.5 - x0 * x0 - y0 * y0;
    if (a > 0) {
      const g = permMod8[ii + perm[jj]];
      a *= a;
      n += a * a * (GRAD[g] * x0 + GRAD[g + 1] * y0);
    }
    let b = 0.5 - x1 * x1 - y1 * y1;
    if (b > 0) {
      const g = permMod8[ii + i1 + perm[jj + j1]];
      b *= b;
      n += b * b * (GRAD[g] * x1 + GRAD[g + 1] * y1);
    }
    let c = 0.5 - x2 * x2 - y2 * y2;
    if (c > 0) {
      const g = permMod8[ii + 1 + perm[jj + 1]];
      c *= c;
      n += c * c * (GRAD[g] * x2 + GRAD[g + 1] * y2);
    }
    return 70 * n;
  }

  function fbm(x: number, y: number, octaves = 4, gain = 0.5, lacunarity = 2.03): number {
    let sum = 0;
    let amp = 0.5;
    let f = 1;
    for (let o = 0; o < octaves; o++) {
      sum += amp * noise2(x * f + o * 17.13, y * f - o * 9.71);
      f *= lacunarity;
      amp *= gain;
    }
    return sum;
  }

  function ridged(x: number, y: number, octaves = 4): number {
    let sum = 0;
    let amp = 0.5;
    let f = 1;
    let prev = 1;
    for (let o = 0; o < octaves; o++) {
      let n = 1 - Math.abs(noise2(x * f + o * 31.7, y * f + o * 3.3));
      n *= n;
      sum += n * amp * prev;
      prev = n;
      f *= 2.07;
      amp *= 0.5;
    }
    return Math.min(1, sum);
  }

  return { noise2, fbm, ridged };
}

export const WORLD_SEED = 1;
export const SUN_AZIMUTH_RAD = 0.25;
export const SUN_AZIMUTH_DEG = (SUN_AZIMUTH_RAD * 180) / Math.PI;
export const LAKE = { center: [30, 120] as [number, number], radius: 120, level: -1.2 };
export const GRASS_PATCH = { center: [10, 0] as [number, number], radius: 85, density: 34, height: [0.3, 0.7] as [number, number] };
export const TREES_CFG = { spacing: 11, clumping: 1, near: 250, solid: 550 };

export const worldNoise = createNoise(WORLD_SEED);

/** Exact world-taste valley heightAt(x, z). */
export function heightAt(x: number, z: number): number {
  const mid = worldNoise.fbm(z / 1100, 3.1, 2) * 220;
  const across = Math.abs(x - mid);
  const walls = Math.pow(Math.max(0, across - 90) / 420, 1.55) * 240;
  const ridges = worldNoise.ridged(x / 800, z / 800, 4) * 320 * smoothstep(200, 900, across);
  const rolling = worldNoise.fbm(x / 170, z / 170, 4) * 7 * (0.5 + smoothstep(0, 250, across));
  const ends = Math.pow(Math.max(0, Math.abs(z) - 2200) / 600, 1.5) * 300;
  const d = Math.hypot(x - LAKE.center[0], z - LAKE.center[1]);
  const bowl = -smoothstep(LAKE.radius * 1.25, LAKE.radius * 0.3, d + worldNoise.fbm(x / 60, z / 60, 2) * 30) * 12;
  return 3 + walls + ridges + Math.abs(rolling) * 0.6 + rolling * 0.4 + ends + bowl;
}

/** Ground or lake surface, whichever is higher (exact world-taste camera seating). */
export function surfaceAt(x: number, z: number): number {
  return Math.max(heightAt(x, z), LAKE.level);
}

/** Analytic surface normal (central differences, eps = 0.5). */
export function normalAt(x: number, z: number): [number, number, number] {
  const eps = 0.5;
  const nx = heightAt(x - eps, z) - heightAt(x + eps, z);
  const ny = 2 * eps;
  const nz = heightAt(x, z - eps) - heightAt(x, z + eps);
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

export function slopeAt(x: number, z: number): number {
  return 1 - normalAt(x, z)[1];
}

export function grassAt(x: number, z: number, slope: number): number {
  const above = heightAt(x, z) - LAKE.level;
  return smoothstep(0.3, 1.2, above) * smoothstep(0.32, 0.12, slope);
}

export function treeAt(x: number, z: number, slope: number): number {
  const h = heightAt(x, z);
  if (h < LAKE.level + 0.8) return 0;
  const mid = worldNoise.fbm(z / 1100, 3.1, 2) * 220;
  const across = Math.abs(x - mid);
  const shore = smoothstep(LAKE.radius * 1.6, LAKE.radius * 1.05, Math.hypot(x - LAKE.center[0], z - LAKE.center[1])) * 0.5;
  return Math.max(smoothstep(110, 260, across) * smoothstep(0.42, 0.25, slope), shore) * smoothstep(520, 300, h);
}

export function forestAt(x: number, z: number, slope: number): number {
  return treeAt(x, z, slope) * smoothstep(250, 600, Math.hypot(x - GRASS_PATCH.center[0], z - GRASS_PATCH.center[1]));
}

export type ValleySpecies = "pine" | "spruce" | "birch";

export function treeSpecies(x: number, z: number, rng: Rng): ValleySpecies {
  const nearWater = Math.hypot(x - LAKE.center[0], z - LAKE.center[1]) < LAKE.radius * 1.7;
  if (nearWater) return rng.chance(0.65) ? "birch" : "pine";
  return rng.chance(0.7) ? "pine" : "spruce";
}
