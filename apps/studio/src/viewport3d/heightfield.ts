// Height fields: seeded dunes, ripples, beaches and water as one deterministic surface.

import type { Mesh } from "@motion-sdk/scene/model";
import type { Geometry } from "../engine/types";

export type Heightfield = Extract<Geometry, { type: "heightfield" }>;

function lattice(seed: number, x: number, z: number): number {
  let h = Math.imul(seed ^ 0x27d4eb2f, 0x165667b1) ^ Math.imul(x, 0x85ebca6b) ^ Math.imul(z, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 16)) >>> 0) / 0xffffffff;
}

/** Smooth value noise in -1..1. */
function valueNoise(seed: number, x: number, z: number): number {
  const [ix, iz] = [Math.floor(x), Math.floor(z)];
  const [fx, fz] = [x - ix, z - iz];
  const [u, v] = [fx * fx * (3 - 2 * fx), fz * fz * (3 - 2 * fz)];
  const a = lattice(seed, ix, iz) + (lattice(seed, ix + 1, iz) - lattice(seed, ix, iz)) * u;
  const b = lattice(seed, ix, iz + 1) + (lattice(seed, ix + 1, iz + 1) - lattice(seed, ix, iz + 1)) * u;
  return (a + (b - a) * v) * 2 - 1;
}

const fbm = (seed: number, x: number, z: number) =>
  (valueNoise(seed, x, z) + valueNoise(seed + 1, x * 2.13, z * 2.13) * 0.5 + valueNoise(seed + 2, x * 4.31, z * 4.31) * 0.25) / 1.75;

/** One wavelength in 0..1: a sine, or a gentle windward rise and a steep lee as `sharpness` grows. */
function profile(t: number, sharpness: number): number {
  const crest = 0.5 + 0.34 * sharpness;
  const u = t < crest ? t / crest : (1 - t) / (1 - crest);
  const round = 0.5 - 0.5 * Math.cos(Math.PI * u);
  return round + (Math.pow(u, 1.7) - round) * sharpness;
}

export function fieldHeight(field: Heightfield, x: number, z: number): number {
  const { noise, waves = [], slope } = field;
  let y = slope ? slope[0] * x + slope[1] * z : 0;
  let warp = 0;
  let swell = 1;
  if (noise) {
    const seed = noise.seed ?? 0;
    const [nx, nz] = [x / noise.scale, z / noise.scale];
    y += fbm(seed, nx, nz) * noise.amplitude;
    warp = fbm(seed + 11, nx, nz) * (noise.warp ?? 0);
    swell = 1 + fbm(seed + 23, nx * 0.7, nz * 0.7) * 0.6;
  }
  for (const wave of waves) {
    const angle = (wave.angle * Math.PI) / 180;
    const along = (x * Math.cos(angle) + z * Math.sin(angle) + warp) / wave.length + (wave.phase ?? 0);
    y += (profile(along - Math.floor(along), wave.sharpness ?? 0) - 0.5) * wave.amplitude * swell;
  }
  return y;
}

export function fieldCells(field: Heightfield): [number, number] {
  const [width, depth] = field.size;
  const long = Math.max(width, depth);
  return [Math.max(2, Math.round((field.segments * width) / long)), Math.max(2, Math.round((field.segments * depth) / long))];
}

export function fieldMesh(field: Heightfield): Mesh {
  const [width, depth] = field.size;
  const [nx, nz] = fieldCells(field);
  const eps = Math.min(width / nx, depth / nz) / 2;
  const positions = new Float32Array((nx + 1) * (nz + 1) * 3);
  const normals = new Float32Array(positions.length);
  const uvs = new Float32Array((nx + 1) * (nz + 1) * 2);
  const indices = new Uint32Array(nx * nz * 6);
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const at = j * (nx + 1) + i;
      const x = (i / nx - 0.5) * width;
      const z = (j / nz - 0.5) * depth;
      positions.set([x, fieldHeight(field, x, z), z], at * 3);
      const dx = (fieldHeight(field, x + eps, z) - fieldHeight(field, x - eps, z)) / (2 * eps);
      const dz = (fieldHeight(field, x, z + eps) - fieldHeight(field, x, z - eps)) / (2 * eps);
      const length = Math.hypot(dx, 1, dz);
      normals.set([-dx / length, 1 / length, -dz / length], at * 3);
      uvs.set([x, z], at * 2);
    }
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const c = a + nx + 1;
      indices.set([a, c, a + 1, a + 1, c, c + 1], (j * nx + i) * 6);
    }
  }
  return { positions, normals, uvs, indices };
}

/** Lowest and highest the surface can reach, for bounds. */
export function fieldRange(field: Heightfield): [number, number] {
  const [width, depth] = field.size;
  const slope = field.slope ?? [0, 0];
  const tilt = Math.abs(slope[0] * width) / 2 + Math.abs(slope[1] * depth) / 2;
  const waves = (field.waves ?? []).reduce((total, w) => total + w.amplitude * 0.8, 0);
  const reach = tilt + waves + (field.noise?.amplitude ?? 0);
  return [-reach, reach];
}
