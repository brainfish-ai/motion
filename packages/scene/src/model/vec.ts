/** Small vector helpers for the modelling kit. Plain tuples, no classes. */
export type V2 = [number, number];
export type V3 = [number, number, number];
/** Column-major 4x4, like glTF. */
export type M4 = number[];

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => {
  const l = len(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
export const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const lerp1 = (a: number, b: number, t: number): number => a + (b - a) * t;
export const dist = (a: V3, b: V3): number => len(sub(a, b));
export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
export const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a || 1), 0, 1);
  return t * t * (3 - 2 * t);
};

export const identity = (): M4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** `a * b` (apply `b` first). */
export function mat4Mul(a: M4, b: M4): M4 {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  return o;
}

export const translation = (t: V3): M4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1];
export const scaling = (s: V3 | number): M4 => {
  const v: V3 = typeof s === "number" ? [s, s, s] : s;
  return [v[0], 0, 0, 0, 0, v[1], 0, 0, 0, 0, v[2], 0, 0, 0, 0, 1];
};

/** Rotation about a unit axis, `angle` in radians. */
export function axisAngle(axis: V3, angle: number): M4 {
  const [x, y, z] = norm(axis);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0,
    t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0,
    t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0,
    0, 0, 0, 1,
  ];
}

/** XYZ Euler in degrees, applied X then Y then Z (the scene's convention: `[rx, ry, rz]`). */
export function eulerDeg(r: V3): M4 {
  const d = Math.PI / 180;
  return mat4Mul(axisAngle([0, 0, 1], r[2] * d), mat4Mul(axisAngle([0, 1, 0], r[1] * d), axisAngle([1, 0, 0], r[0] * d)));
}

export const xformPoint = (m: M4, p: V3): V3 => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];
export const xformDir = (m: M4, p: V3): V3 => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2],
];

/** Transform a normal by the inverse transpose of `m`'s upper 3x3 (not normalised). */
export function xformNormal(m: M4, n: V3): V3 {
  const [a, b, c, d, e, f, g, h, i] = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]];
  const C = [e * i - f * h, f * g - d * i, d * h - e * g, c * h - b * i, a * i - c * g, b * g - a * h, b * f - c * e, c * d - a * f, a * e - b * d];
  return [C[0] * n[0] + C[1] * n[1] + C[2] * n[2], C[3] * n[0] + C[4] * n[1] + C[5] * n[2], C[6] * n[0] + C[7] * n[1] + C[8] * n[2]];
}

/** Determinant of the upper 3x3 (negative when `m` mirrors). */
export const det3 = (m: M4): number =>
  m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);

/** Rotation taking unit `a` to unit `b`. */
export function rotationBetween(a: V3, b: V3): M4 {
  const v = cross(a, b);
  const c = dot(a, b);
  if (c > 0.999999) return identity();
  if (c < -0.999999) {
    const ax = Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]);
    return axisAngle(norm(ax), Math.PI);
  }
  return axisAngle(norm(v), Math.atan2(len(v), c));
}

/** Orthonormal frame with `z` along `dir`; returns `[x, y, z]` axes. */
export function frameFrom(dir: V3, up: V3 = [0, 1, 0]): [V3, V3, V3] {
  const z = norm(dir);
  let x = cross(up, z);
  if (len(x) < 1e-6) x = cross([1, 0, 0], z);
  x = norm(x);
  return [x, cross(z, x), z];
}

/** Deterministic hash noise in 0..1 (no `Math.random`). */
export function hash(x: number, y = 0, z = 0): number {
  let h = Math.imul(Math.floor(x * 73856093) ^ Math.floor(y * 19349663) ^ Math.floor(z * 83492791), 0x9e3779b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return ((h >>> 0) % 1000003) / 1000003;
}

/** Seeded PRNG (mulberry32): same seed, same sequence. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
