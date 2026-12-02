import type { V2, V3 } from "./vec.ts";

type P = number[];

/** Points on a Catmull-Rom spline through `pts` (2D or 3D), `samples` per span. Centripetal by default (no loops or overshoot). */
export function catmullRom<T extends P>(pts: T[], o: { closed?: boolean; samples?: number; alpha?: number } = {}): T[] {
  const n = pts.length;
  if (n < 3) return pts.map((p) => [...p] as T);
  const samples = o.samples ?? 8;
  const alpha = o.alpha ?? 0.5;
  const closed = o.closed ?? false;
  const at = (i: number): P => (closed ? pts[((i % n) + n) % n] : pts[Math.min(n - 1, Math.max(0, i))]);
  const dist = (a: P, b: P) => Math.max(1e-6, Math.hypot(...a.map((x, k) => x - b[k])) ** alpha);
  const out: T[] = [];
  const spans = closed ? n : n - 1;
  for (let i = 0; i < spans; i++) {
    let p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    let p3 = at(i + 2);
    // Mirror the end tangents of an open spline instead of repeating points.
    if (!closed && i === 0) p0 = p1.map((x, k) => 2 * x - p2[k]);
    if (!closed && i === spans - 1) p3 = p2.map((x, k) => 2 * x - p1[k]);
    const t0 = 0;
    const t1 = t0 + dist(p0, p1);
    const t2 = t1 + dist(p1, p2);
    const t3 = t2 + dist(p2, p3);
    for (let s = 0; s < samples; s++) {
      const t = t1 + ((t2 - t1) * s) / samples;
      const lerp = (a: P, b: P, ta: number, tb: number): P => a.map((x, k) => ((tb - t) / (tb - ta)) * x + ((t - ta) / (tb - ta)) * b[k]);
      const a1 = lerp(p0, p1, t0, t1);
      const a2 = lerp(p1, p2, t1, t2);
      const a3 = lerp(p2, p3, t2, t3);
      const b1 = lerp(a1, a2, t0, t2);
      const b2 = lerp(a2, a3, t1, t3);
      out.push(lerp(b1, b2, t1, t2) as T);
    }
  }
  if (!closed) out.push([...pts[n - 1]] as T);
  return out;
}

/** Cubic Bézier through four control points (2D or 3D), `n` segments. */
export function bezier<T extends P>(p0: T, p1: T, p2: T, p3: T, n = 16): T[] {
  const out: T[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push(p0.map((_, k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]) as T);
  }
  return out;
}

/** Re-space a polyline into `n` points of equal arc length. */
export function resample<T extends P>(pts: T[], n: number, closed = false): T[] {
  const src = closed ? [...pts, pts[0]] : pts;
  const cum = [0];
  for (let i = 1; i < src.length; i++) cum.push(cum[i - 1] + Math.hypot(...src[i].map((x, k) => x - src[i - 1][k])));
  const total = cum[cum.length - 1];
  const out: T[] = [];
  const count = closed ? n : n - 1;
  let seg = 1;
  for (let i = 0; i <= count; i++) {
    if (closed && i === n) break;
    const d = (total * i) / count;
    while (seg < cum.length - 1 && cum[seg] < d) seg++;
    const t = (d - cum[seg - 1]) / (cum[seg] - cum[seg - 1] || 1);
    out.push(src[seg - 1].map((x, k) => x + (src[seg][k] - x) * t) as T);
  }
  return out;
}

/** Length of a polyline. */
export function pathLength(pts: P[], closed = false): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(...pts[i].map((x, k) => x - pts[i - 1][k]));
  if (closed) l += Math.hypot(...pts[0].map((x, k) => x - pts[pts.length - 1][k]));
  return l;
}

/** Counter-clockwise ellipse of `n` points. */
export function ellipse(rx: number, ry = rx, n = 32): V2[] {
  return Array.from({ length: n }, (_, i) => [Math.cos((i / n) * Math.PI * 2) * rx, Math.sin((i / n) * Math.PI * 2) * ry] as V2);
}
export const circle = (r: number, n = 32): V2[] => ellipse(r, r, n);

/** |x/rx|^p + |y/ry|^p = 1: p=2 ellipse, p=4 a soft square, large p a box. Counter-clockwise. */
export function superellipse(rx: number, ry: number, p = 4, n = 48): V2[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [Math.sign(c) * Math.abs(c) ** (2 / p) * rx, Math.sign(s) * Math.abs(s) ** (2 / p) * ry] as V2;
  });
}

/** Rectangle `w` x `h` centred on the origin with rounded corners, counter-clockwise. */
export function roundedRect(w: number, h: number, r = 0, seg = 4): V2[] {
  r = Math.min(r, w / 2, h / 2);
  if (r <= 1e-9) return [[w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2], [-w / 2, -h / 2]];
  const out: V2[] = [];
  const corners: [number, number, number][] = [[w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, 90], [-w / 2 + r, -h / 2 + r, 180], [w / 2 - r, -h / 2 + r, 270]];
  for (const [cx, cy, a0] of corners)
    for (let i = 0; i <= seg; i++) {
      const a = ((a0 + (90 * i) / seg) * Math.PI) / 180;
      out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  return out;
}

/**
 * Move a closed 2D contour by `d` to its left (inwards for a counter-clockwise
 * ring), mitring corners (limited to 3x `d`). Rings that wind clockwise (holes)
 * move into the material the same way.
 */
export function offsetContour(pts: V2[], d: number): V2[] {
  const n = pts.length;
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[(i + n - 1) % n];
    const b = pts[i];
    const c = pts[(i + 1) % n];
    const e0 = [b[0] - a[0], b[1] - a[1]];
    const e1 = [c[0] - b[0], c[1] - b[1]];
    const l0 = Math.hypot(e0[0], e0[1]) || 1;
    const l1 = Math.hypot(e1[0], e1[1]) || 1;
    const n0 = [-e0[1] / l0, e0[0] / l0];
    const n1 = [-e1[1] / l1, e1[0] / l1];
    let mx = n0[0] + n1[0];
    let my = n0[1] + n1[1];
    const ml = Math.hypot(mx, my) || 1;
    mx /= ml;
    my /= ml;
    const k = Math.min(3, 1 / Math.max(0.33, mx * n0[0] + my * n0[1]));
    out.push([b[0] + mx * d * k, b[1] + my * d * k]);
  }
  return out;
}

/** Evaluate a closed or open 3D path function `f(t)`, t in 0..1, at `n` samples. */
export function samplePath(f: (t: number) => V3, n = 32, closed = false): V3[] {
  const out: V3[] = [];
  const count = closed ? n : n - 1;
  for (let i = 0; i < n; i++) out.push(f(i / count));
  return out;
}
