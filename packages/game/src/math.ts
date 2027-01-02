/** Small vector, easing and seeded-random helpers for game code. */

export type Vec3 = [number, number, number];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = (a: Vec3): number => Math.sqrt(dot(a, a));
export const distance = (a: Vec3, b: Vec3): number => length(sub(a, b));
export const normalize = (a: Vec3): Vec3 => {
  const l = length(a);
  return l > 1e-12 ? scale(a, 1 / l) : [0, 0, 0];
};
export const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/** Move `current` toward `target`, halving the gap every `halfLife` seconds. */
export function damp(current: number, target: number, halfLife: number, dt: number): number {
  return halfLife <= 0 ? target : target + (current - target) * Math.pow(0.5, dt / halfLife);
}

export function dampVec(current: Vec3, target: Vec3, halfLife: number, dt: number): Vec3 {
  return [
    damp(current[0], target[0], halfLife, dt),
    damp(current[1], target[1], halfLife, dt),
    damp(current[2], target[2], halfLife, dt),
  ];
}

export interface Rng {
  /** Uniform in [0, 1). */
  next(): number;
  range(lo: number, hi: number): number;
  /** Roughly normal, mean 0, standard deviation 1. */
  normal(): number;
  pick<T>(items: readonly T[]): T;
}

/** Mulberry32: tiny, seeded, so replays and agent play-tests repeat exactly. */
export function rng(seed: number): Rng {
  let s = seed >>> 0;
  const next = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo, hi) => lo + (hi - lo) * next(),
    // Sum of uniforms: good enough for aim noise and never unbounded.
    normal: () => (next() + next() + next() + next() + next() + next() - 3) * Math.SQRT2,
    pick: (items) => items[Math.min(items.length - 1, Math.floor(next() * items.length))]!,
  };
}

const DEG = 180 / Math.PI;

/**
 * Euler XYZ degrees (the order Motion SDK uses) for the rotation whose local
 * axes are `x`, `y` and `z` (orthonormal).
 */
export function eulerFromBasis(x: Vec3, y: Vec3, z: Vec3): Vec3 {
  const m13 = clamp(z[0], -1, 1);
  const ry = Math.asin(m13);
  if (Math.abs(m13) < 0.999999) {
    return [Math.atan2(-z[1], z[2]) * DEG, ry * DEG, Math.atan2(-y[0], x[0]) * DEG];
  }
  return [Math.atan2(y[2], y[1]) * DEG, ry * DEG, 0];
}

/** Rotation that points local +Y along `dir`, with local +Z as close to `forward` as it can be. */
export function alignY(dir: Vec3, forward: Vec3 = [0, 0, 1]): Vec3 {
  const y = normalize(dir);
  if (length(y) === 0) return [0, 0, 0];
  let x = cross(y, forward);
  if (length(x) < 1e-6) x = cross(y, Math.abs(y[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]);
  x = normalize(x);
  return eulerFromBasis(x, y, cross(x, y));
}

/** Rotate `v` around the world Y axis by `degrees`. */
export function yawVec(v: Vec3, degrees: number): Vec3 {
  const a = degrees / DEG;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/**
 * Two-bone inverse kinematics: where the middle joint goes so a chain of
 * lengths `a` and `b` from `root` reaches `target`, bending toward `pole`.
 * Returns the middle joint and the end (clamped to reach).
 */
export function solveTwoBone(root: Vec3, target: Vec3, a: number, b: number, pole: Vec3): { mid: Vec3; end: Vec3 } {
  const to = sub(target, root);
  const d = clamp(length(to), Math.abs(a - b) + 1e-4, a + b - 1e-4);
  const dir = normalize(to);
  let bend = sub(pole, scale(dir, dot(pole, dir)));
  if (length(bend) < 1e-6) bend = cross(dir, [1, 0, 0]);
  bend = normalize(bend);
  const along = (a * a - b * b + d * d) / (2 * d);
  const off = Math.sqrt(Math.max(0, a * a - along * along));
  return { mid: add(root, add(scale(dir, along), scale(bend, off))), end: add(root, scale(dir, d)) };
}
